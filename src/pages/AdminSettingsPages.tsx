import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  ArrowUpRight,
  Bell,
  Building2,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  CreditCard,
  Globe,
  KeyRound,
  Layers,
  Link2,
  LogOut,
  Mail,
  Plus,
  Printer,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { resolveEntityRoute, useCardNavigate } from '../lib/navigation.ts';
import { formatMoney, ROLE_LABELS, type RoleKey } from '../shared/rbac.ts';
import {
  buildInviteJoinUrl,
  buildRecoveryUrl,
  type OrganizationUsageSummary,
  type QuotaStatus,
} from '../shared/planQuotas.ts';
import { buildInvoiceReceipt, type ReceiptDocument } from '../shared/receipts.ts';
import {
  MpesaPaymentModal,
  type BillingInvoiceRecord,
} from '../components/MpesaPaymentModal.tsx';
import { ReceiptPreviewModal } from '../components/ReceiptPreviewModal.tsx';
import { OutboundDeliveryPanel, formatDeliveryToast } from '../components/OutboundDeliveryPanel.tsx';
import { PaginationBar, type PaginationMeta } from '../components/PaginationBar.tsx';
import type { OutboundDispatchSummary, OutboundProviderStatus } from '../shared/outboundAlerts.ts';
import {
  Button,
  EmptyState,
  FieldLabel,
  GlassCard,
  Input,
  InteractiveGlassCard,
  MaasaiDivider,
  Modal,
  SelectInput,
  StatusText,
} from '../components/ui/primitives.tsx';

// ---------------------------------------------------------------------------
// 1. NOTIFICATIONS & COMPLIANCE ALERTS PAGE
// ---------------------------------------------------------------------------
export function NotificationsPage() {
  const { activeOrg, apiFetch, can } = useAuth();
  const cardNavigate = useCardNavigate();
  const qc = useQueryClient();
  const canOpenDelivery = can('org:manage') || can('audit:read');

  const { data, isLoading } = useQuery({
    queryKey: ['notifications-page', activeOrg?.id],
    queryFn: () =>
      apiFetch<{
        notifications: any[];
        unreadCount: number;
        preferences: {
          inAppEnabled: boolean;
          emailEnabled: boolean;
          smsEnabled?: boolean;
          complianceAlerts: boolean;
          fuelAnomalies: boolean;
          tripUpdates: boolean;
          maintenanceReminders: boolean;
          telematicsAlerts?: boolean;
        };
        providerStatus?: OutboundProviderStatus;
      }>('/notifications'),
    enabled: Boolean(activeOrg?.id),
  });

  const [prefs, setPrefs] = useState({
    inAppEnabled: true,
    emailEnabled: true,
    smsEnabled: false,
    complianceAlerts: true,
    fuelAnomalies: true,
    tripUpdates: true,
    maintenanceReminders: true,
    telematicsAlerts: true,
  });

  useEffect(() => {
    if (data?.preferences) {
      setPrefs({
        inAppEnabled: data.preferences.inAppEnabled,
        emailEnabled: data.preferences.emailEnabled,
        smsEnabled: Boolean(data.preferences.smsEnabled),
        complianceAlerts: data.preferences.complianceAlerts,
        fuelAnomalies: data.preferences.fuelAnomalies,
        tripUpdates: data.preferences.tripUpdates,
        maintenanceReminders: data.preferences.maintenanceReminders,
        telematicsAlerts: data.preferences.telematicsAlerts ?? true,
      });
    }
  }, [data?.preferences]);

  const scanMutation = useMutation({
    mutationFn: () => apiFetch<{ newAlerts: number }>('/notifications/scan', { method: 'POST' }),
    onSuccess: (res) => {
      toast.success(
        res.newAlerts > 0
          ? `Compliance scan generated ${res.newAlerts} new alerts`
          : 'All fleet compliance records are up to date'
      );
      qc.invalidateQueries({ queryKey: ['notifications-page'] });
      qc.invalidateQueries({ queryKey: ['notifications-badge'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const markReadMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/notifications/${id}/read`, { method: 'POST' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notifications-page'] });
      qc.invalidateQueries({ queryKey: ['notifications-badge'] });
    },
  });

  const markAllMutation = useMutation({
    mutationFn: () => apiFetch('/notifications/read-all', { method: 'POST' }),
    onSuccess: () => {
      toast.success('All notifications marked as read');
      qc.invalidateQueries({ queryKey: ['notifications-page'] });
      qc.invalidateQueries({ queryKey: ['notifications-badge'] });
    },
  });

  const savePrefsMutation = useMutation({
    mutationFn: (nextPrefs: typeof prefs) =>
      apiFetch('/notifications/preferences', {
        method: 'PUT',
        body: JSON.stringify(nextPrefs),
      }),
    onSuccess: () => {
      toast.success('Alert preferences updated');
      qc.invalidateQueries({ queryKey: ['notifications-page'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const items = data?.notifications || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-white font-display">Alerts &amp; Compliance Feed</h1>
          <p className="text-sm text-slate-300">
            Automated NTSA licence, vehicle insurance, fuel variance, and workshop reminders.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {canOpenDelivery && (
            <Link to="/app/settings?tab=delivery">
              <Button variant="outline" size="sm" className="whitespace-nowrap shrink-0">
                <Mail className="w-4 h-4" />
                <span>Email / SMS Delivery</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </Button>
            </Link>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => scanMutation.mutate()}
            disabled={scanMutation.isPending}
          >
            <RefreshCw className={`w-4 h-4 ${scanMutation.isPending ? 'animate-spin' : ''}`} />
            <span>Run Compliance Scan</span>
          </Button>
          <Button
            variant="emerald"
            size="sm"
            onClick={() => markAllMutation.mutate()}
            disabled={!data?.unreadCount || markAllMutation.isPending}
          >
            <CheckCheck className="w-4 h-4" />
            <span>Mark All Read</span>
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-3">
          {isLoading ? (
            <GlassCard className="text-sm text-slate-300">Loading compliance alerts...</GlassCard>
          ) : items.length === 0 ? (
            <EmptyState
              icon={Bell}
              title="No active alerts"
              description="Run a compliance scan to check NTSA inspection renewals, driver licences, and insurance deadlines."
            />
          ) : (
            items.map((n) => (
              <InteractiveGlassCard
                key={n.id}
                ariaLabel={`Open ${n.title}`}
                onClick={() => cardNavigate(resolveEntityRoute(n.entityType, n.entityId))}
                className={`flex items-start justify-between gap-4 ${
                  n.isRead ? 'opacity-80' : 'ring-1 ring-emerald-400/40 bg-emerald-500/[0.06]'
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <StatusText status={n.severity || 'INFO'} />
                    <span className="text-slate-500">·</span>
                    <span className="font-medium text-slate-300">{String(n.category || 'GENERAL').replace(/_/g, ' ')}</span>
                    <span className="text-slate-500">·</span>
                    <span className="font-mono-tabular text-slate-400">
                      {new Date(n.createdAt).toLocaleString()}
                    </span>
                    {!n.isRead && <span className="text-emerald-400 font-semibold">· Unread</span>}
                  </div>
                  <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
                    <span>{n.title}</span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-white transition-colors shrink-0" />
                  </h3>
                  <p className="text-xs text-slate-300 leading-relaxed">{n.message}</p>
                </div>
                {!n.isRead && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => markReadMutation.mutate(n.id)}
                  >
                    Mark read
                  </Button>
                )}
              </InteractiveGlassCard>
            ))
          )}
        </div>

        <GlassCard className="h-fit space-y-4">
          <div>
            <h2 className="text-base font-bold text-white">Notification Channels</h2>
            <p className="text-xs text-slate-400 mt-0.5">Configure how your workspace delivers alerts.</p>
          </div>
          <div className="space-y-3 text-sm">
            {[
              { key: 'inAppEnabled', label: 'In-App Command Center Alerts' },
              { key: 'emailEnabled', label: 'Email Alerts & Weekly Digest' },
              { key: 'smsEnabled', label: 'SMS Alerts for Critical Events' },
              { key: 'complianceAlerts', label: 'NTSA & Insurance Expiry Warnings' },
              { key: 'telematicsAlerts', label: 'Offline Tracker & Telematics Alerts' },
              { key: 'fuelAnomalies', label: 'Fuel Efficiency & Fraud Anomalies' },
              { key: 'tripUpdates', label: 'Dispatch & Trip State Transitions' },
              { key: 'maintenanceReminders', label: 'Preventive Service Reminders' },
            ].map((row) => (
              <label
                key={row.key}
                className="flex items-center justify-between gap-3 py-2 border-b border-white/10 last:border-0 cursor-pointer"
              >
                <span className="text-xs font-medium text-slate-200">{row.label}</span>
                <input
                  type="checkbox"
                  checked={prefs[row.key as keyof typeof prefs]}
                  onChange={(e) =>
                    setPrefs((prev) => ({ ...prev, [row.key]: e.target.checked }))
                  }
                  className="h-4 w-4 accent-emerald-500 cursor-pointer"
                />
              </label>
            ))}
          </div>
          <Button
            variant="emerald"
            className="w-full"
            onClick={() => savePrefsMutation.mutate(prefs)}
            disabled={savePrefsMutation.isPending}
          >
            Save Preferences
          </Button>
        </GlassCard>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 2. ORGANIZATION SETTINGS, DEPARTMENTS, TEAM & RBAC MATRIX PAGE
// ---------------------------------------------------------------------------
type SettingsTab = 'general' | 'delivery' | 'team' | 'roles' | 'security';

function isSettingsTab(value: string | null): value is SettingsTab {
  return value === 'general' || value === 'delivery' || value === 'team' || value === 'roles' || value === 'security';
}

function quotaBarFillClass(status: QuotaStatus): string {
  if (status === 'EXCEEDED') return 'bg-rose-500';
  if (status === 'WARNING') return 'bg-amber-400';
  return 'bg-emerald-500';
}

function quotaStatusText(status: QuotaStatus): string {
  if (status === 'EXCEEDED') return 'LIMIT REACHED';
  if (status === 'WARNING') return 'NEAR_LIMIT';
  return 'NOMINAL';
}

function formatAuditAction(action: string): string {
  return action
    .toLowerCase()
    .split('_')
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ''))
    .join(' ');
}

function summarizeAuditValues(values: Record<string, unknown> | null | undefined): string {
  if (!values || typeof values !== 'object') return '—';
  const parts: string[] = [];
  if (typeof values.provider === 'string') parts.push(`Provider: ${values.provider}`);
  if (typeof values.targetEmail === 'string') parts.push(`Target: ${values.targetEmail}`);
  if (typeof values.tokenVersion === 'number') parts.push(`Epoch v${values.tokenVersion}`);
  if (typeof values.disconnectedSockets === 'number' && values.disconnectedSockets > 0) {
    parts.push(`${values.disconnectedSockets} socket${values.disconnectedSockets === 1 ? '' : 's'} closed`);
  }
  if (typeof values.reason === 'string') parts.push(values.reason);
  return parts.length > 0 ? parts.join(' · ') : '—';
}

function formatUptime(seconds?: number): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (hrs >= 24) {
    const days = Math.floor(hrs / 24);
    return `${days}d ${hrs % 24}h`;
  }
  return hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
}

export function OrganizationSettingsPage() {
  const { user, activeOrg, can, apiFetch, refreshSession, revokeAllSessions } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const qc = useQueryClient();

  const canManageUsers = can('users:manage');
  const canManageOrg = can('org:manage');
  const canViewDelivery = canManageOrg || can('audit:read');
  const defaultTab: SettingsTab = canManageOrg || canManageUsers ? 'general' : 'security';

  const [tab, setTab] = useState<SettingsTab>(() => {
    const param = searchParams.get('tab');
    return isSettingsTab(param) ? param : defaultTab;
  });

  useEffect(() => {
    const param = searchParams.get('tab');
    if (isSettingsTab(param)) {
      setTab(param);
    } else if (!param) {
      setTab(defaultTab);
    }
  }, [searchParams, defaultTab]);

  const handleSelectTab = (next: SettingsTab) => {
    setTab(next);
    setSearchParams({ tab: next }, { replace: true });
  };

  const [inviteOpen, setInviteOpen] = useState(false);
  const [revokeAllModalOpen, setRevokeAllModalOpen] = useState(false);
  const [revokingAll, setRevokingAll] = useState(false);
  const [deptName, setDeptName] = useState('');
  const [deptCode, setDeptCode] = useState('');

  // Settings form state
  const [orgName, setOrgName] = useState('');
  const [industry, setIndustry] = useState('');
  const [country, setCountry] = useState('Kenya');
  const [currency, setCurrency] = useState<'KES' | 'USD' | 'UGX' | 'TZS' | 'EUR'>('KES');
  const [distanceUnit, setDistanceUnit] = useState<'km' | 'mi'>('km');
  const [fuelUnit, setFuelUnit] = useState<'litres' | 'gallons'>('litres');
  const [thresholdPct, setThresholdPct] = useState('25');
  const [kraPin, setKraPin] = useState('');

  // Invite & recovery form state
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<RoleKey>('FLEET_MANAGER');
  const [latestInviteInfo, setLatestInviteInfo] = useState<{
    email: string;
    role: string;
    token: string;
    expiresAt: string;
    delivery?: OutboundDispatchSummary | null;
  } | null>(null);
  const [recoveryCodeInfo, setRecoveryCodeInfo] = useState<{
    code: string;
    email: string;
    expiresAt: string;
    delivery?: { email: OutboundDispatchSummary | null; sms: OutboundDispatchSummary | null } | null;
  } | null>(null);

  const { data: orgData } = useQuery({
    queryKey: ['org-current', activeOrg?.id],
    queryFn: () => apiFetch<{ organization: any; departments: any[] }>('/organizations/current'),
    enabled: Boolean(activeOrg?.id),
  });

  const { data: teamData } = useQuery({
    queryKey: ['org-team', activeOrg?.id],
    queryFn: () =>
      apiFetch<{
        members: any[];
        invitations: any[];
        rolesCatalog: any[];
        usage?: OrganizationUsageSummary;
      }>('/team'),
    enabled: Boolean(activeOrg?.id) && canManageUsers,
  });

  const sessionAuditQuery = useQuery({
    queryKey: ['auth-session-audit', user?.id, activeOrg?.id],
    queryFn: () =>
      apiFetch<{
        email: string;
        authProvider: string;
        isDemoSession: boolean;
        tokenVersion: number;
        activeWebSocketClients: number;
        lastUpdatedAt: string | null;
        createdAt: string | null;
        events: Array<{
          id: string;
          action: string;
          entityType: string | null;
          actorEmail: string | null;
          ipAddress: string | null;
          newValues: Record<string, unknown> | null;
          createdAt: string;
        }>;
      }>('/auth/sessions/audit'),
    enabled: Boolean(user) && tab === 'security',
  });

  const systemHealthQuery = useQuery({
    queryKey: ['system-health', activeOrg?.id],
    queryFn: () =>
      apiFetch<{
        status: 'HEALTHY' | 'DEGRADED';
        checkedAt: string;
        uptimeSec?: number;
        database: { connected: boolean; latencyMs: number };
        indexes: {
          healthy: boolean;
          totalPresent: number;
          totalRequired: number;
        };
        watchdog: {
          started: boolean;
          running: boolean;
          lastRunAt: string | null;
          lastRunSummary: {
            orgsChecked: number;
            complianceAlertsCreated: number;
            silentGatewayAlertsCreated: number;
          } | null;
        };
        websocketClients: number;
        readiness?: {
          ready: boolean;
          nodeEnv: string;
          warnings: string[];
          checks: Array<{
            key: string;
            label: string;
            configured: boolean;
            required: boolean;
            status: 'READY' | 'WARNING' | 'MISSING';
            detail: string;
          }>;
        };
      }>('/system/health'),
    enabled: Boolean(activeOrg?.id) && canManageOrg,
  });

  const runSystemScanMutation = useMutation({
    mutationFn: () =>
      apiFetch<{
        complianceAlertsCreated: number;
        silentGatewayAlertsCreated: number;
        totalCreated: number;
      }>('/system/compliance-scan', { method: 'POST' }),
    onSuccess: (res) => {
      toast.success(
        `Scan complete: ${res.complianceAlertsCreated} compliance, ${res.silentGatewayAlertsCreated} offline gateway alerts`
      );
      qc.invalidateQueries({ queryKey: ['system-health'] });
      qc.invalidateQueries({ queryKey: ['notifications-badge'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  useEffect(() => {
    if (orgData?.organization) {
      const o = orgData.organization;
      setOrgName(o.name || '');
      setIndustry(o.industry || '');
      setCountry(o.country || 'Kenya');
      setCurrency((o.currency || 'KES') as any);
      setDistanceUnit((o.distanceUnit || 'km') as any);
      setFuelUnit((o.fuelUnit || 'litres') as any);
      setThresholdPct(String(o.fuelAnomalyThresholdPct ?? '25'));
      setKraPin(o.registrationPin || '');
    }
  }, [orgData?.organization]);

  const updateOrgMutation = useMutation({
    mutationFn: () =>
      apiFetch('/organizations/current', {
        method: 'PATCH',
        body: JSON.stringify({
          name: orgName,
          industry,
          country,
          currency,
          distanceUnit,
          fuelUnit,
          fuelAnomalyThresholdPct: Number(thresholdPct),
          registrationPin: kraPin,
        }),
      }),
    onSuccess: async () => {
      toast.success('Organization settings saved');
      qc.invalidateQueries({ queryKey: ['org-current'] });
      await refreshSession();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const createDeptMutation = useMutation({
    mutationFn: () =>
      apiFetch('/departments', {
        method: 'POST',
        body: JSON.stringify({ name: deptName, costCenterCode: deptCode || undefined }),
      }),
    onSuccess: () => {
      toast.success('Department created');
      setDeptName('');
      setDeptCode('');
      qc.invalidateQueries({ queryKey: ['org-current'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const inviteMutation = useMutation({
    mutationFn: () =>
      apiFetch<{
        invitation: { email: string; role: string; token: string; expiresAt: string };
        usage?: OrganizationUsageSummary;
        delivery?: OutboundDispatchSummary | null;
      }>('/team/invite', {
        method: 'POST',
        body: JSON.stringify({ email: inviteEmail, role: inviteRole }),
      }),
    onSuccess: (res) => {
      const inv = res?.invitation;
      if (inv?.token) {
        setLatestInviteInfo({
          email: inv.email,
          role: inv.role,
          token: inv.token,
          expiresAt: inv.expiresAt,
          delivery: res.delivery ?? null,
        });
      }
      const outcome = formatDeliveryToast(res.delivery, `Invitation created for ${inv?.email || inviteEmail}.`);
      if (outcome.level === 'success') toast.success(outcome.message);
      else if (outcome.level === 'error') toast.error(outcome.message);
      else toast.info(outcome.message);
      setInviteEmail('');
      setInviteOpen(false);
      qc.invalidateQueries({ queryKey: ['org-team'] });
      qc.invalidateQueries({ queryKey: ['billing-overview'] });
      qc.invalidateQueries({ queryKey: ['outbound-delivery-logs'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const resendInviteMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ ok: boolean; email: string; delivery?: OutboundDispatchSummary | null }>(
        `/team/invitations/${id}/resend`,
        { method: 'POST' }
      ),
    onSuccess: (res) => {
      const outcome = formatDeliveryToast(res.delivery, `Invite resend for ${res.email}.`);
      if (outcome.level === 'success') toast.success(outcome.message);
      else if (outcome.level === 'error') toast.error(outcome.message);
      else toast.info(outcome.message);
      qc.invalidateQueries({ queryKey: ['outbound-delivery-logs'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const revokeInviteMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ ok: boolean; invitation?: { email: string; token: string } }>(
        `/team/invitations/${id}`,
        { method: 'DELETE' }
      ),
    onSuccess: (res) => {
      if (res?.invitation?.token && latestInviteInfo?.token === res.invitation.token) {
        setLatestInviteInfo(null);
      }
      toast.success(
        res?.invitation?.email ? `Invitation revoked for ${res.invitation.email}` : 'Invitation revoked'
      );
      qc.invalidateQueries({ queryKey: ['org-team'] });
      qc.invalidateQueries({ queryKey: ['billing-overview'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const updateMemberMutation = useMutation({
    mutationFn: ({ id, role, status }: { id: string; role?: string; status?: string }) =>
      apiFetch(`/team/members/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ role, status }),
      }),
    onSuccess: () => {
      toast.success('Member permissions updated');
      qc.invalidateQueries({ queryKey: ['org-team'] });
      qc.invalidateQueries({ queryKey: ['billing-overview'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const revokeMemberSessionsMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ ok: boolean; email: string; tokenVersion: number; disconnectedSockets: number }>(
        `/team/members/${id}/revoke-sessions`,
        { method: 'POST' }
      ),
    onSuccess: (res) => {
      const suffix =
        res.disconnectedSockets > 0
          ? ` (${res.disconnectedSockets} live connection${res.disconnectedSockets === 1 ? '' : 's'} closed)`
          : '';
      toast.success(`All sessions revoked for ${res.email}${suffix}`);
      qc.invalidateQueries({ queryKey: ['auth-session-audit'] });
      qc.invalidateQueries({ queryKey: ['system-health'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const issueRecoveryMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch<{
        code: string;
        email: string;
        expiresAt: string;
        delivery?: { email: OutboundDispatchSummary | null; sms: OutboundDispatchSummary | null } | null;
      }>(`/team/members/${id}/reset-code`, { method: 'POST' }),
    onSuccess: (res) => {
      setRecoveryCodeInfo(res);
      const outcome = formatDeliveryToast(res.delivery?.email, `Recovery code issued for ${res.email}.`);
      if (outcome.level === 'success') toast.success(outcome.message);
      else toast.info(outcome.message);
      qc.invalidateQueries({ queryKey: ['outbound-delivery-logs'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const handleRevokeAllSessions = async () => {
    setRevokingAll(true);
    try {
      await revokeAllSessions();
      setRevokeAllModalOpen(false);
      toast.success('Signed out of all devices. Please sign in again.');
      navigate('/login');
    } catch (err: any) {
      toast.error(err?.message || 'Unable to revoke active sessions');
    } finally {
      setRevokingAll(false);
    }
  };

  const copyToClipboard = async (value: string, successLabel: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(successLabel);
    } catch {
      toast.info(`Copy manually: ${value}`);
    }
  };

  const seatUsage = teamData?.usage && !teamData.usage.users.unlimited ? teamData.usage : null;
  const seatLimitReached = Boolean(seatUsage && seatUsage.users.status === 'EXCEEDED');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-white font-display">Workspace &amp; Access Control</h1>
          <p className="text-sm text-slate-300">
            Configure multi-tenant preferences, departments, team memberships, and 8-role RBAC rules.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {can('tracking:read') && (
            <Link to="/app/telematics-gateways">
              <Button variant="outline" size="sm">
                <Cpu className="w-3.5 h-3.5" />
                <span>Hardware Gateways</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </Button>
            </Link>
          )}
          <div className="flex items-center gap-1.5 bg-white/[0.05] border border-white/12 rounded-xl p-1 overflow-x-auto max-w-full">
            {(
              [
                { id: 'general', label: 'Organization & Units', icon: Building2 },
                ...(canViewDelivery ? [{ id: 'delivery' as const, label: 'Alerts & Delivery', icon: Mail }] : []),
                { id: 'team', label: 'Team & Invitations', icon: Users },
                { id: 'roles', label: 'RBAC Matrix', icon: ShieldCheck },
                { id: 'security', label: 'Security & Sessions', icon: KeyRound },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  onClick={() => handleSelectTab(item.id)}
                  className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                    tab === item.id
                      ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
                      : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {tab === 'delivery' && <OutboundDeliveryPanel />}

      {tab === 'general' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <GlassCard className="lg:col-span-2 space-y-4">
            <h2 className="text-base font-bold text-white">Organization Profile &amp; Regional Units</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <FieldLabel>Organization Name</FieldLabel>
                <Input value={orgName} onChange={(e) => setOrgName(e.target.value)} disabled={!can('org:manage')} />
              </div>
              <div>
                <FieldLabel>Industry Sector</FieldLabel>
                <Input value={industry} onChange={(e) => setIndustry(e.target.value)} disabled={!can('org:manage')} />
              </div>
              <div>
                <FieldLabel>Country</FieldLabel>
                <Input value={country} onChange={(e) => setCountry(e.target.value)} disabled={!can('org:manage')} />
              </div>
              <div>
                <FieldLabel>KRA PIN / Tax Registration</FieldLabel>
                <Input value={kraPin} onChange={(e) => setKraPin(e.target.value)} placeholder="P051..." disabled={!can('org:manage')} />
              </div>
              <div>
                <FieldLabel>Reporting Currency</FieldLabel>
                <SelectInput
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as any)}
                  disabled={!can('org:manage')}
                >
                  <option value="KES">KSh (Kenyan Shilling)</option>
                  <option value="USD">USD (US Dollar)</option>
                  <option value="UGX">UGX (Ugandan Shilling)</option>
                  <option value="TZS">TZS (Tanzanian Shilling)</option>
                  <option value="EUR">EUR (Euro)</option>
                </SelectInput>
              </div>
              <div>
                <FieldLabel>Distance Unit</FieldLabel>
                <SelectInput
                  value={distanceUnit}
                  onChange={(e) => setDistanceUnit(e.target.value as any)}
                  disabled={!can('org:manage')}
                >
                  <option value="km">Kilometres (km)</option>
                  <option value="mi">Miles (mi)</option>
                </SelectInput>
              </div>
              <div>
                <FieldLabel>Fuel Volume Unit</FieldLabel>
                <SelectInput
                  value={fuelUnit}
                  onChange={(e) => setFuelUnit(e.target.value as any)}
                  disabled={!can('org:manage')}
                >
                  <option value="litres">Litres (L)</option>
                  <option value="gallons">Gallons (gal)</option>
                </SelectInput>
              </div>
              <div>
                <FieldLabel>Fuel Anomaly Variance Threshold (%)</FieldLabel>
                <Input
                  type="number"
                  min={5}
                  max={80}
                  value={thresholdPct}
                  onChange={(e) => setThresholdPct(e.target.value)}
                  disabled={!can('org:manage')}
                />
              </div>
            </div>
            {can('org:manage') && (
              <div className="pt-2">
                <Button
                  variant="emerald"
                  onClick={() => updateOrgMutation.mutate()}
                  disabled={updateOrgMutation.isPending}
                >
                  Save Organization Configuration
                </Button>
              </div>
            )}
          </GlassCard>

          <GlassCard className="space-y-4">
            <h2 className="text-base font-bold text-white">Cost Centers &amp; Departments</h2>
            <div className="space-y-2">
              {(orgData?.departments || []).map((d) => (
                <div
                  key={d.id}
                  className="flex items-center justify-between px-3 py-2.5 rounded-lg bg-white/[0.04] border border-white/12 text-xs"
                >
                  <span className="font-semibold text-white">{d.name}</span>
                  <span className="font-mono-tabular text-slate-400">{d.costCenterCode || 'GENERAL'}</span>
                </div>
              ))}
            </div>
            {can('org:manage') && (
              <div className="pt-2 border-t border-white/10 space-y-2.5">
                <FieldLabel>Add Department</FieldLabel>
                <Input
                  placeholder="e.g. Rift Valley Cold-Chain"
                  value={deptName}
                  onChange={(e) => setDeptName(e.target.value)}
                />
                <Input
                  placeholder="Cost center (e.g. CC-05)"
                  value={deptCode}
                  onChange={(e) => setDeptCode(e.target.value)}
                />
                <Button
                  variant="emerald"
                  size="sm"
                  className="w-full"
                  disabled={!deptName.trim() || createDeptMutation.isPending}
                  onClick={() => createDeptMutation.mutate()}
                >
                  <Plus className="w-4 h-4" />
                  <span>Create Department</span>
                </Button>
              </div>
            )}
          </GlassCard>

          {canManageOrg && (
            <GlassCard className="lg:col-span-3 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-white">
                    Database Indexing, Compliance Watchdog &amp; Platform Health
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Live PostgreSQL composite index verification, automated compliance sweep status, and active telemetry sockets.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={runSystemScanMutation.isPending}
                  onClick={() => runSystemScanMutation.mutate()}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${runSystemScanMutation.isPending ? 'animate-spin' : ''}`} />
                  <span>Run Compliance &amp; Gateway Scan</span>
                </Button>
              </div>

              {systemHealthQuery.data ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
                    <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10">
                      <div className="text-slate-400">PostgreSQL Health</div>
                      <div className="text-base font-bold font-mono-tabular mt-1 flex items-center gap-2">
                        <StatusText status={systemHealthQuery.data.status} />
                        <span className="text-slate-300">· {systemHealthQuery.data.database.latencyMs} ms</span>
                      </div>
                      {typeof systemHealthQuery.data.uptimeSec === 'number' && (
                        <div className="text-[11px] text-slate-400 font-mono-tabular mt-0.5">
                          Uptime {formatUptime(systemHealthQuery.data.uptimeSec)}
                        </div>
                      )}
                    </div>
                    <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10">
                      <div className="text-slate-400">Composite Indexes</div>
                      <div className="text-base font-bold font-mono-tabular text-white mt-1">
                        {systemHealthQuery.data.indexes.totalPresent} / {systemHealthQuery.data.indexes.totalRequired} active
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {systemHealthQuery.data.indexes.healthy ? 'All required indexes online' : 'Index verification needed'}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10">
                      <div className="text-slate-400">Background Watchdog</div>
                      <div className="text-base font-bold font-mono-tabular text-sky-300 mt-1">
                        {systemHealthQuery.data.watchdog.running
                          ? 'Scanning...'
                          : systemHealthQuery.data.watchdog.started
                            ? 'Active'
                            : 'Standby'}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono-tabular mt-0.5">
                        {systemHealthQuery.data.watchdog.lastRunAt
                          ? `Last sweep ${new Date(systemHealthQuery.data.watchdog.lastRunAt).toLocaleTimeString()}`
                          : 'Awaiting first sweep'}
                      </div>
                      {systemHealthQuery.data.watchdog.lastRunSummary && (
                        <div className="text-[11px] text-slate-400 font-mono-tabular mt-0.5">
                          {systemHealthQuery.data.watchdog.lastRunSummary.orgsChecked} orgs ·{' '}
                          {systemHealthQuery.data.watchdog.lastRunSummary.complianceAlertsCreated} compliance ·{' '}
                          {systemHealthQuery.data.watchdog.lastRunSummary.silentGatewayAlertsCreated} gateways
                        </div>
                      )}
                    </div>
                    <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10">
                      <div className="text-slate-400">Authenticated WS Clients</div>
                      <div className="text-base font-bold font-mono-tabular text-white mt-1">
                        {systemHealthQuery.data.websocketClients}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        Live telemetry subscribers
                      </div>
                    </div>
                  </div>

                  {systemHealthQuery.data.readiness?.checks && systemHealthQuery.data.readiness.checks.length > 0 && (
                    <div className="border-t border-white/10 pt-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-white">Environment &amp; Readiness</span>
                        <span className="text-slate-400 font-mono-tabular">
                          Runtime: {systemHealthQuery.data.readiness.nodeEnv} ·{' '}
                          <StatusText status={systemHealthQuery.data.readiness.ready ? 'READY' : 'DEGRADED'} />
                        </span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 text-xs">
                        {systemHealthQuery.data.readiness.checks.map((check) => (
                          <div
                            key={check.key}
                            className="p-3 rounded-xl bg-white/[0.025] border border-white/10 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-white truncate">{check.label}</span>
                              <StatusText status={check.status === 'WARNING' ? 'NOTICE' : check.status} />
                            </div>
                            <p className="text-[11px] text-slate-400 leading-relaxed">{check.detail}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-xs text-slate-400">Checking database index and watchdog status...</div>
              )}
            </GlassCard>
          )}
        </div>
      )}

      {tab === 'team' && (
        <div className="space-y-5">
          {!canManageUsers ? (
            <EmptyState
              icon={ShieldAlert}
              title="Team administration restricted"
              description="Only Organization Owners and Super Admins can manage workspace members and invitations."
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-bold text-white">Active Workspace Members</h2>
                <Button
                  variant="emerald"
                  size="sm"
                  disabled={seatLimitReached}
                  onClick={() => setInviteOpen(true)}
                >
                  <UserPlus className="w-4 h-4" />
                  <span>{seatLimitReached ? 'Seat Limit Reached' : 'Invite Member'}</span>
                </Button>
              </div>

              {seatUsage && (
                <GlassCard className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-white">Team Seat Quota</span>
                      <span className="text-slate-500">·</span>
                      <span className="font-mono-tabular text-slate-200 font-semibold">
                        {seatUsage.userSeatsUsed} / {seatUsage.userLimit} seats
                      </span>
                      <span className="text-slate-500">·</span>
                      <span className="text-slate-400 font-mono-tabular">
                        {seatUsage.activeUserCount} active · {seatUsage.pendingInviteCount} pending
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <StatusText status={quotaStatusText(seatUsage.users.status)} />
                      {seatUsage.users.status !== 'NOMINAL' && (
                        <Link
                          to="/app/billing"
                          className="font-semibold text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <span>Upgrade Plan</span>
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </Link>
                      )}
                    </div>
                  </div>
                  <div className="h-2 w-full rounded-sm bg-white/10 overflow-hidden">
                    <div
                      className={`h-full transition-all ${quotaBarFillClass(seatUsage.users.status)}`}
                      style={{ width: `${seatUsage.users.percentUsed}%` }}
                    />
                  </div>
                  {seatLimitReached && (
                    <p className="text-[11px] text-rose-300">
                      Your {seatUsage.planName} plan allows up to {seatUsage.userLimit} team seats (including pending invitations). Revoke an unused invitation or upgrade your plan to add more members.
                    </p>
                  )}
                </GlassCard>
              )}

              {latestInviteInfo && (
                <GlassCard className="border border-sky-400/35 bg-sky-500/10 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="text-xs font-bold uppercase tracking-wider text-sky-300">
                      Invitation Ready to Share
                    </div>
                    <p className="text-xs text-slate-200">
                      Share the direct join link or invite code with{' '}
                      <span className="font-semibold text-white">{latestInviteInfo.email}</span> (
                      {ROLE_LABELS[latestInviteInfo.role as RoleKey] || latestInviteInfo.role}). Expires{' '}
                      <span className="font-mono-tabular">
                        {new Date(latestInviteInfo.expiresAt).toLocaleDateString()}
                      </span>
                      .
                    </p>
                    {latestInviteInfo.delivery && (
                      <p className="text-[11px] text-sky-200/90">
                        {latestInviteInfo.delivery.status === 'SENT'
                          ? `Invitation email sent automatically via ${latestInviteInfo.delivery.provider}. You can also copy the link below.`
                          : latestInviteInfo.delivery.status === 'SKIPPED_DEMO'
                            ? 'Demo workspace: external email suppressed and logged in Alerts & Delivery. Share the link below manually.'
                            : 'Email provider not configured or rejected — share the link below manually.'}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="emerald"
                      size="sm"
                      className="whitespace-nowrap shrink-0"
                      onClick={() =>
                        copyToClipboard(
                          buildInviteJoinUrl(
                            window.location.origin,
                            latestInviteInfo.token,
                            latestInviteInfo.email
                          ),
                          `Join link copied for ${latestInviteInfo.email}`
                        )
                      }
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      <span>Copy Join Link</span>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="whitespace-nowrap shrink-0"
                      onClick={() =>
                        copyToClipboard(
                          latestInviteInfo.token,
                          `Invite code copied for ${latestInviteInfo.email}`
                        )
                      }
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Code</span>
                    </Button>
                    <button
                      type="button"
                      onClick={() => setLatestInviteInfo(null)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                      aria-label="Dismiss invitation banner"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </GlassCard>
              )}

              {recoveryCodeInfo && (
                <GlassCard className="border border-emerald-400/35 bg-emerald-500/10 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                      One-Time Password Recovery Code
                    </div>
                    <p className="text-xs text-slate-200">
                      Share this single-use code with <span className="font-semibold text-white">{recoveryCodeInfo.email}</span>.
                      Expires at{' '}
                      <span className="font-mono-tabular">
                        {new Date(recoveryCodeInfo.expiresAt).toLocaleTimeString()}
                      </span>
                      .
                    </p>
                    {recoveryCodeInfo.delivery?.email && (
                      <p className="text-[11px] text-emerald-200/90">
                        {recoveryCodeInfo.delivery.email.status === 'SENT'
                          ? `Recovery email sent via ${recoveryCodeInfo.delivery.email.provider}${recoveryCodeInfo.delivery.sms?.status === 'SENT' ? ' and SMS delivered' : ''}.`
                          : recoveryCodeInfo.delivery.email.status === 'SKIPPED_DEMO'
                            ? 'Demo workspace: external email suppressed (code redacted in delivery log).'
                            : 'Email provider not configured — share this code or recovery link manually.'}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="px-3 py-1.5 rounded-lg bg-slate-950/70 border border-white/15 text-sm font-mono-tabular font-bold tracking-widest text-emerald-300">
                      {recoveryCodeInfo.code}
                    </code>
                    <Button
                      variant="emerald"
                      size="sm"
                      className="whitespace-nowrap shrink-0"
                      onClick={() =>
                        copyToClipboard(
                          buildRecoveryUrl(
                            window.location.origin,
                            recoveryCodeInfo.email,
                            recoveryCodeInfo.code
                          ),
                          `Recovery link copied for ${recoveryCodeInfo.email}`
                        )
                      }
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      <span>Copy Recovery Link</span>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="whitespace-nowrap shrink-0"
                      onClick={() =>
                        copyToClipboard(
                          recoveryCodeInfo.code,
                          `Recovery code copied for ${recoveryCodeInfo.email}`
                        )
                      }
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Code</span>
                    </Button>
                    <button
                      type="button"
                      onClick={() => setRecoveryCodeInfo(null)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                      aria-label="Dismiss recovery code"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </GlassCard>
              )}

              <GlassCard className="overflow-x-auto p-0">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-white/10 bg-white/[0.04] text-slate-400 uppercase">
                    <tr>
                      <th className="py-3 px-4">Member</th>
                      <th className="py-3 px-4">Email</th>
                      <th className="py-3 px-4">Assigned Role</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {(teamData?.members || []).map((m) => (
                      <tr key={m.id} className="hover:bg-white/[0.04]">
                        <td className="py-3 px-4 font-semibold text-white">{m.fullName}</td>
                        <td className="py-3 px-4 text-slate-300">{m.email}</td>
                        <td className="py-3 px-4">
                          {can('roles:manage') ? (
                            <SelectInput
                              className="h-8 text-xs max-w-[200px]"
                              value={m.role}
                              onChange={(e) =>
                                updateMemberMutation.mutate({ id: m.id, role: e.target.value })
                              }
                            >
                              {Object.keys(ROLE_LABELS).map((rk) => (
                                <option key={rk} value={rk}>
                                  {ROLE_LABELS[rk as RoleKey]}
                                </option>
                              ))}
                            </SelectInput>
                          ) : (
                            <span className="text-slate-200">{ROLE_LABELS[m.role as RoleKey] || m.role}</span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <StatusText status={m.status} />
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center justify-end gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              className="whitespace-nowrap shrink-0"
                              disabled={revokeMemberSessionsMutation.isPending}
                              onClick={() => revokeMemberSessionsMutation.mutate(m.id)}
                            >
                              <LogOut className="w-3.5 h-3.5" />
                              <span>Revoke Sessions</span>
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              className="whitespace-nowrap shrink-0"
                              disabled={issueRecoveryMutation.isPending}
                              onClick={() => issueRecoveryMutation.mutate(m.id)}
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              <span>Recovery Code</span>
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </GlassCard>

              <GlassCard className="space-y-3">
                <h3 className="text-sm font-bold text-white">Pending &amp; Issued Invitations</h3>
                {(teamData?.invitations || []).length === 0 ? (
                  <p className="text-xs text-slate-400">No invitations sent yet.</p>
                ) : (
                  <div className="divide-y divide-white/10 text-xs">
                    {(teamData?.invitations || []).map((inv) => (
                      <div key={inv.id} className="py-2.5 flex flex-wrap items-center justify-between gap-4">
                        <div className="space-y-1 min-w-0">
                          <div className="font-semibold text-white">{inv.email}</div>
                          <div className="text-slate-400">
                            Role: {ROLE_LABELS[inv.role as RoleKey] || inv.role} · Expires{' '}
                            {new Date(inv.expiresAt).toLocaleDateString()}
                          </div>
                          {inv.status === 'PENDING' && inv.token && (
                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              <span className="text-slate-400">Invite Code:</span>
                              <code className="px-2 py-0.5 rounded bg-white/[0.06] border border-white/12 font-mono-tabular text-[11px] text-emerald-300">
                                {inv.token}
                              </code>
                            </div>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {inv.status === 'PENDING' && inv.token && (
                            <>
                              <Button
                                variant="emerald"
                                size="sm"
                                className="whitespace-nowrap shrink-0"
                                onClick={() =>
                                  copyToClipboard(
                                    buildInviteJoinUrl(window.location.origin, inv.token, inv.email),
                                    `Join link copied for ${inv.email}`
                                  )
                                }
                              >
                                <Link2 className="w-3.5 h-3.5" />
                                <span>Copy Join Link</span>
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                className="whitespace-nowrap shrink-0"
                                onClick={() =>
                                  copyToClipboard(inv.token, `Invite code copied for ${inv.email}`)
                                }
                              >
                                <Copy className="w-3.5 h-3.5" />
                                <span>Copy Code</span>
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                className="whitespace-nowrap shrink-0"
                                disabled={resendInviteMutation.isPending}
                                onClick={() => resendInviteMutation.mutate(inv.id)}
                              >
                                <Send className="w-3.5 h-3.5" />
                                <span>Resend Email</span>
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                className="whitespace-nowrap shrink-0 text-rose-300 border-rose-400/30 hover:bg-rose-500/10"
                                disabled={revokeInviteMutation.isPending}
                                onClick={() => revokeInviteMutation.mutate(inv.id)}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Revoke</span>
                              </Button>
                            </>
                          )}
                          <StatusText status={inv.status} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </GlassCard>
            </>
          )}
        </div>
      )}

      {tab === 'roles' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(teamData?.rolesCatalog ||
            (Object.keys(ROLE_LABELS) as RoleKey[]).map((key) => ({
              key,
              label: ROLE_LABELS[key],
              description: '',
              permissions: [],
            }))
          ).map((r) => (
            <GlassCard key={r.key} className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-white">{r.label}</h3>
                <span className="font-mono-tabular text-[11px] text-emerald-400">{r.key}</span>
              </div>
              {r.description && <p className="text-xs text-slate-300">{r.description}</p>}
              {r.permissions?.length > 0 && (
                <div className="text-[11px] text-slate-400 font-mono-tabular leading-relaxed">
                  {r.permissions.join(' · ')}
                </div>
              )}
            </GlassCard>
          ))}
        </div>
      )}

      {tab === 'security' && (
        <div className="space-y-5">
          <GlassCard className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-base font-bold text-white">Active Sessions &amp; Global Sign-Out</h2>
                <p className="text-xs text-slate-300 max-w-2xl">
                  Revoking sessions immediately invalidates active sign-in tokens and disconnects live telemetry sockets across every browser and device.
                </p>
              </div>
              <Button
                variant="danger"
                size="sm"
                className="whitespace-nowrap shrink-0"
                disabled={Boolean(user?.isDemoSession) || revokingAll}
                onClick={() => setRevokeAllModalOpen(true)}
              >
                <LogOut className="w-4 h-4" />
                <span>Sign Out All Devices</span>
              </Button>
            </div>

            {user?.isDemoSession && (
              <p className="text-xs text-amber-300">
                Demo sandbox sessions are isolated to this browser and expire automatically. Sign in with a workspace account to manage cross-device sessions.
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10">
                <div className="text-slate-400">Signed-In Account</div>
                <div className="text-sm font-semibold text-white mt-1 truncate">
                  {sessionAuditQuery.data?.email || user?.email || '—'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10">
                <div className="text-slate-400">Authentication Method</div>
                <div className="text-sm font-semibold text-white mt-1 uppercase">
                  {sessionAuditQuery.data?.authProvider ||
                    (user?.isDemoSession ? 'DEMO' : user?.authProvider || 'LOCAL')}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10">
                <div className="text-slate-400">Session Epoch</div>
                <div className="text-sm font-bold font-mono-tabular text-emerald-400 mt-1">
                  v{sessionAuditQuery.data?.tokenVersion ?? user?.tokenVersion ?? 1}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10">
                <div className="text-slate-400">Active Live Sockets</div>
                <div className="text-sm font-bold font-mono-tabular text-white mt-1">
                  {sessionAuditQuery.data?.activeWebSocketClients ?? 0}
                </div>
              </div>
            </div>
          </GlassCard>

          <GlassCard className="p-0 overflow-hidden">
            <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-white">Recent Session &amp; Access Audit</h3>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void sessionAuditQuery.refetch()}
                disabled={sessionAuditQuery.isFetching}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${sessionAuditQuery.isFetching ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </Button>
            </div>
            {sessionAuditQuery.isLoading ? (
              <div className="p-4 text-xs text-slate-400">Loading session audit trail...</div>
            ) : (sessionAuditQuery.data?.events || []).length === 0 ? (
              <div className="p-4 text-xs text-slate-400">No session events recorded yet for this account.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-white/10 bg-white/[0.04] text-slate-400 uppercase">
                    <tr>
                      <th className="py-3 px-4">Event</th>
                      <th className="py-3 px-4">Actor</th>
                      <th className="py-3 px-4">IP Address</th>
                      <th className="py-3 px-4">Details</th>
                      <th className="py-3 px-4 text-right">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {(sessionAuditQuery.data?.events || []).map((ev) => (
                      <tr key={ev.id} className="hover:bg-white/[0.03]">
                        <td className="py-2.5 px-4 font-semibold text-white whitespace-nowrap">
                          {formatAuditAction(ev.action)}
                        </td>
                        <td className="py-2.5 px-4 text-slate-300">{ev.actorEmail || '—'}</td>
                        <td className="py-2.5 px-4 text-slate-400 font-mono-tabular">{ev.ipAddress || '—'}</td>
                        <td className="py-2.5 px-4 text-slate-300">{summarizeAuditValues(ev.newValues)}</td>
                        <td className="py-2.5 px-4 text-right text-slate-400 font-mono-tabular whitespace-nowrap">
                          {new Date(ev.createdAt).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </GlassCard>
        </div>
      )}

      <Modal
        open={inviteOpen}
        onOpenChange={setInviteOpen}
        title="Invite Team Member"
        description="Send an organization-scoped invitation with an explicit FleetCore role."
      >
        <div className="space-y-4">
          <div>
            <FieldLabel>Work Email Address</FieldLabel>
            <Input
              type="email"
              placeholder="operations@company.co.ke"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
            />
          </div>
          <div>
            <FieldLabel>Assigned Role</FieldLabel>
            <SelectInput value={inviteRole} onChange={(e) => setInviteRole(e.target.value as RoleKey)}>
              {(Object.keys(ROLE_LABELS) as RoleKey[])
                .filter((r) => r !== 'SUPER_ADMIN')
                .map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
            </SelectInput>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setInviteOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="emerald"
              disabled={!inviteEmail.includes('@') || inviteMutation.isPending}
              onClick={() => inviteMutation.mutate()}
            >
              Send Invitation
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={revokeAllModalOpen}
        onOpenChange={(open) => {
          if (!revokingAll) setRevokeAllModalOpen(open);
        }}
        title="Sign Out of All Devices?"
        description="Every active session and live telemetry connection for your account will be ended immediately, including this browser."
      >
        <div className="space-y-4">
          <p className="text-xs text-slate-300 leading-relaxed">
            You will be redirected to the sign-in screen to authenticate again. Use this if you signed in on a shared dispatch terminal or suspect unauthorized access.
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" disabled={revokingAll} onClick={() => setRevokeAllModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" disabled={revokingAll} onClick={() => void handleRevokeAllSessions()}>
              <LogOut className="w-4 h-4" />
              <span>{revokingAll ? 'Signing Out...' : 'Confirm Sign Out All'}</span>
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 3. BILLING, SUBSCRIPTIONS & M-PESA DARAJA ADAPTER PAGE
// ---------------------------------------------------------------------------
export function BillingPage() {
  const { activeOrg, can, apiFetch } = useAuth();
  const cardNavigate = useCardNavigate();
  const qc = useQueryClient();
  const [mpesaPhone, setMpesaPhone] = useState('254712345678');
  const [selectedInvoice, setSelectedInvoice] = useState<BillingInvoiceRecord | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [expandedInvoiceId, setExpandedInvoiceId] = useState<string | null>(null);
  const [activeReceipt, setActiveReceipt] = useState<ReceiptDocument | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['billing-overview', activeOrg?.id],
    queryFn: () =>
      apiFetch<{
        subscription: any;
        currentPlan: any;
        plans: any[];
        invoices: BillingInvoiceRecord[];
        usage: OrganizationUsageSummary;
        mpesaConfigured: boolean;
        mpesaEnvironment?: 'sandbox' | 'production';
      }>('/billing/overview'),
    enabled: Boolean(activeOrg?.id),
  });

  useEffect(() => {
    if (data?.subscription?.mpesaPhone) {
      setMpesaPhone(data.subscription.mpesaPhone);
    }
  }, [data?.subscription?.mpesaPhone]);

  const changePlanMutation = useMutation({
    mutationFn: (planCode: string) =>
      apiFetch<{
        invoice: BillingInvoiceRecord;
        message: string;
      }>('/billing/change-plan', {
        method: 'POST',
        body: JSON.stringify({ planCode, mpesaPhone, initiateStk: false }),
      }),
    onSuccess: (res) => {
      toast.success(res.message);
      qc.invalidateQueries({ queryKey: ['billing-overview'] });
      if (res.invoice && can('billing:manage')) {
        setSelectedInvoice(res.invoice);
        setModalOpen(true);
      }
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const currentPlan = data?.currentPlan;
  const sub = data?.subscription;
  const mpesaEnvironment = data?.mpesaEnvironment || 'sandbox';

  const openPaymentModal = (inv: BillingInvoiceRecord) => {
    setSelectedInvoice(inv);
    setModalOpen(true);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-white font-display">Subscription &amp; M-Pesa Billing</h1>
        <p className="text-sm text-slate-300">
          Transparent Kenyan Shilling (KSh) plans with fleet quota tracking and Safaricom Daraja STK Push billing.
        </p>
        <MaasaiDivider className="mt-3 max-w-[200px] opacity-85" />
      </div>

      {isLoading ? (
        <GlassCard className="text-sm text-slate-300">Loading subscription details...</GlassCard>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            <InteractiveGlassCard
              ariaLabel="Jump to Subscription Plans"
              onClick={() => cardNavigate('#billing-plans')}
              className="space-y-1.5"
            >
              <div className="text-xs text-slate-400 flex items-center justify-between">
                <span>Current Plan</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-white transition-colors" />
              </div>
              <div className="text-lg font-bold text-white">{currentPlan?.name || 'Trial'}</div>
              <div className="text-xs text-emerald-400 font-mono-tabular font-semibold">
                {currentPlan ? formatMoney(Number(currentPlan.monthlyPriceKes), 'KES') + '/mo' : '—'}
              </div>
              <div className="text-xs text-slate-300 flex flex-wrap items-center gap-1.5">
                <StatusText status={sub?.status || 'TRIAL'} />
                {sub?.currentPeriodEnd && (
                  <span className="text-[11px] text-slate-400 font-mono-tabular">
                    · Ends {new Date(sub.currentPeriodEnd).toLocaleDateString()}
                  </span>
                )}
              </div>
            </InteractiveGlassCard>
            <InteractiveGlassCard
              ariaLabel="Open Fleet Vehicles"
              onClick={() => cardNavigate('/app/vehicles', 'vehicles:read', 'Fleet Vehicles')}
              className="space-y-1.5"
            >
              <div className="text-xs text-slate-400 flex items-center justify-between">
                <span>Active Vehicles / Limit</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-white transition-colors" />
              </div>
              <div className="text-lg font-bold font-mono-tabular text-white">
                {data?.usage.vehicleCount ?? 0} /{' '}
                {data?.usage.vehicles.unlimited ? 'Unlimited' : (data?.usage.vehicleLimit ?? currentPlan?.vehicleLimit ?? '—')}
              </div>
              {data?.usage && !data.usage.vehicles.unlimited && (
                <div className="h-1.5 w-full rounded-sm bg-white/10 overflow-hidden">
                  <div
                    className={`h-full transition-all ${quotaBarFillClass(data.usage.vehicles.status)}`}
                    style={{ width: `${data.usage.vehicles.percentUsed}%` }}
                  />
                </div>
              )}
              <div className="text-xs text-slate-300">
                <StatusText status={data?.usage ? quotaStatusText(data.usage.vehicles.status) : 'NOMINAL'} />
              </div>
            </InteractiveGlassCard>
            <InteractiveGlassCard
              ariaLabel="Open Team & Invitations"
              onClick={() => cardNavigate('/app/settings?tab=team', 'users:manage', 'Team & Invitations')}
              className="space-y-1.5"
            >
              <div className="text-xs text-slate-400 flex items-center justify-between">
                <span>Team Seats / Limit</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-white transition-colors" />
              </div>
              <div className="text-lg font-bold font-mono-tabular text-white">
                {data?.usage.userSeatsUsed ?? 0} /{' '}
                {data?.usage.users.unlimited ? 'Unlimited' : (data?.usage.userLimit ?? currentPlan?.userLimit ?? '—')}
              </div>
              {data?.usage && !data.usage.users.unlimited && (
                <div className="h-1.5 w-full rounded-sm bg-white/10 overflow-hidden">
                  <div
                    className={`h-full transition-all ${quotaBarFillClass(data.usage.users.status)}`}
                    style={{ width: `${data.usage.users.percentUsed}%` }}
                  />
                </div>
              )}
              <div className="text-xs text-slate-300 flex flex-wrap items-center gap-1.5">
                <StatusText status={data?.usage ? quotaStatusText(data.usage.users.status) : 'NOMINAL'} />
                {data?.usage && (
                  <span className="text-[11px] text-slate-400 font-mono-tabular">
                    · {data.usage.activeUserCount} active + {data.usage.pendingInviteCount} pending
                  </span>
                )}
              </div>
            </InteractiveGlassCard>
            <InteractiveGlassCard
              ariaLabel="Jump to M-Pesa Invoices"
              onClick={() => cardNavigate('#billing-invoices')}
              className="space-y-1.5"
            >
              <div className="text-xs text-slate-400 flex items-center justify-between gap-1.5">
                <span className="flex items-center gap-1.5">
                  <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
                  <span>M-Pesa Daraja Integration</span>
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-white transition-colors" />
              </div>
              <div className="text-sm font-bold text-white">
                {data?.mpesaConfigured
                  ? `Live Daraja (${mpesaEnvironment})`
                  : 'Sandbox Mode · Secrets Unconfigured'}
              </div>
              <div className="text-xs text-slate-400">
                Subscriptions auto-activate on verified M-Pesa callback.
              </div>
            </InteractiveGlassCard>
          </div>

          {data?.usage &&
            ((!data.usage.vehicles.unlimited && data.usage.vehicles.status === 'EXCEEDED') ||
              (!data.usage.users.unlimited && data.usage.users.status === 'EXCEEDED')) && (
              <GlassCard className="border border-rose-400/35 bg-rose-500/10 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-0.5 text-xs">
                  <div className="font-bold text-rose-300">Plan Quota Reached</div>
                  <p className="text-slate-200">
                    {!data.usage.vehicles.unlimited && data.usage.vehicles.status === 'EXCEEDED'
                      ? `Vehicle limit reached (${data.usage.vehicleCount}/${data.usage.vehicleLimit}). `
                      : ''}
                    {!data.usage.users.unlimited && data.usage.users.status === 'EXCEEDED'
                      ? `Team seat limit reached (${data.usage.userSeatsUsed}/${data.usage.userLimit}). `
                      : ''}
                    Upgrade to a higher tier below to keep onboarding units and staff.
                  </p>
                </div>
                <Button variant="emerald" size="sm" onClick={() => cardNavigate('#billing-plans')}>
                  Review Plans
                </Button>
              </GlassCard>
            )}

          <div id="billing-plans">
            <GlassCard className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-white">Available FleetCore Tiers</h2>
                <p className="text-xs text-slate-300">
                  Select a tier to issue an M-Pesa invoice and trigger an STK Push prompt.
                </p>
              </div>
              <div className="w-full sm:w-64">
                <FieldLabel>Default M-Pesa Phone (2547...)</FieldLabel>
                <Input
                  value={mpesaPhone}
                  onChange={(e) => setMpesaPhone(e.target.value)}
                  className="font-mono-tabular"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 pt-2">
              {(data?.plans || []).map((plan) => {
                const isCurrent = currentPlan?.code === plan.code;
                return (
                  <div
                    key={plan.id}
                    className={`rounded-xl p-4 border flex flex-col justify-between gap-4 ${
                      isCurrent
                        ? 'bg-emerald-500/[0.10] border-emerald-400/50 ring-1 ring-emerald-400/40'
                        : 'bg-white/[0.04] border-white/12'
                    }`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-sm text-white">{plan.name}</span>
                        {isCurrent && <span className="text-[11px] font-semibold text-emerald-400">Active</span>}
                      </div>
                      <div className="text-xl font-bold font-mono-tabular text-white">
                        {formatMoney(Number(plan.monthlyPriceKes), 'KES')}
                        <span className="text-xs font-normal text-slate-400">/mo</span>
                      </div>
                      <div className="text-xs text-slate-300 font-mono-tabular">
                        Up to {plan.vehicleLimit} vehicles · {plan.userLimit} users
                      </div>
                      <ul className="text-xs text-slate-300 space-y-1 pt-1">
                        {(plan.features || []).map((f: string) => (
                          <li key={f}>· {f}</li>
                        ))}
                      </ul>
                    </div>
                    {can('billing:manage') && (
                      <Button
                        variant={isCurrent ? 'outline' : 'emerald'}
                        size="sm"
                        className="w-full"
                        disabled={isCurrent || changePlanMutation.isPending}
                        onClick={() => changePlanMutation.mutate(plan.code)}
                      >
                        <CreditCard className="w-3.5 h-3.5" />
                        <span>{isCurrent ? 'Current Plan' : 'Switch & Invoice'}</span>
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
            </GlassCard>
          </div>

          <div id="billing-invoices">
            <GlassCard className="space-y-3 overflow-x-auto">
              <h2 className="text-base font-bold text-white">Billing Invoices &amp; M-Pesa Transactions</h2>
            {(data?.invoices || []).length === 0 ? (
              <p className="text-xs text-slate-400">No subscription invoices issued yet.</p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/10 text-slate-400 uppercase">
                  <tr>
                    <th className="py-2.5 pr-4">Invoice #</th>
                    <th className="py-2.5 pr-4">Amount</th>
                    <th className="py-2.5 pr-4">M-Pesa Receipt</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 pr-4">Issued</th>
                    <th className="py-2.5 pr-4">Notes</th>
                    <th className="py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {(data?.invoices || []).map((inv) => {
                    const txList = inv.transactions || [];
                    const isExpanded = expandedInvoiceId === inv.id;
                    const receipt = inv.latestMpesaReceipt || inv.providerRef;
                    return (
                      <React.Fragment key={inv.id}>
                        <tr className="hover:bg-white/[0.04]">
                          <td className="py-2.5 pr-4 font-mono-tabular font-semibold text-white whitespace-nowrap">
                            {inv.invoiceNumber}
                          </td>
                          <td className="py-2.5 pr-4 font-mono-tabular text-slate-200 whitespace-nowrap">
                            {formatMoney(Number(inv.amountKes), inv.currency)}
                          </td>
                          <td className="py-2.5 pr-4 font-mono-tabular text-emerald-400 whitespace-nowrap">
                            {receipt || '—'}
                          </td>
                          <td className="py-2.5 pr-4 whitespace-nowrap">
                            <StatusText status={inv.status} />
                          </td>
                          <td className="py-2.5 pr-4 font-mono-tabular text-slate-400 whitespace-nowrap">
                            {new Date(inv.issuedAt).toLocaleDateString()}
                          </td>
                          <td className="py-2.5 pr-4 max-w-xs">
                            <span className={inv.status === 'FAILED' && inv.lastError ? 'text-rose-400' : 'text-slate-300'}>
                              {inv.status === 'FAILED' && inv.lastError ? inv.lastError : inv.notes}
                            </span>
                          </td>
                          <td className="py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() =>
                                  setActiveReceipt(
                                    buildInvoiceReceipt({
                                      invoice: inv,
                                      organizationName: activeOrg?.name || 'FleetCore Workspace',
                                      currency: inv.currency || activeOrg?.currency || 'KES',
                                    })
                                  )
                                }
                              >
                                <Printer className="w-3.5 h-3.5" />
                                <span>Receipt</span>
                              </Button>
                              {txList.length > 0 && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setExpandedInvoiceId(isExpanded ? null : inv.id)}
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronRight className="w-3.5 h-3.5" />
                                  )}
                                  <span>STK ({txList.length})</span>
                                </Button>
                              )}
                              {inv.status !== 'PAID' && can('billing:manage') && (
                                <Button
                                  variant={inv.status === 'FAILED' ? 'outline' : 'emerald'}
                                  size="sm"
                                  onClick={() => openPaymentModal(inv)}
                                >
                                  <Smartphone className="w-3.5 h-3.5" />
                                  <span>
                                    {inv.status === 'FAILED'
                                      ? 'Retry STK'
                                      : inv.status === 'PROCESSING'
                                        ? 'Track STK'
                                        : 'Pay via M-Pesa'}
                                  </span>
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                        {isExpanded && txList.length > 0 && (
                          <tr className="bg-white/[0.03]">
                            <td colSpan={7} className="px-4 py-3">
                              <div className="text-[11px] font-semibold text-slate-300 uppercase mb-2">
                                M-Pesa STK Push Attempts · {inv.invoiceNumber}
                              </div>
                              <div className="space-y-1.5">
                                {txList.map((tx) => (
                                  <div
                                    key={tx.id}
                                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/12 bg-[#070E1C]/80 px-3 py-2 text-[11px]"
                                  >
                                    <div className="flex flex-wrap items-center gap-3">
                                      <StatusText status={tx.status} />
                                      <span className="font-mono-tabular text-slate-200">{tx.phoneNumber}</span>
                                      <span className="font-mono-tabular text-slate-400">
                                        {tx.checkoutRequestId}
                                      </span>
                                      {tx.isSandbox && (
                                        <span className="text-amber-300 font-medium">Sandbox</span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-3 text-slate-300">
                                      {tx.mpesaReceiptNumber && (
                                        <span className="font-mono-tabular font-semibold text-emerald-400">
                                          {tx.mpesaReceiptNumber}
                                        </span>
                                      )}
                                      <span className="truncate max-w-xs">{tx.resultDesc || '—'}</span>
                                      <span className="font-mono-tabular text-slate-400">
                                        {new Date(tx.createdAt).toLocaleString()}
                                      </span>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            )}
            </GlassCard>
          </div>
        </>
      )}

      <MpesaPaymentModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        invoice={selectedInvoice}
        defaultPhone={mpesaPhone}
        mpesaConfigured={Boolean(data?.mpesaConfigured)}
        mpesaEnvironment={mpesaEnvironment}
      />

      <ReceiptPreviewModal receipt={activeReceipt} onClose={() => setActiveReceipt(null)} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// 4. IMMUTABLE AUDIT LOGS PAGE
// ---------------------------------------------------------------------------
export function AuditLogsPage() {
  const { activeOrg, apiFetch } = useAuth();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const { data, isLoading } = useQuery({
    queryKey: ['audit-logs', activeOrg?.id, search, page],
    queryFn: () =>
      apiFetch<{ logs: any[]; pagination?: PaginationMeta }>(
        `/audit-logs?search=${encodeURIComponent(search)}&page=${page}&limit=25`
      ),
    enabled: Boolean(activeOrg?.id),
  });

  const logs = data?.logs || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-white font-display">Immutable Audit Trail</h1>
          <p className="text-sm text-slate-300">
            Organization-scoped security &amp; operational activity log for compliance verification.
          </p>
        </div>
        <div className="w-full sm:w-72">
          <Input
            placeholder="Filter by action, actor, or entity..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </div>
      </div>

      <GlassCard className="overflow-x-auto p-0">
        {isLoading ? (
          <div className="p-6 text-sm text-slate-300">Loading audit logs...</div>
        ) : logs.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">No matching audit entries found.</div>
        ) : (
          <>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/10 bg-white/[0.04] text-slate-400 uppercase">
                <tr>
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Actor</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Entity</th>
                  <th className="py-3 px-4">Reference ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-white/[0.04]">
                    <td className="py-3 px-4 font-mono-tabular text-slate-400 whitespace-nowrap">
                      {new Date(log.createdAt).toLocaleString()}
                    </td>
                    <td className="py-3 px-4 font-medium text-white">{log.actorEmail || 'system'}</td>
                    <td className="py-3 px-4 font-mono-tabular font-semibold text-emerald-400">{log.action}</td>
                    <td className="py-3 px-4 text-slate-300">{log.entityType}</td>
                    <td className="py-3 px-4 font-mono-tabular text-slate-400">{log.entityId || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <PaginationBar pagination={data?.pagination} onPageChange={setPage} itemLabel="audit entries" />
          </>
        )}
      </GlassCard>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 5. PLATFORM SUPER ADMIN CONSOLE PAGE
// ---------------------------------------------------------------------------
export function SuperAdminPage() {
  const { apiFetch } = useAuth();
  const cardNavigate = useCardNavigate();
  const qc = useQueryClient();

  const { data, isLoading, error } = useQuery({
    queryKey: ['super-admin-overview'],
    queryFn: () =>
      apiFetch<{
        metrics: {
          totalOrganizations: number;
          activeOrganizations: number;
          totalVehicles: number;
          totalTrips: number;
        };
        organizations: any[];
        plans: any[];
        auditLogs: any[];
      }>('/super-admin/overview'),
  });

  const toggleOrgMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'ACTIVE' | 'SUSPENDED' }) =>
      apiFetch(`/super-admin/organizations/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      toast.success('Organization status updated');
      qc.invalidateQueries({ queryKey: ['super-admin-overview'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  if (error) {
    return (
      <EmptyState
        icon={ShieldAlert}
        title="Platform Super Admin Access Required"
        description={(error as Error).message || 'Switch to the Super Admin role to manage platform tenants.'}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-white font-display">Platform Super Admin Console</h1>
        <p className="text-sm text-slate-300">
          Multi-tenant governance, tenant suspension controls, and subscription tier limits.
        </p>
      </div>

      {isLoading ? (
        <GlassCard className="text-sm text-slate-300">Loading platform metrics...</GlassCard>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <InteractiveGlassCard
              ariaLabel="View Tenant Organizations"
              onClick={() => cardNavigate('#tenant-organizations')}
            >
              <div className="text-xs text-slate-400 flex items-center justify-between gap-1.5">
                <span className="flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Total Tenants</span>
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-white transition-colors" />
              </div>
              <div className="text-2xl font-bold font-mono-tabular text-white mt-1">
                {data?.metrics.totalOrganizations ?? 0}
              </div>
            </InteractiveGlassCard>
            <InteractiveGlassCard
              ariaLabel="View Active Tenants"
              onClick={() => cardNavigate('#tenant-organizations')}
            >
              <div className="text-xs text-slate-400 flex items-center justify-between">
                <span>Active Tenants</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-white transition-colors" />
              </div>
              <div className="text-2xl font-bold font-mono-tabular text-emerald-400 mt-1">
                {data?.metrics.activeOrganizations ?? 0}
              </div>
            </InteractiveGlassCard>
            <InteractiveGlassCard
              ariaLabel="Open Fleet Vehicles"
              onClick={() => cardNavigate('/app/vehicles', 'vehicles:read', 'Fleet Vehicles')}
            >
              <div className="text-xs text-slate-400 flex items-center justify-between">
                <span>Registered Fleet Assets</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-white transition-colors" />
              </div>
              <div className="text-2xl font-bold font-mono-tabular text-white mt-1">
                {data?.metrics.totalVehicles ?? 0}
              </div>
            </InteractiveGlassCard>
            <InteractiveGlassCard
              ariaLabel="Open Trips and Dispatch"
              onClick={() => cardNavigate('/app/trips', 'trips:read', 'Trips & Dispatch')}
            >
              <div className="text-xs text-slate-400 flex items-center justify-between gap-1.5">
                <span className="flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-sky-400" />
                  <span>Total Platform Trips</span>
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-white transition-colors" />
              </div>
              <div className="text-2xl font-bold font-mono-tabular text-white mt-1">
                {data?.metrics.totalTrips ?? 0}
              </div>
            </InteractiveGlassCard>
          </div>

          <div id="tenant-organizations">
            <GlassCard className="overflow-x-auto p-0">
            <div className="p-4 border-b border-white/10 flex items-center justify-between">
              <h2 className="text-sm font-bold text-white">Tenant Organizations</h2>
            </div>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/10 bg-white/[0.04] text-slate-400 uppercase">
                <tr>
                  <th className="py-3 px-4">Organization</th>
                  <th className="py-3 px-4">Industry / Country</th>
                  <th className="py-3 px-4">Currency</th>
                  <th className="py-3 px-4">Mode</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Governance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {(data?.organizations || []).map((org) => (
                  <tr key={org.id} className="hover:bg-white/[0.04]">
                    <td className="py-3 px-4 font-semibold text-white">{org.name}</td>
                    <td className="py-3 px-4 text-slate-300">
                      {org.industry} · {org.country}
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-slate-200">{org.currency}</td>
                    <td className="py-3 px-4 text-slate-300">{org.isDemo ? 'Demo Sandbox' : 'Production'}</td>
                    <td className="py-3 px-4">
                      <StatusText status={org.status} />
                    </td>
                    <td className="py-3 px-4 text-right">
                      {org.status === 'ACTIVE' ? (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={toggleOrgMutation.isPending}
                          onClick={() => toggleOrgMutation.mutate({ id: org.id, status: 'SUSPENDED' })}
                        >
                          Suspend
                        </Button>
                      ) : (
                        <Button
                          variant="emerald"
                          size="sm"
                          disabled={toggleOrgMutation.isPending}
                          onClick={() => toggleOrgMutation.mutate({ id: org.id, status: 'ACTIVE' })}
                        >
                          Activate
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </GlassCard>
          </div>
        </>
      )}
    </div>
  );
}
