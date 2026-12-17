export const MAX_INTERMEDIATE_STOPS = 10;
export const MAX_TOTAL_STOPS = 12;
export const COORDS_TTL_DAYS = 30;
export const COORDS_TTL_MS = COORDS_TTL_DAYS * 24 * 60 * 60 * 1000;
export const GMP_ATTRIBUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';
export const EAT_OFFSET_MINUTES = 180; // Africa/Nairobi (UTC+3, no DST)

export const ROUTE_OBJECTIVES = ['BALANCED', 'FASTEST', 'FUEL_SAVER'] as const;
export type RouteObjective = (typeof ROUTE_OBJECTIVES)[number];

export const TOLL_POLICIES = ['COMPARE', 'ALLOW', 'AVOID'] as const;
export type TollPolicy = (typeof TOLL_POLICIES)[number];

export const STOP_PRIORITIES = ['HIGH', 'NORMAL', 'LOW'] as const;
export type StopPriority = (typeof STOP_PRIORITIES)[number];

export const STOP_ROLES = ['ORIGIN', 'STOP', 'DESTINATION'] as const;
export type StopRole = (typeof STOP_ROLES)[number];

export const COORDS_SOURCES = ['GEOFENCE', 'GOOGLE_PLACES'] as const;
export type CoordsSource = (typeof COORDS_SOURCES)[number];

export const TRIP_STOP_STATUSES = ['PENDING', 'ARRIVED', 'COMPLETED', 'SKIPPED'] as const;
export type TripStopStatus = (typeof TRIP_STOP_STATUSES)[number];

export const ROUTE_PLAN_STATUSES = ['SAVED', 'DISPATCHED', 'ARCHIVED'] as const;
export type RoutePlanStatus = (typeof ROUTE_PLAN_STATUSES)[number];

export const REGION_SCOPES = ['KE', 'EA'] as const;
export type RegionScope = (typeof REGION_SCOPES)[number];

export const REGION_SCOPE_CODES: Record<RegionScope, string[]> = {
  KE: ['ke'],
  EA: ['ke', 'ug', 'tz', 'rw'],
};

export type WindowStatus = 'NO_WINDOW' | 'EARLY' | 'ON_TIME' | 'LATE';
export type TollSource = 'DETECTED' | 'ALLOWANCE' | 'NONE' | 'UNKNOWN';
export type CandidateStrategy =
  | 'TRAFFIC_OPTIMIZED'
  | 'ENTERED_ORDER'
  | 'WINDOW_PRIORITY'
  | 'TOLL_FREE';

export interface RouteStopDraft {
  clientId: string;
  role: StopRole;
  inputOrder: number;
  label: string;
  address: string | null;
  placeId: string | null;
  geofenceId: string | null;
  lat: number | null;
  lng: number | null;
  coordsSource: CoordsSource;
  coordsCachedAt: string | null;
  priority: StopPriority;
  windowStart: string | null; // 'HH:MM'
  windowEnd: string | null; // 'HH:MM'
  serviceMinutes: number;
  notes: string | null;
}

export interface ComputedLegInput {
  distanceMeters: number;
  durationMillis: number;
  staticDurationMillis: number;
}

export interface TollEstimateInput {
  hasTolls: boolean;
  detectedKesAmount?: number | null;
  detectedCurrency?: string | null;
  detectedRawAmount?: number | null;
}

export interface SimulatedStopEta {
  clientId: string;
  role: StopRole;
  sequenceOrder: number;
  inputOrder: number;
  label: string;
  address: string | null;
  priority: StopPriority;
  windowStart: string | null;
  windowEnd: string | null;
  serviceMinutes: number;
  waitMinutes: number;
  legDistanceKm: number;
  legDurationMinutes: number;
  legStaticDurationMinutes: number;
  legTrafficDelayMinutes: number;
  etaIso: string;
  etdIso: string;
  windowStatus: WindowStatus;
  windowDeltaMinutes: number;
}

export interface CandidateDeltaVsBaseline {
  distanceKm: number;
  durationMinutes: number;
  fuelLitres: number;
  totalCostKes: number;
}

export interface CandidateRouteMetrics {
  key: string;
  label: string;
  description: string;
  strategy: CandidateStrategy;
  avoidsTolls: boolean;
  intermediateOrder: number[];
  distanceKm: number;
  durationMinutes: number;
  staticDurationMinutes: number;
  trafficDelayMinutes: number;
  totalServiceMinutes: number;
  totalWaitMinutes: number;
  totalTripMinutes: number;
  congestionPenaltyPct: number;
  estimatedFuelLitres: number;
  estimatedFuelCost: number;
  hasTolls: boolean;
  tollCost: number;
  tollSource: TollSource;
  estimatedTotalCost: number;
  lateStopCount: number;
  totalLateMinutes: number;
  hasPriorityInversion: boolean;
  plannedArrivalIso: string;
  stops: SimulatedStopEta[];
  warnings: string[];
  deltaVsBaseline: CandidateDeltaVsBaseline | null;
}

export interface GeminiWindowRisk {
  stopLabel: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  detail: string;
}

export interface GeminiRouteBrief {
  recommendedOptionKey: string;
  headline: string;
  executiveSummary: string;
  selectionRationale: string;
  tollTradeoffNote: string;
  fuelEfficiencyNote: string;
  windowRisks: GeminiWindowRisk[];
  regionalAdvisories: string[];
  suggestedDepartureNote: string | null;
  generatedAt?: string;
}

export interface VehicleFuelBaseline {
  efficiencyKmPerL: number;
  pricePerLitre: number;
  source: 'HISTORY' | 'CATEGORY_DEFAULT';
  priceSource: 'HISTORY' | 'DEFAULT';
  sampleCount: number;
  fuelType: string;
  category: string;
}

export interface SavedRoutePlanStop {
  id: string;
  role: StopRole;
  inputOrder: number;
  optimizedOrder: number;
  label: string;
  address: string | null;
  placeId: string | null;
  geofenceId: string | null;
  lat: number | null;
  lng: number | null;
  coordsSource: CoordsSource;
  coordsCachedAt: string | null;
  priority: StopPriority;
  windowStart: string | null;
  windowEnd: string | null;
  serviceMinutes: number;
  notes: string | null;
}

export interface SavedRoutePlanSummary {
  id: string;
  title: string;
  status: RoutePlanStatus;
  vehicleId: string | null;
  vehicleReg: string | null;
  vehicleLabel: string | null;
  driverId: string | null;
  driverName: string | null;
  tripId: string | null;
  tripCode: string | null;
  tripStatus: string | null;
  objective: RouteObjective;
  regionScope: RegionScope;
  tollPolicy: TollPolicy;
  returnToDepot: boolean;
  plannedDepartureAt: string | null;
  stopCount: number;
  originLabel: string | null;
  destinationLabel: string | null;
  selectedOptionKey: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SavedRoutePlanDetail {
  id: string;
  title: string;
  status: RoutePlanStatus;
  vehicleId: string | null;
  driverId: string | null;
  tripId: string | null;
  objective: RouteObjective;
  regionScope: RegionScope;
  returnToDepot: boolean;
  tollPolicy: TollPolicy;
  avoidHighways: boolean;
  avoidFerries: boolean;
  plannedDepartureAt: string | null;
  fuelEfficiencyKmPerL: number;
  fuelPricePerLitre: number;
  estimatedTollAllowance: number;
  selectedOptionKey: string | null;
  aiBriefJson: GeminiRouteBrief | null;
  createdAt: string;
  updatedAt: string;
  stops: SavedRoutePlanStop[];
}

export interface TripStopRecord {
  id: string;
  tripId: string;
  sequenceOrder: number;
  role: StopRole;
  label: string;
  address: string | null;
  placeId: string | null;
  geofenceId: string | null;
  lat: number | null;
  lng: number | null;
  coordsSource: CoordsSource;
  coordsCachedAt: string | null;
  priority: StopPriority;
  windowStart: string | null;
  windowEnd: string | null;
  serviceMinutes: number;
  plannedEtaAt: string | null;
  status: TripStopStatus;
  arrivedAt: string | null;
  completedAt: string | null;
  driverNotes: string | null;
}

export interface RouteStopValidationResult {
  valid: boolean;
  errors: string[];
  intermediateCount: number;
}

const HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

const PRIORITY_RANK: Record<StopPriority, number> = {
  HIGH: 0,
  NORMAL: 1,
  LOW: 2,
};

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function round1(n: number): number {
  return Math.round((n + Number.EPSILON) * 10) / 10;
}

export function sanitizeStopText(value: string | null | undefined, maxLen = 200): string {
  if (!value) return '';
  return value.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export function isValidHhMm(value: string | null | undefined): value is string {
  return typeof value === 'string' && HHMM_REGEX.test(value.trim());
}

export function hhMmToMinutes(value: string): number {
  const match = HHMM_REGEX.exec(value.trim());
  if (!match) return -1;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function parseEatWindowOnDate(departureIso: string, hhmm: string | null | undefined): number | null {
  if (!isValidHhMm(hhmm)) return null;
  const depMs = Date.parse(departureIso);
  if (!Number.isFinite(depMs)) return null;
  const eatMs = depMs + EAT_OFFSET_MINUTES * 60_000;
  const eatDate = new Date(eatMs);
  const year = eatDate.getUTCFullYear();
  const month = eatDate.getUTCMonth();
  const day = eatDate.getUTCDate();
  const totalMins = hhMmToMinutes(hhmm);
  const hours = Math.floor(totalMins / 60);
  const minutes = totalMins % 60;
  return Date.UTC(year, month, day, hours, minutes, 0, 0) - EAT_OFFSET_MINUTES * 60_000;
}

export function getDefaultFuelBaseline(
  category: string | null | undefined,
  fuelType: string | null | undefined
): { efficiencyKmPerL: number; pricePerLitre: number } {
  const cat = (category || '').toLowerCase();
  let efficiencyKmPerL = 7.5;
  if (cat.includes('trailer') || cat.includes('prime') || cat.includes('artic')) {
    efficiencyKmPerL = 3.2;
  } else if (cat.includes('truck') || cat.includes('lorry') || cat.includes('cargo')) {
    efficiencyKmPerL = 5.2;
  } else if (cat.includes('bus') || cat.includes('coach')) {
    efficiencyKmPerL = 5.5;
  } else if (cat.includes('matatu') || cat.includes('mini')) {
    efficiencyKmPerL = 7.8;
  } else if (cat.includes('van')) {
    efficiencyKmPerL = 9.5;
  } else if (cat.includes('pickup') || cat.includes('pick-up')) {
    efficiencyKmPerL = 10.5;
  } else if (cat.includes('suv') || cat.includes('4x4')) {
    efficiencyKmPerL = 10.8;
  } else if (cat.includes('sedan') || cat.includes('saloon') || cat.includes('car')) {
    efficiencyKmPerL = 12.2;
  } else if (cat.includes('motor') || cat.includes('bike')) {
    efficiencyKmPerL = 32;
  }

  const fuel = (fuelType || '').toLowerCase();
  let pricePerLitre = 178;
  if (fuel.includes('petrol') || fuel.includes('gasoline')) {
    pricePerLitre = 185;
  } else if (fuel.includes('hybrid')) {
    pricePerLitre = 185;
  } else if (fuel.includes('electric') || fuel.includes('ev')) {
    pricePerLitre = 25;
  }

  return { efficiencyKmPerL, pricePerLitre };
}

export interface FuelHistorySample {
  calculatedEfficiencyKmPerL: number | string | null | undefined;
  unitPrice: number | string | null | undefined;
  isAnomaly?: boolean | null;
}

export function deriveVehicleFuelBaseline(
  vehicle: { category?: string | null; fuelType?: string | null },
  recentFuelRows: FuelHistorySample[]
): VehicleFuelBaseline {
  const defaults = getDefaultFuelBaseline(vehicle.category, vehicle.fuelType);
  const effSamples: number[] = [];
  let latestPrice: number | null = null;

  for (const row of recentFuelRows) {
    if (row.isAnomaly) continue;
    const eff = Number(row.calculatedEfficiencyKmPerL);
    if (Number.isFinite(eff) && eff >= 1 && eff <= 45 && effSamples.length < 10) {
      effSamples.push(eff);
    }
    if (latestPrice === null) {
      const price = Number(row.unitPrice);
      if (Number.isFinite(price) && price >= 20 && price <= 1000) {
        latestPrice = round2(price);
      }
    }
  }

  const hasHistory = effSamples.length > 0;
  const avgEff = hasHistory
    ? round2(effSamples.reduce((sum, v) => sum + v, 0) / effSamples.length)
    : defaults.efficiencyKmPerL;

  return {
    efficiencyKmPerL: avgEff,
    pricePerLitre: latestPrice ?? defaults.pricePerLitre,
    source: hasHistory ? 'HISTORY' : 'CATEGORY_DEFAULT',
    priceSource: latestPrice !== null ? 'HISTORY' : 'DEFAULT',
    sampleCount: effSamples.length,
    fuelType: vehicle.fuelType || 'Diesel',
    category: vehicle.category || 'Commercial',
  };
}

export function mapFuelTypeToEmissionType(
  fuelType: string | null | undefined
): 'DIESEL' | 'GASOLINE' | 'HYBRID' | 'ELECTRIC' {
  const normalized = (fuelType || '').toLowerCase();
  if (normalized.includes('electric') || normalized.includes('ev')) return 'ELECTRIC';
  if (normalized.includes('hybrid')) return 'HYBRID';
  if (normalized.includes('petrol') || normalized.includes('gasoline')) return 'GASOLINE';
  return 'DIESEL';
}

export function isCachedCoordFresh(
  coordsCachedAt: string | Date | null | undefined,
  coordsSource: string | null | undefined,
  nowMs = Date.now()
): boolean {
  if (coordsSource === 'GEOFENCE') return true;
  if (!coordsCachedAt) return false;
  const cachedMs = coordsCachedAt instanceof Date ? coordsCachedAt.getTime() : Date.parse(coordsCachedAt);
  if (!Number.isFinite(cachedMs)) return false;
  return nowMs - cachedMs <= COORDS_TTL_MS && cachedMs <= nowMs + 60_000 * 60;
}

export function stripExpiredCoords<
  T extends {
    lat: number | string | null;
    lng: number | string | null;
    coordsSource: string;
    coordsCachedAt: string | Date | null;
  },
>(stop: T, nowMs = Date.now()): Omit<T, 'lat' | 'lng'> & { lat: number | null; lng: number | null } {
  const fresh = isCachedCoordFresh(stop.coordsCachedAt, stop.coordsSource, nowMs);
  if (!fresh || stop.lat === null || stop.lng === null) {
    return { ...stop, lat: null, lng: null };
  }
  const latNum = Number(stop.lat);
  const lngNum = Number(stop.lng);
  if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) {
    return { ...stop, lat: null, lng: null };
  }
  return { ...stop, lat: latNum, lng: lngNum };
}

function stopIdentityKey(stop: Pick<RouteStopDraft, 'placeId' | 'geofenceId' | 'label' | 'lat' | 'lng'>): string {
  if (stop.geofenceId) return `geo:${stop.geofenceId}`;
  if (stop.placeId) return `place:${stop.placeId}`;
  if (stop.lat !== null && stop.lng !== null) {
    return `ll:${stop.lat.toFixed(5)},${stop.lng.toFixed(5)}`;
  }
  return `txt:${sanitizeStopText(stop.label, 120).toLowerCase()}`;
}

export function validateDraftStops(
  origin: RouteStopDraft | null,
  intermediates: RouteStopDraft[],
  destination: RouteStopDraft | null,
  returnToDepot: boolean
): RouteStopValidationResult {
  const errors: string[] = [];
  const effectiveDest = returnToDepot ? origin : destination;

  if (!origin || !sanitizeStopText(origin.label)) {
    errors.push('Select an origin location before optimizing.');
  }
  if (!effectiveDest || !sanitizeStopText(effectiveDest.label)) {
    errors.push('Select a final destination or enable Return to Origin.');
  }
  if (intermediates.length > MAX_INTERMEDIATE_STOPS) {
    errors.push(`A maximum of ${MAX_INTERMEDIATE_STOPS} intermediate stops is supported per route.`);
  }
  if (returnToDepot && intermediates.length === 0) {
    errors.push('Add at least one delivery stop when Return to Origin is enabled.');
  }

  intermediates.forEach((stop, idx) => {
    const num = idx + 1;
    if (!sanitizeStopText(stop.label)) {
      errors.push(`Stop ${num} is missing a location.`);
    }
    if (stop.windowStart && !isValidHhMm(stop.windowStart)) {
      errors.push(`Stop ${num} earliest time must be in HH:MM format.`);
    }
    if (stop.windowEnd && !isValidHhMm(stop.windowEnd)) {
      errors.push(`Stop ${num} latest time must be in HH:MM format.`);
    }
    if (isValidHhMm(stop.windowStart) && isValidHhMm(stop.windowEnd)) {
      if (hhMmToMinutes(stop.windowEnd) < hhMmToMinutes(stop.windowStart)) {
        errors.push(`Stop ${num} closing time cannot be earlier than its opening time.`);
      }
    }
    if (!Number.isFinite(stop.serviceMinutes) || stop.serviceMinutes < 0 || stop.serviceMinutes > 480) {
      errors.push(`Stop ${num} service duration must be between 0 and 480 minutes.`);
    }
  });

  if (effectiveDest && !returnToDepot) {
    if (effectiveDest.windowStart && !isValidHhMm(effectiveDest.windowStart)) {
      errors.push('Destination earliest time must be in HH:MM format.');
    }
    if (effectiveDest.windowEnd && !isValidHhMm(effectiveDest.windowEnd)) {
      errors.push('Destination latest time must be in HH:MM format.');
    }
    if (isValidHhMm(effectiveDest.windowStart) && isValidHhMm(effectiveDest.windowEnd)) {
      if (hhMmToMinutes(effectiveDest.windowEnd) < hhMmToMinutes(effectiveDest.windowStart)) {
        errors.push('Destination closing time cannot be earlier than its opening time.');
      }
    }
  }

  if (origin && effectiveDest && errors.length === 0) {
    const sequence = [origin, ...intermediates, effectiveDest];
    for (let i = 1; i < sequence.length; i += 1) {
      const prev = sequence[i - 1];
      const curr = sequence[i];
      if (sanitizeStopText(prev.label) && stopIdentityKey(prev) === stopIdentityKey(curr)) {
        errors.push(`Consecutive duplicate stop detected at "${sanitizeStopText(curr.label, 60)}".`);
        break;
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    intermediateCount: intermediates.length,
  };
}

export function hasWindowOrPriorityConstraints(intermediates: RouteStopDraft[]): boolean {
  return intermediates.some(
    (stop) =>
      stop.priority !== 'NORMAL' ||
      isValidHhMm(stop.windowStart) ||
      isValidHhMm(stop.windowEnd)
  );
}

export function buildPriorityWindowOrder(intermediates: RouteStopDraft[]): number[] {
  return intermediates
    .map((stop, index) => ({ stop, index }))
    .sort((a, b) => {
      const aEnd = isValidHhMm(a.stop.windowEnd) ? hhMmToMinutes(a.stop.windowEnd) : Number.POSITIVE_INFINITY;
      const bEnd = isValidHhMm(b.stop.windowEnd) ? hhMmToMinutes(b.stop.windowEnd) : Number.POSITIVE_INFINITY;
      if (aEnd !== bEnd) return aEnd - bEnd;

      const aPri = PRIORITY_RANK[a.stop.priority] ?? 1;
      const bPri = PRIORITY_RANK[b.stop.priority] ?? 1;
      if (aPri !== bPri) return aPri - bPri;

      const aStart = isValidHhMm(a.stop.windowStart) ? hhMmToMinutes(a.stop.windowStart) : Number.POSITIVE_INFINITY;
      const bStart = isValidHhMm(b.stop.windowStart) ? hhMmToMinutes(b.stop.windowStart) : Number.POSITIVE_INFINITY;
      if (aStart !== bStart) return aStart - bStart;

      return a.index - b.index;
    })
    .map((item) => item.index);
}

export function isSameIndexOrder(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export interface SimulateCandidateParams {
  key: string;
  label: string;
  description: string;
  strategy: CandidateStrategy;
  avoidsTolls: boolean;
  orderedStops: RouteStopDraft[];
  intermediateOrder: number[];
  legs: ComputedLegInput[];
  departureIso: string;
  fuelEfficiencyKmPerL: number;
  fuelPricePerLitre: number;
  estimatedTollAllowance: number;
  tollEstimate?: TollEstimateInput | null;
  warnings?: string[];
}

export function simulateRouteCandidate(params: SimulateCandidateParams): CandidateRouteMetrics {
  const {
    key,
    label,
    description,
    strategy,
    avoidsTolls,
    orderedStops,
    intermediateOrder,
    legs,
    departureIso,
    fuelEfficiencyKmPerL,
    fuelPricePerLitre,
    estimatedTollAllowance,
    tollEstimate,
    warnings = [],
  } = params;

  const safeDepartureMs = Number.isFinite(Date.parse(departureIso))
    ? Date.parse(departureIso)
    : Date.now();
  const safeDepartureIso = new Date(safeDepartureMs).toISOString();
  const safeEff = Math.max(0.5, fuelEfficiencyKmPerL || 7.5);
  const safePrice = Math.max(0, fuelPricePerLitre || 0);
  const safeAllowance = Math.max(0, estimatedTollAllowance || 0);

  let totalDistanceMeters = 0;
  let totalDurationMillis = 0;
  let totalStaticDurationMillis = 0;
  let totalServiceMinutes = 0;
  let totalWaitMinutes = 0;
  let lateStopCount = 0;
  let totalLateMinutes = 0;

  let cursorMs = safeDepartureMs;
  const simulatedStops: SimulatedStopEta[] = [];

  for (let i = 0; i < orderedStops.length; i += 1) {
    const stop = orderedStops[i];
    if (i === 0) {
      simulatedStops.push({
        clientId: stop.clientId,
        role: stop.role,
        sequenceOrder: 0,
        inputOrder: stop.inputOrder,
        label: sanitizeStopText(stop.label, 140),
        address: stop.address ? sanitizeStopText(stop.address, 220) : null,
        priority: stop.priority,
        windowStart: stop.windowStart,
        windowEnd: stop.windowEnd,
        serviceMinutes: 0,
        waitMinutes: 0,
        legDistanceKm: 0,
        legDurationMinutes: 0,
        legStaticDurationMinutes: 0,
        legTrafficDelayMinutes: 0,
        etaIso: safeDepartureIso,
        etdIso: safeDepartureIso,
        windowStatus: 'NO_WINDOW',
        windowDeltaMinutes: 0,
      });
      continue;
    }

    const leg = legs[i - 1] ?? { distanceMeters: 0, durationMillis: 0, staticDurationMillis: 0 };
    const distMeters = Math.max(0, leg.distanceMeters || 0);
    const durMillis = Math.max(0, leg.durationMillis || 0);
    const staticMillis = Math.max(0, leg.staticDurationMillis || durMillis);

    totalDistanceMeters += distMeters;
    totalDurationMillis += durMillis;
    totalStaticDurationMillis += staticMillis;

    const legDurMins = round1(durMillis / 60_000);
    const legStaticMins = round1(staticMillis / 60_000);
    const legDelayMins = round1(Math.max(0, legDurMins - legStaticMins));

    const etaMs = cursorMs + durMillis;
    const winStartMs = parseEatWindowOnDate(safeDepartureIso, stop.windowStart);
    const winEndMs = parseEatWindowOnDate(safeDepartureIso, stop.windowEnd);

    let windowStatus: WindowStatus = 'NO_WINDOW';
    let windowDeltaMinutes = 0;
    let waitMinutes = 0;
    let serviceStartMs = etaMs;

    if (winEndMs !== null && etaMs > winEndMs) {
      windowStatus = 'LATE';
      windowDeltaMinutes = Math.ceil((etaMs - winEndMs) / 60_000);
      lateStopCount += 1;
      totalLateMinutes += windowDeltaMinutes;
    } else if (winStartMs !== null && etaMs < winStartMs) {
      windowStatus = 'EARLY';
      waitMinutes = Math.ceil((winStartMs - etaMs) / 60_000);
      windowDeltaMinutes = -waitMinutes;
      serviceStartMs = winStartMs;
      totalWaitMinutes += waitMinutes;
    } else if (winStartMs !== null || winEndMs !== null) {
      windowStatus = 'ON_TIME';
      windowDeltaMinutes = 0;
    }

    const isDestination = i === orderedStops.length - 1;
    const dwell = isDestination ? Math.max(0, stop.serviceMinutes || 0) : Math.max(0, stop.serviceMinutes || 0);
    if (!isDestination) {
      totalServiceMinutes += dwell;
    }
    const etdMs = serviceStartMs + (isDestination ? 0 : dwell * 60_000);
    cursorMs = etdMs;

    simulatedStops.push({
      clientId: stop.clientId,
      role: stop.role,
      sequenceOrder: i,
      inputOrder: stop.inputOrder,
      label: sanitizeStopText(stop.label, 140),
      address: stop.address ? sanitizeStopText(stop.address, 220) : null,
      priority: stop.priority,
      windowStart: stop.windowStart,
      windowEnd: stop.windowEnd,
      serviceMinutes: isDestination ? 0 : dwell,
      waitMinutes,
      legDistanceKm: round1(distMeters / 1000),
      legDurationMinutes: legDurMins,
      legStaticDurationMinutes: legStaticMins,
      legTrafficDelayMinutes: legDelayMins,
      etaIso: new Date(etaMs).toISOString(),
      etdIso: new Date(etdMs).toISOString(),
      windowStatus,
      windowDeltaMinutes,
    });
  }

  let hasPriorityInversion = false;
  const middleStops = orderedStops.slice(1, -1);
  for (let i = 0; i < middleStops.length; i += 1) {
    for (let j = i + 1; j < middleStops.length; j += 1) {
      const earlier = middleStops[i];
      const later = middleStops[j];
      if (later.priority === 'HIGH' && earlier.priority !== 'HIGH') {
        const earlierEnd = isValidHhMm(earlier.windowEnd) ? hhMmToMinutes(earlier.windowEnd) : Number.POSITIVE_INFINITY;
        const laterEnd = isValidHhMm(later.windowEnd) ? hhMmToMinutes(later.windowEnd) : Number.POSITIVE_INFINITY;
        if (earlierEnd >= laterEnd) {
          hasPriorityInversion = true;
          break;
        }
      }
    }
    if (hasPriorityInversion) break;
  }

  const distanceKm = round1(totalDistanceMeters / 1000);
  const durationMinutes = round1(totalDurationMillis / 60_000);
  const staticDurationMinutes = round1(totalStaticDurationMillis / 60_000);
  const trafficDelayMinutes = round1(Math.max(0, durationMinutes - staticDurationMinutes));
  const totalTripMinutes = round1(Math.max(0, (cursorMs - safeDepartureMs) / 60_000));

  const delayRatio =
    staticDurationMinutes > 0
      ? Math.max(0, (durationMinutes - staticDurationMinutes) / staticDurationMinutes)
      : 0;
  const congestionPenaltyPct = round1(Math.min(35, delayRatio * 28));
  const estimatedFuelLitres = round2((distanceKm / safeEff) * (1 + congestionPenaltyPct / 100));
  const estimatedFuelCost = round2(estimatedFuelLitres * safePrice);

  let hasTolls = false;
  let tollCost = 0;
  let tollSource: TollSource = 'NONE';
  if (!avoidsTolls && tollEstimate?.hasTolls) {
    hasTolls = true;
    if (
      typeof tollEstimate.detectedKesAmount === 'number' &&
      Number.isFinite(tollEstimate.detectedKesAmount) &&
      tollEstimate.detectedKesAmount > 0
    ) {
      tollCost = round2(tollEstimate.detectedKesAmount);
      tollSource = 'DETECTED';
    } else if (safeAllowance > 0) {
      tollCost = round2(safeAllowance);
      tollSource = 'ALLOWANCE';
    } else {
      tollCost = 0;
      tollSource = 'UNKNOWN';
    }
  }

  const estimatedTotalCost = round2(estimatedFuelCost + tollCost);

  return {
    key,
    label,
    description,
    strategy,
    avoidsTolls,
    intermediateOrder,
    distanceKm,
    durationMinutes,
    staticDurationMinutes,
    trafficDelayMinutes,
    totalServiceMinutes,
    totalWaitMinutes,
    totalTripMinutes,
    congestionPenaltyPct,
    estimatedFuelLitres,
    estimatedFuelCost,
    hasTolls,
    tollCost,
    tollSource,
    estimatedTotalCost,
    lateStopCount,
    totalLateMinutes,
    hasPriorityInversion,
    plannedArrivalIso: new Date(cursorMs).toISOString(),
    stops: simulatedStops,
    warnings: warnings.map((w) => sanitizeStopText(w, 200)).filter(Boolean).slice(0, 6),
    deltaVsBaseline: null,
  };
}

export function attachBaselineDeltas(
  candidates: CandidateRouteMetrics[]
): CandidateRouteMetrics[] {
  if (candidates.length === 0) return [];
  const baseline =
    candidates.find((c) => c.strategy === 'ENTERED_ORDER') ??
    candidates[candidates.length - 1];
  return candidates.map((c) => {
    if (c.key === baseline.key && candidates.length === 1) {
      return { ...c, deltaVsBaseline: null };
    }
    return {
      ...c,
      deltaVsBaseline: {
        distanceKm: round1(c.distanceKm - baseline.distanceKm),
        durationMinutes: round1(c.durationMinutes - baseline.durationMinutes),
        fuelLitres: round2(c.estimatedFuelLitres - baseline.estimatedFuelLitres),
        totalCostKes: round2(c.estimatedTotalCost - baseline.estimatedTotalCost),
      },
    };
  });
}

export function pickDeterministicBestOption(
  candidates: CandidateRouteMetrics[],
  objective: RouteObjective
): CandidateRouteMetrics | null {
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  const maxDur = Math.max(...candidates.map((c) => c.totalTripMinutes), 1);
  const minDur = Math.min(...candidates.map((c) => c.totalTripMinutes));
  const maxCost = Math.max(...candidates.map((c) => c.estimatedTotalCost), 1);
  const minCost = Math.min(...candidates.map((c) => c.estimatedTotalCost));
  const maxDelay = Math.max(...candidates.map((c) => c.trafficDelayMinutes), 1);
  const minDelay = Math.min(...candidates.map((c) => c.trafficDelayMinutes));

  const norm = (val: number, min: number, max: number) =>
    max - min < 0.001 ? 0 : (val - min) / (max - min);

  const sorted = [...candidates].sort((a, b) => {
    if (a.lateStopCount !== b.lateStopCount) return a.lateStopCount - b.lateStopCount;
    if (a.totalLateMinutes !== b.totalLateMinutes) return a.totalLateMinutes - b.totalLateMinutes;

    if (objective === 'FASTEST') {
      if (a.totalTripMinutes !== b.totalTripMinutes) return a.totalTripMinutes - b.totalTripMinutes;
      return a.estimatedTotalCost - b.estimatedTotalCost;
    }
    if (objective === 'FUEL_SAVER') {
      if (a.estimatedTotalCost !== b.estimatedTotalCost) {
        return a.estimatedTotalCost - b.estimatedTotalCost;
      }
      if (a.estimatedFuelLitres !== b.estimatedFuelLitres) {
        return a.estimatedFuelLitres - b.estimatedFuelLitres;
      }
      return a.totalTripMinutes - b.totalTripMinutes;
    }

    const scoreA =
      0.5 * norm(a.totalTripMinutes, minDur, maxDur) +
      0.35 * norm(a.estimatedTotalCost, minCost, maxCost) +
      0.15 * norm(a.trafficDelayMinutes, minDelay, maxDelay);
    const scoreB =
      0.5 * norm(b.totalTripMinutes, minDur, maxDur) +
      0.35 * norm(b.estimatedTotalCost, minCost, maxCost) +
      0.15 * norm(b.trafficDelayMinutes, minDelay, maxDelay);

    if (Math.abs(scoreA - scoreB) > 0.0001) return scoreA - scoreB;
    return a.totalTripMinutes - b.totalTripMinutes;
  });

  return sorted[0];
}

export function buildGoogleMapsNavUrl(stop: {
  label: string;
  address?: string | null;
  placeId?: string | null;
  lat?: number | null;
  lng?: number | null;
}): string {
  const params = new URLSearchParams();
  params.set('api', '1');
  params.set('travelmode', 'driving');
  if (
    typeof stop.lat === 'number' &&
    typeof stop.lng === 'number' &&
    Number.isFinite(stop.lat) &&
    Number.isFinite(stop.lng)
  ) {
    params.set('destination', `${stop.lat.toFixed(6)},${stop.lng.toFixed(6)}`);
  } else {
    params.set('destination', sanitizeStopText(stop.address || stop.label, 200));
  }
  if (stop.placeId && /^[A-Za-z0-9_-]{10,200}$/.test(stop.placeId)) {
    params.set('destination_place_id', stop.placeId);
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

export function buildMultiStopGoogleMapsUrl(
  stops: Array<{
    label: string;
    address?: string | null;
    placeId?: string | null;
    lat?: number | null;
    lng?: number | null;
  }>
): string | null {
  if (stops.length < 2) return null;
  const formatPoint = (s: {
    label: string;
    address?: string | null;
    lat?: number | null;
    lng?: number | null;
  }) => {
    if (
      typeof s.lat === 'number' &&
      typeof s.lng === 'number' &&
      Number.isFinite(s.lat) &&
      Number.isFinite(s.lng)
    ) {
      return `${s.lat.toFixed(6)},${s.lng.toFixed(6)}`;
    }
    return sanitizeStopText(s.address || s.label, 180);
  };

  const origin = stops[0];
  const destination = stops[stops.length - 1];
  const intermediates = stops.slice(1, -1);

  const params = new URLSearchParams();
  params.set('api', '1');
  params.set('travelmode', 'driving');
  params.set('origin', formatPoint(origin));
  if (origin.placeId && /^[A-Za-z0-9_-]{10,200}$/.test(origin.placeId)) {
    params.set('origin_place_id', origin.placeId);
  }
  params.set('destination', formatPoint(destination));
  if (destination.placeId && /^[A-Za-z0-9_-]{10,200}$/.test(destination.placeId)) {
    params.set('destination_place_id', destination.placeId);
  }
  if (intermediates.length > 0) {
    params.set('waypoints', intermediates.map(formatPoint).join('|'));
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

export function formatDurationMinutes(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return '0 min';
  const rounded = Math.round(minutes);
  const hrs = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (hrs === 0) return `${mins} min`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}

export function formatTimeEat(iso: string | null | undefined): string {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '—';
  const eat = new Date(ms + EAT_OFFSET_MINUTES * 60_000);
  const hh = String(eat.getUTCHours()).padStart(2, '0');
  const mm = String(eat.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatDateTimeEat(iso: string | null | undefined): string {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '—';
  try {
    return new Intl.DateTimeFormat('en-KE', {
      timeZone: 'Africa/Nairobi',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(ms));
  } catch {
    return formatTimeEat(iso);
  }
}

export function canTransitionTripStop(from: TripStopStatus, to: TripStopStatus): boolean {
  if (from === to) return false;
  switch (from) {
    case 'PENDING':
      return to === 'ARRIVED' || to === 'COMPLETED' || to === 'SKIPPED';
    case 'ARRIVED':
      return to === 'COMPLETED' || to === 'SKIPPED' || to === 'PENDING';
    case 'COMPLETED':
    case 'SKIPPED':
      return to === 'PENDING';
    default:
      return false;
  }
}

export function isGmpQuotaError(err: unknown): boolean {
  if (!err) return false;
  if (typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    if (rec.status === 429 || rec.code === 429) return true;
    const statusStr = String(rec.status ?? '').toUpperCase();
    const codeStr = String(rec.code ?? '').toUpperCase();
    if (
      statusStr === 'RESOURCE_EXHAUSTED' ||
      statusStr === 'OVER_QUERY_LIMIT' ||
      codeStr === 'RESOURCE_EXHAUSTED' ||
      codeStr === 'OVER_QUERY_LIMIT'
    ) {
      return true;
    }
    if (rec.error && typeof rec.error === 'object') {
      const inner = rec.error as Record<string, unknown>;
      if (inner.code === 429 || String(inner.status ?? '').toUpperCase() === 'RESOURCE_EXHAUSTED') {
        return true;
      }
    }
  }
  const text = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  return (
    text.includes('RESOURCE_EXHAUSTED') ||
    text.includes('OVER_QUERY_LIMIT') ||
    text.includes('OverQuotaMapError') ||
    text.includes('QuotaExceededError') ||
    /\b429\b/.test(text)
  );
}

export type OptimizationRunMode = 'full' | 'quick';

export interface OptimizationSettingsInput {
  objective: RouteObjective;
  regionScope: RegionScope;
  tollPolicy: TollPolicy;
  avoidHighways: boolean;
  avoidFerries: boolean;
  departureIso: string;
}

export interface ResolvedOptimizationSettings extends OptimizationSettingsInput {
  mode: OptimizationRunMode;
  singleFastest: boolean;
  skipAiBrief: boolean;
  showTraffic: boolean;
}

export const QUICK_DISPATCH_PRESET = {
  objective: 'FASTEST' as RouteObjective,
  regionScope: 'KE' as RegionScope,
  tollPolicy: 'ALLOW' as TollPolicy,
  avoidHighways: false,
  avoidFerries: false,
  singleFastest: true,
  skipAiBrief: true,
  showTraffic: true,
} as const;

export function resolveOptimizationPreset(
  mode: OptimizationRunMode,
  current: OptimizationSettingsInput,
  nowIso: string = new Date().toISOString()
): ResolvedOptimizationSettings {
  if (mode === 'quick') {
    return {
      mode: 'quick',
      objective: QUICK_DISPATCH_PRESET.objective,
      regionScope: QUICK_DISPATCH_PRESET.regionScope,
      tollPolicy: QUICK_DISPATCH_PRESET.tollPolicy,
      avoidHighways: QUICK_DISPATCH_PRESET.avoidHighways,
      avoidFerries: QUICK_DISPATCH_PRESET.avoidFerries,
      departureIso: nowIso,
      singleFastest: true,
      skipAiBrief: true,
      showTraffic: true,
    };
  }
  return {
    mode: 'full',
    ...current,
    singleFastest: false,
    skipAiBrief: false,
    showTraffic: false,
  };
}

export function buildPrimaryCandidateLabel(params: {
  avoidTolls: boolean;
  orderWasChanged: boolean;
  singleFastest: boolean;
}): string {
  const { avoidTolls, orderWasChanged, singleFastest } = params;
  if (singleFastest) {
    return orderWasChanged ? 'Fastest Now (Re-sequenced)' : 'Fastest Live Route';
  }
  if (avoidTolls) {
    return orderWasChanged ? 'Optimized (Toll-Free)' : 'Toll-Free Route';
  }
  return orderWasChanged ? 'Optimized Sequence' : 'Live Traffic Route';
}

