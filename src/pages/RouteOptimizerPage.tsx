import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { APIProvider } from '@vis.gl/react-google-maps';
import { toast } from 'sonner';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Compass,
  ExternalLink,
  FolderOpen,
  Loader2,
  Plus,
  RefreshCw,
  Route as RouteIcon,
  Save,
  Send,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { formatMoney } from '../shared/rbac.ts';
import { assessCombinedDispatchCompliance } from '../shared/fleetIntegrity.ts';
import { COMPLIANCE_OVERRIDE_MIN_REASON_LENGTH } from '../shared/compliance.ts';
import { invalidateRoutePlanQueries } from '../lib/fleetSync.ts';
import {
  buildMultiStopGoogleMapsUrl,
  EAT_OFFSET_MINUTES,
  formatDateTimeEat,
  formatDurationMinutes,
  formatTimeEat,
  type GeminiRouteBrief,
  mapFuelTypeToEmissionType,
  MAX_INTERMEDIATE_STOPS,
  type OptimizationRunMode,
  pickDeterministicBestOption,
  type RegionScope,
  resolveOptimizationPreset,
  type RouteObjective,
  type RouteStopDraft,
  type SavedRoutePlanDetail,
  type SavedRoutePlanSummary,
  type StopPriority,
  type StopRole,
  type TollPolicy,
  validateDraftStops,
  type VehicleFuelBaseline,
} from '../shared/routeOptimization.ts';
import {
  PlaceStopInput,
  type TenantGeofenceOption,
} from '../components/routes/PlaceStopInput.tsx';
import {
  type ComputedRouteCandidate,
  type RouteComputeHandle,
  RouteOptimizerMap,
} from '../components/routes/RouteOptimizerMap.tsx';
import { QueryErrorBanner } from '../components/ErrorBoundary.tsx';
import {
  Button,
  EmptyState,
  FieldLabel,
  GlassCard,
  Input,
  Modal,
  SelectInput,
  StatusText,
} from '../components/ui/primitives.tsx';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
const MAPS_LIBRARIES: ('places' | 'routes' | 'marker')[] = ['places', 'routes', 'marker'];

interface PlannerVehicle {
  id: string;
  registrationNumber: string;
  make: string;
  model: string;
  year: number;
  category: string;
  fuelType: string;
  status: string;
  isSafeToOperate: boolean;
  insuranceExpiry: string | null;
  ntsaInspectionExpiry: string | null;
  fuelBaseline: VehicleFuelBaseline;
}

interface PlannerDriver {
  id: string;
  fullName: string;
  phone: string;
  licenceNumber: string;
  licenceClass: string;
  licenceExpiry: string;
  availabilityStatus: string;
}

interface PlannerContextResponse {
  vehicles: PlannerVehicle[];
  drivers: PlannerDriver[];
  geofences: TenantGeofenceOption[];
  geminiConfigured: boolean;
}

function makeClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `stop-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function createEmptyStop(role: StopRole, inputOrder: number): RouteStopDraft {
  return {
    clientId: makeClientId(),
    role,
    inputOrder,
    label: '',
    address: null,
    placeId: null,
    geofenceId: null,
    lat: null,
    lng: null,
    coordsSource: 'GOOGLE_PLACES',
    coordsCachedAt: null,
    priority: 'NORMAL',
    windowStart: null,
    windowEnd: null,
    serviceMinutes: role === 'STOP' ? 15 : 0,
    notes: null,
  };
}

function toEatDatetimeLocal(date: Date): string {
  const eat = new Date(date.getTime() + EAT_OFFSET_MINUTES * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${eat.getUTCFullYear()}-${pad(eat.getUTCMonth() + 1)}-${pad(eat.getUTCDate())}T${pad(eat.getUTCHours())}:${pad(eat.getUTCMinutes())}`;
}

function fromEatDatetimeLocal(val: string): string {
  if (!val || val.length < 16) {
    return new Date(Date.now() + 30 * 60_000).toISOString();
  }
  const iso = `${val.slice(0, 16)}:00+03:00`;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : new Date().toISOString();
}

function formatDeltaText(value: number, unit: string, isCurrency = false): string {
  if (Math.abs(value) < 0.05) return '0';
  const sign = value > 0 ? '+' : '-';
  const abs = Math.abs(value);
  if (isCurrency) return `${sign}KES ${Math.round(abs).toLocaleString()}`;
  const formatted = Number.isInteger(abs) ? String(abs) : abs.toFixed(1);
  return `${sign}${formatted} ${unit}`;
}

function RouteOptimizerWorkspace({ mapsEnabled }: { mapsEnabled: boolean }) {
  const { activeOrg, apiFetch, can } = useAuth();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const computeRef = useRef<RouteComputeHandle | null>(null);
  const autoLoadedPlanRef = useRef<string | null>(null);

  const canEdit = can('trips:request') && activeOrg?.role !== 'DRIVER';
  const canApprove = can('trips:approve');
  const currency = activeOrg?.currency || 'KES';

  const [view, setView] = useState<'planner' | 'saved'>('planner');
  const [librariesReady, setLibrariesReady] = useState(false);

  // Plan builder state
  const [loadedPlanId, setLoadedPlanId] = useState<string | null>(null);
  const [loadedPlanStatus, setLoadedPlanStatus] = useState<'SAVED' | 'DISPATCHED' | 'ARCHIVED' | null>(null);
  const [loadedPlanTripId, setLoadedPlanTripId] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);

  const [planTitle, setPlanTitle] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const [driverId, setDriverId] = useState('');
  const [fuelEfficiency, setFuelEfficiency] = useState('7.5');
  const [fuelPrice, setFuelPrice] = useState('178');
  const [fuelSourceNote, setFuelSourceNote] = useState('Category baseline · Commercial');

  const [origin, setOrigin] = useState<RouteStopDraft>(() => createEmptyStop('ORIGIN', 0));
  const [intermediates, setIntermediates] = useState<RouteStopDraft[]>([]);
  const [destination, setDestination] = useState<RouteStopDraft>(() => createEmptyStop('DESTINATION', 1));
  const [expandedStopId, setExpandedStopId] = useState<string | null>(null);
  const [returnToDepot, setReturnToDepot] = useState(false);

  const [objective, setObjective] = useState<RouteObjective>('BALANCED');
  const [regionScope, setRegionScope] = useState<RegionScope>('KE');
  const [tollPolicy, setTollPolicy] = useState<TollPolicy>('COMPARE');
  const [tollAllowance, setTollAllowance] = useState('0');
  const [avoidHighways, setAvoidHighways] = useState(false);
  const [avoidFerries, setAvoidFerries] = useState(false);
  const [departureLocal, setDepartureLocal] = useState(() =>
    toEatDatetimeLocal(new Date(Date.now() + 30 * 60_000))
  );

  // Map & optimization output state
  const [showTraffic, setShowTraffic] = useState(true);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [isOptimizing, setIsOptimizing] = useState(false);
  const [activeRunMode, setActiveRunMode] = useState<OptimizationRunMode | null>(null);
  const [lastRunMode, setLastRunMode] = useState<OptimizationRunMode>('full');
  const [optimizeStage, setOptimizeStage] = useState('');
  const [routeError, setRouteError] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<ComputedRouteCandidate[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [lastComputedAt, setLastComputedAt] = useState<string | null>(null);
  const [lastLookupCount, setLastLookupCount] = useState(0);
  const [tollComparisonNote, setTollComparisonNote] = useState<string | null>(null);
  const pendingQuickDispatchRef = useRef(false);
  const validationRef = useRef<HTMLDivElement | null>(null);
  const resultsRef = useRef<HTMLDivElement | null>(null);

  // Gemini brief state
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [aiBrief, setAiBrief] = useState<GeminiRouteBrief | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  // Saved plans state
  const [savedSearch, setSavedSearch] = useState('');
  const [savedStatus, setSavedStatus] = useState<'ALL' | 'SAVED' | 'DISPATCHED'>('ALL');
  const [deleteTarget, setDeleteTarget] = useState<SavedRoutePlanSummary | null>(null);

  // Dispatch modal state
  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [dispatchImmediately, setDispatchImmediately] = useState(false);
  const [dispatchPurpose, setDispatchPurpose] = useState('');
  const [dispatchCargo, setDispatchCargo] = useState('');
  const [dispatchVehicleId, setDispatchVehicleId] = useState('');
  const [dispatchDriverId, setDispatchDriverId] = useState('');
  const [dispatchDepartureLocal, setDispatchDepartureLocal] = useState('');
  const [dispatchArrivalLocal, setDispatchArrivalLocal] = useState('');
  const [overrideConfirmed, setOverrideConfirmed] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [dispatchedTripBanner, setDispatchedTripBanner] = useState<{
    id: string;
    tripCode: string;
    status: string;
  } | null>(null);

  const isPlanLocked = loadedPlanStatus === 'DISPATCHED';

  // Fetch org vehicles, drivers, and geofences
  const {
    data: contextData,
    error: contextError,
    refetch: refetchContext,
  } = useQuery({
    queryKey: ['route-plan-context', activeOrg?.id],
    queryFn: () => apiFetch<PlannerContextResponse>('/route-plans/context'),
    enabled: Boolean(activeOrg?.id && activeOrg.role !== 'DRIVER'),
  });

  // Fetch saved route plans
  const {
    data: savedData,
    isLoading: savedLoading,
    error: savedError,
    refetch: refetchSaved,
  } = useQuery({
    queryKey: ['route-plans', activeOrg?.id, savedStatus, savedSearch],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (savedStatus !== 'ALL') qs.set('status', savedStatus);
      if (savedSearch.trim()) qs.set('search', savedSearch.trim());
      qs.set('limit', '50');
      return apiFetch<{ plans: SavedRoutePlanSummary[]; pagination: { total: number } }>(
        `/route-plans?${qs.toString()}`
      );
    },
    enabled: Boolean(activeOrg?.id && activeOrg.role !== 'DRIVER'),
  });

  const vehicles = contextData?.vehicles ?? [];
  const drivers = contextData?.drivers ?? [];
  const geofences = contextData?.geofences ?? [];
  const savedPlans = savedData?.plans ?? [];
  const savedTotal = savedData?.pagination?.total ?? savedPlans.length;

  const selectedVehicle = useMemo(
    () => vehicles.find((v) => v.id === vehicleId) ?? null,
    [vehicles, vehicleId]
  );

  const handleVehicleChange = (nextId: string) => {
    setVehicleId(nextId);
    setIsDirty(true);
    const v = vehicles.find((item) => item.id === nextId);
    if (v) {
      setFuelEfficiency(String(v.fuelBaseline.efficiencyKmPerL));
      setFuelPrice(String(v.fuelBaseline.pricePerLitre));
      const effLabel =
        v.fuelBaseline.source === 'HISTORY'
          ? `Avg from ${v.fuelBaseline.sampleCount} recent fuel log${v.fuelBaseline.sampleCount === 1 ? '' : 's'}`
          : `Category baseline · ${v.fuelBaseline.category}`;
      const priceLabel =
        v.fuelBaseline.priceSource === 'HISTORY' ? 'latest logged price' : 'default KES pump rate';
      setFuelSourceNote(`${effLabel} (${priceLabel})`);
    } else {
      setFuelEfficiency('7.5');
      setFuelPrice('178');
      setFuelSourceNote('Category baseline · Commercial');
    }
  };

  const resetToNewPlan = () => {
    setLoadedPlanId(null);
    setLoadedPlanStatus(null);
    setLoadedPlanTripId(null);
    setIsDirty(false);
    setPlanTitle('');
    setOrigin(createEmptyStop('ORIGIN', 0));
    setIntermediates([]);
    setDestination(createEmptyStop('DESTINATION', 1));
    setExpandedStopId(null);
    setReturnToDepot(false);
    setObjective('BALANCED');
    setRegionScope('KE');
    setTollPolicy('COMPARE');
    setTollAllowance('0');
    setAvoidHighways(false);
    setAvoidFerries(false);
    setDepartureLocal(toEatDatetimeLocal(new Date(Date.now() + 30 * 60_000)));
    setCandidates([]);
    setSelectedKey(null);
    setAiBrief(null);
    setAiError(null);
    setRouteError(null);
    setValidationErrors([]);
    setLastComputedAt(null);
    setLastRunMode('full');
    pendingQuickDispatchRef.current = false;
    setTollComparisonNote(null);
    setDispatchedTripBanner(null);
    if (searchParams.has('planId')) {
      setSearchParams({}, { replace: true });
    }
  };

  const applyLoadedPlan = useCallback((plan: SavedRoutePlanDetail) => {
    setLoadedPlanId(plan.id);
    setLoadedPlanStatus(plan.status);
    setLoadedPlanTripId(plan.tripId);
    setIsDirty(false);
    setPlanTitle(plan.title);
    setVehicleId(plan.vehicleId || '');
    setDriverId(plan.driverId || '');
    setFuelEfficiency(String(plan.fuelEfficiencyKmPerL));
    setFuelPrice(String(plan.fuelPricePerLitre));
    setFuelSourceNote('Saved plan assumptions');
    setObjective(plan.objective);
    setRegionScope(plan.regionScope);
    setReturnToDepot(plan.returnToDepot);
    setTollPolicy(plan.tollPolicy);
    setTollAllowance(String(plan.estimatedTollAllowance));
    setAvoidHighways(plan.avoidHighways);
    setAvoidFerries(plan.avoidFerries);
    setDepartureLocal(
      toEatDatetimeLocal(
        plan.plannedDepartureAt ? new Date(plan.plannedDepartureAt) : new Date(Date.now() + 30 * 60_000)
      )
    );

    const mappedStops: RouteStopDraft[] = plan.stops.map((s) => ({
      clientId: s.id || makeClientId(),
      role: s.role,
      inputOrder: s.inputOrder,
      label: s.label,
      address: s.address,
      placeId: s.placeId,
      geofenceId: s.geofenceId,
      lat: s.lat,
      lng: s.lng,
      coordsSource: s.coordsSource,
      coordsCachedAt: s.coordsCachedAt,
      priority: s.priority,
      windowStart: s.windowStart,
      windowEnd: s.windowEnd,
      serviceMinutes: s.serviceMinutes,
      notes: s.notes,
    }));

    const first = mappedStops[0] ?? createEmptyStop('ORIGIN', 0);
    const last =
      mappedStops.length >= 2 ? mappedStops[mappedStops.length - 1] : createEmptyStop('DESTINATION', 1);
    const mid = mappedStops.length > 2 ? mappedStops.slice(1, -1) : [];

    setOrigin({ ...first, role: 'ORIGIN' });
    setIntermediates(mid.map((m) => ({ ...m, role: 'STOP' })));
    setDestination({ ...last, role: 'DESTINATION' });
    setExpandedStopId(null);
    setCandidates([]);
    setSelectedKey(plan.selectedOptionKey);
    setAiBrief(plan.aiBriefJson ?? null);
    setAiError(null);
    setRouteError(null);
    setValidationErrors([]);
    setLastComputedAt(null);
    setLastRunMode('full');
    pendingQuickDispatchRef.current = false;
    setTollComparisonNote(null);
    setDispatchedTripBanner(null);
    setView('planner');
  }, []);

  const loadPlanById = useCallback(
    async (id: string) => {
      try {
        const res = await apiFetch<{ plan: SavedRoutePlanDetail }>(`/route-plans/${id}`);
        applyLoadedPlan(res.plan);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Unable to load route plan');
      }
    },
    [apiFetch, applyLoadedPlan]
  );

  // Auto-load ?planId=... once when linked from Trip Details
  const queryPlanId = searchParams.get('planId');
  useEffect(() => {
    if (queryPlanId && activeOrg?.id && autoLoadedPlanRef.current !== queryPlanId) {
      autoLoadedPlanRef.current = queryPlanId;
      void loadPlanById(queryPlanId);
    }
  }, [activeOrg?.id, loadPlanById, queryPlanId]);

  const handleSelectCandidate = useCallback((key: string) => {
    setSelectedKey(key);
    setIsDirty(true);
  }, []);

  const activeCandidate = useMemo(
    () => candidates.find((c) => c.metrics.key === selectedKey) ?? candidates[0] ?? null,
    [candidates, selectedKey]
  );

  const effectiveDraftStops = useMemo(() => {
    const dest = returnToDepot ? { ...origin, role: 'DESTINATION' as const } : destination;
    return [origin, ...intermediates, dest];
  }, [origin, intermediates, destination, returnToDepot]);

  const fullNavUrl = useMemo(() => {
    const sourceStops = activeCandidate ? activeCandidate.orderedStops : effectiveDraftStops;
    const valid = sourceStops.filter((s) => s.label.trim().length > 0);
    return buildMultiStopGoogleMapsUrl(valid);
  }, [activeCandidate, effectiveDraftStops]);

  const markStopsChanged = () => {
    setIsDirty(true);
    setValidationErrors([]);
    setRouteError(null);
  };

  const addIntermediateStop = () => {
    if (intermediates.length >= MAX_INTERMEDIATE_STOPS) return;
    const next = createEmptyStop('STOP', intermediates.length + 1);
    setIntermediates((prev) => [...prev, next]);
    setExpandedStopId(next.clientId);
    markStopsChanged();
  };

  const updateIntermediate = (clientId: string, patch: Partial<RouteStopDraft>) => {
    setIntermediates((prev) =>
      prev.map((s) => (s.clientId === clientId ? { ...s, ...patch } : s))
    );
    markStopsChanged();
  };

  const removeIntermediate = (clientId: string) => {
    setIntermediates((prev) =>
      prev
        .filter((s) => s.clientId !== clientId)
        .map((s, idx) => ({ ...s, inputOrder: idx + 1 }))
    );
    if (expandedStopId === clientId) setExpandedStopId(null);
    markStopsChanged();
  };

  const moveIntermediate = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= intermediates.length) return;
    setIntermediates((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next.map((s, idx) => ({ ...s, inputOrder: idx + 1 }));
    });
    markStopsChanged();
  };

  const runGeminiAnalysis = useCallback(
    async (computedCandidates: ComputedRouteCandidate[], departureIso: string) => {
      if (computedCandidates.length === 0) return;
      if (contextData && !contextData.geminiConfigured) {
        setAiError('AI dispatch brief is unavailable because the server Gemini key is not configured.');
        return;
      }
      const detBest =
        pickDeterministicBestOption(
          computedCandidates.map((c) => c.metrics),
          objective
        ) ?? computedCandidates[0].metrics;

      setIsAnalyzing(true);
      setAiError(null);
      try {
        const res = await apiFetch<{ brief: GeminiRouteBrief }>('/route-plans/analyze', {
          method: 'POST',
          body: JSON.stringify({
            planTitle:
              planTitle.trim() ||
              `${origin.label.trim() || 'Origin'} to ${(returnToDepot ? origin.label : destination.label).trim() || 'Destination'}`,
            objective,
            regionScope,
            tollPolicy,
            returnToDepot,
            departureEat: `${formatDateTimeEat(departureIso)} EAT`,
            vehicle: {
              registrationNumber: selectedVehicle?.registrationNumber ?? null,
              category: selectedVehicle?.category ?? 'Commercial',
              fuelType: selectedVehicle?.fuelType ?? 'Diesel',
              efficiencyKmPerL: Math.max(0.5, Number(fuelEfficiency) || 7.5),
              efficiencySource:
                selectedVehicle?.fuelBaseline.source === 'HISTORY'
                  ? 'VEHICLE_FUEL_HISTORY'
                  : 'CATEGORY_BASELINE',
              pricePerLitreKes: Math.max(0, Number(fuelPrice) || 178),
            },
            deterministicBestKey: detBest.key,
            candidates: computedCandidates.map((c) => ({
              key: c.metrics.key,
              label: c.metrics.label,
              strategy: c.metrics.strategy,
              avoidsTolls: c.metrics.avoidsTolls,
              distanceKm: c.metrics.distanceKm,
              durationMinutes: c.metrics.durationMinutes,
              staticDurationMinutes: c.metrics.staticDurationMinutes,
              trafficDelayMinutes: c.metrics.trafficDelayMinutes,
              totalServiceMinutes: c.metrics.totalServiceMinutes,
              totalWaitMinutes: c.metrics.totalWaitMinutes,
              totalTripMinutes: c.metrics.totalTripMinutes,
              congestionPenaltyPct: c.metrics.congestionPenaltyPct,
              estimatedFuelLitres: c.metrics.estimatedFuelLitres,
              estimatedFuelCost: c.metrics.estimatedFuelCost,
              hasTolls: c.metrics.hasTolls,
              tollCost: c.metrics.tollCost,
              tollSource: c.metrics.tollSource,
              estimatedTotalCost: c.metrics.estimatedTotalCost,
              lateStopCount: c.metrics.lateStopCount,
              totalLateMinutes: c.metrics.totalLateMinutes,
              hasPriorityInversion: c.metrics.hasPriorityInversion,
              deltaVsBaseline: c.metrics.deltaVsBaseline,
              warnings: c.metrics.warnings,
              stops: c.metrics.stops.map((s) => ({
                sequenceOrder: s.sequenceOrder,
                inputOrder: s.inputOrder,
                role: s.role,
                label: s.label,
                priority: s.priority,
                windowStart: s.windowStart,
                windowEnd: s.windowEnd,
                serviceMinutes: s.serviceMinutes,
                waitMinutes: s.waitMinutes,
                etaEat: formatTimeEat(s.etaIso),
                etdEat: formatTimeEat(s.etdIso),
                windowStatus: s.windowStatus,
                windowDeltaMinutes: s.windowDeltaMinutes,
              })),
            })),
          }),
        });
        setAiBrief(res.brief);
        setSelectedKey(res.brief.recommendedOptionKey);
      } catch (err) {
        setAiError(
          err instanceof Error
            ? err.message
            : 'AI dispatch analysis did not complete. Your live routes remain ready.'
        );
      } finally {
        setIsAnalyzing(false);
      }
    },
    [
      apiFetch,
      contextData,
      destination.label,
      fuelEfficiency,
      fuelPrice,
      objective,
      origin.label,
      planTitle,
      regionScope,
      returnToDepot,
      selectedVehicle,
      tollPolicy,
    ]
  );

  const scrollElementIntoView = useCallback((el: HTMLElement | null) => {
    if (!el || typeof window === 'undefined') return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest' });
  }, []);

  const handleOptimize = async (options?: { mode?: OptimizationRunMode }) => {
    const mode: OptimizationRunMode = options?.mode ?? 'full';
    const isQuick = mode === 'quick';
    const normalizedIntermediates = intermediates.map((s, idx) => ({
      ...s,
      inputOrder: idx + 1,
    }));
    const check = validateDraftStops(origin, normalizedIntermediates, destination, returnToDepot);
    if (!check.valid) {
      setValidationErrors(check.errors);
      return;
    }
    if (!computeRef.current) {
      toast.error('Google Maps routing library is still loading. Please try again in a moment.');
      return;
    }

    const now = new Date();
    const resolved = resolveOptimizationPreset(
      mode,
      {
        objective,
        regionScope,
        tollPolicy,
        avoidHighways,
        avoidFerries,
        departureIso: fromEatDatetimeLocal(departureLocal),
      },
      now.toISOString()
    );

    if (isQuick) {
      setObjective(resolved.objective);
      setRegionScope(resolved.regionScope);
      setTollPolicy(resolved.tollPolicy);
      setAvoidHighways(resolved.avoidHighways);
      setAvoidFerries(resolved.avoidFerries);
      setDepartureLocal(toEatDatetimeLocal(now));
      setShowTraffic(true);
      setAiBrief(null);
    }

    setLastRunMode(mode);
    setActiveRunMode(mode);
    setValidationErrors([]);
    setRouteError(null);
    setAiError(null);
    setTollComparisonNote(null);
    setIsOptimizing(true);
    setOptimizeStage(
      isQuick ? 'Calculating fastest live Nairobi route...' : 'Preparing route request...'
    );

    try {
      const result = await computeRef.current.compute({
        origin: { ...origin, inputOrder: 0 },
        intermediates: normalizedIntermediates,
        destination: { ...destination, inputOrder: normalizedIntermediates.length + 1 },
        returnToDepot,
        departureIso: resolved.departureIso,
        objective: resolved.objective,
        tollPolicy: resolved.tollPolicy,
        avoidHighways: resolved.avoidHighways,
        avoidFerries: resolved.avoidFerries,
        emissionType: mapFuelTypeToEmissionType(selectedVehicle?.fuelType),
        fuelEfficiencyKmPerL: Math.max(0.5, Number(fuelEfficiency) || 7.5),
        fuelPricePerLitre: Math.max(0, Number(fuelPrice) || 178),
        estimatedTollAllowance: Math.max(0, Number(tollAllowance) || 0),
        singleFastest: resolved.singleFastest,
        onStage: setOptimizeStage,
      });

      // Apply any freshly hydrated coordinates from placeId back to draft stops
      if (Object.keys(result.hydratedStopsById).length > 0) {
        if (result.hydratedStopsById[origin.clientId]) {
          setOrigin((prev) => ({ ...prev, ...result.hydratedStopsById[origin.clientId] }));
        }
        if (result.hydratedStopsById[destination.clientId]) {
          setDestination((prev) => ({ ...prev, ...result.hydratedStopsById[destination.clientId] }));
        }
        setIntermediates((prev) =>
          prev.map((s) =>
            result.hydratedStopsById[s.clientId]
              ? { ...s, ...result.hydratedStopsById[s.clientId] }
              : s
          )
        );
      }

      const best =
        pickDeterministicBestOption(
          result.candidates.map((c) => c.metrics),
          resolved.objective
        ) ?? result.candidates[0]?.metrics;

      setCandidates(result.candidates);
      setSelectedKey(best?.key ?? null);
      setLastComputedAt(new Date().toISOString());
      setLastLookupCount(result.lookupCount);
      setTollComparisonNote(result.tollComparisonNote);
      setIsDirty(true);

      if (!planTitle.trim()) {
        const destName = (returnToDepot ? origin.label : destination.label).trim();
        setPlanTitle(
          returnToDepot
            ? `${origin.label.trim()} Loop (${normalizedIntermediates.length} stops)`
            : `${origin.label.trim()} → ${destName}`
        );
      }

      if (resolved.skipAiBrief) {
        const totalStops =
          result.candidates[0]?.orderedStops.length ?? normalizedIntermediates.length + 2;
        const reordered = Boolean(best?.label.includes('Re-sequenced'));
        toast.success(
          best
            ? `Fastest route ready: ${formatDurationMinutes(best.durationMinutes)} across ${totalStops} stops${reordered ? ' (re-sequenced)' : ''}.`
            : 'Fastest live route ready.'
        );
        if (typeof window !== 'undefined' && window.innerWidth < 1024) {
          requestAnimationFrame(() => scrollElementIntoView(resultsRef.current));
        }
      } else {
        setOptimizeStage('Generating Gemini dispatch brief...');
        if (canEdit) {
          await runGeminiAnalysis(result.candidates, resolved.departureIso);
        }
      }
    } catch (err) {
      setRouteError(err instanceof Error ? err.message : 'Unable to compute live route.');
    } finally {
      setIsOptimizing(false);
      setActiveRunMode(null);
      setOptimizeStage('');
    }
  };

  const handleOptimizeRef = useRef(handleOptimize);
  handleOptimizeRef.current = handleOptimize;

  const handleQuickDispatch = () => {
    if (!canEdit || isOptimizing || !mapsEnabled) return;
    if (isPlanLocked) {
      toast.info('This dispatched plan is locked. Click Duplicate to recalculate a new copy.');
      return;
    }
    const normalizedIntermediates = intermediates.map((s, idx) => ({
      ...s,
      inputOrder: idx + 1,
    }));
    const check = validateDraftStops(origin, normalizedIntermediates, destination, returnToDepot);
    if (!check.valid) {
      pendingQuickDispatchRef.current = false;
      if (view !== 'planner') {
        setView('planner');
      }
      setValidationErrors(check.errors);
      const missingEnds = !origin.label.trim() || (!returnToDepot && !destination.label.trim());
      toast.warning(
        missingEnds
          ? 'Add a pickup origin and destination before running Quick Dispatch.'
          : check.errors[0]
      );
      requestAnimationFrame(() =>
        requestAnimationFrame(() => scrollElementIntoView(validationRef.current))
      );
      return;
    }

    if (view !== 'planner') {
      pendingQuickDispatchRef.current = true;
      setView('planner');
      return;
    }

    void handleOptimize({ mode: 'quick' });
  };

  useEffect(() => {
    if (
      pendingQuickDispatchRef.current &&
      view === 'planner' &&
      mapsEnabled &&
      librariesReady &&
      !isOptimizing &&
      computeRef.current
    ) {
      pendingQuickDispatchRef.current = false;
      void handleOptimizeRef.current({ mode: 'quick' });
    }
  }, [view, mapsEnabled, librariesReady, isOptimizing]);

  const buildSavePayload = () => {
    const orderedStops = activeCandidate ? activeCandidate.orderedStops : effectiveDraftStops;
    const defaultTitle = returnToDepot
      ? `${origin.label.trim()} Loop (${intermediates.length} stops)`
      : `${origin.label.trim()} → ${destination.label.trim()}`;

    return {
      title: (planTitle.trim() || defaultTitle || 'Untitled Route Plan').slice(0, 140),
      vehicleId: vehicleId || null,
      driverId: driverId || null,
      objective,
      regionScope,
      returnToDepot,
      tollPolicy,
      avoidHighways,
      avoidFerries,
      plannedDepartureAt: fromEatDatetimeLocal(departureLocal),
      fuelEfficiencyKmPerL: Math.max(0.5, Number(fuelEfficiency) || 7.5),
      fuelPricePerLitre: Math.max(0, Number(fuelPrice) || 178),
      estimatedTollAllowance: Math.max(0, Number(tollAllowance) || 0),
      selectedOptionKey: selectedKey || null,
      aiBriefJson: aiBrief,
      stops: orderedStops.map((s, idx) => ({
        role: idx === 0 ? 'ORIGIN' : idx === orderedStops.length - 1 ? 'DESTINATION' : 'STOP',
        inputOrder: s.inputOrder,
        optimizedOrder: idx,
        label: s.label.trim(),
        address: s.address || null,
        placeId: s.placeId || null,
        geofenceId: s.geofenceId || null,
        lat: s.lat,
        lng: s.lng,
        coordsSource: s.coordsSource,
        coordsCachedAt: s.coordsCachedAt,
        priority: s.priority,
        windowStart: s.windowStart || null,
        windowEnd: s.windowEnd || null,
        serviceMinutes: idx === 0 ? 0 : Math.max(0, Number(s.serviceMinutes) || 0),
        notes: s.notes || null,
      })),
    };
  };

  const savePlanMutation = useMutation({
    mutationFn: async (forceCreate?: boolean) => {
      const check = validateDraftStops(origin, intermediates, destination, returnToDepot);
      if (!check.valid) {
        setValidationErrors(check.errors);
        throw new Error(check.errors[0]);
      }
      const payload = buildSavePayload();
      const shouldUpdate = Boolean(loadedPlanId && !isPlanLocked && !forceCreate);
      const endpoint = shouldUpdate ? `/route-plans/${loadedPlanId}` : '/route-plans';
      const method = shouldUpdate ? 'PUT' : 'POST';
      return apiFetch<{ plan: SavedRoutePlanDetail }>(endpoint, {
        method,
        body: JSON.stringify(payload),
      });
    },
    onSuccess: (res) => {
      setLoadedPlanId(res.plan.id);
      setLoadedPlanStatus(res.plan.status);
      setLoadedPlanTripId(res.plan.tripId);
      setPlanTitle(res.plan.title);
      setIsDirty(false);
      toast.success('Route plan saved');
      invalidateRoutePlanQueries(qc);
    },
    onError: (err: Error) => toast.error(err.message || 'Unable to save route plan'),
  });

  const deletePlanMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/route-plans/${id}`, { method: 'DELETE' }),
    onSuccess: (_res, id) => {
      toast.success('Route plan deleted');
      if (loadedPlanId === id) {
        resetToNewPlan();
      }
      setDeleteTarget(null);
      invalidateRoutePlanQueries(qc);
    },
    onError: (err: Error) => toast.error(err.message || 'Unable to delete route plan'),
  });

  const openDispatchModal = () => {
    const check = validateDraftStops(origin, intermediates, destination, returnToDepot);
    if (!check.valid) {
      setValidationErrors(check.errors);
      toast.error(check.errors[0]);
      return;
    }
    const stopCount = effectiveDraftStops.length;
    const depIso = fromEatDatetimeLocal(departureLocal);
    const arrIso = activeCandidate?.metrics.plannedArrivalIso
      ? activeCandidate.metrics.plannedArrivalIso
      : new Date(Date.parse(depIso) + Math.max(2, stopCount) * 45 * 60_000).toISOString();

    setDispatchPurpose(
      planTitle.trim() ||
        `Multi-stop delivery route (${stopCount} stops): ${origin.label.trim()} → ${(returnToDepot ? origin.label : destination.label).trim()}`
    );
    setDispatchCargo('');
    setDispatchVehicleId(vehicleId);
    setDispatchDriverId(driverId);
    setDispatchDepartureLocal(toEatDatetimeLocal(new Date(depIso)));
    setDispatchArrivalLocal(toEatDatetimeLocal(new Date(arrIso)));
    setDispatchImmediately(Boolean(canApprove && vehicleId && driverId));
    setOverrideConfirmed(false);
    setOverrideReason('');
    setDispatchOpen(true);
  };

  const dispatchVehicle = useMemo(
    () => vehicles.find((v) => v.id === dispatchVehicleId) ?? null,
    [vehicles, dispatchVehicleId]
  );
  const dispatchDriver = useMemo(
    () => drivers.find((d) => d.id === dispatchDriverId) ?? null,
    [drivers, dispatchDriverId]
  );
  const dispatchCompliance = useMemo(
    () => assessCombinedDispatchCompliance(dispatchVehicle, dispatchDriver),
    [dispatchVehicle, dispatchDriver]
  );
  const needsOverrideReason =
    dispatchImmediately &&
    dispatchCompliance.requiresOverride &&
    dispatchCompliance.hasExpiredDocuments &&
    overrideReason.trim().length < COMPLIANCE_OVERRIDE_MIN_REASON_LENGTH;

  const dispatchMutation = useMutation({
    mutationFn: async () => {
      let targetPlanId = loadedPlanId;
      if (!targetPlanId || isDirty) {
        const saved = await apiFetch<{ plan: SavedRoutePlanDetail }>(
          targetPlanId && !isPlanLocked ? `/route-plans/${targetPlanId}` : '/route-plans',
          {
            method: targetPlanId && !isPlanLocked ? 'PUT' : 'POST',
            body: JSON.stringify(buildSavePayload()),
          }
        );
        targetPlanId = saved.plan.id;
        setLoadedPlanId(saved.plan.id);
        setLoadedPlanStatus(saved.plan.status);
        setIsDirty(false);
      }

      const stopEtas = activeCandidate
        ? activeCandidate.metrics.stops.map((s) => s.etaIso)
        : undefined;

      return apiFetch<{
        trip: { id: string; tripCode: string; status: string };
        plan: SavedRoutePlanDetail;
      }>(`/route-plans/${targetPlanId}/dispatch`, {
        method: 'POST',
        body: JSON.stringify({
          dispatchImmediately,
          vehicleId: dispatchVehicleId || null,
          driverId: dispatchDriverId || null,
          plannedDeparture: fromEatDatetimeLocal(dispatchDepartureLocal),
          plannedArrival: fromEatDatetimeLocal(dispatchArrivalLocal),
          purpose: dispatchPurpose.trim(),
          cargoOrPassengers: dispatchCargo.trim() || null,
          stopEtas,
          complianceOverrideConfirmed: dispatchImmediately ? overrideConfirmed : undefined,
          overrideReason: dispatchImmediately && overrideReason.trim() ? overrideReason.trim() : undefined,
        }),
      });
    },
    onSuccess: (res) => {
      setLoadedPlanStatus('DISPATCHED');
      setLoadedPlanTripId(res.trip.id);
      setDispatchOpen(false);
      setDispatchedTripBanner(res.trip);
      toast.success(
        res.trip.status === 'ASSIGNED'
          ? `Trip ${res.trip.tripCode} assigned and pushed to Driver Portal`
          : `Trip request ${res.trip.tripCode} created with stops`
      );
      invalidateRoutePlanQueries(qc);
    },
    onError: (err: Error) => toast.error(err.message || 'Unable to dispatch route plan'),
  });

  if (activeOrg?.role === 'DRIVER') {
    return (
      <EmptyState
        icon={Compass}
        title="Route Optimizer is for Dispatchers"
        description="View your assigned multi-stop routes and turn-by-turn navigation directly in the Driver Portal."
        action={
          <Link to="/driver">
            <Button variant="emerald" size="sm">Open Driver Portal</Button>
          </Link>
        }
      />
    );
  }

  const effectiveDestLabel = returnToDepot ? origin.label : destination.label;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white font-display text-balance">Route Optimizer</h1>
          <p className="text-xs text-slate-300 mt-0.5">
            Multi-stop live traffic routing and Gemini dispatch brief across Kenya and East Africa.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center p-1 bg-white/[0.05] border border-white/12 rounded-xl">
            <button
              type="button"
              onClick={() => setView('planner')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                view === 'planner'
                  ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
                  : 'text-slate-300 hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              Planner
            </button>
            <button
              type="button"
              onClick={() => {
                pendingQuickDispatchRef.current = false;
                setView('saved');
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                view === 'saved'
                  ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
                  : 'text-slate-300 hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              Saved Plans ({savedTotal})
            </button>
          </div>

          {canEdit && (
            <Button
              variant="outline"
              size="sm"
              disabled={
                !mapsEnabled ||
                isOptimizing ||
                isPlanLocked ||
                (view === 'planner' && !librariesReady)
              }
              onClick={handleQuickDispatch}
              title={
                isPlanLocked
                  ? 'Dispatched plan is locked. Duplicate it to recalculate a new copy.'
                  : 'Fastest route now · Live Nairobi traffic · Tolls allowed · 1 lookup'
              }
              className="border-amber-400/35 hover:border-amber-300/55"
            >
              {isOptimizing && activeRunMode === 'quick' ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-300" />
                  <span>Calculating fastest...</span>
                </>
              ) : (
                <>
                  <Zap className="w-3.5 h-3.5 text-amber-300" />
                  <span>Quick Dispatch</span>
                </>
              )}
            </Button>
          )}

          <Link to="/app/trips">
            <Button variant="outline" size="sm">
              <RouteIcon className="w-3.5 h-3.5" />
              <span>Trips</span>
            </Button>
          </Link>
        </div>
      </div>

      <QueryErrorBanner
        title="Unable to load fleet context"
        error={contextError}
        onRetry={() => void refetchContext()}
      />

      {dispatchedTripBanner && (
        <div
          role="status"
          className="rounded-xl bg-emerald-500/12 border border-emerald-400/35 px-4 py-3 text-xs text-emerald-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>
              Dispatched as <strong className="font-mono-tabular text-white">{dispatchedTripBanner.tripCode}</strong>{' '}
              ({dispatchedTripBanner.status.replace('_', ' ')}). Ordered stops are now live on the trip and Driver Portal.
            </span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <Link
              to={`/app/trips/${dispatchedTripBanner.id}`}
              className="font-semibold text-emerald-300 hover:text-white underline whitespace-nowrap"
            >
              Open Trip Details
            </Link>
            <Link
              to="/driver"
              className="font-semibold text-slate-200 hover:text-white underline whitespace-nowrap"
            >
              Driver Portal
            </Link>
          </div>
        </div>
      )}

      {view === 'saved' ? (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="w-full sm:w-72">
              <Input
                value={savedSearch}
                onChange={(e) => setSavedSearch(e.target.value)}
                placeholder="Search by plan title or vehicle..."
              />
            </div>
            <div className="inline-flex items-center p-1 bg-white/[0.05] border border-white/12 rounded-xl w-fit">
              {(['ALL', 'SAVED', 'DISPATCHED'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setSavedStatus(st)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    savedStatus === st
                      ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
                      : 'text-slate-300 hover:text-white hover:bg-white/[0.06]'
                  }`}
                >
                  {st === 'ALL' ? 'All' : st === 'SAVED' ? 'Saved' : 'Dispatched'}
                </button>
              ))}
            </div>
          </div>

          <QueryErrorBanner
            title="Unable to load saved route plans"
            error={savedError}
            onRetry={() => void refetchSaved()}
          />

          {savedLoading ? (
            <div className="h-56 rounded-xl bg-white/[0.06] animate-pulse border border-white/10" />
          ) : savedPlans.length === 0 ? (
            <EmptyState
              icon={FolderOpen}
              title="No saved route plans yet"
              description="Build a multi-stop route in the Planner and save it here for quick reuse or recurring dispatch."
              action={
                <Button variant="emerald" size="sm" onClick={() => setView('planner')}>
                  Open Planner
                </Button>
              }
            />
          ) : (
            <GlassCard className="p-0 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/10 bg-white/[0.04] text-slate-300">
                      <th className="py-3 px-4 font-semibold">Plan</th>
                      <th className="py-3 px-4 font-semibold">Corridor</th>
                      <th className="py-3 px-4 font-semibold">Vehicle</th>
                      <th className="py-3 px-4 font-semibold">Objective</th>
                      <th className="py-3 px-4 font-semibold">Status</th>
                      <th className="py-3 px-4 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {savedPlans.map((plan) => (
                      <tr key={plan.id} className="hover:bg-white/[0.04]">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-white">{plan.title}</div>
                          <div className="text-[11px] font-mono-tabular text-slate-400">
                            {plan.stopCount} stops · Updated {formatDateTimeEat(plan.updatedAt)} EAT
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-200 max-w-xs truncate">
                          {plan.originLabel || '—'} → {plan.destinationLabel || '—'}
                        </td>
                        <td className="py-3 px-4 text-slate-300 font-mono-tabular whitespace-nowrap">
                          {plan.vehicleReg || 'Any vehicle'}
                        </td>
                        <td className="py-3 px-4 text-slate-300 whitespace-nowrap">
                          {plan.objective === 'FUEL_SAVER'
                            ? 'Lowest Fuel'
                            : plan.objective === 'FASTEST'
                              ? 'Fastest'
                              : 'Balanced'}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <StatusText status={plan.status} />
                          {plan.tripId && plan.tripCode && (
                            <div className="mt-0.5">
                              <Link
                                to={`/app/trips/${plan.tripId}`}
                                className="text-[11px] font-mono-tabular text-emerald-400 hover:underline"
                              >
                                {plan.tripCode}
                              </Link>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => void loadPlanById(plan.id)}
                            >
                              Load
                            </Button>
                            {canEdit && plan.status !== 'DISPATCHED' && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="text-rose-300 hover:text-rose-200"
                                onClick={() => setDeleteTarget(plan)}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </GlassCard>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left column: Single-elevation Route Builder */}
          <GlassCard className="lg:col-span-5 space-y-4">
            {loadedPlanId && (
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/10 text-xs">
                <div className="min-w-0">
                  <span className="text-slate-400">Loaded plan · </span>
                  <StatusText status={loadedPlanStatus} />
                  {loadedPlanTripId && (
                    <>
                      <span className="text-slate-500"> · </span>
                      <Link
                        to={`/app/trips/${loadedPlanTripId}`}
                        className="text-emerald-400 hover:underline font-medium"
                      >
                        View trip
                      </Link>
                    </>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {isPlanLocked && canEdit && (
                    <button
                      type="button"
                      onClick={() => {
                        setLoadedPlanId(null);
                        setLoadedPlanStatus(null);
                        setLoadedPlanTripId(null);
                        setPlanTitle((t) => `${t} (Copy)`.slice(0, 140));
                        setIsDirty(true);
                      }}
                      className="text-emerald-400 hover:text-emerald-300 font-semibold underline cursor-pointer"
                    >
                      Duplicate
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={resetToNewPlan}
                    className="text-slate-300 hover:text-white underline cursor-pointer"
                  >
                    New plan
                  </button>
                </div>
              </div>
            )}

            {!canEdit && (
              <div className="text-xs text-amber-200 pb-3 border-b border-white/10">
                Read-only perspective. You can review saved route plans and linked trips, while optimization and dispatch require request permission.
              </div>
            )}

            {/* Plan identity & vehicle */}
            <div className="space-y-3">
              <div>
                <FieldLabel htmlFor="route-plan-title">Plan Name</FieldLabel>
                <Input
                  id="route-plan-title"
                  disabled={!canEdit || isPlanLocked}
                  value={planTitle}
                  maxLength={140}
                  onChange={(e) => {
                    setPlanTitle(e.target.value);
                    setIsDirty(true);
                  }}
                  placeholder="e.g. Morning Nairobi Industrial & Westlands Run"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <FieldLabel htmlFor="route-vehicle">Vehicle</FieldLabel>
                  <SelectInput
                    id="route-vehicle"
                    disabled={!canEdit || isPlanLocked}
                    value={vehicleId}
                    onChange={(e) => handleVehicleChange(e.target.value)}
                  >
                    <option value="">Any commercial vehicle</option>
                    {vehicles.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.registrationNumber} · {v.make} {v.model}
                      </option>
                    ))}
                  </SelectInput>
                </div>
                <div>
                  <FieldLabel htmlFor="route-driver">Driver (optional)</FieldLabel>
                  <SelectInput
                    id="route-driver"
                    disabled={!canEdit || isPlanLocked}
                    value={driverId}
                    onChange={(e) => {
                      setDriverId(e.target.value);
                      setIsDirty(true);
                    }}
                  >
                    <option value="">Assign at dispatch</option>
                    {drivers.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.fullName} ({d.availabilityStatus})
                      </option>
                    ))}
                  </SelectInput>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <FieldLabel htmlFor="route-fuel-eff">Efficiency (km/L)</FieldLabel>
                  <Input
                    id="route-fuel-eff"
                    type="number"
                    step="0.1"
                    min="0.5"
                    max="80"
                    disabled={!canEdit || isPlanLocked}
                    value={fuelEfficiency}
                    onChange={(e) => {
                      setFuelEfficiency(e.target.value);
                      setIsDirty(true);
                    }}
                    className="font-mono-tabular"
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="route-fuel-price">Fuel Price ({currency}/L)</FieldLabel>
                  <Input
                    id="route-fuel-price"
                    type="number"
                    step="1"
                    min="0"
                    max="2000"
                    disabled={!canEdit || isPlanLocked}
                    value={fuelPrice}
                    onChange={(e) => {
                      setFuelPrice(e.target.value);
                      setIsDirty(true);
                    }}
                    className="font-mono-tabular"
                  />
                </div>
              </div>
              <p className="text-[11px] text-slate-400">{fuelSourceNote}</p>
            </div>

            {/* Stops */}
            <div className="border-t border-white/10 pt-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-white">Route Stops</h2>
                <span className="text-[11px] font-mono-tabular text-slate-400">
                  {intermediates.length}/{MAX_INTERMEDIATE_STOPS} stops
                </span>
              </div>

              {/* Origin */}
              <div className="flex items-start gap-2">
                <span className="w-6 h-9 flex items-center justify-center font-mono-tabular text-xs font-bold text-emerald-400 shrink-0">
                  O
                </span>
                <PlaceStopInput
                  stop={origin}
                  ariaLabel="Origin location"
                  placeholder="Search origin address or pick a hub..."
                  regionScope={regionScope}
                  geofences={geofences}
                  mapsEnabled={mapsEnabled}
                  disabled={!canEdit || isPlanLocked}
                  onChange={(patch) => {
                    setOrigin((prev) => ({ ...prev, ...patch }));
                    markStopsChanged();
                  }}
                />
              </div>

              {/* Intermediate stops */}
              {intermediates.map((stop, idx) => {
                const isExpanded = expandedStopId === stop.clientId;
                const hasConstraintSummary =
                  stop.priority !== 'NORMAL' ||
                  Boolean(stop.windowStart) ||
                  Boolean(stop.windowEnd) ||
                  stop.serviceMinutes !== 15;
                return (
                  <div key={stop.clientId} className="space-y-2">
                    <div className="flex items-start gap-2">
                      <span className="w-6 h-9 flex items-center justify-center font-mono-tabular text-xs font-bold text-sky-400 shrink-0">
                        {idx + 1}
                      </span>
                      <PlaceStopInput
                        stop={stop}
                        ariaLabel={`Stop ${idx + 1} location`}
                        placeholder={`Search stop ${idx + 1}...`}
                        regionScope={regionScope}
                        geofences={geofences}
                        mapsEnabled={mapsEnabled}
                        disabled={!canEdit || isPlanLocked}
                        onChange={(patch) => updateIntermediate(stop.clientId, patch)}
                      />
                      {canEdit && !isPlanLocked && (
                        <div className="flex items-center gap-0.5 shrink-0 h-9">
                          <button
                            type="button"
                            onClick={() => setExpandedStopId(isExpanded ? null : stop.clientId)}
                            title="Time window, priority & dwell time"
                            aria-label={`Configure stop ${idx + 1} constraints`}
                            className={`h-8 w-8 flex items-center justify-center rounded-md cursor-pointer transition-colors ${
                              isExpanded || hasConstraintSummary
                                ? 'text-emerald-300 bg-emerald-500/15'
                                : 'text-slate-400 hover:text-white hover:bg-white/10'
                            }`}
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveIntermediate(idx, -1)}
                            aria-label={`Move stop ${idx + 1} up`}
                            className="h-8 w-7 flex items-center justify-center rounded-md text-slate-400 hover:text-white hover:bg-white/10 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === intermediates.length - 1}
                            onClick={() => moveIntermediate(idx, 1)}
                            aria-label={`Move stop ${idx + 1} down`}
                            className="h-8 w-7 flex items-center justify-center rounded-md text-slate-400 hover:text-white hover:bg-white/10 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeIntermediate(stop.clientId)}
                            aria-label={`Remove stop ${idx + 1}`}
                            className="h-8 w-7 flex items-center justify-center rounded-md text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    {!isExpanded && hasConstraintSummary && (
                      <div className="pl-8 text-[11px] text-slate-300 font-mono-tabular">
                        {stop.priority !== 'NORMAL' ? `${stop.priority} priority` : 'Normal'}
                        {stop.windowStart || stop.windowEnd
                          ? ` · ${stop.windowStart || '—'}–${stop.windowEnd || '—'} EAT`
                          : ''}
                        {` · ${stop.serviceMinutes} min dwell`}
                      </div>
                    )}

                    {isExpanded && (
                      <div className="pl-8 pb-2 border-b border-white/10 grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">Priority</label>
                          <select
                            disabled={!canEdit || isPlanLocked}
                            value={stop.priority}
                            onChange={(e) =>
                              updateIntermediate(stop.clientId, {
                                priority: e.target.value as StopPriority,
                              })
                            }
                            className="h-8 w-full rounded-md border border-white/15 bg-slate-950/75 px-2 text-xs text-white"
                          >
                            <option value="HIGH">High</option>
                            <option value="NORMAL">Normal</option>
                            <option value="LOW">Low</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">Earliest (EAT)</label>
                          <input
                            type="time"
                            disabled={!canEdit || isPlanLocked}
                            value={stop.windowStart || ''}
                            onChange={(e) =>
                              updateIntermediate(stop.clientId, {
                                windowStart: e.target.value || null,
                              })
                            }
                            className="h-8 w-full rounded-md border border-white/15 bg-slate-950/75 px-2 text-xs text-white font-mono-tabular"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">Latest (EAT)</label>
                          <input
                            type="time"
                            disabled={!canEdit || isPlanLocked}
                            value={stop.windowEnd || ''}
                            onChange={(e) =>
                              updateIntermediate(stop.clientId, {
                                windowEnd: e.target.value || null,
                              })
                            }
                            className="h-8 w-full rounded-md border border-white/15 bg-slate-950/75 px-2 text-xs text-white font-mono-tabular"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">Dwell (min)</label>
                          <input
                            type="number"
                            min="0"
                            max="480"
                            disabled={!canEdit || isPlanLocked}
                            value={stop.serviceMinutes}
                            onChange={(e) =>
                              updateIntermediate(stop.clientId, {
                                serviceMinutes: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="h-8 w-full rounded-md border border-white/15 bg-slate-950/75 px-2 text-xs text-white font-mono-tabular"
                          />
                        </div>
                        <div className="col-span-2 sm:col-span-4">
                          <input
                            type="text"
                            maxLength={300}
                            disabled={!canEdit || isPlanLocked}
                            value={stop.notes || ''}
                            onChange={(e) =>
                              updateIntermediate(stop.clientId, {
                                notes: e.target.value || null,
                              })
                            }
                            placeholder="Optional gate note or receiver contact..."
                            className="h-8 w-full rounded-md border border-white/15 bg-slate-950/75 px-2.5 text-xs text-white placeholder:text-slate-400"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}

              {canEdit && !isPlanLocked && (
                <div className="pl-8 flex items-center justify-between gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={intermediates.length >= MAX_INTERMEDIATE_STOPS}
                    onClick={addIntermediateStop}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Stop</span>
                  </Button>
                  <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={returnToDepot}
                      onChange={(e) => {
                        setReturnToDepot(e.target.checked);
                        markStopsChanged();
                      }}
                      className="h-4 w-4 rounded border-white/25 bg-slate-900 accent-emerald-500"
                    />
                    <span>Return to origin</span>
                  </label>
                </div>
              )}

              {/* Destination */}
              <div className="flex items-start gap-2">
                <span className="w-6 h-9 flex items-center justify-center font-mono-tabular text-xs font-bold text-rose-400 shrink-0">
                  D
                </span>
                <PlaceStopInput
                  stop={returnToDepot ? { ...origin, role: 'DESTINATION' } : destination}
                  ariaLabel="Final destination"
                  placeholder={
                    returnToDepot ? 'Returning to origin depot' : 'Search final destination or pick a hub...'
                  }
                  regionScope={regionScope}
                  geofences={geofences}
                  mapsEnabled={mapsEnabled}
                  disabled={!canEdit || isPlanLocked || returnToDepot}
                  onChange={(patch) => {
                    setDestination((prev) => ({ ...prev, ...patch }));
                    markStopsChanged();
                  }}
                />
              </div>
            </div>

            {/* Optimization constraints */}
            <div className="border-t border-white/10 pt-4 space-y-3">
              <div>
                <FieldLabel>Optimization Objective</FieldLabel>
                <div className="grid grid-cols-3 p-1 bg-white/[0.05] border border-white/12 rounded-xl gap-1">
                  {(
                    [
                      { key: 'BALANCED', label: 'Balanced' },
                      { key: 'FASTEST', label: 'Fastest' },
                      { key: 'FUEL_SAVER', label: 'Lowest Fuel' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      disabled={!canEdit || isPlanLocked}
                      onClick={() => {
                        setObjective(opt.key);
                        setIsDirty(true);
                      }}
                      className={`py-1.5 px-2 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                        objective === opt.key
                          ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
                          : 'text-slate-300 hover:text-white hover:bg-white/[0.06]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <FieldLabel htmlFor="route-departure">Departure (EAT)</FieldLabel>
                  <Input
                    id="route-departure"
                    type="datetime-local"
                    disabled={!canEdit || isPlanLocked}
                    value={departureLocal}
                    onChange={(e) => {
                      setDepartureLocal(e.target.value);
                      setIsDirty(true);
                    }}
                    className="font-mono-tabular text-xs"
                  />
                </div>
                <div>
                  <FieldLabel>Search Region</FieldLabel>
                  <div className="grid grid-cols-2 p-1 bg-white/[0.05] border border-white/12 rounded-lg gap-1 h-10">
                    {(
                      [
                        { key: 'KE', label: 'Kenya' },
                        { key: 'EA', label: 'East Africa' },
                      ] as const
                    ).map((r) => (
                      <button
                        key={r.key}
                        type="button"
                        disabled={!canEdit || isPlanLocked}
                        onClick={() => {
                          setRegionScope(r.key);
                          setIsDirty(true);
                        }}
                        className={`rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                          regionScope === r.key
                            ? 'bg-white/15 text-white'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div>
                  <FieldLabel>Toll Roads</FieldLabel>
                  <div className="grid grid-cols-3 p-1 bg-white/[0.05] border border-white/12 rounded-lg gap-1 h-10">
                    {(
                      [
                        { key: 'COMPARE', label: 'Compare' },
                        { key: 'ALLOW', label: 'Allow' },
                        { key: 'AVOID', label: 'Avoid' },
                      ] as const
                    ).map((tp) => (
                      <button
                        key={tp.key}
                        type="button"
                        disabled={!canEdit || isPlanLocked}
                        onClick={() => {
                          setTollPolicy(tp.key);
                          setIsDirty(true);
                        }}
                        className={`rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                          tollPolicy === tp.key
                            ? 'bg-white/15 text-white'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {tp.label}
                      </button>
                    ))}
                  </div>
                </div>

                {tollPolicy !== 'AVOID' && (
                  <div>
                    <FieldLabel htmlFor="route-toll-allowance">Toll Allowance ({currency})</FieldLabel>
                    <Input
                      id="route-toll-allowance"
                      type="number"
                      min="0"
                      max="100000"
                      step="50"
                      disabled={!canEdit || isPlanLocked}
                      value={tollAllowance}
                      onChange={(e) => {
                        setTollAllowance(e.target.value);
                        setIsDirty(true);
                      }}
                      className="font-mono-tabular"
                      placeholder="0"
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    disabled={!canEdit || isPlanLocked}
                    checked={avoidHighways}
                    onChange={(e) => {
                      setAvoidHighways(e.target.checked);
                      setIsDirty(true);
                    }}
                    className="h-4 w-4 rounded border-white/25 bg-slate-900 accent-emerald-500"
                  />
                  <span>Avoid highways</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    disabled={!canEdit || isPlanLocked}
                    checked={avoidFerries}
                    onChange={(e) => {
                      setAvoidFerries(e.target.checked);
                      setIsDirty(true);
                    }}
                    className="h-4 w-4 rounded border-white/25 bg-slate-900 accent-emerald-500"
                  />
                  <span>Avoid ferries</span>
                </label>
              </div>
            </div>

            {validationErrors.length > 0 && (
              <div
                ref={validationRef}
                role="alert"
                className="rounded-lg bg-rose-500/10 border border-rose-400/30 px-3 py-2.5 text-xs text-rose-200 space-y-1"
              >
                {validationErrors.map((err) => (
                  <div key={err}>{err}</div>
                ))}
              </div>
            )}

            {routeError && (
              <div
                role="alert"
                className="rounded-lg bg-amber-500/10 border border-amber-400/30 px-3 py-2.5 text-xs text-amber-200 flex items-start justify-between gap-2"
              >
                <span>{routeError}</span>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => void handleOptimize({ mode: lastRunMode })}
                    className="text-white underline font-semibold shrink-0 cursor-pointer"
                  >
                    Retry
                  </button>
                )}
              </div>
            )}

            {/* Primary CTA */}
            <div className="border-t border-white/10 pt-4 space-y-2">
              <Button
                variant="emerald"
                size="lg"
                className="w-full"
                disabled={!mapsEnabled || !librariesReady || !canEdit || isOptimizing}
                onClick={() => void handleOptimize({ mode: 'full' })}
              >
                {isOptimizing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>
                      {activeRunMode === 'quick'
                        ? 'Quick Dispatch running...'
                        : optimizeStage || 'Optimizing route...'}
                    </span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    <span>{candidates.length > 0 ? 'Re-Optimize Route' : 'Optimize Route'}</span>
                  </>
                )}
              </Button>
              {isPlanLocked && (
                <p className="text-[11px] text-slate-400 text-center">
                  Dispatched plan is locked. Click Duplicate above to edit and dispatch a new copy.
                </p>
              )}
            </div>
          </GlassCard>

          {/* Right column: Map, Comparison, AI Brief & Itinerary */}
          <div className="lg:col-span-7 space-y-5 min-w-0">
            {mapsEnabled ? (
              <RouteOptimizerMap
                draftStops={effectiveDraftStops}
                candidates={candidates}
                selectedKey={selectedKey}
                onSelectCandidate={handleSelectCandidate}
                computeRef={computeRef}
                onLibrariesReady={setLibrariesReady}
                showTraffic={showTraffic}
                onShowTrafficChange={setShowTraffic}
              />
            ) : (
              <GlassCard className="h-[340px] flex flex-col items-center justify-center text-center gap-2">
                <Compass className="w-8 h-8 text-amber-400" />
                <h2 className="text-base font-bold text-white">Google Maps key not configured</h2>
                <p className="text-xs text-slate-300 max-w-md">
                  Add the Google Maps Platform browser key in your workspace environment configuration to enable live traffic routing, map previews, and place search. Existing saved plans remain accessible in Saved Plans.
                </p>
              </GlassCard>
            )}

            {/* Candidate comparison strip */}
            {candidates.length > 0 && (
              <div ref={resultsRef}>
              <GlassCard className="p-0 overflow-hidden">
                <div
                  className={
                    candidates.length === 1
                      ? 'grid grid-cols-1'
                      : candidates.length === 2
                        ? 'grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-white/10'
                        : 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-white/10'
                  }
                >
                  {candidates.map((candidate) => {
                    const m = candidate.metrics;
                    const isSelected = m.key === selectedKey;
                    const isRecommended = aiBrief?.recommendedOptionKey === m.key;
                    const isSingle = candidates.length === 1;
                    const delta = m.deltaVsBaseline;
                    const showDelta = delta && m.strategy !== 'ENTERED_ORDER';
                    return (
                      <button
                        key={m.key}
                        type="button"
                        onClick={() => handleSelectCandidate(m.key)}
                        className={`text-left p-4 transition-colors cursor-pointer ${
                          isSingle
                            ? 'flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-6'
                            : 'space-y-1.5'
                        } ${
                          isSelected
                            ? 'bg-emerald-500/12'
                            : 'hover:bg-white/[0.04]'
                        }`}
                      >
                        <div className={isSingle ? 'space-y-1 min-w-0' : 'w-full min-w-0'}>
                          <div
                            className={
                              isSingle
                                ? 'flex items-center justify-between sm:justify-start gap-2'
                                : 'flex items-center justify-between gap-2 w-full'
                            }
                          >
                            <span className="text-xs font-semibold text-white truncate">{m.label}</span>
                            {isRecommended ? (
                              <span className="text-[11px] font-semibold text-emerald-400 whitespace-nowrap">
                                Recommended
                              </span>
                            ) : isSelected ? (
                              <span className="text-[11px] font-medium text-sky-400 whitespace-nowrap">
                                {lastRunMode === 'quick' ? 'Fastest now' : 'Selected'}
                              </span>
                            ) : null}
                          </div>
                          {isSingle && m.description && (
                            <div className="text-[11px] text-slate-400 truncate max-w-md">
                              {m.description}
                            </div>
                          )}
                        </div>

                        <div className={isSingle ? 'sm:text-right space-y-1' : 'space-y-1.5'}>
                          <div className="font-mono-tabular text-sm font-bold text-white">
                            {formatDurationMinutes(m.durationMinutes)}
                            <span className="text-xs font-normal text-slate-400">
                              {' '}· {m.distanceKm.toFixed(1)} km
                            </span>
                          </div>

                          <div className="font-mono-tabular text-[11px] text-slate-300">
                            {m.estimatedFuelLitres.toFixed(1)} L · {formatMoney(m.estimatedTotalCost, currency)}
                            {m.tollSource === 'UNKNOWN' ? ' (+tolls)' : ''}
                            {m.tollSource === 'DETECTED' || m.tollSource === 'ALLOWANCE'
                              ? ` (incl. ${formatMoney(m.tollCost, currency)} toll)`
                              : ''}
                          </div>

                          {m.trafficDelayMinutes >= 1 && (
                            <div className="text-[11px] font-mono-tabular text-amber-300">
                              +{Math.round(m.trafficDelayMinutes)} min live traffic delay
                            </div>
                          )}

                          {m.lateStopCount > 0 && (
                            <div className="text-[11px] font-semibold text-rose-400">
                              {m.lateStopCount} late stop{m.lateStopCount === 1 ? '' : 's'} ({m.totalLateMinutes} min)
                            </div>
                          )}

                          {showDelta && (
                            <div className="text-[11px] font-mono-tabular text-slate-400 pt-0.5">
                              vs baseline: {formatDeltaText(delta.durationMinutes, 'min')} ·{' '}
                              {formatDeltaText(delta.totalCostKes, '', true)}
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
                {tollComparisonNote && (
                  <div className="px-4 py-2 border-t border-white/10 text-[11px] text-slate-300 bg-white/[0.02]">
                    {tollComparisonNote}
                  </div>
                )}
              </GlassCard>
              </div>
            )}

            {/* Action bar */}
            {(candidates.length > 0 || loadedPlanId || (origin.label.trim() && effectiveDestLabel.trim())) && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  {canEdit && !isPlanLocked && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={savePlanMutation.isPending}
                      onClick={() => savePlanMutation.mutate(false)}
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>
                        {savePlanMutation.isPending
                          ? 'Saving...'
                          : loadedPlanId
                            ? 'Update Plan'
                            : 'Save Plan'}
                      </span>
                    </Button>
                  )}

                  {canEdit && !isPlanLocked && (
                    <Button
                      variant="emerald"
                      size="sm"
                      disabled={dispatchMutation.isPending}
                      onClick={openDispatchModal}
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Create &amp; Dispatch Trip</span>
                    </Button>
                  )}

                  {mapsEnabled && canEdit && (loadedPlanId || candidates.length > 0) && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={isOptimizing || !librariesReady}
                      onClick={() => void handleOptimize({ mode: lastRunMode })}
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Refresh Live Route</span>
                    </Button>
                  )}

                  {canEdit && candidates.length > 0 && !aiBrief && !isAnalyzing && !aiError && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={isOptimizing}
                      onClick={() =>
                        void runGeminiAnalysis(candidates, fromEatDatetimeLocal(departureLocal))
                      }
                    >
                      <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Generate AI Brief</span>
                    </Button>
                  )}

                  {fullNavUrl && (
                    <a
                      href={fullNavUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-white/15 bg-white/[0.05] hover:bg-white/[0.12] text-xs font-medium text-slate-200 hover:text-white whitespace-nowrap"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open in Google Maps</span>
                    </a>
                  )}
                </div>

                {lastComputedAt && (
                  <span className="text-[11px] font-mono-tabular text-slate-400">
                    {lastRunMode === 'quick' ? 'Quick Dispatch · Fastest now · ' : ''}
                    Updated {formatTimeEat(lastComputedAt)} EAT · {lastLookupCount} lookup{lastLookupCount === 1 ? '' : 's'}
                  </span>
                )}
              </div>
            )}

            {/* Gemini Dispatch Brief */}
            {(isAnalyzing || aiBrief || aiError) && (
              <GlassCard className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-white font-display flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-emerald-400" />
                    <span>Gemini Dispatch Brief</span>
                  </h2>
                  {aiBrief?.generatedAt && (
                    <span className="text-[11px] font-mono-tabular text-slate-400">
                      {formatDateTimeEat(aiBrief.generatedAt)} EAT
                    </span>
                  )}
                </div>

                {isAnalyzing ? (
                  <div className="space-y-2.5 animate-pulse">
                    <div className="h-4 w-3/4 rounded bg-white/10" />
                    <div className="h-3 w-full rounded bg-white/[0.07]" />
                    <div className="h-3 w-5/6 rounded bg-white/[0.07]" />
                  </div>
                ) : aiError ? (
                  <div
                    role="alert"
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-200"
                  >
                    <span>{aiError}</span>
                    {candidates.length > 0 && canEdit && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          void runGeminiAnalysis(candidates, fromEatDatetimeLocal(departureLocal))
                        }
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Retry AI Brief</span>
                      </Button>
                    )}
                  </div>
                ) : aiBrief ? (
                  <div className="space-y-4 text-xs">
                    <div>
                      <div className="text-sm font-semibold text-white">{aiBrief.headline}</div>
                      <p className="text-slate-200 mt-1 leading-relaxed">{aiBrief.executiveSummary}</p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-white/10">
                      <div>
                        <div className="text-[11px] font-semibold text-slate-400 mb-1">
                          Selection Rationale
                        </div>
                        <p className="text-slate-200 leading-relaxed">{aiBrief.selectionRationale}</p>
                      </div>
                      <div>
                        <div className="text-[11px] font-semibold text-slate-400 mb-1">
                          Toll Trade-off
                        </div>
                        <p className="text-slate-200 leading-relaxed">{aiBrief.tollTradeoffNote}</p>
                      </div>
                      <div>
                        <div className="text-[11px] font-semibold text-slate-400 mb-1">
                          Fuel Efficiency
                        </div>
                        <p className="text-slate-200 leading-relaxed">{aiBrief.fuelEfficiencyNote}</p>
                      </div>
                      {aiBrief.suggestedDepartureNote && (
                        <div>
                          <div className="text-[11px] font-semibold text-slate-400 mb-1">
                            Departure Timing
                          </div>
                          <p className="text-slate-200 leading-relaxed">
                            {aiBrief.suggestedDepartureNote}
                          </p>
                        </div>
                      )}
                    </div>

                    {aiBrief.windowRisks.length > 0 && (
                      <div className="pt-3 border-t border-white/10 space-y-2">
                        <div className="text-[11px] font-semibold text-slate-400">
                          Delivery Window Risks
                        </div>
                        <ul className="space-y-1.5">
                          {aiBrief.windowRisks.map((risk, idx) => (
                            <li key={`${risk.stopLabel}-${idx}`} className="flex items-start gap-2">
                              <StatusText status={risk.severity} />
                              <span className="text-slate-200">
                                <strong className="text-white">{risk.stopLabel}:</strong> {risk.detail}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {aiBrief.regionalAdvisories.length > 0 && (
                      <div className="pt-3 border-t border-white/10 space-y-1.5">
                        <div className="text-[11px] font-semibold text-slate-400">
                          Regional Dispatch Advisories
                        </div>
                        <ul className="list-disc pl-4 space-y-1 text-slate-300">
                          {aiBrief.regionalAdvisories.map((tip, idx) => (
                            <li key={idx}>{tip}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <p className="text-[11px] text-slate-400 pt-2 border-t border-white/10">
                      Estimates combine live Google Maps traffic with your vehicle fuel rate. Verify commercial axle restrictions, weighbridge rules, and live road conditions before departure.
                    </p>
                  </div>
                ) : null}
              </GlassCard>
            )}

            {/* Stop-by-stop itinerary table */}
            {activeCandidate ? (
              <GlassCard className="p-0 overflow-hidden">
                <div className="px-5 py-4 border-b border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-white font-display">
                      Stop-by-Stop Itinerary · {activeCandidate.metrics.label}
                    </h2>
                    <p className="text-xs font-mono-tabular text-slate-300 mt-0.5">
                      Total trip {formatDurationMinutes(activeCandidate.metrics.totalTripMinutes)} (
                      {formatDurationMinutes(activeCandidate.metrics.durationMinutes)} driving
                      {activeCandidate.metrics.totalServiceMinutes > 0
                        ? ` · ${activeCandidate.metrics.totalServiceMinutes} min dwell`
                        : ''}
                      {activeCandidate.metrics.totalWaitMinutes > 0
                        ? ` · ${activeCandidate.metrics.totalWaitMinutes} min early wait`
                        : ''}
                      )
                    </p>
                  </div>
                  <div className="text-xs font-mono-tabular text-slate-300">
                    Congestion fuel factor +{activeCandidate.metrics.congestionPenaltyPct}%
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-white/10 bg-white/[0.03] text-slate-300">
                        <th className="py-2.5 px-4 font-semibold">#</th>
                        <th className="py-2.5 px-4 font-semibold">Stop</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Leg</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Drive</th>
                        <th className="py-2.5 px-3 font-semibold">ETA</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Dwell</th>
                        <th className="py-2.5 px-3 font-semibold">ETD</th>
                        <th className="py-2.5 px-4 font-semibold">Window</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                      {activeCandidate.metrics.stops.map((stop, idx) => {
                        const isOrigin = idx === 0;
                        const isDest = idx === activeCandidate.metrics.stops.length - 1;
                        const reordered =
                          !isOrigin && !isDest && stop.inputOrder > 0 && stop.inputOrder !== idx;
                        return (
                          <tr key={`${stop.clientId}-${idx}`} className="hover:bg-white/[0.03]">
                            <td className="py-2.5 px-4 font-mono-tabular font-bold whitespace-nowrap">
                              <span
                                className={
                                  isOrigin
                                    ? 'text-emerald-400'
                                    : isDest
                                      ? 'text-rose-400'
                                      : 'text-sky-400'
                                }
                              >
                                {isOrigin ? 'O' : isDest ? 'D' : idx}
                              </span>
                            </td>
                            <td className="py-2.5 px-4">
                              <div className="font-medium text-white">
                                {stop.label}
                                {reordered && (
                                  <span className="text-[11px] font-normal text-slate-400 font-mono-tabular">
                                    {' '}(was #{stop.inputOrder})
                                  </span>
                                )}
                              </div>
                              {stop.priority !== 'NORMAL' && (
                                <div className="text-[11px] text-slate-400">{stop.priority} priority</div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-200 whitespace-nowrap">
                              {isOrigin ? '—' : `${stop.legDistanceKm.toFixed(1)} km`}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-200 whitespace-nowrap">
                              {isOrigin ? (
                                '—'
                              ) : (
                                <>
                                  {formatDurationMinutes(stop.legDurationMinutes)}
                                  {stop.legTrafficDelayMinutes >= 1 && (
                                    <span className="text-amber-300">
                                      {' '}(+{Math.round(stop.legTrafficDelayMinutes)}m)
                                    </span>
                                  )}
                                </>
                              )}
                            </td>
                            <td className="py-2.5 px-3 font-mono-tabular text-white whitespace-nowrap">
                              {formatTimeEat(stop.etaIso)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-300 whitespace-nowrap">
                              {stop.serviceMinutes > 0 ? `${stop.serviceMinutes}m` : '—'}
                            </td>
                            <td className="py-2.5 px-3 font-mono-tabular text-slate-300 whitespace-nowrap">
                              {isDest ? '—' : formatTimeEat(stop.etdIso)}
                            </td>
                            <td className="py-2.5 px-4 whitespace-nowrap">
                              {stop.windowStatus === 'NO_WINDOW' ? (
                                <span className="text-slate-400">Flexible</span>
                              ) : (
                                <div>
                                  <StatusText status={stop.windowStatus} />
                                  <div className="text-[11px] font-mono-tabular text-slate-400">
                                    {stop.windowStart || '—'}–{stop.windowEnd || '—'}
                                    {stop.windowStatus === 'LATE'
                                      ? ` (+${stop.windowDeltaMinutes}m)`
                                      : stop.windowStatus === 'EARLY'
                                        ? ` (-${Math.abs(stop.windowDeltaMinutes)}m)`
                                        : ''}
                                  </div>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {activeCandidate.metrics.warnings.length > 0 && (
                  <div className="px-5 py-3 border-t border-white/10 text-[11px] text-amber-200 bg-amber-500/5 space-y-0.5">
                    {activeCandidate.metrics.warnings.map((w, idx) => (
                      <div key={idx}>{w}</div>
                    ))}
                  </div>
                )}
              </GlassCard>
            ) : !aiBrief && !isAnalyzing ? (
              <GlassCard className="text-xs text-slate-300 flex items-start gap-3">
                <Compass className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-white">Ready to optimize</div>
                  <p className="mt-0.5 leading-relaxed">
                    Choose an origin and destination (or up to 10 intermediate delivery stops) using live place search or your saved organization hubs, then select <strong className="text-white">Optimize Route</strong> to compare live traffic sequences, fuel burn, and tolls.
                  </p>
                </div>
              </GlassCard>
            ) : null}
          </div>
        </div>
      )}

      {/* Delete confirmation modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title="Delete Saved Route Plan"
        description="This permanently removes the saved route template and its stop list."
      >
        <div className="space-y-4 text-xs text-slate-300">
          <p>
            Are you sure you want to delete <strong className="text-white">{deleteTarget?.title}</strong>?
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={deletePlanMutation.isPending}
              onClick={() => deleteTarget && deletePlanMutation.mutate(deleteTarget.id)}
            >
              {deletePlanMutation.isPending ? 'Deleting...' : 'Delete Plan'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Dispatch to Trip modal */}
      <Modal
        open={dispatchOpen}
        onOpenChange={setDispatchOpen}
        title="Create & Dispatch Trip"
        description="Converts this route plan and its ordered stops into a governed FleetCore trip visible in Trip Details and the Driver Portal."
        maxWidthClass="max-w-xl"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            dispatchMutation.mutate();
          }}
          className="space-y-4 text-xs"
        >
          <div className="pb-3 border-b border-white/10 text-slate-200">
            <div className="font-semibold text-white">
              {origin.label} → {effectiveDestLabel}
            </div>
            <div className="font-mono-tabular text-[11px] text-slate-400 mt-0.5">
              {effectiveDraftStops.length} ordered stops
              {activeCandidate
                ? ` · ${activeCandidate.metrics.distanceKm.toFixed(1)} km · est. ${formatMoney(activeCandidate.metrics.estimatedTotalCost, currency)}`
                : ''}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 p-1 bg-white/[0.05] border border-white/12 rounded-xl gap-1">
            <button
              type="button"
              onClick={() => setDispatchImmediately(false)}
              className={`py-2 px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                !dispatchImmediately
                  ? 'bg-white/15 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Submit as Trip Request
            </button>
            <button
              type="button"
              disabled={!canApprove}
              onClick={() => setDispatchImmediately(true)}
              className={`py-2 px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 ${
                dispatchImmediately
                  ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Approve &amp; Assign Immediately
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel>Vehicle {dispatchImmediately ? '*' : '(optional)'}</FieldLabel>
              <SelectInput
                required={dispatchImmediately}
                value={dispatchVehicleId}
                onChange={(e) => {
                  setDispatchVehicleId(e.target.value);
                  setOverrideConfirmed(false);
                }}
              >
                <option value="">Select vehicle...</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registrationNumber} · {v.status}
                  </option>
                ))}
              </SelectInput>
            </div>
            <div>
              <FieldLabel>Driver {dispatchImmediately ? '*' : '(optional)'}</FieldLabel>
              <SelectInput
                required={dispatchImmediately}
                value={dispatchDriverId}
                onChange={(e) => {
                  setDispatchDriverId(e.target.value);
                  setOverrideConfirmed(false);
                }}
              >
                <option value="">Select driver...</option>
                {drivers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.fullName} · {d.availabilityStatus}
                  </option>
                ))}
              </SelectInput>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel>Planned Departure (EAT)</FieldLabel>
              <Input
                type="datetime-local"
                required
                value={dispatchDepartureLocal}
                onChange={(e) => setDispatchDepartureLocal(e.target.value)}
                className="font-mono-tabular"
              />
            </div>
            <div>
              <FieldLabel>Planned Arrival (EAT)</FieldLabel>
              <Input
                type="datetime-local"
                required
                value={dispatchArrivalLocal}
                onChange={(e) => setDispatchArrivalLocal(e.target.value)}
                className="font-mono-tabular"
              />
            </div>
          </div>

          <div>
            <FieldLabel>Trip Purpose</FieldLabel>
            <Input
              required
              minLength={3}
              maxLength={240}
              value={dispatchPurpose}
              onChange={(e) => setDispatchPurpose(e.target.value)}
            />
          </div>

          <div>
            <FieldLabel>Cargo / Passengers (optional)</FieldLabel>
            <Input
              maxLength={160}
              value={dispatchCargo}
              onChange={(e) => setDispatchCargo(e.target.value)}
              placeholder="e.g. 4.2T retail distribution pallets"
            />
          </div>

          {dispatchImmediately &&
            (dispatchVehicleId || dispatchDriverId) &&
            dispatchCompliance.requiresOverride && (
              <div
                className={`rounded-xl p-3.5 space-y-2.5 border ${
                  dispatchCompliance.hasExpiredDocuments
                    ? 'bg-rose-500/10 border-rose-400/35'
                    : 'bg-amber-500/10 border-amber-400/30'
                }`}
              >
                <div
                  className={`flex items-start gap-2 font-semibold ${
                    dispatchCompliance.hasExpiredDocuments ? 'text-rose-300' : 'text-amber-300'
                  }`}
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <div>
                      {dispatchCompliance.hasExpiredDocuments
                        ? 'Expired Compliance Document — Logged Override Required'
                        : 'Dispatch Compliance Warning'}
                    </div>
                    <ul className="list-disc pl-4 mt-1 font-normal space-y-0.5 text-slate-200">
                      {dispatchCompliance.warnings.map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  </div>
                </div>
                <label className="flex items-start gap-2 cursor-pointer text-slate-200 select-none">
                  <input
                    type="checkbox"
                    checked={overrideConfirmed}
                    onChange={(e) => setOverrideConfirmed(e.target.checked)}
                    className="h-4 w-4 mt-0.5 rounded border-white/25 bg-slate-900 accent-rose-500"
                  />
                  <span>
                    I confirm a manager override to dispatch this assignment (logged to audit trail).
                  </span>
                </label>
                <Input
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  required={dispatchCompliance.hasExpiredDocuments}
                  maxLength={300}
                  placeholder={
                    dispatchCompliance.hasExpiredDocuments
                      ? `Required reason (min ${COMPLIANCE_OVERRIDE_MIN_REASON_LENGTH} chars)...`
                      : 'Optional override note...'
                  }
                />
              </div>
            )}

          <div className="pt-2 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDispatchOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="emerald"
              disabled={
                dispatchMutation.isPending ||
                dispatchPurpose.trim().length < 3 ||
                (dispatchImmediately && (!dispatchVehicleId || !dispatchDriverId)) ||
                (dispatchImmediately && dispatchCompliance.requiresOverride && !overrideConfirmed) ||
                needsOverrideReason
              }
            >
              {dispatchMutation.isPending
                ? 'Creating trip...'
                : dispatchImmediately
                  ? 'Approve & Assign Trip'
                  : 'Create Trip Request'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function RouteOptimizerPage() {
  if (!MAPS_API_KEY) {
    return <RouteOptimizerWorkspace mapsEnabled={false} />;
  }
  return (
    <APIProvider
      apiKey={MAPS_API_KEY}
      language="en"
      region="KE"
      libraries={MAPS_LIBRARIES}
    >
      <RouteOptimizerWorkspace mapsEnabled={true} />
    </APIProvider>
  );
}
