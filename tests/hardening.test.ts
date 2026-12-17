import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  isTokenVersionCurrent,
  signAuthToken,
  verifyAuthToken,
} from '../src/server/auth.ts';
import {
  buildInviteJoinUrl,
  buildRecoveryUrl,
  buildUsageSummary,
  evaluateQuota,
} from '../src/shared/planQuotas.ts';
import {
  DOCUMENT_ENTITY_TYPES,
  evaluateDocumentExpiry,
  isIsoDateString,
  isPreviewableDocumentMime,
  isSafeDocumentMime,
  parseCsvPreview,
} from '../src/shared/documents.ts';
import {
  countOutboxStatus,
  mergeFuelWithQueue,
  mergeIncidentsWithQueue,
  resolveHeaderSyncIndicator,
  type QueuedFuelEntry,
  type QueuedIncidentEntry,
} from '../src/shared/offlineSync.ts';
import { validateEnvironment } from '../src/server/env.ts';
import { AppError, formatErrorResponse } from '../src/server/errors.ts';

describe('Session Token Signing & Version Enforcement', () => {
  it('signs and verifies valid tokens with embedded token version (tv)', () => {
    const exp = Date.now() + 60_000;
    const token = signAuthToken({
      uid: 'local_user_1',
      email: 'ops@fleetcore.co.ke',
      exp,
      tv: 4,
    });

    expect(token.startsWith('fc_auth.')).toBe(true);
    const verified = verifyAuthToken(token);
    expect(verified).toEqual({
      uid: 'local_user_1',
      email: 'ops@fleetcore.co.ke',
      exp,
      tv: 4,
    });
  });

  it('defaults omitted or invalid token versions to 1 when signing', () => {
    const token = signAuthToken({
      uid: 'local_user_2',
      email: 'dispatch@fleetcore.co.ke',
      exp: Date.now() + 60_000,
    });
    expect(verifyAuthToken(token)?.tv).toBe(1);
  });

  it('rejects tampered payloads, forged signatures, and expired tokens', () => {
    const token = signAuthToken({
      uid: 'local_user_3',
      email: 'admin@fleetcore.co.ke',
      exp: Date.now() + 60_000,
      tv: 2,
    });
    const parts = token.split('.');
    const tamperedSig = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -1)}X`;
    expect(verifyAuthToken(tamperedSig)).toBeNull();

    const forgedPayload = Buffer.from(
      JSON.stringify({ uid: 'local_user_3', email: 'admin@fleetcore.co.ke', exp: Date.now() + 60_000, tv: 99 }),
    ).toString('base64url');
    expect(verifyAuthToken(`${parts[0]}.${forgedPayload}.${parts[2]}`)).toBeNull();

    const expired = signAuthToken({
      uid: 'local_user_3',
      email: 'admin@fleetcore.co.ke',
      exp: Date.now() - 1000,
      tv: 2,
    });
    expect(verifyAuthToken(expired)).toBeNull();
    expect(verifyAuthToken('not-a-valid-token')).toBeNull();
  });

  it('checks whether claimed token version matches database version', () => {
    expect(isTokenVersionCurrent(3, 3)).toBe(true);
    expect(isTokenVersionCurrent(undefined, 1)).toBe(true);
    expect(isTokenVersionCurrent(2, 3)).toBe(false);
    expect(isTokenVersionCurrent(undefined, 2)).toBe(false);
  });
});

describe('Plan Quotas & Shareable Auth Links', () => {
  it('evaluates NOMINAL, WARNING (80%+), EXCEEDED, and unlimited (0) quotas', () => {
    expect(evaluateQuota(3, 10)).toMatchObject({
      current: 3,
      limit: 10,
      remaining: 7,
      percentUsed: 30,
      status: 'NOMINAL',
      unlimited: false,
    });
    expect(evaluateQuota(8, 10)).toMatchObject({
      remaining: 2,
      percentUsed: 80,
      status: 'WARNING',
      unlimited: false,
    });
    expect(evaluateQuota(10, 10)).toMatchObject({
      remaining: 0,
      percentUsed: 100,
      status: 'EXCEEDED',
      unlimited: false,
    });
    expect(evaluateQuota(14, 10)).toMatchObject({
      remaining: 0,
      percentUsed: 100,
      status: 'EXCEEDED',
    });
    expect(evaluateQuota(250, 0)).toMatchObject({
      current: 250,
      limit: 0,
      status: 'NOMINAL',
      unlimited: true,
    });
  });

  it('combines active members and pending invitations in buildUsageSummary', () => {
    const summary = buildUsageSummary({
      planCode: 'STARTER',
      planName: 'Starter Fleet',
      vehicleCount: 4,
      vehicleLimit: 5,
      activeUserCount: 3,
      pendingInviteCount: 2,
      userLimit: 5,
    });
    expect(summary.vehicles.status).toBe('WARNING');
    expect(summary.userSeatsUsed).toBe(5);
    expect(summary.users.status).toBe('EXCEEDED');
    expect(summary.users.remaining).toBe(0);
  });

  it('builds encoded invite join and password recovery URLs', () => {
    const inviteUrl = buildInviteJoinUrl('https://fleet.example.co.ke/', '  abc123  ', 'Ops+1@Example.co.ke ');
    const parsedInvite = new URL(inviteUrl);
    expect(parsedInvite.pathname).toBe('/register');
    expect(parsedInvite.searchParams.get('invite')).toBe('abc123');
    expect(parsedInvite.searchParams.get('email')).toBe('ops+1@example.co.ke');

    const recoveryUrl = buildRecoveryUrl('https://fleet.example.co.ke', 'Driver@Example.co.ke', ' 9F4K2A ');
    const parsedRecovery = new URL(recoveryUrl);
    expect(parsedRecovery.pathname).toBe('/recover');
    expect(parsedRecovery.searchParams.get('email')).toBe('driver@example.co.ke');
    expect(parsedRecovery.searchParams.get('code')).toBe('9F4K2A');
  });
});

describe('Document Validation, Expiry & CSV Preview', () => {
  it('includes INSURANCE in DOCUMENT_ENTITY_TYPES and validates ISO dates', () => {
    expect((DOCUMENT_ENTITY_TYPES as readonly string[]).includes('INSURANCE')).toBe(true);
    expect(isIsoDateString('2026-12-31')).toBe(true);
    expect(isIsoDateString('2026-02-30')).toBe(false);
    expect(isIsoDateString('31/12/2026')).toBe(false);
  });

  it('allows only safe MIME types for storage and inline preview', () => {
    expect(isSafeDocumentMime('application/pdf')).toBe(true);
    expect(isSafeDocumentMime('IMAGE/PNG; charset=utf-8')).toBe(true);
    expect(isSafeDocumentMime('text/csv')).toBe(true);
    expect(isPreviewableDocumentMime('image/webp')).toBe(true);

    expect(isSafeDocumentMime('text/html')).toBe(false);
    expect(isSafeDocumentMime('image/svg+xml')).toBe(false);
    expect(isSafeDocumentMime('application/javascript')).toBe(false);
    expect(isPreviewableDocumentMime('text/html')).toBe(false);
  });

  it('evaluates expired, today, expiring soon, valid, none, and invalid expiry dates', () => {
    const now = new Date('2026-06-15T12:00:00Z');
    expect(evaluateDocumentExpiry('2026-06-10', now)).toMatchObject({ status: 'EXPIRED', daysRemaining: -5 });
    expect(evaluateDocumentExpiry('2026-06-15', now)).toMatchObject({
      status: 'EXPIRED',
      daysRemaining: 0,
      label: 'Expires today',
    });
    expect(evaluateDocumentExpiry('2026-06-25', now)).toMatchObject({ status: 'EXPIRING_SOON', daysRemaining: 10 });
    expect(evaluateDocumentExpiry('2026-09-01', now).status).toBe('VALID');
    expect(evaluateDocumentExpiry(null, now)).toMatchObject({ status: 'NONE', daysRemaining: null });
    expect(evaluateDocumentExpiry('not-a-date', now)).toMatchObject({ status: 'NONE', daysRemaining: null });
  });

  it('parses quoted CSV fields, escaped quotes, and respects row truncation', () => {
    const csv = [
      '\uFEFFPlate,Station,"Notes, Remarks"',
      'KDK 101A,"Total ""Mombasa""",Ok',
      'KDK 102B,Rubis,"Checked, sealed"',
      'KDK 103C,Shell,Pending',
    ].join('\n');

    const preview = parseCsvPreview(csv, 2);
    expect(preview.headers).toEqual(['Plate', 'Station', 'Notes, Remarks']);
    expect(preview.rows).toEqual([
      ['KDK 101A', 'Total "Mombasa"', 'Ok'],
      ['KDK 102B', 'Rubis', 'Checked, sealed'],
    ]);
    expect(preview.truncated).toBe(true);
  });
});

describe('Offline Fuel & Incident Outbox Queue', () => {
  const fuelEntry: QueuedFuelEntry = {
    localId: 'fuel_local_1',
    userUid: 'u1',
    organizationId: 'org1',
    vehicleId: 'v1',
    vehicleReg: 'KDK 418M',
    driverId: 'd1',
    tripId: null,
    station: 'Rubis Naivasha',
    fuelType: 'Diesel',
    litres: 50,
    unitPrice: 170,
    odometerKm: 120400,
    queuedAt: '2026-06-15T09:00:00Z',
    syncStatus: 'PENDING',
  };

  const incidentEntry: QueuedIncidentEntry = {
    localId: 'inc_local_1',
    userUid: 'u1',
    organizationId: 'org1',
    vehicleId: 'v1',
    vehicleReg: 'KDK 418M',
    severity: 'HIGH',
    title: 'Tyre puncture',
    description: 'Rear left tyre flat',
    location: 'Mtito Andei',
    queuedAt: '2026-06-15T10:00:00Z',
    syncStatus: 'FAILED',
    lastError: 'Gateway timeout',
  };

  it('merges queued fuel and incident items ahead of server records with derived totals', () => {
    const mergedFuel = mergeFuelWithQueue([{ id: 'srv_1' }], [fuelEntry]);
    expect(mergedFuel).toHaveLength(2);
    expect(mergedFuel[0]).toMatchObject({
      id: 'fuel_local_1',
      totalAmount: '8500.00',
      status: 'PENDING_SYNC',
      isOfflineQueued: true,
    });

    const mergedIncidents = mergeIncidentsWithQueue([{ id: 'srv_inc_1' }], [incidentEntry]);
    expect(mergedIncidents).toHaveLength(2);
    expect(mergedIncidents[0]).toMatchObject({
      id: 'inc_local_1',
      status: 'SYNC_FAILED',
      lastError: 'Gateway timeout',
      isOfflineQueued: true,
    });
  });

  it('counts combined outbox statuses and drives header sync indicator accurately', () => {
    const counts = countOutboxStatus([{ syncStatus: 'PENDING' }], [fuelEntry], [incidentEntry]);
    expect(counts).toEqual({ pendingCount: 2, failedCount: 1, totalCount: 3 });

    const offlineIndicator = resolveHeaderSyncIndicator({
      isOnline: false,
      swReady: true,
      isSyncing: false,
      pendingCount: counts.pendingCount,
      failedCount: counts.failedCount,
      justSynced: false,
    });
    expect(offlineIndicator).toMatchObject({ visible: true, mode: 'offline', label: 'Offline · SW · 3 queued' });

    const issueIndicator = resolveHeaderSyncIndicator({
      isOnline: true,
      swReady: true,
      isSyncing: false,
      pendingCount: counts.pendingCount,
      failedCount: counts.failedCount,
      justSynced: false,
    });
    expect(issueIndicator).toMatchObject({ visible: true, mode: 'error', label: '3 sync issues', canSync: true });
  });
});

describe('Environment Readiness & Structured API Errors', () => {
  it('reports presence flags without leaking raw secret values', () => {
    const fakeEnv: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://user:SUPER_SECRET_DB_PASS_999@db.internal:5432/fleet',
      SESSION_SECRET: 'SUPER_SECRET_SESSION_KEY_1234567890',
      APP_URL: 'https://app.fleetcore.co.ke',
      MPESA_ENV: 'production',
      MPESA_SHORTCODE: '654321',
      MPESA_CONSUMER_KEY: 'MPESA_SECRET_CONSUMER_KEY_XYZ',
      MPESA_CONSUMER_SECRET: 'MPESA_SECRET_CONSUMER_SECRET_XYZ',
      MPESA_PASSKEY: 'MPESA_SECRET_PASSKEY_XYZ',
      RESEND_API_KEY: 're_SUPER_SECRET_RESEND_KEY',
      AFRICASTALKING_USERNAME: 'fleetcore_ke',
      AFRICASTALKING_API_KEY: 'atsk_SUPER_SECRET_SMS_KEY',
      AFRICASTALKING_ENV: 'production',
      GEMINI_API_KEY: 'SUPER_SECRET_GEMINI_KEY_XYZ',
      VITE_GOOGLE_MAPS_API_KEY: 'SUPER_SECRET_MAPS_KEY_XYZ',
    };

    const report = validateEnvironment(fakeEnv, { firebaseConfigPresent: true });
    expect(report.ready).toBe(true);
    expect(report.databaseConfigured).toBe(true);
    expect(report.sessionSecretConfigured).toBe(true);
    expect(report.mpesaConfigured).toBe(true);
    expect(report.mpesaEnvironment).toBe('production');
    expect(report.resendConfigured).toBe(true);
    expect(report.emailConfigured).toBe(true);
    expect(report.emailProvider).toBe('RESEND');
    expect(report.smsConfigured).toBe(true);
    expect(report.smsProvider).toBe('AFRICASTALKING');
    expect(report.geminiConfigured).toBe(true);
    expect(report.googleMapsConfigured).toBe(true);
    expect(report.warnings).toHaveLength(0);

    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain('SUPER_SECRET_DB_PASS_999');
    expect(serialized).not.toContain('SUPER_SECRET_SESSION_KEY_1234567890');
    expect(serialized).not.toContain('MPESA_SECRET_PASSKEY_XYZ');
    expect(serialized).not.toContain('re_SUPER_SECRET_RESEND_KEY');
    expect(serialized).not.toContain('atsk_SUPER_SECRET_SMS_KEY');
    expect(serialized).not.toContain('SUPER_SECRET_GEMINI_KEY_XYZ');
    expect(serialized).not.toContain('SUPER_SECRET_MAPS_KEY_XYZ');

    const emptyReport = validateEnvironment({ NODE_ENV: 'development', APP_URL: 'MY_APP_URL' }, { firebaseConfigPresent: false });
    expect(emptyReport.ready).toBe(false);
    expect(emptyReport.databaseConfigured).toBe(false);
    expect(emptyReport.appUrlConfigured).toBe(false);
    expect(emptyReport.checks.find((c) => c.key === 'database')?.status).toBe('MISSING');
  });

  it('formats AppError, ZodError, malformed JSON, PostgreSQL codes, and generic 500s safely', () => {
    const appRes = formatErrorResponse(
      new AppError(403, 'Vehicle limit reached', 'PLAN_QUOTA_EXCEEDED', { limit: 10 }),
      'req-1',
    );
    expect(appRes).toEqual({
      status: 403,
      payload: {
        error: 'Vehicle limit reached',
        code: 'PLAN_QUOTA_EXCEEDED',
        requestId: 'req-1',
        details: { limit: 10 },
      },
    });

    const parsed = z.object({ email: z.string().email() }).safeParse({ email: 'bad' });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const zodRes = formatErrorResponse(parsed.error, 'req-2');
      expect(zodRes.status).toBe(400);
      expect(zodRes.payload.code).toBe('VALIDATION_ERROR');
      expect(zodRes.payload.requestId).toBe('req-2');
    }

    const syntaxErr = Object.assign(new SyntaxError('Unexpected token }'), { status: 400 });
    expect(formatErrorResponse(syntaxErr, 'req-3')).toEqual({
      status: 400,
      payload: { error: 'Malformed JSON request body.', code: 'INVALID_JSON', requestId: 'req-3' },
    });

    expect(formatErrorResponse({ code: '23505' }, 'req-4').status).toBe(409);
    expect(formatErrorResponse({ code: '23505' }, 'req-4').payload.code).toBe('CONFLICT');
    expect(formatErrorResponse({ cause: { code: '22P02' } }, 'req-5').status).toBe(400);

    const generic = formatErrorResponse(new Error('sensitive internal stack info'), 'req-6');
    expect(generic.status).toBe(500);
    expect(generic.payload.code).toBe('INTERNAL_ERROR');
    expect(generic.payload.error).not.toContain('sensitive internal');
  });
});
