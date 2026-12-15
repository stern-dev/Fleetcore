export type OtaVendor = 'TELTONIKA' | 'QUECLINK';

export type OtaRolloutStatus =
  | 'SCHEDULED'
  | 'CANARY_ACTIVE'
  | 'CANARY_PASSED'
  | 'FLEET_ACTIVE'
  | 'COMPLETED'
  | 'PAUSED'
  | 'AUTO_HALTED'
  | 'ABORTED';

export type OtaRing = 'CANARY' | 'FLEET_BATCH';

export type OtaJobStatus =
  | 'PENDING_PROMOTION'
  | 'SCHEDULED'
  | 'QUEUED'
  | 'DISPATCHED'
  | 'DOWNLOADING'
  | 'FLASHING'
  | 'VERIFIED'
  | 'FAILED'
  | 'CANCELLED';

export type VersionDriftState = 'UP_TO_DATE' | 'OUTDATED' | 'UNKNOWN';

export const OTA_VENDOR_META: Record<
  OtaVendor,
  {
    id: OtaVendor;
    label: string;
    hardwareModels: string[];
    protocolLabel: string;
    sampleVersion: string;
  }
> = {
  TELTONIKA: {
    id: 'TELTONIKA',
    label: 'Teltonika FMB / FMC',
    hardwareModels: ['Teltonika FMC003', 'Teltonika FMB003', 'Teltonika FMB920', 'Teltonika FMC130'],
    protocolLabel: 'Codec 12 / FOTA WEB Trigger',
    sampleVersion: '03.29.00.Rev.14',
  },
  QUECLINK: {
    id: 'QUECLINK',
    label: 'Queclink GV Series',
    hardwareModels: ['Queclink GV500MAP', 'Queclink GV350CEU', 'Queclink GV57MG'],
    protocolLabel: 'AT+GTUPD / AT+GTFOTA',
    sampleVersion: 'GV500MAP_R04A12',
  },
};

const PRIVATE_OR_LOCAL_IPV4_RE =
  /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[0-1])\.)/;

export function isValidHttpsFirmwareUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host === '::1') return false;
    if (PRIVATE_OR_LOCAL_IPV4_RE.test(host)) return false;
    return true;
  } catch {
    return false;
  }
}

export function isValidSha256Hex(raw: string): boolean {
  return /^[0-9a-f]{64}$/i.test(raw.trim());
}

export function buildVendorOtaCommand(params: {
  vendor: OtaVendor;
  externalDeviceId: string;
  version: string;
  downloadUrl: string;
  checksumSha256: string;
  retryTimes?: number;
  retryIntervalMin?: number;
}): string {
  const retryTimes = params.retryTimes ?? 3;
  const retryInterval = params.retryIntervalMin ?? 5;
  const cleanUrl = params.downloadUrl.trim();
  const shortSha = params.checksumSha256.trim().toLowerCase().slice(0, 16);

  if (params.vendor === 'QUECLINK') {
    return `AT+GTUPD=fleetcore,0,${retryTimes},${retryInterval},2,,,${cleanUrl} # sha256:${shortSha} target:${params.version}`;
  }

  return JSON.stringify({
    protocol: 'TELTONIKA_CODEC12',
    imei: params.externalDeviceId,
    gprsCommands: ['  getver', '  upgradestats'],
    fotaManifest: {
      targetVersion: params.version,
      packageUrl: cleanUrl,
      sha256: params.checksumSha256.trim().toLowerCase(),
      retries: retryTimes,
    },
  });
}

export function buildVendorVersionCheckCommand(vendor: OtaVendor, externalDeviceId: string): string {
  if (vendor === 'QUECLINK') {
    return `AT+GTRTO=gv,1,,,,,,FFFF$`;
  }
  return `  getver (${externalDeviceId})`;
}

export function partitionCanaryDevices<T>(
  devices: T[],
  canaryPct: number
): { canary: T[]; fleetBatch: T[] } {
  if (devices.length === 0) return { canary: [], fleetBatch: [] };
  const clampedPct = Math.max(1, Math.min(100, Math.round(canaryPct)));
  const canaryCount = Math.min(
    devices.length,
    Math.max(1, Math.ceil((devices.length * clampedPct) / 100))
  );
  return {
    canary: devices.slice(0, canaryCount),
    fleetBatch: devices.slice(canaryCount),
  };
}

export function compareVersionDrift(
  reportedVersion: string | null | undefined,
  targetVersion: string | null | undefined
): VersionDriftState {
  const reported = (reportedVersion || '').trim().toLowerCase();
  const target = (targetVersion || '').trim().toLowerCase();
  if (!reported || !target) return 'UNKNOWN';
  return reported === target ? 'UP_TO_DATE' : 'OUTDATED';
}

export interface RolloutJobLike {
  ring: string;
  status: string;
}

export interface RolloutProgressSummary {
  total: number;
  canaryTotal: number;
  canaryVerified: number;
  canaryFailed: number;
  canaryActive: number;
  fleetTotal: number;
  fleetVerified: number;
  fleetFailed: number;
  fleetActive: number;
  heldCount: number;
  canaryFailurePct: number;
  fleetFailurePct: number;
  shouldAutoHalt: boolean;
  haltedReason: string | null;
  nextRolloutStatus: OtaRolloutStatus;
}

const ACTIVE_JOB_STATES = new Set(['SCHEDULED', 'QUEUED', 'DISPATCHED', 'DOWNLOADING', 'FLASHING']);

export function evaluateRolloutState(params: {
  currentStatus: OtaRolloutStatus;
  jobs: RolloutJobLike[];
  failureThresholdPct: number;
}): RolloutProgressSummary {
  const { currentStatus, jobs, failureThresholdPct } = params;
  const canaryJobs = jobs.filter((j) => j.ring === 'CANARY');
  const fleetJobs = jobs.filter((j) => j.ring === 'FLEET_BATCH');

  const canaryTotal = canaryJobs.length;
  const canaryVerified = canaryJobs.filter((j) => j.status === 'VERIFIED').length;
  const canaryFailed = canaryJobs.filter((j) => j.status === 'FAILED').length;
  const canaryActive = canaryJobs.filter((j) => ACTIVE_JOB_STATES.has(j.status)).length;

  const fleetTotal = fleetJobs.length;
  const fleetVerified = fleetJobs.filter((j) => j.status === 'VERIFIED').length;
  const fleetFailed = fleetJobs.filter((j) => j.status === 'FAILED').length;
  const fleetActive = fleetJobs.filter((j) => ACTIVE_JOB_STATES.has(j.status)).length;
  const heldCount = fleetJobs.filter((j) => j.status === 'PENDING_PROMOTION').length;

  const canaryFailurePct = canaryTotal > 0 ? Math.round((canaryFailed / canaryTotal) * 100) : 0;
  const fleetDispatchedCount = fleetJobs.filter((j) => j.status !== 'PENDING_PROMOTION').length;
  const fleetFailurePct = fleetDispatchedCount > 0 ? Math.round((fleetFailed / fleetDispatchedCount) * 100) : 0;

  let shouldAutoHalt = false;
  let haltedReason: string | null = null;

  if (canaryFailed > 0 && canaryFailurePct >= failureThresholdPct) {
    shouldAutoHalt = true;
    haltedReason = `Canary ring failure rate reached ${canaryFailurePct}% (${canaryFailed}/${canaryTotal} failed, limit ${failureThresholdPct}%). Fleet batch held.`;
  } else if (fleetFailed > 0 && fleetFailurePct >= failureThresholdPct) {
    shouldAutoHalt = true;
    haltedReason = `Fleet batch failure rate reached ${fleetFailurePct}% (${fleetFailed}/${fleetDispatchedCount} failed, limit ${failureThresholdPct}%). Remaining dispatches halted.`;
  }

  let nextRolloutStatus: OtaRolloutStatus = currentStatus;

  if (currentStatus === 'ABORTED' || currentStatus === 'PAUSED') {
    nextRolloutStatus = currentStatus;
  } else if (shouldAutoHalt) {
    nextRolloutStatus = 'AUTO_HALTED';
  } else if (jobs.length > 0 && heldCount === 0 && canaryActive === 0 && fleetActive === 0) {
    const anyScheduled = jobs.some((j) => j.status === 'SCHEDULED');
    nextRolloutStatus = anyScheduled ? 'SCHEDULED' : 'COMPLETED';
  } else if (
    canaryTotal > 0 &&
    canaryActive === 0 &&
    canaryVerified > 0 &&
    heldCount > 0 &&
    fleetActive === 0
  ) {
    nextRolloutStatus = 'CANARY_PASSED';
  } else if (fleetActive > 0 || (heldCount === 0 && fleetTotal > 0)) {
    nextRolloutStatus = 'FLEET_ACTIVE';
  } else if (jobs.some((j) => j.status === 'SCHEDULED') && canaryActive === 0 && canaryVerified === 0) {
    nextRolloutStatus = 'SCHEDULED';
  } else {
    nextRolloutStatus = 'CANARY_ACTIVE';
  }

  return {
    total: jobs.length,
    canaryTotal,
    canaryVerified,
    canaryFailed,
    canaryActive,
    fleetTotal,
    fleetVerified,
    fleetFailed,
    fleetActive,
    heldCount,
    canaryFailurePct,
    fleetFailurePct,
    shouldAutoHalt,
    haltedReason,
    nextRolloutStatus,
  };
}
