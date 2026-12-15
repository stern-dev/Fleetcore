export type QuotaStatus = 'NOMINAL' | 'WARNING' | 'EXCEEDED';

export interface QuotaEvaluation {
  current: number;
  limit: number;
  remaining: number;
  percentUsed: number;
  status: QuotaStatus;
  unlimited: boolean;
}

export interface OrganizationUsageSummary {
  planCode: string;
  planName: string;
  vehicleCount: number;
  vehicleLimit: number;
  activeUserCount: number;
  pendingInviteCount: number;
  userSeatsUsed: number;
  userLimit: number;
  vehicles: QuotaEvaluation;
  users: QuotaEvaluation;
}

const WARNING_THRESHOLD_RATIO = 0.8;

export function evaluateQuota(current: number, limit: number): QuotaEvaluation {
  const safeCurrent = Math.max(0, Math.floor(Number.isFinite(current) ? current : 0));
  const safeLimit = Number.isFinite(limit) ? Math.floor(limit) : 0;

  if (safeLimit <= 0) {
    return {
      current: safeCurrent,
      limit: 0,
      remaining: Number.MAX_SAFE_INTEGER,
      percentUsed: 0,
      status: 'NOMINAL',
      unlimited: true,
    };
  }

  const ratio = safeCurrent / safeLimit;
  const percentUsed = Math.min(100, Math.round(ratio * 100));
  const remaining = Math.max(0, safeLimit - safeCurrent);

  let status: QuotaStatus = 'NOMINAL';
  if (safeCurrent >= safeLimit) {
    status = 'EXCEEDED';
  } else if (ratio >= WARNING_THRESHOLD_RATIO) {
    status = 'WARNING';
  }

  return {
    current: safeCurrent,
    limit: safeLimit,
    remaining,
    percentUsed,
    status,
    unlimited: false,
  };
}

export function buildUsageSummary(params: {
  planCode: string;
  planName: string;
  vehicleCount: number;
  vehicleLimit: number;
  activeUserCount: number;
  pendingInviteCount: number;
  userLimit: number;
}): OrganizationUsageSummary {
  const vehicleCount = Math.max(0, Math.floor(params.vehicleCount || 0));
  const activeUserCount = Math.max(0, Math.floor(params.activeUserCount || 0));
  const pendingInviteCount = Math.max(0, Math.floor(params.pendingInviteCount || 0));
  const userSeatsUsed = activeUserCount + pendingInviteCount;

  return {
    planCode: params.planCode,
    planName: params.planName,
    vehicleCount,
    vehicleLimit: params.vehicleLimit,
    activeUserCount,
    pendingInviteCount,
    userSeatsUsed,
    userLimit: params.userLimit,
    vehicles: evaluateQuota(vehicleCount, params.vehicleLimit),
    users: evaluateQuota(userSeatsUsed, params.userLimit),
  };
}

export function buildInviteJoinUrl(origin: string, code: string, email?: string | null): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const params = new URLSearchParams();
  params.set('invite', code.trim());
  if (email && email.trim()) {
    params.set('email', email.trim().toLowerCase());
  }
  return `${cleanOrigin}/register?${params.toString()}`;
}

export function buildRecoveryUrl(origin: string, email: string, code?: string | null): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const params = new URLSearchParams();
  if (email && email.trim()) {
    params.set('email', email.trim().toLowerCase());
  }
  if (code && code.trim()) {
    params.set('code', code.trim());
  }
  return `${cleanOrigin}/recover?${params.toString()}`;
}
