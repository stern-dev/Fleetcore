import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { and, eq, or } from 'drizzle-orm';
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

export function signAuthToken(payload: { uid: string; email: string; exp: number }): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', DEMO_SIGNING_KEY).update(encoded).digest('base64url');
  return `fc_auth.${encoded}.${sig}`;
}

export function verifyAuthToken(token: string): { uid: string; email: string; exp: number } | null {
  if (!token.startsWith('fc_auth.')) return null;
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
        isSuperAdmin: demoPayload.role === 'SUPER_ADMIN',
        isDemoSession: true,
        demoRole: demoPayload.role,
        demoOrgId: demoPayload.orgId,
      };
      return next();
    } catch (error) {
      console.error('Demo auth lookup failed:', error);
      return res.status(500).json({ error: 'Authentication verification failed' });
    }
  }

  // Check local PostgreSQL password session token
  if (token.startsWith('fc_auth.')) {
    const authPayload = verifyAuthToken(token);
    if (!authPayload) {
      return res.status(401).json({ error: 'Unauthorized: Invalid or expired session token' });
    }
    try {
      const [dbUser] = await db.select().from(users).where(eq(users.uid, authPayload.uid)).limit(1);
      if (!dbUser) {
        return res.status(401).json({ error: 'Unauthorized: Account not found' });
      }
      if (dbUser.status === 'SUSPENDED') {
        return res.status(403).json({ error: 'Account suspended. Contact your organization administrator.' });
      }
      req.authUser = {
        id: dbUser.id,
        uid: dbUser.uid,
        email: dbUser.email,
        fullName: dbUser.fullName,
        isSuperAdmin: dbUser.isSuperAdmin,
        isDemoSession: false,
      };
      return next();
    } catch (error) {
      console.error('Local auth lookup failed:', error);
      return res.status(500).json({ error: 'Authentication verification failed' });
    }
  }

  // Real Firebase ID Token verification
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const email = decoded.email || `${decoded.uid}@fleetcore.local`;
    const dbUser = await getOrCreateUser(decoded.uid, email, decoded.name, decoded.picture);
    if (dbUser.status === 'SUSPENDED') {
      return res.status(403).json({ error: 'Account suspended. Contact your organization administrator.' });
    }
    req.authUser = {
      id: dbUser.id,
      uid: dbUser.uid,
      email: dbUser.email,
      fullName: dbUser.fullName,
      isSuperAdmin: dbUser.isSuperAdmin,
      isDemoSession: false,
    };
    return next();
  } catch (error) {
    console.error('Firebase token verification error:', error);
    return res.status(401).json({ error: 'Unauthorized: Invalid authentication token' });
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
