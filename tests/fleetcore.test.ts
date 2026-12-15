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
  hashPassword,
  hashResetCode,
  requireAuth,
  requireOrgContext,
  requirePermission,
  requireSuperAdmin,
  signAuthToken,
  signDemoToken,
  verifyAuthToken,
  verifyDemoToken,
  verifyPassword,
  type AuthRequest,
} from '../src/server/auth.ts';
import {
  departments,
  invoices,
  memberships,
  mpesaTransactions,
  organizations,
  telematicsAlerts,
  telematicsCanPidMappings,
  telematicsFirmwareReleases,
  telematicsGatewayDeliveries,
  telematicsGatewayDevices,
  telematicsGateways,
  telematicsOtaJobs,
  telematicsOtaRollouts,
  telematicsSamples,
  users,
  vehicleCatalog,
} from '../src/db/schema.ts';
import {
  decodeRawCanFrames,
  describeDtcCode,
  evaluateTelemetryDiagnostics,
  generateSimulatedObd2Frame,
  normalizeTelemetryFrame,
} from '../src/shared/obd2.ts';
import {
  adaptIncomingProviderPayload,
  isIpAllowedByAllowlist,
  isValidIpv4OrCidr,
  normalizeGatewaySlug,
  parseIpAllowlistText,
} from '../src/shared/telematicsGateways.ts';
import {
  CAN_PID_PRESETS,
  buildSampleFrameForRule,
  decodeCustomCanFrames,
  evaluateRuleAgainstParsedFrame,
  extractMode22PollCommands,
  parseRawCanLine,
  type CanPidMappingRule,
} from '../src/shared/canPidMappings.ts';
import {
  EAST_AFRICAN_TRUCK_PACKS,
  buildTelemetryDeltaSeries,
  computeProfileImportPreview,
  exportCanPidProfile,
  getRuleConflictKey,
  parseCanPidProfileText,
} from '../src/shared/canPidProfiles.ts';
import {
  buildVendorOtaCommand,
  buildVendorVersionCheckCommand,
  compareVersionDrift,
  evaluateRolloutState,
  isValidHttpsFirmwareUrl,
  isValidSha256Hex,
  partitionCanaryDevices,
} from '../src/shared/telematicsOta.ts';
import {
  computeWebhookHmacSignature,
  generateGatewayBearerToken,
  generateHmacSecret,
  verifyWebhookHmacSignature,
} from '../src/server/telematicsCrypto.ts';
import { buildRlsMigrationSql, TENANT_SCOPED_TABLES } from '../src/db/schema/rls.ts';
import { isTransientPoolError, withTenantContext } from '../src/db/index.ts';
import { PERFORMANCE_INDEX_DEFINITIONS } from '../src/db/indexes.ts';
import {
  DEFAULT_RATE_TIERS,
  SlidingWindowRateLimiter,
  computeDriverScorecards,
  computePaginationMeta,
  evaluateCanFuelAnomaly,
  evaluateOdometerMaintenanceTriggers,
  slicePaginatedRows,
} from '../src/shared/fleetIntelligence.ts';
import {
  formatDarajaTimestamp,
  generateDarajaPassword,
  normalizeKenyanPhone,
  parseDarajaCallbackPayload,
} from '../src/server/services/mpesa.ts';
import { resolveEntityRoute } from '../src/lib/navigation.ts';
import {
  buildVehicleTelemetryTrails,
  computeStatusCounts,
  computeTrafficCorridors,
  extractCoordinateBounds,
  filterTrackingVehicles,
} from '../src/lib/trackingMap.ts';
import {
  buildCatalogScopeKey,
  findCatalogEntry,
  getCatalogModelsForMake,
  getDistinctCatalogMakes,
  KENYAN_LOGISTICS_CATALOG,
} from '../src/shared/vehicleCatalog.ts';
import {
  assessDriverDispatchCompliance,
  getRequiredTripTransitionPermissions,
  normalizeFuelTypeForLog,
  pickPriorityActiveTrip,
  resolveVehicleDispatchPrefill,
  validateMonotonicOdometer,
} from '../src/shared/fleetIntegrity.ts';
import {
  buildExpenseReceipt,
  buildFuelReceipt,
  buildInspectionReceipt,
  buildInvoiceReceipt,
  buildMaintenanceReceipt,
  buildTripReceipt,
  buildWhatsAppShareUrl,
  formatReceiptShareText,
} from '../src/shared/receipts.ts';
import {
  buildDriverPortalSummary,
  resolveDriverScope,
} from '../src/shared/driverPortalSummary.ts';
import { isSafeHttpOrRelativeUrl } from '../src/server/tenantGuards.ts';
import {
  buildDashboardStorageKey,
  canPreviewDashboardRoles,
  collectRequiredDataFeeds,
  DASHBOARD_WIDGETS,
  getDefaultRoleLayout,
  moveWidgetInLayout,
  resolveDashboardLayout,
  ROLE_DASHBOARD_PRESETS,
  toggleWidgetVisibility,
} from '../src/shared/dashboardWidgets.ts';
import { buildUtilizationHeatmap } from '../src/shared/utilizationHeatmap.ts';
import {
  buildActiveOrgStorageKey,
  formatWorkspaceSwitchMessage,
  resolvePreferredOrgId,
  resolveWorkspaceSwitchRedirect,
} from '../src/shared/workspaceSwitcher.ts';
import {
  areOfflineSnapshotPayloadsEqual,
  buildOfflineSnapshotKey,
  evaluateOfflineInspectionSummary,
  filterActiveTripsForOfflineCache,
  filterAssignedVehiclesForOfflineCache,
  isOfflineNetworkError,
  mergeInspectionsWithQueue,
  resolveHeaderSyncIndicator,
} from '../src/shared/offlineSync.ts';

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

  it('hashes and verifies scrypt passwords, normalizes reset codes, and verifies auth bearer tokens', () => {
    const hash = hashPassword('FleetCore#2026');
    expect(hash.includes(':')).toBe(true);
    expect(verifyPassword('FleetCore#2026', hash)).toBe(true);
    expect(verifyPassword('WrongPassword!', hash)).toBe(false);
    expect(verifyPassword('FleetCore#2026', 'malformed-hash')).toBe(false);

    expect(hashResetCode(' ab12cd34 ')).toBe(hashResetCode('AB12CD34'));
    expect(hashResetCode('AB12CD34')).not.toBe(hashResetCode('ZZ99YY88'));

    const authToken = signAuthToken({
      uid: 'email-user-123',
      email: 'ops@savannafreight.co.ke',
      exp: Date.now() + 60_000,
    });
    expect(authToken.startsWith('fc_auth.')).toBe(true);
    expect(verifyAuthToken(authToken)?.email).toBe('ops@savannafreight.co.ke');
    expect(verifyAuthToken(`${authToken.slice(0, -4)}XXXX`)).toBeNull();

    const expiredAuth = signAuthToken({
      uid: 'email-user-123',
      email: 'ops@savannafreight.co.ke',
      exp: Date.now() - 5_000,
    });
    expect(verifyAuthToken(expiredAuth)).toBeNull();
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

describe('Entity & Card Navigation Resolver', () => {
  it('resolves entity types and IDs to detail routes with permissions', () => {
    expect(resolveEntityRoute('VEHICLE', 'veh-123')).toEqual({
      to: '/app/vehicles/veh-123',
      permission: 'vehicles:read',
      permissionLabel: 'Fleet Vehicles',
    });
    expect(resolveEntityRoute('DRIVER', 'drv-9')).toEqual({
      to: '/app/drivers/drv-9',
      permission: 'drivers:read',
      permissionLabel: 'Drivers',
    });
    expect(resolveEntityRoute('TRIP', 'trp-42')).toEqual({
      to: '/app/trips/trp-42',
      permission: 'trips:read',
      permissionLabel: 'Trips & Dispatch',
    });
    expect(resolveEntityRoute('FUEL_TRANSACTION', 'f-1').to).toBe('/app/fuel');
    expect(resolveEntityRoute('EXPENSE', 'e-1').to).toBe('/app/expenses');
    expect(resolveEntityRoute('MAINTENANCE_SCHEDULE', 'ms-1').to).toBe('/app/maintenance');
    expect(resolveEntityRoute('INCIDENT', 'inc-1').to).toBe('/app/inspections');
    expect(resolveEntityRoute('INVOICE', 'inv-1').to).toBe('/app/billing');
    expect(resolveEntityRoute('UNKNOWN_ENTITY', null).to).toBe('/app/notifications');
  });
});

describe('Tracking Map Controls, Traffic Overlay & Auto-Zoom Helpers', () => {
  const sampleVehicles = [
    {
      id: 'v-1',
      registrationNumber: 'KDK 412T',
      status: 'On Trip',
      lastLat: -1.3266,
      lastLng: 36.8895,
      lastSpeedKmh: 18,
    },
    {
      id: 'v-2',
      registrationNumber: 'KDL 809M',
      status: 'Available',
      lastLat: -0.3031,
      lastLng: 36.08,
      lastSpeedKmh: 0,
    },
    {
      id: 'v-3',
      registrationNumber: 'KDJ 204Q',
      status: 'Under Maintenance',
      lastLat: null,
      lastLng: null,
      lastSpeedKmh: 0,
    },
  ];

  it('filters vehicles by status and computes accurate status counts', () => {
    const counts = computeStatusCounts(sampleVehicles);
    expect(counts.ALL).toBe(3);
    expect(counts['On Trip']).toBe(1);
    expect(counts.Available).toBe(1);
    expect(counts['Under Maintenance']).toBe(1);
    expect(counts['Out of Service']).toBe(0);

    expect(filterTrackingVehicles(sampleVehicles, 'ALL')).toHaveLength(3);
    expect(filterTrackingVehicles(sampleVehicles, 'On Trip').map((v) => v.id)).toEqual(['v-1']);
    expect(filterTrackingVehicles(sampleVehicles, 'Out of Service')).toHaveLength(0);
  });

  it('extracts bounding coordinates from positioned vehicles with geofence fallback', () => {
    const vehicleBounds = extractCoordinateBounds(sampleVehicles, [
      { id: 'gf-1', name: 'ICD Depot', centerLat: -1.32, centerLng: 36.88, radiusMeters: 1200 },
    ]);
    expect(vehicleBounds.source).toBe('vehicles');
    expect(vehicleBounds.points).toHaveLength(2);

    const maintenanceOnly = filterTrackingVehicles(sampleVehicles, 'Under Maintenance');
    const fallbackBounds = extractCoordinateBounds(maintenanceOnly, [
      { id: 'gf-1', name: 'ICD Depot', centerLat: -1.32, centerLng: 36.88, radiusMeters: 1200 },
    ]);
    expect(fallbackBounds.source).toBe('geofences');
    expect(fallbackBounds.points).toEqual([[-1.32, 36.88]]);
  });

  it('adjusts corridor congestion levels using live nearby vehicle telemetry speeds', () => {
    const corridors = computeTrafficCorridors(sampleVehicles);
    const mombasaRd = corridors.find((c) => c.id === 'mombasa-rd-icd');
    expect(mombasaRd).toBeDefined();
    // 18 km/h live truck near Nairobi ICD drags Mombasa Road into Heavy Congestion (<35 km/h)
    expect(mombasaRd?.activeVehicleCount).toBe(1);
    expect(mombasaRd?.level).toBe('HEAVY');
    expect(mombasaRd?.avgSpeedKmh).toBeLessThan(35);
  });

  it('builds chronological telemetry trails only for currently filtered vehicles', () => {
    const pings = [
      {
        vehicleId: 'v-1',
        lat: -1.2921,
        lng: 36.8219,
        speedKmh: 45,
        recordedAt: '2026-12-07T06:00:00Z',
      },
      {
        vehicleId: 'v-1',
        lat: -1.3105,
        lng: 36.858,
        speedKmh: 30,
        recordedAt: '2026-12-07T06:15:00Z',
      },
      {
        vehicleId: 'v-2',
        lat: -0.35,
        lng: 36.1,
        speedKmh: 62,
        recordedAt: '2026-12-07T06:10:00Z',
      },
    ];

    const onTripOnly = filterTrackingVehicles(sampleVehicles, 'On Trip');
    const trails = buildVehicleTelemetryTrails(onTripOnly, pings);
    expect(trails).toHaveLength(1);
    expect(trails[0].vehicleId).toBe('v-1');
    // Includes 2 historical pings + current live fix
    expect(trails[0].points).toEqual([
      [-1.2921, 36.8219],
      [-1.3105, 36.858],
      [-1.3266, 36.8895],
    ]);
  });
});

describe('Kenyan Logistics Vehicle Make & Model Catalog', () => {
  it('defines vehicle_catalog PostgreSQL schema with scoped uniqueness and spec columns', () => {
    const cfg = getTableConfig(vehicleCatalog);
    expect(cfg.columns.some((c) => c.name === 'scope_key')).toBe(true);
    expect(cfg.columns.some((c) => c.name === 'make')).toBe(true);
    expect(cfg.columns.some((c) => c.name === 'model')).toBe(true);
    expect(cfg.columns.some((c) => c.name === 'default_category')).toBe(true);
    expect(cfg.columns.some((c) => c.name === 'default_fuel_type')).toBe(true);
    expect(cfg.columns.some((c) => c.name === 'default_transmission')).toBe(true);
  });

  it('seeds full Kenyan logistics segments and filters models strictly by selected make', () => {
    const makes = getDistinctCatalogMakes(KENYAN_LOGISTICS_CATALOG);
    expect(makes).toContain('Isuzu');
    expect(makes).toContain('Mitsubishi Fuso');
    expect(makes).toContain('Scania');
    expect(makes).toContain('Toyota');
    expect(makes).toContain('Sinotruk Howo');

    const isuzuModels = getCatalogModelsForMake(KENYAN_LOGISTICS_CATALOG, 'Isuzu');
    expect(isuzuModels.some((m) => m.model === 'FRR 90')).toBe(true);
    expect(isuzuModels.every((m) => m.make === 'Isuzu')).toBe(true);

    const scaniaModels = getCatalogModelsForMake(KENYAN_LOGISTICS_CATALOG, 'Scania');
    expect(scaniaModels.some((m) => m.model === 'P410')).toBe(true);
    expect(scaniaModels.some((m) => m.model === 'FRR 90')).toBe(false);
  });

  it('auto-resolves vehicle specs by make and model and generates normalized scope keys', () => {
    const frr = findCatalogEntry(KENYAN_LOGISTICS_CATALOG, 'isuzu', 'frr 90');
    expect(frr).toBeDefined();
    expect(frr?.defaultCategory).toBe('Cargo Truck');
    expect(frr?.defaultFuelType).toBe('Diesel');
    expect(frr?.defaultTransmission).toBe('Manual');

    const probox = findCatalogEntry(KENYAN_LOGISTICS_CATALOG, 'Toyota', 'Probox');
    expect(probox?.defaultCategory).toBe('Delivery Van');
    expect(probox?.defaultFuelType).toBe('Petrol');
    expect(probox?.defaultTransmission).toBe('Automatic');

    expect(buildCatalogScopeKey(null, ' Isuzu ', ' FRR 90 ')).toBe('SYSTEM::isuzu::frr 90');
    expect(buildCatalogScopeKey('org-123', 'Leyland', 'Comet')).toBe('org-123::leyland::comet');
  });
});

describe('Dispatch Prefill & Monotonic Odometer Integrity', () => {
  it('prioritizes active trips strictly as IN_PROGRESS > ASSIGNED > APPROVED', () => {
    const picked = pickPriorityActiveTrip([
      { id: 't1', status: 'APPROVED' },
      { id: 't2', status: 'ASSIGNED' },
      { id: 't3', status: 'IN_PROGRESS' },
    ]);
    expect(picked?.id).toBe('t3');

    const pickedAssigned = pickPriorityActiveTrip([
      { id: 't1', status: 'APPROVED' },
      { id: 't2', status: 'ASSIGNED' },
    ]);
    expect(pickedAssigned?.id).toBe('t2');

    expect(pickPriorityActiveTrip([{ id: 't4', status: 'COMPLETED' }])).toBeNull();
  });

  it('resolves active trip driver first, falling back to permanent vehicle assignment', () => {
    const withActiveTrip = resolveVehicleDispatchPrefill({
      id: 'v1',
      fuelType: 'Petrol',
      currentOdometerKm: 74200,
      assignedDriverId: 'drv-default',
      assignedDriverName: 'Default Driver',
      activeTrip: {
        id: 'trip-99',
        tripCode: 'TRP-0099',
        status: 'IN_PROGRESS',
        destination: 'Mombasa Port',
        driverId: 'drv-trip',
        driverName: 'Trip Driver',
      },
    });
    expect(withActiveTrip.source).toBe('ACTIVE_TRIP');
    expect(withActiveTrip.driverId).toBe('drv-trip');
    expect(withActiveTrip.tripId).toBe('trip-99');
    expect(withActiveTrip.tripCode).toBe('TRP-0099');
    expect(withActiveTrip.fuelType).toBe('Petrol');
    expect(withActiveTrip.odometerKm).toBe('74200');

    const withPermanentOnly = resolveVehicleDispatchPrefill({
      id: 'v2',
      fuelType: 'Hybrid',
      currentOdometerKm: 41000,
      assignedDriverId: 'drv-perm',
      assignedDriverName: 'Permanent Driver',
      activeTrip: null,
    });
    expect(withPermanentOnly.source).toBe('VEHICLE_ASSIGNMENT');
    expect(withPermanentOnly.driverId).toBe('drv-perm');
    expect(withPermanentOnly.tripId).toBe('');
    expect(withPermanentOnly.fuelType).toBe('Hybrid');

    const unassigned = resolveVehicleDispatchPrefill({
      id: 'v3',
      fuelType: null,
      currentOdometerKm: 12000,
    });
    expect(unassigned.source).toBe('NONE');
    expect(unassigned.driverId).toBe('');
    expect(unassigned.fuelType).toBe('Diesel');
    expect(normalizeFuelTypeForLog('CNG')).toBe('Diesel');
  });

  it('rejects odometer readings lower than the vehicle master or last fuel reading', () => {
    const lowerThanMaster = validateMonotonicOdometer(69999, 70000, 69500);
    expect(lowerThanMaster.valid).toBe(false);
    expect(lowerThanMaster.minAllowedKm).toBe(70000);
    expect(lowerThanMaster.reason).toContain('cannot be lower');

    const lowerThanLastFuel = validateMonotonicOdometer(70400, 70000, 70500);
    expect(lowerThanLastFuel.valid).toBe(false);
    expect(lowerThanLastFuel.minAllowedKm).toBe(70500);

    const equalReading = validateMonotonicOdometer(70500, 70000, 70500);
    expect(equalReading.valid).toBe(true);

    const higherReading = validateMonotonicOdometer(71250, 70000, 70500);
    expect(higherReading.valid).toBe(true);
  });
});

describe('Unified Receipt Print & PDF Share System', () => {
  it('builds a trip voucher with linked fuel and expense totals and deterministic verification code', () => {
    const receipt = buildTripReceipt({
      trip: {
        id: 'ff3af3ed-1680-445f-a00b-9870f7df24e8',
        tripCode: 'TRP-2026-102',
        status: 'COMPLETED',
        departureLocation: 'Nairobi ICD',
        destination: 'Eldoret Export Hub',
        startOdometerKm: 198100,
        endOdometerKm: 198450,
        distanceTravelledKm: 350,
        purpose: 'Cold-chain export cargo',
      },
      vehicle: { registrationNumber: 'KDJ 771K', make: 'Isuzu', model: 'FRR 90' },
      driver: { fullName: 'Hassan Omar' },
      fuelTransactions: [{ station: 'TotalEnergies', fuelType: 'Diesel', litres: 45, odometerKm: 198300, totalAmount: 7717.5 }],
      expenses: [{ category: 'Tolls', description: 'Expressway toll', expenseDate: '2026-12-07', amount: 500, currency: 'KES' }],
      organizationName: 'Savanna Freight Kenya',
      currency: 'KES',
    });

    expect(receipt.receiptNumber).toBe('RCP-TRP-2026-102');
    expect(receipt.fileName).toBe('FleetCore-RCP-TRP-2026-102.pdf');
    expect(receipt.verificationCode).toMatch(/^FC-[A-Z0-9]{6}$/);
    expect(receipt.lineItems).toHaveLength(3);
    expect(receipt.totalDisplay).toContain('8,217.5');
    expect(receipt.leftSignatureName).toBe('Hassan Omar');

    const shareText = formatReceiptShareText(receipt);
    expect(shareText).toContain('Savanna Freight Kenya');
    expect(shareText).toContain('RCP-TRP-2026-102');
    expect(buildWhatsAppShareUrl(receipt)).toContain('https://wa.me/?text=');
  });

  it('builds maintenance, fuel, expense, inspection, and M-Pesa invoice receipts cleanly', () => {
    const maint = buildMaintenanceReceipt({
      record: {
        id: '11223344-5566-7788-9900-aabbccddeeff',
        vehicleReg: 'KDK 204M',
        title: '60,000 km Preventive Service',
        garageName: 'AutoXpress Industrial Area',
        mechanicName: 'Peter Kamau',
        labourCost: 8500,
        partsCost: 14500,
        totalCost: 23000,
        odometerAtServiceKm: 60400,
        downtimeHours: 4,
        status: 'COMPLETED',
      },
      organizationName: 'Savanna Freight Kenya',
    });
    expect(maint.documentType).toBe('MAINTENANCE_JOB_CARD');
    expect(maint.totalDisplay).toContain('23,000');
    expect(maint.lineItems).toHaveLength(2);

    const fuel = buildFuelReceipt({
      tx: {
        id: 'abcdef12-3456-7890-abcd-ef1234567890',
        vehicleReg: 'KDJ 771K',
        driverName: 'Hassan Omar',
        tripCode: 'TRP-2026-102',
        station: 'Shell Westlands',
        fuelType: 'Diesel',
        litres: 50,
        unitPrice: 171.5,
        totalAmount: 8575,
        odometerKm: 198450,
        status: 'APPROVED',
      },
      organizationName: 'Savanna Freight Kenya',
    });
    expect(fuel.receiptNumber).toBe('FUL-ABCDEF');
    expect(fuel.totalDisplay).toContain('8,575');

    const expense = buildExpenseReceipt({
      expense: {
        id: '99887766-5544-3322-1100-aabbccddeeff',
        category: 'Parking',
        description: 'Mombasa Port Gate Overnight',
        vehicleReg: 'KDJ 771K',
        amount: 1200,
        currency: 'KES',
        status: 'APPROVED',
        expenseDate: '2026-12-07',
      },
      organizationName: 'Savanna Freight Kenya',
    });
    expect(expense.receiptNumber).toBe('EXP-998877');
    expect(expense.totalDisplay).toContain('1,200');

    const insp = buildInspectionReceipt({
      inspection: {
        id: '55443322-1100-9988-7766-aabbccddeeff',
        vehicleReg: 'KDJ 771K',
        inspectionType: 'PRE_TRIP',
        odometerKm: 198450,
        overallResult: 'PASS',
        approvalStatus: 'CLEARED',
        hasCriticalFailure: false,
        items: [{ key: 'brakes', label: 'Brakes', category: 'Brakes', status: 'PASS', critical: true }],
      },
      organizationName: 'Savanna Freight Kenya',
    });
    expect(insp.totalDisplay).toBe('CLEARED FOR DISPATCH');
    expect(insp.lineItems[0].amountDisplay).toBe('PASS');

    const invoice = buildInvoiceReceipt({
      invoice: {
        id: 'inv-001',
        invoiceNumber: 'INV-FC-2026-001',
        amountKes: 15000,
        currency: 'KES',
        latestMpesaReceipt: 'UA71K9M2LP',
        status: 'PAID',
        issuedAt: '2026-12-01T10:00:00Z',
        paidAt: '2026-12-01T10:05:00Z',
      },
      organizationName: 'Savanna Freight Kenya',
    });
    expect(invoice.receiptNumber).toBe('INV-FC-2026-001');
    expect(invoice.rightSignatureName).toBe('UA71K9M2LP');
  });
});

describe('Driver Portal Summary Dashboard Aggregation', () => {
  const now = new Date('2026-12-07T09:00:00');
  const drivers = [
    { id: 'drv-1', userId: 'usr-driver', email: 's.kiprop@savanna.co.ke', fullName: 'Samuel Kiprop', licenceNumber: 'DL-100' },
    { id: 'drv-2', userId: null, email: 'h.omar@savanna.co.ke', fullName: 'Hassan Omar', licenceNumber: 'DL-200' },
  ];
  const vehicles = [
    { id: 'veh-1', registrationNumber: 'KDA 111A', make: 'Isuzu', model: 'FRR 90', currentOdometerKm: 82000, assignedDriverId: 'drv-1' },
    { id: 'veh-2', registrationNumber: 'KDB 222B', make: 'Scania', model: 'P410', currentOdometerKm: 198450, assignedDriverId: 'drv-2' },
    { id: 'veh-3', registrationNumber: 'KDC 333C', make: 'Toyota', model: 'Hiace', currentOdometerKm: 41000, assignedDriverId: 'drv-1' },
  ];
  const trips = [
    { id: 't1', tripCode: 'TRP-101', driverId: 'drv-1', vehicleId: 'veh-1', status: 'ASSIGNED', departureLocation: 'Nairobi', destination: 'Nakuru', plannedDeparture: '2026-12-07T08:00:00' },
    { id: 't2', tripCode: 'TRP-102', driverId: 'drv-1', vehicleId: 'veh-3', status: 'COMPLETED', departureLocation: 'Nairobi', destination: 'Thika', plannedDeparture: '2026-12-02T08:00:00' },
    { id: 't3', tripCode: 'TRP-103', driverId: 'drv-2', vehicleId: 'veh-2', status: 'IN_PROGRESS', departureLocation: 'Eldoret', destination: 'Mombasa', plannedDeparture: '2026-12-07T06:00:00' },
  ];
  const inspections = [
    // veh-3 inspected today and passed cleanly; veh-1 has NO inspection today -> pending!
    { id: 'i1', vehicleId: 'veh-3', vehicleReg: 'KDC 333C', driverId: 'drv-1', inspectionType: 'PRE_TRIP', odometerKm: 41000, overallResult: 'PASS', approvalStatus: 'CLEARED', hasCriticalFailure: false, inspectedAt: '2026-12-07T06:30:00' },
    // veh-2 has a flagged critical failure
    { id: 'i2', vehicleId: 'veh-2', vehicleReg: 'KDB 222B', driverId: 'drv-2', inspectionType: 'PRE_TRIP', odometerKm: 198450, overallResult: 'FAIL', approvalStatus: 'FLAGGED', hasCriticalFailure: true, inspectedAt: '2026-12-07T05:30:00' },
  ];
  const fuelTransactions = [
    { id: 'f1', driverId: 'drv-1', vehicleId: 'veh-1', station: 'TotalEnergies', litres: 40, totalAmount: 6860, status: 'PENDING', purchasedAt: '2026-12-07T07:00:00' },
    { id: 'f2', driverId: 'drv-2', vehicleId: 'veh-2', station: 'Shell', litres: 80, totalAmount: 13720, status: 'APPROVED', purchasedAt: '2026-12-07T05:00:00' },
  ];

  it('scopes routes, pending checklists, and fuel logs to the matched driver', () => {
    const scope = resolveDriverScope({ id: 'usr-driver', email: 'other@test.com' }, drivers);
    expect(scope.scopeMode).toBe('DRIVER_SCOPED');
    expect(scope.matchedDriver?.id).toBe('drv-1');

    const summary = buildDriverPortalSummary({
      user: { id: 'usr-driver', email: 's.kiprop@savanna.co.ke' },
      drivers,
      trips,
      vehicles,
      inspections,
      fuelTransactions,
      now,
    });

    expect(summary.scopeMode).toBe('DRIVER_SCOPED');
    expect(summary.dailyRoutes.map((t) => t.tripCode)).toEqual(['TRP-101']);
    expect(summary.scopedTrips).toHaveLength(2);
    // veh-1 has no inspection today (due for TRP-101), veh-3 already passed today
    expect(summary.pendingChecklists).toHaveLength(1);
    expect(summary.pendingChecklists[0].vehicleReg).toBe('KDA 111A');
    expect(summary.pendingChecklists[0].severity).toBe('HIGH');
    expect(summary.recentFuelLogs).toHaveLength(1);
    expect(summary.fuelStats.pendingApprovalCount).toBe(1);
    expect(summary.kpis.fuelSpendTotal).toBe(6860);
  });

  it('falls back to Manager Fleet Preview when signed-in user has no driver record', () => {
    const summary = buildDriverPortalSummary({
      user: { id: 'usr-manager', email: 'ops@savanna.co.ke', role: 'OPERATIONS_MANAGER' },
      drivers,
      trips,
      vehicles,
      inspections,
      fuelTransactions,
      now,
    });

    expect(summary.scopeMode).toBe('MANAGER_PREVIEW');
    expect(summary.dailyRoutes.map((t) => t.tripCode)).toEqual(['TRP-103', 'TRP-101']);
    // Both veh-1 (not inspected today) and veh-2 (flagged critical defect) appear in pending checklists
    expect(summary.pendingChecklists).toHaveLength(2);
    expect(summary.recentFuelLogs).toHaveLength(2);
    expect(summary.kpis.fuelSpendTotal).toBe(20580);
  });
});

describe('API Receipt URL Validation & Tenant Reference Guards', () => {
  it('allows safe https/http/relative receipt URLs and blocks dangerous schemes', () => {
    expect(isSafeHttpOrRelativeUrl(null)).toBe(true);
    expect(isSafeHttpOrRelativeUrl('')).toBe(true);
    expect(isSafeHttpOrRelativeUrl('/uploads/receipt-101.pdf')).toBe(true);
    expect(isSafeHttpOrRelativeUrl('https://storage.fleetcore.co.ke/receipts/abc.pdf')).toBe(true);
    expect(isSafeHttpOrRelativeUrl('http://localhost:3000/files/slip.png')).toBe(true);

    expect(isSafeHttpOrRelativeUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpOrRelativeUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSafeHttpOrRelativeUrl('//evil.example.com/phish.pdf')).toBe(false);
    expect(isSafeHttpOrRelativeUrl('vbscript:msgbox(1)')).toBe(false);
    expect(isSafeHttpOrRelativeUrl('not-a-valid-url')).toBe(false);
  });
});

describe('Role-Based Dynamic Dashboard Widgets & Layout Persistence', () => {
  it('provides distinct personalized default presets for all 8 workspace roles', () => {
    const roles = [
      'ORGANIZATION_OWNER',
      'SUPER_ADMIN',
      'FLEET_MANAGER',
      'OPERATIONS_MANAGER',
      'MAINTENANCE_OFFICER',
      'FINANCE_OFFICER',
      'DRIVER',
      'AUDITOR',
    ] as const;

    for (const role of roles) {
      const layout = getDefaultRoleLayout(role);
      expect(layout.visibleIds.length).toBeGreaterThanOrEqual(3);
      expect(layout.visibleIds[0]).toBe(ROLE_DASHBOARD_PRESETS[role][0]);
    }

    expect(ROLE_DASHBOARD_PRESETS.OPERATIONS_MANAGER[0]).toBe('dispatch_approval_queue');
    expect(ROLE_DASHBOARD_PRESETS.MAINTENANCE_OFFICER[0]).toBe('workshop_work_orders');
    expect(ROLE_DASHBOARD_PRESETS.FINANCE_OFFICER[0]).toBe('pending_approvals_ledger');
    expect(ROLE_DASHBOARD_PRESETS.AUDITOR[0]).toBe('audit_compliance_summary');
    expect(ROLE_DASHBOARD_PRESETS.DRIVER[0]).toBe('driver_shift_snapshot');

    // Driver layout must not include widgets requiring analytics:read
    const driverFeeds = collectRequiredDataFeeds(ROLE_DASHBOARD_PRESETS.DRIVER);
    expect(driverFeeds.has('analytics')).toBe(false);
    for (const id of ROLE_DASHBOARD_PRESETS.DRIVER) {
      expect(DASHBOARD_WIDGETS[id].requiredPermission).not.toBe('analytics:read');
    }
  });

  it('supports reordering, toggling visibility, merging saved preferences, and role preview gating', () => {
    const defaults = getDefaultRoleLayout('FLEET_MANAGER');
    const reordered = moveWidgetInLayout(defaults.order, 'workshop_work_orders', 'up');
    expect(reordered.indexOf('workshop_work_orders')).toBe(
      defaults.order.indexOf('workshop_work_orders') - 1
    );

    const toggled = toggleWidgetVisibility(defaults.hidden, 'kpi_command_strip');
    expect(toggled).toContain('kpi_command_strip');
    const toggledBack = toggleWidgetVisibility(toggled, 'kpi_command_strip');
    expect(toggledBack).not.toContain('kpi_command_strip');

    // Ignores unknown/stale widget IDs and keeps unmentioned preset widgets visible
    const resolved = resolveDashboardLayout('MAINTENANCE_OFFICER', {
      order: ['roadworthiness_watchlist', 'unknown_widget' as any, 'workshop_work_orders'],
      hidden: ['monthly_expenditure_chart'],
    });
    expect(resolved.order[0]).toBe('roadworthiness_watchlist');
    expect(resolved.order).not.toContain('unknown_widget');
    expect(resolved.visibleIds).toContain('workshop_work_orders');
    expect(resolved.visibleIds).not.toContain('monthly_expenditure_chart');

    expect(canPreviewDashboardRoles('ORGANIZATION_OWNER')).toBe(true);
    expect(canPreviewDashboardRoles('FLEET_MANAGER')).toBe(true);
    expect(canPreviewDashboardRoles('OPERATIONS_MANAGER')).toBe(true);
    expect(canPreviewDashboardRoles('DRIVER')).toBe(false);
    expect(canPreviewDashboardRoles('AUDITOR')).toBe(false);

    expect(buildDashboardStorageKey(42, 'org-1', 'MAINTENANCE_OFFICER')).toBe(
      'fleetcore.dashboard.layout.v1.42.org-1.MAINTENANCE_OFFICER'
    );
  });
});

describe('D3 Fleet Utilization Heatmap Aggregation', () => {
  it('calculates hourly activity density vs idle standby from trips and GPS telemetry', () => {
    const vehicles = [
      { id: 'v1', registrationNumber: 'KDK 412T', make: 'Isuzu', model: 'FRR 90', status: 'On Trip' },
      { id: 'v2', registrationNumber: 'KDL 809M', make: 'Toyota', model: 'Hiace', status: 'Available' },
    ];
    const trips = [
      {
        id: 't1',
        tripCode: 'TRP-001',
        vehicleId: 'v1',
        status: 'IN_PROGRESS',
        actualDeparture: '2026-12-08T08:00:00',
        plannedArrival: '2026-12-08T10:00:00',
      },
    ];
    const pings = [
      { vehicleId: 'v1', speedKmh: 62, recordedAt: '2026-12-08T08:15:00' },
      { vehicleId: 'v1', speedKmh: 58, recordedAt: '2026-12-08T08:45:00' },
      { vehicleId: 'v2', speedKmh: 35, recordedAt: '2026-12-08T08:30:00' },
    ];

    const heatmap = buildUtilizationHeatmap({
      vehicles,
      trips,
      telemetryPings: pings,
      now: new Date('2026-12-08T09:30:00'),
    });

    expect(heatmap.hours).toHaveLength(24);
    expect(heatmap.vehicles).toHaveLength(2);
    // KDK 412T is busiest -> sorted first
    expect(heatmap.vehicles[0].registrationNumber).toBe('KDK 412T');
    expect(heatmap.vehicles[0].cells[8].density).toBeGreaterThanOrEqual(70);
    expect(heatmap.vehicles[0].cells[8].state).toBe('PEAK');
    expect(heatmap.vehicles[0].cells[8].activeMinutes).toBe(60);
    expect(heatmap.vehicles[0].cells[8].idleMinutes).toBe(0);
    expect(heatmap.vehicles[0].cells[8].avgSpeedKmh).toBe(60);

    // Standby midnight hour on idle unit should remain IDLE
    expect(heatmap.vehicles[1].cells[2].density).toBe(0);
    expect(heatmap.vehicles[1].cells[2].state).toBe('IDLE');
    expect(heatmap.vehicles[1].cells[2].idleMinutes).toBe(60);

    // Peak hour across fleet is 08:00
    expect(heatmap.summary.peakHour).toBe(8);
    expect(heatmap.summary.topVehicle?.registrationNumber).toBe('KDK 412T');
    expect(heatmap.summary.mostIdleVehicle?.registrationNumber).toBe('KDL 809M');
    expect(heatmap.summary.fleetActivePct + heatmap.summary.fleetIdlePct).toBe(100);
  });

  it('includes utilization_heatmap in Fleet Manager, Operations Manager, and Owner presets', () => {
    expect(ROLE_DASHBOARD_PRESETS.FLEET_MANAGER).toContain('utilization_heatmap');
    expect(ROLE_DASHBOARD_PRESETS.OPERATIONS_MANAGER).toContain('utilization_heatmap');
    expect(ROLE_DASHBOARD_PRESETS.ORGANIZATION_OWNER).toContain('utilization_heatmap');
    expect(ROLE_DASHBOARD_PRESETS.DRIVER).not.toContain('utilization_heatmap');
  });
});

describe('Dispatch Transition RBAC, Driver Compliance Gate & Fuel Review Notes', () => {
  it('enforces per-target trip transition permissions across roles', () => {
    for (const target of ['APPROVED', 'ASSIGNED', 'REVIEWED', 'REJECTED', 'CANCELLED'] as const) {
      const perms = getRequiredTripTransitionPermissions(target);
      expect(perms).toContain('trips:approve');
      expect(perms.some((p) => hasPermission('DRIVER', p))).toBe(false);
      expect(perms.some((p) => hasPermission('OPERATIONS_MANAGER', p))).toBe(true);
      expect(perms.some((p) => hasPermission('FLEET_MANAGER', p))).toBe(true);
    }

    for (const execTarget of ['IN_PROGRESS', 'COMPLETED'] as const) {
      const perms = getRequiredTripTransitionPermissions(execTarget);
      expect(perms).toContain('trips:execute');
      expect(perms.some((p) => hasPermission('DRIVER', p))).toBe(true);
      expect(perms.some((p) => hasPermission('AUDITOR', p))).toBe(false);
    }
  });

  it('flags expired licences and non-active driver availability statuses for manager override', () => {
    const now = new Date('2026-12-08T08:00:00Z');

    const ok = assessDriverDispatchCompliance(
      { fullName: 'Hassan Omar', licenceExpiry: '2027-06-30', availabilityStatus: 'Available' },
      now
    );
    expect(ok.compliant).toBe(true);
    expect(ok.requiresOverride).toBe(false);
    expect(ok.warnings).toHaveLength(0);

    const expired = assessDriverDispatchCompliance(
      { fullName: 'Peter Mwangi', licenceExpiry: '2026-11-01', availabilityStatus: 'Available' },
      now
    );
    expect(expired.compliant).toBe(false);
    expect(expired.requiresOverride).toBe(true);
    expect(expired.isLicenceExpired).toBe(true);
    expect(expired.warnings[0]).toContain('2026-11-01');

    const onLeave = assessDriverDispatchCompliance(
      { fullName: 'Grace Wanjiru', licenceExpiry: '2028-01-15', availabilityStatus: 'On Leave' },
      now
    );
    expect(onLeave.compliant).toBe(false);
    expect(onLeave.requiresOverride).toBe(true);
    expect(onLeave.isNonActiveStatus).toBe(true);
    expect(onLeave.warnings[0]).toContain('On Leave');
  });

  it('includes reviewNotes alongside anomaly details on generated fuel receipt slips', () => {
    const receipt = buildFuelReceipt({
      tx: {
        id: 'fuel-001',
        vehicleReg: 'KDK 412T',
        station: 'TotalEnergies ICD',
        litres: 120,
        unitPrice: 171.5,
        totalAmount: 20580,
        odometerKm: 185400,
        isAnomaly: true,
        anomalyReason: 'Efficiency dropped 28% below baseline',
        reviewNotes: 'Approved after verifying heavy uphill Nakuru haul',
        status: 'APPROVED',
      },
      organizationName: 'Savanna Freight Kenya',
    });
    expect(receipt.notes).toContain('Anomaly Notice:');
    expect(receipt.notes).toContain('Review Note: Approved after verifying heavy uphill Nakuru haul');
  });
});

describe('Header Workspace Switcher Persistence & Route Guards', () => {
  it('builds per-user storage keys and prioritizes explicit > current > saved > primary org IDs', () => {
    expect(buildActiveOrgStorageKey('user-uid-42')).toBe('fleetcore:active-org:user-uid-42');
    expect(buildActiveOrgStorageKey('   ')).toBeNull();
    expect(buildActiveOrgStorageKey(null)).toBeNull();

    const orgs = [{ id: 'org-a' }, { id: 'org-b' }, { id: 'org-c' }];

    expect(
      resolvePreferredOrgId(orgs, {
        explicitOrgId: 'org-c',
        currentOrgId: 'org-a',
        savedOrgId: 'org-b',
      })
    ).toBe('org-c');

    expect(
      resolvePreferredOrgId(orgs, {
        currentOrgId: 'org-a',
        savedOrgId: 'org-b',
      })
    ).toBe('org-a');

    expect(
      resolvePreferredOrgId(orgs, {
        currentOrgId: 'org-revoked',
        savedOrgId: 'org-b',
      })
    ).toBe('org-b');

    expect(
      resolvePreferredOrgId(orgs, {
        savedOrgId: 'org-removed',
      })
    ).toBe('org-a');

    expect(resolvePreferredOrgId([], { savedOrgId: 'org-b' })).toBeNull();
  });

  it('keeps user on permitted routes and redirects restricted or entity-detail routes on org switch', () => {
    expect(resolveWorkspaceSwitchRedirect('/app/vehicles', { role: 'DRIVER' })).toEqual({
      redirectTo: null,
    });

    expect(resolveWorkspaceSwitchRedirect('/app/billing', { role: 'FINANCE_OFFICER' })).toEqual({
      redirectTo: null,
    });

    expect(resolveWorkspaceSwitchRedirect('/app/billing', { role: 'DRIVER' })).toEqual({
      redirectTo: '/app/dashboard',
      reason: 'permission',
    });

    expect(resolveWorkspaceSwitchRedirect('/app/audit', { role: 'FLEET_MANAGER' })).toEqual({
      redirectTo: '/app/dashboard',
      reason: 'permission',
    });

    expect(resolveWorkspaceSwitchRedirect('/app/audit', { role: 'AUDITOR' })).toEqual({
      redirectTo: null,
    });

    expect(resolveWorkspaceSwitchRedirect('/app/vehicles/veh-123', { role: 'DRIVER' })).toEqual({
      redirectTo: '/app/vehicles',
      reason: 'entity_detail',
    });

    expect(resolveWorkspaceSwitchRedirect('/app/trips/trip-456', { role: 'DRIVER' })).toEqual({
      redirectTo: '/app/trips',
      reason: 'entity_detail',
    });

    expect(resolveWorkspaceSwitchRedirect('/app/super-admin', { role: 'ORGANIZATION_OWNER' }, false)).toEqual({
      redirectTo: '/app/dashboard',
      reason: 'permission',
    });
    expect(resolveWorkspaceSwitchRedirect('/app/super-admin', { role: 'ORGANIZATION_OWNER' }, true)).toEqual({
      redirectTo: null,
    });
  });

  it('formats switch confirmation messages cleanly', () => {
    expect(formatWorkspaceSwitchMessage('Savanna Freight', 'FINANCE_OFFICER', false)).toBe(
      'Switched to Savanna Freight (Finance Officer)'
    );
    expect(formatWorkspaceSwitchMessage('Rift Hauliers', 'DRIVER', true)).toBe(
      'Switched to Rift Hauliers (Driver) · Redirected to Dashboard'
    );
  });

  it('identifies transient idle SQL pool disconnects for clean pool eviction', () => {
    expect(isTransientPoolError(new Error('Connection terminated unexpectedly'))).toBe(true);
    expect(isTransientPoolError(Object.assign(new Error('Admin shutdown'), { code: '57P01' }))).toBe(true);
    expect(isTransientPoolError(Object.assign(new Error('Reset'), { code: 'ECONNRESET' }))).toBe(true);
    expect(isTransientPoolError(new Error('Syntax error at or near SELECT'))).toBe(false);
    expect(isTransientPoolError(null)).toBe(false);
  });
});

describe('PWA Offline Cache, Inspection Outbox & Header Sync Indicator', () => {
  it('hides header indicator when online with no queued entries and shows offline/pending/syncing/error states', () => {
    expect(
      resolveHeaderSyncIndicator({
        isOnline: true,
        swReady: true,
        isSyncing: false,
        pendingCount: 0,
        failedCount: 0,
        justSynced: false,
      })
    ).toEqual({
      visible: false,
      mode: 'hidden',
      label: 'Online',
      canSync: false,
    });

    expect(
      resolveHeaderSyncIndicator({
        isOnline: false,
        swReady: true,
        isSyncing: false,
        pendingCount: 2,
        failedCount: 0,
        justSynced: false,
      })
    ).toEqual({
      visible: true,
      mode: 'offline',
      label: 'Offline · SW · 2 queued',
      canSync: false,
    });

    expect(
      resolveHeaderSyncIndicator({
        isOnline: true,
        swReady: true,
        isSyncing: false,
        pendingCount: 3,
        failedCount: 0,
        justSynced: false,
      })
    ).toEqual({
      visible: true,
      mode: 'pending',
      label: '3 pending',
      canSync: true,
    });

    expect(
      resolveHeaderSyncIndicator({
        isOnline: true,
        swReady: true,
        isSyncing: true,
        pendingCount: 2,
        failedCount: 0,
        justSynced: false,
      })
    ).toEqual({
      visible: true,
      mode: 'syncing',
      label: 'Syncing (2)',
      canSync: false,
    });

    expect(
      resolveHeaderSyncIndicator({
        isOnline: true,
        swReady: true,
        isSyncing: false,
        pendingCount: 1,
        failedCount: 1,
        justSynced: false,
      })
    ).toEqual({
      visible: true,
      mode: 'error',
      label: '2 sync issues',
      canSync: true,
    });

    expect(
      resolveHeaderSyncIndicator({
        isOnline: true,
        swReady: true,
        isSyncing: false,
        pendingCount: 0,
        failedCount: 0,
        justSynced: true,
      })
    ).toEqual({
      visible: true,
      mode: 'synced',
      label: 'Synced',
      canSync: true,
    });
  });

  it('isolates snapshot keys per user & org and prioritizes active trips and assigned vehicles', () => {
    expect(buildOfflineSnapshotKey(' user-1 ', ' org-a ')).toBe('user-1::org-a');

    const trips = filterActiveTripsForOfflineCache([
      { id: 't-done', status: 'COMPLETED' },
      { id: 't-live', status: 'IN_PROGRESS' },
      { id: 't-next', status: 'ASSIGNED' },
    ]);
    expect(trips.map((t) => t.id)).toEqual(['t-live', 't-next']);

    const vehicles = filterAssignedVehiclesForOfflineCache([
      { id: 'v-maint', status: 'Under Maintenance', assignedDriverId: null },
      { id: 'v-drv', status: 'Assigned', assignedDriverId: 'drv-1' },
    ]);
    expect(vehicles.map((v) => v.id)).toEqual(['v-drv']);
  });

  it('evaluates critical failures and merges queued inspections chronologically ahead of server records', () => {
    const evalFail = evaluateOfflineInspectionSummary([
      { key: 'brakes', label: 'Brakes', category: 'Brakes', status: 'FAIL', critical: true },
      { key: 'lights', label: 'Lights', category: 'Lighting', status: 'PASS', critical: false },
    ]);
    expect(evalFail).toEqual({ hasCriticalFailure: true, overallResult: 'FAIL' });

    const merged = mergeInspectionsWithQueue(
      [{ id: 'srv-1', vehicleReg: 'KDK 100A', overallResult: 'PASS', approvalStatus: 'CLEARED' }],
      [
        {
          localId: 'local-1',
          userUid: 'u1',
          organizationId: 'org-1',
          vehicleId: 'v1',
          vehicleReg: 'KDL 200B',
          driverId: 'd1',
          tripId: 't1',
          inspectionType: 'PRE_TRIP',
          odometerKm: 54000,
          items: [{ key: 'brakes', label: 'Brakes', category: 'Brakes', status: 'PASS', critical: true }],
          queuedAt: '2026-12-09T06:00:00Z',
          syncStatus: 'PENDING',
        },
        {
          localId: 'local-2',
          userUid: 'u1',
          organizationId: 'org-1',
          vehicleId: 'v2',
          vehicleReg: 'KDM 300C',
          driverId: 'd1',
          tripId: null,
          inspectionType: 'PRE_TRIP',
          odometerKm: 91000,
          items: [{ key: 'brakes', label: 'Brakes', category: 'Brakes', status: 'FAIL', critical: true }],
          queuedAt: '2026-12-09T07:00:00Z',
          syncStatus: 'FAILED',
          lastError: 'Odometer lower than vehicle master',
        },
      ]
    );

    expect(merged.map((r) => r.id)).toEqual(['local-2', 'local-1', 'srv-1']);
    expect(merged[0].approvalStatus).toBe('SYNC_FAILED');
    expect(merged[0].hasCriticalFailure).toBe(true);
    expect(merged[1].approvalStatus).toBe('PENDING_SYNC');
    expect(isOfflineNetworkError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isOfflineNetworkError(new Error('Validation error'))).toBe(false);
  });

  it('detects unchanged offline operational snapshots despite refreshed cachedAt timestamps', () => {
    const base = {
      snapshotKey: 'user-1::org-1',
      userUid: 'user-1',
      organizationId: 'org-1',
      activeTrips: [{ id: 'trip-1', status: 'IN_PROGRESS' }],
      tripDetailsById: { 'trip-1': { trip: { id: 'trip-1' } } },
      assignedVehicles: [{ id: 'veh-1', registrationNumber: 'KDA 101A' }],
      recentInspections: [{ id: 'insp-1', overallResult: 'PASS' }],
      cachedAt: '2026-12-11T00:00:00.000Z',
    };

    const samePayloadNewTimestamp = {
      ...base,
      activeTrips: [{ id: 'trip-1', status: 'IN_PROGRESS' }],
      cachedAt: '2026-12-11T00:05:00.000Z',
    };
    const changedPayload = {
      ...base,
      activeTrips: [{ id: 'trip-1', status: 'COMPLETED' }],
      cachedAt: '2026-12-11T00:05:00.000Z',
    };

    expect(areOfflineSnapshotPayloadsEqual(base, samePayloadNewTimestamp)).toBe(true);
    expect(areOfflineSnapshotPayloadsEqual(base, changedPayload)).toBe(false);
    expect(areOfflineSnapshotPayloadsEqual(null, base)).toBe(false);
  });
});

describe('OBD-II CAN Bus Telemetry Decoder, Diagnostics & Schema', () => {
  it('defines telematics_samples, telematics_alerts, and organization gateway token columns', () => {
    const sampleCols = getTableConfig(telematicsSamples).columns.map((c) => c.name);
    expect(sampleCols).toContain('fuel_rate_lph');
    expect(sampleCols).toContain('instant_km_per_l');
    expect(sampleCols).toContain('coolant_temp_c');
    expect(sampleCols).toContain('active_dtcs_json');

    const alertCols = getTableConfig(telematicsAlerts).columns.map((c) => c.name);
    expect(alertCols).toContain('alert_type');
    expect(alertCols).toContain('dtc_code');
    expect(alertCols).toContain('maintenance_record_id');

    const orgCols = getTableConfig(organizations).columns.map((c) => c.name);
    expect(orgCols).toContain('telematics_gateway_token_hash');
    expect(orgCols).toContain('telematics_gateway_prefix');
  });

  it('decodes SAE Mode 01 PIDs, 11-bit CAN headers, and Mode 03 DTC trouble codes cleanly', () => {
    const decoded = decodeRawCanFrames([
      '7E8 04 41 0C 1F 40', // 8000 / 4 = 2000 RPM
      '41 0D 48', // 72 km/h
      '41 05 97', // 151 - 40 = 111 °C
      '41 5E 01 90', // 400 / 20 = 20.00 L/h
      '41 42 37 14', // 14100 / 1000 = 14.10 V
      '43 02 02 17 03 00 00 00', // P0217 + P0300, skipping P0000
    ]);

    expect(decoded.rpm).toBe(2000);
    expect(decoded.speedKmh).toBe(72);
    expect(decoded.coolantTempC).toBe(111);
    expect(decoded.fuelRateLph).toBe(20);
    expect(decoded.batteryVoltage).toBe(14.1);
    expect(decoded.activeDtcs).toEqual(['P0217', 'P0300']);
  });

  it('derives fuel burn from MAF when PID 0x5E is absent and calculates instant km/L', () => {
    const diesel = normalizeTelemetryFrame({
      source: 'ELM327_BLE',
      rpm: 1800,
      speedKmh: 70,
      mafGramsPerSec: 60,
      fuelType: 'Diesel',
    });
    expect(diesel.fuelRateLph).toBeCloseTo(14.1, 2);
    expect(diesel.instantKmPerL).toBeCloseTo(4.96, 2);

    const petrol = normalizeTelemetryFrame({
      source: 'ELM327_SERIAL',
      rpm: 2100,
      speedKmh: 70,
      mafGramsPerSec: 60,
      fuelType: 'Petrol',
    });
    expect(petrol.fuelRateLph).toBeCloseTo(19.74, 2);
  });

  it('evaluates thermal, charging, idle, and DTC diagnostics with deduplication keys', () => {
    const p0217 = describeDtcCode('p0217');
    expect(p0217.code).toBe('P0217');
    expect(p0217.severity).toBe('CRITICAL');

    const normalized = normalizeTelemetryFrame({
      source: 'HARDWARE_CAN',
      rpm: 750,
      speedKmh: 0,
      coolantTempC: 111.5,
      batteryVoltage: 11.1,
      fuelRateLph: 5.4,
      activeDtcs: ['P0300'],
    });
    const findings = evaluateTelemetryDiagnostics('veh-1', 'KDK 412T', normalized);
    const types = findings.map((f) => f.alertType);

    expect(types).toContain('DTC_FAULT');
    expect(types).toContain('COOLANT_OVERHEAT');
    expect(types).toContain('LOW_VOLTAGE');
    expect(types).toContain('EXCESSIVE_IDLE');
    expect(findings.find((f) => f.alertType === 'DTC_FAULT')?.dedupKey).toBe('dtc_veh-1_P0300');
  });

  it('round-trips generated simulation frames including fault injection through raw CAN decoder', () => {
    const faultSim = generateSimulatedObd2Frame({
      speedKmh: 68,
      fuelType: 'Diesel',
      prevFuelLevelPct: 80,
      prevCoolantTempC: 86,
      odometerKm: 120500,
      injectFault: 'COOLANT_SPIKE',
    });
    expect(faultSim.activeDtcs).toContain('P0217');
    expect(faultSim.coolantTempC).toBeGreaterThanOrEqual(110);
    expect(faultSim.rawFrameHex).toContain('41 0C');
    expect(faultSim.rawFrameHex).toContain('P0217');

    const decoded = decodeRawCanFrames((faultSim.rawFrameHex || '').split('|'));
    expect(decoded.speedKmh).toBe(68);
    expect(decoded.coolantTempC).toBeGreaterThanOrEqual(110);
  });
});

describe('Hardware Gateway Profiles, Provider Adapters, HMAC & IP Allowlist', () => {
  it('defines gateway profiles, device mappings, and delivery logs in schema and RLS tables', () => {
    const gwCols = getTableConfig(telematicsGateways).columns.map((c) => c.name);
    expect(gwCols).toContain('slug');
    expect(gwCols).toContain('provider_preset');
    expect(gwCols).toContain('token_hash');
    expect(gwCols).toContain('hmac_enabled');
    expect(gwCols).toContain('ip_allowlist');

    const devCols = getTableConfig(telematicsGatewayDevices).columns.map((c) => c.name);
    expect(devCols).toContain('external_device_id');
    expect(devCols).toContain('vehicle_id');

    const delivCols = getTableConfig(telematicsGatewayDeliveries).columns.map((c) => c.name);
    expect(delivCols).toContain('http_status');
    expect(delivCols).toContain('outcome');

    expect(TENANT_SCOPED_TABLES).toContain('telematics_gateways');
    expect(TENANT_SCOPED_TABLES).toContain('telematics_gateway_devices');
    expect(TENANT_SCOPED_TABLES).toContain('telematics_gateway_deliveries');
  });

  it('validates IPv4/CIDR allowlist entries and evaluates client IPs accurately', () => {
    expect(normalizeGatewaySlug(' Teltonika Mombasa Long-Haul ')).toBe('teltonika-mombasa-long-haul');
    expect(isValidIpv4OrCidr('41.89.64.0/20')).toBe(true);
    expect(isValidIpv4OrCidr('197.232.14.88')).toBe(true);
    expect(isValidIpv4OrCidr('999.1.1.1')).toBe(false);
    expect(isValidIpv4OrCidr('10.0.0.0/33')).toBe(false);

    const parsed = parseIpAllowlistText('41.89.64.0/20, 197.232.14.88\nbad-ip');
    expect(parsed.entries).toEqual(['41.89.64.0/20', '197.232.14.88']);
    expect(parsed.invalid).toEqual(['bad-ip']);

    // Empty allowlist permits all
    expect(isIpAllowedByAllowlist('203.0.113.5', [])).toBe(true);
    // IP inside 41.89.64.0/20 (IPv6-mapped IPv4) passes
    expect(isIpAllowedByAllowlist('::ffff:41.89.70.12', parsed.entries)).toBe(true);
    // Exact IP match passes
    expect(isIpAllowedByAllowlist('197.232.14.88', parsed.entries)).toBe(true);
    // Unlisted IP blocked
    expect(isIpAllowedByAllowlist('198.51.100.99', parsed.entries)).toBe(false);
  });

  it('adapts Teltonika, Queclink, and CalAmp hardware webhook payloads into OBD-II telemetry frames', () => {
    const teltonika = adaptIncomingProviderPayload(
      {
        imei: '352093089412781',
        io: { sp: 74, rpm: 2050, io32: 90.5, io48: 66, io66: 14150, io115: 16.8, io31: 55 },
        dtcs: ['P0299'],
      },
      'TELTONIKA'
    );
    expect(teltonika).toHaveLength(1);
    expect(teltonika[0].externalDeviceId).toBe('352093089412781');
    expect(teltonika[0].speedKmh).toBe(74);
    expect(teltonika[0].rpm).toBe(2050);
    expect(teltonika[0].coolantTempC).toBe(90.5);
    expect(teltonika[0].batteryVoltage).toBe(14.15);
    expect(teltonika[0].fuelRateLph).toBe(16.8);
    expect(teltonika[0].activeDtcs).toEqual(['P0299']);

    const queclink = adaptIncomingProviderPayload(
      { uniqueId: '864920051184920', spd: 62, rpm: 1800, ect: 86, fli: 70, fcr: 14.2, vbat: 13.9, mil: true, dtc: 'P0171' },
      'QUECLINK'
    );
    expect(queclink[0].externalDeviceId).toBe('864920051184920');
    expect(queclink[0].milOn).toBe(true);
    expect(queclink[0].activeDtcs).toEqual(['P0171']);

    const calamp = adaptIncomingProviderPayload(
      { esn: '482019440182', obd: { rpm: 1900, speedKph: 68, coolantC: 88, fuelPct: 60, fuelRateLph: 15.3, batteryV: 14.0 } },
      'CALAMP'
    );
    expect(calamp[0].externalDeviceId).toBe('482019440182');
    expect(calamp[0].speedKmh).toBe(68);
    expect(calamp[0].coolantTempC).toBe(88);
    expect(calamp[0].batteryVoltage).toBe(14.0);
  });

  it('generates rotatable gateway tokens and verifies HMAC-SHA256 signatures in constant time', () => {
    const tok = generateGatewayBearerToken();
    expect(tok.token.startsWith('fc_gw_')).toBe(true);
    expect(tok.tokenHash).toHaveLength(64);
    expect(tok.tokenPrefix.startsWith('fc_gw_')).toBe(true);

    const hmac = generateHmacSecret();
    expect(hmac.secret.startsWith('fc_hmac_')).toBe(true);

    const payload = JSON.stringify({ imei: '352093089412781', rpm: 1950 });
    const sig = computeWebhookHmacSignature(hmac.secret, payload);
    expect(sig.startsWith('sha256=')).toBe(true);

    expect(verifyWebhookHmacSignature(hmac.secret, payload, sig)).toBe(true);
    expect(verifyWebhookHmacSignature(hmac.secret, payload, sig.replace('sha256=', ''))).toBe(true);
    expect(verifyWebhookHmacSignature(hmac.secret, `${payload} `, sig)).toBe(false);
    expect(verifyWebhookHmacSignature('wrong_secret', payload, sig)).toBe(false);
    expect(verifyWebhookHmacSignature(hmac.secret, payload, 'not-hex')).toBe(false);
  });
});

describe('Remote Firmware OTA Scheduler, Canary Rollouts & Batch Version Verification', () => {
  it('registers OTA releases, rollouts, and jobs in Drizzle schema and TENANT_SCOPED_TABLES', () => {
    const relCols = getTableConfig(telematicsFirmwareReleases).columns.map((c) => c.name);
    expect(relCols).toContain('vendor');
    expect(relCols).toContain('checksum_sha256');
    expect(relCols).toContain('download_url');

    const rollCols = getTableConfig(telematicsOtaRollouts).columns.map((c) => c.name);
    expect(rollCols).toContain('canary_pct');
    expect(rollCols).toContain('failure_threshold_pct');
    expect(rollCols).toContain('halted_reason');

    const jobCols = getTableConfig(telematicsOtaJobs).columns.map((c) => c.name);
    expect(jobCols).toContain('ring');
    expect(jobCols).toContain('command_payload');
    expect(jobCols).toContain('target_version');

    expect(TENANT_SCOPED_TABLES).toContain('telematics_firmware_releases');
    expect(TENANT_SCOPED_TABLES).toContain('telematics_ota_rollouts');
    expect(TENANT_SCOPED_TABLES).toContain('telematics_ota_jobs');
  });

  it('validates HTTPS firmware URLs, blocks SSRF/local hosts, and verifies SHA-256 digests', () => {
    expect(isValidHttpsFirmwareUrl('https://ota.fleetcore.africa/firmware/FMC003.bin')).toBe(true);
    expect(isValidHttpsFirmwareUrl('http://ota.fleetcore.africa/firmware/FMC003.bin')).toBe(false);
    expect(isValidHttpsFirmwareUrl('https://127.0.0.1/fw.bin')).toBe(false);
    expect(isValidHttpsFirmwareUrl('https://169.254.169.254/latest')).toBe(false);
    expect(isValidHttpsFirmwareUrl('https://10.0.0.5/fw.bin')).toBe(false);
    expect(isValidHttpsFirmwareUrl('javascript:alert(1)')).toBe(false);

    const validSha = '4a7f9c12d83e6b0f54a1c389b2e74d91a0f8c23b6e5d4a1c8f0b7e2d9c6a3e10';
    expect(isValidSha256Hex(validSha)).toBe(true);
    expect(isValidSha256Hex('short')).toBe(false);
  });

  it('builds Teltonika Codec 12 and Queclink AT+GTUPD commands plus version check queries', () => {
    const sha = '4a7f9c12d83e6b0f54a1c389b2e74d91a0f8c23b6e5d4a1c8f0b7e2d9c6a3e10';
    const telCmd = buildVendorOtaCommand({
      vendor: 'TELTONIKA',
      externalDeviceId: '352093089412781',
      version: '03.29.00.Rev.14',
      downloadUrl: 'https://ota.fleetcore.africa/tel.bin',
      checksumSha256: sha,
    });
    const parsedTel = JSON.parse(telCmd);
    expect(parsedTel.protocol).toBe('TELTONIKA_CODEC12');
    expect(parsedTel.imei).toBe('352093089412781');
    expect(parsedTel.fotaManifest.sha256).toBe(sha);
    expect(buildVendorVersionCheckCommand('TELTONIKA', '352093089412781')).toContain('getver');

    const queCmd = buildVendorOtaCommand({
      vendor: 'QUECLINK',
      externalDeviceId: '864920051184920',
      version: 'GV500MAP_R04A12',
      downloadUrl: 'https://ota.fleetcore.africa/que.bin',
      checksumSha256: sha,
    });
    expect(queCmd).toContain('AT+GTUPD=fleetcore,0,3,5,2,,,https://ota.fleetcore.africa/que.bin');
    expect(buildVendorVersionCheckCommand('QUECLINK', '864920051184920')).toContain('AT+GTRTO=gv');
  });

  it('partitions canary rings and triggers CANARY_PASSED, AUTO_HALTED, and COMPLETED transitions', () => {
    const split = partitionCanaryDevices(['d1', 'd2', 'd3', 'd4', 'd5'], 20);
    expect(split.canary).toEqual(['d1']);
    expect(split.fleetBatch).toEqual(['d2', 'd3', 'd4', 'd5']);

    const canaryPassed = evaluateRolloutState({
      currentStatus: 'CANARY_ACTIVE',
      failureThresholdPct: 25,
      jobs: [
        { ring: 'CANARY', status: 'VERIFIED' },
        { ring: 'FLEET_BATCH', status: 'PENDING_PROMOTION' },
        { ring: 'FLEET_BATCH', status: 'PENDING_PROMOTION' },
      ],
    });
    expect(canaryPassed.nextRolloutStatus).toBe('CANARY_PASSED');
    expect(canaryPassed.shouldAutoHalt).toBe(false);
    expect(canaryPassed.heldCount).toBe(2);

    const autoHalted = evaluateRolloutState({
      currentStatus: 'CANARY_ACTIVE',
      failureThresholdPct: 25,
      jobs: [
        { ring: 'CANARY', status: 'FAILED' },
        { ring: 'CANARY', status: 'VERIFIED' },
        { ring: 'FLEET_BATCH', status: 'PENDING_PROMOTION' },
      ],
    });
    expect(autoHalted.canaryFailurePct).toBe(50);
    expect(autoHalted.shouldAutoHalt).toBe(true);
    expect(autoHalted.nextRolloutStatus).toBe('AUTO_HALTED');

    const completed = evaluateRolloutState({
      currentStatus: 'FLEET_ACTIVE',
      failureThresholdPct: 25,
      jobs: [
        { ring: 'CANARY', status: 'VERIFIED' },
        { ring: 'FLEET_BATCH', status: 'VERIFIED' },
      ],
    });
    expect(completed.nextRolloutStatus).toBe('COMPLETED');
  });

  it('extracts firmwareVersion & OTA check-in status from hardware webhooks and compares drift', () => {
    const frames = adaptIncomingProviderPayload(
      {
        imei: '352093089412781',
        fw: '03.29.00.Rev.14',
        otaStatus: 'VERIFIED',
        io: { sp: 65, rpm: 1850 },
      },
      'TELTONIKA'
    );
    expect(frames[0].firmwareVersion).toBe('03.29.00.Rev.14');
    expect(frames[0].otaStatus).toBe('VERIFIED');
    expect(compareVersionDrift('03.29.00.Rev.14', '03.29.00.Rev.14')).toBe('UP_TO_DATE');
    expect(compareVersionDrift('03.27.14.Rev.05', '03.29.00.Rev.14')).toBe('OUTDATED');
    expect(compareVersionDrift(null, '03.29.00.Rev.14')).toBe('UNKNOWN');
  });
});

describe('Custom CAN Bus PID Mapping Editor & SAE J1939 Decoder', () => {
  it('defines telematics_can_pid_mappings columns and registers table in TENANT_SCOPED_TABLES', () => {
    const pidCols = getTableConfig(telematicsCanPidMappings).columns.map((c) => c.name);
    expect(pidCols).toContain('protocol_mode');
    expect(pidCols).toContain('match_identifier');
    expect(pidCols).toContain('target_metric');
    expect(pidCols).toContain('j1939_pgn');
    expect(pidCols).toContain('j1939_spn');
    expect(pidCols).toContain('bit_mask_hex');
    expect(pidCols).toContain('endianness');
    expect(TENANT_SCOPED_TABLES).toContain('telematics_can_pid_mappings');
  });

  it('decodes J1939 PGNs, proprietary 11-bit bitmasked CAN IDs, and Mode 22 PIDs into fuel and odometer metrics', () => {
    const activeRules: CanPidMappingRule[] = CAN_PID_PRESETS.map((p, idx) => ({
      id: `rule-${idx}`,
      isActive: true,
      ...p.rule,
    }));

    const decoded = decodeRawCanFrames(
      [
        '18FEF200#4001FFFFFFFFFFFF', // J1939 PGN 65266 SPN 183 -> 16.00 L/h
        '18FEC100#80D02B02FFFFFFFF', // J1939 PGN 65217 SPN 917 -> 182129 km
        '7E8 04 62 10 4A 90',       // Toyota Mode 22 104A -> 72.0%
      ],
      activeRules
    );

    expect(decoded.fuelRateLph).toBe(16);
    expect(decoded.odometerKm).toBe(182129);
    expect(decoded.fuelLevelPct).toBe(72);
    expect(decoded.matchedCustomRuleIds?.length).toBeGreaterThanOrEqual(3);

    // Proprietary Isuzu 0x3B4 with 12-bit mask 0x0FFF & Big Endian bytes 2..3
    const isuzuOnly = activeRules.filter((r) => r.matchIdentifier === '3B4');
    const normalizedIsuzu = normalizeTelemetryFrame(
      {
        source: 'HARDWARE_CAN',
        rawFrames: ['3B4#0000834800000000', '41 0C 1C 20', '41 0D 44'],
      },
      isuzuOnly
    );
    expect(normalizedIsuzu.fuelRateLph).toBe(16.8);
    expect(normalizedIsuzu.rpm).toBe(1800);
    expect(normalizedIsuzu.speedKmh).toBe(68);
  });

  it('supports bitShift, signed two-complement math, out-of-range filtering, and frame round-tripping', () => {
    const signedRule: CanPidMappingRule = {
      id: 'signed-coolant',
      name: 'Signed Temp Rule',
      manufacturer: 'CUSTOM',
      protocolMode: 'CAN_ID',
      matchIdentifier: '4A0',
      targetMetric: 'coolantTempC',
      j1939Pgn: 65262,
      j1939Spn: 110,
      startByte: 1,
      byteLength: 2,
      endianness: 'BIG_ENDIAN',
      bitMaskHex: '0FF0',
      bitShift: 4,
      signed: true,
      scale: 0.5,
      offset: 0,
      minValid: -40,
      maxValid: 150,
      isActive: true,
    };

    // Bytes 1..2 = 0xFE 0xC0 -> masked 0x0FF0 = 0x0EC0 -> >> 4 = 0xEC (236 in 8-bit signed = -20) * 0.5 = -10.0 °C
    const parsedNeg = parseRawCanLine('4A0#00FEC00000000000');
    expect(parsedNeg).not.toBeNull();
    const negStep = evaluateRuleAgainstParsedFrame(signedRule, parsedNeg!);
    expect(negStep.status).toBe('DECODED');
    expect(negStep.roundedValue).toBe(-10);

    // J1939 0xFFFF Not-Available sentinel must be rejected by maxValid bound
    const j1939FuelRule: CanPidMappingRule = {
      id: 'j1939-fuel',
      isActive: true,
      ...CAN_PID_PRESETS[0].rule,
    };
    const parsedNa = parseRawCanLine('18FEF200#FFFFFFFFFFFFFFFF');
    const naStep = evaluateRuleAgainstParsedFrame(j1939FuelRule, parsedNa!);
    expect(naStep.status).toBe('OUT_OF_RANGE');

    // Round-trip sample frame generation
    const encodedFrame = buildSampleFrameForRule(j1939FuelRule, 22.5);
    const roundTripped = decodeCustomCanFrames([encodedFrame], [j1939FuelRule]);
    expect(roundTripped.metrics.fuelRateLph).toBeCloseTo(22.5, 2);
  });

  it('extracts Mode 22 ELM327 poll commands and adapts gateway canFrames arrays', () => {
    const mode22Rule: CanPidMappingRule = {
      id: 'm22',
      isActive: true,
      ...CAN_PID_PRESETS[3].rule,
    };
    expect(extractMode22PollCommands([mode22Rule])).toEqual(['22104A']);

    const adapted = adaptIncomingProviderPayload(
      {
        imei: '352093089412781',
        canFrames: ['18FEF200#4001FFFFFFFFFFFF', '18FEC100#80D02B02FFFFFFFF'],
        io: { sp: 70, rpm: 1900 },
      },
      'TELTONIKA'
    );
    expect(adapted[0].rawFrames).toEqual(['18FEF200#4001FFFFFFFFFFFF', '18FEC100#80D02B02FFFFFFFF']);
  });
});

describe('CAN PID Profile JSON/YAML Portability, East African Packs & Odometer Delta Curve', () => {
  it('round-trips rules through JSON and YAML export/import preserving hex masks and bounds', () => {
    const isuzuPack = EAST_AFRICAN_TRUCK_PACKS.find((p) => p.id === 'ea-isuzu-nqr-frr-fvr')!;
    const jsonText = exportCanPidProfile(isuzuPack.rules, {
      format: 'json',
      profileName: 'Isuzu Corridor JSON',
    });
    const yamlText = exportCanPidProfile(isuzuPack.rules, {
      format: 'yaml',
      profileName: 'Isuzu Corridor YAML',
    });

    const parsedJson = parseCanPidProfileText(jsonText, 'auto');
    expect(parsedJson.ok).toBe(true);
    expect(parsedJson.formatDetected).toBe('json');
    expect(parsedJson.rules).toHaveLength(isuzuPack.rules.length);
    expect(parsedJson.rules[0].bitMaskHex).toBe('0FFF');

    const parsedYaml = parseCanPidProfileText(yamlText, 'auto');
    expect(parsedYaml.ok).toBe(true);
    expect(parsedYaml.formatDetected).toBe('yaml');
    expect(parsedYaml.rules).toHaveLength(isuzuPack.rules.length);
    expect(parsedYaml.rules[0].matchIdentifier).toBe('3B4');
    expect(parsedYaml.rules[0].bitMaskHex).toBe('0FFF');
  });

  it('rejects out-of-bounds byte windows and unsafe custom YAML tags', () => {
    const unsafeYaml = `schemaVersion: "1.0"
rules:
  - name: !!js/function 'function(){return 1}'
    protocolMode: CAN_ID
    matchIdentifier: "3B4"
    targetMetric: fuelRateLph
    startByte: 0
    byteLength: 2
    scale: 0.05`;
    const unsafeRes = parseCanPidProfileText(unsafeYaml, 'yaml');
    expect(unsafeRes.ok).toBe(false);

    const invalidBoundsJson = JSON.stringify({
      schemaVersion: '1.0',
      rules: [
        {
          name: 'Broken Byte Window',
          protocolMode: 'J1939_PGN',
          matchIdentifier: 'FEF2',
          targetMetric: 'fuelRateLph',
          startByte: 6,
          byteLength: 4,
          scale: 0.05,
        },
      ],
    });
    const boundsRes = parseCanPidProfileText(invalidBoundsJson, 'json');
    expect(boundsRes.ok).toBe(false);
    expect(boundsRes.errors[0]).toContain('exceeds 8-byte CAN frame');
  });

  it('detects and skips duplicate rules across equivalent J1939/Mode22 identifiers and intra-file duplicates', () => {
    const existingRules: CanPidMappingRule[] = [
      {
        id: 'existing-1',
        name: 'Org J1939 Fuel Rate',
        manufacturer: 'GENERIC_J1939',
        protocolMode: 'J1939_PGN',
        matchIdentifier: 'FEF2',
        targetMetric: 'fuelRateLph',
        j1939Pgn: 65266,
        j1939Spn: 183,
        startByte: 0,
        byteLength: 2,
        endianness: 'LITTLE_ENDIAN',
        bitMaskHex: null,
        bitShift: 0,
        signed: false,
        scale: 0.05,
        offset: 0,
        minValid: 0,
        maxValid: 250,
        isActive: true,
      },
      {
        id: 'existing-2',
        name: 'Org Mode 22 Fuel Level',
        manufacturer: 'TOYOTA',
        protocolMode: 'OBD_MODE22',
        matchIdentifier: '22104A',
        targetMetric: 'fuelLevelPct',
        j1939Pgn: 65276,
        j1939Spn: 96,
        startByte: 0,
        byteLength: 1,
        endianness: 'BIG_ENDIAN',
        bitMaskHex: null,
        bitShift: 0,
        signed: false,
        scale: 0.5,
        offset: 0,
        minValid: 0,
        maxValid: 100,
        isActive: true,
      },
    ];

    // Equivalent 29-bit J1939 CAN ID (18FEF200) must normalize to the same conflict key as FEF2
    expect(
      getRuleConflictKey({ protocolMode: 'J1939_PGN', matchIdentifier: '18FEF200', targetMetric: 'fuelRateLph' })
    ).toBe(getRuleConflictKey({ protocolMode: 'J1939_PGN', matchIdentifier: 'FEF2', targetMetric: 'fuelRateLph' }));

    const scaniaPack = EAST_AFRICAN_TRUCK_PACKS.find((p) => p.id === 'ea-scania-rg-coach')!;
    const incomingWithIntraDup = [
      ...scaniaPack.rules,
      scaniaPack.rules[1], // duplicate high-res odometer inside same file
      {
        name: 'Short Mode 22 Fuel',
        manufacturer: 'FUSO',
        protocolMode: 'OBD_MODE22' as const,
        matchIdentifier: '104A', // equivalent to 22104A
        targetMetric: 'fuelLevelPct' as const,
        j1939Pgn: 65276,
        j1939Spn: 96,
        startByte: 0,
        byteLength: 1,
        endianness: 'BIG_ENDIAN' as const,
        bitMaskHex: null,
        bitShift: 0,
        signed: false,
        scale: 0.5,
        offset: 0,
        minValid: 0,
        maxValid: 100,
        isActive: true,
      },
    ];

    const preview = computeProfileImportPreview(incomingWithIntraDup, existingRules);
    expect(preview.items[0].status).toBe('DUPLICATE_EXISTING');
    expect(preview.items[0].matchedExistingRuleName).toBe('Org J1939 Fuel Rate');
    expect(preview.items[1].status).toBe('NEW');
    expect(preview.items[4].status).toBe('DUPLICATE_IN_FILE');
    expect(preview.items[5].status).toBe('DUPLICATE_EXISTING');
    expect(preview.newCount).toBe(3);
    expect(preview.duplicateCount).toBe(3);
  });

  it('ships all 5 East African commercial truck packs and decodes every pack sample frame cleanly', () => {
    expect(EAST_AFRICAN_TRUCK_PACKS.map((p) => p.id)).toEqual([
      'ea-isuzu-nqr-frr-fvr',
      'ea-scania-rg-coach',
      'ea-mercedes-actros-axor',
      'ea-faw-shacman-howo',
      'ea-fuso-hino-500-700',
    ]);

    for (const pack of EAST_AFRICAN_TRUCK_PACKS) {
      const typedRules: CanPidMappingRule[] = pack.rules.map((r, idx) => ({
        id: `${pack.id}-${idx}`,
        ...r,
      }));
      const sampleFrames = pack.rules
        .map((r) => r.sampleFrameHex)
        .filter((s): s is string => Boolean(s));
      expect(sampleFrames.length).toBeGreaterThanOrEqual(3);

      const decoded = decodeCustomCanFrames(sampleFrames, typedRules);
      expect(decoded.metrics.fuelRateLph).toBeGreaterThan(0);
      expect(decoded.metrics.odometerKm).toBeGreaterThan(0);
      expect(decoded.matchedRuleIds.length).toBe(pack.rules.length);
    }
  });

  it('computes sequential odometer deltas from live and simulated CAN streams', () => {
    const series = buildTelemetryDeltaSeries([
      {
        timestampLabel: '10:00:00',
        recordedAt: '2026-12-15T10:00:00Z',
        fuelRateLph: 16.5,
        odometerKm: 182129.0,
        rawFrameHex: '18FEF200#4001FFFFFFFFFFFF | 18FEC100#80D02B02FFFFFFFF',
        source: 'SIMULATOR',
      },
      {
        timestampLabel: '10:00:02',
        recordedAt: '2026-12-15T10:00:02Z',
        fuelRateLph: 19.2,
        odometerKm: 182129.25,
        rawFrameHex: '18FEF200#8001FFFFFFFFFFFF | 18FEC100#B2D02B02FFFFFFFF',
        source: 'SIMULATOR',
      },
      {
        timestampLabel: '10:00:04',
        recordedAt: '2026-12-15T10:00:04Z',
        fuelRateLph: 18.0,
        odometerKm: null, // burst without odometer frame preserves baseline
        rawFrameHex: '18FEF200#6801FFFFFFFFFFFF',
        source: 'SIMULATOR',
      },
      {
        timestampLabel: '10:00:06',
        recordedAt: '2026-12-15T10:00:06Z',
        fuelRateLph: 22.4,
        odometerKm: 182129.625,
        rawFrameHex: '18FEF200#C001FFFFFFFFFFFF | 18FEC100#FCD02B02FFFFFFFF',
        source: 'SIMULATOR',
      },
    ]);

    expect(series).toHaveLength(4);
    expect(series[0].odometerDeltaKm).toBe(0);
    expect(series[1].odometerDeltaKm).toBe(0.25);
    expect(series[2].odometerDeltaKm).toBe(0);
    expect(series[3].odometerDeltaKm).toBe(0.375);
  });
});

describe('Fleet Intelligence: Fuel Theft Reconciliation, Odometer Maintenance, Scorecards & Hardening', () => {
  it('flags stationary CAN fuel siphoning drops and unlogged tank refills while ignoring matched receipts', () => {
    const theft = evaluateCanFuelAnomaly({
      prevFuelLevelPct: 78,
      currFuelLevelPct: 54,
      prevOdometerKm: 142000,
      currOdometerKm: 142002,
      tankCapacityLitres: 250,
      matchingReceiptRecently: false,
    });
    expect(theft).not.toBeNull();
    expect(theft?.type).toBe('FUEL_THEFT_SUSPECTED');
    expect(theft?.severity).toBe('CRITICAL');
    expect(theft?.estimatedLitres).toBe(60);

    const unloggedRefill = evaluateCanFuelAnomaly({
      prevFuelLevelPct: 22,
      currFuelLevelPct: 62,
      prevOdometerKm: 142002,
      currOdometerKm: 142003,
      tankCapacityLitres: 200,
      matchingReceiptRecently: false,
    });
    expect(unloggedRefill?.type).toBe('UNLOGGED_REFILL');
    expect(unloggedRefill?.severity).toBe('WARNING');
    expect(unloggedRefill?.estimatedLitres).toBe(80);

    const matchedRefill = evaluateCanFuelAnomaly({
      prevFuelLevelPct: 22,
      currFuelLevelPct: 62,
      prevOdometerKm: 142002,
      currOdometerKm: 142003,
      tankCapacityLitres: 200,
      matchingReceiptRecently: true,
    });
    expect(matchedRefill).toBeNull();

    const normalDriving = evaluateCanFuelAnomaly({
      prevFuelLevelPct: 70,
      currFuelLevelPct: 55,
      prevOdometerKm: 142000,
      currOdometerKm: 142120,
      tankCapacityLitres: 220,
      matchingReceiptRecently: false,
    });
    expect(normalDriving).toBeNull();
  });

  it('triggers preventive maintenance work orders at odometer thresholds without duplicating open requests', () => {
    const decision = evaluateOdometerMaintenanceTriggers({
      vehicleId: 'veh-1',
      registrationNumber: 'KDK 412T',
      currentOdometerKm: 150250,
      nextServiceOdometerKm: 150000,
      activeSchedules: [
        { id: 'sched-1', serviceType: 'Oil & Filter Service', nextDueOdometerKm: 150000 },
        { id: 'sched-2', serviceType: 'Brake Pad Overhaul', nextDueOdometerKm: 165000 },
      ],
      openMaintenanceTitles: [],
    });
    expect(decision.shouldCreateVehicleWo).toBe(true);
    expect(decision.dueSchedules).toHaveLength(1);
    expect(decision.dueSchedules[0].serviceType).toBe('Oil & Filter Service');

    const deduped = evaluateOdometerMaintenanceTriggers({
      vehicleId: 'veh-1',
      registrationNumber: 'KDK 412T',
      currentOdometerKm: 150400,
      nextServiceOdometerKm: 150000,
      activeSchedules: [
        { id: 'sched-1', serviceType: 'Oil & Filter Service', nextDueOdometerKm: 150000 },
      ],
      openMaintenanceTitles: [
        decision.vehicleWoTitle,
        decision.dueSchedules[0].title,
      ],
    });
    expect(deduped.shouldCreateVehicleWo).toBe(false);
    expect(deduped.dueSchedules).toHaveLength(0);
  });

  it('computes driver eco-driving, safety, and compliance scorecards accurately', () => {
    const cards = computeDriverScorecards({
      drivers: [
        {
          id: 'd-elite',
          fullName: 'Amina Hassan',
          licenceNumber: 'DL-101',
          availabilityStatus: 'Available',
          safetyScore: 90,
          licenceExpiry: '2029-01-01',
        },
        {
          id: 'd-coach',
          fullName: 'John Otieno',
          licenceNumber: 'DL-202',
          availabilityStatus: 'Available',
          safetyScore: 90,
          licenceExpiry: '2025-01-01',
        },
      ],
      trips: [
        { driverId: 'd-elite', vehicleId: 'v1', status: 'COMPLETED', distanceTravelledKm: 420 },
        { driverId: 'd-coach', vehicleId: 'v2', status: 'COMPLETED', distanceTravelledKm: 210 },
      ],
      fuelTransactions: [
        { driverId: 'd-elite', calculatedEfficiencyKmPerL: 5.8, isAnomaly: false },
        { driverId: 'd-coach', calculatedEfficiencyKmPerL: 2.9, isAnomaly: true },
      ],
      inspections: [
        { driverId: 'd-elite', overallResult: 'PASS', hasCriticalFailure: false },
        { driverId: 'd-coach', overallResult: 'FAIL', hasCriticalFailure: true },
      ],
      incidents: [
        { driverId: 'd-coach', severity: 'CRITICAL' },
      ],
      telematicsAlerts: [
        { vehicleId: 'v2', alertType: 'OVERSPEED', status: 'ACTIVE' },
        { vehicleId: 'v2', alertType: 'EXCESSIVE_IDLE', status: 'ACTIVE' },
      ],
      todayStr: '2026-12-15',
    });

    expect(cards[0].driverId).toBe('d-elite');
    expect(cards[0].tier).toBe('ELITE');
    expect(cards[0].overallScore).toBeGreaterThanOrEqual(88);

    expect(cards[1].driverId).toBe('d-coach');
    expect(cards[1].tier).toBe('COACHING');
    expect(cards[1].overallScore).toBeLessThan(72);
  });

  it('enforces tiered sliding-window rate limits, pagination math, and composite index definitions', () => {
    const limiter = new SlidingWindowRateLimiter();
    const t0 = 1_700_000_000_000;
    for (let i = 0; i < DEFAULT_RATE_TIERS.auth.maxRequests; i++) {
      const check = limiter.check('197.232.10.5', DEFAULT_RATE_TIERS.auth, t0);
      expect(check.allowed).toBe(true);
    }
    const blocked = limiter.check('197.232.10.5', DEFAULT_RATE_TIERS.auth, t0 + 1000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);

    // Different tier does not collide with auth bucket
    const apiAllowed = limiter.check('197.232.10.5', DEFAULT_RATE_TIERS.api, t0 + 1000);
    expect(apiAllowed.allowed).toBe(true);

    // Expired windows prune cleanly
    const pruned = limiter.pruneExpired(t0 + DEFAULT_RATE_TIERS.auth.windowMs + 5000);
    expect(pruned).toBe(2);
    expect(limiter.bucketCount).toBe(0);

    // Pagination metadata & slicing
    const page2 = slicePaginatedRows(Array.from({ length: 53 }, (_, idx) => idx + 1), 2, 25);
    expect(page2.items).toHaveLength(25);
    expect(page2.items[0]).toBe(26);
    expect(page2.pagination).toEqual({ page: 2, limit: 25, total: 53, totalPages: 3 });

    const clamped = computePaginationMeta({ page: 99, limit: 25, total: 53 });
    expect(clamped.page).toBe(3);

    // Required composite performance indexes present
    expect(PERFORMANCE_INDEX_DEFINITIONS.length).toBeGreaterThanOrEqual(10);
    expect(PERFORMANCE_INDEX_DEFINITIONS.every((d) => d.ddl.includes('CREATE INDEX IF NOT EXISTS'))).toBe(true);
  });
});



