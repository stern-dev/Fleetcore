import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { onAuthStateChanged, signInWithPopup, signOut as firebaseSignOut, type User } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase.ts';
import { hasPermission, type Permission, type RoleKey } from '../shared/rbac.ts';
import { readSavedOrgId, resolvePreferredOrgId, writeSavedOrgId } from '../shared/workspaceSwitcher.ts';
import { clearOfflineDataForUser } from '../lib/offlineStore.ts';

export interface OrgMembershipSummary {
  id: string;
  name: string;
  slug: string;
  currency: string;
  distanceUnit: string;
  fuelUnit: string;
  fuelAnomalyThresholdPct: number;
  isDemo: boolean;
  status?: string;
  role: RoleKey;
  permissions: string[];
}

export interface SessionUser {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  authProvider?: string;
  tokenVersion?: number;
  isSuperAdmin: boolean;
  isDemoSession: boolean;
}

export interface ApiRequestError extends Error {
  status?: number;
  code?: string;
  requestId?: string;
  details?: Record<string, unknown>;
}

interface AuthContextValue {
  loading: boolean;
  user: SessionUser | null;
  organizations: OrgMembershipSummary[];
  activeOrg: OrgMembershipSummary | null;
  token: string | null;
  setActiveOrgId: (id: string) => void;
  switchOrganization: (id: string) => OrgMembershipSummary | null;
  signInWithGoogle: () => Promise<OrgMembershipSummary[]>;
  signInWithEmail: (email: string, password: string) => Promise<OrgMembershipSummary[]>;
  registerWithEmail: (payload: {
    fullName: string;
    email: string;
    password: string;
    inviteCode?: string;
  }) => Promise<OrgMembershipSummary[]>;
  requestPasswordReset: (email: string) => Promise<string>;
  confirmPasswordReset: (payload: {
    email: string;
    code: string;
    newPassword: string;
  }) => Promise<OrgMembershipSummary[]>;
  acceptInvitation: (inviteCode: string) => Promise<OrgMembershipSummary[]>;
  startDemoSession: (role: RoleKey) => Promise<{ role: RoleKey; org: OrgMembershipSummary }>;
  signOut: () => Promise<void>;
  revokeAllSessions: () => Promise<{ tokenVersion: number; disconnectedSockets: number; revokedAt: string }>;
  refreshSession: (preferredOrgId?: string) => Promise<OrgMembershipSummary[]>;
  can: (permission: Permission) => boolean;
  apiFetch: <T = unknown>(path: string, init?: RequestInit) => Promise<T>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [loading, setLoading] = useState(true);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [organizations, setOrganizations] = useState<OrgMembershipSummary[]>([]);
  const [activeOrgId, setActiveOrgIdState] = useState<string | null>(null);

  const activeOrg = organizations.find((o) => o.id === activeOrgId) || organizations[0] || null;

  const setActiveOrgId = useCallback(
    (id: string) => {
      setActiveOrgIdState(id);
      writeSavedOrgId(user?.uid, id);
    },
    [user?.uid]
  );

  const switchOrganization = useCallback(
    (id: string): OrgMembershipSummary | null => {
      const target = organizations.find((o) => o.id === id) || null;
      if (!target) return null;
      setActiveOrgIdState(target.id);
      writeSavedOrgId(user?.uid, target.id);
      void queryClient.invalidateQueries();
      return target;
    },
    [organizations, queryClient, user?.uid]
  );

  const applySessionPayload = useCallback(
    (data: { token?: string; user: SessionUser; organizations?: OrgMembershipSummary[] }, preferredOrgId?: string) => {
      if (data.token) setToken(data.token);
      setUser(data.user);
      const orgs = data.organizations || [];
      setOrganizations(orgs);
      const savedOrgId = readSavedOrgId(data.user.uid);
      setActiveOrgIdState((prev) => {
        const nextId = resolvePreferredOrgId(orgs, {
          explicitOrgId: preferredOrgId,
          currentOrgId: prev,
          savedOrgId,
        });
        writeSavedOrgId(data.user.uid, nextId);
        return nextId;
      });
      return orgs;
    },
    []
  );

  const hydrateFromToken = useCallback(
    async (bearerToken: string, preferredOrgId?: string) => {
      const res = await fetch('/api/v1/auth/me', {
        headers: { Authorization: `Bearer ${bearerToken}` },
      });
      if (!res.ok) {
        throw new Error('Failed to load session profile');
      }
      const data = await res.json();
      return applySessionPayload(data, preferredOrgId);
    },
    [applySessionPayload]
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      setFirebaseUser(fbUser);
      if (fbUser) {
        try {
          const idToken = await fbUser.getIdToken();
          setToken(idToken);
          await hydrateFromToken(idToken);
        } catch (err) {
          console.error('Auth hydration failed:', err);
        } finally {
          setLoading(false);
        }
      } else {
        setLoading(false);
      }
    });
    return () => unsubscribe();
  }, [hydrateFromToken]);

  const signInWithGoogle = useCallback(async () => {
    const cred = await signInWithPopup(auth, googleAuthProvider);
    const idToken = await cred.user.getIdToken();
    setToken(idToken);
    return hydrateFromToken(idToken);
  }, [hydrateFromToken]);

  const signInWithEmail = useCallback(
    async (email: string, password: string) => {
      if (firebaseUser) {
        await firebaseSignOut(auth);
      }
      const res = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Unable to sign in');
      }
      return applySessionPayload(data);
    },
    [applySessionPayload, firebaseUser]
  );

  const registerWithEmail = useCallback(
    async (payload: { fullName: string; email: string; password: string; inviteCode?: string }) => {
      if (firebaseUser) {
        await firebaseSignOut(auth);
      }
      const res = await fetch('/api/v1/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Unable to create account');
      }
      return applySessionPayload(data);
    },
    [applySessionPayload, firebaseUser]
  );

  const requestPasswordReset = useCallback(async (email: string) => {
    const res = await fetch('/api/v1/auth/password-reset/request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Unable to request password recovery');
    }
    return String(data.message || 'Recovery instructions prepared.');
  }, []);

  const confirmPasswordReset = useCallback(
    async (payload: { email: string; code: string; newPassword: string }) => {
      if (firebaseUser) {
        await firebaseSignOut(auth);
      }
      const res = await fetch('/api/v1/auth/password-reset/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Unable to confirm password reset');
      }
      return applySessionPayload(data);
    },
    [applySessionPayload, firebaseUser]
  );

  const startDemoSession = useCallback(
    async (role: RoleKey) => {
      if (firebaseUser) {
        await firebaseSignOut(auth);
      }
      const res = await fetch('/api/v1/auth/demo-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.error || 'Unable to start demo session');
      }
      const data = await res.json();
      setToken(data.token);
      setUser(data.user);
      setOrganizations([data.activeOrganization]);
      setActiveOrgIdState(data.activeOrganization.id);
      return { role, org: data.activeOrganization as OrgMembershipSummary };
    },
    [firebaseUser]
  );

  const signOut = useCallback(async () => {
    const uidToClear = user?.uid ?? null;
    if (firebaseUser) {
      await firebaseSignOut(auth);
    }
    setToken(null);
    setUser(null);
    setOrganizations([]);
    setActiveOrgIdState(null);
    if (uidToClear) {
      void clearOfflineDataForUser(uidToClear);
    }
    queryClient.clear();
  }, [firebaseUser, queryClient, user?.uid]);

  const refreshSession = useCallback(
    async (preferredOrgId?: string) => {
      let activeToken = token;
      if (
        firebaseUser &&
        (!activeToken || (!activeToken.startsWith('fc_demo.') && !activeToken.startsWith('fc_auth.')))
      ) {
        activeToken = await firebaseUser.getIdToken(true);
        setToken(activeToken);
      }
      if (!activeToken) return [];
      return hydrateFromToken(activeToken, preferredOrgId);
    },
    [firebaseUser, hydrateFromToken, token]
  );

  const acceptInvitation = useCallback(
    async (inviteCode: string) => {
      let activeToken = token;
      if (
        firebaseUser &&
        (!activeToken || (!activeToken.startsWith('fc_demo.') && !activeToken.startsWith('fc_auth.')))
      ) {
        activeToken = await firebaseUser.getIdToken();
      }
      if (!activeToken) {
        throw new Error('Sign in before accepting an invitation');
      }
      const res = await fetch('/api/v1/invitations/accept', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${activeToken}`,
        },
        body: JSON.stringify({ inviteCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Unable to accept invitation');
      }
      if (data.organizationId) {
        writeSavedOrgId(user?.uid, data.organizationId);
      }
      return hydrateFromToken(activeToken, data.organizationId);
    },
    [firebaseUser, hydrateFromToken, token, user?.uid]
  );

  const can = useCallback(
    (permission: Permission) => {
      if (!activeOrg) return false;
      return hasPermission(activeOrg.role, permission, activeOrg.permissions);
    },
    [activeOrg]
  );

  const apiFetch = useCallback(
    async <T = unknown>(path: string, init: RequestInit = {}): Promise<T> => {
      let currentToken = token;
      if (
        firebaseUser &&
        (!currentToken || (!currentToken.startsWith('fc_demo.') && !currentToken.startsWith('fc_auth.')))
      ) {
        currentToken = await firebaseUser.getIdToken();
      }
      const headers = new Headers(init.headers || {});
      if (currentToken) headers.set('Authorization', `Bearer ${currentToken}`);
      if (activeOrg?.id) headers.set('x-organization-id', activeOrg.id);
      if (init.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }

      const res = await fetch(`/api/v1${path}`, { ...init, headers });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        const err = new Error(body.error || `Request failed (${res.status})`) as ApiRequestError;
        err.status = res.status;
        err.code = typeof body.code === 'string' ? body.code : undefined;
        err.requestId = typeof body.requestId === 'string' ? body.requestId : res.headers.get('x-request-id') || undefined;
        err.details = body.details && typeof body.details === 'object' ? body.details : undefined;
        if (res.status === 401 && err.code === 'SESSION_REVOKED') {
          void signOut();
        }
        throw err;
      }
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        return (await res.json()) as T;
      }
      if (contentType.includes('text/html')) {
        throw new Error('Unexpected HTML response from API endpoint');
      }
      return (await res.text()) as unknown as T;
    },
    [activeOrg?.id, firebaseUser, signOut, token]
  );

  const revokeAllSessions = useCallback(async () => {
    const result = await apiFetch<{ ok: boolean; tokenVersion: number; disconnectedSockets: number; revokedAt: string }>(
      '/auth/sessions/revoke-all',
      { method: 'POST' },
    );
    await signOut();
    return {
      tokenVersion: result.tokenVersion,
      disconnectedSockets: result.disconnectedSockets,
      revokedAt: result.revokedAt,
    };
  }, [apiFetch, signOut]);

  const contextValue = useMemo<AuthContextValue>(
    () => ({
      loading,
      user,
      organizations,
      activeOrg,
      token,
      setActiveOrgId,
      switchOrganization,
      signInWithGoogle,
      signInWithEmail,
      registerWithEmail,
      requestPasswordReset,
      confirmPasswordReset,
      acceptInvitation,
      startDemoSession,
      signOut,
      revokeAllSessions,
      refreshSession,
      can,
      apiFetch,
    }),
    [
      acceptInvitation,
      activeOrg,
      apiFetch,
      can,
      confirmPasswordReset,
      loading,
      organizations,
      refreshSession,
      registerWithEmail,
      requestPasswordReset,
      revokeAllSessions,
      setActiveOrgId,
      signInWithEmail,
      signInWithGoogle,
      signOut,
      startDemoSession,
      switchOrganization,
      token,
      user,
    ]
  );

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
