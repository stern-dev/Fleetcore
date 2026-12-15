import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  CalendarClock,
  Lock,
  Mail,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { ROLE_LABELS, type RoleKey } from '../shared/rbac.ts';
import {
  DEFAULT_ORG_NOTIFICATION_SETTINGS,
  OUTBOUND_CHANNELS,
  OUTBOUND_EVENT_LABELS,
  OUTBOUND_EVENT_TYPES,
  OUTBOUND_RECIPIENT_ROLES,
  OUTBOUND_STATUS_LABELS,
  OUTBOUND_STATUSES,
  WEEKDAY_LABELS,
  formatUtcHourWithEat,
  parseRecipientList,
  type OrgNotificationSettings,
  type OutboundChannel,
  type OutboundDispatchSummary,
  type OutboundLogSummary,
  type OutboundMessageRecord,
  type OutboundProviderStatus,
  type OutboundRecipientRole,
  type SmsMinSeverity,
} from '../shared/outboundAlerts.ts';
import { PaginationBar, type PaginationMeta } from './PaginationBar.tsx';
import { Button, FieldLabel, GlassCard, Input, SelectInput, StatusText } from './ui/primitives.tsx';

function formatProviderName(provider: string): string {
  switch (provider) {
    case 'RESEND':
      return 'Resend';
    case 'SENDGRID':
      return 'SendGrid';
    case 'AFRICASTALKING':
      return "Africa's Talking";
    case 'TWILIO':
      return 'Twilio';
    case 'DEMO_GUARD':
      return 'Demo Guard';
    case 'UNCONFIGURED':
      return 'Not configured';
    default:
      return provider;
  }
}

export function formatDeliveryToast(
  summary: OutboundDispatchSummary | null | undefined,
  fallbackLabel: string,
): { level: 'success' | 'info' | 'error'; message: string } {
  if (!summary) {
    return { level: 'info', message: `${fallbackLabel} (automatic email disabled in settings).` };
  }
  const channelLabel = summary.channel === 'SMS' ? 'SMS' : 'email';
  if (summary.status === 'SENT') {
    return {
      level: 'success',
      message: `${fallbackLabel} ${channelLabel === 'SMS' ? 'SMS' : 'Email'} sent to ${summary.recipient} via ${formatProviderName(summary.provider)}.`,
    };
  }
  if (summary.status === 'SKIPPED_DEMO') {
    return {
      level: 'info',
      message: `${fallbackLabel} Demo workspace logged the ${channelLabel} locally without contacting an external provider.`,
    };
  }
  if (summary.status === 'NOT_CONFIGURED') {
    return {
      level: 'info',
      message: `${fallbackLabel} No ${channelLabel} provider is configured on the server yet.`,
    };
  }
  return {
    level: 'error',
    message: `${fallbackLabel} ${channelLabel === 'SMS' ? 'SMS' : 'Email'} failed: ${summary.errorMessage || 'Provider rejected delivery.'}`,
  };
}

export function OutboundDeliveryPanel() {
  const { user, activeOrg, apiFetch, can } = useAuth();
  const qc = useQueryClient();
  const canEdit = can('org:manage');
  const canView = canEdit || can('audit:read');

  const [form, setForm] = useState<OrgNotificationSettings>({ ...DEFAULT_ORG_NOTIFICATION_SETTINGS });
  const [emailsInput, setEmailsInput] = useState('');
  const [phonesInput, setPhonesInput] = useState('');

  const [testChannel, setTestChannel] = useState<OutboundChannel>('EMAIL');
  const [testRecipient, setTestRecipient] = useState(user?.email || '');

  const [logChannel, setLogChannel] = useState('ALL');
  const [logStatus, setLogStatus] = useState('ALL');
  const [logEvent, setLogEvent] = useState('ALL');
  const [logSearch, setLogSearch] = useState('');
  const [logPage, setLogPage] = useState(1);

  useEffect(() => {
    if (testChannel === 'EMAIL' && !testRecipient && user?.email) {
      setTestRecipient(user.email);
    }
  }, [testChannel, testRecipient, user?.email]);

  const settingsQuery = useQuery({
    queryKey: ['outbound-delivery-settings', activeOrg?.id],
    queryFn: () =>
      apiFetch<{
        settings: OrgNotificationSettings;
        providerStatus: OutboundProviderStatus;
        isDemo: boolean;
      }>('/notifications/delivery/settings'),
    enabled: Boolean(activeOrg?.id) && canView,
  });

  useEffect(() => {
    if (settingsQuery.data?.settings) {
      const s = settingsQuery.data.settings;
      setForm(s);
      setEmailsInput(s.additionalEmails.join(', '));
      setPhonesInput(s.additionalPhones.join(', '));
    }
  }, [settingsQuery.data?.settings]);

  const logParams = new URLSearchParams();
  if (logChannel !== 'ALL') logParams.set('channel', logChannel);
  if (logStatus !== 'ALL') logParams.set('status', logStatus);
  if (logEvent !== 'ALL') logParams.set('eventType', logEvent);
  if (logSearch.trim()) logParams.set('q', logSearch.trim());
  logParams.set('page', String(logPage));
  logParams.set('pageSize', '15');

  const logsQuery = useQuery({
    queryKey: ['outbound-delivery-logs', activeOrg?.id, logChannel, logStatus, logEvent, logSearch, logPage],
    queryFn: () =>
      apiFetch<{
        items: OutboundMessageRecord[];
        pagination: PaginationMeta;
        summary: OutboundLogSummary;
        providerStatus: OutboundProviderStatus;
      }>(`/notifications/delivery/logs?${logParams.toString()}`),
    enabled: Boolean(activeOrg?.id) && canView,
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      const parsedEmails = parseRecipientList(emailsInput, 'email', 15);
      if (parsedEmails.invalid.length > 0) {
        throw new Error(`Invalid email address: ${parsedEmails.invalid[0]}`);
      }
      const parsedPhones = parseRecipientList(phonesInput, 'phone', 15);
      if (parsedPhones.invalid.length > 0) {
        throw new Error(`Invalid phone number: ${parsedPhones.invalid[0]} (use +2547... or E.164 format)`);
      }

      return apiFetch<{
        settings: OrgNotificationSettings;
        providerStatus: OutboundProviderStatus;
        isDemo: boolean;
      }>('/notifications/delivery/settings', {
        method: 'PUT',
        body: JSON.stringify({
          emailEnabled: form.emailEnabled,
          smsEnabled: form.smsEnabled,
          autoSendInvites: form.autoSendInvites,
          autoSendPasswordResets: form.autoSendPasswordResets,
          complianceExpiryEmail: form.complianceExpiryEmail,
          complianceExpirySms: form.complianceExpirySms,
          renewalReviewEmail: form.renewalReviewEmail,
          offlineTrackerEmail: form.offlineTrackerEmail,
          offlineTrackerSms: form.offlineTrackerSms,
          maintenanceEmail: form.maintenanceEmail,
          fuelAnomalyEmail: form.fuelAnomalyEmail,
          notifyDriverOnLicenceExpiry: form.notifyDriverOnLicenceExpiry,
          smsMinSeverity: form.smsMinSeverity,
          recipientRoles: form.recipientRoles,
          additionalEmails: parsedEmails.valid,
          additionalPhones: parsedPhones.valid,
          weeklyDigestEnabled: form.weeklyDigestEnabled,
          weeklyDigestDay: form.weeklyDigestDay,
          weeklyDigestHourUtc: form.weeklyDigestHourUtc,
        }),
      });
    },
    onSuccess: (res) => {
      setForm(res.settings);
      setEmailsInput(res.settings.additionalEmails.join(', '));
      setPhonesInput(res.settings.additionalPhones.join(', '));
      toast.success('Outbound alert delivery settings saved');
      qc.invalidateQueries({ queryKey: ['outbound-delivery-settings'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const testMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; delivery: OutboundDispatchSummary | null }>('/notifications/delivery/test', {
        method: 'POST',
        body: JSON.stringify({ channel: testChannel, recipient: testRecipient.trim() }),
      }),
    onSuccess: (res) => {
      const outcome = formatDeliveryToast(res.delivery, 'Test complete.');
      if (outcome.level === 'success') toast.success(outcome.message);
      else if (outcome.level === 'error') toast.error(outcome.message);
      else toast.info(outcome.message);
      qc.invalidateQueries({ queryKey: ['outbound-delivery-logs'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const digestMutation = useMutation({
    mutationFn: () =>
      apiFetch<{
        ok: boolean;
        recipientCount: number;
        sentCount: number;
        demoCount: number;
        failedCount: number;
        notConfiguredCount: number;
      }>('/notifications/delivery/digest/send', { method: 'POST' }),
    onSuccess: (res) => {
      if (res.recipientCount === 0) {
        toast.info('No email recipients matched your selected roles or extra email list.');
      } else if (res.sentCount > 0) {
        toast.success(`Weekly digest sent to ${res.sentCount} of ${res.recipientCount} recipient${res.recipientCount === 1 ? '' : 's'}.`);
      } else if (res.demoCount > 0) {
        toast.info(`Demo mode: logged weekly digest for ${res.demoCount} recipient${res.demoCount === 1 ? '' : 's'} without sending externally.`);
      } else if (res.notConfiguredCount > 0) {
        toast.info('Weekly digest logged as Not Configured — configure an email provider in server secrets to deliver.');
      } else {
        toast.error(`Weekly digest failed for ${res.failedCount} recipient${res.failedCount === 1 ? '' : 's'}. Check the delivery log below.`);
      }
      qc.invalidateQueries({ queryKey: ['outbound-delivery-settings'] });
      qc.invalidateQueries({ queryKey: ['outbound-delivery-logs'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const retryMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ ok: boolean; record: OutboundMessageRecord }>(`/notifications/delivery/logs/${id}/retry`, {
        method: 'POST',
      }),
    onSuccess: (res) => {
      const statusLabel = OUTBOUND_STATUS_LABELS[res.record.status] || res.record.status;
      if (res.record.status === 'SENT') {
        toast.success(`Delivered to ${res.record.recipient} on retry.`);
      } else {
        toast.info(`Retry finished with status: ${statusLabel}.`);
      }
      qc.invalidateQueries({ queryKey: ['outbound-delivery-logs'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  if (!canView) {
    return (
      <GlassCard className="text-sm text-slate-300">
        You do not have permission to view organization outbound delivery settings.
      </GlassCard>
    );
  }

  const providerStatus = settingsQuery.data?.providerStatus || logsQuery.data?.providerStatus;
  const isDemo = Boolean(settingsQuery.data?.isDemo ?? activeOrg?.isDemo);
  const summary = logsQuery.data?.summary || { total: 0, sent: 0, failed: 0, notConfigured: 0, skippedDemo: 0 };
  const logItems = logsQuery.data?.items || [];

  const toggleRole = (role: OutboundRecipientRole) => {
    setForm((prev) => {
      const exists = prev.recipientRoles.includes(role);
      return {
        ...prev,
        recipientRoles: exists
          ? prev.recipientRoles.filter((r) => r !== role)
          : [...prev.recipientRoles, role],
      };
    });
  };

  return (
    <div className="space-y-6">
      {/* Server-side Provider Readiness Strip (read-only; credentials stay in server secrets) */}
      <GlassCard className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-white">Connected Delivery Providers</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Credentials are managed strictly through server environment variables and are never stored in the browser.
            </p>
          </div>
          {isDemo && (
            <span className="text-xs font-semibold text-sky-300 font-mono-tabular whitespace-nowrap shrink-0">
              Demo Mode · External sends suppressed
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-white/10">
          <div className="flex items-start justify-between gap-3 md:pr-4 md:border-r md:border-white/10">
            <div className="flex items-start gap-2.5 min-w-0">
              <Mail className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white">Email Channel (Resend / SendGrid)</div>
                <div className="text-xs text-slate-400 mt-0.5 truncate">
                  {providerStatus?.emailConfigured
                    ? `${formatProviderName(providerStatus.emailProvider)} · Sender: ${providerStatus.emailFrom}`
                    : 'No email key detected. Copyable links and codes remain active.'}
                </div>
              </div>
            </div>
            <StatusText status={providerStatus?.emailConfigured ? 'READY' : 'NOT_CONFIGURED'} />
          </div>

          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <MessageSquare className="w-4 h-4 text-sky-400 mt-0.5 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white">SMS Channel (Africa&apos;s Talking / Twilio)</div>
                <div className="text-xs text-slate-400 mt-0.5 truncate">
                  {providerStatus?.smsConfigured
                    ? `${formatProviderName(providerStatus.smsProvider)}${providerStatus.smsProvider === 'AFRICASTALKING' ? ` (${providerStatus.smsEnvironment})` : ''}`
                    : 'No SMS credentials detected. Configure provider keys to enable live texts.'}
                </div>
              </div>
            </div>
            <StatusText status={providerStatus?.smsConfigured ? 'READY' : 'NOT_CONFIGURED'} />
          </div>
        </div>
      </GlassCard>

      {/* Organization Preferences + Recipients & Test Send */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <GlassCard className="lg:col-span-7 space-y-5">
          <div>
            <h2 className="text-base font-bold text-white">Channel &amp; Event Routing</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Choose which automated alerts, account actions, and summaries leave the app for this organization.
            </p>
          </div>

          {/* Master Channel Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 py-3 border-y border-white/10">
            <label className="flex items-center justify-between gap-2 text-xs text-slate-200 cursor-pointer">
              <span className="font-semibold">Enable Email</span>
              <input
                type="checkbox"
                checked={form.emailEnabled}
                disabled={!canEdit}
                onChange={(e) => setForm((prev) => ({ ...prev, emailEnabled: e.target.checked }))}
                className="h-4 w-4 accent-emerald-500 cursor-pointer"
              />
            </label>
            <label className="flex items-center justify-between gap-2 text-xs text-slate-200 cursor-pointer">
              <span className="font-semibold">Enable SMS</span>
              <input
                type="checkbox"
                checked={form.smsEnabled}
                disabled={!canEdit}
                onChange={(e) => setForm((prev) => ({ ...prev, smsEnabled: e.target.checked }))}
                className="h-4 w-4 accent-emerald-500 cursor-pointer"
              />
            </label>
            <div>
              <FieldLabel>SMS Minimum Severity</FieldLabel>
              <SelectInput
                value={form.smsMinSeverity}
                disabled={!canEdit || !form.smsEnabled}
                onChange={(e) => setForm((prev) => ({ ...prev, smsMinSeverity: e.target.value as SmsMinSeverity }))}
              >
                <option value="CRITICAL">Critical only (expired / 24h+ offline)</option>
                <option value="WARNING">Warning &amp; Critical (incl. 30-day)</option>
              </SelectInput>
            </div>
          </div>

          {/* Event Routing Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-slate-400">
                  <th className="py-2 pr-3 font-medium">Alert or Workflow</th>
                  <th className="py-2 px-3 text-center font-medium whitespace-nowrap">Email</th>
                  <th className="py-2 pl-3 text-center font-medium whitespace-nowrap">SMS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                <tr>
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-white">30-Day &amp; Expired Compliance Warnings</div>
                    <div className="text-[11px] text-slate-400">Insurance, NTSA inspection, driving licences, and tracked documents.</div>
                  </td>
                  <td className="py-2.5 px-3 text-center">
                    <input
                      type="checkbox"
                      checked={form.complianceExpiryEmail}
                      disabled={!canEdit || !form.emailEnabled}
                      onChange={(e) => setForm((prev) => ({ ...prev, complianceExpiryEmail: e.target.checked }))}
                      className="h-4 w-4 accent-emerald-500 cursor-pointer"
                      aria-label="Email compliance expiry warnings"
                    />
                  </td>
                  <td className="py-2.5 pl-3 text-center">
                    <input
                      type="checkbox"
                      checked={form.complianceExpirySms}
                      disabled={!canEdit || !form.smsEnabled}
                      onChange={(e) => setForm((prev) => ({ ...prev, complianceExpirySms: e.target.checked }))}
                      className="h-4 w-4 accent-emerald-500 cursor-pointer"
                      aria-label="SMS compliance expiry warnings"
                    />
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-white">Notify Affected Driver on Licence Expiry</div>
                    <div className="text-[11px] text-slate-400">Also alerts the driver&apos;s own email and phone directly alongside managers.</div>
                  </td>
                  <td className="py-2.5 px-3 text-center" colSpan={2}>
                    <input
                      type="checkbox"
                      checked={form.notifyDriverOnLicenceExpiry}
                      disabled={!canEdit || (!form.emailEnabled && !form.smsEnabled)}
                      onChange={(e) => setForm((prev) => ({ ...prev, notifyDriverOnLicenceExpiry: e.target.checked }))}
                      className="h-4 w-4 accent-emerald-500 cursor-pointer"
                      aria-label="Notify affected driver directly"
                    />
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-white">Pending Renewal Reviews &amp; Decisions</div>
                    <div className="text-[11px] text-slate-400">New certificate uploads awaiting manager review and approval outcomes.</div>
                  </td>
                  <td className="py-2.5 px-3 text-center">
                    <input
                      type="checkbox"
                      checked={form.renewalReviewEmail}
                      disabled={!canEdit || !form.emailEnabled}
                      onChange={(e) => setForm((prev) => ({ ...prev, renewalReviewEmail: e.target.checked }))}
                      className="h-4 w-4 accent-emerald-500 cursor-pointer"
                      aria-label="Email renewal reviews"
                    />
                  </td>
                  <td className="py-2.5 pl-3 text-center text-slate-500">—</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-white">Offline GPS Tracker Alerts</div>
                    <div className="text-[11px] text-slate-400">Triggered when an active hardware gateway stops reporting for 6+ hours.</div>
                  </td>
                  <td className="py-2.5 px-3 text-center">
                    <input
                      type="checkbox"
                      checked={form.offlineTrackerEmail}
                      disabled={!canEdit || !form.emailEnabled}
                      onChange={(e) => setForm((prev) => ({ ...prev, offlineTrackerEmail: e.target.checked }))}
                      className="h-4 w-4 accent-emerald-500 cursor-pointer"
                      aria-label="Email offline tracker alerts"
                    />
                  </td>
                  <td className="py-2.5 pl-3 text-center">
                    <input
                      type="checkbox"
                      checked={form.offlineTrackerSms}
                      disabled={!canEdit || !form.smsEnabled}
                      onChange={(e) => setForm((prev) => ({ ...prev, offlineTrackerSms: e.target.checked }))}
                      className="h-4 w-4 accent-emerald-500 cursor-pointer"
                      aria-label="SMS offline tracker alerts"
                    />
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-white">Preventive Maintenance Reminders</div>
                    <div className="text-[11px] text-slate-400">Odometer thresholds and upcoming scheduled services.</div>
                  </td>
                  <td className="py-2.5 px-3 text-center">
                    <input
                      type="checkbox"
                      checked={form.maintenanceEmail}
                      disabled={!canEdit || !form.emailEnabled}
                      onChange={(e) => setForm((prev) => ({ ...prev, maintenanceEmail: e.target.checked }))}
                      className="h-4 w-4 accent-emerald-500 cursor-pointer"
                      aria-label="Email maintenance reminders"
                    />
                  </td>
                  <td className="py-2.5 pl-3 text-center text-slate-500">—</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-white">Fuel Variance &amp; Anomaly Flags</div>
                    <div className="text-[11px] text-slate-400">Unusual fuel consumption spikes above your organization threshold.</div>
                  </td>
                  <td className="py-2.5 px-3 text-center">
                    <input
                      type="checkbox"
                      checked={form.fuelAnomalyEmail}
                      disabled={!canEdit || !form.emailEnabled}
                      onChange={(e) => setForm((prev) => ({ ...prev, fuelAnomalyEmail: e.target.checked }))}
                      className="h-4 w-4 accent-emerald-500 cursor-pointer"
                      aria-label="Email fuel anomalies"
                    />
                  </td>
                  <td className="py-2.5 pl-3 text-center text-slate-500">—</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-white">Automatic Team Invite Emails</div>
                    <div className="text-[11px] text-slate-400">Email the direct join link and code automatically when inviting a teammate.</div>
                  </td>
                  <td className="py-2.5 px-3 text-center" colSpan={2}>
                    <input
                      type="checkbox"
                      checked={form.autoSendInvites}
                      disabled={!canEdit}
                      onChange={(e) => setForm((prev) => ({ ...prev, autoSendInvites: e.target.checked }))}
                      className="h-4 w-4 accent-emerald-500 cursor-pointer"
                      aria-label="Auto send team invite emails"
                    />
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-white">Automatic Password Recovery Codes</div>
                    <div className="text-[11px] text-slate-400">Email (and SMS if enabled &amp; phone set) one-time reset codes automatically.</div>
                  </td>
                  <td className="py-2.5 px-3 text-center" colSpan={2}>
                    <input
                      type="checkbox"
                      checked={form.autoSendPasswordResets}
                      disabled={!canEdit}
                      onChange={(e) => setForm((prev) => ({ ...prev, autoSendPasswordResets: e.target.checked }))}
                      className="h-4 w-4 accent-emerald-500 cursor-pointer"
                      aria-label="Auto send password reset codes"
                    />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Weekly Digest Schedule */}
          <div className="pt-4 border-t border-white/10 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-emerald-400 shrink-0" />
                <div>
                  <h3 className="text-sm font-semibold text-white">Weekly Fleet &amp; Compliance Digest</h3>
                  <p className="text-[11px] text-slate-400">
                    {form.lastDigestSentAt
                      ? `Last sent ${new Date(form.lastDigestSentAt).toLocaleString()} (${form.lastDigestWeekKey || ''})`
                      : 'Not sent yet. Includes expired items, pending reviews, offline trackers, and 7-day activity.'}
                  </p>
                </div>
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer whitespace-nowrap">
                <span>Scheduled</span>
                <input
                  type="checkbox"
                  checked={form.weeklyDigestEnabled}
                  disabled={!canEdit || !form.emailEnabled}
                  onChange={(e) => setForm((prev) => ({ ...prev, weeklyDigestEnabled: e.target.checked }))}
                  className="h-4 w-4 accent-emerald-500 cursor-pointer"
                />
              </label>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div>
                <FieldLabel>Delivery Day (UTC)</FieldLabel>
                <SelectInput
                  value={String(form.weeklyDigestDay)}
                  disabled={!canEdit || !form.weeklyDigestEnabled || !form.emailEnabled}
                  onChange={(e) => setForm((prev) => ({ ...prev, weeklyDigestDay: Number(e.target.value) }))}
                >
                  {WEEKDAY_LABELS.map((label, idx) => (
                    <option key={label} value={idx}>
                      {label}
                    </option>
                  ))}
                </SelectInput>
              </div>
              <div>
                <FieldLabel>Delivery Hour</FieldLabel>
                <SelectInput
                  value={String(form.weeklyDigestHourUtc)}
                  disabled={!canEdit || !form.weeklyDigestEnabled || !form.emailEnabled}
                  onChange={(e) => setForm((prev) => ({ ...prev, weeklyDigestHourUtc: Number(e.target.value) }))}
                >
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={h}>
                      {formatUtcHourWithEat(h)}
                    </option>
                  ))}
                </SelectInput>
              </div>
              {canEdit && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="whitespace-nowrap shrink-0 h-10"
                  disabled={digestMutation.isPending}
                  onClick={() => digestMutation.mutate()}
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{digestMutation.isPending ? 'Sending...' : 'Send Digest Now'}</span>
                </Button>
              )}
            </div>
          </div>
        </GlassCard>

        {/* Right Column: Recipients & Test Send */}
        <GlassCard className="lg:col-span-5 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div>
              <h2 className="text-base font-bold text-white">Default Alert Recipients</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Active members with these roles receive outbound alerts (unless opted out in their personal alert settings).
              </p>
            </div>

            <div className="space-y-2">
              {OUTBOUND_RECIPIENT_ROLES.map((role) => (
                <label
                  key={role}
                  className="flex items-center justify-between gap-2 py-1.5 border-b border-white/10 last:border-b-0 text-xs text-slate-200 cursor-pointer"
                >
                  <span>{ROLE_LABELS[role as RoleKey] || role}</span>
                  <input
                    type="checkbox"
                    checked={form.recipientRoles.includes(role)}
                    disabled={!canEdit}
                    onChange={() => toggleRole(role)}
                    className="h-4 w-4 accent-emerald-500 cursor-pointer"
                  />
                </label>
              ))}
            </div>

            <div>
              <FieldLabel>Additional Email Recipients (optional, up to 15)</FieldLabel>
              <Input
                value={emailsInput}
                disabled={!canEdit}
                onChange={(e) => setEmailsInput(e.target.value)}
                placeholder="compliance@company.co.ke, dispatch@company.co.ke"
              />
              <p className="text-[11px] text-slate-400 mt-1">Separate multiple addresses with commas.</p>
            </div>

            <div>
              <FieldLabel>Additional SMS Numbers (optional, up to 15)</FieldLabel>
              <Input
                value={phonesInput}
                disabled={!canEdit}
                onChange={(e) => setPhonesInput(e.target.value)}
                placeholder="+254712345678, 0722000111"
              />
              <p className="text-[11px] text-slate-400 mt-1">Kenyan 07xx/01xx numbers are normalized to +254 automatically.</p>
            </div>

            {canEdit && (
              <Button
                type="button"
                variant="emerald"
                className="w-full"
                disabled={saveMutation.isPending || settingsQuery.isLoading}
                onClick={() => saveMutation.mutate()}
              >
                <Save className="w-4 h-4" />
                <span>{saveMutation.isPending ? 'Saving...' : 'Save Delivery Settings'}</span>
              </Button>
            )}
          </div>

          {canEdit && (
            <div className="pt-4 border-t border-white/10 space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-white">Send Test Message</h3>
                <p className="text-[11px] text-slate-400">
                  Verify routing and log a sample entry (max 10 tests per hour).
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <SelectInput
                  value={testChannel}
                  onChange={(e) => {
                    const next = e.target.value as OutboundChannel;
                    setTestChannel(next);
                    setTestRecipient(next === 'EMAIL' ? user?.email || '' : '');
                  }}
                >
                  <option value="EMAIL">Email</option>
                  <option value="SMS">SMS</option>
                </SelectInput>
                <div className="sm:col-span-2">
                  <Input
                    value={testRecipient}
                    onChange={(e) => setTestRecipient(e.target.value)}
                    placeholder={testChannel === 'EMAIL' ? 'you@company.co.ke' : '+254712345678'}
                  />
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full whitespace-nowrap"
                disabled={!testRecipient.trim() || testMutation.isPending}
                onClick={() => testMutation.mutate()}
              >
                <Send className="w-3.5 h-3.5" />
                <span>{testMutation.isPending ? 'Dispatching...' : `Send Test ${testChannel === 'SMS' ? 'SMS' : 'Email'}`}</span>
              </Button>
            </div>
          )}
        </GlassCard>
      </div>

      {/* Outbound Delivery Log */}
      <GlassCard className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-white">Outbound Delivery Log</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Every email and SMS attempt for this organization. Invite links and password reset codes are redacted.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="whitespace-nowrap shrink-0"
            disabled={logsQuery.isFetching}
            onClick={() => void logsQuery.refetch()}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${logsQuery.isFetching ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </Button>
        </div>

        {/* Flat hairline-divided summary metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 py-3 border-y border-white/10">
          <div>
            <div className="text-[11px] text-slate-400">Total Logged</div>
            <div className="text-lg font-bold font-mono-tabular tabular-nums text-white">{summary.total}</div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Sent</div>
            <div className="text-lg font-bold font-mono-tabular tabular-nums text-emerald-400">{summary.sent}</div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Demo Logged</div>
            <div className="text-lg font-bold font-mono-tabular tabular-nums text-sky-400">{summary.skippedDemo}</div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Not Configured</div>
            <div className="text-lg font-bold font-mono-tabular tabular-nums text-amber-400">{summary.notConfigured}</div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Failed</div>
            <div className="text-lg font-bold font-mono-tabular tabular-nums text-rose-400">{summary.failed}</div>
          </div>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              value={logSearch}
              onChange={(e) => {
                setLogSearch(e.target.value);
                setLogPage(1);
              }}
              placeholder="Search recipient or subject..."
              className="pl-8"
            />
          </div>
          <SelectInput
            value={logChannel}
            onChange={(e) => {
              setLogChannel(e.target.value);
              setLogPage(1);
            }}
          >
            <option value="ALL">All Channels</option>
            {OUTBOUND_CHANNELS.map((c) => (
              <option key={c} value={c}>
                {c === 'SMS' ? 'SMS' : 'Email'}
              </option>
            ))}
          </SelectInput>
          <SelectInput
            value={logStatus}
            onChange={(e) => {
              setLogStatus(e.target.value);
              setLogPage(1);
            }}
          >
            <option value="ALL">All Statuses</option>
            {OUTBOUND_STATUSES.map((s) => (
              <option key={s} value={s}>
                {OUTBOUND_STATUS_LABELS[s]}
              </option>
            ))}
          </SelectInput>
          <SelectInput
            value={logEvent}
            onChange={(e) => {
              setLogEvent(e.target.value);
              setLogPage(1);
            }}
          >
            <option value="ALL">All Events</option>
            {OUTBOUND_EVENT_TYPES.map((ev) => (
              <option key={ev} value={ev}>
                {OUTBOUND_EVENT_LABELS[ev]}
              </option>
            ))}
          </SelectInput>
        </div>

        {/* Table */}
        {logsQuery.isLoading ? (
          <div className="py-8 text-center text-xs text-slate-400">Loading delivery log...</div>
        ) : logItems.length === 0 ? (
          <div className="py-10 text-center space-y-1 border border-dashed border-white/12 rounded-xl">
            <div className="text-sm font-semibold text-white">No outbound messages logged yet</div>
            <p className="text-xs text-slate-400">
              Send a test message, trigger a weekly digest, or invite a teammate to see delivery records here.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-slate-400">
                  <th className="py-2 pr-3 font-medium whitespace-nowrap">Time</th>
                  <th className="py-2 px-2 font-medium whitespace-nowrap">Channel</th>
                  <th className="py-2 px-2 font-medium whitespace-nowrap">Event</th>
                  <th className="py-2 px-2 font-medium whitespace-nowrap">Recipient</th>
                  <th className="py-2 px-2 font-medium">Summary</th>
                  <th className="py-2 px-2 font-medium whitespace-nowrap">Provider</th>
                  <th className="py-2 px-2 font-medium whitespace-nowrap">Status</th>
                  <th className="py-2 pl-2 text-right font-medium whitespace-nowrap">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {logItems.map((row) => (
                  <tr key={row.id} className="align-top">
                    <td className="py-2.5 pr-3 font-mono-tabular text-slate-400 whitespace-nowrap">
                      {new Date(row.createdAt).toLocaleString()}
                    </td>
                    <td className="py-2.5 px-2 text-slate-200 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1">
                        {row.channel === 'SMS' ? (
                          <MessageSquare className="w-3 h-3 text-sky-400" />
                        ) : (
                          <Mail className="w-3 h-3 text-emerald-400" />
                        )}
                        <span>{row.channel === 'SMS' ? 'SMS' : 'Email'}</span>
                      </span>
                    </td>
                    <td className="py-2.5 px-2 text-slate-200 whitespace-nowrap">
                      {OUTBOUND_EVENT_LABELS[row.eventType] || row.eventType}
                    </td>
                    <td className="py-2.5 px-2 font-mono-tabular text-white whitespace-nowrap">
                      {row.recipient}
                    </td>
                    <td className="py-2.5 px-2 max-w-xs">
                      <div className="text-slate-200 flex items-center gap-1.5">
                        {row.isSensitive && <Lock className="w-3 h-3 text-slate-400 shrink-0" />}
                        <span className="truncate font-medium">{row.subject || row.bodyPreview}</span>
                      </div>
                      {row.subject && (
                        <div className="text-[11px] text-slate-400 truncate mt-0.5">{row.bodyPreview}</div>
                      )}
                      {row.errorMessage && (
                        <div className="text-[11px] text-amber-300/90 mt-0.5">{row.errorMessage}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-slate-300 whitespace-nowrap">
                      {formatProviderName(row.provider)}
                      {row.attemptCount > 1 && (
                        <span className="text-slate-500 font-mono-tabular ml-1">×{row.attemptCount}</span>
                      )}
                    </td>
                    <td className="py-2.5 px-2 whitespace-nowrap">
                      <StatusText status={OUTBOUND_STATUS_LABELS[row.status] || row.status} />
                    </td>
                    <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                      {canEdit && row.canRetry ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="whitespace-nowrap shrink-0"
                          disabled={retryMutation.isPending}
                          onClick={() => retryMutation.mutate(row.id)}
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Retry</span>
                        </Button>
                      ) : (
                        <span className="text-slate-500">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <PaginationBar
          pagination={logsQuery.data?.pagination}
          onPageChange={setLogPage}
          itemLabel="deliveries"
        />
      </GlassCard>
    </div>
  );
}
