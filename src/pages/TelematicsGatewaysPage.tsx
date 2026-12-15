import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Activity,
  ArrowLeft,
  CheckCircle2,
  Copy,
  Cpu,
  KeyRound,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import {
  GATEWAY_PROVIDER_PRESETS,
  parseIpAllowlistText,
  type GatewayProviderPreset,
} from '../shared/telematicsGateways.ts';
import { FirmwareOtaConsole } from '../components/FirmwareOtaConsole.tsx';
import { CanPidMappingConsole } from '../components/CanPidMappingConsole.tsx';
import { QueryErrorBanner } from '../components/ErrorBoundary.tsx';
import {
  Button,
  EmptyState,
  FieldLabel,
  GlassCard,
  Input,
  MaasaiDivider,
  Modal,
  SelectInput,
  StatusText,
} from '../components/ui/primitives.tsx';

interface GatewayProfile {
  id: string;
  organizationId: string;
  name: string;
  slug: string;
  providerPreset: GatewayProviderPreset;
  description: string | null;
  tokenPrefix: string;
  hmacEnabled: boolean;
  hmacSecretPrefix: string | null;
  ipAllowlist: string[];
  status: 'ACTIVE' | 'PAUSED';
  lastDeliveryAt: string | null;
  deliveryCount: number;
  endpointPath: string;
  createdAt: string;
}

interface GatewayDeviceMapping {
  id: string;
  gatewayId: string | null;
  vehicleId: string;
  externalDeviceId: string;
  hardwareModel: string | null;
  firmwareVersion: string | null;
  isActive: boolean;
  lastSeenAt: string | null;
  vehicleReg: string;
  vehicleLabel: string;
  gatewayName: string | null;
  gatewaySlug: string | null;
}

interface GatewayDeliveryRecord {
  id: string;
  gatewayId: string | null;
  gatewayName: string | null;
  gatewaySlug: string | null;
  endpointPath: string;
  httpStatus: number;
  outcome: string;
  sourceIp: string | null;
  externalDeviceId: string | null;
  vehicleReg: string | null;
  framesIngested: number;
  alertsTriggered: number;
  latencyMs: number;
  isTest: boolean;
  errorMessage: string | null;
  createdAt: string;
}

interface RevealedCredentials {
  label: string;
  token?: string | null;
  hmacSecret?: string | null;
  endpointPath: string;
}

export function TelematicsGatewaysPage() {
  const { activeOrg, apiFetch, can, token } = useAuth();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const canManage = can('org:manage');
  const canTest = can('tracking:write');

  const [consoleMode, setConsoleMode] = useState<'gateways' | 'ota' | 'pids'>(() => {
    const tab = searchParams.get('tab');
    if (tab === 'ota') return 'ota';
    if (tab === 'pids') return 'pids';
    return 'gateways';
  });
  const [wsConnected, setWsConnected] = useState(false);
  const [selectedGatewayId, setSelectedGatewayId] = useState<string>('');
  const [gatewaySearch, setGatewaySearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'PAUSED'>('ALL');
  const [detailTab, setDetailTab] = useState<'security' | 'devices' | 'tester'>('security');
  const [deliveryFilter, setDeliveryFilter] = useState<'ALL' | 'ACCEPTED' | 'REJECTED'>('ALL');
  const [deviceSearch, setDeviceSearch] = useState('');
  const [revealed, setRevealed] = useState<RevealedCredentials | null>(null);

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam === 'ota') {
      setConsoleMode('ota');
    } else if (tabParam === 'pids') {
      setConsoleMode('pids');
    } else if (tabParam === 'gateways') {
      setConsoleMode('gateways');
    }
  }, [searchParams]);

  // Create modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newSlug, setNewSlug] = useState('');
  const [newPreset, setNewPreset] = useState<GatewayProviderPreset>('TELTONIKA');
  const [newDesc, setNewDesc] = useState('');
  const [newHmacEnabled, setNewHmacEnabled] = useState(false);
  const [newIpAllowlistText, setNewIpAllowlistText] = useState('');

  // Security editor state for selected gateway
  const [editHmacEnabled, setEditHmacEnabled] = useState(false);
  const [editIpAllowlistText, setEditIpAllowlistText] = useState('');
  const [revokeConfirmOpen, setRevokeConfirmOpen] = useState(false);

  // Device mapping form
  const [mapExternalId, setMapExternalId] = useState('');
  const [mapVehicleId, setMapVehicleId] = useState('');
  const [mapGatewayId, setMapGatewayId] = useState('');
  const [mapHardwareModel, setMapHardwareModel] = useState('');
  const [mapFirmware, setMapFirmware] = useState('');

  // Webhook tester state
  const [testPayloadText, setTestPayloadText] = useState('');
  const [simBadHmac, setSimBadHmac] = useState(false);
  const [simBadIp, setSimBadIp] = useState(false);
  const [lastTestResult, setLastTestResult] = useState<any | null>(null);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['telematics-gateways', activeOrg?.id],
    queryFn: () =>
      apiFetch<{
        gateways: GatewayProfile[];
        devices: GatewayDeviceMapping[];
        deliveries: GatewayDeliveryRecord[];
        vehicles: Array<{ id: string; registrationNumber: string; make: string; model: string; status: string }>;
        legacyGateway: { configured: boolean; tokenPrefix: string | null; endpointPath: string };
      }>('/telematics/gateways'),
    enabled: Boolean(activeOrg?.id),
  });

  const gateways = data?.gateways || [];
  const devices = data?.devices || [];
  const deliveries = data?.deliveries || [];
  const fleetVehicles = data?.vehicles || [];

  const filteredGateways = useMemo(() => {
    const q = gatewaySearch.trim().toLowerCase();
    return gateways.filter((g) => {
      if (statusFilter !== 'ALL' && g.status !== statusFilter) return false;
      if (!q) return true;
      return (
        g.name.toLowerCase().includes(q) ||
        g.slug.toLowerCase().includes(q) ||
        g.providerPreset.toLowerCase().includes(q)
      );
    });
  }, [gateways, gatewaySearch, statusFilter]);

  const selectedGateway = useMemo(
    () => gateways.find((g) => g.id === selectedGatewayId) || filteredGateways[0] || gateways[0] || null,
    [gateways, filteredGateways, selectedGatewayId]
  );

  useEffect(() => {
    if (selectedGateway && selectedGateway.id !== selectedGatewayId) {
      setSelectedGatewayId(selectedGateway.id);
    }
  }, [selectedGateway, selectedGatewayId]);

  useEffect(() => {
    if (!selectedGateway) return;
    setEditHmacEnabled(selectedGateway.hmacEnabled);
    setEditIpAllowlistText((selectedGateway.ipAllowlist || []).join('\n'));
    setMapGatewayId(selectedGateway.id);
    setMapHardwareModel(GATEWAY_PROVIDER_PRESETS[selectedGateway.providerPreset]?.defaultHardwareModel || '');

    const matchingDevice = devices.find((d) => d.gatewayId === selectedGateway.id) || devices[0];
    const firstVeh = fleetVehicles[0];
    const sample = GATEWAY_PROVIDER_PRESETS[selectedGateway.providerPreset].samplePayload({
      externalDeviceId: matchingDevice?.externalDeviceId,
      registrationNumber: firstVeh?.registrationNumber,
    });
    setTestPayloadText(JSON.stringify(sample, null, 2));
    setLastTestResult(null);
    setSimBadHmac(false);
    setSimBadIp(false);
  }, [selectedGateway?.id]);

  useEffect(() => {
    if (!mapVehicleId && fleetVehicles.length > 0) {
      setMapVehicleId(fleetVehicles[0].id);
    }
  }, [fleetVehicles, mapVehicleId]);

  // Real-time WebSocket refresh for incoming hardware webhook deliveries (authenticated)
  useEffect(() => {
    if (!activeOrg?.id || !token) return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(
      `${protocol}//${window.location.host}/ws?organizationId=${encodeURIComponent(activeOrg.id)}&token=${encodeURIComponent(token)}`
    );
    ws.onopen = () => setWsConnected(true);
    ws.onclose = () => setWsConnected(false);
    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'telematics:delivery' || msg.type === 'telematics:frame') {
          qc.invalidateQueries({ queryKey: ['telematics-gateways', activeOrg.id] });
          qc.invalidateQueries({ queryKey: ['telematics-fleet', activeOrg.id] });
          if (msg.payload?.vehicleId) {
            qc.invalidateQueries({ queryKey: ['telematics-vehicle', msg.payload.vehicleId, activeOrg.id] });
          } else {
            qc.invalidateQueries({ queryKey: ['telematics-vehicle'] });
          }
        } else if (msg.type === 'telematics:ota') {
          qc.invalidateQueries({ queryKey: ['telematics-ota', activeOrg.id] });
          qc.invalidateQueries({ queryKey: ['telematics-gateways', activeOrg.id] });
        } else if (msg.type === 'telematics:pid_mappings') {
          qc.invalidateQueries({ queryKey: ['telematics-pid-mappings', activeOrg.id] });
        }
      } catch {
        // ignore
      }
    };
    return () => ws.close();
  }, [activeOrg?.id, token, qc]);

  const copyText = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${label} copied`);
    } catch {
      toast.info(`Copy manually: ${value}`);
    }
  };

  const createGatewayMutation = useMutation({
    mutationFn: () => {
      const parsedIps = parseIpAllowlistText(newIpAllowlistText);
      if (parsedIps.invalid.length > 0) {
        throw new Error(`Invalid IPv4/CIDR entry: ${parsedIps.invalid.join(', ')}`);
      }
      return apiFetch<{ gateway: GatewayProfile; token: string; hmacSecret: string | null }>(
        '/telematics/gateways',
        {
          method: 'POST',
          body: JSON.stringify({
            name: newName.trim(),
            slug: newSlug.trim() || undefined,
            providerPreset: newPreset,
            description: newDesc.trim() || undefined,
            hmacEnabled: newHmacEnabled,
            ipAllowlist: parsedIps.entries,
          }),
        }
      );
    },
    onSuccess: (res) => {
      toast.success(`Gateway profile "${res.gateway.name}" created`);
      setRevealed({
        label: `Credentials for ${res.gateway.name} (shown once)`,
        token: res.token,
        hmacSecret: res.hmacSecret,
        endpointPath: res.gateway.endpointPath,
      });
      setSelectedGatewayId(res.gateway.id);
      setCreateOpen(false);
      setNewName('');
      setNewSlug('');
      setNewDesc('');
      setNewIpAllowlistText('');
      setNewHmacEnabled(false);
      qc.invalidateQueries({ queryKey: ['telematics-gateways', activeOrg?.id] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const updateSecurityMutation = useMutation({
    mutationFn: () => {
      if (!selectedGateway) throw new Error('No gateway selected');
      const parsedIps = parseIpAllowlistText(editIpAllowlistText);
      if (parsedIps.invalid.length > 0) {
        throw new Error(`Invalid IPv4/CIDR entry: ${parsedIps.invalid.join(', ')}`);
      }
      return apiFetch<{ gateway: GatewayProfile; hmacSecret: string | null }>(
        `/telematics/gateways/${selectedGateway.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            hmacEnabled: editHmacEnabled,
            ipAllowlist: parsedIps.entries,
          }),
        }
      );
    },
    onSuccess: (res) => {
      toast.success('Gateway security settings saved');
      if (res.hmacSecret) {
        setRevealed({
          label: `HMAC Signing Secret enabled for ${res.gateway.name} (shown once)`,
          hmacSecret: res.hmacSecret,
          endpointPath: res.gateway.endpointPath,
        });
      }
      qc.invalidateQueries({ queryKey: ['telematics-gateways', activeOrg?.id] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const toggleStatusMutation = useMutation({
    mutationFn: (gw: GatewayProfile) =>
      apiFetch<{ gateway: GatewayProfile }>(`/telematics/gateways/${gw.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: gw.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE' }),
      }),
    onSuccess: (res) => {
      toast.success(res.gateway.status === 'ACTIVE' ? 'Gateway resumed' : 'Gateway paused');
      qc.invalidateQueries({ queryKey: ['telematics-gateways', activeOrg?.id] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const rotateTokenMutation = useMutation({
    mutationFn: (gw: GatewayProfile) =>
      apiFetch<{ gateway: GatewayProfile; token: string }>(`/telematics/gateways/${gw.id}/rotate-token`, {
        method: 'POST',
      }),
    onSuccess: (res) => {
      setRevealed({
        label: `Rotated Bearer Token for ${res.gateway.name} (previous token invalidated)`,
        token: res.token,
        endpointPath: res.gateway.endpointPath,
      });
      toast.success('Bearer token rotated');
      qc.invalidateQueries({ queryKey: ['telematics-gateways', activeOrg?.id] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const rotateHmacMutation = useMutation({
    mutationFn: (gw: GatewayProfile) =>
      apiFetch<{ gateway: GatewayProfile; hmacSecret: string }>(`/telematics/gateways/${gw.id}/rotate-hmac`, {
        method: 'POST',
      }),
    onSuccess: (res) => {
      setRevealed({
        label: `Rotated HMAC Signing Secret for ${res.gateway.name} (shown once)`,
        hmacSecret: res.hmacSecret,
        endpointPath: res.gateway.endpointPath,
      });
      toast.success('HMAC signing secret rotated');
      qc.invalidateQueries({ queryKey: ['telematics-gateways', activeOrg?.id] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const rotateLegacyMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ token: string; tokenPrefix: string; endpointPath: string }>(
        '/telematics/gateway-config/rotate',
        { method: 'POST' }
      ),
    onSuccess: (res) => {
      setRevealed({
        label: 'Legacy Organization Gateway Token (shown once)',
        token: res.token,
        endpointPath: res.endpointPath,
      });
      toast.success('Legacy gateway token rotated');
      qc.invalidateQueries({ queryKey: ['telematics-gateways', activeOrg?.id] });
      qc.invalidateQueries({ queryKey: ['telematics-gateway-config', activeOrg?.id] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const deleteGatewayMutation = useMutation({
    mutationFn: (gwId: string) =>
      apiFetch(`/telematics/gateways/${gwId}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Gateway profile revoked and deleted');
      setRevokeConfirmOpen(false);
      setSelectedGatewayId('');
      qc.invalidateQueries({ queryKey: ['telematics-gateways', activeOrg?.id] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const mapDeviceMutation = useMutation({
    mutationFn: () =>
      apiFetch('/telematics/gateways/devices', {
        method: 'POST',
        body: JSON.stringify({
          externalDeviceId: mapExternalId.trim(),
          vehicleId: mapVehicleId,
          gatewayId: mapGatewayId || null,
          hardwareModel: mapHardwareModel.trim() || undefined,
          firmwareVersion: mapFirmware.trim() || undefined,
        }),
      }),
    onSuccess: () => {
      toast.success('Hardware device ID mapped to vehicle');
      setMapExternalId('');
      setMapFirmware('');
      qc.invalidateQueries({ queryKey: ['telematics-gateways', activeOrg?.id] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const unmapDeviceMutation = useMutation({
    mutationFn: (deviceId: string) =>
      apiFetch(`/telematics/gateways/devices/${deviceId}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Device mapping removed');
      qc.invalidateQueries({ queryKey: ['telematics-gateways', activeOrg?.id] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const testWebhookMutation = useMutation({
    mutationFn: async () => {
      if (!selectedGateway) throw new Error('Select a gateway profile first');
      let parsedPayload: Record<string, unknown>;
      try {
        parsedPayload = JSON.parse(testPayloadText);
      } catch {
        throw new Error('Test payload must be valid JSON');
      }
      return apiFetch(`/telematics/gateways/${selectedGateway.id}/test`, {
        method: 'POST',
        body: JSON.stringify({
          payload: parsedPayload,
          simulateHmacFailure: simBadHmac,
          simulatePausedOrBadIp: simBadIp,
        }),
      });
    },
    onSuccess: (res: any) => {
      setLastTestResult(res);
      toast.success(`Test webhook accepted (${res.ingestedCount} frame -> ${res.matchedVehicleReg})`);
      qc.invalidateQueries({ queryKey: ['telematics-gateways', activeOrg?.id] });
      qc.invalidateQueries({ queryKey: ['telematics-fleet', activeOrg?.id] });
    },
    onError: (err: Error) => {
      setLastTestResult({ error: err.message, httpStatus: 400 });
      toast.error(err.message);
      qc.invalidateQueries({ queryKey: ['telematics-gateways', activeOrg?.id] });
    },
  });

  const filteredDevices = useMemo(() => {
    const q = deviceSearch.trim().toLowerCase();
    return devices.filter((d) => {
      if (!q) return true;
      return (
        d.externalDeviceId.toLowerCase().includes(q) ||
        d.vehicleReg.toLowerCase().includes(q) ||
        (d.hardwareModel || '').toLowerCase().includes(q)
      );
    });
  }, [devices, deviceSearch]);

  const filteredDeliveries = useMemo(() => {
    return deliveries.filter((d) => {
      if (deliveryFilter === 'ACCEPTED') return d.httpStatus >= 200 && d.httpStatus < 300;
      if (deliveryFilter === 'REJECTED') return d.httpStatus >= 400;
      return true;
    });
  }, [deliveries, deliveryFilter]);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://fleetcore.app';
  const activeCount = gateways.filter((g) => g.status === 'ACTIVE').length;

  const presetDef = selectedGateway ? GATEWAY_PROVIDER_PRESETS[selectedGateway.providerPreset] : null;
  const ipValidation = useMemo(() => parseIpAllowlistText(editIpAllowlistText), [editIpAllowlistText]);

  const curlSnippet = selectedGateway
    ? [
        `curl -X POST "${origin}${selectedGateway.endpointPath}" \\`,
        `  -H "Content-Type: application/json" \\`,
        `  -H "x-telematics-token: <YOUR_GATEWAY_TOKEN>" \\`,
        ...(selectedGateway.hmacEnabled
          ? [`  -H "x-telematics-signature: sha256=<HMAC_SHA256_BODY_HEX>" \\`]
          : []),
        `  -d '${JSON.stringify(
          GATEWAY_PROVIDER_PRESETS[selectedGateway.providerPreset].samplePayload({
            externalDeviceId: devices.find((d) => d.gatewayId === selectedGateway.id)?.externalDeviceId,
            registrationNumber: fleetVehicles[0]?.registrationNumber,
          })
        )}'`,
      ].join('\n')
    : '';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold text-white font-display">Hardware Gateways &amp; Webhooks</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300 mt-1 font-mono-tabular">
            <span className="inline-flex items-center gap-1.5 font-sans">
              <span className={`w-2 h-2 rounded-full ${wsConnected ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'}`} />
              <span>{wsConnected ? 'Live Delivery Stream' : 'Connecting Stream'}</span>
            </span>
            <span>·</span>
            <span>{activeCount} active profiles</span>
            <span>·</span>
            <span>{devices.length} mapped devices</span>
            <span>·</span>
            <span>{deliveries.length} recent deliveries</span>
          </div>
          <MaasaiDivider className="mt-3 max-w-[200px] opacity-85" />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link to="/app/tracking">
            <Button variant="outline" size="sm">
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Live Tracking</span>
            </Button>
          </Link>
          {canManage && consoleMode === 'gateways' && (
            <Button variant="emerald" size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="w-3.5 h-3.5" />
              <span>New Gateway Profile</span>
            </Button>
          )}
        </div>
      </div>

      {/* Top Workspace Switcher */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-white/[0.05] border border-white/12 rounded-xl w-fit">
        {[
          { id: 'gateways', label: 'Gateway Profiles & Webhooks' },
          { id: 'ota', label: 'Firmware OTA & Verification' },
          { id: 'pids', label: 'CAN PID Mapping' },
        ].map((mode) => (
          <button
            key={mode.id}
            type="button"
            onClick={() => {
              const nextMode = mode.id as 'gateways' | 'ota' | 'pids';
              setConsoleMode(nextMode);
              setSearchParams(nextMode === 'gateways' ? {} : { tab: nextMode });
            }}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
              consoleMode === mode.id
                ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            {mode.label}
          </button>
        ))}
      </div>

      {consoleMode === 'ota' ? (
        <FirmwareOtaConsole
          gateways={gateways.map((g) => ({
            id: g.id,
            name: g.name,
            providerPreset: g.providerPreset,
          }))}
        />
      ) : consoleMode === 'pids' ? (
        <CanPidMappingConsole />
      ) : (
        <>

      {revealed && (
        <GlassCard className="border-emerald-400/40 bg-emerald-500/10 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2 text-sm font-bold text-emerald-300">
              <KeyRound className="w-4 h-4 shrink-0" />
              <span>{revealed.label}</span>
            </div>
            <button
              type="button"
              onClick={() => setRevealed(null)}
              className="p-1 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
              aria-label="Dismiss credentials"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="text-xs text-slate-200 font-mono-tabular">
            Webhook Endpoint: <span className="text-emerald-300">{origin}{revealed.endpointPath}</span>
          </div>

          {revealed.token && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-950/80 border border-white/12">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-slate-400">Bearer Token (Header: x-telematics-token)</div>
                <code className="font-mono-tabular text-xs text-white break-all">{revealed.token}</code>
              </div>
              <Button size="sm" variant="outline" onClick={() => void copyText(revealed.token!, 'Bearer token')}>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Token</span>
              </Button>
            </div>
          )}

          {revealed.hmacSecret && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-950/80 border border-white/12">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-slate-400">HMAC-SHA256 Signing Secret (Header: x-telematics-signature)</div>
                <code className="font-mono-tabular text-xs text-sky-300 break-all">{revealed.hmacSecret}</code>
              </div>
              <Button size="sm" variant="outline" onClick={() => void copyText(revealed.hmacSecret!, 'HMAC secret')}>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Secret</span>
              </Button>
            </div>
          )}
        </GlassCard>
      )}

      {error ? (
        <QueryErrorBanner
          title="Unable to load hardware gateway configurations"
          error={error}
          onRetry={() => void refetch()}
        />
      ) : isLoading ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-4 h-96 rounded-xl bg-white/[0.06] animate-pulse border border-white/10" />
          <div className="lg:col-span-8 h-96 rounded-xl bg-white/[0.06] animate-pulse border border-white/10" />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Column: Gateway Roster + Legacy Compatibility */}
          <GlassCard className="lg:col-span-4 space-y-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-white">Gateway Profiles ({gateways.length})</h2>
                <div className="flex items-center gap-1 p-0.5 rounded-lg bg-white/[0.05] border border-white/10 text-[11px]">
                  {(['ALL', 'ACTIVE', 'PAUSED'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      className={`px-2 py-1 rounded-md font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                        statusFilter === st ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {st === 'ALL' ? 'All' : st === 'ACTIVE' ? 'Active' : 'Paused'}
                    </button>
                  ))}
                </div>
              </div>

              <Input
                value={gatewaySearch}
                onChange={(e) => setGatewaySearch(e.target.value)}
                placeholder="Filter by name, slug, or vendor..."
                className="text-xs"
              />
            </div>

            {filteredGateways.length === 0 ? (
              <div className="py-6 text-center space-y-2 text-xs text-slate-400 border-t border-white/10">
                <p>No gateway profiles match this filter.</p>
                {canManage && gateways.length === 0 && (
                  <Button size="sm" variant="emerald" onClick={() => setCreateOpen(true)}>
                    <Plus className="w-3.5 h-3.5" />
                    <span>Create First Gateway</span>
                  </Button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-white/10 border-t border-white/10">
                {filteredGateways.map((gw) => {
                  const active = selectedGateway?.id === gw.id;
                  return (
                    <button
                      key={gw.id}
                      type="button"
                      onClick={() => setSelectedGatewayId(gw.id)}
                      className={`w-full text-left py-3 px-2.5 transition-colors cursor-pointer rounded-lg ${
                        active ? 'bg-emerald-500/12' : 'hover:bg-white/[0.04]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm text-white truncate">{gw.name}</span>
                        <StatusText status={gw.status} />
                      </div>
                      <div className="mt-1 text-[11px] text-slate-300 flex flex-wrap items-center gap-1.5">
                        <span>{GATEWAY_PROVIDER_PRESETS[gw.providerPreset]?.label || gw.providerPreset}</span>
                        <span>·</span>
                        <span className="font-mono-tabular text-slate-400">/{gw.slug}</span>
                      </div>
                      <div className="mt-1 text-[11px] font-mono-tabular text-slate-400 flex items-center justify-between">
                        <span>{gw.tokenPrefix}</span>
                        <span>{gw.deliveryCount} deliveries</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Legacy Org Token Compatibility */}
            <div className="pt-3 border-t border-white/10 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-200">Legacy Shared Route</span>
                <span className="font-mono-tabular text-[11px] text-slate-400">
                  {data?.legacyGateway?.configured ? data.legacyGateway.tokenPrefix : 'Unconfigured'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 font-mono-tabular">
                POST /api/v1/telematics/gateway
              </p>
              {canManage && (
                <Button
                  size="sm"
                  variant="outline"
                  className="w-full"
                  disabled={rotateLegacyMutation.isPending}
                  onClick={() => rotateLegacyMutation.mutate()}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>
                    {data?.legacyGateway?.configured ? 'Rotate Legacy Token' : 'Generate Legacy Token'}
                  </span>
                </Button>
              )}
            </div>
          </GlassCard>

          {/* Right Column: Selected Gateway Workspace */}
          <GlassCard className="lg:col-span-8 space-y-5">
            {!selectedGateway ? (
              <EmptyState
                icon={Cpu}
                title="No hardware gateway profile selected"
                description="Provision a named Teltonika, Queclink, CalAmp, or Generic OBD-II gateway endpoint to obtain authentication tokens, configure HMAC & IP allowlists, and map vehicle IMEIs."
                action={
                  canManage ? (
                    <Button variant="emerald" size="sm" onClick={() => setCreateOpen(true)}>
                      <Plus className="w-3.5 h-3.5" />
                      <span>New Gateway Profile</span>
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-white/10">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-bold text-white">{selectedGateway.name}</h2>
                      <StatusText status={selectedGateway.status} />
                    </div>
                    <p className="text-xs text-slate-300 mt-0.5">
                      {presetDef?.vendorName} · {presetDef?.label}
                      {selectedGateway.description ? ` · ${selectedGateway.description}` : ''}
                    </p>
                  </div>

                  {canManage && (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={toggleStatusMutation.isPending}
                        onClick={() => toggleStatusMutation.mutate(selectedGateway)}
                      >
                        {selectedGateway.status === 'ACTIVE' ? (
                          <>
                            <Pause className="w-3.5 h-3.5" />
                            <span>Pause</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-3.5 h-3.5" />
                            <span>Resume</span>
                          </>
                        )}
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => setRevokeConfirmOpen(true)}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Revoke</span>
                      </Button>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1 p-1 bg-white/[0.05] border border-white/12 rounded-xl w-fit">
                  {[
                    { id: 'security', label: 'Endpoints & Security' },
                    { id: 'devices', label: `Device Mappings (${devices.length})` },
                    { id: 'tester', label: `Webhook Tester & Logs (${deliveries.length})` },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setDetailTab(tab.id as any)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                        detailTab === tab.id
                          ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {detailTab === 'security' && (
                  <div className="space-y-5 text-xs">
                    {/* Endpoint & Bearer Token */}
                    <div className="space-y-3 pb-4 border-b border-white/10">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-white">Dedicated Webhook Ingestion URL</div>
                          <code className="font-mono-tabular text-emerald-300 break-all">
                            POST {origin}{selectedGateway.endpointPath}
                          </code>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void copyText(`${origin}${selectedGateway.endpointPath}`, 'Webhook URL')}
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy URL</span>
                        </Button>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                        <div>
                          <div className="font-semibold text-white">Bearer Authentication Token</div>
                          <div className="text-slate-400 font-mono-tabular mt-0.5">
                            Prefix: <span className="text-slate-200">{selectedGateway.tokenPrefix}</span> · Header:{' '}
                            <code className="text-sky-300">x-telematics-token</code> or{' '}
                            <code className="text-sky-300">Authorization: Bearer</code>
                          </div>
                        </div>
                        {canManage && (
                          <Button
                            size="sm"
                            variant="emerald"
                            disabled={rotateTokenMutation.isPending}
                            onClick={() => rotateTokenMutation.mutate(selectedGateway)}
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>Rotate Token</span>
                          </Button>
                        )}
                      </div>
                    </div>

                    {/* HMAC & IP Allowlist */}
                    <div className="space-y-3 pb-4 border-b border-white/10">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <ShieldCheck className="w-4 h-4 text-sky-400" />
                          <span className="font-semibold text-white">Cryptographic &amp; Network Security</span>
                        </div>
                        {canManage && selectedGateway.hmacEnabled && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={rotateHmacMutation.isPending}
                            onClick={() => rotateHmacMutation.mutate(selectedGateway)}
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            <span>Rotate HMAC Secret</span>
                          </Button>
                        )}
                      </div>

                      <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white/[0.03] border border-white/10 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editHmacEnabled}
                          disabled={!canManage}
                          onChange={(e) => setEditHmacEnabled(e.target.checked)}
                          className="mt-0.5 h-4 w-4 accent-emerald-500 cursor-pointer"
                        />
                        <div className="space-y-0.5">
                          <div className="font-semibold text-white">
                            Require HMAC-SHA256 Payload Signature (<code className="text-sky-300">x-telematics-signature</code>)
                          </div>
                          <div className="text-slate-400">
                            {selectedGateway.hmacSecretPrefix
                              ? `Active signing secret: ${selectedGateway.hmacSecretPrefix}`
                              : 'Generates a dedicated HMAC-SHA256 signing key when enabled and saved.'}
                          </div>
                        </div>
                      </label>

                      <div className="space-y-1.5">
                        <FieldLabel>IPv4 / CIDR Allowlist (one entry per line or comma-separated; leave empty for any IP)</FieldLabel>
                        <textarea
                          rows={3}
                          disabled={!canManage}
                          value={editIpAllowlistText}
                          onChange={(e) => setEditIpAllowlistText(e.target.value)}
                          placeholder="41.89.64.0/20&#10;197.232.14.88"
                          className="w-full rounded-xl bg-white/[0.04] border border-white/12 px-3 py-2 text-xs font-mono-tabular text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-400/60"
                        />
                        {ipValidation.invalid.length > 0 && (
                          <div className="text-rose-400 font-mono-tabular">
                            Invalid IPv4 / CIDR syntax: {ipValidation.invalid.join(', ')}
                          </div>
                        )}
                      </div>

                      {canManage && (
                        <div className="flex justify-end">
                          <Button
                            size="sm"
                            variant="emerald"
                            disabled={updateSecurityMutation.isPending || ipValidation.invalid.length > 0}
                            onClick={() => updateSecurityMutation.mutate()}
                          >
                            <span>Save Security Settings</span>
                          </Button>
                        </div>
                      )}
                    </div>

                    {/* Provider Configuration Snippet */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-white">
                            {presetDef?.label} Integration Guide
                          </div>
                          <p className="text-slate-400">{presetDef?.protocolNote}</p>
                        </div>
                        <Button size="sm" variant="outline" onClick={() => void copyText(curlSnippet, 'cURL command')}>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy cURL</span>
                        </Button>
                      </div>
                      <pre className="p-3 rounded-xl bg-slate-950/85 border border-white/10 font-mono-tabular text-[11px] text-slate-200 overflow-x-auto">
                        {curlSnippet}
                      </pre>
                    </div>
                  </div>
                )}

                {detailTab === 'devices' && (
                  <div className="space-y-4 text-xs">
                    {canManage && (
                      <div className="p-3.5 rounded-xl bg-white/[0.03] border border-white/10 space-y-3">
                        <div className="font-semibold text-white">Bind Physical Gateway Device ID / IMEI to Vehicle</div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                          <div>
                            <FieldLabel>{presetDef?.deviceIdLabel || 'IMEI / Device ID'}</FieldLabel>
                            <Input
                              value={mapExternalId}
                              onChange={(e) => setMapExternalId(e.target.value)}
                              placeholder="352093089412781"
                              className="font-mono-tabular text-xs"
                            />
                          </div>
                          <div>
                            <FieldLabel>Target FleetCore Vehicle</FieldLabel>
                            <SelectInput value={mapVehicleId} onChange={(e) => setMapVehicleId(e.target.value)}>
                              {fleetVehicles.map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.registrationNumber} · {v.make} {v.model}
                                </option>
                              ))}
                            </SelectInput>
                          </div>
                          <div>
                            <FieldLabel>Hardware Model</FieldLabel>
                            <Input
                              value={mapHardwareModel}
                              onChange={(e) => setMapHardwareModel(e.target.value)}
                              placeholder="Teltonika FMC003"
                              className="text-xs"
                            />
                          </div>
                          <div>
                            <FieldLabel>Firmware (Optional)</FieldLabel>
                            <Input
                              value={mapFirmware}
                              onChange={(e) => setMapFirmware(e.target.value)}
                              placeholder="v03.29.00"
                              className="font-mono-tabular text-xs"
                            />
                          </div>
                        </div>
                        <div className="flex justify-end">
                          <Button
                            size="sm"
                            variant="emerald"
                            disabled={!mapExternalId.trim() || !mapVehicleId || mapDeviceMutation.isPending}
                            onClick={() => mapDeviceMutation.mutate()}
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Save Device Mapping</span>
                          </Button>
                        </div>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-3">
                      <div className="font-semibold text-white">Registered Hardware Device Mappings</div>
                      <Input
                        value={deviceSearch}
                        onChange={(e) => setDeviceSearch(e.target.value)}
                        placeholder="Search IMEI or plate..."
                        className="max-w-xs text-xs"
                      />
                    </div>

                    {filteredDevices.length === 0 ? (
                      <div className="p-6 text-center text-slate-400 border border-white/10 rounded-xl">
                        No hardware IMEIs or serial IDs mapped yet. Devices can still authenticate using Kenyan registration plates or VINs.
                      </div>
                    ) : (
                      <div className="overflow-x-auto border border-white/10 rounded-xl">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-white/[0.04] border-b border-white/10 text-slate-300">
                            <tr>
                              <th className="py-2.5 px-3 font-semibold">Hardware ID / IMEI</th>
                              <th className="py-2.5 px-3 font-semibold">Vehicle</th>
                              <th className="py-2.5 px-3 font-semibold">Model / Firmware</th>
                              <th className="py-2.5 px-3 font-semibold">Last Seen</th>
                              {canManage && <th className="py-2.5 px-3 font-semibold text-right">Action</th>}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/10">
                            {filteredDevices.map((d) => (
                              <tr key={d.id} className="hover:bg-white/[0.03]">
                                <td className="py-2.5 px-3 font-mono-tabular font-semibold text-emerald-300">
                                  {d.externalDeviceId}
                                </td>
                                <td className="py-2.5 px-3">
                                  <div className="font-mono-tabular font-semibold text-white">{d.vehicleReg}</div>
                                  <div className="text-[11px] text-slate-400">{d.vehicleLabel}</div>
                                </td>
                                <td className="py-2.5 px-3 text-slate-300">
                                  {d.hardwareModel || 'OBD-II Gateway'}
                                  {d.firmwareVersion ? (
                                    <span className="font-mono-tabular text-slate-400"> · {d.firmwareVersion}</span>
                                  ) : null}
                                </td>
                                <td className="py-2.5 px-3 font-mono-tabular text-slate-400">
                                  {d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleString() : 'Never'}
                                </td>
                                {canManage && (
                                  <td className="py-2.5 px-3 text-right">
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      disabled={unmapDeviceMutation.isPending}
                                      onClick={() => unmapDeviceMutation.mutate(d.id)}
                                      className="text-rose-300 hover:text-rose-200"
                                    >
                                      Unmap
                                    </Button>
                                  </td>
                                )}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}

                {detailTab === 'tester' && (
                  <div className="space-y-5 text-xs">
                    {/* Live Webhook Test Simulator */}
                    <div className="space-y-3 pb-4 border-b border-white/10">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-white">Live Webhook Payload Simulator</div>
                          <p className="text-slate-400">
                            Executes {selectedGateway.endpointPath} through real token, IP allowlist, HMAC signature, and OBD-II decoder checks.
                          </p>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            const matchingDevice = devices.find((d) => d.gatewayId === selectedGateway.id) || devices[0];
                            const sample = GATEWAY_PROVIDER_PRESETS[selectedGateway.providerPreset].samplePayload({
                              externalDeviceId: matchingDevice?.externalDeviceId,
                              registrationNumber: fleetVehicles[0]?.registrationNumber,
                            });
                            setTestPayloadText(JSON.stringify(sample, null, 2));
                          }}
                        >
                          <span>Load {selectedGateway.providerPreset} Sample</span>
                        </Button>
                      </div>

                      <textarea
                        rows={8}
                        value={testPayloadText}
                        onChange={(e) => setTestPayloadText(e.target.value)}
                        className="w-full rounded-xl bg-slate-950/85 border border-white/12 px-3 py-2.5 text-[11px] font-mono-tabular text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-400/60"
                      />

                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-4 text-slate-300">
                          {selectedGateway.hmacEnabled && (
                            <label className="inline-flex items-center gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={simBadHmac}
                                onChange={(e) => setSimBadHmac(e.target.checked)}
                                className="h-3.5 w-3.5 accent-rose-500"
                              />
                              <span>Simulate Bad HMAC Signature</span>
                            </label>
                          )}
                          {(selectedGateway.ipAllowlist || []).length > 0 && (
                            <label className="inline-flex items-center gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={simBadIp}
                                onChange={(e) => setSimBadIp(e.target.checked)}
                                className="h-3.5 w-3.5 accent-rose-500"
                              />
                              <span>Simulate Blocked IP (198.51.100.99)</span>
                            </label>
                          )}
                        </div>

                        {canTest && (
                          <Button
                            size="sm"
                            variant="emerald"
                            disabled={testWebhookMutation.isPending}
                            onClick={() => testWebhookMutation.mutate()}
                          >
                            <Send className="w-3.5 h-3.5" />
                            <span>{testWebhookMutation.isPending ? 'Sending...' : 'Send Test Webhook'}</span>
                          </Button>
                        )}
                      </div>

                      {lastTestResult && (
                        <div
                          className={`p-3 rounded-xl border font-mono-tabular text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                            lastTestResult.httpStatus === 201
                              ? 'bg-emerald-500/10 border-emerald-400/35 text-emerald-200'
                              : 'bg-rose-500/10 border-rose-400/35 text-rose-200'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            <span>
                              HTTP {lastTestResult.httpStatus}
                              {lastTestResult.matchedVehicleReg ? ` · Vehicle ${lastTestResult.matchedVehicleReg}` : ''}
                              {lastTestResult.ingestedCount !== undefined
                                ? ` · ${lastTestResult.ingestedCount} frame ingested`
                                : ''}
                              {lastTestResult.error ? ` · ${lastTestResult.error}` : ''}
                            </span>
                          </div>
                          {lastTestResult.computedSignaturePreview && (
                            <span className="text-slate-300">
                              Sig: {lastTestResult.computedSignaturePreview}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Recent Delivery Logs */}
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-semibold text-white">Recent Webhook Deliveries</div>
                        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-white/[0.05] border border-white/10 text-[11px]">
                          {(['ALL', 'ACCEPTED', 'REJECTED'] as const).map((f) => (
                            <button
                              key={f}
                              type="button"
                              onClick={() => setDeliveryFilter(f)}
                              className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                                deliveryFilter === f ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:text-white'
                              }`}
                            >
                              {f === 'ALL' ? 'All' : f === 'ACCEPTED' ? '2xx Accepted' : '4xx Rejected'}
                            </button>
                          ))}
                        </div>
                      </div>

                      {filteredDeliveries.length === 0 ? (
                        <div className="p-6 text-center text-slate-400 border border-white/10 rounded-xl">
                          No webhook delivery logs recorded yet. Send a test payload above or point physical hardware to your route.
                        </div>
                      ) : (
                        <div className="overflow-x-auto border border-white/10 rounded-xl">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-white/[0.04] border-b border-white/10 text-slate-300">
                              <tr>
                                <th className="py-2.5 px-3 font-semibold">Time</th>
                                <th className="py-2.5 px-3 font-semibold">Outcome</th>
                                <th className="py-2.5 px-3 font-semibold">Gateway / Route</th>
                                <th className="py-2.5 px-3 font-semibold">Vehicle / Device</th>
                                <th className="py-2.5 px-3 font-semibold text-right">Latency</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-white/10">
                              {filteredDeliveries.map((d) => (
                                <tr key={d.id} className="hover:bg-white/[0.03]">
                                  <td className="py-2.5 px-3 font-mono-tabular text-slate-400 whitespace-nowrap">
                                    {new Date(d.createdAt).toLocaleTimeString()}
                                  </td>
                                  <td className="py-2.5 px-3 whitespace-nowrap">
                                    <span
                                      className={`font-mono-tabular font-semibold ${
                                        d.httpStatus < 300 ? 'text-emerald-400' : 'text-rose-400'
                                      }`}
                                    >
                                      {d.httpStatus} {d.outcome}
                                    </span>
                                    {d.isTest ? <span className="text-slate-400"> · Test</span> : null}
                                  </td>
                                  <td className="py-2.5 px-3">
                                    <div className="font-semibold text-white">{d.gatewayName || 'Gateway'}</div>
                                    <div className="font-mono-tabular text-[11px] text-slate-400">
                                      {d.sourceIp || 'local'}
                                      {d.errorMessage ? ` · ${d.errorMessage}` : ''}
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3 font-mono-tabular text-slate-200">
                                    {d.vehicleReg || d.externalDeviceId || '--'}
                                    {d.framesIngested > 0 ? ` (${d.framesIngested})` : ''}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-300">
                                    {d.latencyMs} ms
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </GlassCard>
        </div>
      )}
        </>
      )}

      {/* Create Gateway Profile Modal */}
      <Modal
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="New Hardware Gateway Profile"
        description="Provision an isolated webhook route and bearer authentication token for your OBD-II hardware fleet."
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel>Gateway Profile Name</FieldLabel>
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Teltonika Mombasa Long-Haul"
              />
            </div>
            <div>
              <FieldLabel>Hardware Vendor Preset</FieldLabel>
              <SelectInput
                value={newPreset}
                onChange={(e) => setNewPreset(e.target.value as GatewayProviderPreset)}
              >
                {Object.values(GATEWAY_PROVIDER_PRESETS).map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label}
                  </option>
                ))}
              </SelectInput>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel>Custom Route Slug (Optional)</FieldLabel>
              <Input
                value={newSlug}
                onChange={(e) => setNewSlug(e.target.value)}
                placeholder="teltonika-mombasa"
                className="font-mono-tabular"
              />
            </div>
            <div>
              <FieldLabel>Description (Optional)</FieldLabel>
              <Input
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Heavy prime movers corridor"
              />
            </div>
          </div>

          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white/[0.04] border border-white/12 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={newHmacEnabled}
              onChange={(e) => setNewHmacEnabled(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-emerald-500"
            />
            <div>
              <div className="font-semibold text-white">Require HMAC-SHA256 Signature Verification</div>
              <div className="text-slate-400">
                Issues a dedicated signing secret and requires an <code className="text-sky-300">x-telematics-signature</code> header on every webhook post.
              </div>
            </div>
          </label>

          <div>
            <FieldLabel>IPv4 / CIDR Allowlist (Optional)</FieldLabel>
            <Input
              value={newIpAllowlistText}
              onChange={(e) => setNewIpAllowlistText(e.target.value)}
              placeholder="41.89.64.0/20, 197.232.14.88"
              className="font-mono-tabular"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="emerald"
              disabled={!newName.trim() || createGatewayMutation.isPending}
              onClick={() => createGatewayMutation.mutate()}
            >
              <Activity className="w-3.5 h-3.5" />
              <span>{createGatewayMutation.isPending ? 'Creating...' : 'Create & Generate Token'}</span>
            </Button>
          </div>
        </div>
      </Modal>

      {/* Confirm Revoke Gateway Modal */}
      <Modal
        open={revokeConfirmOpen}
        onOpenChange={setRevokeConfirmOpen}
        title={`Revoke ${selectedGateway?.name || 'Gateway'}`}
      >
        <div className="space-y-4">
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-400/25 text-xs text-slate-200">
            Revoking <span className="font-semibold text-white">{selectedGateway?.name}</span> immediately invalidates its bearer token and webhook route (<code className="font-mono-tabular">{selectedGateway?.endpointPath}</code>). Physical devices using this token will receive 401 Unauthorized.
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setRevokeConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={!selectedGateway || deleteGatewayMutation.isPending}
              onClick={() => selectedGateway && deleteGatewayMutation.mutate(selectedGateway.id)}
            >
              {deleteGatewayMutation.isPending ? 'Revoking...' : 'Confirm Revoke'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
