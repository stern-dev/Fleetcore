import { describe, expect, it } from 'vitest';
import {
  calculateFuelMetrics,
  canTransitionTrip,
  formatMoney,
  hasPermission,
  haversineDistanceMeters,
} from '../src/shared/rbac.ts';
import { getTableConfig } from 'drizzle-orm/pg-core';
import {
  requireAuth,
  requireOrgContext,
  requirePermission,
  requireSuperAdmin,
  signDemoToken,
  verifyDemoToken,
  type AuthRequest,
} from '../src/server/auth.ts';
import {
  departments,
  invoices,
  memberships,
  mpesaTransactions,
  organizations,
  users,
} from '../src/db/schema.ts';
import { buildRlsMigrationSql, TENANT_SCOPED_TABLES } from '../src/db/schema/rls.ts';
import { withTenantContext } from '../src/db/index.ts';
import {
  formatDarajaTimestamp,
  generateDarajaPassword,
  normalizeKenyanPhone,
  parseDarajaCallbackPayload,
} from '../src/server/services/mpesa.ts';

function mockResponse() {
  const res: any = {
    statusCode: 200,
    body: null as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

describe('FleetCore RBAC Matrix (8 Roles)', () => {
  it('enforces least-privilege permissions for Drivers and Auditors', () => {
    expect(hasPermission('DRIVER', 'trips:execute')).toBe(true);
    expect(hasPermission('DRIVER', 'inspections:submit')).toBe(true);
    expect(hasPermission('DRIVER', 'vehicles:write')).toBe(false);
    expect(hasPermission('DRIVER', 'expenses:approve')).toBe(false);

    expect(hasPermission('AUDITOR', 'audit:read')).toBe(true);
    expect(hasPermission('AUDITOR', 'reports:export')).toBe(true);
    expect(hasPermission('AUDITOR', 'vehicles:write')).toBe(false);
    expect(hasPermission('AUDITOR', 'trips:approve')).toBe(false);
  });

  it('grants domain-specific approvals to Finance, Maintenance, Operations, Fleet, Owner, and Super Admin', () => {
    expect(hasPermission('FINANCE_OFFICER', 'expenses:approve')).toBe(true);
    expect(hasPermission('FINANCE_OFFICER', 'trips:approve')).toBe(false);

    expect(hasPermission('MAINTENANCE_OFFICER', 'maintenance:write')).toBe(true);
    expect(hasPermission('MAINTENANCE_OFFICER', 'inspections:approve')).toBe(true);
    expect(hasPermission('MAINTENANCE_OFFICER', 'billing:manage')).toBe(false);

    expect(hasPermission('OPERATIONS_MANAGER', 'trips:approve')).toBe(true);
    expect(hasPermission('FLEET_MANAGER', 'vehicles:write')).toBe(true);
    expect(hasPermission('ORGANIZATION_OWNER', 'org:manage')).toBe(true);
    expect(hasPermission('SUPER_ADMIN', 'platform:manage')).toBe(true);
  });

  it('supports custom per-member permission grants', () => {
    expect(hasPermission('AUDITOR', 'fuel:approve', ['fuel:approve'])).toBe(true);
  });
});

describe('Kenyan Currency & Fuel Intelligence Engine', () => {
  it('formats KSh (KES) and multi-currency amounts accurately', () => {
    expect(formatMoney(18500, 'KES')).toBe('KSh 18,500.00');
    expect(formatMoney('4250.5', 'USD')).toBe('USD 4,250.50');
  });

  it('calculates km/L efficiency and cost per km for valid consecutive odometer fills', () => {
    const result = calculateFuelMetrics({
      litres: 100,
      unitPrice: 171.5,
      currentOdometerKm: 68500,
      previousOdometerKm: 67900,
      baselineEfficiencyKmPerL: 6.0,
      anomalyThresholdPct: 20,
    });

    expect(result.totalAmount).toBe(17150);
    expect(result.distanceKm).toBe(600);
    expect(result.efficiencyKmPerL).toBe(6);
    expect(result.costPerKm).toBe(28.58);
    expect(result.isAnomaly).toBe(false);
  });

  it('flags severe fuel efficiency drops above the organization threshold', () => {
    const result = calculateFuelMetrics({
      litres: 150,
      unitPrice: 170,
      currentOdometerKm: 68300,
      previousOdometerKm: 68000,
      baselineEfficiencyKmPerL: 6.0,
      anomalyThresholdPct: 25,
    });

    expect(result.efficiencyKmPerL).toBe(2);
    expect(result.isAnomaly).toBe(true);
    expect(result.anomalyReason).toContain('dropped');
  });

  it('handles first-ever fill or non-increasing odometer safely without false anomaly', () => {
    const firstFill = calculateFuelMetrics({
      litres: 65,
      unitPrice: 172,
      currentOdometerKm: 12000,
      previousOdometerKm: null,
    });
    expect(firstFill.efficiencyKmPerL).toBeNull();
    expect(firstFill.isAnomaly).toBe(false);
  });
});

describe('Trip State Machine & Haversine Geofencing', () => {
  it('permits valid dispatch workflow transitions and blocks illegal state jumps', () => {
    expect(canTransitionTrip('REQUESTED', 'APPROVED')).toBe(true);
    expect(canTransitionTrip('APPROVED', 'ASSIGNED')).toBe(true);
    expect(canTransitionTrip('ASSIGNED', 'IN_PROGRESS')).toBe(true);
    expect(canTransitionTrip('IN_PROGRESS', 'COMPLETED')).toBe(true);
    expect(canTransitionTrip('COMPLETED', 'REVIEWED')).toBe(true);

    expect(canTransitionTrip('REQUESTED', 'COMPLETED')).toBe(false);
    expect(canTransitionTrip('COMPLETED', 'IN_PROGRESS')).toBe(false);
    expect(canTransitionTrip('CANCELLED', 'ASSIGNED')).toBe(false);
  });

  it('computes accurate geodesic distance for Kenyan depot geofencing', () => {
    // Nairobi CBD to Mombasa Road Inland Container Depot (~9-11 km)
    const dist = haversineDistanceMeters(-1.286389, 36.817223, -1.3266, 36.8895);
    expect(dist).toBeGreaterThan(8000);
    expect(dist).toBeLessThan(11000);

    // Same point should be 0m
    expect(haversineDistanceMeters(-1.3266, 36.8895, -1.3266, 36.8895)).toBe(0);
  });
});

describe('Security: Demo Token HMAC & Tenant Middleware Isolation', () => {
  it('issues, verifies, and rejects tampered or expired demo tokens', () => {
    const token = signDemoToken({
      uid: 'demo-fleet-mgr',
      email: 'fleet@savannafreight.co.ke',
      role: 'FLEET_MANAGER',
      orgId: '11111111-1111-4111-8111-111111111111',
      exp: Date.now() + 60_000,
    });

    const verified = verifyDemoToken(token);
    expect(verified?.role).toBe('FLEET_MANAGER');

    const tampered = `${token.slice(0, -4)}XXXX`;
    expect(verifyDemoToken(tampered)).toBeNull();

    const expired = signDemoToken({
      uid: 'demo-fleet-mgr',
      email: 'fleet@savannafreight.co.ke',
      role: 'FLEET_MANAGER',
      orgId: '11111111-1111-4111-8111-111111111111',
      exp: Date.now() - 1000,
    });
    expect(verifyDemoToken(expired)).toBeNull();
  });

  it('blocks unauthenticated requests with 401', async () => {
    const req = { headers: {} } as AuthRequest;
    const res = mockResponse();
    let called = false;
    await requireAuth(req, res, () => {
      called = true;
    });
    expect(called).toBe(false);
    expect(res.statusCode).toBe(401);
  });

  it('prevents demo sessions from accessing external production organization IDs', async () => {
    const req = {
      headers: { 'x-organization-id': '22222222-2222-4222-8222-222222222222' },
      query: {},
      authUser: {
        id: 1,
        uid: 'demo-owner',
        email: 'owner@savannafreight.co.ke',
        fullName: 'Demo Owner',
        isSuperAdmin: false,
        isDemoSession: true,
        demoRole: 'ORGANIZATION_OWNER',
        demoOrgId: '11111111-1111-4111-8111-111111111111',
      },
    } as unknown as AuthRequest;
    const res = mockResponse();
    let called = false;

    await requireOrgContext(req, res, () => {
      called = true;
    });

    expect(called).toBe(false);
    expect(res.statusCode).toBe(403);
  });

  it('enforces RBAC permission & Super Admin middleware checks', () => {
    const req = {
      authUser: {
        id: 2,
        uid: 'u2',
        email: 'driver@savannafreight.co.ke',
        fullName: 'Driver',
        isSuperAdmin: false,
        isDemoSession: true,
      },
      orgContext: {
        organizationId: 'org-1',
        organizationName: 'Savanna Freight',
        currency: 'KES',
        distanceUnit: 'km',
        fuelUnit: 'litres',
        fuelAnomalyThresholdPct: 22,
        isDemo: true,
        role: 'DRIVER',
        customPermissions: [],
      },
    } as unknown as AuthRequest;

    const resPerm = mockResponse();
    let nextCalled = false;
    requirePermission('vehicles:write')(req, resPerm, () => {
      nextCalled = true;
    });
    expect(nextCalled).toBe(false);
    expect(resPerm.statusCode).toBe(403);

    const resSuper = mockResponse();
    requireSuperAdmin(req, resSuper, () => {
      nextCalled = true;
    });
    expect(nextCalled).toBe(false);
    expect(resSuper.statusCode).toBe(403);
  });
});

describe('Multi-Tenant Schema, Composite FKs & RLS Policies', () => {
  it('enforces composite department foreign key and tenancy fields on memberships and users', () => {
    const userCfg = getTableConfig(users);
    const orgCfg = getTableConfig(organizations);
    const deptCfg = getTableConfig(departments);
    const membCfg = getTableConfig(memberships);

    expect(userCfg.columns.some((c) => c.name === 'status')).toBe(true);
    expect(orgCfg.columns.some((c) => c.name === 'status')).toBe(true);
    expect(membCfg.columns.some((c) => c.name === 'department_id')).toBe(true);
    expect(membCfg.columns.some((c) => c.name === 'custom_permissions')).toBe(true);
    expect(membCfg.columns.some((c) => c.name === 'status')).toBe(true);

    expect(deptCfg.uniqueConstraints.some((u) => u.name === 'departments_org_id_uq')).toBe(true);
    expect(membCfg.foreignKeys.some((fk) => fk.getName() === 'memberships_org_dept_fk')).toBe(true);
  });

  it('generates PostgreSQL RLS policies scoped to app.current_organization_id', () => {
    const sqlScript = buildRlsMigrationSql(['departments', 'memberships']);
    expect(sqlScript).toContain('ALTER TABLE "departments" ENABLE ROW LEVEL SECURITY;');
    expect(sqlScript).toContain('CREATE POLICY "memberships_tenant_isolation" ON "memberships"');
    expect(sqlScript).toContain("current_setting('app.current_organization_id', true)");
  });

  it('rejects invalid non-UUID tenant IDs in withTenantContext before querying', async () => {
    await expect(withTenantContext('not-a-uuid', async () => 'ok')).rejects.toThrow(
      'Invalid organization UUID'
    );
  });
});

describe('M-Pesa Daraja STK Push & Billing Schema', () => {
  it('normalizes Kenyan 07/01/+254/254 phone formats and rejects invalid numbers', () => {
    expect(normalizeKenyanPhone('0712345678')).toBe('254712345678');
    expect(normalizeKenyanPhone('+254 712-345-678')).toBe('254712345678');
    expect(normalizeKenyanPhone('0112345678')).toBe('254112345678');
    expect(normalizeKenyanPhone('712345678')).toBe('254712345678');

    expect(() => normalizeKenyanPhone('12345')).toThrow('Invalid Kenyan M-Pesa phone number');
    expect(() => normalizeKenyanPhone('+14155551234')).toThrow('Invalid Kenyan M-Pesa phone number');
  });

  it('generates EAT Daraja timestamp and Base64 STK password', () => {
    const sampleDate = new Date('2026-06-15T10:30:45Z'); // 13:30:45 EAT (UTC+3)
    const ts = formatDarajaTimestamp(sampleDate);
    expect(ts).toBe('20260615133045');

    const pw = generateDarajaPassword('174379', 'passkey123', ts);
    expect(Buffer.from(pw, 'base64').toString('utf8')).toBe('174379passkey12320260615133045');
  });

  it('parses both confirmed and cancelled Safaricom Daraja STK callbacks', () => {
    const confirmed = parseDarajaCallbackPayload({
      Body: {
        stkCallback: {
          MerchantRequestID: '29115-34620561-1',
          CheckoutRequestID: 'ws_CO_191220191020363925',
          ResultCode: 0,
          ResultDesc: 'The service request is processed successfully.',
          CallbackMetadata: {
            Item: [
              { Name: 'Amount', Value: 15000 },
              { Name: 'MpesaReceiptNumber', Value: 'NLJ7RT61SV' },
              { Name: 'TransactionDate', Value: 20260615133100 },
              { Name: 'PhoneNumber', Value: 254712345678 },
            ],
          },
        },
      },
    });

    expect(confirmed.resultCode).toBe(0);
    expect(confirmed.mpesaReceiptNumber).toBe('NLJ7RT61SV');
    expect(confirmed.amount).toBe(15000);
    expect(confirmed.phoneNumber).toBe('254712345678');

    const cancelled = parseDarajaCallbackPayload({
      Body: {
        stkCallback: {
          MerchantRequestID: '29115-34620561-2',
          CheckoutRequestID: 'ws_CO_191220191020363926',
          ResultCode: 1032,
          ResultDesc: 'Request cancelled by user',
        },
      },
    });

    expect(cancelled.resultCode).toBe(1032);
    expect(cancelled.mpesaReceiptNumber).toBeNull();

    expect(() => parseDarajaCallbackPayload({ Body: {} })).toThrow('missing Body.stkCallback');
  });

  it('defines mpesa_transactions and enhanced invoice columns with tenant RLS coverage', () => {
    const invCfg = getTableConfig(invoices);
    const txCfg = getTableConfig(mpesaTransactions);

    expect(invCfg.columns.some((c) => c.name === 'plan_id')).toBe(true);
    expect(invCfg.columns.some((c) => c.name === 'latest_mpesa_receipt')).toBe(true);
    expect(invCfg.columns.some((c) => c.name === 'last_error')).toBe(true);

    expect(txCfg.columns.some((c) => c.name === 'checkout_request_id')).toBe(true);
    expect(txCfg.columns.some((c) => c.name === 'is_sandbox')).toBe(true);
    expect(txCfg.columns.some((c) => c.name === 'mpesa_receipt_number')).toBe(true);
    expect((TENANT_SCOPED_TABLES as readonly string[]).includes('mpesa_transactions')).toBe(true);
  });
});
