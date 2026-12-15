import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ORG_NOTIFICATION_SETTINGS,
  buildBrandedEmailHtml,
  buildWeeklyDigestContent,
  classifyNotificationEventType,
  escapeHtml,
  formatSmsBody,
  formatUtcHourWithEat,
  getIsoWeekKey,
  isSafeHttpUrl,
  isWeeklyDigestDue,
  normalizeOutboundEmail,
  normalizeOutboundPhone,
  parseRecipientList,
  sanitizeHeaderText,
  shouldDeliverOutboundForEvent,
} from '../src/shared/outboundAlerts.ts';
import { getOutboundProviderStatus } from '../src/server/services/outboundDelivery.ts';
import { organizationNotificationSettings, outboundMessages } from '../src/db/schema.ts';
import { TENANT_SCOPED_TABLES } from '../src/db/schema/rls.ts';
import { PERFORMANCE_INDEX_DEFINITIONS } from '../src/db/indexes.ts';

describe('Outbound recipient validation & sanitization', () => {
  it('normalizes Kenyan local and international phone numbers to E.164', () => {
    expect(normalizeOutboundPhone('0712 345 678')).toBe('+254712345678');
    expect(normalizeOutboundPhone('0112-345-678')).toBe('+254112345678');
    expect(normalizeOutboundPhone('254722000111')).toBe('+254722000111');
    expect(normalizeOutboundPhone('+254 700 123 456')).toBe('+254700123456');
    expect(normalizeOutboundPhone('00447911123456')).toBe('+447911123456');
    expect(normalizeOutboundPhone('+1 (415) 555-2671')).toBe('+14155552671');
    expect(normalizeOutboundPhone('not-a-phone')).toBeNull();
    expect(normalizeOutboundPhone('123')).toBeNull();
    expect(normalizeOutboundPhone('')).toBeNull();
  });

  it('normalizes emails and parses deduplicated recipient lists up to maxItems', () => {
    expect(normalizeOutboundEmail('  Ops@FleetCore.CO.KE ')).toBe('ops@fleetcore.co.ke');
    expect(normalizeOutboundEmail('invalid@')).toBeNull();

    const parsed = parseRecipientList(
      'ops@example.com, OPS@example.com; bad-email\nmanager@example.com, third@example.com',
      'email',
      2,
    );
    expect(parsed.valid).toEqual(['ops@example.com', 'manager@example.com']);
    expect(parsed.invalid).toEqual(['bad-email']);
  });

  it('strips header injection characters, escapes HTML, and blocks unsafe CTA URLs', () => {
    expect(sanitizeHeaderText('Hello\r\nBcc: evil@example.com')).toBe('Hello Bcc: evil@example.com');
    expect(escapeHtml('<script>alert("x")</script>')).toBe('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
    expect(isSafeHttpUrl('https://app.fleetcore.co.ke/app/compliance')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('data:text/html;base64,PHNjcmlwdD4=')).toBe(false);

    const html = buildBrandedEmailHtml({
      orgName: 'Savannah <Logistics>',
      heading: '<b>Urgent</b>',
      intro: 'Line 1\nLine 2',
      ctaLabel: 'Click',
      ctaUrl: 'javascript:alert(1)',
    });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('Savannah &lt;Logistics&gt;');
    expect(html).toContain('&lt;b&gt;Urgent&lt;/b&gt;');
    expect(html).toContain('Line 1<br />Line 2');
  });
});

describe('Outbound event classification, routing & weekly digest scheduling', () => {
  it('classifies operational notifications into canonical outbound event types', () => {
    expect(classifyNotificationEventType({ category: 'COMPLIANCE', entityType: 'VEHICLE' })).toBe('COMPLIANCE_EXPIRY');
    expect(classifyNotificationEventType({ category: 'COMPLIANCE', entityType: 'COMPLIANCE_REVIEW', dedupKey: 'comp_sub_1' })).toBe('RENEWAL_REVIEW');
    expect(classifyNotificationEventType({ category: 'TELEMATICS', dedupKey: 'gw_offline_1_2026-12-15' })).toBe('OFFLINE_TRACKER');
    expect(classifyNotificationEventType({ category: 'MAINTENANCE' })).toBe('MAINTENANCE_DUE');
    expect(classifyNotificationEventType({ category: 'FUEL' })).toBe('FUEL_ANOMALY');
    expect(classifyNotificationEventType({ category: 'BILLING' })).toBe('GENERAL_ALERT');
  });

  it('enforces channel toggles, per-event flags, and SMS minimum severity', () => {
    const base = { ...DEFAULT_ORG_NOTIFICATION_SETTINGS, smsEnabled: true, smsMinSeverity: 'CRITICAL' as const };
    expect(shouldDeliverOutboundForEvent(base, { eventType: 'COMPLIANCE_EXPIRY', severity: 'WARNING', channel: 'EMAIL' })).toBe(true);
    expect(shouldDeliverOutboundForEvent(base, { eventType: 'COMPLIANCE_EXPIRY', severity: 'WARNING', channel: 'SMS' })).toBe(false);
    expect(shouldDeliverOutboundForEvent(base, { eventType: 'COMPLIANCE_EXPIRY', severity: 'CRITICAL', channel: 'SMS' })).toBe(true);
    expect(shouldDeliverOutboundForEvent(base, { eventType: 'RENEWAL_REVIEW', severity: 'CRITICAL', channel: 'SMS' })).toBe(false);
    expect(shouldDeliverOutboundForEvent(base, { eventType: 'FUEL_ANOMALY', severity: 'WARNING', channel: 'EMAIL' })).toBe(false);

    const warnSms = { ...base, smsMinSeverity: 'WARNING' as const };
    expect(shouldDeliverOutboundForEvent(warnSms, { eventType: 'OFFLINE_TRACKER', severity: 'WARNING', channel: 'SMS' })).toBe(true);
    expect(shouldDeliverOutboundForEvent(warnSms, { eventType: 'OFFLINE_TRACKER', severity: 'INFO', channel: 'SMS' })).toBe(false);
  });

  it('formats SMS bodies concisely within length cap', () => {
    const sms = formatSmsBody('Savannah Hauliers', 'Insurance Expired: KDK 418M', 'A'.repeat(400), 160);
    expect(sms.length).toBeLessThanOrEqual(160);
    expect(sms.endsWith('…')).toBe(true);
  });

  it('computes ISO week keys and evaluates weekly digest schedule once per week', () => {
    const monMorning = new Date('2026-12-14T06:05:00Z'); // Monday
    const monEarly = new Date('2026-12-14T05:59:00Z');
    const tueMorning = new Date('2026-12-15T08:00:00Z');
    const wk = getIsoWeekKey(monMorning);
    expect(wk).toBe('2026-W51');
    expect(formatUtcHourWithEat(6)).toBe('06:00 UTC (09:00 EAT)');

    const cfg = {
      emailEnabled: true,
      weeklyDigestEnabled: true,
      weeklyDigestDay: 1,
      weeklyDigestHourUtc: 6,
      lastDigestWeekKey: null as string | null,
    };
    expect(isWeeklyDigestDue(cfg, monEarly)).toBe(false);
    expect(isWeeklyDigestDue(cfg, monMorning)).toBe(true);
    expect(isWeeklyDigestDue({ ...cfg, lastDigestWeekKey: wk }, monMorning)).toBe(false);
    expect(isWeeklyDigestDue(cfg, tueMorning)).toBe(false);
  });

  it('builds branded weekly digest content with safe links and metrics', () => {
    const digest = buildWeeklyDigestContent('Savannah Fleet', 'https://app.fleetcore.co.ke/', {
      periodLabel: '2026-12-08 – 2026-12-15',
      currency: 'KES',
      expiredObligations: 1,
      expiringSoonObligations: 3,
      pendingReviews: 2,
      offlineTrackers: 1,
      openWorkOrders: 4,
      dueSchedules: 2,
      completedTrips7d: 19,
      fuelSpend7d: 148500,
      urgentItems: [{ label: 'KDK 418M Insurance', detail: 'Expired 2026-12-10', severity: 'CRITICAL' }],
    });
    expect(digest.subject).toContain('Savannah Fleet');
    expect(digest.text).toContain('Expired compliance items: 1');
    expect(digest.text).toContain('KES 148,500');
    expect(digest.html).toContain('https://app.fleetcore.co.ke/app/compliance');
    expect(digest.html).toContain('KDK 418M Insurance');
  });
});

describe('Outbound provider detection, schema, RLS & indexes', () => {
  it('detects provider preference without returning raw secret values', () => {
    const both = getOutboundProviderStatus({
      RESEND_API_KEY: 're_secret',
      SENDGRID_API_KEY: 'SG.secret',
      MAIL_FROM: 'ops@fleetcore.co.ke',
      TWILIO_ACCOUNT_SID: 'AC123',
      TWILIO_AUTH_TOKEN: 'tw_secret',
      TWILIO_FROM_NUMBER: '+14155550100',
    });
    expect(both).toMatchObject({
      emailConfigured: true,
      emailProvider: 'RESEND',
      emailFrom: 'ops@fleetcore.co.ke',
      smsConfigured: true,
      smsProvider: 'TWILIO',
      smsEnvironment: 'production',
      smsSenderConfigured: true,
    });
    const raw = JSON.stringify(both);
    expect(raw).not.toContain('re_secret');
    expect(raw).not.toContain('tw_secret');
  });

  it('registers outbound tables in Drizzle schema, tenant RLS list, and performance indexes', () => {
    expect(organizationNotificationSettings).toBeDefined();
    expect(outboundMessages).toBeDefined();
    expect(TENANT_SCOPED_TABLES).toContain('organization_notification_settings');
    expect(TENANT_SCOPED_TABLES).toContain('outbound_messages');
    const names = PERFORMANCE_INDEX_DEFINITIONS.map((d) => d.name);
    expect(names).toContain('outbound_messages_org_created_idx');
    expect(names).toContain('outbound_messages_org_status_idx');
    expect(names).toContain('outbound_messages_org_dedup_idx');
  });
});
