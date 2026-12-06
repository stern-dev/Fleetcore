import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut as firebaseSignOut, type User } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase.ts';
import { hasPermission, type Permission, type RoleKey } from '../shared/rbac.ts';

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
  isSuperAdmin: boolean;
  isDemoSession: boolean;
}

interface AuthContextValue {
  loading: boolean;
  user: SessionUser | null;
  organizations: OrgMembershipSummary[];
  activeOrg: OrgMembershipSummary | null;
  token: string | null;
  setActiveOrgId: (id: string) => void;
  signInWithGoogle: () => Promise<OrgMembershipSummary[]>;
  startDemoSession: (role: RoleKey) => Promise<{ role: RoleKey; org: OrgMembershipSummary }>;
  signOut: () => Promise<void>;
  refreshSession: () => Promise<OrgMembershipSummary[]>;
  can: (permission: Permission) => boolean;
  apiFetch: <T = unknown>(path: string, init?: RequestInit) => Promise<T>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [organizations, setOrganizations] = useState<OrgMembershipSummary[]>([]);
  const [activeOrgId, setActiveOrgId] = useState<string | null>(null);

  const activeOrg = organizations.find((o) => o.id === activeOrgId) || organizations[0] || null;

  const hydrateFromToken = useCallback(async (bearerToken: string) => {
    const res = await fetch('/api/v1/auth/me', {
      headers: { Authorization: `Bearer ${bearerToken}` },
    });
    if (!res.ok) {
      throw new Error('Failed to load session profile');
    }
    const data = await res.json();
    setUser(data.user);
    setOrganizations(data.organizations || []);
    if (data.organizations?.length > 0) {
      setActiveOrgId((prev) =>
        prev && data.organizations.some((o: OrgMembershipSummary) => o.id === prev)
          ? prev
          : data.organizations[0].id
      );
    } else {
      setActiveOrgId(null);
    }
    return (data.organizations || []) as OrgMembershipSummary[];
  }, []);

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

  const startDemoSession = useCallback(async (role: RoleKey) => {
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
    setActiveOrgId(data.activeOrganization.id);
    return { role, org: data.activeOrganization as OrgMembershipSummary };
  }, []);

  const signOut = useCallback(async () => {
    if (firebaseUser) {
      await firebaseSignOut(auth);
    }
    setToken(null);
    setUser(null);
    setOrganizations([]);
    setActiveOrgId(null);
  }, [firebaseUser]);

  const refreshSession = useCallback(async () => {
    let activeToken = token;
    if (firebaseUser) {
      activeToken = await firebaseUser.getIdToken(true);
      setToken(activeToken);
    }
    if (!activeToken) return [];
    return hydrateFromToken(activeToken);
  }, [firebaseUser, hydrateFromToken, token]);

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
      if (firebaseUser && (!currentToken || !currentToken.startsWith('fc_demo.'))) {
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
        throw new Error(body.error || `Request failed (${res.status})`);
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
    [activeOrg?.id, firebaseUser, token]
  );

  return (
    <AuthContext.Provider
      value={{
        loading,
        user,
        organizations,
        activeOrg,
        token,
        setActiveOrgId,
        signInWithGoogle,
        startDemoSession,
        signOut,
        refreshSession,
        can,
        apiFetch,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
