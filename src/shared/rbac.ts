export type RoleKey =
  | 'SUPER_ADMIN'
  | 'ORGANIZATION_OWNER'
  | 'FLEET_MANAGER'
  | 'OPERATIONS_MANAGER'
  | 'FINANCE_OFFICER'
  | 'MAINTENANCE_OFFICER'
  | 'DRIVER'
  | 'AUDITOR';

export type Permission =
  | 'platform:manage'
  | 'org:manage'
  | 'users:manage'
  | 'roles:manage'
  | 'billing:manage'
  | 'vehicles:read'
  | 'vehicles:write'
  | 'drivers:read'
  | 'drivers:write'
  | 'trips:read'
  | 'trips:request'
  | 'trips:approve'
  | 'trips:execute'
  | 'tracking:read'
  | 'tracking:write'
  | 'fuel:read'
  | 'fuel:submit'
  | 'fuel:approve'
  | 'expenses:read'
  | 'expenses:submit'
  | 'expenses:approve'
  | 'maintenance:read'
  | 'maintenance:write'
  | 'inspections:read'
  | 'inspections:submit'
  | 'inspections:approve'
  | 'analytics:read'
  | 'reports:export'
  | 'documents:read'
  | 'documents:write'
  | 'compliance:approve'
  | 'audit:read';

export const ROLE_LABELS: Record<RoleKey, string> = {
  SUPER_ADMIN: 'Super Admin',
  ORGANIZATION_OWNER: 'Organization Owner',
  FLEET_MANAGER: 'Fleet Manager',
  OPERATIONS_MANAGER: 'Operations Manager',
  FINANCE_OFFICER: 'Finance Officer',
  MAINTENANCE_OFFICER: 'Maintenance Officer',
  DRIVER: 'Driver',
  AUDITOR: 'Auditor',
};

export const ROLE_DESCRIPTIONS: Record<RoleKey, string> = {
  SUPER_ADMIN: 'Manage platform tenants, subscription plans, and global audit events.',
  ORGANIZATION_OWNER: 'Full tenant administration, settings, team roles, and billing.',
  FLEET_MANAGER: 'Manage vehicles, drivers, assignments, maintenance, and inspections.',
  OPERATIONS_MANAGER: 'Approve trip requests, assign vehicles/drivers, and monitor dispatch.',
  FINANCE_OFFICER: 'Review fuel records, approve expenses, and inspect financial reports.',
  MAINTENANCE_OFFICER: 'Manage service schedules, garage repairs, and roadworthiness clearance.',
  DRIVER: 'Access assigned trips, submit pre-trip inspections, fuel fills, and incidents.',
  AUDITOR: 'Read-only access to operational records, financial reports, and audit logs.',
};

const ALL_ORG_PERMISSIONS: Permission[] = [
  'org:manage',
  'users:manage',
  'roles:manage',
  'billing:manage',
  'vehicles:read',
  'vehicles:write',
  'drivers:read',
  'drivers:write',
  'trips:read',
  'trips:request',
  'trips:approve',
  'trips:execute',
  'tracking:read',
  'tracking:write',
  'fuel:read',
  'fuel:submit',
  'fuel:approve',
  'expenses:read',
  'expenses:submit',
  'expenses:approve',
  'maintenance:read',
  'maintenance:write',
  'inspections:read',
  'inspections:submit',
  'inspections:approve',
  'analytics:read',
  'reports:export',
  'documents:read',
  'documents:write',
  'compliance:approve',
  'audit:read',
];

export const ROLE_PERMISSIONS: Record<RoleKey, Permission[]> = {
  SUPER_ADMIN: ['platform:manage', ...ALL_ORG_PERMISSIONS],
  ORGANIZATION_OWNER: [...ALL_ORG_PERMISSIONS],
  FLEET_MANAGER: [
    'vehicles:read',
    'vehicles:write',
    'drivers:read',
    'drivers:write',
    'trips:read',
    'trips:request',
    'trips:approve',
    'tracking:read',
    'tracking:write',
    'fuel:read',
    'fuel:submit',
    'expenses:read',
    'expenses:submit',
    'maintenance:read',
    'maintenance:write',
    'inspections:read',
    'inspections:submit',
    'inspections:approve',
    'analytics:read',
    'reports:export',
    'documents:read',
    'documents:write',
    'compliance:approve',
  ],
  OPERATIONS_MANAGER: [
    'vehicles:read',
    'drivers:read',
    'trips:read',
    'trips:request',
    'trips:approve',
    'trips:execute',
    'tracking:read',
    'tracking:write',
    'fuel:read',
    'expenses:read',
    'expenses:submit',
    'maintenance:read',
    'inspections:read',
    'analytics:read',
    'reports:export',
    'documents:read',
  ],
  FINANCE_OFFICER: [
    'vehicles:read',
    'drivers:read',
    'trips:read',
    'fuel:read',
    'fuel:submit',
    'fuel:approve',
    'expenses:read',
    'expenses:submit',
    'expenses:approve',
    'maintenance:read',
    'analytics:read',
    'reports:export',
    'documents:read',
    'billing:manage',
  ],
  MAINTENANCE_OFFICER: [
    'vehicles:read',
    'vehicles:write',
    'drivers:read',
    'trips:read',
    'maintenance:read',
    'maintenance:write',
    'inspections:read',
    'inspections:approve',
    'expenses:read',
    'expenses:submit',
    'analytics:read',
    'documents:read',
    'documents:write',
    'compliance:approve',
  ],
  DRIVER: [
    'vehicles:read',
    'drivers:read',
    'trips:read',
    'trips:execute',
    'tracking:read',
    'tracking:write',
    'fuel:read',
    'fuel:submit',
    'expenses:read',
    'expenses:submit',
    'inspections:read',
    'inspections:submit',
    'documents:read',
  ],
  AUDITOR: [
    'vehicles:read',
    'drivers:read',
    'trips:read',
    'tracking:read',
    'fuel:read',
    'expenses:read',
    'maintenance:read',
    'inspections:read',
    'analytics:read',
    'reports:export',
    'documents:read',
    'audit:read',
  ],
};

export function hasPermission(role: string, permission: Permission, customPermissions: string[] = []): boolean {
  const perms = ROLE_PERMISSIONS[role as RoleKey] ?? [];
  return perms.includes(permission) || customPermissions.includes(permission);
}

export function formatMoney(amount: number | string, currency = 'KES'): string {
  const num = typeof amount === 'string' ? Number.parseFloat(amount) : amount;
  const safe = Number.isFinite(num) ? num : 0;
  const prefix = currency === 'KES' ? 'KSh' : currency;
  return `${prefix} ${safe.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export interface FuelMetricsInput {
  litres: number;
  unitPrice: number;
  currentOdometerKm: number;
  previousOdometerKm: number | null;
  baselineEfficiencyKmPerL?: number;
  anomalyThresholdPct?: number;
}

export interface FuelMetricsResult {
  totalAmount: number;
  distanceKm: number | null;
  efficiencyKmPerL: number | null;
  costPerKm: number | null;
  isAnomaly: boolean;
  anomalyReason: string | null;
}

export function calculateFuelMetrics(input: FuelMetricsInput): FuelMetricsResult {
  const totalAmount = Math.round(input.litres * input.unitPrice * 100) / 100;
  if (input.previousOdometerKm === null || input.currentOdometerKm <= input.previousOdometerKm || input.litres <= 0) {
    return {
      totalAmount,
      distanceKm: null,
      efficiencyKmPerL: null,
      costPerKm: null,
      isAnomaly: false,
      anomalyReason: null,
    };
  }

  const distanceKm = input.currentOdometerKm - input.previousOdometerKm;
  const efficiencyKmPerL = Math.round((distanceKm / input.litres) * 100) / 100;
  const costPerKm = Math.round((totalAmount / distanceKm) * 100) / 100;

  const baseline = input.baselineEfficiencyKmPerL ?? 5.8;
  const thresholdPct = input.anomalyThresholdPct ?? 22;
  const dropPct = ((baseline - efficiencyKmPerL) / baseline) * 100;

  let isAnomaly = false;
  let anomalyReason: string | null = null;

  if (dropPct > thresholdPct) {
    isAnomaly = true;
    anomalyReason = `Fuel efficiency (${efficiencyKmPerL} km/L) dropped ${dropPct.toFixed(1)}% below fleet baseline (${baseline} km/L).`;
  } else if (efficiencyKmPerL > baseline * 2.2) {
    isAnomaly = true;
    anomalyReason = `Unusually high efficiency (${efficiencyKmPerL} km/L) indicates possible missed intermediate fuel log.`;
  }

  return {
    totalAmount,
    distanceKm,
    efficiencyKmPerL,
    costPerKm,
    isAnomaly,
    anomalyReason,
  };
}

export type TripStatus =
  | 'REQUESTED'
  | 'APPROVED'
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'REVIEWED'
  | 'REJECTED'
  | 'CANCELLED';

const ALLOWED_TRIP_TRANSITIONS: Record<TripStatus, TripStatus[]> = {
  REQUESTED: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['ASSIGNED', 'CANCELLED'],
  ASSIGNED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED', 'CANCELLED'],
  COMPLETED: ['REVIEWED'],
  REVIEWED: [],
  REJECTED: [],
  CANCELLED: [],
};

export function canTransitionTrip(from: string, to: TripStatus): boolean {
  const allowed = ALLOWED_TRIP_TRANSITIONS[from as TripStatus];
  return Array.isArray(allowed) && allowed.includes(to);
}

export function haversineDistanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}
