import { describe, expect, it } from 'vitest';
import {
  attachBaselineDeltas,
  buildGoogleMapsNavUrl,
  buildMultiStopGoogleMapsUrl,
  buildPrimaryCandidateLabel,
  buildPriorityWindowOrder,
  canTransitionTripStop,
  COORDS_TTL_DAYS,
  deriveVehicleFuelBaseline,
  formatDurationMinutes,
  formatTimeEat,
  getDefaultFuelBaseline,
  GMP_ATTRIBUTION_ID,
  hasWindowOrPriorityConstraints,
  isCachedCoordFresh,
  isGmpQuotaError,
  isSameIndexOrder,
  mapFuelTypeToEmissionType,
  MAX_INTERMEDIATE_STOPS,
  pickDeterministicBestOption,
  QUICK_DISPATCH_PRESET,
  resolveOptimizationPreset,
  type RouteStopDraft,
  simulateRouteCandidate,
  stripExpiredCoords,
  validateDraftStops,
} from '../src/shared/routeOptimization.ts';
import { TENANT_SCOPED_TABLES } from '../src/db/schema/rls.ts';
import { PERFORMANCE_INDEX_DEFINITIONS } from '../src/db/indexes.ts';
import { routePlans, routePlanStops, tripStops } from '../src/db/schema.ts';
import { validateEnvironment } from '../src/server/env.ts';

function makeStop(overrides: Partial<RouteStopDraft> = {}): RouteStopDraft {
  return {
    clientId: overrides.clientId ?? 's-1',
    role: overrides.role ?? 'STOP',
    inputOrder: overrides.inputOrder ?? 0,
    label: overrides.label ?? 'Sample Depot',
    address: overrides.address ?? null,
    placeId: overrides.placeId ?? null,
    geofenceId: overrides.geofenceId ?? null,
    lat: overrides.lat ?? -1.3219,
    lng: overrides.lng ?? 36.8902,
    coordsSource: overrides.coordsSource ?? 'GEOFENCE',
    coordsCachedAt: overrides.coordsCachedAt ?? new Date().toISOString(),
    priority: overrides.priority ?? 'NORMAL',
    windowStart: overrides.windowStart ?? null,
    windowEnd: overrides.windowEnd ?? null,
    serviceMinutes: overrides.serviceMinutes ?? 15,
    notes: overrides.notes ?? null,
  };
}

describe('Route Optimization Shared Helpers', () => {
  it('uses the required AI Studio Google Maps attribution ID override', () => {
    expect(GMP_ATTRIBUTION_ID).toBe('gmp_mcp_codeassist_v1_aistudio');
    expect(MAX_INTERMEDIATE_STOPS).toBe(10);
    expect(COORDS_TTL_DAYS).toBe(30);
  });

  it('derives fuel baselines from non-anomaly history and falls back to category defaults', () => {
    const fromHistory = deriveVehicleFuelBaseline(
      { category: 'Cargo Truck', fuelType: 'Diesel' },
      [
        { calculatedEfficiencyKmPerL: '6.00', unitPrice: '180.50', isAnomaly: false },
        { calculatedEfficiencyKmPerL: '99.00', unitPrice: '999.00', isAnomaly: true },
        { calculatedEfficiencyKmPerL: '5.00', unitPrice: '175.00', isAnomaly: false },
      ]
    );
    expect(fromHistory.source).toBe('HISTORY');
    expect(fromHistory.priceSource).toBe('HISTORY');
    expect(fromHistory.sampleCount).toBe(2);
    expect(fromHistory.efficiencyKmPerL).toBe(5.5);
    expect(fromHistory.pricePerLitre).toBe(180.5);

    const fallback = deriveVehicleFuelBaseline({ category: 'Van', fuelType: 'Petrol' }, []);
    expect(fallback.source).toBe('CATEGORY_DEFAULT');
    expect(fallback.efficiencyKmPerL).toBe(9.5);
    expect(fallback.pricePerLitre).toBe(185);
    expect(getDefaultFuelBaseline('Trailer', 'Diesel').efficiencyKmPerL).toBe(3.2);
    expect(mapFuelTypeToEmissionType('Diesel')).toBe('DIESEL');
    expect(mapFuelTypeToEmissionType('Petrol')).toBe('GASOLINE');
    expect(mapFuelTypeToEmissionType('Hybrid')).toBe('HYBRID');
    expect(mapFuelTypeToEmissionType('Electric')).toBe('ELECTRIC');
  });

  it('enforces 30-day coordinate TTL for Google Places while preserving tenant geofences', () => {
    const now = Date.UTC(2026, 6, 15, 10, 0, 0);
    const freshDate = new Date(now - 5 * 24 * 60 * 60 * 1000).toISOString();
    const expiredDate = new Date(now - 31 * 24 * 60 * 60 * 1000).toISOString();

    expect(isCachedCoordFresh(freshDate, 'GOOGLE_PLACES', now)).toBe(true);
    expect(isCachedCoordFresh(expiredDate, 'GOOGLE_PLACES', now)).toBe(false);
    expect(isCachedCoordFresh(null, 'GOOGLE_PLACES', now)).toBe(false);
    expect(isCachedCoordFresh(expiredDate, 'GEOFENCE', now)).toBe(true);

    const stripped = stripExpiredCoords(
      { lat: '-1.290000', lng: '36.820000', coordsSource: 'GOOGLE_PLACES', coordsCachedAt: expiredDate },
      now
    );
    expect(stripped.lat).toBeNull();
    expect(stripped.lng).toBeNull();

    const kept = stripExpiredCoords(
      { lat: '-1.290000', lng: '36.820000', coordsSource: 'GEOFENCE', coordsCachedAt: expiredDate },
      now
    );
    expect(kept.lat).toBe(-1.29);
    expect(kept.lng).toBe(36.82);
  });

  it('validates draft stops, consecutive duplicates, stop cap, and time windows', () => {
    const origin = makeStop({ clientId: 'o', role: 'ORIGIN', label: 'Hub A', geofenceId: 'g-1' });
    const dest = makeStop({ clientId: 'd', role: 'DESTINATION', label: 'Hub B', geofenceId: 'g-2' });

    expect(validateDraftStops(origin, [], dest, false).valid).toBe(true);
    expect(validateDraftStops(origin, [], origin, false).valid).toBe(false);
    expect(validateDraftStops(origin, [], dest, true).valid).toBe(false);

    const badWindow = makeStop({
      clientId: 's1',
      label: 'Client X',
      geofenceId: 'g-3',
      windowStart: '14:00',
      windowEnd: '12:00',
    });
    expect(validateDraftStops(origin, [badWindow], dest, false).valid).toBe(false);

    const tooMany = Array.from({ length: 11 }, (_, i) =>
      makeStop({ clientId: `m-${i}`, label: `Stop ${i}`, geofenceId: `g-m-${i}` })
    );
    expect(validateDraftStops(origin, tooMany, dest, false).valid).toBe(false);
  });

  it('orders intermediate stops by closing deadline then priority', () => {
    const stops = [
      makeStop({ clientId: 'a', label: 'A', priority: 'NORMAL' }),
      makeStop({ clientId: 'b', label: 'B', priority: 'HIGH', windowEnd: '11:00' }),
      makeStop({ clientId: 'c', label: 'C', priority: 'NORMAL', windowEnd: '10:00' }),
      makeStop({ clientId: 'd', label: 'D', priority: 'HIGH' }),
    ];
    expect(hasWindowOrPriorityConstraints(stops)).toBe(true);
    expect(buildPriorityWindowOrder(stops)).toEqual([2, 1, 3, 0]);
    expect(isSameIndexOrder([2, 1, 3, 0], [2, 1, 3, 0])).toBe(true);
    expect(isSameIndexOrder([2, 1], [1, 2])).toBe(false);
  });

  it('simulates ETAs, early waits, late deltas, congestion fuel penalty, tolls, and best candidate ranking', () => {
    const depIso = '2026-07-15T05:00:00.000Z'; // 08:00 EAT
    const origin = makeStop({ clientId: 'o', role: 'ORIGIN', inputOrder: 0, label: 'Origin' });
    const s1 = makeStop({
      clientId: 's1',
      role: 'STOP',
      inputOrder: 1,
      label: 'Early Client',
      windowStart: '09:00',
      windowEnd: '09:30',
      serviceMinutes: 15,
    });
    const s2 = makeStop({
      clientId: 's2',
      role: 'STOP',
      inputOrder: 2,
      label: 'Tight Client',
      windowStart: '09:30',
      windowEnd: '09:40',
      serviceMinutes: 10,
      priority: 'HIGH',
    });
    const dest = makeStop({ clientId: 'd', role: 'DESTINATION', inputOrder: 3, label: 'Dest', serviceMinutes: 0 });

    const fast = simulateRouteCandidate({
      key: 'FAST',
      label: 'Fast',
      description: 'Expressway',
      strategy: 'TRAFFIC_OPTIMIZED',
      avoidsTolls: false,
      orderedStops: [origin, s1, s2, dest],
      intermediateOrder: [0, 1],
      legs: [
        { distanceMeters: 20_000, durationMillis: 40 * 60_000, staticDurationMillis: 40 * 60_000 }, // arrives 08:40 EAT (20m early -> waits to 09:00, leaves 09:15)
        { distanceMeters: 15_000, durationMillis: 30 * 60_000, staticDurationMillis: 20 * 60_000 }, // arrives 09:45 EAT (5m late, +10m delay)
        { distanceMeters: 15_000, durationMillis: 20 * 60_000, staticDurationMillis: 20 * 60_000 }, // arrives 10:15 EAT
      ],
      departureIso: depIso,
      fuelEfficiencyKmPerL: 5,
      fuelPricePerLitre: 180,
      estimatedTollAllowance: 500,
      tollEstimate: { hasTolls: true, detectedKesAmount: 450, detectedCurrency: 'KES' },
    });

    expect(fast.distanceKm).toBe(50);
    expect(fast.durationMinutes).toBe(90);
    expect(fast.staticDurationMinutes).toBe(80);
    expect(fast.trafficDelayMinutes).toBe(10);
    expect(fast.congestionPenaltyPct).toBe(3.5);
    expect(fast.estimatedFuelLitres).toBe(10.35);
    expect(fast.estimatedFuelCost).toBe(1863);
    expect(fast.tollCost).toBe(450);
    expect(fast.tollSource).toBe('DETECTED');
    expect(fast.estimatedTotalCost).toBe(2313);
    expect(fast.stops[1].windowStatus).toBe('EARLY');
    expect(fast.stops[1].waitMinutes).toBe(20);
    expect(formatTimeEat(fast.stops[1].etaIso)).toBe('08:40');
    expect(fast.stops[2].windowStatus).toBe('LATE');
    expect(fast.stops[2].windowDeltaMinutes).toBe(5);
    expect(fast.lateStopCount).toBe(1);
    // s1 closes earlier (09:30) than HIGH-priority s2 (09:40), so serving s1 first is not an inversion
    expect(fast.hasPriorityInversion).toBe(false);

    const inverted = simulateRouteCandidate({
      key: 'INVERTED',
      label: 'Inverted',
      description: 'Loose normal stop before earlier HIGH stop',
      strategy: 'ENTERED_ORDER',
      avoidsTolls: false,
      orderedStops: [origin, { ...s1, windowEnd: '12:00' }, s2, dest],
      intermediateOrder: [0, 1],
      legs: [
        { distanceMeters: 10_000, durationMillis: 20 * 60_000, staticDurationMillis: 20 * 60_000 },
        { distanceMeters: 10_000, durationMillis: 20 * 60_000, staticDurationMillis: 20 * 60_000 },
        { distanceMeters: 10_000, durationMillis: 20 * 60_000, staticDurationMillis: 20 * 60_000 },
      ],
      departureIso: depIso,
      fuelEfficiencyKmPerL: 5,
      fuelPricePerLitre: 180,
      estimatedTollAllowance: 0,
    });
    expect(inverted.hasPriorityInversion).toBe(true);

    const onTime = simulateRouteCandidate({
      key: 'ON_TIME',
      label: 'On Time',
      description: 'Toll-free',
      strategy: 'TOLL_FREE',
      avoidsTolls: true,
      orderedStops: [origin, s2, s1, dest],
      intermediateOrder: [1, 0],
      legs: [
        { distanceMeters: 25_000, durationMillis: 90 * 60_000, staticDurationMillis: 90 * 60_000 }, // 09:30 EAT on time
        { distanceMeters: 10_000, durationMillis: 15 * 60_000, staticDurationMillis: 15 * 60_000 }, // 09:55 EAT (late for 09:30)
        { distanceMeters: 15_000, durationMillis: 20 * 60_000, staticDurationMillis: 20 * 60_000 },
      ],
      departureIso: depIso,
      fuelEfficiencyKmPerL: 5,
      fuelPricePerLitre: 180,
      estimatedTollAllowance: 500,
    });
    expect(onTime.tollCost).toBe(0);
    expect(onTime.tollSource).toBe('NONE');

    const withDeltas = attachBaselineDeltas([fast, onTime]);
    expect(withDeltas[0].deltaVsBaseline?.durationMinutes).toBe(-35);
    expect(pickDeterministicBestOption(withDeltas, 'FASTEST')?.key).toBe('FAST');
    expect(formatDurationMinutes(125)).toBe('2h 5m');
    expect(formatDurationMinutes(45)).toBe('45 min');
  });

  it('builds safe URL-encoded Google Maps directions links', () => {
    const url = buildGoogleMapsNavUrl({
      label: 'Gate 4 & Depot',
      lat: -1.3219,
      lng: 36.8902,
      placeId: 'ChIJabcdef123456',
    });
    expect(url.startsWith('https://www.google.com/maps/dir/?')).toBe(true);
    const parsed = new URL(url);
    expect(parsed.searchParams.get('travelmode')).toBe('driving');
    expect(parsed.searchParams.get('destination')).toBe('-1.321900,36.890200');
    expect(parsed.searchParams.get('destination_place_id')).toBe('ChIJabcdef123456');

    const injected = buildGoogleMapsNavUrl({
      label: 'Safe Place',
      placeId: 'javascript:alert(1)',
    });
    expect(new URL(injected).searchParams.get('destination_place_id')).toBeNull();

    const multi = buildMultiStopGoogleMapsUrl([
      { label: 'Origin', lat: -1.3, lng: 36.8 },
      { label: 'Mid', lat: -1.25, lng: 36.82 },
      { label: 'Dest', lat: -1.2, lng: 36.9 },
    ]);
    expect(multi).not.toBeNull();
    expect(new URL(multi!).searchParams.get('waypoints')).toBe('-1.250000,36.820000');
  });

  it('validates trip stop state transitions and GMP quota error detection', () => {
    expect(canTransitionTripStop('PENDING', 'ARRIVED')).toBe(true);
    expect(canTransitionTripStop('PENDING', 'COMPLETED')).toBe(true);
    expect(canTransitionTripStop('ARRIVED', 'COMPLETED')).toBe(true);
    expect(canTransitionTripStop('COMPLETED', 'ARRIVED')).toBe(false);
    expect(canTransitionTripStop('COMPLETED', 'PENDING')).toBe(true);
    expect(canTransitionTripStop('PENDING', 'PENDING')).toBe(false);

    expect(isGmpQuotaError({ status: 429 })).toBe(true);
    expect(isGmpQuotaError({ status: 'RESOURCE_EXHAUSTED' })).toBe(true);
    expect(isGmpQuotaError(new Error('OverQuotaMapError: limit reached'))).toBe(true);
    expect(isGmpQuotaError(new Error('OVER_QUERY_LIMIT'))).toBe(true);
    expect(isGmpQuotaError(new Error('ZERO_RESULTS'))).toBe(false);
    expect(isGmpQuotaError(new Error('Network offline'))).toBe(false);
  });

  it('registers route optimization tables in schema, RLS, and indexes, plus env readiness checks', () => {
    expect(routePlans).toBeDefined();
    expect(routePlanStops).toBeDefined();
    expect(tripStops).toBeDefined();

    expect(TENANT_SCOPED_TABLES).toContain('route_plans');
    expect(TENANT_SCOPED_TABLES).toContain('route_plan_stops');
    expect(TENANT_SCOPED_TABLES).toContain('trip_stops');

    const indexNames = PERFORMANCE_INDEX_DEFINITIONS.map((d) => d.name);
    expect(indexNames).toContain('route_plans_org_status_created_idx');
    expect(indexNames).toContain('route_plans_org_trip_idx');
    expect(indexNames).toContain('route_plan_stops_org_plan_order_idx');
    expect(indexNames).toContain('trip_stops_org_trip_seq_idx');
    expect(indexNames.length).toBeGreaterThanOrEqual(19);

    const envReport = validateEnvironment(
      {
        DATABASE_URL: 'postgres://user:pass@localhost:5432/fleet',
        GEMINI_API_KEY: 'test-key-value',
        VITE_GOOGLE_MAPS_API_KEY: 'maps-key-value',
      },
      { firebaseConfigPresent: false }
    );
    expect(envReport.geminiConfigured).toBe(true);
    expect(envReport.googleMapsConfigured).toBe(true);
    expect(envReport.checks.some((c) => c.key === 'gemini' && c.status === 'READY')).toBe(true);
    expect(envReport.checks.some((c) => c.key === 'google_maps' && c.status === 'READY')).toBe(true);
  });

  it('resolves Quick Dispatch preset for fastest live Nairobi routing and labels primary candidates accurately', () => {
    const nowIso = '2026-12-17T09:15:00.000Z';
    const userSettings = {
      objective: 'FUEL_SAVER' as const,
      regionScope: 'EA' as const,
      tollPolicy: 'AVOID' as const,
      avoidHighways: true,
      avoidFerries: true,
      departureIso: '2026-12-17T12:00:00.000Z',
    };

    const quick = resolveOptimizationPreset('quick', userSettings, nowIso);
    expect(quick).toEqual({
      mode: 'quick',
      objective: QUICK_DISPATCH_PRESET.objective,
      regionScope: 'KE',
      tollPolicy: 'ALLOW',
      avoidHighways: false,
      avoidFerries: false,
      departureIso: nowIso,
      singleFastest: true,
      skipAiBrief: true,
      showTraffic: true,
    });
    expect(quick.objective).toBe('FASTEST');

    const full = resolveOptimizationPreset('full', userSettings, nowIso);
    expect(full).toEqual({
      mode: 'full',
      ...userSettings,
      singleFastest: false,
      skipAiBrief: false,
      showTraffic: false,
    });

    expect(
      buildPrimaryCandidateLabel({ avoidTolls: false, orderWasChanged: true, singleFastest: true })
    ).toBe('Fastest Now (Re-sequenced)');
    expect(
      buildPrimaryCandidateLabel({ avoidTolls: false, orderWasChanged: false, singleFastest: true })
    ).toBe('Fastest Live Route');
    expect(
      buildPrimaryCandidateLabel({ avoidTolls: true, orderWasChanged: true, singleFastest: false })
    ).toBe('Optimized (Toll-Free)');
    expect(
      buildPrimaryCandidateLabel({ avoidTolls: true, orderWasChanged: false, singleFastest: false })
    ).toBe('Toll-Free Route');
    expect(
      buildPrimaryCandidateLabel({ avoidTolls: false, orderWasChanged: true, singleFastest: false })
    ).toBe('Optimized Sequence');
    expect(
      buildPrimaryCandidateLabel({ avoidTolls: false, orderWasChanged: false, singleFastest: false })
    ).toBe('Live Traffic Route');
  });
});
