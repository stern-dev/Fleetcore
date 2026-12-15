export const OUTBOUND_CHANNELS = ['EMAIL', 'SMS'] as const;
export type OutboundChannel = (typeof OUTBOUND_CHANNELS)[number];

export const OUTBOUND_STATUSES = ['SENT', 'FAILED', 'NOT_CONFIGURED', 'SKIPPED_DEMO'] as const;
export type OutboundStatus = (typeof OUTBOUND_STATUSES)[number];

export const OUTBOUND_EVENT_TYPES = [
  'COMPLIANCE_EXPIRY',
  'RENEWAL_REVIEW',
  'OFFLINE_TRACKER',
  'MAINTENANCE_DUE',
  'FUEL_ANOMALY',
  'TEAM_INVITE',
  'PASSWORD_RESET',
  'WEEKLY_DIGEST',
  'TEST',
  'GENERAL_ALERT',
] as const;
export type OutboundEventType = (typeof OUTBOUND_EVENT_TYPES)[number];

export const SMS_MIN_SEVERITIES = ['WARNING', 'CRITICAL'] as const;
export type SmsMinSeverity = (typeof SMS_MIN_SEVERITIES)[number];

export const OUTBOUND_RECIPIENT_ROLES = [
  'ORGANIZATION_OWNER',
  'FLEET_MANAGER',
  'OPERATIONS_MANAGER',
  'MAINTENANCE_OFFICER',
  'FINANCE_OFFICER',
] as const;
export type OutboundRecipientRole = (typeof OUTBOUND_RECIPIENT_ROLES)[number];

export const OUTBOUND_EVENT_LABELS: Record<OutboundEventType, string> = {
  COMPLIANCE_EXPIRY: 'Expiry Warning',
  RENEWAL_REVIEW: 'Renewal Review',
  OFFLINE_TRACKER: 'Offline Tracker',
  MAINTENANCE_DUE: 'Maintenance Due',
  FUEL_ANOMALY: 'Fuel Anomaly',
  TEAM_INVITE: 'Team Invite',
  PASSWORD_RESET: 'Password Reset',
  WEEKLY_DIGEST: 'Weekly Digest',
  TEST: 'Test Message',
  GENERAL_ALERT: 'General Alert',
};

export const OUTBOUND_STATUS_LABELS: Record<OutboundStatus, string> = {
  SENT: 'Sent',
  FAILED: 'Failed',
  NOT_CONFIGURED: 'Not Configured',
  SKIPPED_DEMO: 'Demo Logged',
};

export const WEEKDAY_LABELS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export interface OrgNotificationSettings {
  emailEnabled: boolean;
  smsEnabled: boolean;
  autoSendInvites: boolean;
  autoSendPasswordResets: boolean;
  complianceExpiryEmail: boolean;
  complianceExpirySms: boolean;
  renewalReviewEmail: boolean;
  offlineTrackerEmail: boolean;
  offlineTrackerSms: boolean;
  maintenanceEmail: boolean;
  fuelAnomalyEmail: boolean;
  notifyDriverOnLicenceExpiry: boolean;
  smsMinSeverity: SmsMinSeverity;
  recipientRoles: OutboundRecipientRole[];
  additionalEmails: string[];
  additionalPhones: string[];
  weeklyDigestEnabled: boolean;
  weeklyDigestDay: number;
  weeklyDigestHourUtc: number;
  lastDigestWeekKey: string | null;
  lastDigestSentAt: string | null;
  updatedAt: string | null;
}

export const DEFAULT_ORG_NOTIFICATION_SETTINGS: OrgNotificationSettings = {
  emailEnabled: true,
  smsEnabled: false,
  autoSendInvites: true,
  autoSendPasswordResets: true,
  complianceExpiryEmail: true,
  complianceExpirySms: true,
  renewalReviewEmail: true,
  offlineTrackerEmail: true,
  offlineTrackerSms: true,
  maintenanceEmail: true,
  fuelAnomalyEmail: false,
  notifyDriverOnLicenceExpiry: true,
  smsMinSeverity: 'CRITICAL',
  recipientRoles: ['ORGANIZATION_OWNER', 'FLEET_MANAGER'],
  additionalEmails: [],
  additionalPhones: [],
  weeklyDigestEnabled: true,
  weeklyDigestDay: 1, // Monday
  weeklyDigestHourUtc: 6, // 06:00 UTC (09:00 EAT)
  lastDigestWeekKey: null,
  lastDigestSentAt: null,
  updatedAt: null,
};

export interface OutboundProviderStatus {
  emailConfigured: boolean;
  emailProvider: 'RESEND' | 'SENDGRID' | 'NONE';
  emailFrom: string | null;
  smsConfigured: boolean;
  smsProvider: 'AFRICASTALKING' | 'TWILIO' | 'NONE';
  smsEnvironment: 'sandbox' | 'production';
  smsSenderConfigured: boolean;
}

export interface OutboundDispatchSummary {
  channel: OutboundChannel;
  status: OutboundStatus;
  provider: string;
  recipient: string;
  messageId: string | null;
  errorMessage: string | null;
}

export interface OutboundMessageRecord {
  id: string;
  channel: OutboundChannel;
  eventType: OutboundEventType;
  severity: string;
  provider: string;
  recipient: string;
  recipientName: string | null;
  subject: string | null;
  bodyPreview: string;
  isSensitive: boolean;
  canRetry: boolean;
  status: OutboundStatus;
  providerMessageId: string | null;
  errorMessage: string | null;
  attemptCount: number;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OutboundLogSummary {
  total: number;
  sent: number;
  failed: number;
  notConfigured: number;
  skippedDemo: number;
}

export interface WeeklyDigestSnapshot {
  periodLabel: string;
  currency: string;
  expiredObligations: number;
  expiringSoonObligations: number;
  pendingReviews: number;
  offlineTrackers: number;
  openWorkOrders: number;
  dueSchedules: number;
  completedTrips7d: number;
  fuelSpend7d: number;
  urgentItems: Array<{ label: string; detail: string; severity: 'CRITICAL' | 'WARNING' }>;
}

const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const E164_RE = /^\+[1-9]\d{6,14}$/;

export function normalizeOutboundEmail(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned || cleaned.length > 254 || !SIMPLE_EMAIL_RE.test(cleaned)) return null;
  return cleaned;
}

export function normalizeOutboundPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const stripped = raw.trim().replace(/[\s\-().]/g, '');
  if (!stripped) return null;

  let candidate = stripped;
  if (candidate.startsWith('00')) {
    candidate = `+${candidate.slice(2)}`;
  } else if (/^0[17]\d{8}$/.test(candidate)) {
    // Kenyan local mobile format (07xx / 01xx)
    candidate = `+254${candidate.slice(1)}`;
  } else if (/^254[17]\d{8}$/.test(candidate)) {
    candidate = `+${candidate}`;
  } else if (!candidate.startsWith('+') && /^[1-9]\d{9,14}$/.test(candidate)) {
    candidate = `+${candidate}`;
  }

  return E164_RE.test(candidate) ? candidate : null;
}

export function parseRecipientList(
  input: string | readonly string[] | null | undefined,
  kind: 'email' | 'phone',
  maxItems = 15,
): { valid: string[]; invalid: string[] } {
  const rawTokens = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(/[\n,;]+/)
      : [];

  const valid: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();

  for (const token of rawTokens) {
    const trimmed = String(token ?? '').trim();
    if (!trimmed) continue;
    const normalized = kind === 'email' ? normalizeOutboundEmail(trimmed) : normalizeOutboundPhone(trimmed);
    if (!normalized) {
      if (!invalid.includes(trimmed)) invalid.push(trimmed);
      continue;
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      if (valid.length < maxItems) {
        valid.push(normalized);
      }
    }
  }

  return { valid, invalid };
}

export function sanitizeHeaderText(value: string, maxLen = 180): string {
  return value.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export function escapeHtml(value: string | null | undefined): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isSafeHttpUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function classifyNotificationEventType(params: {
  category?: string | null;
  entityType?: string | null;
  dedupKey?: string | null;
  title?: string | null;
}): OutboundEventType {
  const cat = String(params.category || '').toUpperCase();
  const entity = String(params.entityType || '').toUpperCase();
  const dedup = String(params.dedupKey || '').toLowerCase();
  const title = String(params.title || '').toLowerCase();

  if (entity === 'COMPLIANCE_REVIEW' || dedup.startsWith('comp_sub_') || dedup.startsWith('comp_dec_')) {
    return 'RENEWAL_REVIEW';
  }
  if (cat === 'COMPLIANCE') {
    return 'COMPLIANCE_EXPIRY';
  }
  if (cat === 'TELEMATICS' && (dedup.startsWith('gw_offline_') || title.includes('offline'))) {
    return 'OFFLINE_TRACKER';
  }
  if (cat === 'MAINTENANCE') {
    return 'MAINTENANCE_DUE';
  }
  if (cat === 'FUEL') {
    return 'FUEL_ANOMALY';
  }
  return 'GENERAL_ALERT';
}

export function shouldDeliverOutboundForEvent(
  settings: Pick<
    OrgNotificationSettings,
    | 'emailEnabled'
    | 'smsEnabled'
    | 'complianceExpiryEmail'
    | 'complianceExpirySms'
    | 'renewalReviewEmail'
    | 'offlineTrackerEmail'
    | 'offlineTrackerSms'
    | 'maintenanceEmail'
    | 'fuelAnomalyEmail'
    | 'smsMinSeverity'
  >,
  params: { eventType: OutboundEventType; severity: string; channel: OutboundChannel },
): boolean {
  const sev = String(params.severity || 'INFO').toUpperCase();

  if (params.channel === 'EMAIL') {
    if (!settings.emailEnabled) return false;
    switch (params.eventType) {
      case 'COMPLIANCE_EXPIRY':
        return settings.complianceExpiryEmail;
      case 'RENEWAL_REVIEW':
        return settings.renewalReviewEmail;
      case 'OFFLINE_TRACKER':
        return settings.offlineTrackerEmail;
      case 'MAINTENANCE_DUE':
        return settings.maintenanceEmail;
      case 'FUEL_ANOMALY':
        return settings.fuelAnomalyEmail;
      default:
        return false;
    }
  }

  // SMS channel
  if (!settings.smsEnabled) return false;
  if (settings.smsMinSeverity === 'CRITICAL' && sev !== 'CRITICAL') return false;
  if (settings.smsMinSeverity === 'WARNING' && sev !== 'WARNING' && sev !== 'CRITICAL') return false;

  switch (params.eventType) {
    case 'COMPLIANCE_EXPIRY':
      return settings.complianceExpirySms;
    case 'OFFLINE_TRACKER':
      return settings.offlineTrackerSms;
    default:
      return false;
  }
}

export function formatSmsBody(orgName: string, title: string, message: string, maxLen = 300): string {
  const prefix = `FleetCore (${sanitizeHeaderText(orgName, 32)}): `;
  const body = `${sanitizeHeaderText(title, 100)} — ${sanitizeHeaderText(message, 220)}`;
  const combined = `${prefix}${body}`;
  if (combined.length <= maxLen) return combined;
  return `${combined.slice(0, maxLen - 1)}…`;
}

export function getIsoWeekKey(date: Date = new Date()): string {
  const utc = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function isWeeklyDigestDue(
  settings: Pick<
    OrgNotificationSettings,
    'emailEnabled' | 'weeklyDigestEnabled' | 'weeklyDigestDay' | 'weeklyDigestHourUtc' | 'lastDigestWeekKey'
  >,
  now: Date = new Date(),
): boolean {
  if (!settings.emailEnabled || !settings.weeklyDigestEnabled) return false;
  const currentWeek = getIsoWeekKey(now);
  if (settings.lastDigestWeekKey === currentWeek) return false;
  if (now.getUTCDay() !== settings.weeklyDigestDay) return false;
  return now.getUTCHours() >= settings.weeklyDigestHourUtc;
}

export function buildBrandedEmailHtml(params: {
  orgName?: string | null;
  eyebrow?: string;
  heading: string;
  intro: string;
  highlights?: Array<{ label: string; value: string }>;
  ctaLabel?: string;
  ctaUrl?: string;
  footerNote?: string;
  tone?: 'emerald' | 'amber' | 'rose' | 'sky';
}): string {
  const accent =
    params.tone === 'rose'
      ? '#e11d48'
      : params.tone === 'amber'
        ? '#d97706'
        : params.tone === 'sky'
          ? '#0284c7'
          : '#006b3f';

  const highlightsHtml =
    params.highlights && params.highlights.length > 0
      ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:20px 0;border-collapse:collapse;border-top:1px solid #e2e8f0;border-bottom:1px solid #e2e8f0;">
          ${params.highlights
            .map(
              (item) => `<tr>
                <td style="padding:9px 0;font-size:13px;color:#475569;border-bottom:1px solid #f1f5f9;">${escapeHtml(item.label)}</td>
                <td align="right" style="padding:9px 0;font-size:13px;font-weight:600;color:#0f172a;border-bottom:1px solid #f1f5f9;">${escapeHtml(item.value)}</td>
              </tr>`
            )
            .join('')}
        </table>`
      : '';

  const ctaHtml =
    params.ctaLabel && params.ctaUrl && isSafeHttpUrl(params.ctaUrl)
      ? `<div style="margin:24px 0 8px;">
          <a href="${escapeHtml(params.ctaUrl)}" style="display:inline-block;background:${accent};color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:11px 20px;border-radius:8px;">
            ${escapeHtml(params.ctaLabel)}
          </a>
        </div>`
      : '';

  const orgLine = params.orgName ? ` · ${escapeHtml(params.orgName)}` : '';
  const eyebrow = params.eyebrow ? `<div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${accent};margin-bottom:8px;">${escapeHtml(params.eyebrow)}</div>` : '';
  const footer = params.footerNote || 'Sent automatically by FleetCore Fleet Operations.';

  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head>
<body style="margin:0;padding:24px 12px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">
    <tr>
      <td style="background:#0b1526;padding:18px 24px;color:#ffffff;font-size:15px;font-weight:700;border-bottom:3px solid ${accent};">
        FleetCore<span style="font-weight:400;color:#cbd5e1;font-size:13px;">${orgLine}</span>
      </td>
    </tr>
    <tr>
      <td style="padding:26px 24px;">
        ${eyebrow}
        <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:#0f172a;">${escapeHtml(params.heading)}</h1>
        <p style="margin:0;font-size:14px;line-height:1.6;color:#334155;">${escapeHtml(params.intro).replace(/\n/g, '<br />')}</p>
        ${highlightsHtml}
        ${ctaHtml}
      </td>
    </tr>
    <tr>
      <td style="padding:14px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">
        ${escapeHtml(footer)}
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function buildWeeklyDigestContent(
  orgName: string,
  appOrigin: string,
  snapshot: WeeklyDigestSnapshot,
): { subject: string; text: string; html: string } {
  const safeOrigin = appOrigin.replace(/\/+$/, '');
  const subject = sanitizeHeaderText(
    `FleetCore Weekly Digest — ${orgName} (${snapshot.periodLabel})`,
    160,
  );
  const fuelFormatted = `${snapshot.currency} ${Math.round(snapshot.fuelSpend7d).toLocaleString('en-US')}`;
  const hasCritical = snapshot.expiredObligations > 0 || snapshot.offlineTrackers > 0;
  const tone = hasCritical ? 'amber' : 'emerald';

  const urgentLines =
    snapshot.urgentItems.length > 0
      ? snapshot.urgentItems.slice(0, 6).map((u) => `• [${u.severity}] ${u.label} — ${u.detail}`)
      : ['• No expired compliance records or offline trackers right now.'];

  const text = [
    `FleetCore Weekly Fleet & Compliance Digest (${orgName})`,
    `Period: ${snapshot.periodLabel}`,
    '',
    `Expired compliance items: ${snapshot.expiredObligations}`,
    `Expiring within 30 days: ${snapshot.expiringSoonObligations}`,
    `Pending renewal reviews: ${snapshot.pendingReviews}`,
    `Offline GPS trackers (6h+): ${snapshot.offlineTrackers}`,
    `Open workshop work orders: ${snapshot.openWorkOrders}`,
    `Due service schedules: ${snapshot.dueSchedules}`,
    `Completed trips (7 days): ${snapshot.completedTrips7d}`,
    `Fuel spend (7 days): ${fuelFormatted}`,
    '',
    'Priority attention:',
    ...urgentLines,
    '',
    `Open Compliance Hub: ${safeOrigin}/app/compliance`,
  ].join('\n');

  const intro =
    snapshot.expiredObligations > 0 || snapshot.expiringSoonObligations > 0
      ? `Here is your weekly fleet summary for ${snapshot.periodLabel}. You have ${snapshot.expiredObligations} expired and ${snapshot.expiringSoonObligations} expiring compliance items needing review, plus ${snapshot.pendingReviews} pending renewal submissions.\n\nPriority items:\n${urgentLines.join('\n')}`
      : `Here is your weekly fleet summary for ${snapshot.periodLabel}. All tracked compliance records are currently in good standing.\n\nHighlights:\n${urgentLines.join('\n')}`;

  const html = buildBrandedEmailHtml({
    orgName,
    eyebrow: `Weekly Digest · ${snapshot.periodLabel}`,
    heading: 'Fleet & Compliance Summary',
    intro,
    tone,
    highlights: [
      { label: 'Expired Compliance Items', value: String(snapshot.expiredObligations) },
      { label: 'Expiring Within 30 Days', value: String(snapshot.expiringSoonObligations) },
      { label: 'Pending Renewal Reviews', value: String(snapshot.pendingReviews) },
      { label: 'Offline GPS Trackers (6h+)', value: String(snapshot.offlineTrackers) },
      { label: 'Open Work Orders / Due Service', value: `${snapshot.openWorkOrders} / ${snapshot.dueSchedules}` },
      { label: 'Completed Trips (Last 7 Days)', value: String(snapshot.completedTrips7d) },
      { label: 'Fuel Spend (Last 7 Days)', value: fuelFormatted },
    ],
    ctaLabel: 'Open Compliance Hub',
    ctaUrl: `${safeOrigin}/app/compliance`,
    footerNote: `Manage weekly digest schedule under Settings → Alerts & Delivery in FleetCore.`,
  });

  return { subject, text, html };
}

export function formatUtcHourWithEat(hourUtc: number): string {
  const safe = ((Math.floor(hourUtc) % 24) + 24) % 24;
  const eat = (safe + 3) % 24;
  const fmt = (h: number) => `${String(h).padStart(2, '0')}:00`;
  return `${fmt(safe)} UTC (${fmt(eat)} EAT)`;
}
