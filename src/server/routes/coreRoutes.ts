import crypto from 'node:crypto';
import { Router } from 'express';
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  auditLogs,
  departments,
  invitations,
  memberships,
  organizationSubscriptions,
  organizations,
  subscriptionPlans,
  users,
} from '../../db/schema.ts';
import {
  type AuthRequest,
  hashPassword,
  hashResetCode,
  requireAuth,
  requireOrgContext,
  requirePermission,
  revokeUserSessions,
  signAuthToken,
  signDemoToken,
  verifyPassword,
} from '../auth.ts';
import { recordAuditLog } from '../audit.ts';
import { validateEnvironment } from '../env.ts';
import { AppError } from '../errors.ts';
import { assertUserQuota, getOrganizationUsageAndLimits } from '../quotas.ts';
import { DEMO_ROLE_USERS, ensureDemoWorkspaceSeeded, ensurePlansSeeded } from '../seed.ts';
import { disconnectUserWebSockets, getUserWebSocketCount } from '../ws.ts';
import {
  checkOutboundRateLimit,
  findPrimaryOrgForUser,
  getOrDefaultOrgNotificationSettings,
  isValidUuid,
  resolvePublicAppOrigin,
  sendPasswordResetMessages,
  sendTeamInviteEmail,
} from '../services/outboundDelivery.ts';
import { ROLE_DESCRIPTIONS, ROLE_LABELS, ROLE_PERMISSIONS, type RoleKey } from '../../shared/rbac.ts';

async function loadUserOrganizations(userId: number) {
  const rows = await db
    .select({
      org: organizations,
      membership: memberships,
    })
    .from(memberships)
    .innerJoin(organizations, eq(memberships.organizationId, organizations.id))
    .where(and(eq(memberships.userId, userId), eq(memberships.status, 'ACTIVE')));

  return rows.map((r) => ({
    id: r.org.id,
    name: r.org.name,
    slug: r.org.slug,
    currency: r.org.currency,
    distanceUnit: r.org.distanceUnit,
    fuelUnit: r.org.fuelUnit,
    fuelAnomalyThresholdPct: Number(r.org.fuelAnomalyThresholdPct),
    isDemo: r.org.isDemo,
    status: r.org.status,
    role: r.membership.role as RoleKey,
    permissions: [
      ...(ROLE_PERMISSIONS[r.membership.role as RoleKey] || []),
      ...(r.membership.customPermissions || []),
    ],
  }));
}

export const coreRouter = Router();

coreRouter.get('/health', async (_req, res) => {
  const startedAt = Date.now();
  try {
    await db.execute(sql`SELECT 1`);
    const latencyMs = Date.now() - startedAt;
    res.json({
      status: 'ok',
      service: 'FleetCore API v1',
      uptimeSec: Math.round(process.uptime()),
      database: { connected: true, latencyMs },
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[health] Database probe failed:', error instanceof Error ? error.message : String(error));
    res.status(503).json({
      status: 'degraded',
      service: 'FleetCore API v1',
      uptimeSec: Math.round(process.uptime()),
      database: { connected: false, latencyMs: Date.now() - startedAt },
      error: 'Database connectivity check failed',
      code: 'SERVICE_UNAVAILABLE',
      timestamp: new Date().toISOString(),
    });
  }
});

coreRouter.get('/ready', async (_req, res) => {
  const envReport = validateEnvironment();
  const startedAt = Date.now();
  let dbConnected = false;
  let latencyMs = 0;
  try {
    await db.execute(sql`SELECT 1`);
    dbConnected = true;
    latencyMs = Date.now() - startedAt;
  } catch {
    latencyMs = Date.now() - startedAt;
  }
  const ready = dbConnected && envReport.ready;
  res.status(ready ? 200 : 503).json({
    ready,
    status: ready ? 'ready' : 'not_ready',
    uptimeSec: Math.round(process.uptime()),
    database: { connected: dbConnected, latencyMs },
    environment: {
      nodeEnv: envReport.nodeEnv,
      configured: envReport.ready,
      warningsCount: envReport.warnings.length,
    },
    timestamp: new Date().toISOString(),
  });
});

coreRouter.get('/plans', async (_req, res) => {
  try {
    await ensurePlansSeeded();
    const plans = await db.select().from(subscriptionPlans).where(eq(subscriptionPlans.isActive, true));
    plans.sort((a, b) => Number(a.monthlyPriceKes) - Number(b.monthlyPriceKes));
    res.json({ plans });
  } catch (error) {
    console.error('Failed to fetch plans:', error);
    res.status(500).json({ error: 'Unable to load subscription plans' });
  }
});

const demoSessionSchema = z.object({
  role: z.enum([
    'SUPER_ADMIN',
    'ORGANIZATION_OWNER',
    'FLEET_MANAGER',
    'OPERATIONS_MANAGER',
    'FINANCE_OFFICER',
    'MAINTENANCE_OFFICER',
    'DRIVER',
    'AUDITOR',
  ]),
});

coreRouter.post('/auth/demo-session', async (req, res) => {
  const parsed = demoSessionSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid demo role requested', details: parsed.error.flatten() });
  }

  try {
    const demoOrgId = await ensureDemoWorkspaceSeeded();
    const role = parsed.data.role as RoleKey;
    const profile = DEMO_ROLE_USERS[role];
    const [org] = await db.select().from(organizations).where(eq(organizations.id, demoOrgId)).limit(1);
    const [dbUser] = await db.select().from(users).where(eq(users.uid, profile.uid)).limit(1);

    if (!org || !dbUser) {
      return res.status(500).json({ error: 'Demo workspace initialization failed' });
    }

    const token = signDemoToken({
      uid: profile.uid,
      email: profile.email,
      role,
      orgId: org.id,
      exp: Date.now() + 12 * 60 * 60 * 1000,
    });

    await recordAuditLog({
      organizationId: org.id,
      userId: dbUser.id,
      actorEmail: profile.email,
      action: 'DEMO_SESSION_STARTED',
      entityType: 'SESSION',
      entityId: role,
      ipAddress: req.ip,
    });

    res.json({
      token,
      user: {
        id: dbUser.id,
        uid: dbUser.uid,
        email: dbUser.email,
        fullName: dbUser.fullName,
        isSuperAdmin: role === 'SUPER_ADMIN',
        isDemoSession: true,
      },
      activeOrganization: {
        id: org.id,
        name: org.name,
        slug: org.slug,
        currency: org.currency,
        distanceUnit: org.distanceUnit,
        fuelUnit: org.fuelUnit,
        fuelAnomalyThresholdPct: Number(org.fuelAnomalyThresholdPct),
        isDemo: org.isDemo,
        role,
        permissions: ROLE_PERMISSIONS[role],
      },
    });
  } catch (error) {
    console.error('Demo session failed:', error);
    res.status(500).json({ error: 'Unable to start demo session' });
  }
});

coreRouter.get('/auth/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const authUser = req.authUser!;
    if (authUser.isDemoSession && authUser.demoOrgId) {
      const [org] = await db.select().from(organizations).where(eq(organizations.id, authUser.demoOrgId)).limit(1);
      const role = authUser.demoRole || 'FLEET_MANAGER';
      return res.json({
        user: authUser,
        organizations: org
          ? [
              {
                id: org.id,
                name: org.name,
                slug: org.slug,
                currency: org.currency,
                distanceUnit: org.distanceUnit,
                fuelUnit: org.fuelUnit,
                fuelAnomalyThresholdPct: Number(org.fuelAnomalyThresholdPct),
                isDemo: org.isDemo,
                status: org.status,
                role,
                permissions: ROLE_PERMISSIONS[role],
              },
            ]
          : [],
      });
    }

    const orgList = await loadUserOrganizations(authUser.id);
    res.json({
      user: authUser,
      organizations: orgList,
    });
  } catch (error) {
    console.error('Failed to load user profile:', error);
    res.status(500).json({ error: 'Failed to load authenticated profile' });
  }
});

const SESSION_AUDIT_ACTIONS = [
  'USER_REGISTERED',
  'USER_LOGIN',
  'PASSWORD_RESET_COMPLETED',
  'SESSIONS_REVOKED_ALL',
  'MEMBER_SESSIONS_REVOKED',
  'MEMBER_RECOVERY_CODE_ISSUED',
  'INVITATION_ACCEPTED',
  'INVITATION_ACCEPTED_AT_SIGNUP',
] as const;

coreRouter.post('/auth/sessions/revoke-all', requireAuth, async (req: AuthRequest, res) => {
  const authUser = req.authUser!;
  if (authUser.isDemoSession) {
    return res.status(400).json({
      error: 'Global session revocation is unavailable in the shared demo sandbox.',
      code: 'BAD_REQUEST',
    });
  }

  try {
    const nextVersion = await revokeUserSessions(authUser.id, authUser.uid);
    const disconnectedSockets = disconnectUserWebSockets(authUser.id, 'Signed out of all devices');
    const orgList = await loadUserOrganizations(authUser.id);
    const revokedAt = new Date().toISOString();

    await recordAuditLog({
      organizationId: orgList[0]?.id ?? null,
      userId: authUser.id,
      actorEmail: authUser.email,
      action: 'SESSIONS_REVOKED_ALL',
      entityType: 'USER',
      entityId: String(authUser.id),
      newValues: { tokenVersion: nextVersion, disconnectedSockets, revokedAt },
      ipAddress: req.ip,
    });

    res.json({
      ok: true,
      tokenVersion: nextVersion,
      disconnectedSockets,
      revokedAt,
    });
  } catch (error) {
    console.error('Failed to revoke all sessions:', error);
    res.status(500).json({ error: 'Unable to revoke active sessions', code: 'INTERNAL_ERROR' });
  }
});

coreRouter.get('/auth/sessions/audit', requireAuth, async (req: AuthRequest, res) => {
  const authUser = req.authUser!;
  try {
    const [dbUser] = await db
      .select({
        tokenVersion: users.tokenVersion,
        authProvider: users.authProvider,
        updatedAt: users.updatedAt,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(eq(users.id, authUser.id))
      .limit(1);

    const events = await db
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        entityType: auditLogs.entityType,
        actorEmail: auditLogs.actorEmail,
        ipAddress: auditLogs.ipAddress,
        newValues: auditLogs.newValues,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .where(
        and(
          inArray(auditLogs.action, [...SESSION_AUDIT_ACTIONS]),
          or(
            eq(auditLogs.userId, authUser.id),
            and(eq(auditLogs.entityType, 'USER'), eq(auditLogs.entityId, String(authUser.id))),
          ),
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(30);

    res.json({
      email: authUser.email,
      authProvider: authUser.isDemoSession ? 'DEMO' : dbUser?.authProvider || authUser.authProvider,
      isDemoSession: authUser.isDemoSession,
      tokenVersion: dbUser?.tokenVersion ?? authUser.tokenVersion,
      activeWebSocketClients: getUserWebSocketCount(authUser.id),
      lastUpdatedAt: dbUser?.updatedAt?.toISOString() ?? null,
      createdAt: dbUser?.createdAt?.toISOString() ?? null,
      events,
    });
  } catch (error) {
    console.error('Failed to load session audit:', error);
    res.status(500).json({ error: 'Unable to load session audit history', code: 'INTERNAL_ERROR' });
  }
});

const registerSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name is required').max(120),
  email: z.string().trim().email('Valid work email is required').max(180),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  inviteCode: z.string().trim().optional(),
});

coreRouter.post('/auth/register', async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Invalid registration details',
    });
  }

  const email = parsed.data.email.toLowerCase();
  const inviteCode = parsed.data.inviteCode?.trim() || '';

  try {
    const [existing] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (existing) {
      return res.status(409).json({
        error: existing.passwordHash
          ? 'An account with this email already exists. Please sign in or reset your password.'
          : 'This email is already linked to Google Sign-In. Continue with Google or use account recovery.',
      });
    }

    let validInvite: typeof invitations.$inferSelect | null = null;
    if (inviteCode) {
      const [foundInvite] = await db
        .select()
        .from(invitations)
        .where(eq(invitations.token, inviteCode))
        .limit(1);
      if (
        !foundInvite ||
        foundInvite.status !== 'PENDING' ||
        foundInvite.expiresAt <= new Date() ||
        foundInvite.email.toLowerCase() !== email
      ) {
        return res.status(400).json({
          error: 'Invalid, expired, or email-mismatched invitation code.',
        });
      }
      validInvite = foundInvite;
      await assertUserQuota(validInvite.organizationId, { excludePendingInviteId: validInvite.id });
    }

    const createdUser = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(users)
        .values({
          uid: `local_${crypto.randomUUID()}`,
          email,
          fullName: parsed.data.fullName,
          passwordHash: hashPassword(parsed.data.password),
          authProvider: 'EMAIL',
          emailVerified: true,
          status: 'ACTIVE',
        })
        .returning();

      if (validInvite) {
        await tx.insert(memberships).values({
          organizationId: validInvite.organizationId,
          userId: inserted.id,
          role: validInvite.role,
          departmentId: validInvite.departmentId,
          status: 'ACTIVE',
        });
        await tx
          .update(invitations)
          .set({ status: 'ACCEPTED' })
          .where(eq(invitations.id, validInvite.id));
      }

      return inserted;
    });

    if (validInvite) {
      await recordAuditLog({
        organizationId: validInvite.organizationId,
        userId: createdUser.id,
        actorEmail: createdUser.email,
        action: 'INVITATION_ACCEPTED_AT_SIGNUP',
        entityType: 'MEMBERSHIP',
        entityId: validInvite.id,
        newValues: { role: validInvite.role, email: createdUser.email },
        ipAddress: req.ip,
      });
    }

    await recordAuditLog({
      organizationId: validInvite?.organizationId ?? null,
      userId: createdUser.id,
      actorEmail: createdUser.email,
      action: 'USER_REGISTERED',
      entityType: 'USER',
      entityId: String(createdUser.id),
      newValues: { email: createdUser.email, authProvider: 'EMAIL', viaInvite: Boolean(validInvite) },
      ipAddress: req.ip,
    });

    const token = signAuthToken({
      uid: createdUser.uid,
      email: createdUser.email,
      exp: Date.now() + 24 * 60 * 60 * 1000,
      tv: createdUser.tokenVersion,
    });
    const orgList = await loadUserOrganizations(createdUser.id);

    res.status(201).json({
      token,
      user: {
        id: createdUser.id,
        uid: createdUser.uid,
        email: createdUser.email,
        fullName: createdUser.fullName,
        authProvider: createdUser.authProvider,
        tokenVersion: createdUser.tokenVersion,
        isSuperAdmin: createdUser.isSuperAdmin,
        isDemoSession: false,
      },
      organizations: orgList,
    });
  } catch (error) {
    if (error instanceof AppError) {
      return res.status(error.status).json({
        error: error.message,
        code: error.code,
        requestId: req.requestId || 'unknown',
        ...(error.details ? { details: error.details } : {}),
      });
    }
    console.error('Registration failed:', error);
    res.status(500).json({ error: 'Unable to create account', code: 'INTERNAL_ERROR' });
  }
});

const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(1, 'Password is required').max(128),
});

coreRouter.post('/auth/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid credentials' });
  }

  const email = parsed.data.email.toLowerCase();

  try {
    const [dbUser] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!dbUser || !dbUser.passwordHash || !verifyPassword(parsed.data.password, dbUser.passwordHash)) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    if (dbUser.status === 'SUSPENDED') {
      return res.status(403).json({ error: 'Account suspended. Contact your organization administrator.' });
    }

    const token = signAuthToken({
      uid: dbUser.uid,
      email: dbUser.email,
      exp: Date.now() + 24 * 60 * 60 * 1000,
      tv: dbUser.tokenVersion,
    });
    const orgList = await loadUserOrganizations(dbUser.id);

    await recordAuditLog({
      organizationId: orgList[0]?.id ?? null,
      userId: dbUser.id,
      actorEmail: dbUser.email,
      action: 'USER_LOGIN',
      entityType: 'USER',
      entityId: String(dbUser.id),
      newValues: { authProvider: 'EMAIL' },
      ipAddress: req.ip,
    });

    res.json({
      token,
      user: {
        id: dbUser.id,
        uid: dbUser.uid,
        email: dbUser.email,
        fullName: dbUser.fullName,
        authProvider: dbUser.authProvider,
        tokenVersion: dbUser.tokenVersion,
        isSuperAdmin: dbUser.isSuperAdmin,
        isDemoSession: false,
      },
      organizations: orgList,
    });
  } catch (error) {
    console.error('Email login failed:', error);
    res.status(500).json({ error: 'Unable to sign in' });
  }
});

coreRouter.post('/auth/password-reset/request', async (req, res) => {
  const parsed = z.object({ email: z.string().trim().email() }).safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Enter a valid email address' });
  }

  const email = parsed.data.email.toLowerCase();
  const genericMessage =
    'If an account exists for this email, a 15-minute recovery code has been prepared. Check your inbox if email delivery is enabled, ask your organization admin for a recovery code, or sign in with Google if linked.';

  try {
    const [dbUser] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (dbUser && dbUser.status === 'ACTIVE') {
      const code = crypto.randomBytes(4).toString('hex').toUpperCase();
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
      await db
        .update(users)
        .set({
          resetTokenHash: hashResetCode(code),
          resetTokenExpiresAt: expiresAt,
          updatedAt: new Date(),
        })
        .where(eq(users.id, dbUser.id));

      const primaryOrg = await findPrimaryOrgForUser(dbUser.id);
      const isDemoAccount = dbUser.uid.startsWith('demo_') || Boolean(primaryOrg?.isDemo);
      let shouldDispatch = true;
      if (primaryOrg) {
        const orgSettings = await getOrDefaultOrgNotificationSettings(primaryOrg.id);
        shouldDispatch = orgSettings.autoSendPasswordResets;
      }
      if (shouldDispatch && checkOutboundRateLimit(`pw_reset:${email}`, 6, 60 * 60 * 1000)) {
        await sendPasswordResetMessages({
          organizationId: primaryOrg?.id ?? null,
          organizationName: primaryOrg?.name ?? null,
          isDemo: isDemoAccount,
          email: dbUser.email,
          phone: dbUser.phone,
          code,
          expiresAt,
          origin: resolvePublicAppOrigin(req),
          isAdminIssued: false,
        }).catch((err) => console.error('Password reset outbound delivery failed:', err));
      }
    }

    res.json({ ok: true, message: genericMessage });
  } catch (error) {
    console.error('Password reset request failed:', error);
    res.status(500).json({ error: 'Unable to process recovery request' });
  }
});

coreRouter.post('/auth/password-reset/confirm', async (req, res) => {
  const parsed = z
    .object({
      email: z.string().trim().email(),
      code: z.string().trim().min(6, 'Enter the recovery code').max(32),
      newPassword: z.string().min(8, 'New password must be at least 8 characters').max(128),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reset request' });
  }

  const email = parsed.data.email.toLowerCase();

  try {
    const [dbUser] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (
      !dbUser ||
      !dbUser.resetTokenHash ||
      !dbUser.resetTokenExpiresAt ||
      dbUser.resetTokenExpiresAt <= new Date()
    ) {
      return res.status(400).json({ error: 'Invalid or expired recovery code' });
    }

    const incomingHash = Buffer.from(hashResetCode(parsed.data.code), 'hex');
    const storedHash = Buffer.from(dbUser.resetTokenHash, 'hex');
    if (incomingHash.length !== storedHash.length || !crypto.timingSafeEqual(incomingHash, storedHash)) {
      return res.status(400).json({ error: 'Invalid or expired recovery code' });
    }

    const [updatedUser] = await db
      .update(users)
      .set({
        passwordHash: hashPassword(parsed.data.newPassword),
        authProvider: dbUser.authProvider === 'GOOGLE' ? 'BOTH' : dbUser.authProvider,
        resetTokenHash: null,
        resetTokenExpiresAt: null,
        tokenVersion: sql`${users.tokenVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(users.id, dbUser.id))
      .returning();

    const nextVersion = updatedUser?.tokenVersion ?? dbUser.tokenVersion + 1;
    disconnectUserWebSockets(dbUser.id, 'Password changed — session refreshed');

    const token = signAuthToken({
      uid: dbUser.uid,
      email: dbUser.email,
      exp: Date.now() + 24 * 60 * 60 * 1000,
      tv: nextVersion,
    });
    const orgList = await loadUserOrganizations(dbUser.id);

    await recordAuditLog({
      organizationId: orgList[0]?.id ?? null,
      userId: dbUser.id,
      actorEmail: dbUser.email,
      action: 'PASSWORD_RESET_COMPLETED',
      entityType: 'USER',
      entityId: String(dbUser.id),
      newValues: { tokenVersion: nextVersion },
      ipAddress: req.ip,
    });

    res.json({
      ok: true,
      token,
      user: {
        id: dbUser.id,
        uid: dbUser.uid,
        email: dbUser.email,
        fullName: dbUser.fullName,
        authProvider: updatedUser?.authProvider || dbUser.authProvider,
        tokenVersion: nextVersion,
        isSuperAdmin: dbUser.isSuperAdmin,
        isDemoSession: false,
      },
      organizations: orgList,
    });
  } catch (error) {
    console.error('Password reset confirmation failed:', error);
    res.status(500).json({ error: 'Unable to reset password' });
  }
});

coreRouter.post('/invitations/accept', requireAuth, async (req: AuthRequest, res) => {
  if (req.authUser?.isDemoSession) {
    return res.status(403).json({ error: 'Sign in with your account to accept an organization invitation.' });
  }

  const parsed = z
    .object({
      inviteCode: z.string().trim().min(6, 'Enter a valid invitation code').max(128),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid invitation code' });
  }

  try {
    const [invite] = await db
      .select()
      .from(invitations)
      .where(eq(invitations.token, parsed.data.inviteCode))
      .limit(1);

    if (!invite || invite.status !== 'PENDING' || invite.expiresAt <= new Date()) {
      return res.status(404).json({ error: 'Invitation code is invalid, already used, or expired.' });
    }

    if (invite.email.toLowerCase() !== req.authUser!.email.toLowerCase()) {
      return res.status(403).json({
        error: `This invitation belongs to ${invite.email}. Sign in with that email to accept it.`,
      });
    }

    const [activeExisting] = await db
      .select({ id: memberships.id })
      .from(memberships)
      .where(
        and(
          eq(memberships.organizationId, invite.organizationId),
          eq(memberships.userId, req.authUser!.id),
          eq(memberships.status, 'ACTIVE'),
        ),
      )
      .limit(1);

    if (!activeExisting) {
      await assertUserQuota(invite.organizationId, { excludePendingInviteId: invite.id });
    }

    await db.transaction(async (tx) => {
      const [existingMembership] = await tx
        .select()
        .from(memberships)
        .where(
          and(
            eq(memberships.organizationId, invite.organizationId),
            eq(memberships.userId, req.authUser!.id)
          )
        )
        .limit(1);

      if (existingMembership) {
        await tx
          .update(memberships)
          .set({
            role: invite.role,
            departmentId: invite.departmentId,
            status: 'ACTIVE',
            updatedAt: new Date(),
          })
          .where(eq(memberships.id, existingMembership.id));
      } else {
        await tx.insert(memberships).values({
          organizationId: invite.organizationId,
          userId: req.authUser!.id,
          role: invite.role,
          departmentId: invite.departmentId,
          status: 'ACTIVE',
        });
      }

      await tx
        .update(invitations)
        .set({ status: 'ACCEPTED' })
        .where(eq(invitations.id, invite.id));
    });

    await recordAuditLog({
      organizationId: invite.organizationId,
      userId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'INVITATION_ACCEPTED',
      entityType: 'INVITATION',
      entityId: invite.id,
      newValues: { role: invite.role, email: req.authUser!.email },
      ipAddress: req.ip,
    });

    res.json({ ok: true, organizationId: invite.organizationId, role: invite.role });
  } catch (error) {
    if (error instanceof AppError) {
      return res.status(error.status).json({
        error: error.message,
        code: error.code,
        requestId: req.requestId || 'unknown',
        ...(error.details ? { details: error.details } : {}),
      });
    }
    console.error('Invitation acceptance failed:', error);
    res.status(500).json({ error: 'Unable to accept invitation', code: 'INTERNAL_ERROR' });
  }
});

const createOrgSchema = z.object({
  name: z.string().min(2).max(120),
  industry: z.string().min(2).max(80).default('Logistics & Freight'),
  country: z.string().min(2).max(60).default('Kenya'),
  currency: z.enum(['KES', 'USD', 'UGX', 'TZS', 'EUR']).default('KES'),
  distanceUnit: z.enum(['km', 'mi']).default('km'),
  fuelUnit: z.enum(['litres', 'gallons']).default('litres'),
  registrationPin: z.string().max(40).optional(),
  planCode: z.enum(['starter', 'business', 'professional', 'enterprise']).default('business'),
  departments: z.array(z.string().min(2).max(60)).optional(),
});

coreRouter.post('/organizations', requireAuth, async (req: AuthRequest, res) => {
  if (req.authUser?.isDemoSession) {
    return res.status(403).json({ error: 'Sign in with a personal or work account to create a new production organization.' });
  }

  const parsed = createOrgSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid organization details', details: parsed.error.flatten() });
  }

  try {
    await ensurePlansSeeded();
    const data = parsed.data;
    const baseSlug = data.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    const slug = `${baseSlug}-${crypto.randomBytes(2).toString('hex')}`;

    const [plan] = await db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.code, data.planCode))
      .limit(1);

    const created = await db.transaction(async (tx) => {
      const [org] = await tx
        .insert(organizations)
        .values({
          name: data.name,
          slug,
          industry: data.industry,
          country: data.country,
          currency: data.currency,
          distanceUnit: data.distanceUnit,
          fuelUnit: data.fuelUnit,
          registrationPin: data.registrationPin || null,
          isDemo: false,
          status: 'ACTIVE',
          createdByUid: req.authUser!.uid,
        })
        .returning();

      await tx.insert(memberships).values({
        organizationId: org.id,
        userId: req.authUser!.id,
        role: 'ORGANIZATION_OWNER',
        status: 'ACTIVE',
      });

      const deptNames = data.departments?.length ? data.departments : ['Operations', 'Logistics'];
      await tx.insert(departments).values(
        deptNames.map((name, idx) => ({
          organizationId: org.id,
          name,
          costCenterCode: `CC-${String(idx + 1).padStart(2, '0')}`,
        }))
      );

      if (plan) {
        const now = new Date();
        const trialEnd = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);
        await tx.insert(organizationSubscriptions).values({
          organizationId: org.id,
          planId: plan.id,
          status: 'TRIAL',
          trialEndsAt: trialEnd,
          currentPeriodStart: now,
          currentPeriodEnd: trialEnd,
          billingEmail: req.authUser!.email,
        });
      }

      return org;
    });

    await recordAuditLog({
      organizationId: created.id,
      userId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'ORGANIZATION_ONBOARDED',
      entityType: 'ORGANIZATION',
      entityId: created.id,
      newValues: { name: created.name, currency: created.currency },
      ipAddress: req.ip,
    });

    res.status(201).json({
      organization: {
        ...created,
        role: 'ORGANIZATION_OWNER',
        permissions: ROLE_PERMISSIONS.ORGANIZATION_OWNER,
      },
    });
  } catch (error) {
    console.error('Failed to onboard organization:', error);
    res.status(500).json({ error: 'Unable to create organization' });
  }
});

coreRouter.get('/organizations/current', requireAuth, requireOrgContext, async (req: AuthRequest, res) => {
  try {
    const [org] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, req.orgContext!.organizationId))
      .limit(1);
    const orgDepts = await db
      .select()
      .from(departments)
      .where(eq(departments.organizationId, req.orgContext!.organizationId));
    res.json({ organization: org, departments: orgDepts });
  } catch (error) {
    console.error('Failed to load organization settings:', error);
    res.status(500).json({ error: 'Unable to load organization settings' });
  }
});

const updateOrgSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  industry: z.string().min(2).max(80).optional(),
  country: z.string().min(2).max(60).optional(),
  currency: z.enum(['KES', 'USD', 'UGX', 'TZS', 'EUR']).optional(),
  distanceUnit: z.enum(['km', 'mi']).optional(),
  fuelUnit: z.enum(['litres', 'gallons']).optional(),
  fuelAnomalyThresholdPct: z.coerce.number().min(5).max(80).optional(),
  registrationPin: z.string().max(40).optional(),
});

coreRouter.patch(
  '/organizations/current',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (req: AuthRequest, res) => {
    const parsed = updateOrgSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid settings update', details: parsed.error.flatten() });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const [prev] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
      const patchData: Record<string, unknown> = { updatedAt: new Date() };
      if (parsed.data.name) patchData.name = parsed.data.name;
      if (parsed.data.industry) patchData.industry = parsed.data.industry;
      if (parsed.data.country) patchData.country = parsed.data.country;
      if (parsed.data.currency) patchData.currency = parsed.data.currency;
      if (parsed.data.distanceUnit) patchData.distanceUnit = parsed.data.distanceUnit;
      if (parsed.data.fuelUnit) patchData.fuelUnit = parsed.data.fuelUnit;
      if (parsed.data.fuelAnomalyThresholdPct !== undefined) {
        patchData.fuelAnomalyThresholdPct = parsed.data.fuelAnomalyThresholdPct.toFixed(2);
      }
      if (parsed.data.registrationPin !== undefined) patchData.registrationPin = parsed.data.registrationPin;

      const [updated] = await db
        .update(organizations)
        .set(patchData)
        .where(eq(organizations.id, orgId))
        .returning();

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'ORGANIZATION_SETTINGS_UPDATED',
        entityType: 'ORGANIZATION',
        entityId: orgId,
        previousValues: prev,
        newValues: updated,
        ipAddress: req.ip,
      });

      res.json({ organization: updated });
    } catch (error) {
      console.error('Failed to update organization:', error);
      res.status(500).json({ error: 'Unable to update organization settings' });
    }
  }
);

coreRouter.post(
  '/departments',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (req: AuthRequest, res) => {
    const parsed = z
      .object({ name: z.string().min(2).max(60), costCenterCode: z.string().max(24).optional() })
      .safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid department payload' });
    }

    try {
      const [dept] = await db
        .insert(departments)
        .values({
          organizationId: req.orgContext!.organizationId,
          name: parsed.data.name,
          costCenterCode: parsed.data.costCenterCode || null,
        })
        .returning();
      res.status(201).json({ department: dept });
    } catch (error) {
      console.error('Department create failed:', error);
      res.status(500).json({ error: 'Unable to create department' });
    }
  }
);

coreRouter.get(
  '/team',
  requireAuth,
  requireOrgContext,
  requirePermission('users:manage'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const memberRows = await db
        .select({
          membership: memberships,
          user: users,
        })
        .from(memberships)
        .innerJoin(users, eq(memberships.userId, users.id))
        .where(eq(memberships.organizationId, orgId));

      const pendingInvites = await db
        .select()
        .from(invitations)
        .where(eq(invitations.organizationId, orgId))
        .orderBy(desc(invitations.createdAt));

      const usage = await getOrganizationUsageAndLimits(orgId);

      res.json({
        members: memberRows.map((r) => ({
          id: r.membership.id,
          userId: r.user.id,
          email: r.user.email,
          fullName: r.user.fullName,
          role: r.membership.role,
          departmentId: r.membership.departmentId,
          customPermissions: r.membership.customPermissions,
          status: r.membership.status,
          createdAt: r.membership.createdAt,
        })),
        invitations: pendingInvites,
        usage,
        rolesCatalog: (Object.keys(ROLE_LABELS) as RoleKey[]).map((key) => ({
          key,
          label: ROLE_LABELS[key],
          description: ROLE_DESCRIPTIONS[key],
          permissions: ROLE_PERMISSIONS[key],
        })),
      });
    } catch (error) {
      console.error('Failed to load team:', error);
      res.status(500).json({ error: 'Unable to load organization team' });
    }
  }
);

coreRouter.post(
  '/team/invite',
  requireAuth,
  requireOrgContext,
  requirePermission('users:manage'),
  async (req: AuthRequest, res) => {
    const parsed = z
      .object({
        email: z.string().email(),
        role: z.enum([
          'ORGANIZATION_OWNER',
          'FLEET_MANAGER',
          'OPERATIONS_MANAGER',
          'FINANCE_OFFICER',
          'MAINTENANCE_OFFICER',
          'DRIVER',
          'AUDITOR',
        ]),
        departmentId: z.string().uuid().optional().nullable(),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid invitation payload' });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const normalizedEmail = parsed.data.email.trim().toLowerCase();

      const [alreadyMember] = await db
        .select({ id: memberships.id, status: memberships.status })
        .from(memberships)
        .innerJoin(users, eq(memberships.userId, users.id))
        .where(and(eq(memberships.organizationId, orgId), eq(users.email, normalizedEmail)))
        .limit(1);

      if (alreadyMember && alreadyMember.status === 'ACTIVE') {
        return res.status(409).json({
          error: `${normalizedEmail} is already an active member of this organization.`,
          code: 'CONFLICT',
        });
      }

      await assertUserQuota(orgId);

      const token = crypto.randomBytes(20).toString('hex');
      const [invite] = await db
        .insert(invitations)
        .values({
          organizationId: orgId,
          email: normalizedEmail,
          role: parsed.data.role,
          departmentId: parsed.data.departmentId ?? null,
          token,
          status: 'PENDING',
          invitedByUserId: req.authUser!.id,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        })
        .returning();

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'MEMBER_INVITED',
        entityType: 'INVITATION',
        entityId: invite.id,
        newValues: { email: invite.email, role: invite.role },
        ipAddress: req.ip,
      });

      let delivery = null;
      const orgSettings = await getOrDefaultOrgNotificationSettings(orgId);
      if (orgSettings.autoSendInvites) {
        delivery = await sendTeamInviteEmail({
          organizationId: orgId,
          organizationName: req.orgContext!.organizationName,
          isDemo: req.orgContext!.isDemo,
          email: invite.email,
          role: invite.role,
          token: invite.token,
          expiresAt: invite.expiresAt,
          invitedByEmail: req.authUser!.email,
          inviterUserId: req.authUser!.id,
          origin: resolvePublicAppOrigin(req),
        }).catch((err) => {
          console.error('Team invite email dispatch failed:', err);
          return null;
        });
      }

      const usage = await getOrganizationUsageAndLimits(orgId);
      res.status(201).json({ invitation: invite, usage, delivery });
    } catch (error) {
      if (error instanceof AppError) {
        return res.status(error.status).json({
          error: error.message,
          code: error.code,
          requestId: req.requestId || 'unknown',
          ...(error.details ? { details: error.details } : {}),
        });
      }
      console.error('Invitation failed:', error);
      res.status(500).json({ error: 'Unable to send invitation', code: 'INTERNAL_ERROR' });
    }
  }
);

coreRouter.post(
  '/team/invitations/:id/resend',
  requireAuth,
  requireOrgContext,
  requirePermission('users:manage'),
  async (req: AuthRequest, res) => {
    if (!isValidUuid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid invitation identifier', code: 'VALIDATION_ERROR' });
    }
    try {
      const orgId = req.orgContext!.organizationId;
      const [invite] = await db
        .select()
        .from(invitations)
        .where(
          and(
            eq(invitations.id, req.params.id),
            eq(invitations.organizationId, orgId),
            eq(invitations.status, 'PENDING'),
          ),
        )
        .limit(1);

      if (!invite) {
        return res.status(404).json({ error: 'Pending invitation not found', code: 'NOT_FOUND' });
      }
      if (invite.expiresAt <= new Date()) {
        return res.status(400).json({ error: 'This invitation has expired. Create a new invitation instead.', code: 'VALIDATION_ERROR' });
      }
      if (!checkOutboundRateLimit(`invite_resend:${orgId}:${invite.id}`, 5, 60 * 60 * 1000)) {
        return res.status(429).json({ error: 'Too many resend attempts for this invitation. Please wait before trying again.', code: 'RATE_LIMITED' });
      }

      const delivery = await sendTeamInviteEmail({
        organizationId: orgId,
        organizationName: req.orgContext!.organizationName,
        isDemo: req.orgContext!.isDemo,
        email: invite.email,
        role: invite.role,
        token: invite.token,
        expiresAt: invite.expiresAt,
        invitedByEmail: req.authUser!.email,
        inviterUserId: req.authUser!.id,
        origin: resolvePublicAppOrigin(req),
      });

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'INVITATION_RESENT',
        entityType: 'INVITATION',
        entityId: invite.id,
        newValues: { email: invite.email, role: invite.role, deliveryStatus: delivery?.status ?? 'SKIPPED' },
        ipAddress: req.ip,
      });

      return res.json({ ok: true, email: invite.email, delivery });
    } catch (error) {
      console.error('Resend invitation failed:', error);
      return res.status(500).json({ error: 'Unable to resend invitation', code: 'INTERNAL_ERROR' });
    }
  }
);

coreRouter.delete(
  '/team/invitations/:id',
  requireAuth,
  requireOrgContext,
  requirePermission('users:manage'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const [revoked] = await db
        .update(invitations)
        .set({ status: 'REVOKED' })
        .where(
          and(
            eq(invitations.id, req.params.id),
            eq(invitations.organizationId, orgId),
            eq(invitations.status, 'PENDING'),
          ),
        )
        .returning();

      if (!revoked) {
        return res.status(404).json({ error: 'Pending invitation not found', code: 'NOT_FOUND' });
      }

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'INVITATION_REVOKED',
        entityType: 'INVITATION',
        entityId: revoked.id,
        newValues: { email: revoked.email, role: revoked.role },
        ipAddress: req.ip,
      });

      const usage = await getOrganizationUsageAndLimits(orgId);
      res.json({ ok: true, invitation: revoked, usage });
    } catch (error) {
      console.error('Revoke invitation failed:', error);
      res.status(500).json({ error: 'Unable to revoke invitation', code: 'INTERNAL_ERROR' });
    }
  }
);

coreRouter.patch(
  '/team/members/:id',
  requireAuth,
  requireOrgContext,
  requirePermission('roles:manage'),
  async (req: AuthRequest, res) => {
    const parsed = z
      .object({
        role: z
          .enum([
            'ORGANIZATION_OWNER',
            'FLEET_MANAGER',
            'OPERATIONS_MANAGER',
            'FINANCE_OFFICER',
            'MAINTENANCE_OFFICER',
            'DRIVER',
            'AUDITOR',
          ])
          .optional(),
        status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
        departmentId: z.string().uuid().nullable().optional(),
        customPermissions: z.array(z.string()).optional(),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid membership update' });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const [existing] = await db
        .select()
        .from(memberships)
        .where(and(eq(memberships.id, req.params.id), eq(memberships.organizationId, orgId)))
        .limit(1);

      if (!existing) {
        return res.status(404).json({ error: 'Member not found' });
      }

      if (parsed.data.departmentId) {
        const [dept] = await db
          .select({ id: departments.id })
          .from(departments)
          .where(and(eq(departments.id, parsed.data.departmentId), eq(departments.organizationId, orgId)))
          .limit(1);
        if (!dept) {
          return res.status(400).json({ error: 'Department does not belong to this organization' });
        }
      }

      const [updated] = await db
        .update(memberships)
        .set({
          ...(parsed.data.role ? { role: parsed.data.role } : {}),
          ...(parsed.data.status ? { status: parsed.data.status } : {}),
          ...(parsed.data.departmentId !== undefined ? { departmentId: parsed.data.departmentId } : {}),
          ...(parsed.data.customPermissions ? { customPermissions: parsed.data.customPermissions } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(memberships.id, req.params.id), eq(memberships.organizationId, orgId)))
        .returning();

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'MEMBER_ROLE_UPDATED',
        entityType: 'MEMBERSHIP',
        entityId: updated.id,
        previousValues: existing,
        newValues: updated,
        ipAddress: req.ip,
      });

      if (parsed.data.status === 'SUSPENDED') {
        disconnectUserWebSockets(existing.userId, 'Membership suspended');
      }

      res.json({ membership: updated });
    } catch (error) {
      console.error('Update member failed:', error);
      res.status(500).json({ error: 'Unable to update member role' });
    }
  }
);

coreRouter.post(
  '/team/members/:id/reset-code',
  requireAuth,
  requireOrgContext,
  requirePermission('users:manage'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const [row] = await db
        .select({
          membership: memberships,
          user: users,
        })
        .from(memberships)
        .innerJoin(users, eq(memberships.userId, users.id))
        .where(and(eq(memberships.id, req.params.id), eq(memberships.organizationId, orgId)))
        .limit(1);

      if (!row) {
        return res.status(404).json({ error: 'Team member not found' });
      }

      const code = crypto.randomBytes(4).toString('hex').toUpperCase();
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

      await db
        .update(users)
        .set({
          resetTokenHash: hashResetCode(code),
          resetTokenExpiresAt: expiresAt,
          updatedAt: new Date(),
        })
        .where(eq(users.id, row.user.id));

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'MEMBER_RECOVERY_CODE_ISSUED',
        entityType: 'USER',
        entityId: String(row.user.id),
        newValues: { targetEmail: row.user.email, expiresAt: expiresAt.toISOString() },
        ipAddress: req.ip,
      });

      let delivery: { email: unknown; sms: unknown } | null = null;
      const orgSettings = await getOrDefaultOrgNotificationSettings(orgId);
      if (orgSettings.autoSendPasswordResets) {
        delivery = await sendPasswordResetMessages({
          organizationId: orgId,
          organizationName: req.orgContext!.organizationName,
          isDemo: req.orgContext!.isDemo,
          email: row.user.email,
          phone: row.user.phone,
          code,
          expiresAt,
          triggeredByUserId: req.authUser!.id,
          origin: resolvePublicAppOrigin(req),
          isAdminIssued: true,
        }).catch((err) => {
          console.error('Admin recovery code outbound dispatch failed:', err);
          return null;
        });
      }

      res.json({
        code,
        email: row.user.email,
        expiresAt: expiresAt.toISOString(),
        delivery,
      });
    } catch (error) {
      console.error('Recovery code generation failed:', error);
      res.status(500).json({ error: 'Unable to generate recovery code' });
    }
  }
);

coreRouter.post(
  '/team/members/:id/revoke-sessions',
  requireAuth,
  requireOrgContext,
  requirePermission('users:manage'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const [row] = await db
        .select({
          membership: memberships,
          user: users,
        })
        .from(memberships)
        .innerJoin(users, eq(memberships.userId, users.id))
        .where(and(eq(memberships.id, req.params.id), eq(memberships.organizationId, orgId)))
        .limit(1);

      if (!row) {
        return res.status(404).json({ error: 'Team member not found', code: 'NOT_FOUND' });
      }

      const nextVersion = await revokeUserSessions(row.user.id, row.user.uid);
      const disconnectedSockets = disconnectUserWebSockets(row.user.id, 'Sessions revoked by administrator');

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'MEMBER_SESSIONS_REVOKED',
        entityType: 'USER',
        entityId: String(row.user.id),
        newValues: { targetEmail: row.user.email, tokenVersion: nextVersion, disconnectedSockets },
        ipAddress: req.ip,
      });

      res.json({
        ok: true,
        email: row.user.email,
        tokenVersion: nextVersion,
        disconnectedSockets,
      });
    } catch (error) {
      console.error('Revoke member sessions failed:', error);
      res.status(500).json({ error: 'Unable to revoke member sessions', code: 'INTERNAL_ERROR' });
    }
  }
);
