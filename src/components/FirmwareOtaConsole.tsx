import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Copy,
  Download,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import {
  isValidHttpsFirmwareUrl,
  isValidSha256Hex,
  OTA_VENDOR_META,
  partitionCanaryDevices,
  type OtaRolloutStatus,
  type OtaVendor,
  type RolloutProgressSummary,
  type VersionDriftState,
} from '../shared/telematicsOta.ts';
import { QueryErrorBanner } from './ErrorBoundary.tsx';
import {
  Button,
  EmptyState,
  FieldLabel,
  GlassCard,
  Input,
  Modal,
  SelectInput,
  StatusText,
} from './ui/primitives.tsx';

export interface FirmwareReleaseRecord {
  id: string;
  vendor: OtaVendor;
  hardwareModel: string;
  version: string;
  downloadUrl: string;
  checksumSha256: string;
  fileSizeKb: number;
  releaseNotes: string | null;
  isRecommended: boolean;
  createdAt: string;
}

export interface OtaJobRecord {
  id: string;
  rolloutId: string;
  deviceId: string;
  vehicleId: string;
  ring: 'CANARY' | 'FLEET_BATCH';
  status: string;
  previousVersion: string | null;
  targetVersion: string;
  reportedVersion: string | null;
  commandPayload: string;
  errorMessage: string | null;
  attempts: number;
  dispatchedAt: string | null;
  verifiedAt: string | null;
  externalDeviceId: string;
  hardwareModel: string | null;
  currentDeviceVersion: string | null;
  lastSeenAt: string | null;
  vehicleReg: string;
  vehicleLabel: string;
}

export interface OtaRolloutRecord {
  id: string;
  releaseId: string;
  gatewayId: string | null;
  name: string;
  status: OtaRolloutStatus;
  canaryPct: number;
  failureThresholdPct: number;
  scheduledFor: string | null;
  startedAt: string | null;
  promotedAt: string | null;
  completedAt: string | null;
  haltedReason: string | null;
  createdAt: string;
  vendor: OtaVendor;
  targetVersion: string;
  hardwareModel: string;
  downloadUrl: string;
  checksumSha256: string;
  gatewayName: string | null;
  gatewaySlug: string | null;
  progress: RolloutProgressSummary;
  jobs: OtaJobRecord[];
}

export interface OtaDeviceVerificationRecord {
  id: string;
  gatewayId: string | null;
  vehicleId: string;
  externalDeviceId: string;
  hardwareModel: string | null;
  firmwareVersion: string | null;
  isActive: boolean;
  lastSeenAt: string | null;
  vendor: OtaVendor | null;
  vehicleReg: string;
  vehicleLabel: string;
  gatewayName: string | null;
  gatewayPreset: string | null;
  recommendedVersion: string | null;
  versionDrift: VersionDriftState;
  latestJob: {
    id: string;
    rolloutId: string;
    ring: string;
    status: string;
    targetVersion: string;
    errorMessage: string | null;
    verifiedAt: string | null;
  } | null;
}

interface GatewayOption {
  id: string;
  name: string;
  providerPreset: string;
}

function formatRolloutTone(status: string): string {
  switch (status) {
    case 'VERIFIED':
    case 'COMPLETED':
    case 'CANARY_PASSED':
    case 'UP_TO_DATE':
      return 'text-emerald-300';
    case 'DISPATCHED':
    case 'DOWNLOADING':
    case 'FLASHING':
    case 'FLEET_ACTIVE':
    case 'CANARY_ACTIVE':
      return 'text-sky-300';
    case 'FAILED':
    case 'AUTO_HALTED':
    case 'ABORTED':
      return 'text-rose-400';
    default:
      return 'text-amber-300';
  }
}

export function FirmwareOtaConsole({ gateways }: { gateways: GatewayOption[] }) {
  const { activeOrg, apiFetch, can } = useAuth();
  const qc = useQueryClient();
  const canManage = can('org:manage');
  const canOperate = can('tracking:write');

  const [subTab, setSubTab] = useState<'rollouts' | 'verification' | 'releases'>('rollouts');
  const [selectedRolloutId, setSelectedRolloutId] = useState<string>('');
  const [inspectedCommandJob, setInspectedCommandJob] = useState<OtaJobRecord | null>(null);

  // Batch Verification Filters
  const [verifyVendor, setVerifyVendor] = useState<'ALL' | OtaVendor>('ALL');
  const [verifyDrift, setVerifyDrift] = useState<'ALL' | VersionDriftState>('ALL');
  const [verifySearch, setVerifySearch] = useState('');
  const [verifyReleaseId, setVerifyReleaseId] = useState('');
  const [batchCheckSummary, setBatchCheckSummary] = useState<{
    checkedCount: number;
    upToDateCount: number;
    outdatedCount: number;
    unknownCount: number;
  } | null>(null);

  // Register Release Modal
  const [releaseModalOpen, setReleaseModalOpen] = useState(false);
  const [relVendor, setRelVendor] = useState<OtaVendor>('TELTONIKA');
  const [relModel, setRelModel] = useState('Teltonika FMC003 / FMC130');
  const [relVersion, setRelVersion] = useState('');
  const [relUrl, setRelUrl] = useState('');
  const [relSha, setRelSha] = useState('');
  const [relSizeKb, setRelSizeKb] = useState('640');
  const [relNotes, setRelNotes] = useState('');
  const [relRecommended, setRelRecommended] = useState(true);

  // Schedule Rollout Modal
  const [rolloutModalOpen, setRolloutModalOpen] = useState(false);
  const [rolloutName, setRolloutName] = useState('');
  const [rolloutReleaseId, setRolloutReleaseId] = useState('');
  const [rolloutGatewayId, setRolloutGatewayId] = useState('');
  const [rolloutCanaryPct, setRolloutCanaryPct] = useState(25);
  const [rolloutThresholdPct, setRolloutThresholdPct] = useState(25);
  const [rolloutScheduleMode, setRolloutScheduleMode] = useState<'IMMEDIATE' | 'SCHEDULED'>('IMMEDIATE');
  const [rolloutScheduledAt, setRolloutScheduledAt] = useState('');
  const [selectedDeviceIds, setSelectedDeviceIds] = useState<string[]>([]);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['telematics-ota', activeOrg?.id],
    queryFn: () =>
      apiFetch<{
        releases: FirmwareReleaseRecord[];
        rollouts: OtaRolloutRecord[];
        devices: OtaDeviceVerificationRecord[];
      }>('/telematics/ota'),
    enabled: Boolean(activeOrg?.id),
  });

  const releases = data?.releases || [];
  const rollouts = data?.rollouts || [];
  const devices = data?.devices || [];

  const selectedRollout = useMemo(
    () => rollouts.find((r) => r.id === selectedRolloutId) || rollouts[0] || null,
    [rollouts, selectedRolloutId]
  );

  const selectedReleaseForWizard = useMemo(
    () => releases.find((r) => r.id === rolloutReleaseId) || releases[0] || null,
    [releases, rolloutReleaseId]
  );

  const eligibleWizardDevices = useMemo(() => {
    if (!selectedReleaseForWizard) return [];
    return devices.filter((d) => {
      if (rolloutGatewayId && d.gatewayId !== rolloutGatewayId) return false;
      return d.vendor === selectedReleaseForWizard.vendor;
    });
  }, [devices, selectedReleaseForWizard, rolloutGatewayId]);

  const effectiveTargetDevices = useMemo(() => {
    if (selectedDeviceIds.length === 0) return eligibleWizardDevices;
    const set = new Set(selectedDeviceIds);
    return eligibleWizardDevices.filter((d) => set.has(d.id));
  }, [eligibleWizardDevices, selectedDeviceIds]);

  const wizardPartition = useMemo(
    () => partitionCanaryDevices(effectiveTargetDevices, rolloutCanaryPct),
    [effectiveTargetDevices, rolloutCanaryPct]
  );

  const filteredDevices = useMemo(() => {
    const q = verifySearch.trim().toLowerCase();
    return devices.filter((d) => {
      if (verifyVendor !== 'ALL' && d.vendor !== verifyVendor) return false;
      if (verifyDrift !== 'ALL' && d.versionDrift !== verifyDrift) return false;
      if (!q) return true;
      return (
        d.externalDeviceId.toLowerCase().includes(q) ||
        d.vehicleReg.toLowerCase().includes(q) ||
        (d.hardwareModel || '').toLowerCase().includes(q) ||
        (d.firmwareVersion || '').toLowerCase().includes(q)
      );
    });
  }, [devices, verifyVendor, verifyDrift, verifySearch]);

  const copyText = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${label} copied`);
    } catch {
      toast.info(`Copy manually: ${value}`);
    }
  };

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ['telematics-ota', activeOrg?.id] });
    qc.invalidateQueries({ queryKey: ['telematics-gateways', activeOrg?.id] });
  };

  const createReleaseMutation = useMutation({
    mutationFn: () => {
      if (!isValidHttpsFirmwareUrl(relUrl)) {
        throw new Error('Download URL must be a valid public HTTPS URL');
      }
      if (!isValidSha256Hex(relSha)) {
        throw new Error('SHA-256 checksum must be 64 hexadecimal characters');
      }
      return apiFetch('/telematics/ota/releases', {
        method: 'POST',
        body: JSON.stringify({
          vendor: relVendor,
          hardwareModel: relModel.trim(),
          version: relVersion.trim(),
          downloadUrl: relUrl.trim(),
          checksumSha256: relSha.trim().toLowerCase(),
          fileSizeKb: Number(relSizeKb) || 512,
          releaseNotes: relNotes.trim() || undefined,
          isRecommended: relRecommended,
        }),
      });
    },
    onSuccess: () => {
      toast.success('Firmware release registered');
      setReleaseModalOpen(false);
      setRelVersion('');
      setRelUrl('');
      setRelSha('');
      setRelNotes('');
      invalidateAll();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const deleteReleaseMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/telematics/ota/releases/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Firmware release deleted');
      invalidateAll();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const createRolloutMutation = useMutation({
    mutationFn: () => {
      if (!selectedReleaseForWizard) throw new Error('Register or select a firmware release first');
      if (!rolloutName.trim()) throw new Error('Enter a rollout campaign name');
      return apiFetch<{ rollout: OtaRolloutRecord; canaryCount: number; fleetBatchCount: number }>(
        '/telematics/ota/rollouts',
        {
          method: 'POST',
          body: JSON.stringify({
            name: rolloutName.trim(),
            releaseId: selectedReleaseForWizard.id,
            gatewayId: rolloutGatewayId || null,
            deviceIds: selectedDeviceIds.length > 0 ? selectedDeviceIds : undefined,
            canaryPct: rolloutCanaryPct,
            failureThresholdPct: rolloutThresholdPct,
            scheduledFor:
              rolloutScheduleMode === 'SCHEDULED' && rolloutScheduledAt
                ? new Date(rolloutScheduledAt).toISOString()
                : null,
          }),
        }
      );
    },
    onSuccess: (res) => {
      toast.success(
        `Scheduled OTA rollout (${res.canaryCount} canary · ${res.fleetBatchCount} held fleet batch)`
      );
      setSelectedRolloutId(res.rollout.id);
      setRolloutModalOpen(false);
      setRolloutName('');
      setSelectedDeviceIds([]);
      setSubTab('rollouts');
      invalidateAll();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const promoteRolloutMutation = useMutation({
    mutationFn: (rolloutId: string) =>
      apiFetch(`/telematics/ota/rollouts/${rolloutId}/promote`, { method: 'POST' }),
    onSuccess: () => {
      toast.success('Fleet batch promoted and queued for OTA dispatch');
      invalidateAll();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const rolloutActionMutation = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'PAUSE' | 'RESUME' | 'ABORT' | 'RETRY_FAILED' }) =>
      apiFetch(`/telematics/ota/rollouts/${id}/action`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      }),
    onSuccess: (_res, vars) => {
      toast.success(`Rollout ${vars.action.toLowerCase().replace('_', ' ')} applied`);
      invalidateAll();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const simulateMutation = useMutation({
    mutationFn: ({
      id,
      mode,
      jobId,
    }: {
      id: string;
      mode: 'STEP_CANARY' | 'VERIFY_ALL_CANARY' | 'INJECT_CANARY_FAILURE' | 'STEP_FLEET' | 'VERIFY_ALL_FLEET';
      jobId?: string;
    }) =>
      apiFetch<{ updatedCount: number; progress: RolloutProgressSummary }>(
        `/telematics/ota/rollouts/${id}/simulate`,
        {
          method: 'POST',
          body: JSON.stringify({ mode, jobId }),
        }
      ),
    onSuccess: (res, vars) => {
      if (res.progress?.shouldAutoHalt) {
        toast.error(res.progress.haltedReason || 'Rollout auto-halted due to failure threshold');
      } else if (vars.mode === 'INJECT_CANARY_FAILURE') {
        toast.warning('Simulated canary flash failure recorded');
      } else {
        toast.success(`Updated ${res.updatedCount} OTA job(s) -> ${res.progress?.nextRolloutStatus}`);
      }
      invalidateAll();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const verifyBatchMutation = useMutation({
    mutationFn: () =>
      apiFetch<{
        checkedCount: number;
        upToDateCount: number;
        outdatedCount: number;
        unknownCount: number;
      }>('/telematics/ota/verify-batch', {
        method: 'POST',
        body: JSON.stringify({
          vendor: verifyVendor === 'ALL' ? undefined : verifyVendor,
          targetReleaseId: verifyReleaseId || undefined,
          simulateCheckIn: true,
        }),
      }),
    onSuccess: (res) => {
      setBatchCheckSummary(res);
      toast.success(
        `Verified ${res.checkedCount} devices (${res.upToDateCount} up to date · ${res.outdatedCount} outdated)`
      );
      invalidateAll();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const openScheduleModal = (preselectRelease?: FirmwareReleaseRecord) => {
    const targetRel = preselectRelease || releases[0] || null;
    if (targetRel) {
      setRolloutReleaseId(targetRel.id);
      setRolloutName(`${targetRel.vendor === 'TELTONIKA' ? 'Teltonika' : 'Queclink'} ${targetRel.version} Rollout`);
    }
    setSelectedDeviceIds([]);
    setRolloutGatewayId('');
    setRolloutScheduleMode('IMMEDIATE');
    setRolloutModalOpen(true);
  };

  if (error) {
    return (
      <QueryErrorBanner
        title="Unable to load firmware OTA scheduler"
        error={error}
        onRetry={() => void refetch()}
      />
    );
  }

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-4 h-80 rounded-xl bg-white/[0.06] animate-pulse border border-white/10" />
        <div className="lg:col-span-8 h-80 rounded-xl bg-white/[0.06] animate-pulse border border-white/10" />
      </div>
    );
  }

  const outdatedCount = devices.filter((d) => d.versionDrift === 'OUTDATED').length;
  const upToDateCount = devices.filter((d) => d.versionDrift === 'UP_TO_DATE').length;
  const activeRolloutCount = rollouts.filter((r) =>
    ['CANARY_ACTIVE', 'CANARY_PASSED', 'FLEET_ACTIVE', 'SCHEDULED'].includes(r.status)
  ).length;

  return (
    <div className="space-y-5">
      {/* Top Toolbar: Summary & Primary OTA Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300 font-mono-tabular">
          <span>{releases.length} firmware builds</span>
          <span>·</span>
          <span>{activeRolloutCount} active rollouts</span>
          <span>·</span>
          <span className="text-emerald-300">{upToDateCount} up to date</span>
          <span>·</span>
          <span className={outdatedCount > 0 ? 'text-amber-300' : 'text-slate-300'}>
            {outdatedCount} outdated
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManage && (
            <Button size="sm" variant="outline" onClick={() => setReleaseModalOpen(true)}>
              <Plus className="w-3.5 h-3.5" />
              <span>Register Firmware Build</span>
            </Button>
          )}
          {canOperate && (
            <Button
              size="sm"
              variant="outline"
              disabled={verifyBatchMutation.isPending}
              onClick={() => {
                setSubTab('verification');
                verifyBatchMutation.mutate();
              }}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Verify Batch Versions</span>
            </Button>
          )}
          {canManage && (
            <Button
              size="sm"
              variant="emerald"
              disabled={releases.length === 0 || devices.length === 0}
              onClick={() => openScheduleModal()}
            >
              <Play className="w-3.5 h-3.5" />
              <span>Schedule OTA Rollout</span>
            </Button>
          )}
        </div>
      </div>

      {/* Sub-navigation tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-white/[0.05] border border-white/12 rounded-xl w-fit">
        {[
          { id: 'rollouts', label: `Staged Rollouts (${rollouts.length})` },
          { id: 'verification', label: `Batch Version Verification (${devices.length})` },
          { id: 'releases', label: `Firmware Catalog (${releases.length})` },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubTab(tab.id as any)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
              subTab === tab.id
                ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: STAGED ROLLOUTS & OTA SIMULATOR */}
      {subTab === 'rollouts' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Campaign List */}
          <GlassCard className="lg:col-span-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-white">Rollout Campaigns</h2>
              <span className="text-[11px] font-mono-tabular text-slate-400">Canary + Fleet Ring</span>
            </div>

            {rollouts.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-400 border-t border-white/10 space-y-2">
                <p>No staged OTA firmware rollouts created yet.</p>
                {canManage && releases.length > 0 && (
                  <Button size="sm" variant="emerald" onClick={() => openScheduleModal()}>
                    Schedule First Rollout
                  </Button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-white/10 border-t border-white/10">
                {rollouts.map((r) => {
                  const active = selectedRollout?.id === r.id;
                  const verifiedTotal = r.progress.canaryVerified + r.progress.fleetVerified;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setSelectedRolloutId(r.id)}
                      className={`w-full text-left py-3 px-2.5 rounded-lg transition-colors cursor-pointer ${
                        active ? 'bg-emerald-500/12' : 'hover:bg-white/[0.04]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm text-white truncate">{r.name}</span>
                        <span className={`text-[11px] font-mono-tabular font-semibold whitespace-nowrap ${formatRolloutTone(r.status)}`}>
                          {r.status}
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] text-slate-300 flex flex-wrap items-center gap-1.5">
                        <span>{r.vendor}</span>
                        <span>·</span>
                        <span className="font-mono-tabular text-slate-200">{r.targetVersion}</span>
                      </div>
                      <div className="mt-1 text-[11px] font-mono-tabular text-slate-400 flex items-center justify-between">
                        <span>
                          Canary {r.progress.canaryVerified}/{r.progress.canaryTotal}
                        </span>
                        <span>
                          Total {verifiedTotal}/{r.progress.total} verified
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </GlassCard>

          {/* Selected Campaign Detail & Simulator */}
          <GlassCard className="lg:col-span-8 space-y-5">
            {!selectedRollout ? (
              <EmptyState
                icon={Download}
                title="No OTA firmware rollout selected"
                description="Schedule a staged canary rollout for Teltonika or Queclink devices to push signed firmware commands and verify version check-ins."
                action={
                  canManage && releases.length > 0 ? (
                    <Button size="sm" variant="emerald" onClick={() => openScheduleModal()}>
                      Schedule OTA Rollout
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-white/10">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-bold text-white">{selectedRollout.name}</h2>
                      <StatusText status={selectedRollout.status} />
                    </div>
                    <div className="text-xs text-slate-300 mt-1 flex flex-wrap items-center gap-1.5 font-mono-tabular">
                      <span>{selectedRollout.vendor}</span>
                      <span>·</span>
                      <span>Target {selectedRollout.targetVersion}</span>
                      <span>·</span>
                      <span>Canary {selectedRollout.canaryPct}%</span>
                      <span>·</span>
                      <span>Auto-halt ≥ {selectedRollout.failureThresholdPct}% failures</span>
                    </div>
                  </div>

                  {canManage && (
                    <div className="flex flex-wrap items-center gap-2">
                      {selectedRollout.progress.heldCount > 0 &&
                        selectedRollout.status !== 'AUTO_HALTED' &&
                        selectedRollout.status !== 'ABORTED' &&
                        selectedRollout.status !== 'PAUSED' && (
                          <Button
                            size="sm"
                            variant="emerald"
                            disabled={promoteRolloutMutation.isPending}
                            onClick={() => promoteRolloutMutation.mutate(selectedRollout.id)}
                          >
                            <ArrowRight className="w-3.5 h-3.5" />
                            <span>Promote to Fleet ({selectedRollout.progress.heldCount})</span>
                          </Button>
                        )}
                      {selectedRollout.status === 'PAUSED' ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={rolloutActionMutation.isPending}
                          onClick={() => rolloutActionMutation.mutate({ id: selectedRollout.id, action: 'RESUME' })}
                        >
                          <Play className="w-3.5 h-3.5" />
                          <span>Resume</span>
                        </Button>
                      ) : (
                        selectedRollout.status !== 'COMPLETED' &&
                        selectedRollout.status !== 'ABORTED' && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={rolloutActionMutation.isPending}
                            onClick={() => rolloutActionMutation.mutate({ id: selectedRollout.id, action: 'PAUSE' })}
                          >
                            <Pause className="w-3.5 h-3.5" />
                            <span>Pause</span>
                          </Button>
                        )
                      )}
                      {(selectedRollout.progress.canaryFailed > 0 ||
                        selectedRollout.progress.fleetFailed > 0 ||
                        selectedRollout.status === 'AUTO_HALTED') && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={rolloutActionMutation.isPending}
                          onClick={() =>
                            rolloutActionMutation.mutate({ id: selectedRollout.id, action: 'RETRY_FAILED' })
                          }
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Retry Failed</span>
                        </Button>
                      )}
                      {selectedRollout.status !== 'COMPLETED' && selectedRollout.status !== 'ABORTED' && (
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={rolloutActionMutation.isPending}
                          onClick={() => rolloutActionMutation.mutate({ id: selectedRollout.id, action: 'ABORT' })}
                        >
                          <span>Abort</span>
                        </Button>
                      )}
                    </div>
                  )}
                </div>

                {selectedRollout.haltedReason && (
                  <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-400/35 text-xs text-rose-200 flex items-start gap-2.5">
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                    <div>
                      <div className="font-semibold text-rose-300">Auto-Halt Safeguard Triggered</div>
                      <p className="mt-0.5">{selectedRollout.haltedReason}</p>
                    </div>
                  </div>
                )}

                {/* Ring Counters */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
                    <div className="text-[11px] text-slate-400">Canary Ring</div>
                    <div className="mt-1 text-base font-bold font-mono-tabular text-white">
                      {selectedRollout.progress.canaryVerified}/{selectedRollout.progress.canaryTotal}
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono-tabular">
                      {selectedRollout.progress.canaryActive} active · {selectedRollout.progress.canaryFailed} failed
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
                    <div className="text-[11px] text-slate-400">Fleet Batch Ring</div>
                    <div className="mt-1 text-base font-bold font-mono-tabular text-white">
                      {selectedRollout.progress.fleetVerified}/{selectedRollout.progress.fleetTotal}
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono-tabular">
                      {selectedRollout.progress.heldCount} held · {selectedRollout.progress.fleetActive} active
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
                    <div className="text-[11px] text-slate-400">Canary Error Rate</div>
                    <div
                      className={`mt-1 text-base font-bold font-mono-tabular ${
                        selectedRollout.progress.canaryFailurePct >= selectedRollout.failureThresholdPct
                          ? 'text-rose-400'
                          : 'text-emerald-300'
                      }`}
                    >
                      {selectedRollout.progress.canaryFailurePct}%
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono-tabular">
                      Limit: {selectedRollout.failureThresholdPct}%
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
                    <div className="text-[11px] text-slate-400">Artifact SHA-256</div>
                    <div className="mt-1 text-xs font-bold font-mono-tabular text-sky-300 truncate">
                      {selectedRollout.checksumSha256.slice(0, 16)}...
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">{selectedRollout.hardwareModel}</div>
                  </div>
                </div>

                {/* Interactive OTA Lifecycle Simulator */}
                {canOperate &&
                  selectedRollout.status !== 'COMPLETED' &&
                  selectedRollout.status !== 'ABORTED' && (
                    <div className="p-3.5 rounded-xl bg-white/[0.03] border border-white/10 space-y-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-white">Interactive OTA Lifecycle Simulator</div>
                          <p className="text-slate-400">
                            Test QUEUED → DISPATCHED → DOWNLOADING → FLASHING → VERIFIED transitions or inject a flash error to validate auto-halt.
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {selectedRollout.progress.canaryActive > 0 && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={simulateMutation.isPending}
                              onClick={() =>
                                simulateMutation.mutate({ id: selectedRollout.id, mode: 'STEP_CANARY' })
                              }
                            >
                              Step Canary Ring
                            </Button>
                            <Button
                              size="sm"
                              variant="emerald"
                              disabled={simulateMutation.isPending}
                              onClick={() =>
                                simulateMutation.mutate({ id: selectedRollout.id, mode: 'VERIFY_ALL_CANARY' })
                              }
                            >
                              Verify All Canary
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              disabled={simulateMutation.isPending}
                              onClick={() =>
                                simulateMutation.mutate({ id: selectedRollout.id, mode: 'INJECT_CANARY_FAILURE' })
                              }
                            >
                              Inject Canary Failure
                            </Button>
                          </>
                        )}
                        {selectedRollout.progress.fleetActive > 0 && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={simulateMutation.isPending}
                              onClick={() =>
                                simulateMutation.mutate({ id: selectedRollout.id, mode: 'STEP_FLEET' })
                              }
                            >
                              Step Fleet Batch
                            </Button>
                            <Button
                              size="sm"
                              variant="emerald"
                              disabled={simulateMutation.isPending}
                              onClick={() =>
                                simulateMutation.mutate({ id: selectedRollout.id, mode: 'VERIFY_ALL_FLEET' })
                              }
                            >
                              Verify All Fleet Batch
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  )}

                {/* Per-Device Job Queue Table */}
                <div className="overflow-x-auto border border-white/10 rounded-xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-white/[0.04] border-b border-white/10 text-slate-300">
                      <tr>
                        <th className="py-2.5 px-3 font-semibold">Ring</th>
                        <th className="py-2.5 px-3 font-semibold">Device IMEI &amp; Vehicle</th>
                        <th className="py-2.5 px-3 font-semibold">Version Path</th>
                        <th className="py-2.5 px-3 font-semibold">Job Status</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Command</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                      {selectedRollout.jobs.map((job) => (
                        <tr key={job.id} className="hover:bg-white/[0.03]">
                          <td className="py-2.5 px-3 font-mono-tabular text-slate-200 whitespace-nowrap">
                            {job.ring === 'CANARY' ? 'Canary' : 'Fleet Batch'}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-mono-tabular font-semibold text-white">
                              {job.vehicleReg} · {job.externalDeviceId}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {job.hardwareModel || selectedRollout.vendor}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono-tabular">
                            <span className="text-slate-400">{job.previousVersion || 'unknown'}</span>
                            <span className="text-slate-500"> → </span>
                            <span className="text-emerald-300">{job.targetVersion}</span>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className={`font-mono-tabular font-semibold ${formatRolloutTone(job.status)}`}>
                              {job.status}
                            </div>
                            {job.errorMessage && (
                              <div className="text-[11px] text-rose-300 max-w-xs">{job.errorMessage}</div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setInspectedCommandJob(job)}
                            >
                              <Terminal className="w-3.5 h-3.5" />
                              <span>Inspect</span>
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </GlassCard>
        </div>
      )}

      {/* TAB 2: BATCH VERSION VERIFICATION MATRIX */}
      {subTab === 'verification' && (
        <GlassCard className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-white">Batch Firmware Version Verification</h2>
              <p className="text-xs text-slate-400">
                Compare live reported firmware strings across Teltonika and Queclink gateways against target signed releases.
              </p>
            </div>
            {canOperate && (
              <Button
                size="sm"
                variant="emerald"
                disabled={verifyBatchMutation.isPending || devices.length === 0}
                onClick={() => verifyBatchMutation.mutate()}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{verifyBatchMutation.isPending ? 'Verifying...' : 'Run Batch Version Audit'}</span>
              </Button>
            )}
          </div>

          {batchCheckSummary && (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-400/30 text-xs text-emerald-200 flex flex-wrap items-center gap-3 font-mono-tabular">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Audited {batchCheckSummary.checkedCount} hardware devices</span>
              <span>·</span>
              <span>{batchCheckSummary.upToDateCount} Up to Date</span>
              <span>·</span>
              <span>{batchCheckSummary.outdatedCount} Outdated</span>
              <span>·</span>
              <span>{batchCheckSummary.unknownCount} Unreported</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
            <Input
              value={verifySearch}
              onChange={(e) => setVerifySearch(e.target.value)}
              placeholder="Search IMEI, plate, model, or version..."
            />
            <SelectInput value={verifyVendor} onChange={(e) => setVerifyVendor(e.target.value as any)}>
              <option value="ALL">All Hardware Vendors</option>
              <option value="TELTONIKA">Teltonika FMB / FMC</option>
              <option value="QUECLINK">Queclink GV Series</option>
            </SelectInput>
            <SelectInput value={verifyDrift} onChange={(e) => setVerifyDrift(e.target.value as any)}>
              <option value="ALL">All Version States</option>
              <option value="OUTDATED">Outdated / Needs OTA</option>
              <option value="UP_TO_DATE">Up to Date</option>
              <option value="UNKNOWN">Unknown Version</option>
            </SelectInput>
            <SelectInput value={verifyReleaseId} onChange={(e) => setVerifyReleaseId(e.target.value)}>
              <option value="">Compare vs. Recommended Release</option>
              {releases.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.vendor} · {r.version}
                </option>
              ))}
            </SelectInput>
          </div>

          {filteredDevices.length === 0 ? (
            <EmptyState
              icon={AlertTriangle}
              title="No hardware gateway devices matched"
              description="Map Teltonika or Queclink IMEIs in Device Mappings or widen your version verification filters."
            />
          ) : (
            <div className="overflow-x-auto border border-white/10 rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-white/[0.04] border-b border-white/10 text-slate-300">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">IMEI / Device</th>
                    <th className="py-2.5 px-3 font-semibold">Vehicle</th>
                    <th className="py-2.5 px-3 font-semibold">Reported Firmware</th>
                    <th className="py-2.5 px-3 font-semibold">Target Release</th>
                    <th className="py-2.5 px-3 font-semibold">Drift Status</th>
                    <th className="py-2.5 px-3 font-semibold">Latest OTA Job</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Last Seen</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {filteredDevices.map((d) => (
                    <tr key={d.id} className="hover:bg-white/[0.03]">
                      <td className="py-2.5 px-3">
                        <div className="font-mono-tabular font-semibold text-white">{d.externalDeviceId}</div>
                        <div className="text-[11px] text-slate-400">
                          {d.hardwareModel || d.vendor || 'OBD-II Gateway'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-mono-tabular font-semibold text-emerald-300">{d.vehicleReg}</div>
                        <div className="text-[11px] text-slate-400">{d.vehicleLabel}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono-tabular text-white">
                        {d.firmwareVersion || 'Unreported'}
                      </td>
                      <td className="py-2.5 px-3 font-mono-tabular text-slate-300">
                        {d.recommendedVersion || '--'}
                      </td>
                      <td className="py-2.5 px-3 font-mono-tabular font-semibold">
                        <span className={formatRolloutTone(d.versionDrift)}>
                          {d.versionDrift === 'UP_TO_DATE'
                            ? 'Up to Date'
                            : d.versionDrift === 'OUTDATED'
                              ? 'Outdated'
                              : 'Unknown'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono-tabular text-[11px]">
                        {d.latestJob ? (
                          <span className={formatRolloutTone(d.latestJob.status)}>
                            {d.latestJob.ring === 'CANARY' ? 'Canary' : 'Fleet'} · {d.latestJob.status}
                          </span>
                        ) : (
                          <span className="text-slate-500">None</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-400">
                        {d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleString() : 'Never'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </GlassCard>
      )}

      {/* TAB 3: FIRMWARE RELEASE CATALOG */}
      {subTab === 'releases' && (
        <GlassCard className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-white">Signed Firmware Release Catalog</h2>
              <p className="text-xs text-slate-400">
                Manage verified Teltonika FMB/FMC and Queclink GV firmware binaries with SHA-256 package integrity digests.
              </p>
            </div>
            {canManage && (
              <Button size="sm" variant="emerald" onClick={() => setReleaseModalOpen(true)}>
                <Plus className="w-3.5 h-3.5" />
                <span>Register Firmware Build</span>
              </Button>
            )}
          </div>

          {releases.length === 0 ? (
            <EmptyState
              icon={Download}
              title="No firmware releases registered"
              description="Add a Teltonika or Queclink HTTPS firmware artifact and SHA-256 digest to begin scheduling canary rollouts."
            />
          ) : (
            <div className="divide-y divide-white/10 border-t border-white/10 text-xs">
              {releases.map((rel) => (
                <div key={rel.id} className="py-4 flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 font-mono-tabular">
                      <span className="text-sm font-bold text-white">{rel.version}</span>
                      <span className="text-slate-400">·</span>
                      <span className="text-sky-300">{rel.vendor}</span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-200">{rel.hardwareModel}</span>
                      {rel.isRecommended && (
                        <>
                          <span className="text-slate-400">·</span>
                          <span className="text-emerald-300 font-semibold">Recommended</span>
                        </>
                      )}
                    </div>
                    {rel.releaseNotes && <p className="text-slate-300">{rel.releaseNotes}</p>}
                    <div className="text-[11px] font-mono-tabular text-slate-400 break-all">
                      URL: {rel.downloadUrl} · SHA-256: {rel.checksumSha256} · {rel.fileSizeKb} KB
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {canManage && (
                      <>
                        <Button size="sm" variant="emerald" onClick={() => openScheduleModal(rel)}>
                          <Play className="w-3.5 h-3.5" />
                          <span>Launch Rollout</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={deleteReleaseMutation.isPending}
                          onClick={() => deleteReleaseMutation.mutate(rel.id)}
                          className="text-rose-300 hover:text-rose-200"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      )}

      {/* REGISTER FIRMWARE RELEASE MODAL */}
      <Modal
        open={releaseModalOpen}
        onOpenChange={setReleaseModalOpen}
        title="Register Hardware Firmware Build"
        description="Publish a verified Teltonika or Queclink firmware package for staged OTA deployment."
        maxWidthClass="max-w-xl"
      >
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel>Hardware Vendor</FieldLabel>
              <SelectInput
                value={relVendor}
                onChange={(e) => {
                  const next = e.target.value as OtaVendor;
                  setRelVendor(next);
                  setRelModel(OTA_VENDOR_META[next].hardwareModels[0]);
                }}
              >
                <option value="TELTONIKA">Teltonika FMB / FMC</option>
                <option value="QUECLINK">Queclink GV Series</option>
              </SelectInput>
            </div>
            <div>
              <FieldLabel>Hardware Model Scope</FieldLabel>
              <Input
                value={relModel}
                onChange={(e) => setRelModel(e.target.value)}
                placeholder={OTA_VENDOR_META[relVendor].hardwareModels[0]}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel>Firmware Version String</FieldLabel>
              <Input
                value={relVersion}
                onChange={(e) => setRelVersion(e.target.value)}
                placeholder={OTA_VENDOR_META[relVendor].sampleVersion}
                className="font-mono-tabular"
              />
            </div>
            <div>
              <FieldLabel>Artifact Size (KB)</FieldLabel>
              <Input
                type="number"
                value={relSizeKb}
                onChange={(e) => setRelSizeKb(e.target.value)}
                className="font-mono-tabular"
              />
            </div>
          </div>

          <div>
            <FieldLabel>HTTPS Binary Download URL</FieldLabel>
            <Input
              value={relUrl}
              onChange={(e) => setRelUrl(e.target.value)}
              placeholder="https://ota.fleetcore.africa/firmware/teltonika/FMC003_03.30.00.bin"
              className="font-mono-tabular"
            />
          </div>

          <div>
            <div className="flex items-center justify-between">
              <FieldLabel>SHA-256 Package Digest (64 hex chars)</FieldLabel>
              <button
                type="button"
                onClick={() => {
                  const seedHex = Array.from(crypto.getRandomValues(new Uint8Array(32)))
                    .map((b) => b.toString(16).padStart(2, '0'))
                    .join('');
                  setRelSha(seedHex);
                }}
                className="text-[11px] text-emerald-300 hover:text-emerald-200 cursor-pointer mb-1"
              >
                Generate SHA-256
              </button>
            </div>
            <Input
              value={relSha}
              onChange={(e) => setRelSha(e.target.value)}
              placeholder="64-character lowercase hex digest"
              className="font-mono-tabular"
            />
          </div>

          <div>
            <FieldLabel>Release Notes (Optional)</FieldLabel>
            <Input
              value={relNotes}
              onChange={(e) => setRelNotes(e.target.value)}
              placeholder="CAN J1979 fuel-rate sampling fix and watchdog stability"
            />
          </div>

          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={relRecommended}
              onChange={(e) => setRelRecommended(e.target.checked)}
              className="h-4 w-4 accent-emerald-500"
            />
            <span className="text-slate-200">Mark as recommended target baseline for {relVendor} batch audits</span>
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setReleaseModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="emerald"
              disabled={!relVersion.trim() || !relUrl.trim() || !relSha.trim() || createReleaseMutation.isPending}
              onClick={() => createReleaseMutation.mutate()}
            >
              {createReleaseMutation.isPending ? 'Saving...' : 'Publish Firmware Build'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* SCHEDULE STAGED OTA ROLLOUT MODAL */}
      <Modal
        open={rolloutModalOpen}
        onOpenChange={setRolloutModalOpen}
        title="Schedule Staged OTA Rollout"
        description="Deploy firmware to a Canary ring first. FleetCore automatically halts promotion if failures exceed your threshold."
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel>Rollout Campaign Name</FieldLabel>
              <Input
                value={rolloutName}
                onChange={(e) => setRolloutName(e.target.value)}
                placeholder="e.g. Queclink GV500MAP R04A12 Canary"
              />
            </div>
            <div>
              <FieldLabel>Target Firmware Release</FieldLabel>
              <SelectInput
                value={selectedReleaseForWizard?.id || ''}
                onChange={(e) => {
                  setRolloutReleaseId(e.target.value);
                  setSelectedDeviceIds([]);
                }}
              >
                {releases.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.vendor} · {r.version} ({r.hardwareModel})
                  </option>
                ))}
              </SelectInput>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <FieldLabel>Gateway Scope</FieldLabel>
              <SelectInput
                value={rolloutGatewayId}
                onChange={(e) => {
                  setRolloutGatewayId(e.target.value);
                  setSelectedDeviceIds([]);
                }}
              >
                <option value="">All Matching Gateways</option>
                {gateways.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </SelectInput>
            </div>
            <div>
              <FieldLabel>Canary Ring Size ({rolloutCanaryPct}%)</FieldLabel>
              <Input
                type="number"
                min={5}
                max={100}
                value={rolloutCanaryPct}
                onChange={(e) => setRolloutCanaryPct(Math.max(5, Math.min(100, Number(e.target.value) || 20)))}
                className="font-mono-tabular"
              />
            </div>
            <div>
              <FieldLabel>Auto-Halt Failure Limit (%)</FieldLabel>
              <Input
                type="number"
                min={5}
                max={100}
                value={rolloutThresholdPct}
                onChange={(e) =>
                  setRolloutThresholdPct(Math.max(5, Math.min(100, Number(e.target.value) || 25)))
                }
                className="font-mono-tabular"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel>Execution Timing</FieldLabel>
              <SelectInput
                value={rolloutScheduleMode}
                onChange={(e) => setRolloutScheduleMode(e.target.value as any)}
              >
                <option value="IMMEDIATE">Immediate Canary Dispatch</option>
                <option value="SCHEDULED">Scheduled Maintenance Window</option>
              </SelectInput>
            </div>
            {rolloutScheduleMode === 'SCHEDULED' && (
              <div>
                <FieldLabel>Start Date &amp; Time</FieldLabel>
                <Input
                  type="datetime-local"
                  value={rolloutScheduledAt}
                  onChange={(e) => setRolloutScheduledAt(e.target.value)}
                />
              </div>
            )}
          </div>

          <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-white">
                Target Devices ({effectiveTargetDevices.length} eligible)
              </span>
              <span className="font-mono-tabular text-emerald-300">
                {wizardPartition.canary.length} Canary · {wizardPartition.fleetBatch.length} Held Fleet Batch
              </span>
            </div>
            {eligibleWizardDevices.length === 0 ? (
              <p className="text-rose-300">
                No active mapped {selectedReleaseForWizard?.vendor} devices found. Map device IMEIs first.
              </p>
            ) : (
              <div className="max-h-40 overflow-y-auto divide-y divide-white/10">
                {eligibleWizardDevices.map((d) => {
                  const checked = selectedDeviceIds.length === 0 || selectedDeviceIds.includes(d.id);
                  return (
                    <label key={d.id} className="flex items-center justify-between py-2 cursor-pointer">
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const base =
                              selectedDeviceIds.length === 0
                                ? eligibleWizardDevices.map((x) => x.id)
                                : selectedDeviceIds;
                            if (e.target.checked) {
                              setSelectedDeviceIds(Array.from(new Set([...base, d.id])));
                            } else {
                              setSelectedDeviceIds(base.filter((id) => id !== d.id));
                            }
                          }}
                          className="h-3.5 w-3.5 accent-emerald-500"
                        />
                        <span className="font-mono-tabular text-white">{d.vehicleReg}</span>
                        <span className="font-mono-tabular text-slate-400">{d.externalDeviceId}</span>
                      </div>
                      <span className="font-mono-tabular text-slate-300">
                        {d.firmwareVersion || 'Unreported'}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setRolloutModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="emerald"
              disabled={
                !rolloutName.trim() ||
                effectiveTargetDevices.length === 0 ||
                createRolloutMutation.isPending
              }
              onClick={() => createRolloutMutation.mutate()}
            >
              {createRolloutMutation.isPending ? 'Scheduling...' : 'Queue Canary Rollout'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* INSPECT VENDOR OTA COMMAND PAYLOAD MODAL */}
      <Modal
        open={Boolean(inspectedCommandJob)}
        onOpenChange={(open) => {
          if (!open) setInspectedCommandJob(null);
        }}
        title={`OTA Command Payload · ${inspectedCommandJob?.vehicleReg || ''}`}
        description={`Device IMEI ${inspectedCommandJob?.externalDeviceId || ''} · Target ${inspectedCommandJob?.targetVersion || ''}`}
      >
        {inspectedCommandJob && (
          <div className="space-y-4 text-xs">
            <div className="text-slate-300">
              Physical gateways retrieve this payload via{' '}
              <code className="text-emerald-300 font-mono-tabular">
                GET /api/v1/telematics/gateway/&lt;slug&gt;/commands?deviceId={inspectedCommandJob.externalDeviceId}
              </code>{' '}
              or operators can send it over SMS/GPRS console.
            </div>
            <pre className="p-3 rounded-xl bg-slate-950/90 border border-white/12 font-mono-tabular text-[11px] text-slate-100 overflow-x-auto whitespace-pre-wrap break-all">
              {inspectedCommandJob.commandPayload}
            </pre>
            <div className="flex justify-end gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => void copyText(inspectedCommandJob.commandPayload, 'OTA command payload')}
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Command</span>
              </Button>
              <Button size="sm" variant="emerald" onClick={() => setInspectedCommandJob(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
