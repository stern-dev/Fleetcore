export interface CanFuelAnomalyInput {
  prevFuelLevelPct: number | null;
  currFuelLevelPct: number | null;
  prevOdometerKm: number | null;
  currOdometerKm: number | null;
  tankCapacityLitres?: number;
  matchingReceiptRecently: boolean;
}

export interface CanFuelAnomalyResult {
  type: 'FUEL_THEFT_SUSPECTED' | 'UNLOGGED_REFILL' | null;
  severity: 'WARNING' | 'CRITICAL';
  deltaPct: number;
  estimatedLitres: number;
  title: string;
  description: string;
}

export function evaluateCanFuelAnomaly(input: CanFuelAnomalyInput): CanFuelAnomalyResult | null {
  if (
    input.prevFuelLevelPct === null ||
    input.currFuelLevelPct === null ||
    !Number.isFinite(input.prevFuelLevelPct) ||
    !Number.isFinite(input.currFuelLevelPct)
  ) {
    return null;
  }

  const tankLitres = input.tankCapacityLitres && input.tankCapacityLitres > 0 ? input.tankCapacityLitres : 220;
  const deltaPct = Number((input.currFuelLevelPct - input.prevFuelLevelPct).toFixed(1));
  const distanceDeltaKm =
    input.prevOdometerKm !== null &&
    input.currOdometerKm !== null &&
    Number.isFinite(input.prevOdometerKm) &&
    Number.isFinite(input.currOdometerKm)
      ? Math.max(0, input.currOdometerKm - input.prevOdometerKm)
      : 0;

  // Sudden sharp drop (>= 12%) with minimal distance travelled (< 15 km) signals possible fuel siphoning
  if (deltaPct <= -12 && distanceDeltaKm < 15) {
    const absDropPct = Math.abs(deltaPct);
    const estimatedLitres = Number(((absDropPct / 100) * tankLitres).toFixed(1));
    return {
      type: 'FUEL_THEFT_SUSPECTED',
      severity: absDropPct >= 20 ? 'CRITICAL' : 'WARNING',
      deltaPct,
      estimatedLitres,
      title: `Possible Fuel Siphoning (-${absDropPct.toFixed(1)}%)`,
      description: `CAN tank level dropped ${absDropPct.toFixed(1)}% (~${estimatedLitres} L) while odometer moved only ${distanceDeltaKm} km (${input.prevFuelLevelPct.toFixed(1)}% -> ${input.currFuelLevelPct.toFixed(1)}%).`,
    };
  }

  // Sudden refill spike (>= 15%) without a matching logged fuel receipt in +/- 6h window
  if (deltaPct >= 15 && !input.matchingReceiptRecently) {
    const estimatedLitres = Number(((deltaPct / 100) * tankLitres).toFixed(1));
    return {
      type: 'UNLOGGED_REFILL',
      severity: 'WARNING',
      deltaPct,
      estimatedLitres,
      title: `Unreconciled CAN Refill (+${deltaPct.toFixed(1)}%)`,
      description: `CAN tank level jumped +${deltaPct.toFixed(1)}% (~${estimatedLitres} L, ${input.prevFuelLevelPct.toFixed(1)}% -> ${input.currFuelLevelPct.toFixed(1)}%) with no matching fuel receipt logged within 6 hours.`,
    };
  }

  return null;
}

export interface OdometerMaintenanceInput {
  vehicleId: string;
  registrationNumber: string;
  currentOdometerKm: number;
  nextServiceOdometerKm: number;
  activeSchedules: Array<{
    id: string;
    serviceType: string;
    nextDueOdometerKm: number | null;
  }>;
  openMaintenanceTitles: string[];
}

export interface MaintenanceTriggerDecision {
  shouldCreateVehicleWo: boolean;
  vehicleWoTitle: string;
  dueSchedules: Array<{
    scheduleId: string;
    serviceType: string;
    dueOdometerKm: number;
    title: string;
  }>;
}

export function evaluateOdometerMaintenanceTriggers(
  input: OdometerMaintenanceInput
): MaintenanceTriggerDecision {
  const normalizedOpen = new Set(input.openMaintenanceTitles.map((t) => t.trim().toLowerCase()));

  const vehicleWoTitle = `Preventive Service Due (${input.nextServiceOdometerKm.toLocaleString()} km)`;
  const shouldCreateVehicleWo =
    input.nextServiceOdometerKm > 0 &&
    input.currentOdometerKm >= input.nextServiceOdometerKm &&
    !normalizedOpen.has(vehicleWoTitle.toLowerCase()) &&
    !Array.from(normalizedOpen).some((t) => t.includes('preventive service due'));

  const dueSchedules: MaintenanceTriggerDecision['dueSchedules'] = [];
  for (const sched of input.activeSchedules) {
    if (
      sched.nextDueOdometerKm !== null &&
      sched.nextDueOdometerKm > 0 &&
      input.currentOdometerKm >= sched.nextDueOdometerKm
    ) {
      const title = `Scheduled ${sched.serviceType} (${sched.nextDueOdometerKm.toLocaleString()} km)`;
      if (!normalizedOpen.has(title.toLowerCase())) {
        dueSchedules.push({
          scheduleId: sched.id,
          serviceType: sched.serviceType,
          dueOdometerKm: sched.nextDueOdometerKm,
          title,
        });
      }
    }
  }

  return {
    shouldCreateVehicleWo,
    vehicleWoTitle,
    dueSchedules,
  };
}

export interface DriverScorecardRecord {
  driverId: string;
  fullName: string;
  licenceNumber: string;
  availabilityStatus: string;
  storedSafetyScore: number;
  overallScore: number;
  ecoScore: number;
  safetyScore: number;
  complianceScore: number;
  completedTrips: number;
  totalDistanceKm: number;
  avgKmPerL: number | null;
  dvirPassRatePct: number;
  inspectionCount: number;
  incidentCount: number;
  telematicsAlertCount: number;
  tier: 'ELITE' | 'SOLID' | 'COACHING';
}

export function computeDriverScorecards(params: {
  drivers: Array<{
    id: string;
    fullName: string;
    licenceNumber: string;
    availabilityStatus: string;
    safetyScore: number | string;
    licenceExpiry: string;
  }>;
  trips: Array<{
    driverId: string | null;
    vehicleId: string | null;
    status: string;
    distanceTravelledKm: number;
  }>;
  fuelTransactions: Array<{
    driverId: string | null;
    calculatedEfficiencyKmPerL: number | string | null;
    isAnomaly: boolean;
  }>;
  inspections: Array<{
    driverId: string | null;
    overallResult: string;
    hasCriticalFailure: boolean;
  }>;
  incidents: Array<{
    driverId: string | null;
    severity: string;
  }>;
  telematicsAlerts: Array<{
    vehicleId: string;
    alertType: string;
    status: string;
  }>;
  todayStr?: string;
}): DriverScorecardRecord[] {
  const todayStr = params.todayStr || new Date().toISOString().slice(0, 10);

  return params.drivers
    .map((driver) => {
      const driverTrips = params.trips.filter((t) => t.driverId === driver.id);
      const completedTrips = driverTrips.filter((t) => t.status === 'COMPLETED');
      const totalDistanceKm = completedTrips.reduce((acc, t) => acc + Math.max(0, Number(t.distanceTravelledKm || 0)), 0);

      const driverFuel = params.fuelTransactions.filter((f) => f.driverId === driver.id);
      const effValues = driverFuel
        .map((f) => Number(f.calculatedEfficiencyKmPerL || 0))
        .filter((n) => Number.isFinite(n) && n > 0 && n < 40);
      const avgKmPerL = effValues.length
        ? Number((effValues.reduce((a, b) => a + b, 0) / effValues.length).toFixed(2))
        : null;
      const fuelAnomalyCount = driverFuel.filter((f) => f.isAnomaly).length;

      const driverInspections = params.inspections.filter((i) => i.driverId === driver.id);
      const passedInspections = driverInspections.filter((i) => i.overallResult === 'PASS').length;
      const dvirPassRatePct = driverInspections.length
        ? Math.round((passedInspections / driverInspections.length) * 100)
        : 100;

      const driverIncidents = params.incidents.filter((i) => i.driverId === driver.id);
      const severeIncidents = driverIncidents.filter((i) => i.severity === 'HIGH' || i.severity === 'CRITICAL').length;

      const driverVehicleIds = new Set(driverTrips.map((t) => t.vehicleId).filter(Boolean) as string[]);
      const relevantAlerts = params.telematicsAlerts.filter(
        (a) =>
          driverVehicleIds.has(a.vehicleId) &&
          (a.alertType === 'OVERSPEED' ||
            a.alertType === 'EXCESSIVE_IDLE' ||
            a.alertType === 'HIGH_RPM' ||
            a.alertType === 'FUEL_THEFT_SUSPECTED')
      );

      // Eco score: baseline 86, boosted by solid efficiency >= 4.5 km/L, penalized by fuel anomalies & idle/overspeed
      let ecoScore = 86;
      if (avgKmPerL !== null) {
        ecoScore += Math.min(10, Math.max(-14, Math.round((avgKmPerL - 4.2) * 4)));
      }
      ecoScore -= fuelAnomalyCount * 8;
      ecoScore -= Math.min(20, relevantAlerts.length * 4);
      ecoScore = Math.max(25, Math.min(100, ecoScore));

      // Safety score: baseline 96, penalized by incidents and critical DVIR failures
      let safetyScore = 96 - driverIncidents.length * 9 - severeIncidents * 7 - Math.min(18, relevantAlerts.length * 3);
      safetyScore = Math.max(20, Math.min(100, safetyScore));

      // Compliance score: licence validity + DVIR pass rate
      const licenceExpired = Boolean(driver.licenceExpiry && driver.licenceExpiry < todayStr);
      let complianceScore = Math.round(dvirPassRatePct * 0.7 + (licenceExpired ? 0 : 30));
      complianceScore = Math.max(20, Math.min(100, complianceScore));

      const overallScore = Math.round(ecoScore * 0.4 + safetyScore * 0.4 + complianceScore * 0.2);
      const tier: DriverScorecardRecord['tier'] =
        overallScore >= 88 ? 'ELITE' : overallScore >= 72 ? 'SOLID' : 'COACHING';

      return {
        driverId: driver.id,
        fullName: driver.fullName,
        licenceNumber: driver.licenceNumber,
        availabilityStatus: driver.availabilityStatus,
        storedSafetyScore: Number(driver.safetyScore || 0),
        overallScore,
        ecoScore,
        safetyScore,
        complianceScore,
        completedTrips: completedTrips.length,
        totalDistanceKm,
        avgKmPerL,
        dvirPassRatePct,
        inspectionCount: driverInspections.length,
        incidentCount: driverIncidents.length,
        telematicsAlertCount: relevantAlerts.length,
        tier,
      };
    })
    .sort((a, b) => b.overallScore - a.overallScore);
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export function computePaginationMeta(params: { page: number; limit: number; total: number }): PaginationMeta {
  const limit = Math.max(1, Math.min(200, Math.floor(params.limit || 25)));
  const total = Math.max(0, Math.floor(params.total || 0));
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const page = Math.max(1, Math.min(totalPages, Math.floor(params.page || 1)));
  return { page, limit, total, totalPages };
}

export function slicePaginatedRows<T>(rows: T[], pageInput: number, limitInput: number): {
  items: T[];
  pagination: PaginationMeta;
} {
  const pagination = computePaginationMeta({
    page: pageInput,
    limit: limitInput,
    total: rows.length,
  });
  const offset = (pagination.page - 1) * pagination.limit;
  return {
    items: rows.slice(offset, offset + pagination.limit),
    pagination,
  };
}

export interface RateLimitTierConfig {
  name: 'auth' | 'gateway' | 'api';
  maxRequests: number;
  windowMs: number;
}

export const DEFAULT_RATE_TIERS: Record<'auth' | 'gateway' | 'api', RateLimitTierConfig> = {
  auth: { name: 'auth', maxRequests: 35, windowMs: 60_000 },
  gateway: { name: 'gateway', maxRequests: 600, windowMs: 60_000 },
  api: { name: 'api', maxRequests: 300, windowMs: 60_000 },
};

export class SlidingWindowRateLimiter {
  private buckets = new Map<string, { count: number; resetAt: number }>();

  public check(key: string, tier: RateLimitTierConfig, now = Date.now()): {
    allowed: boolean;
    limit: number;
    remaining: number;
    resetAt: number;
    retryAfterSec: number;
  } {
    if (this.buckets.size > 5000) {
      this.pruneExpired(now);
    }

    const bucketKey = `${tier.name}:${key}`;
    const existing = this.buckets.get(bucketKey);

    if (!existing || now >= existing.resetAt) {
      const resetAt = now + tier.windowMs;
      this.buckets.set(bucketKey, { count: 1, resetAt });
      return {
        allowed: true,
        limit: tier.maxRequests,
        remaining: Math.max(0, tier.maxRequests - 1),
        resetAt,
        retryAfterSec: 0,
      };
    }

    existing.count += 1;
    const allowed = existing.count <= tier.maxRequests;
    return {
      allowed,
      limit: tier.maxRequests,
      remaining: Math.max(0, tier.maxRequests - existing.count),
      resetAt: existing.resetAt,
      retryAfterSec: allowed ? 0 : Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }

  public pruneExpired(now = Date.now()): number {
    let removed = 0;
    for (const [k, v] of this.buckets.entries()) {
      if (now >= v.resetAt) {
        this.buckets.delete(k);
        removed += 1;
      }
    }
    return removed;
  }

  public get bucketCount(): number {
    return this.buckets.size;
  }
}
