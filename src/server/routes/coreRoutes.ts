import crypto from 'node:crypto';
import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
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
  signAuthToken,
  signDemoToken,
  verifyPassword,
} from '../auth.ts';
import { recordAuditLog } from '../audit.ts';
import { DEMO_ROLE_USERS, ensureDemoWorkspaceSeeded, ensurePlansSeeded } from '../seed.ts';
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

coreRouter.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'FleetCore API v1',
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

    const token = signAuthToken({
      uid: createdUser.uid,
      email: createdUser.email,
      exp: Date.now() + 24 * 60 * 60 * 1000,
    });
    const orgList = await loadUserOrganizations(createdUser.id);

    res.status(201).json({
      token,
      user: {
        id: createdUser.id,
        uid: createdUser.uid,
        email: createdUser.email,
        fullName: createdUser.fullName,
        isSuperAdmin: createdUser.isSuperAdmin,
        isDemoSession: false,
      },
      organizations: orgList,
    });
  } catch (error) {
    console.error('Registration failed:', error);
    res.status(500).json({ error: 'Unable to create account' });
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
    });
    const orgList = await loadUserOrganizations(dbUser.id);

    res.json({
      token,
      user: {
        id: dbUser.id,
        uid: dbUser.uid,
        email: dbUser.email,
        fullName: dbUser.fullName,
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

      if (process.env.RESEND_API_KEY) {
        const fromEmail = process.env.RESEND_FROM_EMAIL || 'FleetCore <noreply@fleetcore.app>';
        await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: fromEmail,
            to: [dbUser.email],
            subject: 'FleetCore Password Recovery Code',
            text: `Your FleetCore password recovery code is: ${code}\n\nThis code expires in 15 minutes.`,
          }),
        }).catch((err) => console.error('Resend delivery failed:', err));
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

    await db
      .update(users)
      .set({
        passwordHash: hashPassword(parsed.data.newPassword),
        authProvider: dbUser.authProvider === 'GOOGLE' ? 'BOTH' : dbUser.authProvider,
        resetTokenHash: null,
        resetTokenExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, dbUser.id));

    const token = signAuthToken({
      uid: dbUser.uid,
      email: dbUser.email,
      exp: Date.now() + 24 * 60 * 60 * 1000,
    });
    const orgList = await loadUserOrganizations(dbUser.id);

    res.json({
      ok: true,
      token,
      user: {
        id: dbUser.id,
        uid: dbUser.uid,
        email: dbUser.email,
        fullName: dbUser.fullName,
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
    console.error('Invitation acceptance failed:', error);
    res.status(500).json({ error: 'Unable to accept invitation' });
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
      const token = crypto.randomBytes(20).toString('hex');
      const [invite] = await db
        .insert(invitations)
        .values({
          organizationId: orgId,
          email: parsed.data.email.toLowerCase(),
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

      res.status(201).json({ invitation: invite });
    } catch (error) {
      console.error('Invitation failed:', error);
      res.status(500).json({ error: 'Unable to send invitation' });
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

      res.json({
        code,
        email: row.user.email,
        expiresAt: expiresAt.toISOString(),
      });
    } catch (error) {
      console.error('Recovery code generation failed:', error);
      res.status(500).json({ error: 'Unable to generate recovery code' });
    }
  }
);
