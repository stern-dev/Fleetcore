import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { and, eq, or, sql } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { memberships, organizations, users } from '../db/schema.ts';
import { hasPermission, type Permission, type RoleKey } from '../shared/rbac.ts';

const DEMO_SIGNING_KEY = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

export interface AuthenticatedUser {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  authProvider: string;
  tokenVersion: number;
  isSuperAdmin: boolean;
  isDemoSession: boolean;
  demoRole?: RoleKey;
  demoOrgId?: string;
}

export interface OrgContext {
  organizationId: string;
  organizationName: string;
  currency: string;
  distanceUnit: string;
  fuelUnit: string;
  fuelAnomalyThresholdPct: number;
  isDemo: boolean;
  role: RoleKey;
  customPermissions: string[];
}

export interface AuthRequest extends Request {
  authUser?: AuthenticatedUser;
  orgContext?: OrgContext;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function hashResetCode(code: string): string {
  return crypto.createHash('sha256').update(code.trim().toUpperCase()).digest('hex');
}

export interface LocalAuthTokenPayload {
  uid: string;
  email: string;
  exp: number;
  tv?: number;
}

export function signAuthToken(payload: LocalAuthTokenPayload): string {
  const normalized: LocalAuthTokenPayload = {
    uid: payload.uid,
    email: payload.email,
    exp: payload.exp,
    tv: typeof payload.tv === 'number' && Number.isInteger(payload.tv) && payload.tv >= 1 ? payload.tv : 1,
  };
  const encoded = Buffer.from(JSON.stringify(normalized)).toString('base64url');
  const sig = crypto.createHmac('sha256', DEMO_SIGNING_KEY).update(encoded).digest('base64url');
  return `fc_auth.${encoded}.${sig}`;
}

export function verifyAuthToken(token: string): LocalAuthTokenPayload | null {
  if (!token.startsWith('fc_auth.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', DEMO_SIGNING_KEY).update(encoded).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as LocalAuthTokenPayload;
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function isTokenVersionCurrent(tokenTv: number | undefined, currentDbVersion: number): boolean {
  const claimed = typeof tokenTv === 'number' && Number.isInteger(tokenTv) ? tokenTv : 1;
  return claimed === currentDbVersion;
}

async function verifyFirebaseTokenSafe(token: string) {
  try {
    return await adminAuth.verifyIdToken(token, true);
  } catch (err: unknown) {
    const code = err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
    if (code === 'auth/id-token-revoked' || code === 'auth/user-disabled' || code === 'auth/id-token-expired') {
      throw err;
    }
    // Fallback to stateless JWT verification when Admin SDK lacks service-account credentials for checkRevoked
    if (
      code.includes('credential') ||
      code.includes('insufficient-permission') ||
      code.includes('app/') ||
      code.includes('internal-error')
    ) {
      return await adminAuth.verifyIdToken(token, false);
    }
    throw err;
  }
}

export async function revokeUserSessions(userId: number, uid?: string): Promise<number> {
  const [updated] = await db
    .update(users)
    .set({
      tokenVersion: sql`${users.tokenVersion} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId))
    .returning({ tokenVersion: users.tokenVersion, uid: users.uid });

  const targetUid = uid || updated?.uid;
  if (targetUid && !targetUid.startsWith('local_') && !targetUid.startsWith('demo_')) {
    await adminAuth.revokeRefreshTokens(targetUid).catch(() => undefined);
  }

  return updated?.tokenVersion ?? 1;
}

export function signDemoToken(payload: { uid: string; email: string; role: RoleKey; orgId: string; exp: number }): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', DEMO_SIGNING_KEY).update(encoded).digest('base64url');
  return `fc_demo.${encoded}.${sig}`;
}

export function verifyDemoToken(token: string): { uid: string; email: string; role: RoleKey; orgId: string; exp: number } | null {
  if (!token.startsWith('fc_demo.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', DEMO_SIGNING_KEY).update(encoded).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function getOrCreateUser(uid: string, email: string, fullName?: string, avatarUrl?: string) {
  const normalizedEmail = email.trim().toLowerCase();
  const safeName = fullName || normalizedEmail.split('@')[0] || 'FleetCore User';

  const [existing] = await db
    .select()
    .from(users)
    .where(or(eq(users.uid, uid), eq(users.email, normalizedEmail)))
    .limit(1);

  if (existing) {
    const [updated] = await db
      .update(users)
      .set({
        fullName: existing.fullName && existing.fullName !== 'FleetCore User' ? existing.fullName : safeName,
        ...(avatarUrl ? { avatarUrl } : {}),
        authProvider: existing.passwordHash ? 'BOTH' : 'GOOGLE',
        updatedAt: new Date(),
      })
      .where(eq(users.id, existing.id))
      .returning();
    return updated;
  }

  const [inserted] = await db
    .insert(users)
    .values({
      uid,
      email: normalizedEmail,
      fullName: safeName,
      avatarUrl: avatarUrl || null,
      authProvider: 'GOOGLE',
      emailVerified: true,
    })
    .returning();
  return inserted;
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: Missing bearer token' });
  }

  const token = authHeader.slice('Bearer '.length).trim();

  // Check scoped demo token first
  if (token.startsWith('fc_demo.')) {
    const demoPayload = verifyDemoToken(token);
    if (!demoPayload) {
      return res.status(401).json({ error: 'Unauthorized: Invalid or expired demo session' });
    }
    try {
      const [dbUser] = await db.select().from(users).where(eq(users.uid, demoPayload.uid)).limit(1);
      if (!dbUser || dbUser.status === 'SUSPENDED') {
        return res.status(401).json({ error: 'Unauthorized: Demo account unavailable' });
      }
      req.authUser = {
        id: dbUser.id,
        uid: dbUser.uid,
        email: dbUser.email,
        fullName: dbUser.fullName,
        authProvider: 'DEMO',
        tokenVersion: dbUser.tokenVersion,
        isSuperAdmin: demoPayload.role === 'SUPER_ADMIN',
        isDemoSession: true,
        demoRole: demoPayload.role,
        demoOrgId: demoPayload.orgId,
      };
      return next();
    } catch (error) {
      console.error('Demo auth lookup failed:', error);
      return res.status(500).json({ error: 'Authentication verification failed', code: 'INTERNAL_ERROR' });
    }
  }

  // Check local PostgreSQL password session token
  if (token.startsWith('fc_auth.')) {
    const authPayload = verifyAuthToken(token);
    if (!authPayload) {
      return res.status(401).json({ error: 'Unauthorized: Invalid or expired session token', code: 'UNAUTHORIZED' });
    }
    try {
      const [dbUser] = await db.select().from(users).where(eq(users.uid, authPayload.uid)).limit(1);
      if (!dbUser) {
        return res.status(401).json({ error: 'Unauthorized: Account not found', code: 'UNAUTHORIZED' });
      }
      if (dbUser.status === 'SUSPENDED') {
        return res.status(403).json({ error: 'Account suspended. Contact your organization administrator.', code: 'FORBIDDEN' });
      }
      if (!isTokenVersionCurrent(authPayload.tv, dbUser.tokenVersion)) {
        return res.status(401).json({
          error: 'Unauthorized: Session has been revoked. Please sign in again.',
          code: 'SESSION_REVOKED',
        });
      }
      req.authUser = {
        id: dbUser.id,
        uid: dbUser.uid,
        email: dbUser.email,
        fullName: dbUser.fullName,
        authProvider: dbUser.authProvider,
        tokenVersion: dbUser.tokenVersion,
        isSuperAdmin: dbUser.isSuperAdmin,
        isDemoSession: false,
      };
      return next();
    } catch (error) {
      console.error('Local auth lookup failed:', error);
      return res.status(500).json({ error: 'Authentication verification failed', code: 'INTERNAL_ERROR' });
    }
  }

  // Real Firebase ID Token verification
  try {
    const decoded = await verifyFirebaseTokenSafe(token);
    const email = decoded.email || `${decoded.uid}@fleetcore.local`;
    const dbUser = await getOrCreateUser(decoded.uid, email, decoded.name, decoded.picture);
    if (dbUser.status === 'SUSPENDED') {
      return res.status(403).json({ error: 'Account suspended. Contact your organization administrator.', code: 'FORBIDDEN' });
    }
    req.authUser = {
      id: dbUser.id,
      uid: dbUser.uid,
      email: dbUser.email,
      fullName: dbUser.fullName,
      authProvider: dbUser.authProvider,
      tokenVersion: dbUser.tokenVersion,
      isSuperAdmin: dbUser.isSuperAdmin,
      isDemoSession: false,
    };
    return next();
  } catch (error: unknown) {
    const code = error && typeof error === 'object' && 'code' in error ? String((error as { code?: unknown }).code) : '';
    if (code === 'auth/id-token-revoked') {
      return res.status(401).json({
        error: 'Unauthorized: Session has been revoked. Please sign in again.',
        code: 'SESSION_REVOKED',
      });
    }
    console.error('Firebase token verification error:', error);
    return res.status(401).json({ error: 'Unauthorized: Invalid authentication token', code: 'UNAUTHORIZED' });
  }
};

export const requireOrgContext = async (req: AuthRequest, res: Response, next: NextFunction) => {
  if (!req.authUser) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const requestedOrgId = (req.headers['x-organization-id'] as string) || (req.query.organizationId as string);

  try {
    // Demo session is strictly sandboxed to its demo organization
    if (req.authUser.isDemoSession && req.authUser.demoOrgId) {
      const targetId = req.authUser.demoOrgId;
      if (requestedOrgId && requestedOrgId !== targetId) {
        return res.status(403).json({ error: 'Forbidden: Demo sessions cannot access external production organizations' });
      }
      const [org] = await db.select().from(organizations).where(eq(organizations.id, targetId)).limit(1);
      if (!org || !org.isDemo) {
        return res.status(404).json({ error: 'Demo organization not found' });
      }
      req.orgContext = {
        organizationId: org.id,
        organizationName: org.name,
        currency: org.currency,
        distanceUnit: org.distanceUnit,
        fuelUnit: org.fuelUnit,
        fuelAnomalyThresholdPct: Number(org.fuelAnomalyThresholdPct),
        isDemo: true,
        role: req.authUser.demoRole || 'FLEET_MANAGER',
        customPermissions: [],
      };
      return next();
    }

    if (!requestedOrgId) {
      return res.status(400).json({ error: 'Missing x-organization-id header' });
    }

    const [row] = await db
      .select({
        org: organizations,
        membership: memberships,
      })
      .from(memberships)
      .innerJoin(organizations, eq(memberships.organizationId, organizations.id))
      .where(
        and(
          eq(memberships.userId, req.authUser.id),
          eq(memberships.organizationId, requestedOrgId),
          eq(memberships.status, 'ACTIVE')
        )
      )
      .limit(1);

    if (!row) {
      return res.status(403).json({ error: 'Forbidden: You do not belong to this organization' });
    }
    if (row.org.status === 'SUSPENDED' && !req.authUser.isSuperAdmin) {
      return res.status(403).json({ error: 'Organization is currently suspended. Contact platform support.' });
    }

    req.orgContext = {
      organizationId: row.org.id,
      organizationName: row.org.name,
      currency: row.org.currency,
      distanceUnit: row.org.distanceUnit,
      fuelUnit: row.org.fuelUnit,
      fuelAnomalyThresholdPct: Number(row.org.fuelAnomalyThresholdPct),
      isDemo: row.org.isDemo,
      role: row.membership.role as RoleKey,
      customPermissions: row.membership.customPermissions || [],
    };
    return next();
  } catch (error) {
    console.error('Failed to resolve organization context:', error);
    return res.status(500).json({ error: 'Failed to verify organization access' });
  }
};

export const requirePermission = (permission: Permission) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.orgContext) {
      return res.status(403).json({ error: 'Missing organization context' });
    }
    if (!hasPermission(req.orgContext.role, permission, req.orgContext.customPermissions)) {
      return res.status(403).json({ error: `Forbidden: Missing permission ${permission}` });
    }
    return next();
  };
};

export const requireSuperAdmin = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (!req.authUser?.isSuperAdmin) {
    return res.status(403).json({ error: 'Forbidden: Super Admin access required' });
  }
  return next();
};

const WS_UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface WsSessionResult {
  authorized: boolean;
  organizationId: string;
  userId?: number;
  email?: string;
  error?: string;
}

/**
 * Verifies a bearer token and checks that the authenticated user is authorized
 * to subscribe to the requested organization's real-time WebSocket stream.
 */
export async function resolveWsSessionContext(token: string, requestedOrgId: string): Promise<WsSessionResult> {
  const cleanToken = (token || '').trim();
  const cleanOrgId = (requestedOrgId || '').trim();

  if (!cleanToken) {
    return { authorized: false, organizationId: cleanOrgId, error: 'Missing authentication token' };
  }
  if (!cleanOrgId || !WS_UUID_REGEX.test(cleanOrgId)) {
    return { authorized: false, organizationId: cleanOrgId, error: 'Invalid or missing organizationId' };
  }

  try {
    if (cleanToken.startsWith('fc_demo.')) {
      const demoPayload = verifyDemoToken(cleanToken);
      if (!demoPayload) {
        return { authorized: false, organizationId: cleanOrgId, error: 'Invalid or expired demo token' };
      }
      if (demoPayload.orgId !== cleanOrgId) {
        return { authorized: false, organizationId: cleanOrgId, error: 'Demo session cannot access external organization' };
      }
      const [dbUser] = await db.select().from(users).where(eq(users.uid, demoPayload.uid)).limit(1);
      if (!dbUser || dbUser.status === 'SUSPENDED') {
        return { authorized: false, organizationId: cleanOrgId, error: 'Demo account unavailable' };
      }
      const [org] = await db.select().from(organizations).where(eq(organizations.id, cleanOrgId)).limit(1);
      if (!org || !org.isDemo) {
        return { authorized: false, organizationId: cleanOrgId, error: 'Demo organization unavailable' };
      }
      return { authorized: true, organizationId: cleanOrgId, userId: dbUser.id, email: dbUser.email };
    }

    let dbUserId: number | null = null;
    let dbUserEmail = '';
    let dbUserStatus = 'ACTIVE';

    if (cleanToken.startsWith('fc_auth.')) {
      const authPayload = verifyAuthToken(cleanToken);
      if (!authPayload) {
        return { authorized: false, organizationId: cleanOrgId, error: 'Invalid or expired session token' };
      }
      const [dbUser] = await db.select().from(users).where(eq(users.uid, authPayload.uid)).limit(1);
      if (!dbUser) {
        return { authorized: false, organizationId: cleanOrgId, error: 'Account not found' };
      }
      if (!isTokenVersionCurrent(authPayload.tv, dbUser.tokenVersion)) {
        return { authorized: false, organizationId: cleanOrgId, error: 'Session revoked' };
      }
      dbUserId = dbUser.id;
      dbUserEmail = dbUser.email;
      dbUserStatus = dbUser.status;
    } else {
      const decoded = await verifyFirebaseTokenSafe(cleanToken);
      const email = decoded.email || `${decoded.uid}@fleetcore.local`;
      const dbUser = await getOrCreateUser(decoded.uid, email, decoded.name, decoded.picture);
      dbUserId = dbUser.id;
      dbUserEmail = dbUser.email;
      dbUserStatus = dbUser.status;
    }

    if (!dbUserId || dbUserStatus === 'SUSPENDED') {
      return { authorized: false, organizationId: cleanOrgId, error: 'Account suspended' };
    }

    const [membership] = await db
      .select({ id: memberships.id })
      .from(memberships)
      .where(
        and(
          eq(memberships.userId, dbUserId),
          eq(memberships.organizationId, cleanOrgId),
          eq(memberships.status, 'ACTIVE')
        )
      )
      .limit(1);

    if (!membership) {
      return { authorized: false, organizationId: cleanOrgId, error: 'Forbidden: Organization access denied' };
    }

    return { authorized: true, organizationId: cleanOrgId, userId: dbUserId, email: dbUserEmail };
  } catch {
    return { authorized: false, organizationId: cleanOrgId, error: 'WebSocket token verification failed' };
  }
}

