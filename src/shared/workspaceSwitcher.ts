import { hasPermission, ROLE_LABELS, type Permission, type RoleKey } from './rbac.ts';

export interface WorkspaceRouteTarget {
  role: RoleKey;
  permissions?: string[];
}

export interface WorkspaceRedirectResult {
  redirectTo: string | null;
  reason?: 'permission' | 'entity_detail';
}

const STORAGE_KEY_PREFIX = 'fleetcore:active-org:';

export function buildActiveOrgStorageKey(userUid?: string | null): string | null {
  const trimmed = typeof userUid === 'string' ? userUid.trim() : '';
  return trimmed ? `${STORAGE_KEY_PREFIX}${trimmed}` : null;
}

export function readSavedOrgId(userUid?: string | null): string | null {
  const key = buildActiveOrgStorageKey(userUid);
  if (!key || typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const val = window.localStorage.getItem(key);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function writeSavedOrgId(userUid: string | null | undefined, orgId: string | null): void {
  const key = buildActiveOrgStorageKey(userUid);
  if (!key || typeof window === 'undefined' || !window.localStorage) return;
  try {
    if (orgId && orgId.trim()) {
      window.localStorage.setItem(key, orgId.trim());
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}

export function resolvePreferredOrgId(
  orgs: Array<{ id: string }>,
  options: {
    explicitOrgId?: string | null;
    currentOrgId?: string | null;
    savedOrgId?: string | null;
  }
): string | null {
  if (!orgs.length) return null;
  const hasOrg = (id?: string | null) => Boolean(id && orgs.some((o) => o.id === id));

  if (hasOrg(options.explicitOrgId)) return options.explicitOrgId!;
  if (hasOrg(options.currentOrgId)) return options.currentOrgId!;
  if (hasOrg(options.savedOrgId)) return options.savedOrgId!;
  return orgs[0].id;
}

function checkAnyPermission(target: WorkspaceRouteTarget, perms: Permission[]): boolean {
  return perms.some((perm) => hasPermission(target.role, perm, target.permissions ?? []));
}

export function resolveWorkspaceSwitchRedirect(
  pathname: string,
  targetOrg: WorkspaceRouteTarget,
  isSuperAdmin = false
): WorkspaceRedirectResult {
  const normalized = pathname.replace(/\/+$/, '') || '/';

  if (normalized === '/driver' || normalized === '/app' || normalized === '/app/dashboard' || normalized === '/app/notifications') {
    return { redirectTo: null };
  }

  if (/^\/app\/vehicles\/[^/]+$/.test(normalized)) {
    return checkAnyPermission(targetOrg, ['vehicles:read'])
      ? { redirectTo: '/app/vehicles', reason: 'entity_detail' }
      : { redirectTo: '/app/dashboard', reason: 'permission' };
  }
  if (normalized === '/app/vehicles') {
    return checkAnyPermission(targetOrg, ['vehicles:read'])
      ? { redirectTo: null }
      : { redirectTo: '/app/dashboard', reason: 'permission' };
  }

  if (/^\/app\/drivers\/[^/]+$/.test(normalized)) {
    return checkAnyPermission(targetOrg, ['drivers:read'])
      ? { redirectTo: '/app/drivers', reason: 'entity_detail' }
      : { redirectTo: '/app/dashboard', reason: 'permission' };
  }
  if (normalized === '/app/drivers') {
    return checkAnyPermission(targetOrg, ['drivers:read'])
      ? { redirectTo: null }
      : { redirectTo: '/app/dashboard', reason: 'permission' };
  }

  if (/^\/app\/trips\/[^/]+$/.test(normalized)) {
    return checkAnyPermission(targetOrg, ['trips:read'])
      ? { redirectTo: '/app/trips', reason: 'entity_detail' }
      : { redirectTo: '/app/dashboard', reason: 'permission' };
  }
  if (normalized === '/app/trips') {
    return checkAnyPermission(targetOrg, ['trips:read'])
      ? { redirectTo: null }
      : { redirectTo: '/app/dashboard', reason: 'permission' };
  }

  const routePermissions: Array<{ paths: string[]; perms: Permission[] }> = [
    { paths: ['/app/tracking', '/app/telematics-gateways'], perms: ['tracking:read'] },
    { paths: ['/app/fuel', '/app/expenses'], perms: ['fuel:read', 'expenses:read'] },
    { paths: ['/app/maintenance'], perms: ['maintenance:read'] },
    { paths: ['/app/inspections'], perms: ['inspections:read'] },
    { paths: ['/app/analytics'], perms: ['analytics:read'] },
    { paths: ['/app/reports'], perms: ['reports:export', 'documents:read'] },
    { paths: ['/app/settings', '/app/team', '/app/roles'], perms: ['org:manage', 'users:manage', 'roles:manage', 'billing:manage'] },
    { paths: ['/app/billing'], perms: ['billing:manage'] },
    { paths: ['/app/audit'], perms: ['audit:read'] },
  ];

  for (const rule of routePermissions) {
    if (rule.paths.includes(normalized)) {
      return checkAnyPermission(targetOrg, rule.perms)
        ? { redirectTo: null }
        : { redirectTo: '/app/dashboard', reason: 'permission' };
    }
  }

  if (normalized === '/app/super-admin') {
    return isSuperAdmin ? { redirectTo: null } : { redirectTo: '/app/dashboard', reason: 'permission' };
  }

  return { redirectTo: null };
}

export function formatWorkspaceSwitchMessage(orgName: string, role: RoleKey, redirectedForPermission: boolean): string {
  const roleLabel = ROLE_LABELS[role] || role;
  if (redirectedForPermission) {
    return `Switched to ${orgName} (${roleLabel}) · Redirected to Dashboard`;
  }
  return `Switched to ${orgName} (${roleLabel})`;
}
