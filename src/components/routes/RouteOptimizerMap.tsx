import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { Layers } from 'lucide-react';
import {
  attachBaselineDeltas,
  buildPrimaryCandidateLabel,
  buildPriorityWindowOrder,
  type CandidateRouteMetrics,
  type ComputedLegInput,
  formatTimeEat,
  GMP_ATTRIBUTION_ID,
  hasWindowOrPriorityConstraints,
  isGmpQuotaError,
  isSameIndexOrder,
  pickDeterministicBestOption,
  type RouteObjective,
  type RouteStopDraft,
  simulateRouteCandidate,
  type TollEstimateInput,
  type TollPolicy,
} from '../../shared/routeOptimization.ts';

const NAIROBI_CENTER = { lat: -1.2921, lng: 36.8219 };
const ATTRIBUTION_IDS = [GMP_ATTRIBUTION_ID];

export interface ComputedRouteCandidate {
  metrics: CandidateRouteMetrics;
  rawRoute: google.maps.routes.Route;
  orderedStops: RouteStopDraft[];
}

export interface RouteComputeParams {
  origin: RouteStopDraft;
  intermediates: RouteStopDraft[];
  destination: RouteStopDraft;
  returnToDepot: boolean;
  departureIso: string;
  objective: RouteObjective;
  tollPolicy: TollPolicy;
  avoidHighways: boolean;
  avoidFerries: boolean;
  emissionType: 'DIESEL' | 'GASOLINE' | 'HYBRID' | 'ELECTRIC';
  fuelEfficiencyKmPerL: number;
  fuelPricePerLitre: number;
  estimatedTollAllowance: number;
  singleFastest?: boolean;
  onStage?: (stage: string) => void;
}

export interface RouteComputeResult {
  candidates: ComputedRouteCandidate[];
  hydratedStopsById: Record<string, Partial<RouteStopDraft>>;
  lookupCount: number;
  tollComparisonNote: string | null;
}

export interface RouteComputeHandle {
  compute: (params: RouteComputeParams) => Promise<RouteComputeResult>;
}

interface RouteOptimizerMapProps {
  draftStops: RouteStopDraft[];
  candidates: ComputedRouteCandidate[];
  selectedKey: string | null;
  onSelectCandidate: (key: string) => void;
  computeRef: React.MutableRefObject<RouteComputeHandle | null>;
  onLibrariesReady?: (ready: boolean) => void;
  showTraffic?: boolean;
  onShowTrafficChange?: (show: boolean) => void;
}

function toLatLngOrPlace(
  stop: RouteStopDraft
): string | google.maps.LatLngLiteral {
  if (
    typeof stop.lat === 'number' &&
    typeof stop.lng === 'number' &&
    Number.isFinite(stop.lat) &&
    Number.isFinite(stop.lng)
  ) {
    return { lat: stop.lat, lng: stop.lng };
  }
  if (stop.placeId && stop.placeId.trim()) {
    return stop.placeId.startsWith('places/') ? stop.placeId : `places/${stop.placeId}`;
  }
  return stop.address || stop.label;
}

function extractLegs(route: google.maps.routes.Route): ComputedLegInput[] {
  const legs = route.legs ?? [];
  return legs.map((leg) => ({
    distanceMeters: leg.distanceMeters ?? 0,
    durationMillis: leg.durationMillis ?? 0,
    staticDurationMillis: leg.staticDurationMillis ?? leg.durationMillis ?? 0,
  }));
}

function extractTollEstimate(route: google.maps.routes.Route): TollEstimateInput {
  const tollInfo = route.travelAdvisory?.tollInfo;
  if (!tollInfo) return { hasTolls: false };
  const prices = tollInfo.estimatedPrices ?? [];
  if (prices.length === 0) {
    return { hasTolls: true };
  }
  const kesPrice = prices.find((p) => String(p.currencyCode ?? '').toUpperCase() === 'KES');
  const chosen = kesPrice ?? prices[0];
  const rawAmount = Number(chosen.units ?? 0) + Number(chosen.nanos ?? 0) / 1_000_000_000;
  return {
    hasTolls: true,
    detectedKesAmount: kesPrice && Number.isFinite(rawAmount) ? rawAmount : null,
    detectedCurrency: chosen.currencyCode ?? null,
    detectedRawAmount: Number.isFinite(rawAmount) ? rawAmount : null,
  };
}

function resolveDepartureDate(iso: string): Date | undefined {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return undefined;
  // Routes API DRIVING requires departureTime to be in the future; omit to use live "now"
  if (ms > Date.now() + 90_000) {
    return new Date(ms);
  }
  return undefined;
}

function RouteOverlayController({
  draftStops,
  candidates,
  selectedKey,
  showTraffic,
  onSelectCandidate,
  computeRef,
  onLibrariesReady,
}: {
  draftStops: RouteStopDraft[];
  candidates: ComputedRouteCandidate[];
  selectedKey: string | null;
  showTraffic: boolean;
  onSelectCandidate: (key: string) => void;
  computeRef: React.MutableRefObject<RouteComputeHandle | null>;
  onLibrariesReady?: (ready: boolean) => void;
}) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const placesLib = useMapsLibrary('places');

  // Store imperative Google Maps overlays strictly in refs (never useState)
  const polylinesRef = useRef<Array<{ key: string; lines: google.maps.Polyline[] }>>([]);
  const trafficLayerRef = useRef<google.maps.TrafficLayer | null>(null);
  const inFlightRef = useRef(false);
  const onSelectRef = useRef(onSelectCandidate);
  onSelectRef.current = onSelectCandidate;

  useEffect(() => {
    onLibrariesReady?.(Boolean(routesLib));
  }, [onLibrariesReady, routesLib]);

  // Manage live TrafficLayer overlay
  useEffect(() => {
    if (!map) return;
    if (showTraffic) {
      if (!trafficLayerRef.current) {
        trafficLayerRef.current = new google.maps.TrafficLayer();
      }
      trafficLayerRef.current.setMap(map);
    } else if (trafficLayerRef.current) {
      trafficLayerRef.current.setMap(null);
    }
  }, [map, showTraffic]);

  useEffect(() => {
    return () => {
      if (trafficLayerRef.current) {
        trafficLayerRef.current.setMap(null);
        trafficLayerRef.current = null;
      }
    };
  }, []);

  // Expose manual route optimization runner (never fired automatically on keystrokes)
  useEffect(() => {
    if (!routesLib) {
      computeRef.current = null;
      return;
    }

    const hydrateStop = async (
      stop: RouteStopDraft,
      hydrated: Record<string, Partial<RouteStopDraft>>
    ): Promise<RouteStopDraft> => {
      if (
        typeof stop.lat === 'number' &&
        typeof stop.lng === 'number' &&
        Number.isFinite(stop.lat) &&
        Number.isFinite(stop.lng)
      ) {
        return stop;
      }
      if (!stop.placeId || !placesLib) return stop;

      const place = new placesLib.Place({ id: stop.placeId });
      try {
        await place.fetchFields({
          fields: ['location', 'displayName', 'formattedAddress'],
        });
        const loc = place.location;
        if (loc) {
          const lat = typeof loc.lat === 'function' ? loc.lat() : Number(loc.lat);
          const lng = typeof loc.lng === 'function' ? loc.lng() : Number(loc.lng);
          if (Number.isFinite(lat) && Number.isFinite(lng)) {
            const patch: Partial<RouteStopDraft> = {
              lat,
              lng,
              coordsSource: 'GOOGLE_PLACES',
              coordsCachedAt: new Date().toISOString(),
              address: stop.address || place.formattedAddress || null,
            };
            hydrated[stop.clientId] = patch;
            return { ...stop, ...patch };
          }
        }
      } catch (err) {
        if (isGmpQuotaError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          throw new Error('Google Maps quota reached while refreshing saved stop coordinates.');
        }
        throw new Error(`Could not refresh coordinates for "${stop.label}". Please re-select the location.`);
      }
      return stop;
    };

    const callComputeRoutes = async (
      origin: RouteStopDraft,
      orderedIntermediates: RouteStopDraft[],
      destination: RouteStopDraft,
      options: {
        optimizeOrder: boolean;
        avoidTolls: boolean;
        avoidHighways: boolean;
        avoidFerries: boolean;
        emissionType: 'DIESEL' | 'GASOLINE' | 'HYBRID' | 'ELECTRIC';
        departureDate?: Date;
      }
    ): Promise<google.maps.routes.Route> => {
      const fields = [
        'path',
        'distanceMeters',
        'durationMillis',
        'staticDurationMillis',
        'viewport',
        'legs',
        'travelAdvisory',
        'description',
        'warnings',
      ];
      if (options.optimizeOrder) {
        // JS SDK uses plural optimizedIntermediateWaypointIndices
        fields.push('optimizedIntermediateWaypointIndices');
      }

      const request: google.maps.routes.ComputeRoutesRequest = {
        origin: toLatLngOrPlace(origin),
        destination: toLatLngOrPlace(destination),
        intermediates:
          orderedIntermediates.length > 0
            ? orderedIntermediates.map((s) => ({ location: toLatLngOrPlace(s) }))
            : undefined,
        travelMode: 'DRIVING',
        routingPreference: 'TRAFFIC_AWARE',
        optimizeWaypointOrder: options.optimizeOrder,
        departureTime: options.departureDate,
        routeModifiers: {
          avoidTolls: options.avoidTolls,
          avoidHighways: options.avoidHighways,
          avoidFerries: options.avoidFerries,
          vehicleInfo: { emissionType: options.emissionType },
        },
        extraComputations: options.avoidTolls ? undefined : ['TOLLS'],
        language: 'en',
        region: 'ke',
        fields,
        internalUsageAttributionIds: ATTRIBUTION_IDS,
      };

      try {
        const response = await routesLib.Route.computeRoutes(request);
        const route = response?.routes?.[0];
        if (!route) {
          throw new Error('No drivable road route was returned between these stops.');
        }
        return route;
      } catch (err) {
        // Never auto-retry failed route requests (429 / 403 / 400)
        if (isGmpQuotaError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          throw new Error('Google Maps quota reached while computing live routes.');
        }
        if (err instanceof Error) {
          throw new Error(err.message || 'Unable to compute route from Google Maps.');
        }
        throw new Error('Unable to compute route from Google Maps.');
      }
    };

    computeRef.current = {
      compute: async (params: RouteComputeParams): Promise<RouteComputeResult> => {
        if (inFlightRef.current) {
          throw new Error('Route calculation is already in progress.');
        }
        inFlightRef.current = true;
        try {
          const hydratedStopsById: Record<string, Partial<RouteStopDraft>> = {};
          params.onStage?.('Verifying stop locations...');
          const origin = await hydrateStop(params.origin, hydratedStopsById);
          const intermediates: RouteStopDraft[] = [];
          for (const stop of params.intermediates) {
            intermediates.push(await hydrateStop(stop, hydratedStopsById));
          }
          const destination = params.returnToDepot
            ? { ...origin, clientId: params.destination.clientId, role: 'DESTINATION' as const }
            : await hydrateStop(params.destination, hydratedStopsById);

          const departureDate = resolveDepartureDate(params.departureIso);
          const effectiveDepartureIso = departureDate
            ? departureDate.toISOString()
            : new Date().toISOString();
          const identityOrder = intermediates.map((_, idx) => idx);
          const canOptimizeOrder = intermediates.length >= 2;
          const singleFastest = Boolean(params.singleFastest);
          const primaryAvoidTolls = params.tollPolicy === 'AVOID';

          let lookupCount = 0;
          const rawCandidates: Array<{
            metrics: CandidateRouteMetrics;
            rawRoute: google.maps.routes.Route;
            orderedStops: RouteStopDraft[];
          }> = [];

          // 1. Primary route (optimized waypoint order when >= 2 intermediates)
          params.onStage?.(
            singleFastest
              ? 'Calculating fastest live Nairobi route...'
              : 'Calculating live traffic route...'
          );
          const primaryRoute = await callComputeRoutes(origin, intermediates, destination, {
            optimizeOrder: canOptimizeOrder,
            avoidTolls: primaryAvoidTolls,
            avoidHighways: params.avoidHighways,
            avoidFerries: params.avoidFerries,
            emissionType: params.emissionType,
            departureDate,
          });
          lookupCount += 1;

          const returnedIndices = primaryRoute.optimizedIntermediateWaypointIndices;
          const primaryOrder =
            canOptimizeOrder &&
            Array.isArray(returnedIndices) &&
            returnedIndices.length === intermediates.length &&
            returnedIndices.every((i) => Number.isInteger(i) && i >= 0 && i < intermediates.length)
              ? returnedIndices
              : identityOrder;
          const primaryOrderedStops = [
            origin,
            ...primaryOrder.map((i) => intermediates[i]),
            destination,
          ];
          const orderWasChanged = canOptimizeOrder && !isSameIndexOrder(primaryOrder, identityOrder);

          const primaryMetrics = simulateRouteCandidate({
            key: primaryAvoidTolls ? 'OPTIMIZED_TOLL_FREE' : 'TRAFFIC_OPTIMIZED',
            label: buildPrimaryCandidateLabel({
              avoidTolls: primaryAvoidTolls,
              orderWasChanged,
              singleFastest,
            }),
            description:
              primaryRoute.description ||
              (singleFastest
                ? 'Fastest live Nairobi traffic route departing now'
                : orderWasChanged
                  ? 'Re-sequenced for shortest live traffic drive'
                  : 'Best live traffic corridor'),
            strategy: primaryAvoidTolls ? 'TOLL_FREE' : 'TRAFFIC_OPTIMIZED',
            avoidsTolls: primaryAvoidTolls,
            orderedStops: primaryOrderedStops,
            intermediateOrder: primaryOrder,
            legs: extractLegs(primaryRoute),
            departureIso: effectiveDepartureIso,
            fuelEfficiencyKmPerL: params.fuelEfficiencyKmPerL,
            fuelPricePerLitre: params.fuelPricePerLitre,
            estimatedTollAllowance: params.estimatedTollAllowance,
            tollEstimate: primaryAvoidTolls ? { hasTolls: false } : extractTollEstimate(primaryRoute),
            warnings: primaryRoute.warnings ?? [],
          });
          rawCandidates.push({
            metrics: primaryMetrics,
            rawRoute: primaryRoute,
            orderedStops: primaryOrderedStops,
          });

          // 2. Conditional entered-order baseline (skipped in singleFastest Quick Dispatch mode)
          if (!singleFastest && orderWasChanged) {
            params.onStage?.('Measuring entered-order baseline for savings...');
            const baselineRoute = await callComputeRoutes(origin, intermediates, destination, {
              optimizeOrder: false,
              avoidTolls: primaryAvoidTolls,
              avoidHighways: params.avoidHighways,
              avoidFerries: params.avoidFerries,
              emissionType: params.emissionType,
              departureDate,
            });
            lookupCount += 1;
            const baselineStops = [origin, ...intermediates, destination];
            const baselineMetrics = simulateRouteCandidate({
              key: 'ENTERED_ORDER',
              label: 'Entered Order',
              description: baselineRoute.description || 'Original stop order as entered',
              strategy: 'ENTERED_ORDER',
              avoidsTolls: primaryAvoidTolls,
              orderedStops: baselineStops,
              intermediateOrder: identityOrder,
              legs: extractLegs(baselineRoute),
              departureIso: effectiveDepartureIso,
              fuelEfficiencyKmPerL: params.fuelEfficiencyKmPerL,
              fuelPricePerLitre: params.fuelPricePerLitre,
              estimatedTollAllowance: params.estimatedTollAllowance,
              tollEstimate: primaryAvoidTolls ? { hasTolls: false } : extractTollEstimate(baselineRoute),
              warnings: baselineRoute.warnings ?? [],
            });
            rawCandidates.push({
              metrics: baselineMetrics,
              rawRoute: baselineRoute,
              orderedStops: baselineStops,
            });
          }

          // 3. Conditional window/priority sequence (skipped in singleFastest Quick Dispatch mode)
          if (
            !singleFastest &&
            intermediates.length >= 2 &&
            hasWindowOrPriorityConstraints(intermediates) &&
            (primaryMetrics.lateStopCount > 0 || primaryMetrics.hasPriorityInversion)
          ) {
            const pwOrder = buildPriorityWindowOrder(intermediates);
            if (!isSameIndexOrder(pwOrder, primaryOrder) && !isSameIndexOrder(pwOrder, identityOrder)) {
              params.onStage?.('Testing time-window & priority sequence...');
              const pwIntermediates = pwOrder.map((i) => intermediates[i]);
              const pwRoute = await callComputeRoutes(origin, pwIntermediates, destination, {
                optimizeOrder: false,
                avoidTolls: primaryAvoidTolls,
                avoidHighways: params.avoidHighways,
                avoidFerries: params.avoidFerries,
                emissionType: params.emissionType,
                departureDate,
              });
              lookupCount += 1;
              const pwStops = [origin, ...pwIntermediates, destination];
              const pwMetrics = simulateRouteCandidate({
                key: 'WINDOW_PRIORITY',
                label: 'Window & Priority',
                description: pwRoute.description || 'Ordered by closing deadline and stop priority',
                strategy: 'WINDOW_PRIORITY',
                avoidsTolls: primaryAvoidTolls,
                orderedStops: pwStops,
                intermediateOrder: pwOrder,
                legs: extractLegs(pwRoute),
                departureIso: effectiveDepartureIso,
                fuelEfficiencyKmPerL: params.fuelEfficiencyKmPerL,
                fuelPricePerLitre: params.fuelPricePerLitre,
                estimatedTollAllowance: params.estimatedTollAllowance,
                tollEstimate: primaryAvoidTolls ? { hasTolls: false } : extractTollEstimate(pwRoute),
                warnings: pwRoute.warnings ?? [],
              });
              rawCandidates.push({
                metrics: pwMetrics,
                rawRoute: pwRoute,
                orderedStops: pwStops,
              });
            }
          }

          // 4. Conditional toll-free comparison (skipped in singleFastest Quick Dispatch mode)
          let tollComparisonNote: string | null = null;
          if (!singleFastest && params.tollPolicy === 'COMPARE') {
            const bestSoFar =
              pickDeterministicBestOption(
                rawCandidates.map((c) => c.metrics),
                params.objective
              ) ?? primaryMetrics;
            const winOrder = bestSoFar.intermediateOrder;
            const winIntermediates = winOrder.map((i) => intermediates[i]);
            params.onStage?.('Comparing toll-free alternative...');
            const freeRoute = await callComputeRoutes(origin, winIntermediates, destination, {
              optimizeOrder: false,
              avoidTolls: true,
              avoidHighways: params.avoidHighways,
              avoidFerries: params.avoidFerries,
              emissionType: params.emissionType,
              departureDate,
            });
            lookupCount += 1;
            const freeStops = [origin, ...winIntermediates, destination];
            const freeMetrics = simulateRouteCandidate({
              key: 'TOLL_FREE',
              label: 'Toll-Free Alternative',
              description: freeRoute.description || 'Avoids tolled roads such as expressways',
              strategy: 'TOLL_FREE',
              avoidsTolls: true,
              orderedStops: freeStops,
              intermediateOrder: winOrder,
              legs: extractLegs(freeRoute),
              departureIso: effectiveDepartureIso,
              fuelEfficiencyKmPerL: params.fuelEfficiencyKmPerL,
              fuelPricePerLitre: params.fuelPricePerLitre,
              estimatedTollAllowance: 0,
              tollEstimate: { hasTolls: false },
              warnings: freeRoute.warnings ?? [],
            });

            const sameAsWinner =
              Math.abs(freeMetrics.distanceKm - bestSoFar.distanceKm) < 0.2 &&
              Math.abs(freeMetrics.durationMinutes - bestSoFar.durationMinutes) < 1 &&
              !bestSoFar.hasTolls;
            if (sameAsWinner) {
              tollComparisonNote =
                'No separate tolled corridor was faster for this route; the recommended option is already toll-free.';
            } else {
              rawCandidates.push({
                metrics: freeMetrics,
                rawRoute: freeRoute,
                orderedStops: freeStops,
              });
            }
          }

          const metricsWithDeltas = attachBaselineDeltas(rawCandidates.map((c) => c.metrics));
          const merged = rawCandidates.map((c, idx) => ({
            ...c,
            metrics: metricsWithDeltas[idx],
          }));

          return {
            candidates: merged,
            hydratedStopsById,
            lookupCount,
            tollComparisonNote,
          };
        } finally {
          inFlightRef.current = false;
        }
      },
    };

    return () => {
      computeRef.current = null;
    };
  }, [computeRef, placesLib, routesLib]);

  // Render candidate polylines imperatively
  useEffect(() => {
    polylinesRef.current.forEach((group) => group.lines.forEach((line) => line.setMap(null)));
    polylinesRef.current = [];
    if (!map || candidates.length === 0) return;

    const groups: Array<{ key: string; lines: google.maps.Polyline[] }> = [];
    for (const candidate of candidates) {
      const lines = candidate.rawRoute.createPolylines();
      lines.forEach((line) => {
        line.addListener('click', () => {
          onSelectRef.current(candidate.metrics.key);
        });
        line.setMap(map);
      });
      groups.push({ key: candidate.metrics.key, lines });
    }
    polylinesRef.current = groups;

    return () => {
      polylinesRef.current.forEach((group) => group.lines.forEach((line) => line.setMap(null)));
      polylinesRef.current = [];
    };
  }, [map, candidates]);

  // Update active vs alternate polyline styles and fit viewport
  useEffect(() => {
    if (!map || polylinesRef.current.length === 0) return;
    for (const group of polylinesRef.current) {
      const isActive = group.key === selectedKey;
      group.lines.forEach((line) => {
        line.setOptions({
          strokeColor: isActive ? '#10B981' : '#64748B',
          strokeOpacity: isActive ? 0.95 : 0.45,
          strokeWeight: isActive ? 6 : 4,
          zIndex: isActive ? 10 : 2,
          clickable: true,
        });
      });
    }
    const active = candidates.find((c) => c.metrics.key === selectedKey) ?? candidates[0];
    if (active?.rawRoute.viewport) {
      map.fitBounds(active.rawRoute.viewport, { top: 48, right: 48, bottom: 48, left: 48 });
    }
  }, [map, candidates, selectedKey]);

  // Fit map to placed draft pins before optimization runs
  const draftCoordsKey = draftStops
    .filter((s) => typeof s.lat === 'number' && typeof s.lng === 'number')
    .map((s) => `${s.lat!.toFixed(5)},${s.lng!.toFixed(5)}`)
    .join('|');

  useEffect(() => {
    if (!map || candidates.length > 0 || !draftCoordsKey) return;
    const pts = draftStops.filter(
      (s): s is RouteStopDraft & { lat: number; lng: number } =>
        typeof s.lat === 'number' && typeof s.lng === 'number'
    );
    if (pts.length === 0) return;
    if (pts.length === 1) {
      map.setCenter({ lat: pts[0].lat, lng: pts[0].lng });
      map.setZoom(13);
      return;
    }
    const bounds = new google.maps.LatLngBounds();
    pts.forEach((p) => bounds.extend({ lat: p.lat, lng: p.lng }));
    map.fitBounds(bounds, { top: 56, right: 56, bottom: 56, left: 56 });
  }, [map, candidates.length, draftCoordsKey, draftStops]);

  return null;
}

export function RouteOptimizerMap({
  draftStops,
  candidates,
  selectedKey,
  onSelectCandidate,
  computeRef,
  onLibrariesReady,
  showTraffic: controlledShowTraffic,
  onShowTrafficChange,
}: RouteOptimizerMapProps) {
  const [mapType, setMapType] = useState<'roadmap' | 'hybrid'>('roadmap');
  const [internalShowTraffic, setInternalShowTraffic] = useState(true);
  const [activeMarkerId, setActiveMarkerId] = useState<string | null>(null);

  const showTraffic = controlledShowTraffic ?? internalShowTraffic;
  const handleToggleTraffic = () => {
    const next = !showTraffic;
    if (onShowTrafficChange) {
      onShowTrafficChange(next);
    } else {
      setInternalShowTraffic(next);
    }
  };

  const activeCandidate = useMemo(
    () => candidates.find((c) => c.metrics.key === selectedKey) ?? candidates[0] ?? null,
    [candidates, selectedKey]
  );

  const markers = useMemo(() => {
    if (activeCandidate) {
      return activeCandidate.orderedStops
        .map((stop, idx) => {
          const sim = activeCandidate.metrics.stops[idx];
          if (
            typeof stop.lat !== 'number' ||
            typeof stop.lng !== 'number' ||
            !Number.isFinite(stop.lat) ||
            !Number.isFinite(stop.lng)
          ) {
            return null;
          }
          const isOrigin = idx === 0;
          const isDest = idx === activeCandidate.orderedStops.length - 1;
          return {
            id: `${activeCandidate.metrics.key}-${stop.clientId}-${idx}`,
            position: { lat: stop.lat, lng: stop.lng },
            glyph: isOrigin ? 'O' : isDest ? 'D' : String(idx),
            background: isOrigin ? '#006B3F' : isDest ? '#BB1924' : '#0284C7',
            borderColor: isOrigin ? '#34D399' : isDest ? '#FB7185' : '#38BDF8',
            label: stop.label,
            address: stop.address,
            roleText: isOrigin ? 'Origin' : isDest ? 'Destination' : `Stop ${idx}`,
            etaText: sim ? `${isOrigin ? 'Depart' : 'ETA'} ${formatTimeEat(sim.etaIso)} EAT` : null,
            windowText:
              sim && sim.windowStatus !== 'NO_WINDOW'
                ? sim.windowStatus === 'LATE'
                  ? `Late by ${sim.windowDeltaMinutes} min`
                  : sim.windowStatus === 'EARLY'
                    ? `Early by ${Math.abs(sim.windowDeltaMinutes)} min`
                    : 'On time'
                : null,
          };
        })
        .filter((m): m is NonNullable<typeof m> => m !== null);
    }

    return draftStops
      .map((stop, idx) => {
        if (
          typeof stop.lat !== 'number' ||
          typeof stop.lng !== 'number' ||
          !Number.isFinite(stop.lat) ||
          !Number.isFinite(stop.lng)
        ) {
          return null;
        }
        const isOrigin = stop.role === 'ORIGIN';
        const isDest = stop.role === 'DESTINATION';
        return {
          id: `draft-${stop.clientId}-${idx}`,
          position: { lat: stop.lat, lng: stop.lng },
          glyph: isOrigin ? 'O' : isDest ? 'D' : String(idx),
          background: isOrigin ? '#006B3F' : isDest ? '#BB1924' : '#0284C7',
          borderColor: isOrigin ? '#34D399' : isDest ? '#FB7185' : '#38BDF8',
          label: stop.label,
          address: stop.address,
          roleText: isOrigin ? 'Origin' : isDest ? 'Destination' : `Stop ${idx}`,
          etaText: null,
          windowText: null,
        };
      })
      .filter((m): m is NonNullable<typeof m> => m !== null);
  }, [activeCandidate, draftStops]);

  const activeMarker = useMemo(
    () => markers.find((m) => m.id === activeMarkerId) ?? null,
    [activeMarkerId, markers]
  );

  return (
    <div className="h-[460px] lg:h-[600px] w-full rounded-xl overflow-hidden border border-white/12 relative bg-[#070E1C]">
      <GoogleMap
        mapId="DEMO_MAP_ID"
        colorScheme="DARK"
        defaultCenter={NAIROBI_CENTER}
        defaultZoom={11}
        mapTypeId={mapType}
        gestureHandling="greedy"
        streetViewControl={false}
        mapTypeControl={false}
        fullscreenControl={false}
        internalUsageAttributionIds={ATTRIBUTION_IDS}
        className="w-full h-full"
        onClick={() => setActiveMarkerId(null)}
      >
        <RouteOverlayController
          draftStops={draftStops}
          candidates={candidates}
          selectedKey={selectedKey}
          showTraffic={showTraffic}
          onSelectCandidate={onSelectCandidate}
          computeRef={computeRef}
          onLibrariesReady={onLibrariesReady}
        />

        {markers.map((marker) => (
          <AdvancedMarker
            key={marker.id}
            position={marker.position}
            title={`${marker.roleText}: ${marker.label}`}
            onClick={() => setActiveMarkerId(marker.id)}
          >
            <Pin
              background={marker.background}
              borderColor={marker.borderColor}
              glyphColor="#FFFFFF"
              glyphText={marker.glyph}
            />
          </AdvancedMarker>
        ))}

        {activeMarker && (
          <InfoWindow
            position={activeMarker.position}
            onCloseClick={() => setActiveMarkerId(null)}
          >
            <div className="max-w-[220px] text-slate-900 text-xs space-y-0.5 pr-1">
              <div className="font-bold text-slate-950">
                {activeMarker.roleText}: {activeMarker.label}
              </div>
              {activeMarker.address && (
                <div className="text-[11px] text-slate-600">{activeMarker.address}</div>
              )}
              {activeMarker.etaText && (
                <div className="text-[11px] font-semibold text-emerald-700 pt-0.5">
                  {activeMarker.etaText}
                  {activeMarker.windowText ? ` · ${activeMarker.windowText}` : ''}
                </div>
              )}
            </div>
          </InfoWindow>
        )}
      </GoogleMap>

      {/* Quiet floating map controls */}
      <div className="absolute top-3 right-3 z-20 flex items-center gap-1.5">
        <div className="inline-flex items-center p-0.5 rounded-lg bg-[#070E1C]/90 backdrop-blur-md border border-white/15">
          <button
            type="button"
            onClick={() => setMapType('roadmap')}
            className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
              mapType === 'roadmap'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Map
          </button>
          <button
            type="button"
            onClick={() => setMapType('hybrid')}
            className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
              mapType === 'hybrid'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Satellite
          </button>
        </div>

        <button
          type="button"
          onClick={handleToggleTraffic}
          className={`h-7 px-2.5 rounded-lg text-[11px] font-medium border backdrop-blur-md inline-flex items-center gap-1 transition-colors cursor-pointer ${
            showTraffic
              ? 'bg-emerald-600/90 border-emerald-400/40 text-white'
              : 'bg-[#070E1C]/90 border-white/15 text-slate-300 hover:text-white'
          }`}
          aria-pressed={showTraffic}
        >
          <Layers className="w-3 h-3" />
          <span>Traffic</span>
        </button>
      </div>

      {/* Subtle legend when routes are drawn */}
      {candidates.length > 0 && (
        <div className="absolute bottom-3 left-3 z-20 rounded-lg bg-[#070E1C]/88 backdrop-blur-md border border-white/15 px-3 py-1.5 text-[11px] text-slate-200 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-1 rounded-full bg-emerald-400 inline-block" />
            <span>Selected route</span>
          </span>
          {candidates.length > 1 && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-1 rounded-full bg-slate-500 inline-block" />
              <span>Alternate (click to switch)</span>
            </span>
          )}
        </div>
      )}
    </div>
  );
}
