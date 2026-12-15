import type { Request } from 'express';
import { and, desc, eq, gte, inArray, isNotNull, lte, notInArray, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  complianceReviews,
  drivers,
  fuelTransactions,
  maintenanceRecords,
  maintenanceSchedules,
  memberships,
  notificationPreferences,
  organizationNotificationSettings,
  organizations,
  outboundMessages,
  telematicsGatewayDevices,
  trips,
  users,
  vehicles,
} from '../../db/schema.ts';
import { COMPLIANCE_WARNING_WINDOW_DAYS, classifyExpiryAlertStage } from '../../shared/compliance.ts';
import { buildInviteJoinUrl, buildRecoveryUrl } from '../../shared/planQuotas.ts';
import { ROLE_LABELS, type RoleKey } from '../../shared/rbac.ts';
import {
  DEFAULT_ORG_NOTIFICATION_SETTINGS,
  OUTBOUND_RECIPIENT_ROLES,
  buildBrandedEmailHtml,
  buildWeeklyDigestContent,
  classifyNotificationEventType,
  formatSmsBody,
  getIsoWeekKey,
  isWeeklyDigestDue,
  normalizeOutboundEmail,
  normalizeOutboundPhone,
  sanitizeHeaderText,
  shouldDeliverOutboundForEvent,
  type OrgNotificationSettings,
  type OutboundChannel,
  type OutboundDispatchSummary,
  type OutboundEventType,
  type OutboundMessageRecord,
  type OutboundProviderStatus,
  type OutboundRecipientRole,
  type OutboundStatus,
  type SmsMinSeverity,
  type WeeklyDigestSnapshot,
} from '../../shared/outboundAlerts.ts';

const PROVIDER_TIMEOUT_MS = 10_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_HOST_RE = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/;

const rateBuckets = new Map<string, number[]>();

export function checkOutboundRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const cutoff = now - windowMs;
  const recent = (rateBuckets.get(key) || []).filter((ts) => ts > cutoff);
  if (recent.length >= maxRequests) {
    rateBuckets.set(key, recent);
    return false;
  }
  recent.push(now);
  rateBuckets.set(key, recent);
  return true;
}

function isNonEmpty(val: string | undefined, placeholders: string[] = []): boolean {
  if (!val) return false;
  const t = val.trim();
  return t.length > 0 && !placeholders.includes(t);
}

export function getOutboundProviderStatus(env: NodeJS.ProcessEnv = process.env): OutboundProviderStatus {
  const resendConfigured = isNonEmpty(env.RESEND_API_KEY);
  const sendgridConfigured = isNonEmpty(env.SENDGRID_API_KEY);
  const emailProvider: OutboundProviderStatus['emailProvider'] = resendConfigured
    ? 'RESEND'
    : sendgridConfigured
      ? 'SENDGRID'
      : 'NONE';

  const rawFrom = env.RESEND_FROM_EMAIL?.trim() || env.MAIL_FROM?.trim() || '';
  const emailFrom = rawFrom || (emailProvider !== 'NONE' ? 'FleetCore <noreply@fleetcore.app>' : null);

  const atConfigured = isNonEmpty(env.AFRICASTALKING_API_KEY) && isNonEmpty(env.AFRICASTALKING_USERNAME);
  const twilioConfigured =
    isNonEmpty(env.TWILIO_ACCOUNT_SID) &&
    isNonEmpty(env.TWILIO_AUTH_TOKEN) &&
    isNonEmpty(env.TWILIO_FROM_NUMBER);

  const smsProvider: OutboundProviderStatus['smsProvider'] = atConfigured
    ? 'AFRICASTALKING'
    : twilioConfigured
      ? 'TWILIO'
      : 'NONE';

  const smsEnvironment: 'sandbox' | 'production' =
    env.AFRICASTALKING_ENV?.trim().toLowerCase() === 'production' || (twilioConfigured && !atConfigured)
      ? 'production'
      : 'sandbox';

  const smsSenderConfigured = atConfigured
    ? isNonEmpty(env.AFRICASTALKING_SENDER_ID)
    : twilioConfigured
      ? isNonEmpty(env.TWILIO_FROM_NUMBER)
      : false;

  return {
    emailConfigured: emailProvider !== 'NONE',
    emailProvider,
    emailFrom,
    smsConfigured: smsProvider !== 'NONE',
    smsProvider,
    smsEnvironment,
    smsSenderConfigured,
  };
}

export function resolvePublicAppOrigin(req?: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured && configured !== 'MY_APP_URL') {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.origin;
      }
    } catch {
      // Fall through to validated request host
    }
  }

  if (req) {
    const rawHost = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0]?.trim();
    const rawProto = (req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0]?.trim().toLowerCase();
    const proto = rawProto === 'https' ? 'https' : 'http';
    if (rawHost && SAFE_HOST_RE.test(rawHost)) {
      return `${proto}://${rawHost}`;
    }
  }

  return 'http://localhost:3000';
}

function mapSettingsRow(
  row: typeof organizationNotificationSettings.$inferSelect | undefined,
): OrgNotificationSettings {
  if (!row) return { ...DEFAULT_ORG_NOTIFICATION_SETTINGS };
  const allowedRoles = new Set<string>(OUTBOUND_RECIPIENT_ROLES);
  const roles = Array.isArray(row.recipientRoles)
    ? (row.recipientRoles.filter((r) => allowedRoles.has(r)) as OutboundRecipientRole[])
    : [...DEFAULT_ORG_NOTIFICATION_SETTINGS.recipientRoles];

  return {
    emailEnabled: row.emailEnabled,
    smsEnabled: row.smsEnabled,
    autoSendInvites: row.autoSendInvites,
    autoSendPasswordResets: row.autoSendPasswordResets,
    complianceExpiryEmail: row.complianceExpiryEmail,
    complianceExpirySms: row.complianceExpirySms,
    renewalReviewEmail: row.renewalReviewEmail,
    offlineTrackerEmail: row.offlineTrackerEmail,
    offlineTrackerSms: row.offlineTrackerSms,
    maintenanceEmail: row.maintenanceEmail,
    fuelAnomalyEmail: row.fuelAnomalyEmail,
    notifyDriverOnLicenceExpiry: row.notifyDriverOnLicenceExpiry,
    smsMinSeverity: (row.smsMinSeverity === 'WARNING' ? 'WARNING' : 'CRITICAL') as SmsMinSeverity,
    recipientRoles: roles,
    additionalEmails: Array.isArray(row.additionalEmails) ? row.additionalEmails : [],
    additionalPhones: Array.isArray(row.additionalPhones) ? row.additionalPhones : [],
    weeklyDigestEnabled: row.weeklyDigestEnabled,
    weeklyDigestDay: Math.max(0, Math.min(6, Number(row.weeklyDigestDay ?? 1))),
    weeklyDigestHourUtc: Math.max(0, Math.min(23, Number(row.weeklyDigestHourUtc ?? 6))),
    lastDigestWeekKey: row.lastDigestWeekKey || null,
    lastDigestSentAt: row.lastDigestSentAt ? row.lastDigestSentAt.toISOString() : null,
    updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
  };
}

export async function getOrDefaultOrgNotificationSettings(
  organizationId: string,
): Promise<OrgNotificationSettings> {
  const [row] = await db
    .select()
    .from(organizationNotificationSettings)
    .where(eq(organizationNotificationSettings.organizationId, organizationId))
    .limit(1);
  return mapSettingsRow(row);
}

export function serializeOutboundMessage(
  row: typeof outboundMessages.$inferSelect,
): OutboundMessageRecord {
  const status = row.status as OutboundStatus;
  return {
    id: row.id,
    channel: row.channel as OutboundChannel,
    eventType: row.eventType as OutboundEventType,
    severity: row.severity,
    provider: row.provider,
    recipient: row.recipient,
    recipientName: row.recipientName,
    subject: row.subject,
    bodyPreview: row.bodyPreview,
    isSensitive: row.isSensitive,
    canRetry: !row.isSensitive && Boolean(row.bodyText) && (status === 'FAILED' || status === 'NOT_CONFIGURED'),
    status,
    providerMessageId: row.providerMessageId,
    errorMessage: row.errorMessage,
    attemptCount: row.attemptCount,
    sentAt: row.sentAt ? row.sentAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

interface ProviderAttemptResult {
  ok: boolean;
  provider: string;
  status: OutboundStatus;
  providerMessageId: string | null;
  errorMessage: string | null;
}

function parseFromAddress(rawFrom: string): { name?: string; email: string } {
  const match = rawFrom.match(/^([^<]+)<([^>]+)>$/);
  if (match) {
    return { name: match[1].trim().replace(/^"|"$/g, ''), email: match[2].trim() };
  }
  return { email: rawFrom.trim() };
}

async function sendViaEmailProvider(params: {
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<ProviderAttemptResult> {
  const status = getOutboundProviderStatus();
  const safeSubject = sanitizeHeaderText(params.subject, 180);

  if (!status.emailConfigured || status.emailProvider === 'NONE') {
    return {
      ok: false,
      provider: 'UNCONFIGURED',
      status: 'NOT_CONFIGURED',
      providerMessageId: null,
      errorMessage: 'Email provider not configured on server (set RESEND_API_KEY or SENDGRID_API_KEY).',
    };
  }

  const fromHeader = status.emailFrom || 'FleetCore <noreply@fleetcore.app>';
  const replyTo = process.env.MAIL_REPLY_TO?.trim();

  try {
    if (status.emailProvider === 'RESEND') {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromHeader,
          to: [params.to],
          subject: safeSubject,
          text: params.text,
          html: params.html,
          ...(replyTo ? { reply_to: replyTo } : {}),
        }),
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      });

      const payload = (await response.json().catch(() => null)) as { id?: string; message?: string } | null;
      if (!response.ok) {
        return {
          ok: false,
          provider: 'RESEND',
          status: 'FAILED',
          providerMessageId: null,
          errorMessage: `Resend HTTP ${response.status}: ${sanitizeHeaderText(payload?.message || 'Delivery rejected', 240)}`,
        };
      }

      return {
        ok: true,
        provider: 'RESEND',
        status: 'SENT',
        providerMessageId: payload?.id || null,
        errorMessage: null,
      };
    }

    // SendGrid v3 REST API
    const parsedFrom = parseFromAddress(fromHeader);
    const response = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.SENDGRID_API_KEY!.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: params.to }], subject: safeSubject }],
        from: parsedFrom.name ? { email: parsedFrom.email, name: parsedFrom.name } : { email: parsedFrom.email },
        ...(replyTo ? { reply_to: { email: replyTo } } : {}),
        content: [
          { type: 'text/plain', value: params.text },
          { type: 'text/html', value: params.html },
        ],
      }),
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      return {
        ok: false,
        provider: 'SENDGRID',
        status: 'FAILED',
        providerMessageId: null,
        errorMessage: `SendGrid HTTP ${response.status}: ${sanitizeHeaderText(errBody || 'Delivery rejected', 240)}`,
      };
    }

    return {
      ok: true,
      provider: 'SENDGRID',
      status: 'SENT',
      providerMessageId: response.headers.get('x-message-id') || null,
      errorMessage: null,
    };
  } catch (err) {
    return {
      ok: false,
      provider: status.emailProvider,
      status: 'FAILED',
      providerMessageId: null,
      errorMessage: sanitizeHeaderText(
        err instanceof Error ? err.message : 'Email provider request failed',
        240,
      ),
    };
  }
}

async function sendViaSmsProvider(params: { to: string; text: string }): Promise<ProviderAttemptResult> {
  const status = getOutboundProviderStatus();

  if (!status.smsConfigured || status.smsProvider === 'NONE') {
    return {
      ok: false,
      provider: 'UNCONFIGURED',
      status: 'NOT_CONFIGURED',
      providerMessageId: null,
      errorMessage: "SMS provider not configured on server (set Africa's Talking or Twilio env vars).",
    };
  }

  try {
    if (status.smsProvider === 'AFRICASTALKING') {
      const isProd = process.env.AFRICASTALKING_ENV?.trim().toLowerCase() === 'production';
      const endpoint = isProd
        ? 'https://api.africastalking.com/version1/messaging'
        : 'https://api.sandbox.africastalking.com/version1/messaging';
      const form = new URLSearchParams();
      form.set('username', process.env.AFRICASTALKING_USERNAME!.trim());
      form.set('to', params.to);
      form.set('message', params.text);
      const senderId = process.env.AFRICASTALKING_SENDER_ID?.trim();
      if (senderId) form.set('from', senderId);

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          apiKey: process.env.AFRICASTALKING_API_KEY!.trim(),
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      });

      const payload = (await response.json().catch(() => null)) as {
        SMSMessageData?: {
          Message?: string;
          Recipients?: Array<{ statusCode?: number; status?: string; messageId?: string }>;
        };
      } | null;

      const firstRecipient = payload?.SMSMessageData?.Recipients?.[0];
      const accepted = response.ok && (!firstRecipient || (firstRecipient.statusCode !== undefined && firstRecipient.statusCode >= 100 && firstRecipient.statusCode < 200));

      if (!accepted) {
        const reason =
          firstRecipient?.status || payload?.SMSMessageData?.Message || `HTTP ${response.status}`;
        return {
          ok: false,
          provider: 'AFRICASTALKING',
          status: 'FAILED',
          providerMessageId: firstRecipient?.messageId || null,
          errorMessage: `Africa's Talking: ${sanitizeHeaderText(reason, 240)}`,
        };
      }

      return {
        ok: true,
        provider: 'AFRICASTALKING',
        status: 'SENT',
        providerMessageId: firstRecipient?.messageId || null,
        errorMessage: null,
      };
    }

    // Twilio REST API
    const sid = process.env.TWILIO_ACCOUNT_SID!.trim();
    const token = process.env.TWILIO_AUTH_TOKEN!.trim();
    const fromNumber = process.env.TWILIO_FROM_NUMBER!.trim();
    const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`;
    const form = new URLSearchParams();
    form.set('From', fromNumber);
    form.set('To', params.to);
    form.set('Body', params.text);

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    });

    const payload = (await response.json().catch(() => null)) as { sid?: string; message?: string } | null;
    if (!response.ok) {
      return {
        ok: false,
        provider: 'TWILIO',
        status: 'FAILED',
        providerMessageId: null,
        errorMessage: `Twilio HTTP ${response.status}: ${sanitizeHeaderText(payload?.message || 'Delivery rejected', 240)}`,
      };
    }

    return {
      ok: true,
      provider: 'TWILIO',
      status: 'SENT',
      providerMessageId: payload?.sid || null,
      errorMessage: null,
    };
  } catch (err) {
    return {
      ok: false,
      provider: status.smsProvider,
      status: 'FAILED',
      providerMessageId: null,
      errorMessage: sanitizeHeaderText(
        err instanceof Error ? err.message : 'SMS provider request failed',
        240,
      ),
    };
  }
}

export async function dispatchOutboundMessage(params: {
  organizationId: string | null;
  isDemo: boolean;
  notificationId?: string | null;
  channel: OutboundChannel;
  eventType: OutboundEventType;
  severity?: 'INFO' | 'WARNING' | 'CRITICAL' | string;
  recipient: string;
  recipientName?: string | null;
  subject?: string | null;
  text: string;
  html?: string | null;
  bodyPreview?: string;
  isSensitive?: boolean;
  dedupKey?: string | null;
  triggeredByUserId?: number | null;
  orgName?: string | null;
}): Promise<OutboundDispatchSummary | null> {
  const normalizedRecipient =
    params.channel === 'EMAIL'
      ? normalizeOutboundEmail(params.recipient)
      : normalizeOutboundPhone(params.recipient);

  if (!normalizedRecipient) return null;

  if (params.organizationId && params.dedupKey) {
    const existing = await db
      .select({ id: outboundMessages.id, status: outboundMessages.status, provider: outboundMessages.provider })
      .from(outboundMessages)
      .where(
        and(
          eq(outboundMessages.organizationId, params.organizationId),
          eq(outboundMessages.dedupKey, params.dedupKey),
          inArray(outboundMessages.status, ['SENT', 'SKIPPED_DEMO'])
        )
      )
      .limit(1);
    if (existing.length > 0) {
      return null;
    }
  }

  const safeSubject = params.channel === 'EMAIL' && params.subject ? sanitizeHeaderText(params.subject, 180) : null;
  const isSensitive = Boolean(params.isSensitive);
  const storedPreview = sanitizeHeaderText(
    params.bodyPreview || (isSensitive ? 'Sensitive transactional message (content redacted).' : params.text),
    240,
  );
  const storedBodyText = isSensitive ? null : params.text.slice(0, 8000);

  let attempt: ProviderAttemptResult;
  if (params.isDemo) {
    attempt = {
      ok: false,
      provider: 'DEMO_GUARD',
      status: 'SKIPPED_DEMO',
      providerMessageId: null,
      errorMessage: 'Demo workspace — external delivery suppressed for safety.',
    };
  } else if (params.channel === 'EMAIL') {
    const html =
      params.html ||
      buildBrandedEmailHtml({
        orgName: params.orgName,
        heading: safeSubject || 'FleetCore Notification',
        intro: params.text,
      });
    attempt = await sendViaEmailProvider({
      to: normalizedRecipient,
      subject: safeSubject || 'FleetCore Notification',
      text: params.text,
      html,
    });
  } else {
    attempt = await sendViaSmsProvider({
      to: normalizedRecipient,
      text: params.text,
    });
  }

  const now = new Date();
  const [inserted] = await db
    .insert(outboundMessages)
    .values({
      organizationId: params.organizationId,
      notificationId: params.notificationId ?? null,
      channel: params.channel,
      eventType: params.eventType,
      severity: String(params.severity || 'INFO').toUpperCase(),
      provider: attempt.provider,
      recipient: normalizedRecipient,
      recipientName: params.recipientName?.trim() || null,
      subject: safeSubject,
      bodyPreview: storedPreview,
      bodyText: storedBodyText,
      isSensitive,
      status: attempt.status,
      providerMessageId: attempt.providerMessageId,
      errorMessage: attempt.errorMessage,
      dedupKey: params.dedupKey || null,
      attemptCount: 1,
      triggeredByUserId: params.triggeredByUserId ?? null,
      sentAt: attempt.status === 'SENT' ? now : null,
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: outboundMessages.id });

  return {
    channel: params.channel,
    status: attempt.status,
    provider: attempt.provider,
    recipient: normalizedRecipient,
    messageId: inserted?.id || null,
    errorMessage: attempt.errorMessage,
  };
}

function userAllowsEvent(
  pref: typeof notificationPreferences.$inferSelect | undefined,
  eventType: OutboundEventType,
  channel: OutboundChannel,
): boolean {
  if (channel === 'EMAIL' && pref && !pref.emailEnabled) return false;
  if (channel === 'SMS' && (!pref || !pref.smsEnabled)) return false;
  if (!pref) return true;
  if (eventType === 'COMPLIANCE_EXPIRY' || eventType === 'RENEWAL_REVIEW') return pref.complianceAlerts;
  if (eventType === 'OFFLINE_TRACKER') return pref.telematicsAlerts;
  if (eventType === 'MAINTENANCE_DUE') return pref.maintenanceReminders;
  if (eventType === 'FUEL_ANOMALY') return pref.fuelAnomalies;
  return true;
}

function resolveNotificationAppPath(entityType?: string | null, entityId?: string | null): string {
  const t = String(entityType || '').toUpperCase();
  if (t === 'COMPLIANCE_REVIEW') return entityId ? `/app/compliance?tab=queue&reviewId=${encodeURIComponent(entityId)}` : '/app/compliance?tab=queue';
  if (t === 'DOCUMENT') return '/app/compliance';
  if (t === 'VEHICLE' && entityId) return `/app/vehicles/${encodeURIComponent(entityId)}`;
  if (t === 'DRIVER' && entityId) return `/app/drivers/${encodeURIComponent(entityId)}`;
  if (t === 'MAINTENANCE_SCHEDULE' || t === 'MAINTENANCE') return '/app/maintenance';
  return '/app/notifications';
}

export async function fanOutNotificationAlert(notification: {
  id: string;
  organizationId: string;
  userId?: number | null;
  category: string;
  severity: string;
  title: string;
  message: string;
  dedupKey?: string | null;
  entityType?: string | null;
  entityId?: string | null;
}): Promise<void> {
  const eventType = classifyNotificationEventType(notification);
  if (eventType === 'GENERAL_ALERT') return;

  const [org] = await db
    .select({ id: organizations.id, name: organizations.name, isDemo: organizations.isDemo })
    .from(organizations)
    .where(eq(organizations.id, notification.organizationId))
    .limit(1);
  if (!org) return;

  const settings = await getOrDefaultOrgNotificationSettings(org.id);
  const sendEmail = shouldDeliverOutboundForEvent(settings, {
    eventType,
    severity: notification.severity,
    channel: 'EMAIL',
  });
  const sendSms = shouldDeliverOutboundForEvent(settings, {
    eventType,
    severity: notification.severity,
    channel: 'SMS',
  });
  if (!sendEmail && !sendSms) return;

  const emailTargets = new Map<string, string | null>();
  const smsTargets = new Map<string, string | null>();

  if (notification.userId) {
    const [[targetUser], [pref]] = await Promise.all([
      db
        .select({ id: users.id, email: users.email, fullName: users.fullName, phone: users.phone, status: users.status })
        .from(users)
        .where(eq(users.id, notification.userId))
        .limit(1),
      db
        .select()
        .from(notificationPreferences)
        .where(
          and(
            eq(notificationPreferences.organizationId, org.id),
            eq(notificationPreferences.userId, notification.userId),
          ),
        )
        .limit(1),
    ]);

    if (targetUser && targetUser.status === 'ACTIVE') {
      if (sendEmail && userAllowsEvent(pref, eventType, 'EMAIL')) {
        const em = normalizeOutboundEmail(targetUser.email);
        if (em) emailTargets.set(em, targetUser.fullName);
      }
      if (sendSms && userAllowsEvent(pref, eventType, 'SMS')) {
        const ph = normalizeOutboundPhone(targetUser.phone);
        if (ph) smsTargets.set(ph, targetUser.fullName);
      }
    }
  } else {
    if (settings.recipientRoles.length > 0) {
      const [memberRows, prefRows] = await Promise.all([
        db
          .select({
            userId: users.id,
            email: users.email,
            fullName: users.fullName,
            phone: users.phone,
            role: memberships.role,
          })
          .from(memberships)
          .innerJoin(users, eq(memberships.userId, users.id))
          .where(
            and(
              eq(memberships.organizationId, org.id),
              eq(memberships.status, 'ACTIVE'),
              eq(users.status, 'ACTIVE'),
              inArray(memberships.role, settings.recipientRoles),
            ),
          ),
        db
          .select()
          .from(notificationPreferences)
          .where(eq(notificationPreferences.organizationId, org.id)),
      ]);

      const prefByUser = new Map(prefRows.map((p) => [p.userId, p]));
      for (const m of memberRows) {
        const pref = prefByUser.get(m.userId);
        if (sendEmail && userAllowsEvent(pref, eventType, 'EMAIL')) {
          const em = normalizeOutboundEmail(m.email);
          if (em) emailTargets.set(em, m.fullName);
        }
        if (sendSms && userAllowsEvent(pref, eventType, 'SMS')) {
          const ph = normalizeOutboundPhone(m.phone);
          if (ph) smsTargets.set(ph, m.fullName);
        }
      }
    }

    if (sendEmail) {
      for (const raw of settings.additionalEmails) {
        const em = normalizeOutboundEmail(raw);
        if (em && !emailTargets.has(em)) emailTargets.set(em, null);
      }
    }
    if (sendSms) {
      for (const raw of settings.additionalPhones) {
        const ph = normalizeOutboundPhone(raw);
        if (ph && !smsTargets.has(ph)) smsTargets.set(ph, null);
      }
    }
  }

  // Direct driver notification when their driving licence is expiring/expired
  if (
    eventType === 'COMPLIANCE_EXPIRY' &&
    notification.entityType === 'DRIVER' &&
    notification.entityId &&
    UUID_RE.test(notification.entityId) &&
    settings.notifyDriverOnLicenceExpiry
  ) {
    const [drv] = await db
      .select({ fullName: drivers.fullName, email: drivers.email, phone: drivers.phone })
      .from(drivers)
      .where(and(eq(drivers.id, notification.entityId), eq(drivers.organizationId, org.id)))
      .limit(1);
    if (drv) {
      if (sendEmail) {
        const em = normalizeOutboundEmail(drv.email);
        if (em && !emailTargets.has(em)) emailTargets.set(em, drv.fullName);
      }
      if (sendSms) {
        const ph = normalizeOutboundPhone(drv.phone);
        if (ph && !smsTargets.has(ph)) smsTargets.set(ph, drv.fullName);
      }
    }
  }

  const origin = resolvePublicAppOrigin();
  const actionUrl = `${origin}${resolveNotificationAppPath(notification.entityType, notification.entityId)}`;
  const sev = String(notification.severity || 'INFO').toUpperCase();
  const tone = sev === 'CRITICAL' ? 'rose' : sev === 'WARNING' ? 'amber' : 'sky';
  const subject = `[FleetCore ${sev}] ${sanitizeHeaderText(notification.title, 130)}`;
  const emailText = `${notification.title}\n\n${notification.message}\n\nOpen in FleetCore: ${actionUrl}`;
  const emailHtml = buildBrandedEmailHtml({
    orgName: org.name,
    eyebrow: `${sev} · ${notification.category.replace(/_/g, ' ')}`,
    heading: notification.title,
    intro: notification.message,
    ctaLabel: 'Review in FleetCore',
    ctaUrl: actionUrl,
    tone,
  });
  const smsText = formatSmsBody(org.name, notification.title, notification.message);
  const baseDedup = notification.dedupKey || `notif_${notification.id}`;

  const tasks: Array<Promise<unknown>> = [];
  for (const [email, name] of emailTargets) {
    tasks.push(
      dispatchOutboundMessage({
        organizationId: org.id,
        orgName: org.name,
        isDemo: org.isDemo,
        notificationId: notification.id,
        channel: 'EMAIL',
        eventType,
        severity: sev,
        recipient: email,
        recipientName: name,
        subject,
        text: emailText,
        html: emailHtml,
        bodyPreview: `${notification.title} — ${notification.message}`,
        dedupKey: `em:${baseDedup}:${email}`,
      }).catch((err) => console.warn('[outbound] Email fan-out error:', err)),
    );
  }
  for (const [phone, name] of smsTargets) {
    tasks.push(
      dispatchOutboundMessage({
        organizationId: org.id,
        orgName: org.name,
        isDemo: org.isDemo,
        notificationId: notification.id,
        channel: 'SMS',
        eventType,
        severity: sev,
        recipient: phone,
        recipientName: name,
        text: smsText,
        bodyPreview: smsText,
        dedupKey: `sms:${baseDedup}:${phone}`,
      }).catch((err) => console.warn('[outbound] SMS fan-out error:', err)),
    );
  }

  await Promise.allSettled(tasks);
}

export async function sendTeamInviteEmail(params: {
  organizationId: string;
  organizationName: string;
  isDemo: boolean;
  email: string;
  role: string;
  token: string;
  expiresAt: Date;
  invitedByEmail: string;
  inviterUserId: number;
  origin: string;
}): Promise<OutboundDispatchSummary | null> {
  const roleLabel = ROLE_LABELS[params.role as RoleKey] || params.role;
  const joinUrl = buildInviteJoinUrl(params.origin, params.token, params.email);
  const expiresFormatted = params.expiresAt.toISOString().slice(0, 10);
  const subject = `You're invited to join ${params.organizationName} on FleetCore`;

  const text = [
    `Hello,`,
    '',
    `${params.invitedByEmail} has invited you to join ${params.organizationName} on FleetCore as ${roleLabel}.`,
    '',
    `Accept your invitation: ${joinUrl}`,
    `Or enter invitation code: ${params.token}`,
    '',
    `This invitation expires on ${expiresFormatted}.`,
  ].join('\n');

  const html = buildBrandedEmailHtml({
    orgName: params.organizationName,
    eyebrow: 'Team Invitation',
    heading: `Join ${params.organizationName} on FleetCore`,
    intro: `${params.invitedByEmail} invited you to collaborate in FleetCore. Use the button below to create your account or accept with your existing email.`,
    highlights: [
      { label: 'Organization', value: params.organizationName },
      { label: 'Assigned Role', value: roleLabel },
      { label: 'Invitation Code', value: params.token },
      { label: 'Expires On', value: expiresFormatted },
    ],
    ctaLabel: 'Accept Invitation',
    ctaUrl: joinUrl,
    tone: 'emerald',
    footerNote: 'If you were not expecting this invitation, you can safely ignore this email.',
  });

  return dispatchOutboundMessage({
    organizationId: params.organizationId,
    orgName: params.organizationName,
    isDemo: params.isDemo,
    channel: 'EMAIL',
    eventType: 'TEAM_INVITE',
    severity: 'INFO',
    recipient: params.email,
    subject,
    text,
    html,
    bodyPreview: `Invitation sent for ${roleLabel} (join link & code redacted).`,
    isSensitive: true,
    triggeredByUserId: params.inviterUserId,
  });
}

export async function sendPasswordResetMessages(params: {
  organizationId: string | null;
  organizationName?: string | null;
  isDemo: boolean;
  email: string;
  phone?: string | null;
  code: string;
  expiresAt: Date;
  triggeredByUserId?: number | null;
  origin: string;
  isAdminIssued: boolean;
}): Promise<{ email: OutboundDispatchSummary | null; sms: OutboundDispatchSummary | null }> {
  const recoveryUrl = buildRecoveryUrl(params.origin, params.email, params.code);
  const subject = 'FleetCore Password Recovery Code';
  const expiresTime = params.expiresAt.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const issuerNote = params.isAdminIssued
    ? 'Your organization administrator generated a one-time password recovery code for your account.'
    : 'We received a request to reset the password for your FleetCore account.';

  const text = [
    issuerNote,
    '',
    `Recovery code: ${params.code}`,
    `Direct link: ${recoveryUrl}`,
    '',
    `This code expires in 15 minutes (${expiresTime}). If you did not request this, contact your administrator immediately.`,
  ].join('\n');

  const html = buildBrandedEmailHtml({
    orgName: params.organizationName || undefined,
    eyebrow: 'Account Security',
    heading: 'Password Recovery Code',
    intro: `${issuerNote} Enter the single-use code below or open the direct recovery link to choose a new password.`,
    highlights: [
      { label: 'One-Time Code', value: params.code },
      { label: 'Valid Until', value: expiresTime },
    ],
    ctaLabel: 'Reset Password',
    ctaUrl: recoveryUrl,
    tone: 'sky',
    footerNote: 'Never share this recovery code with anyone. It expires automatically after 15 minutes.',
  });

  const email = await dispatchOutboundMessage({
    organizationId: params.organizationId,
    orgName: params.organizationName,
    isDemo: params.isDemo,
    channel: 'EMAIL',
    eventType: 'PASSWORD_RESET',
    severity: 'INFO',
    recipient: params.email,
    subject,
    text,
    html,
    bodyPreview: params.isAdminIssued
      ? 'Admin-issued password recovery email dispatched (code redacted).'
      : 'Self-service password recovery email dispatched (code redacted).',
    isSensitive: true,
    triggeredByUserId: params.triggeredByUserId ?? null,
  });

  let sms: OutboundDispatchSummary | null = null;
  const normalizedPhone = normalizeOutboundPhone(params.phone);
  if (normalizedPhone && getOutboundProviderStatus().smsConfigured && !params.isDemo) {
    let orgAllowsSms = false;
    if (params.organizationId) {
      const settings = await getOrDefaultOrgNotificationSettings(params.organizationId);
      orgAllowsSms = settings.smsEnabled && settings.autoSendPasswordResets;
    }
    if (orgAllowsSms) {
      sms = await dispatchOutboundMessage({
        organizationId: params.organizationId,
        orgName: params.organizationName,
        isDemo: params.isDemo,
        channel: 'SMS',
        eventType: 'PASSWORD_RESET',
        severity: 'INFO',
        recipient: normalizedPhone,
        text: `FleetCore recovery code: ${params.code}. Expires in 15 minutes. Do not share this code.`,
        bodyPreview: 'Password recovery SMS dispatched (code redacted).',
        isSensitive: true,
        triggeredByUserId: params.triggeredByUserId ?? null,
      });
    }
  }

  return { email, sms };
}

export async function retryOutboundMessage(
  organizationId: string,
  messageId: string,
): Promise<
  | { ok: true; record: OutboundMessageRecord }
  | { ok: false; status: number; error: string }
> {
  if (!UUID_RE.test(messageId)) {
    return { ok: false, status: 400, error: 'Invalid delivery log identifier.' };
  }

  const [[row], [org]] = await Promise.all([
    db
      .select()
      .from(outboundMessages)
      .where(and(eq(outboundMessages.id, messageId), eq(outboundMessages.organizationId, organizationId)))
      .limit(1),
    db
      .select({ id: organizations.id, name: organizations.name, isDemo: organizations.isDemo })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1),
  ]);

  if (!row || !org) {
    return { ok: false, status: 404, error: 'Delivery record not found.' };
  }
  if (row.isSensitive || !row.bodyText) {
    return {
      ok: false,
      status: 400,
      error: 'Sensitive invite and password reset messages are redacted and cannot be replayed from the log. Issue a new invite resend or reset code instead.',
    };
  }
  if (row.status === 'SENT') {
    return { ok: false, status: 400, error: 'This message was already delivered.' };
  }

  let attempt: ProviderAttemptResult;
  if (org.isDemo) {
    attempt = {
      ok: false,
      provider: 'DEMO_GUARD',
      status: 'SKIPPED_DEMO',
      providerMessageId: null,
      errorMessage: 'Demo workspace — external delivery suppressed for safety.',
    };
  } else if (row.channel === 'EMAIL') {
    attempt = await sendViaEmailProvider({
      to: row.recipient,
      subject: row.subject || 'FleetCore Notification',
      text: row.bodyText,
      html: buildBrandedEmailHtml({
        orgName: org.name,
        heading: row.subject || 'FleetCore Notification',
        intro: row.bodyText,
      }),
    });
  } else {
    attempt = await sendViaSmsProvider({
      to: row.recipient,
      text: row.bodyText,
    });
  }

  const now = new Date();
  const [updated] = await db
    .update(outboundMessages)
    .set({
      provider: attempt.provider,
      status: attempt.status,
      providerMessageId: attempt.providerMessageId,
      errorMessage: attempt.errorMessage,
      attemptCount: row.attemptCount + 1,
      sentAt: attempt.status === 'SENT' ? now : row.sentAt,
      updatedAt: now,
    })
    .where(and(eq(outboundMessages.id, row.id), eq(outboundMessages.organizationId, organizationId)))
    .returning();

  return { ok: true, record: serializeOutboundMessage(updated) };
}

export async function buildAndSendWeeklyDigest(
  organizationId: string,
  options?: { triggeredByUserId?: number | null; origin?: string; force?: boolean },
): Promise<{
  weekKey: string;
  recipientCount: number;
  sentCount: number;
  demoCount: number;
  failedCount: number;
  notConfiguredCount: number;
  snapshot: WeeklyDigestSnapshot;
}> {
  const now = new Date();
  const weekKey = getIsoWeekKey(now);
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const sixHoursAgo = new Date(now.getTime() - 6 * 60 * 60 * 1000);
  const in30Days = new Date(now.getTime() + COMPLIANCE_WARNING_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);

  const [[org], settings, orgVehicles, orgDrivers, pendingReviewsRows, activeGateways, openMaintRows, dueSchedRows, completedTripsRows, fuelRows] =
    await Promise.all([
      db
        .select({ id: organizations.id, name: organizations.name, currency: organizations.currency, isDemo: organizations.isDemo })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1),
      getOrDefaultOrgNotificationSettings(organizationId),
      db
        .select({
          registrationNumber: vehicles.registrationNumber,
          insuranceExpiry: vehicles.insuranceExpiry,
          ntsaInspectionExpiry: vehicles.ntsaInspectionExpiry,
        })
        .from(vehicles)
        .where(and(eq(vehicles.organizationId, organizationId), eq(vehicles.isArchived, false))),
      db
        .select({ fullName: drivers.fullName, licenceExpiry: drivers.licenceExpiry })
        .from(drivers)
        .where(eq(drivers.organizationId, organizationId)),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(complianceReviews)
        .where(and(eq(complianceReviews.organizationId, organizationId), eq(complianceReviews.status, 'PENDING_REVIEW'))),
      db
        .select({
          externalDeviceId: telematicsGatewayDevices.externalDeviceId,
          lastSeenAt: telematicsGatewayDevices.lastSeenAt,
          registrationNumber: vehicles.registrationNumber,
        })
        .from(telematicsGatewayDevices)
        .innerJoin(vehicles, eq(telematicsGatewayDevices.vehicleId, vehicles.id))
        .where(and(eq(telematicsGatewayDevices.organizationId, organizationId), eq(telematicsGatewayDevices.isActive, true), isNotNull(telematicsGatewayDevices.lastSeenAt))),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(maintenanceRecords)
        .where(and(eq(maintenanceRecords.organizationId, organizationId), notInArray(maintenanceRecords.status, ['COMPLETED', 'CANCELLED', 'REJECTED']))),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(maintenanceSchedules)
        .where(and(eq(maintenanceSchedules.organizationId, organizationId), eq(maintenanceSchedules.isActive, true), lte(maintenanceSchedules.nextDueDate, in30Days))),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(trips)
        .where(and(eq(trips.organizationId, organizationId), eq(trips.status, 'COMPLETED'), gte(trips.actualArrival, sevenDaysAgo))),
      db
        .select({ total: sql<string>`coalesce(sum(${fuelTransactions.totalAmount}), 0)::text` })
        .from(fuelTransactions)
        .where(and(eq(fuelTransactions.organizationId, organizationId), gte(fuelTransactions.purchasedAt, sevenDaysAgo))),
    ]);

  if (!org) {
    throw new Error('Organization not found');
  }

  let expiredObligations = 0;
  let expiringSoonObligations = 0;
  const urgentItems: WeeklyDigestSnapshot['urgentItems'] = [];

  for (const v of orgVehicles) {
    const insStage = classifyExpiryAlertStage(v.insuranceExpiry, now, COMPLIANCE_WARNING_WINDOW_DAYS);
    if (insStage === 'expired') {
      expiredObligations += 1;
      urgentItems.push({ label: `${v.registrationNumber} Insurance`, detail: `Expired ${v.insuranceExpiry}`, severity: 'CRITICAL' });
    } else if (insStage === '30d') {
      expiringSoonObligations += 1;
      urgentItems.push({ label: `${v.registrationNumber} Insurance`, detail: `Expires ${v.insuranceExpiry}`, severity: 'WARNING' });
    }
    const ntsaStage = classifyExpiryAlertStage(v.ntsaInspectionExpiry, now, COMPLIANCE_WARNING_WINDOW_DAYS);
    if (ntsaStage === 'expired') {
      expiredObligations += 1;
      urgentItems.push({ label: `${v.registrationNumber} NTSA Inspection`, detail: `Expired ${v.ntsaInspectionExpiry}`, severity: 'CRITICAL' });
    } else if (ntsaStage === '30d') {
      expiringSoonObligations += 1;
      urgentItems.push({ label: `${v.registrationNumber} NTSA Inspection`, detail: `Expires ${v.ntsaInspectionExpiry}`, severity: 'WARNING' });
    }
  }

  for (const d of orgDrivers) {
    const licStage = classifyExpiryAlertStage(d.licenceExpiry, now, COMPLIANCE_WARNING_WINDOW_DAYS);
    if (licStage === 'expired') {
      expiredObligations += 1;
      urgentItems.push({ label: `${d.fullName} Licence`, detail: `Expired ${d.licenceExpiry}`, severity: 'CRITICAL' });
    } else if (licStage === '30d') {
      expiringSoonObligations += 1;
      urgentItems.push({ label: `${d.fullName} Licence`, detail: `Expires ${d.licenceExpiry}`, severity: 'WARNING' });
    }
  }

  let offlineTrackers = 0;
  for (const gw of activeGateways) {
    if (gw.lastSeenAt && gw.lastSeenAt.getTime() < sixHoursAgo.getTime()) {
      offlineTrackers += 1;
      urgentItems.push({
        label: `${gw.registrationNumber} GPS Tracker`,
        detail: `Offline since ${gw.lastSeenAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`,
        severity: 'CRITICAL',
      });
    }
  }

  urgentItems.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'CRITICAL' ? -1 : 1));

  const snapshot: WeeklyDigestSnapshot = {
    periodLabel: `${sevenDaysAgo.toISOString().slice(0, 10)} – ${now.toISOString().slice(0, 10)}`,
    currency: org.currency || 'KES',
    expiredObligations,
    expiringSoonObligations,
    pendingReviews: Number(pendingReviewsRows[0]?.count ?? 0),
    offlineTrackers,
    openWorkOrders: Number(openMaintRows[0]?.count ?? 0),
    dueSchedules: Number(dueSchedRows[0]?.count ?? 0),
    completedTrips7d: Number(completedTripsRows[0]?.count ?? 0),
    fuelSpend7d: Number(fuelRows[0]?.total ?? 0),
    urgentItems: urgentItems.slice(0, 6),
  };

  // Resolve email recipients
  const recipients = new Map<string, string | null>();
  if (settings.recipientRoles.length > 0) {
    const memberRows = await db
      .select({ email: users.email, fullName: users.fullName })
      .from(memberships)
      .innerJoin(users, eq(memberships.userId, users.id))
      .where(
        and(
          eq(memberships.organizationId, org.id),
          eq(memberships.status, 'ACTIVE'),
          eq(users.status, 'ACTIVE'),
          inArray(memberships.role, settings.recipientRoles),
        ),
      );
    for (const m of memberRows) {
      const em = normalizeOutboundEmail(m.email);
      if (em) recipients.set(em, m.fullName);
    }
  }
  for (const raw of settings.additionalEmails) {
    const em = normalizeOutboundEmail(raw);
    if (em && !recipients.has(em)) recipients.set(em, null);
  }

  const origin = options?.origin || resolvePublicAppOrigin();
  const content = buildWeeklyDigestContent(org.name, origin, snapshot);

  let sentCount = 0;
  let demoCount = 0;
  let failedCount = 0;
  let notConfiguredCount = 0;

  for (const [email, name] of recipients) {
    const result = await dispatchOutboundMessage({
      organizationId: org.id,
      orgName: org.name,
      isDemo: org.isDemo,
      channel: 'EMAIL',
      eventType: 'WEEKLY_DIGEST',
      severity: expiredObligations > 0 || offlineTrackers > 0 ? 'WARNING' : 'INFO',
      recipient: email,
      recipientName: name,
      subject: content.subject,
      text: content.text,
      html: content.html,
      bodyPreview: `${expiredObligations} expired · ${expiringSoonObligations} expiring ≤30d · ${pendingReviewsRows[0]?.count ?? 0} pending reviews · ${offlineTrackers} offline trackers`,
      dedupKey: options?.force ? null : `digest:${weekKey}:${email}`,
      triggeredByUserId: options?.triggeredByUserId ?? null,
    });
    if (!result) continue;
    if (result.status === 'SENT') sentCount += 1;
    else if (result.status === 'SKIPPED_DEMO') demoCount += 1;
    else if (result.status === 'NOT_CONFIGURED') notConfiguredCount += 1;
    else failedCount += 1;
  }

  if (sentCount > 0 || demoCount > 0 || (recipients.size > 0 && !options?.force)) {
    const [existing] = await db
      .select({ id: organizationNotificationSettings.id })
      .from(organizationNotificationSettings)
      .where(eq(organizationNotificationSettings.organizationId, org.id))
      .limit(1);
    if (existing) {
      await db
        .update(organizationNotificationSettings)
        .set({ lastDigestWeekKey: weekKey, lastDigestSentAt: now, updatedAt: now })
        .where(eq(organizationNotificationSettings.id, existing.id));
    } else {
      await db.insert(organizationNotificationSettings).values({
        organizationId: org.id,
        lastDigestWeekKey: weekKey,
        lastDigestSentAt: now,
      });
    }
  }

  return {
    weekKey,
    recipientCount: recipients.size,
    sentCount,
    demoCount,
    failedCount,
    notConfiguredCount,
    snapshot,
  };
}

export async function runScheduledWeeklyDigests(now: Date = new Date()): Promise<number> {
  let triggered = 0;
  try {
    const activeOrgs = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.status, 'ACTIVE'));

    for (const org of activeOrgs) {
      const settings = await getOrDefaultOrgNotificationSettings(org.id);
      if (!isWeeklyDigestDue(settings, now)) continue;
      const res = await buildAndSendWeeklyDigest(org.id, { force: false });
      if (res.sentCount > 0 || res.demoCount > 0) triggered += 1;
    }
  } catch (err) {
    console.warn('[outbound] Weekly digest cycle error:', err instanceof Error ? err.message : String(err));
  }
  return triggered;
}

export async function findPrimaryOrgForUser(
  userId: number,
): Promise<{ id: string; name: string; isDemo: boolean } | null> {
  const [row] = await db
    .select({ id: organizations.id, name: organizations.name, isDemo: organizations.isDemo })
    .from(memberships)
    .innerJoin(organizations, eq(memberships.organizationId, organizations.id))
    .where(and(eq(memberships.userId, userId), eq(memberships.status, 'ACTIVE')))
    .orderBy(desc(memberships.createdAt))
    .limit(1);
  return row || null;
}

export function isValidUuid(value: string | undefined | null): value is string {
  return Boolean(value && UUID_RE.test(value.trim()));
}
