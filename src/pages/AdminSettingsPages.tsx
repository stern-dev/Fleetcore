import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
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
  Plus,
  Printer,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { resolveEntityRoute, useCardNavigate } from '../lib/navigation.ts';
import { formatMoney, ROLE_LABELS, type RoleKey } from '../shared/rbac.ts';
import { buildInvoiceReceipt, type ReceiptDocument } from '../shared/receipts.ts';
import {
  MpesaPaymentModal,
  type BillingInvoiceRecord,
} from '../components/MpesaPaymentModal.tsx';
import { ReceiptPreviewModal } from '../components/ReceiptPreviewModal.tsx';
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
  const { activeOrg, apiFetch } = useAuth();
  const cardNavigate = useCardNavigate();
  const qc = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ['notifications-page', activeOrg?.id],
    queryFn: () =>
      apiFetch<{
        notifications: any[];
        unreadCount: number;
        preferences: {
          inAppEnabled: boolean;
          emailEnabled: boolean;
          complianceAlerts: boolean;
          fuelAnomalies: boolean;
          tripUpdates: boolean;
          maintenanceReminders: boolean;
        };
      }>('/notifications'),
    enabled: Boolean(activeOrg?.id),
  });

  const [prefs, setPrefs] = useState({
    inAppEnabled: true,
    emailEnabled: true,
    complianceAlerts: true,
    fuelAnomalies: true,
    tripUpdates: true,
    maintenanceReminders: true,
  });

  useEffect(() => {
    if (data?.preferences) {
      setPrefs(data.preferences);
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
              { key: 'emailEnabled', label: 'Email Digest Notifications' },
              { key: 'complianceAlerts', label: 'NTSA & Insurance Expiry Warnings' },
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
export function OrganizationSettingsPage() {
  const { activeOrg, can, apiFetch, refreshSession } = useAuth();
  const qc = useQueryClient();

  const [tab, setTab] = useState<'general' | 'team' | 'roles'>('general');
  const [inviteOpen, setInviteOpen] = useState(false);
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

  // Invite form state
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<RoleKey>('FLEET_MANAGER');
  const [recoveryCodeInfo, setRecoveryCodeInfo] = useState<{
    code: string;
    email: string;
    expiresAt: string;
  } | null>(null);

  const { data: orgData } = useQuery({
    queryKey: ['org-current', activeOrg?.id],
    queryFn: () => apiFetch<{ organization: any; departments: any[] }>('/organizations/current'),
    enabled: Boolean(activeOrg?.id),
  });

  const canManageUsers = can('users:manage');
  const { data: teamData } = useQuery({
    queryKey: ['org-team', activeOrg?.id],
    queryFn: () =>
      apiFetch<{ members: any[]; invitations: any[]; rolesCatalog: any[] }>('/team'),
    enabled: Boolean(activeOrg?.id) && canManageUsers,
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
      apiFetch('/team/invite', {
        method: 'POST',
        body: JSON.stringify({ email: inviteEmail, role: inviteRole }),
      }),
    onSuccess: () => {
      toast.success(`Invitation issued for ${inviteEmail}`);
      setInviteEmail('');
      setInviteOpen(false);
      qc.invalidateQueries({ queryKey: ['org-team'] });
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
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const issueRecoveryMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ code: string; email: string; expiresAt: string }>(
        `/team/members/${id}/reset-code`,
        { method: 'POST' }
      ),
    onSuccess: (res) => {
      setRecoveryCodeInfo(res);
      toast.success(`15-minute recovery code issued for ${res.email}`);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const copyToClipboard = async (value: string, successLabel: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(successLabel);
    } catch {
      toast.info(`Copy code manually: ${value}`);
    }
  };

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
          <div className="flex items-center gap-2 bg-white/[0.05] border border-white/12 rounded-xl p-1">
            {[
              { id: 'general', label: 'Organization & Units', icon: Building2 },
              { id: 'team', label: 'Team & Invitations', icon: Users },
              { id: 'roles', label: 'RBAC Matrix', icon: ShieldCheck },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  onClick={() => setTab(item.id as any)}
                  className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                    tab === item.id
                      ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
                      : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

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
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-white">Active Workspace Members</h2>
                <Button variant="emerald" size="sm" onClick={() => setInviteOpen(true)}>
                  <UserPlus className="w-4 h-4" />
                  <span>Invite Member</span>
                </Button>
              </div>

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
                  </div>
                  <div className="flex items-center gap-2">
                    <code className="px-3 py-1.5 rounded-lg bg-slate-950/70 border border-white/15 text-sm font-mono-tabular font-bold tracking-widest text-emerald-300">
                      {recoveryCodeInfo.code}
                    </code>
                    <Button
                      variant="outline"
                      size="sm"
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
                      <th className="py-3 px-4 text-right">Recovery</th>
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
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={issueRecoveryMutation.isPending}
                            onClick={() => issueRecoveryMutation.mutate(m.id)}
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            <span>Recovery Code</span>
                          </Button>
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
                        <div className="space-y-1">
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
                        <div className="flex items-center gap-2">
                          {inv.status === 'PENDING' && inv.token && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                copyToClipboard(inv.token, `Invite code copied for ${inv.email}`)
                              }
                            >
                              <Copy className="w-3.5 h-3.5" />
                              <span>Copy Invite Code</span>
                            </Button>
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
        usage: { vehicleCount: number };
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
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <InteractiveGlassCard
              ariaLabel="Jump to Subscription Plans"
              onClick={() => cardNavigate('#billing-plans')}
              className="space-y-1"
            >
              <div className="text-xs text-slate-400 flex items-center justify-between">
                <span>Current Plan</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-white transition-colors" />
              </div>
              <div className="text-lg font-bold text-white">{currentPlan?.name || 'Trial'}</div>
              <div className="text-xs text-emerald-400 font-mono-tabular font-semibold">
                {currentPlan ? formatMoney(Number(currentPlan.monthlyPriceKes), 'KES') + '/mo' : '—'}
              </div>
              {sub?.currentPeriodEnd && (
                <div className="text-[11px] text-slate-400 font-mono-tabular">
                  Period ends {new Date(sub.currentPeriodEnd).toLocaleDateString()}
                </div>
              )}
            </InteractiveGlassCard>
            <InteractiveGlassCard
              ariaLabel="Open Fleet Vehicles"
              onClick={() => cardNavigate('/app/vehicles', 'vehicles:read', 'Fleet Vehicles')}
              className="space-y-1"
            >
              <div className="text-xs text-slate-400 flex items-center justify-between">
                <span>Active Vehicles / Limit</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-white transition-colors" />
              </div>
              <div className="text-lg font-bold font-mono-tabular text-white">
                {data?.usage.vehicleCount ?? 0} / {currentPlan?.vehicleLimit ?? '—'}
              </div>
              <div className="text-xs text-slate-300">
                Status: <StatusText status={sub?.status || 'TRIAL'} />
              </div>
            </InteractiveGlassCard>
            <InteractiveGlassCard
              ariaLabel="Jump to M-Pesa Invoices"
              onClick={() => cardNavigate('#billing-invoices')}
              className="space-y-1"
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

  const { data, isLoading } = useQuery({
    queryKey: ['audit-logs', activeOrg?.id],
    queryFn: () => apiFetch<{ logs: any[] }>('/audit-logs'),
    enabled: Boolean(activeOrg?.id),
  });

  const logs = (data?.logs || []).filter((l) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      String(l.action || '').toLowerCase().includes(q) ||
      String(l.actorEmail || '').toLowerCase().includes(q) ||
      String(l.entityType || '').toLowerCase().includes(q)
    );
  });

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
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      <GlassCard className="overflow-x-auto p-0">
        {isLoading ? (
          <div className="p-6 text-sm text-slate-300">Loading audit logs...</div>
        ) : logs.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">No matching audit entries found.</div>
        ) : (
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
