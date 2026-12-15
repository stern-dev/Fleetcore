import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  Fuel,
  Gauge,
  Pause,
  Play,
  Radio,
  RotateCcw,
  StepForward,
  Terminal,
  Truck,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../context/AuthContext.tsx';
import {
  buildSampleFrameForRule,
  decodeCustomCanFrames,
  type CanPidMappingRule,
} from '../shared/canPidMappings.ts';
import {
  EAST_AFRICAN_TRUCK_PACKS,
  buildTelemetryDeltaSeries,
  type CanSignalStreamPoint,
  type RawCanSignalInputPoint,
} from '../shared/canPidProfiles.ts';
import type { TelematicsSampleRecord } from './TelematicsComponents.tsx';
import { Button, FieldLabel, GlassCard, SelectInput } from './ui/primitives.tsx';

interface FleetVehicleOption {
  id: string;
  registrationNumber: string;
  make: string;
  model: string;
  currentOdometerKm: number;
  lastFuelRateLph?: string | number | null;
  lastTelematicsAt?: string | null;
  lastTelematicsSource?: string | null;
}

export interface ExternalVisualizerSeed {
  label: string;
  packId?: string;
  rules?: CanPidMappingRule[];
  nonce: number;
}

interface CanSignalVisualizerProps {
  activeOrgRules: CanPidMappingRule[];
  externalSeed?: ExternalVisualizerSeed | null;
}

const DEFAULT_FALLBACK_FUEL_RULE: CanPidMappingRule = {
  id: 'sim-fallback-fuel',
  name: 'SAE J1939 Engine Fuel Rate (PGN 65266 / SPN 183)',
  manufacturer: 'GENERIC_J1939',
  protocolMode: 'J1939_PGN',
  matchIdentifier: 'FEF2',
  targetMetric: 'fuelRateLph',
  j1939Pgn: 65266,
  j1939Spn: 183,
  startByte: 0,
  byteLength: 2,
  endianness: 'LITTLE_ENDIAN',
  bitMaskHex: null,
  bitShift: 0,
  signed: false,
  scale: 0.05,
  offset: 0,
  minValid: 0,
  maxValid: 250,
  sampleFrameHex: '18FEF200#4001FFFFFFFFFFFF',
  isActive: true,
};

const DEFAULT_FALLBACK_ODO_RULE: CanPidMappingRule = {
  id: 'sim-fallback-odo',
  name: 'SAE J1939 High-Res Odometer (PGN 65217 / SPN 917)',
  manufacturer: 'GENERIC_J1939',
  protocolMode: 'J1939_PGN',
  matchIdentifier: 'FEC1',
  targetMetric: 'odometerKm',
  j1939Pgn: 65217,
  j1939Spn: 917,
  startByte: 0,
  byteLength: 4,
  endianness: 'LITTLE_ENDIAN',
  bitMaskHex: null,
  bitShift: 0,
  signed: false,
  scale: 0.005,
  offset: 0,
  minValid: 0,
  maxValid: 5000000,
  sampleFrameHex: '18FEC100#80D02B02FFFFFFFF',
  isActive: true,
};

function decodeHexBurstToRawPoint(params: {
  rawLines: string[];
  rules: CanPidMappingRule[];
  timestamp: Date;
  source: 'SIMULATOR' | 'LIVE_VEHICLE';
}): RawCanSignalInputPoint {
  const decoded = decodeCustomCanFrames(params.rawLines, params.rules);
  let fuelRateLph: number | null = decoded.metrics.fuelRateLph ?? null;
  let odometerKm: number | null = decoded.metrics.odometerKm ?? null;
  const matchedNames = new Set<string>();

  for (const step of decoded.steps) {
    if (step.status !== 'DECODED') continue;
    matchedNames.add(step.ruleName);
    if (step.targetMetric === 'fuelRateLph' && step.scaledValue !== null) {
      fuelRateLph = step.scaledValue;
    } else if (step.targetMetric === 'odometerKm' && step.scaledValue !== null) {
      // Preserve sub-kilometer precision (e.g. 0.005 km/bit on PGN 65217 or 0.125 km/bit on PGN 65248)
      odometerKm = step.scaledValue;
    }
  }

  return {
    timestampLabel: params.timestamp.toLocaleTimeString('en-KE', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }),
    recordedAt: params.timestamp.toISOString(),
    fuelRateLph,
    odometerKm,
    fuelLevelPct: decoded.metrics.fuelLevelPct ?? null,
    speedKmh: decoded.metrics.speedKmh ?? null,
    rawFrameHex: params.rawLines.join(' | '),
    matchedRuleNames: Array.from(matchedNames),
    source: params.source,
  };
}

function SignalChartTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: CanSignalStreamPoint }>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0].payload;
  return (
    <div className="p-3 rounded-xl bg-[#0A1324]/95 border border-white/18 shadow-2xl text-xs space-y-1.5 max-w-xs">
      <div className="flex items-center justify-between gap-4 border-b border-white/10 pb-1">
        <span className="font-semibold text-white font-mono-tabular">{pt.timestampLabel}</span>
        <span className="text-[11px] text-slate-400">
          {pt.source === 'SIMULATOR' ? 'Hex Simulator' : 'Live Vehicle'}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono-tabular">
        <span className="text-slate-400">Fuel Rate:</span>
        <span className="text-amber-300 font-semibold text-right">
          {pt.fuelRateLph !== null ? `${pt.fuelRateLph.toFixed(2)} L/h` : '--'}
        </span>
        <span className="text-slate-400">Odometer Δ:</span>
        <span className="text-sky-300 font-semibold text-right">+{pt.odometerDeltaKm.toFixed(3)} km</span>
        <span className="text-slate-400">Odometer:</span>
        <span className="text-slate-200 text-right">
          {pt.odometerKm !== null ? `${pt.odometerKm.toLocaleString(undefined, { maximumFractionDigits: 3 })} km` : '--'}
        </span>
      </div>
      {pt.rawFrameHex && (
        <div className="pt-1 border-t border-white/10">
          <div className="text-[10px] text-slate-400">Raw CAN Hex Input</div>
          <code className="font-mono-tabular text-[11px] text-emerald-300 break-all">{pt.rawFrameHex}</code>
        </div>
      )}
      {pt.matchedRuleNames.length > 0 && (
        <div className="text-[10px] text-slate-300 truncate">
          Rules: {pt.matchedRuleNames.join(' · ')}
        </div>
      )}
    </div>
  );
}

export function CanSignalVisualizer({ activeOrgRules, externalSeed }: CanSignalVisualizerProps) {
  const { activeOrg, apiFetch } = useAuth();
  const [streamSource, setStreamSource] = useState<'SIMULATOR' | 'LIVE_VEHICLE'>('SIMULATOR');
  const [selectedRuleSource, setSelectedRuleSource] = useState<string>('ORG_ACTIVE');
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [tickMs, setTickMs] = useState<number>(1500);
  const [customStreamText, setCustomStreamText] = useState<string>('');
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('');
  const [simRawPoints, setSimRawPoints] = useState<RawCanSignalInputPoint[]>([]);

  const simStateRef = useRef<{ tick: number; odometerKm: number }>({
    tick: 0,
    odometerKm: 184210.0,
  });

  // Load fleet vehicles for Live Vehicle Stream mode
  const fleetQuery = useQuery({
    queryKey: ['telematics-fleet', activeOrg?.id],
    queryFn: () =>
      apiFetch<{
        vehicles: FleetVehicleOption[];
      }>('/telematics/fleet'),
    enabled: Boolean(activeOrg?.id),
  });

  const fleetVehicles = fleetQuery.data?.vehicles ?? [];

  useEffect(() => {
    if (!selectedVehicleId && fleetVehicles.length > 0) {
      const streamingFirst = fleetVehicles.find((v) => Boolean(v.lastTelematicsAt)) || fleetVehicles[0];
      setSelectedVehicleId(streamingFirst.id);
    }
  }, [fleetVehicles, selectedVehicleId]);

  // Load selected vehicle's recent CAN samples when in LIVE_VEHICLE mode
  const vehicleSamplesQuery = useQuery({
    queryKey: ['telematics-vehicle', selectedVehicleId, activeOrg?.id],
    queryFn: () =>
      apiFetch<{
        samples: TelematicsSampleRecord[];
      }>(`/telematics/vehicles/${selectedVehicleId}`),
    enabled: Boolean(activeOrg?.id && selectedVehicleId && streamSource === 'LIVE_VEHICLE'),
    refetchInterval: streamSource === 'LIVE_VEHICLE' ? 5000 : false,
  });

  const simulationRules = useMemo<CanPidMappingRule[]>(() => {
    if (selectedRuleSource === 'ORG_ACTIVE') {
      const active = activeOrgRules.filter((r) => r.isActive);
      if (active.length > 0) return active;
      return [DEFAULT_FALLBACK_FUEL_RULE, DEFAULT_FALLBACK_ODO_RULE];
    }
    const pack = EAST_AFRICAN_TRUCK_PACKS.find((p) => p.id === selectedRuleSource);
    if (!pack) {
      return [DEFAULT_FALLBACK_FUEL_RULE, DEFAULT_FALLBACK_ODO_RULE];
    }
    return pack.rules.map((r, idx) => ({
      id: `${pack.id}-rule-${idx}`,
      ...r,
    }));
  }, [selectedRuleSource, activeOrgRules]);

  const generateNextSimPoint = useCallback(
    (rules: CanPidMappingRule[]): RawCanSignalInputPoint => {
      const state = simStateRef.current;
      state.tick += 1;

      const fuelRule =
        rules.find((r) => r.isActive && r.targetMetric === 'fuelRateLph') || DEFAULT_FALLBACK_FUEL_RULE;
      const odoRule =
        rules.find((r) => r.isActive && r.targetMetric === 'odometerKm') || DEFAULT_FALLBACK_ODO_RULE;
      const levelRule = rules.find((r) => r.isActive && r.targetMetric === 'fuelLevelPct');

      // Realistic highway + escarpment fuel burn wave (13.5 to 33.5 L/h)
      const gradeWave = Math.sin(state.tick * 0.48) * 6.4 + Math.cos(state.tick * 0.23) * 3.1;
      const targetFuelRate = Math.max(
        fuelRule.minValid ?? 2,
        Math.min(fuelRule.maxValid ?? 180, Number((21.8 + gradeWave).toFixed(2)))
      );

      // Odometer increment proportional to speed / grade (faster on flat, slower climbing)
      const stepKm = Number((0.18 + Math.max(0, 1 - Math.abs(gradeWave) / 14) * 0.22).toFixed(3));
      state.odometerKm = Number((state.odometerKm + stepKm).toFixed(3));

      const rawFrames: string[] = [
        buildSampleFrameForRule(fuelRule, targetFuelRate),
        buildSampleFrameForRule(odoRule, state.odometerKm),
      ];
      if (levelRule) {
        const pct = Math.max(15, 78 - state.tick * 0.15);
        rawFrames.push(buildSampleFrameForRule(levelRule, pct));
      }

      const simRules = [
        fuelRule,
        odoRule,
        ...(levelRule ? [levelRule] : []),
        ...rules.filter((r) => r.id !== fuelRule.id && r.id !== odoRule.id && r.id !== levelRule?.id),
      ];

      return decodeHexBurstToRawPoint({
        rawLines: rawFrames,
        rules: simRules,
        timestamp: new Date(Date.now() + state.tick * 1000),
        source: 'SIMULATOR',
      });
    },
    []
  );

  // Seed initial 8 points when simulation rules change or on mount
  const resetAndSeedSimulator = useCallback(
    (rules: CanPidMappingRule[]) => {
      simStateRef.current = { tick: 0, odometerKm: 184210.0 };
      const initial: RawCanSignalInputPoint[] = [];
      for (let i = 0; i < 8; i++) {
        initial.push(generateNextSimPoint(rules));
      }
      setSimRawPoints(initial);
    },
    [generateNextSimPoint]
  );

  useEffect(() => {
    resetAndSeedSimulator(simulationRules);
  }, [selectedRuleSource, resetAndSeedSimulator]);

  // Apply external seed when user clicks "Play in Visualizer" on an East African truck pack
  useEffect(() => {
    if (!externalSeed) return;
    setStreamSource('SIMULATOR');
    if (externalSeed.packId) {
      setSelectedRuleSource(externalSeed.packId);
    }
    setIsPlaying(true);
    toast.success(`Loaded "${externalSeed.label}" into live signal visualizer`);
  }, [externalSeed]);

  // Live interval ticking when Simulator is playing
  useEffect(() => {
    if (streamSource !== 'SIMULATOR' || !isPlaying) return;
    const timer = window.setInterval(() => {
      setSimRawPoints((prev) => {
        const next = generateNextSimPoint(simulationRules);
        return [...prev.slice(-23), next];
      });
    }, tickMs);
    return () => window.clearInterval(timer);
  }, [streamSource, isPlaying, tickMs, simulationRules, generateNextSimPoint]);

  const handleDecodeCustomHexStream = () => {
    const lines = customStreamText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      toast.error('Paste one or more CAN hex frame lines (one burst per line) to plot');
      return;
    }
    setIsPlaying(false);
    const baseTime = Date.now();
    const decodedPoints: RawCanSignalInputPoint[] = lines.map((line, idx) => {
      const burstFrames = line
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean);
      return decodeHexBurstToRawPoint({
        rawLines: burstFrames,
        rules: simulationRules,
        timestamp: new Date(baseTime + idx * 1000),
        source: 'SIMULATOR',
      });
    });

    setSimRawPoints(decodedPoints.slice(-24));
    const matchedTotal = decodedPoints.filter(
      (p) => p.fuelRateLph !== null || p.odometerKm !== null
    ).length;
    if (matchedTotal === 0) {
      toast.warning('Parsed hex frames, but none matched active fuel or odometer rules in this profile');
    } else {
      toast.success(`Plotted ${matchedTotal} decoded CAN hex bursts on the curve`);
    }
  };

  const chartPoints = useMemo<CanSignalStreamPoint[]>(() => {
    if (streamSource === 'SIMULATOR') {
      return buildTelemetryDeltaSeries(simRawPoints);
    }
    const samples = vehicleSamplesQuery.data?.samples ?? [];
    const liveInputs: RawCanSignalInputPoint[] = samples.map((s) => ({
      timestampLabel: new Date(s.recordedAt).toLocaleTimeString('en-KE', {
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
      recordedAt: s.recordedAt,
      fuelRateLph: s.fuelRateLph !== null ? Number(s.fuelRateLph) : null,
      odometerKm: s.odometerKm !== null ? Number(s.odometerKm) : null,
      fuelLevelPct: s.fuelLevelPct !== null ? Number(s.fuelLevelPct) : null,
      speedKmh: s.speedKmh !== null ? Number(s.speedKmh) : null,
      rawFrameHex: s.rawFrameHex || '(Gateway scalar payload)',
      matchedRuleNames: [s.source.replace(/_/g, ' ')],
      source: 'LIVE_VEHICLE',
    }));
    return buildTelemetryDeltaSeries(liveInputs);
  }, [streamSource, simRawPoints, vehicleSamplesQuery.data?.samples]);

  const metricsSummary = useMemo(() => {
    if (chartPoints.length === 0) {
      return {
        latestFuelLph: null as number | null,
        avgFuelLph: null as number | null,
        totalOdoDeltaKm: 0,
        latestOdoKm: null as number | null,
      };
    }
    const fuelValues = chartPoints
      .map((p) => p.fuelRateLph)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const latestFuelLph = fuelValues.length > 0 ? fuelValues[fuelValues.length - 1] : null;
    const avgFuelLph =
      fuelValues.length > 0
        ? Number((fuelValues.reduce((acc, v) => acc + v, 0) / fuelValues.length).toFixed(2))
        : null;
    const totalOdoDeltaKm = Number(
      chartPoints.reduce((acc, p) => acc + p.odometerDeltaKm, 0).toFixed(3)
    );
    const odoValues = chartPoints
      .map((p) => p.odometerKm)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const latestOdoKm = odoValues.length > 0 ? odoValues[odoValues.length - 1] : null;
    return { latestFuelLph, avgFuelLph, totalOdoDeltaKm, latestOdoKm };
  }, [chartPoints]);

  const recentTraceRows = useMemo(() => [...chartPoints].reverse().slice(0, 10), [chartPoints]);

  return (
    <GlassCard className="space-y-4">
      {/* Header & Source Toggle */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-white/10">
        <div className="flex items-start gap-2.5">
          <Activity className="w-4 h-4 text-amber-400 mt-1 shrink-0" />
          <div>
            <h2 className="text-base font-bold text-white">
              Real-Time J1939 Fuel Rate &amp; Odometer Delta Visualizer
            </h2>
            <p className="text-xs text-slate-400">
              Plots decoded fuel consumption (<span className="text-amber-300">L/h</span>) and distance delta (
              <span className="text-sky-300">km</span>) curves synchronized with raw hex CAN streams
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 p-1 bg-white/[0.05] border border-white/12 rounded-lg text-xs">
          {[
            { id: 'SIMULATOR', label: 'Interactive Hex Simulator' },
            { id: 'LIVE_VEHICLE', label: 'Live Vehicle Stream' },
          ].map((mode) => (
            <button
              key={mode.id}
              type="button"
              onClick={() => setStreamSource(mode.id as 'SIMULATOR' | 'LIVE_VEHICLE')}
              className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                streamSource === mode.id
                  ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {mode.label}
            </button>
          ))}
        </div>
      </div>

      {/* Controls Bar */}
      {streamSource === 'SIMULATOR' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
          <div className="lg:col-span-5">
            <FieldLabel>Decoder Profile / Truck Pack</FieldLabel>
            <SelectInput
              value={selectedRuleSource}
              onChange={(e) => setSelectedRuleSource(e.target.value)}
              className="h-9 text-xs"
            >
              <option value="ORG_ACTIVE">
                Active Organization Rules ({activeOrgRules.filter((r) => r.isActive).length})
              </option>
              {EAST_AFRICAN_TRUCK_PACKS.map((pack) => (
                <option key={pack.id} value={pack.id}>
                  {pack.truckFamily} ({pack.rules.length} rules)
                </option>
              ))}
            </SelectInput>
          </div>

          <div className="lg:col-span-2">
            <FieldLabel>Stream Cadence</FieldLabel>
            <SelectInput
              value={String(tickMs)}
              onChange={(e) => setTickMs(Number(e.target.value))}
              className="h-9 text-xs font-mono-tabular"
            >
              <option value="1000">1.0s / burst</option>
              <option value="1500">1.5s / burst</option>
              <option value="3000">3.0s / burst</option>
            </SelectInput>
          </div>

          <div className="lg:col-span-5 flex flex-wrap items-center justify-end gap-2">
            <Button
              size="sm"
              variant={isPlaying ? 'outline' : 'emerald'}
              onClick={() => setIsPlaying((p) => !p)}
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{isPlaying ? 'Pause Stream' : 'Resume Stream'}</span>
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setIsPlaying(false);
                setSimRawPoints((prev) => [...prev.slice(-23), generateNextSimPoint(simulationRules)]);
              }}
            >
              <StepForward className="w-3.5 h-3.5" />
              <span>Step Burst</span>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => resetAndSeedSimulator(simulationRules)}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
          <div className="lg:col-span-6">
            <FieldLabel>Fleet Vehicle Stream</FieldLabel>
            <SelectInput
              value={selectedVehicleId}
              onChange={(e) => setSelectedVehicleId(e.target.value)}
              className="h-9 text-xs"
            >
              {fleetVehicles.length === 0 ? (
                <option value="">No vehicles registered</option>
              ) : (
                fleetVehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registrationNumber} · {v.make} {v.model}
                    {v.lastTelematicsAt ? ' (Live Stream)' : ' (No Recent Frames)'}
                  </option>
                ))
              )}
            </SelectInput>
          </div>

          <div className="lg:col-span-6 flex flex-wrap items-center justify-between lg:justify-end gap-3 text-xs text-slate-300">
            <span className="inline-flex items-center gap-1.5 font-mono-tabular">
              <Radio className="w-3.5 h-3.5 text-emerald-400" />
              <span>Auto-refreshing every 5s + WebSocket live frames</span>
            </span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void vehicleSamplesQuery.refetch()}
              disabled={vehicleSamplesQuery.isFetching}
            >
              <Truck className="w-3.5 h-3.5" />
              <span>{vehicleSamplesQuery.isFetching ? 'Syncing...' : 'Refresh Vehicle'}</span>
            </Button>
          </div>
        </div>
      )}

      {/* Unboxed Tabular Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 py-2 px-3 rounded-xl bg-slate-950/60 border border-white/10 text-xs font-mono-tabular">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="inline-flex items-center gap-1.5 text-amber-300">
            <Fuel className="w-3.5 h-3.5" />
            <span>Latest Fuel: {metricsSummary.latestFuelLph !== null ? `${metricsSummary.latestFuelLph} L/h` : '--'}</span>
          </span>
          <span className="text-slate-500">·</span>
          <span className="text-slate-300">
            Window Avg: {metricsSummary.avgFuelLph !== null ? `${metricsSummary.avgFuelLph} L/h` : '--'}
          </span>
          <span className="text-slate-500">·</span>
          <span className="inline-flex items-center gap-1.5 text-sky-300">
            <Gauge className="w-3.5 h-3.5" />
            <span>Window Odometer Δ: +{metricsSummary.totalOdoDeltaKm.toFixed(3)} km</span>
          </span>
          {metricsSummary.latestOdoKm !== null && (
            <>
              <span className="text-slate-500">·</span>
              <span className="text-slate-300">
                Current Odometer:{' '}
                {metricsSummary.latestOdoKm.toLocaleString(undefined, { maximumFractionDigits: 3 })} km
              </span>
            </>
          )}
        </div>
        <div className="text-slate-400">{chartPoints.length} frames plotted</div>
      </div>

      {/* Main Chart + Synchronized Hex Trace Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        <div className="xl:col-span-7 p-3 rounded-xl bg-slate-950/70 border border-white/10 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] mb-2">
            <span className="font-semibold text-slate-200">
              Fuel Rate (L/h) vs Odometer Delta (km)
            </span>
            <div className="flex items-center gap-3 font-mono-tabular">
              <span className="inline-flex items-center gap-1.5 text-amber-300">
                <span className="w-2.5 h-0.5 bg-amber-400 inline-block" /> Fuel Rate (L/h)
              </span>
              <span className="inline-flex items-center gap-1.5 text-sky-300">
                <span className="w-2.5 h-0.5 bg-sky-400 inline-block" /> Odometer Δ (km)
              </span>
            </div>
          </div>

          {chartPoints.length === 0 ? (
            <div className="flex-1 min-h-[260px] flex items-center justify-center text-xs text-slate-400 text-center px-6">
              {streamSource === 'LIVE_VEHICLE'
                ? 'No live CAN samples recorded for this vehicle yet. Ingest frames via Hardware Gateways, ELM327, or switch to Interactive Hex Simulator.'
                : 'Click Step Burst or Resume Stream to emit and plot decoded CAN frames.'}
            </div>
          ) : (
            <div className="h-[270px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartPoints} margin={{ top: 8, right: 10, left: -12, bottom: 0 }}>
                  <defs>
                    <linearGradient id="fuelRateFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#F59E0B" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#F59E0B" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" />
                  <XAxis
                    dataKey="timestampLabel"
                    tick={{ fill: '#94A3B8', fontSize: 10 }}
                    axisLine={{ stroke: 'rgba(255,255,255,0.12)' }}
                    tickLine={false}
                    minTickGap={16}
                  />
                  <YAxis
                    yAxisId="fuel"
                    tick={{ fill: '#FCD34D', fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                    width={44}
                    unit=" L"
                  />
                  <YAxis
                    yAxisId="odo"
                    orientation="right"
                    tick={{ fill: '#7DD3FC', fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                    width={48}
                    tickFormatter={(val: number) => `+${Number(val).toFixed(2)}`}
                  />
                  <Tooltip content={<SignalChartTooltip />} />
                  <Area
                    yAxisId="fuel"
                    type="monotone"
                    dataKey="fuelRateLph"
                    name="Fuel Rate (L/h)"
                    stroke="#F59E0B"
                    strokeWidth={2}
                    fill="url(#fuelRateFill)"
                    connectNulls
                    isAnimationActive={false}
                  />
                  <Line
                    yAxisId="odo"
                    type="monotone"
                    dataKey="odometerDeltaKm"
                    name="Odometer Δ (km)"
                    stroke="#38BDF8"
                    strokeWidth={2}
                    dot={{ r: 2.5, fill: '#38BDF8', strokeWidth: 0 }}
                    activeDot={{ r: 4, fill: '#38BDF8' }}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Synchronized Raw Hex Input -> Decoded Trace */}
        <div className="xl:col-span-5 p-3 rounded-xl bg-slate-950/70 border border-white/10 flex flex-col space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-200 flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5 text-emerald-400" />
              <span>Raw Hex Input Trace</span>
            </span>
            <span className="font-mono-tabular text-[11px] text-slate-400">Latest {recentTraceRows.length}</span>
          </div>

          <div className="flex-1 max-h-[268px] overflow-y-auto divide-y divide-white/10 pr-1">
            {recentTraceRows.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">
                Waiting for raw CAN frames...
              </div>
            ) : (
              recentTraceRows.map((row) => (
                <div key={`${row.seq}-${row.recordedAt}`} className="py-2 space-y-1 text-[11px] font-mono-tabular">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">{row.timestampLabel}</span>
                    <div className="flex items-center gap-2">
                      <span className="text-amber-300">
                        {row.fuelRateLph !== null ? `${row.fuelRateLph.toFixed(2)} L/h` : '--'}
                      </span>
                      <span className="text-slate-600">·</span>
                      <span className="text-sky-300">+{row.odometerDeltaKm.toFixed(3)} km</span>
                    </div>
                  </div>
                  <div className="text-emerald-300 truncate" title={row.rawFrameHex}>
                    {row.rawFrameHex}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Optional Custom Hex Stream Batch Decoder in Simulator Mode */}
      {streamSource === 'SIMULATOR' && (
        <div className="pt-2 border-t border-white/10 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <FieldLabel>Custom Hex Stream Replay (one burst per line, separate multiple frames with |)</FieldLabel>
            <button
              type="button"
              className="text-[11px] font-mono-tabular text-emerald-300 hover:underline cursor-pointer"
              onClick={() => {
                setCustomStreamText(
                  [
                    '18FEF200#4001FFFFFFFFFFFF | 18FEC100#80D02B02FFFFFFFF',
                    '18FEF200#9001FFFFFFFFFFFF | 18FEC100#A8D02B02FFFFFFFF',
                    '18FEF200#E001FFFFFFFFFFFF | 18FEC100#E0D02B02FFFFFFFF',
                    '18FEF200#2002FFFFFFFFFFFF | 18FEC100#18D12B02FFFFFFFF',
                  ].join('\n')
                );
              }}
            >
              Load Sample 4-Burst Sequence
            </button>
          </div>
          <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
            <textarea
              rows={2}
              value={customStreamText}
              onChange={(e) => setCustomStreamText(e.target.value)}
              placeholder="18FEF200#4001FFFFFFFFFFFF | 18FEC100#80D02B02FFFFFFFF&#10;18FEF200#9001FFFFFFFFFFFF | 18FEC100#A8D02B02FFFFFFFF"
              className="flex-1 rounded-lg border border-white/15 bg-slate-950/65 px-3 py-2 text-xs font-mono-tabular text-slate-100 placeholder:text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
            />
            <Button size="sm" variant="emerald" onClick={handleDecodeCustomHexStream}>
              <Play className="w-3.5 h-3.5" />
              <span>Plot Hex Stream</span>
            </Button>
          </div>
        </div>
      )}
    </GlassCard>
  );
}
