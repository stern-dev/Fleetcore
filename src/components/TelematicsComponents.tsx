import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import {
  Activity,
  AlertTriangle,
  BatteryCharging,
  Bluetooth,
  CheckCircle2,
  Cpu,
  Flame,
  Fuel,
  Gauge,
  RefreshCw,
  Terminal,
  Thermometer,
  Usb,
  Wrench,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useOfflineSync } from '../context/OfflineSyncContext.tsx';
import {
  Elm327AdapterSession,
  enqueueOfflineTelematicsFrame,
  getBrowserObdCapabilities,
  readOfflineTelematicsQueue,
  removeOfflineTelematicsFrames,
} from '../lib/elm327.ts';
import { invalidateFleetOdometerQueries } from '../lib/fleetSync.ts';
import { isOfflineNetworkError } from '../shared/offlineSync.ts';
import type { CanPidMappingRule } from '../shared/canPidMappings.ts';
import type { NormalizedTelemetry } from '../shared/obd2.ts';
import { Button, FieldLabel, GlassCard, Input, SelectInput, StatusText } from './ui/primitives.tsx';

export interface TelematicsSampleRecord {
  id: string;
  vehicleId: string;
  source: string;
  rpm: number;
  speedKmh: string | number;
  coolantTempC: string | number | null;
  intakeTempC: string | number | null;
  engineLoadPct: string | number | null;
  throttlePct: string | number | null;
  mafGramsPerSec: string | number | null;
  fuelRateLph: string | number | null;
  instantKmPerL: string | number | null;
  fuelLevelPct: string | number | null;
  batteryVoltage: string | number | null;
  odometerKm: number | null;
  milOn: boolean;
  activeDtcsJson: string[];
  rawFrameHex: string | null;
  recordedAt: string;
}

export interface TelematicsAlertRecord {
  id: string;
  vehicleId: string;
  vehicleReg?: string;
  vehicleModel?: string;
  alertType: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL' | string;
  dtcCode: string | null;
  title: string;
  description: string;
  metricValue: string | null;
  source: string;
  status: 'ACTIVE' | 'ACKNOWLEDGED' | 'WORK_ORDER_CREATED' | 'RESOLVED' | string;
  maintenanceRecordId: string | null;
  maintenanceTitle?: string | null;
  maintenanceStatus?: string | null;
  createdAt: string;
}

export interface TelemetryVehicleSnapshot {
  id: string;
  registrationNumber?: string;
  make?: string;
  model?: string;
  fuelType?: string | null;
  currentOdometerKm?: number;
  lastSpeedKmh?: string | number | null;
  lastRpm?: number | null;
  lastCoolantTempC?: string | number | null;
  lastFuelLevelPct?: string | number | null;
  lastFuelRateLph?: string | number | null;
  lastInstantKmPerL?: string | number | null;
  lastBatteryVoltage?: string | number | null;
  lastEngineLoadPct?: string | number | null;
  lastTelematicsSource?: string | null;
  lastTelematicsAt?: string | null;
  activeDtcCount?: number;
}

const CHART_TOOLTIP_STYLE = {
  backgroundColor: 'rgba(10, 19, 36, 0.94)',
  borderColor: 'rgba(255, 255, 255, 0.16)',
  borderRadius: '10px',
  color: '#F8FAFC',
  fontSize: '12px',
  boxShadow: '0 16px 32px rgba(0, 0, 0, 0.5)',
};

export function CanTelemetryGaugesGrid({
  vehicle,
  latestSample,
}: {
  vehicle: TelemetryVehicleSnapshot | null;
  latestSample?: TelematicsSampleRecord | null;
}) {
  const rpm = latestSample?.rpm ?? vehicle?.lastRpm ?? null;
  const fuelRate =
    latestSample?.fuelRateLph !== undefined && latestSample?.fuelRateLph !== null
      ? Number(latestSample.fuelRateLph)
      : vehicle?.lastFuelRateLph !== undefined && vehicle?.lastFuelRateLph !== null
        ? Number(vehicle.lastFuelRateLph)
        : null;
  const instantEconomy =
    latestSample?.instantKmPerL !== undefined && latestSample?.instantKmPerL !== null
      ? Number(latestSample.instantKmPerL)
      : vehicle?.lastInstantKmPerL !== undefined && vehicle?.lastInstantKmPerL !== null
        ? Number(vehicle.lastInstantKmPerL)
        : null;
  const coolant =
    latestSample?.coolantTempC !== undefined && latestSample?.coolantTempC !== null
      ? Number(latestSample.coolantTempC)
      : vehicle?.lastCoolantTempC !== undefined && vehicle?.lastCoolantTempC !== null
        ? Number(vehicle.lastCoolantTempC)
        : null;
  const voltage =
    latestSample?.batteryVoltage !== undefined && latestSample?.batteryVoltage !== null
      ? Number(latestSample.batteryVoltage)
      : vehicle?.lastBatteryVoltage !== undefined && vehicle?.lastBatteryVoltage !== null
        ? Number(vehicle.lastBatteryVoltage)
        : null;
  const engineLoad =
    latestSample?.engineLoadPct !== undefined && latestSample?.engineLoadPct !== null
      ? Number(latestSample.engineLoadPct)
      : vehicle?.lastEngineLoadPct !== undefined && vehicle?.lastEngineLoadPct !== null
        ? Number(vehicle.lastEngineLoadPct)
        : null;
  const fuelLevel =
    latestSample?.fuelLevelPct !== undefined && latestSample?.fuelLevelPct !== null
      ? Number(latestSample.fuelLevelPct)
      : vehicle?.lastFuelLevelPct !== undefined && vehicle?.lastFuelLevelPct !== null
        ? Number(vehicle.lastFuelLevelPct)
        : null;

  const coolantState =
    coolant === null
      ? 'No readout'
      : coolant >= 108
        ? 'Critical Overheat'
        : coolant >= 101
          ? 'Elevated'
          : 'Nominal';
  const coolantTone =
    coolant === null
      ? 'text-slate-400'
      : coolant >= 108
        ? 'text-rose-400'
        : coolant >= 101
          ? 'text-amber-400'
          : 'text-emerald-400';

  const voltageState =
    voltage === null
      ? 'No readout'
      : voltage < 11.3
        ? 'Critical Low'
        : voltage <= 11.7
          ? 'Low Charge'
          : 'Charging Nominal';
  const voltageTone =
    voltage === null
      ? 'text-slate-400'
      : voltage < 11.3
        ? 'text-rose-400'
        : voltage <= 11.7
          ? 'text-amber-400'
          : 'text-emerald-400';

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
      <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span>Engine RPM</span>
          <Gauge className="w-3.5 h-3.5 text-sky-400" />
        </div>
        <div className="mt-1.5 text-lg font-bold font-mono-tabular text-white">
          {rpm !== null ? rpm.toLocaleString() : '--'}
        </div>
        <div className="text-[11px] text-slate-400 mt-0.5">
          {engineLoad !== null ? `${engineLoad.toFixed(0)}% load` : 'PID 0x0C / 0x04'}
        </div>
      </div>

      <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span>Fuel Burn</span>
          <Flame className="w-3.5 h-3.5 text-amber-400" />
        </div>
        <div className="mt-1.5 text-lg font-bold font-mono-tabular text-white">
          {fuelRate !== null ? `${fuelRate.toFixed(1)} L/h` : '--'}
        </div>
        <div className="text-[11px] text-slate-400 mt-0.5">PID 0x5E / MAF</div>
      </div>

      <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span>Instant Econ</span>
          <Activity className="w-3.5 h-3.5 text-emerald-400" />
        </div>
        <div className="mt-1.5 text-lg font-bold font-mono-tabular text-emerald-300">
          {instantEconomy !== null && instantEconomy > 0 ? `${instantEconomy.toFixed(2)} km/L` : '--'}
        </div>
        <div className="text-[11px] text-slate-400 mt-0.5">Speed / Fuel flow</div>
      </div>

      <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span>Coolant Temp</span>
          <Thermometer className="w-3.5 h-3.5 text-amber-300" />
        </div>
        <div className={`mt-1.5 text-lg font-bold font-mono-tabular ${coolantTone}`}>
          {coolant !== null ? `${coolant.toFixed(1)} °C` : '--'}
        </div>
        <div className={`text-[11px] mt-0.5 ${coolantTone}`}>{coolantState}</div>
      </div>

      <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span>Battery / Alt</span>
          <BatteryCharging className="w-3.5 h-3.5 text-sky-400" />
        </div>
        <div className={`mt-1.5 text-lg font-bold font-mono-tabular ${voltageTone}`}>
          {voltage !== null ? `${voltage.toFixed(2)} V` : '--'}
        </div>
        <div className={`text-[11px] mt-0.5 ${voltageTone}`}>{voltageState}</div>
      </div>

      <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span>Fuel Tank</span>
          <Fuel className="w-3.5 h-3.5 text-emerald-400" />
        </div>
        <div className="mt-1.5 text-lg font-bold font-mono-tabular text-white">
          {fuelLevel !== null ? `${fuelLevel.toFixed(1)}%` : '--'}
        </div>
        <div className="text-[11px] text-slate-400 mt-0.5">
          {vehicle?.lastTelematicsSource || latestSample?.source || 'No stream'}
        </div>
      </div>
    </div>
  );
}

export function CanTelemetryTrendChart({ samples }: { samples: TelematicsSampleRecord[] }) {
  const chartData = useMemo(
    () =>
      samples.slice(-30).map((s) => ({
        time: new Date(s.recordedAt).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
        fuelRateLph: Number(s.fuelRateLph || 0),
        coolantTempC: s.coolantTempC !== null ? Number(s.coolantTempC) : null,
        instantKmPerL: Number(s.instantKmPerL || 0),
      })),
    [samples]
  );

  if (chartData.length === 0) {
    return (
      <div className="h-44 rounded-xl border border-white/10 bg-white/[0.02] flex items-center justify-center text-xs text-slate-400">
        No CAN telemetry frames recorded for this unit yet. Start CAN simulation or pair an ELM327 adapter.
      </div>
    );
  }

  return (
    <div className="h-48 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
          <defs>
            <linearGradient id="fcFuelBurnGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#F59E0B" stopOpacity={0.35} />
              <stop offset="95%" stopColor="#F59E0B" stopOpacity={0.02} />
            </linearGradient>
            <linearGradient id="fcCoolantGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#38BDF8" stopOpacity={0.28} />
              <stop offset="95%" stopColor="#38BDF8" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" />
          <XAxis
            dataKey="time"
            tick={{ fontSize: 10, fill: '#94A3B8' }}
            axisLine={{ stroke: 'rgba(255,255,255,0.12)' }}
            tickLine={false}
          />
          <YAxis
            tick={{ fontSize: 10, fill: '#94A3B8' }}
            axisLine={{ stroke: 'rgba(255,255,255,0.12)' }}
            tickLine={false}
          />
          <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
          <Area
            type="monotone"
            dataKey="fuelRateLph"
            name="Fuel Burn (L/h)"
            stroke="#F59E0B"
            strokeWidth={2}
            fill="url(#fcFuelBurnGrad)"
          />
          <Area
            type="monotone"
            dataKey="coolantTempC"
            name="Coolant (°C)"
            stroke="#38BDF8"
            strokeWidth={2}
            fill="url(#fcCoolantGrad)"
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function TelematicsAlertFeed({
  alerts,
  emptyLabel = 'No active engine DTC faults or thermal anomalies detected.',
  onChanged,
}: {
  alerts: TelematicsAlertRecord[];
  emptyLabel?: string;
  onChanged?: () => void;
}) {
  const { activeOrg, apiFetch, can } = useAuth();
  const qc = useQueryClient();
  const canCreateWorkOrder = can('maintenance:write');

  const workOrderMutation = useMutation({
    mutationFn: (alert: TelematicsAlertRecord) =>
      apiFetch<{ alert: TelematicsAlertRecord; maintenanceRecord: { id: string; title: string } }>(
        `/telematics/alerts/${alert.id}/work-order`,
        {
          method: 'POST',
          body: JSON.stringify({
            putVehicleInMaintenance: alert.severity === 'CRITICAL',
          }),
        }
      ),
    onSuccess: (res) => {
      toast.success(`Work order created: ${res.maintenanceRecord.title}`);
      invalidateFleetOdometerQueries(qc);
      onChanged?.();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const statusMutation = useMutation({
    mutationFn: ({ alertId, status }: { alertId: string; status: 'ACKNOWLEDGED' | 'RESOLVED' }) =>
      apiFetch(`/telematics/alerts/${alertId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      }),
    onSuccess: (_res, vars) => {
      toast.success(vars.status === 'RESOLVED' ? 'Diagnostic alert resolved' : 'Alert acknowledged');
      qc.invalidateQueries({ queryKey: ['telematics-fleet', activeOrg?.id] });
      qc.invalidateQueries({ queryKey: ['telematics-vehicle'] });
      onChanged?.();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  if (alerts.length === 0) {
    return (
      <div className="p-4 rounded-xl border border-white/10 bg-white/[0.02] text-xs text-slate-300 flex items-center gap-2.5">
        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
        <span>{emptyLabel}</span>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {alerts.map((alert) => {
        const isResolved = alert.status === 'RESOLVED';
        const hasWorkOrder = Boolean(alert.maintenanceRecordId);
        return (
          <div
            key={alert.id}
            className="p-3.5 rounded-xl bg-white/[0.04] border border-white/12 text-xs space-y-2"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusText status={alert.severity} />
                  <span className="text-slate-500">·</span>
                  {alert.dtcCode && (
                    <>
                      <span className="font-mono-tabular font-bold text-rose-300">{alert.dtcCode}</span>
                      <span className="text-slate-500">·</span>
                    </>
                  )}
                  {alert.vehicleReg && (
                    <>
                      <span className="font-mono-tabular font-semibold text-emerald-400">
                        {alert.vehicleReg}
                      </span>
                      <span className="text-slate-500">·</span>
                    </>
                  )}
                  <span className="font-mono-tabular text-slate-400">
                    {new Date(alert.createdAt).toLocaleString()}
                  </span>
                </div>
                <div className="font-semibold text-white text-sm">{alert.title}</div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <StatusText status={alert.status} />
              </div>
            </div>

            <p className="text-slate-300 leading-relaxed">{alert.description}</p>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
              <div className="font-mono-tabular text-[11px] text-slate-400">
                Source: {alert.source}
                {alert.metricValue ? ` · Reading: ${alert.metricValue}` : ''}
                {alert.maintenanceTitle ? ` · Job Card: ${alert.maintenanceTitle}` : ''}
              </div>

              {canCreateWorkOrder && !isResolved && (
                <div className="flex flex-wrap items-center gap-2">
                  {!hasWorkOrder && (
                    <Button
                      size="sm"
                      variant={alert.severity === 'CRITICAL' ? 'danger' : 'emerald'}
                      disabled={workOrderMutation.isPending}
                      onClick={() => workOrderMutation.mutate(alert)}
                    >
                      <Wrench className="w-3.5 h-3.5" />
                      <span>Create Work Order</span>
                    </Button>
                  )}
                  {alert.status === 'ACTIVE' && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={statusMutation.isPending}
                      onClick={() => statusMutation.mutate({ alertId: alert.id, status: 'ACKNOWLEDGED' })}
                    >
                      <span>Acknowledge</span>
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={statusMutation.isPending}
                    onClick={() => statusMutation.mutate({ alertId: alert.id, status: 'RESOLVED' })}
                  >
                    <span>Mark Resolved</span>
                  </Button>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function Elm327AdapterPanel({
  vehicles,
  fixedVehicleId,
  compact = false,
  onStreamed,
}: {
  vehicles: TelemetryVehicleSnapshot[];
  fixedVehicleId?: string;
  compact?: boolean;
  onStreamed?: (telemetry: NormalizedTelemetry) => void;
}) {
  const { activeOrg, apiFetch, can } = useAuth();
  const { isOnline } = useOfflineSync();
  const qc = useQueryClient();

  const [selectedVehicleId, setSelectedVehicleId] = useState(fixedVehicleId || vehicles[0]?.id || '');
  const [rawHexInput, setRawHexInput] = useState('41 0C 1C 20 | 41 0D 42 | 41 05 7A | 41 5E 01 68');
  const [showRawInput, setShowRawInput] = useState(false);
  const [sessionState, setSessionState] = useState(() => ({
    connected: false,
    transport: null as 'BLE' | 'SERIAL' | null,
    deviceLabel: '',
  }));
  const [lastLiveFrame, setLastLiveFrame] = useState<NormalizedTelemetry | null>(null);
  const [queuedCount, setQueuedCount] = useState(() =>
    readOfflineTelematicsQueue(activeOrg?.id).length
  );
  const [flushing, setFlushing] = useState(false);
  const [connecting, setConnecting] = useState(false);

  const { data: pidMappingsData } = useQuery({
    queryKey: ['telematics-pid-mappings', activeOrg?.id],
    queryFn: () => apiFetch<{ mappings: CanPidMappingRule[] }>('/telematics/pid-mappings'),
    enabled: Boolean(activeOrg?.id),
  });
  const activePidRules = useMemo(
    () => (pidMappingsData?.mappings ?? []).filter((r) => r.isActive),
    [pidMappingsData]
  );

  const adapterRef = useRef<Elm327AdapterSession | null>(null);
  if (!adapterRef.current) {
    adapterRef.current = new Elm327AdapterSession();
  }

  useEffect(() => {
    adapterRef.current?.setCustomPidMappings(activePidRules);
  }, [activePidRules]);

  const effectiveVehicleId = fixedVehicleId || selectedVehicleId || vehicles[0]?.id || '';
  const selectedVehicle = useMemo(
    () => vehicles.find((v) => v.id === effectiveVehicleId) || null,
    [vehicles, effectiveVehicleId]
  );

  const capabilities = useMemo(() => getBrowserObdCapabilities(), []);

  useEffect(() => {
    setQueuedCount(readOfflineTelematicsQueue(activeOrg?.id).length);
  }, [activeOrg?.id]);

  useEffect(() => {
    return () => {
      void adapterRef.current?.disconnect();
    };
  }, []);

  const flushOfflineBuffer = useCallback(async () => {
    if (!activeOrg?.id || !isOnline || flushing) return;
    const queued = readOfflineTelematicsQueue(activeOrg.id);
    if (queued.length === 0) return;
    setFlushing(true);
    try {
      await apiFetch('/telematics/ingest', {
        method: 'POST',
        body: JSON.stringify({ frames: queued.map((q) => q.payload) }),
      });
      removeOfflineTelematicsFrames(queued.map((q) => q.id));
      setQueuedCount(readOfflineTelematicsQueue(activeOrg.id).length);
      toast.success(`Flushed ${queued.length} buffered ELM327 telemetry frames`);
      invalidateFleetOdometerQueries(qc);
    } catch {
      // Keep buffered frames for next connectivity recovery
    } finally {
      setFlushing(false);
    }
  }, [activeOrg?.id, apiFetch, flushing, isOnline, qc]);

  useEffect(() => {
    if (isOnline && queuedCount > 0) {
      void flushOfflineBuffer();
    }
  }, [isOnline, queuedCount, flushOfflineBuffer]);

  const sendTelemetryFrame = useCallback(
    async (telemetry: NormalizedTelemetry) => {
      if (!activeOrg?.id || !effectiveVehicleId) return;
      setLastLiveFrame(telemetry);
      onStreamed?.(telemetry);

      const payload = {
        vehicleId: effectiveVehicleId,
        source: telemetry.source,
        rpm: telemetry.rpm,
        speedKmh: telemetry.speedKmh,
        coolantTempC: telemetry.coolantTempC,
        intakeTempC: telemetry.intakeTempC,
        engineLoadPct: telemetry.engineLoadPct,
        throttlePct: telemetry.throttlePct,
        mafGramsPerSec: telemetry.mafGramsPerSec,
        fuelRateLph: telemetry.fuelRateLph,
        fuelLevelPct: telemetry.fuelLevelPct,
        batteryVoltage: telemetry.batteryVoltage,
        odometerKm: telemetry.odometerKm,
        milOn: telemetry.milOn,
        activeDtcs: telemetry.activeDtcs,
        rawFrameHex: telemetry.rawFrameHex,
        recordedAt: new Date().toISOString(),
      };

      if (!isOnline) {
        const next = enqueueOfflineTelematicsFrame(activeOrg.id, payload);
        setQueuedCount(next.length);
        return;
      }

      try {
        await apiFetch('/telematics/ingest', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        qc.invalidateQueries({ queryKey: ['telematics-fleet', activeOrg.id] });
        qc.invalidateQueries({ queryKey: ['telematics-vehicle', effectiveVehicleId] });
      } catch (err) {
        if (isOfflineNetworkError(err)) {
          const next = enqueueOfflineTelematicsFrame(activeOrg.id, payload);
          setQueuedCount(next.length);
        }
      }
    },
    [activeOrg?.id, apiFetch, effectiveVehicleId, isOnline, onStreamed, qc]
  );

  const handleConnect = async (mode: 'BLE' | 'SERIAL') => {
    if (!effectiveVehicleId) {
      toast.error('Select a vehicle before pairing an ELM327 adapter');
      return;
    }
    setConnecting(true);
    try {
      const adapter = adapterRef.current!;
      const state =
        mode === 'BLE'
          ? await adapter.connectBluetooth(() => {
              setSessionState({ connected: false, transport: null, deviceLabel: '' });
              toast.info('ELM327 Bluetooth adapter disconnected');
            })
          : await adapter.connectSerial(38400, () => {
              setSessionState({ connected: false, transport: null, deviceLabel: '' });
              toast.info('ELM327 Serial adapter disconnected');
            });

      setSessionState({
        connected: state.connected,
        transport: state.transport,
        deviceLabel: state.deviceLabel,
      });
      toast.success(`Paired ${state.deviceLabel} — streaming CAN PIDs`);

      adapter.startPolling(3000, selectedVehicle?.fuelType || 'Diesel', async (telemetry) => {
        await sendTelemetryFrame(telemetry);
      });
    } catch (err: any) {
      toast.error(err?.message || 'Unable to pair ELM327 adapter');
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    await adapterRef.current?.disconnect();
    setSessionState({ connected: false, transport: null, deviceLabel: '' });
    toast.info('ELM327 OBD-II stream stopped');
  };

  const rawTestMutation = useMutation({
    mutationFn: () =>
      apiFetch('/telematics/ingest', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: effectiveVehicleId,
          source: 'HARDWARE_CAN',
          rawFrames: rawHexInput.split('|').map((s) => s.trim()).filter(Boolean),
        }),
      }),
    onSuccess: () => {
      toast.success('CAN hex frame decoded and ingested');
      qc.invalidateQueries({ queryKey: ['telematics-fleet', activeOrg?.id] });
      qc.invalidateQueries({ queryKey: ['telematics-vehicle', effectiveVehicleId] });
      qc.invalidateQueries({ queryKey: ['tracking-fleet', activeOrg?.id] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  if (!can('tracking:write')) return null;

  return (
    <GlassCard className={compact ? 'p-4 space-y-3' : 'space-y-4'}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Cpu className="w-4 h-4 text-sky-400 shrink-0" />
          <div>
            <h3 className="text-sm font-bold text-white">
              ELM327 OBD-II Adapter &amp; Offline Redundancy
            </h3>
            <p className="text-[11px] text-slate-400">
              Pair in-cab Bluetooth BLE or USB Serial dongle, or ingest raw CAN frames directly
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {queuedCount > 0 && (
            <Button
              size="sm"
              variant="outline"
              disabled={!isOnline || flushing}
              onClick={() => void flushOfflineBuffer()}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${flushing ? 'animate-spin' : ''}`} />
              <span>Flush {queuedCount} Buffered</span>
            </Button>
          )}

          {sessionState.connected ? (
            <Button size="sm" variant="danger" onClick={() => void handleDisconnect()}>
              <span>Disconnect {sessionState.deviceLabel}</span>
            </Button>
          ) : (
            <>
              <Button
                size="sm"
                variant="emerald"
                disabled={connecting || !capabilities.bluetooth}
                onClick={() => void handleConnect('BLE')}
                title={
                  capabilities.bluetooth
                    ? 'Pair Bluetooth BLE ELM327 OBD-II adapter'
                    : 'Requires Web Bluetooth (Chrome/Edge HTTPS)'
                }
              >
                <Bluetooth className="w-3.5 h-3.5" />
                <span>Pair Bluetooth</span>
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={connecting || !capabilities.serial}
                onClick={() => void handleConnect('SERIAL')}
                title={
                  capabilities.serial
                    ? 'Pair USB/Serial ELM327 OBD-II cable'
                    : 'Requires Web Serial (Chrome/Edge Desktop)'
                }
              >
                <Usb className="w-3.5 h-3.5" />
                <span>USB / Serial</span>
              </Button>
            </>
          )}

          <Button size="sm" variant="ghost" onClick={() => setShowRawInput((s) => !s)}>
            <Terminal className="w-3.5 h-3.5" />
            <span>CAN Frame Test</span>
          </Button>
        </div>
      </div>

      {!fixedVehicleId && vehicles.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
          <div>
            <FieldLabel>Target Vehicle for Adapter Stream</FieldLabel>
            <SelectInput
              value={effectiveVehicleId}
              onChange={(e) => setSelectedVehicleId(e.target.value)}
            >
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.registrationNumber} · {v.make} {v.model}
                </option>
              ))}
            </SelectInput>
          </div>
          <div className="text-[11px] text-slate-400">
            {!capabilities.bluetooth && !capabilities.serial
              ? 'Browser BLE/Serial APIs unavailable in this context — Hardware Gateway API, Offline Buffer & CAN Frame Test remain active.'
              : `Adapter ready · ${capabilities.bluetooth ? 'BLE supported' : 'BLE unavailable'} · ${capabilities.serial ? 'Serial supported' : 'Serial unavailable'}`}
          </div>
        </div>
      )}

      {sessionState.connected && lastLiveFrame && (
        <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-400/30 text-xs flex flex-wrap items-center justify-between gap-2 font-mono-tabular">
          <span className="text-emerald-300 font-semibold">
            Streaming {sessionState.deviceLabel} · {lastLiveFrame.rpm} RPM · {lastLiveFrame.speedKmh} km/h ·{' '}
            {lastLiveFrame.fuelRateLph.toFixed(1)} L/h
          </span>
          <span className="text-slate-300">
            Coolant {lastLiveFrame.coolantTempC ?? '--'} °C · {lastLiveFrame.batteryVoltage ?? '--'} V
          </span>
        </div>
      )}

      {showRawInput && (
        <div className="pt-2 border-t border-white/10 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <FieldLabel>Raw OBD-II / J1939 CAN Hex Frames (pipe-separated)</FieldLabel>
            <div className="flex items-center gap-3 text-[11px]">
              <button
                type="button"
                className="font-mono-tabular text-emerald-300 hover:underline cursor-pointer"
                onClick={() =>
                  setRawHexInput(
                    '18FEF200#4001FFFFFFFFFFFF | 18FEC100#80D02B02FFFFFFFF | 41 0C 1C 20 | 41 0D 42'
                  )
                }
              >
                Load J1939 Fuel + Odometer
              </button>
              <Link to="/app/gateways?tab=pids" className="text-sky-300 hover:underline">
                {activePidRules.length} active CAN PID rules
              </Link>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <Input
              className="font-mono-tabular text-xs"
              value={rawHexInput}
              onChange={(e) => setRawHexInput(e.target.value)}
              placeholder="41 0C 1C 20 | 18FEF200#4001FFFFFFFFFFFF | 18FEC100#80D02B02FFFFFFFF"
            />
            <Button
              size="sm"
              variant="emerald"
              disabled={!effectiveVehicleId || rawTestMutation.isPending}
              onClick={() => rawTestMutation.mutate()}
            >
              <span>Decode &amp; Ingest</span>
            </Button>
          </div>
          <p className="text-[11px] text-slate-400">
            Sample fault frame: <code className="text-amber-300">41 0C 1F 40 | 41 0D 48 | 41 05 97 | 43 01 02 17</code> (2000 RPM, 72 km/h, 111 °C, DTC P0217). Custom CAN rules decode J1939 &amp; Mode 22 frames automatically.
          </p>
        </div>
      )}
    </GlassCard>
  );
}
