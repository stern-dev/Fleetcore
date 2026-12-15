import { describe, expect, it } from 'vitest';
import {
  COMPLIANCE_OVERRIDE_MIN_REASON_LENGTH,
  COMPLIANCE_WARNING_WINDOW_DAYS,
  buildComplianceAlertDedupKey,
  buildComplianceAnalytics,
  buildComplianceOverview,
  canReviewTransitionTo,
  classifyExpiryAlertStage,
  formatTurnaroundDuration,
  isRequirementValidForAsset,
  requiresReviewerNote,
  validateDispatchOverride,
  type ComplianceReviewRecord,
} from '../src/shared/compliance.ts';
import {
  assessCombinedDispatchCompliance,
  assessVehicleDispatchCompliance,
} from '../src/shared/fleetIntegrity.ts';
import { hasPermission } from '../src/shared/rbac.ts';
import { complianceReviews } from '../src/db/schema.ts';
import { TENANT_SCOPED_TABLES } from '../src/db/schema/rls.ts';
import { PERFORMANCE_INDEX_DEFINITIONS } from '../src/db/indexes.ts';
import { resolveEntityRoute } from '../src/lib/navigation.ts';

const NOW = new Date('2026-12-15T12:00:00Z');

describe('Compliance expiry classification & dedup keys', () => {
  it('classifies expired, today, 30-day window, valid, and missing dates accurately', () => {
    expect(COMPLIANCE_WARNING_WINDOW_DAYS).toBe(30);
    expect(classifyExpiryAlertStage('2026-12-01', NOW)).toBe('expired');
    expect(classifyExpiryAlertStage('2026-12-15', NOW)).toBe('expired');
    expect(classifyExpiryAlertStage('2026-12-16', NOW)).toBe('30d');
    expect(classifyExpiryAlertStage('2027-01-14', NOW)).toBe('30d');
    expect(classifyExpiryAlertStage('2027-01-15', NOW)).toBeNull();
    expect(classifyExpiryAlertStage(null, NOW)).toBeNull();
    expect(classifyExpiryAlertStage('', NOW)).toBeNull();
  });

  it('produces distinct stage-scoped dedup keys so 30-day warnings never suppress expired alerts', () => {
    const key30 = buildComplianceAlertDedupKey('ins', 'veh-1', '2026-12-20', '30d');
    const keyExp = buildComplianceAlertDedupKey('ins', 'veh-1', '2026-12-20', 'expired');
    expect(key30).toBe('ins_veh-1_2026-12-20_30d');
    expect(keyExp).toBe('ins_veh-1_2026-12-20_expired');
    expect(key30).not.toBe(keyExp);
  });
});

describe('Compliance overview aggregation & review rules', () => {
  const sampleReview = (overrides: Partial<ComplianceReviewRecord>): ComplianceReviewRecord => ({
    id: 'rev-1',
    assetType: 'VEHICLE',
    assetId: 'v-1',
    assetLabel: 'KDK 418M',
    assetSublabel: 'Isuzu FRR',
    requirementType: 'VEHICLE_INSURANCE',
    status: 'PENDING_REVIEW',
    previousExpiryDate: '2026-12-01',
    proposedExpiryDate: '2027-12-01',
    approvedExpiryDate: null,
    referenceNumber: 'POL-123',
    issuerName: 'Jubilee',
    submissionNotes: null,
    submittedByUserId: 1,
    submittedByEmail: 'mgr@example.com',
    submittedByRole: 'FLEET_MANAGER',
    submittedAt: '2026-12-15T10:00:00Z',
    reviewerNotes: null,
    reviewedByUserId: null,
    reviewedByEmail: null,
    reviewedAt: null,
    document: null,
    ...overrides,
  });

  it('computes summary counts, sorts by urgency, and merges latest/open reviews', () => {
    const overview = buildComplianceOverview({
      now: NOW,
      vehicles: [
        {
          id: 'v-1',
          registrationNumber: 'KDK 418M',
          make: 'Isuzu',
          model: 'FRR',
          insuranceExpiry: '2026-12-01', // expired
          ntsaInspectionExpiry: '2026-12-28', // 30d
        },
        {
          id: 'v-2',
          registrationNumber: 'KDL 902P',
          insuranceExpiry: '2027-08-01', // valid
          ntsaInspectionExpiry: null, // missing
        },
      ],
      drivers: [
        {
          id: 'd-1',
          fullName: 'Samuel Kiprop',
          licenceNumber: 'DL-KE-884120',
          licenceClass: 'BCE',
          licenceExpiry: '2026-12-20', // 30d
        },
      ],
      reviews: [
        sampleReview({ id: 'rev-old', status: 'REJECTED', submittedAt: '2026-12-10T10:00:00Z' }),
        sampleReview({ id: 'rev-new', status: 'PENDING_REVIEW', submittedAt: '2026-12-15T10:00:00Z' }),
        sampleReview({
          id: 'rev-drv',
          assetType: 'DRIVER',
          assetId: 'd-1',
          assetLabel: 'Samuel Kiprop',
          requirementType: 'DRIVER_LICENCE',
          status: 'CHANGES_REQUESTED',
          submittedAt: '2026-12-14T10:00:00Z',
        }),
      ],
    });

    expect(overview.summary).toEqual({
      totalObligations: 5,
      expiredCount: 1,
      expiringSoonCount: 2,
      pendingReviewCount: 1,
      changesRequestedCount: 1,
      validCount: 1,
      missingDateCount: 1,
    });

    expect(overview.obligations[0].expiryStatus).toBe('EXPIRED');
    expect(overview.obligations[0].latestReview?.id).toBe('rev-new');
    expect(overview.obligations[0].openReview?.id).toBe('rev-new');
    expect(overview.obligations[1].assetId).toBe('d-1'); // 5d remaining before 13d remaining
    expect(overview.obligations[2].requirementType).toBe('NTSA_INSPECTION');
    expect(overview.obligations[3].expiryStatus).toBe('NONE');
    expect(overview.obligations[4].expiryStatus).toBe('VALID');
  });

  it('enforces valid asset-requirement pairs, state transitions, and required reviewer notes', () => {
    expect(isRequirementValidForAsset('VEHICLE', 'VEHICLE_INSURANCE')).toBe(true);
    expect(isRequirementValidForAsset('VEHICLE', 'NTSA_INSPECTION')).toBe(true);
    expect(isRequirementValidForAsset('VEHICLE', 'DRIVER_LICENCE')).toBe(false);
    expect(isRequirementValidForAsset('DRIVER', 'DRIVER_LICENCE')).toBe(true);
    expect(isRequirementValidForAsset('DRIVER', 'VEHICLE_INSURANCE')).toBe(false);

    expect(canReviewTransitionTo('PENDING_REVIEW', 'APPROVED')).toBe(true);
    expect(canReviewTransitionTo('PENDING_REVIEW', 'CHANGES_REQUESTED')).toBe(true);
    expect(canReviewTransitionTo('PENDING_REVIEW', 'REJECTED')).toBe(true);
    expect(canReviewTransitionTo('APPROVED', 'REJECTED')).toBe(false);
    expect(canReviewTransitionTo('REJECTED', 'APPROVED')).toBe(false);

    expect(requiresReviewerNote('APPROVED')).toBe(false);
    expect(requiresReviewerNote('CHANGES_REQUESTED')).toBe(true);
    expect(requiresReviewerNote('REJECTED')).toBe(true);
  });
});

describe('Combined vehicle + driver dispatch compliance & override gating', () => {
  it('flags expired vehicle insurance or NTSA inspection and treats 30-day items as advisories', () => {
    const expiredVeh = assessVehicleDispatchCompliance(
      {
        registrationNumber: 'KDK 418M',
        insuranceExpiry: '2026-12-01',
        ntsaInspectionExpiry: '2026-12-25',
      },
      NOW
    );
    expect(expiredVeh.hasExpiredDocuments).toBe(true);
    expect(expiredVeh.isInsuranceExpired).toBe(true);
    expect(expiredVeh.isInspectionExpired).toBe(false);
    expect(expiredVeh.requiresOverride).toBe(true);
    expect(expiredVeh.expiredItems).toHaveLength(1);
    expect(expiredVeh.advisories).toHaveLength(1);

    const advisoryOnlyVeh = assessVehicleDispatchCompliance(
      {
        registrationNumber: 'KDL 100A',
        insuranceExpiry: '2027-01-05',
        ntsaInspectionExpiry: '2027-06-01',
      },
      NOW
    );
    expect(advisoryOnlyVeh.compliant).toBe(true);
    expect(advisoryOnlyVeh.requiresOverride).toBe(false);
    expect(advisoryOnlyVeh.advisories).toHaveLength(1);
  });

  it('merges vehicle and driver checks and requires explicit checkbox + reason for expired documents', () => {
    const combined = assessCombinedDispatchCompliance(
      { registrationNumber: 'KDK 418M', insuranceExpiry: '2026-12-01', ntsaInspectionExpiry: '2027-05-01' },
      { fullName: 'Faith Mutua', licenceExpiry: '2026-11-30', availabilityStatus: 'Available' },
      NOW
    );
    expect(combined.hasExpiredDocuments).toBe(true);
    expect(combined.requiresOverride).toBe(true);
    expect(combined.expiredItems).toHaveLength(2);

    expect(
      validateDispatchOverride({
        hasExpiredDocuments: true,
        requiresOverride: true,
      }).ok
    ).toBe(false);

    expect(
      validateDispatchOverride({
        hasExpiredDocuments: true,
        requiresOverride: true,
        complianceOverrideConfirmed: true,
        overrideReason: 'a'.repeat(COMPLIANCE_OVERRIDE_MIN_REASON_LENGTH - 1),
      }).ok
    ).toBe(false);

    expect(
      validateDispatchOverride({
        hasExpiredDocuments: true,
        requiresOverride: true,
        complianceOverrideConfirmed: true,
        overrideReason: 'Emergency yard transfer approved by GM',
      })
    ).toEqual({ ok: true });

    // Non-expired warning (e.g. driver On Leave): omit allowed, explicit false rejected
    expect(
      validateDispatchOverride({
        hasExpiredDocuments: false,
        requiresOverride: true,
      })
    ).toEqual({ ok: true });
    expect(
      validateDispatchOverride({
        hasExpiredDocuments: false,
        requiresOverride: true,
        complianceOverrideConfirmed: false,
      }).ok
    ).toBe(false);
  });
});

describe('RBAC, schema, RLS, indexes, and notification routing', () => {
  it('grants compliance:approve strictly to authorized approval roles', () => {
    expect(hasPermission('SUPER_ADMIN', 'compliance:approve')).toBe(true);
    expect(hasPermission('ORGANIZATION_OWNER', 'compliance:approve')).toBe(true);
    expect(hasPermission('FLEET_MANAGER', 'compliance:approve')).toBe(true);
    expect(hasPermission('MAINTENANCE_OFFICER', 'compliance:approve')).toBe(true);
    expect(hasPermission('DRIVER', 'compliance:approve')).toBe(false);
    expect(hasPermission('OPERATIONS_MANAGER', 'compliance:approve')).toBe(false);
    expect(hasPermission('FINANCE_OFFICER', 'compliance:approve')).toBe(false);
    expect(hasPermission('AUDITOR', 'compliance:approve')).toBe(false);
  });

  it('registers compliance_reviews in schema, tenant RLS list, and performance indexes', () => {
    expect(complianceReviews).toBeDefined();
    expect(TENANT_SCOPED_TABLES).toContain('compliance_reviews');
    const names = PERFORMANCE_INDEX_DEFINITIONS.map((d) => d.name);
    const ddls = PERFORMANCE_INDEX_DEFINITIONS.map((d) => d.ddl).join('\n');
    expect(names).toContain('compliance_reviews_org_status_idx');
    expect(names).toContain('compliance_reviews_org_asset_idx');
    expect(ddls).toContain('CREATE INDEX IF NOT EXISTS compliance_reviews_org_status_idx');
  });

  it('routes DOCUMENT and COMPLIANCE_REVIEW notifications to Compliance Hub', () => {
    expect(resolveEntityRoute('DOCUMENT', 'doc-1')).toMatchObject({
      to: '/app/compliance',
      permission: 'documents:read',
    });
    expect(resolveEntityRoute('COMPLIANCE_REVIEW', 'rev-99')).toMatchObject({
      to: '/app/compliance?tab=queue&reviewId=rev-99',
      permission: 'documents:read',
    });
    expect(resolveEntityRoute('COMPLIANCE_REVIEW')).toMatchObject({
      to: '/app/compliance?tab=queue',
    });
  });
});

describe('Compliance analytics formatting & aggregation', () => {
  it('formats turnaround durations cleanly across empty, minute, hour, and day ranges', () => {
    expect(formatTurnaroundDuration(null)).toBe('—');
    expect(formatTurnaroundDuration(undefined)).toBe('—');
    expect(formatTurnaroundDuration(-2)).toBe('—');
    expect(formatTurnaroundDuration(Number.NaN)).toBe('—');
    expect(formatTurnaroundDuration(0.5)).toBe('30 min');
    expect(formatTurnaroundDuration(1)).toBe('1 hr');
    expect(formatTurnaroundDuration(14.25)).toBe('14.3 hrs');
    expect(formatTurnaroundDuration(48)).toBe('2 days');
    expect(formatTurnaroundDuration(60)).toBe('2.5 days');
  });

  const sampleVehicles = [
    {
      id: 'v-1',
      registrationNumber: 'KDK 100A',
      category: 'Cargo Truck',
      insuranceExpiry: '2026-12-01', // expired
      ntsaInspectionExpiry: '2026-12-25', // expiringSoon
    },
    {
      id: 'v-2',
      registrationNumber: 'KDK 200B',
      category: 'Delivery Van',
      insuranceExpiry: '2027-06-01', // valid
      ntsaInspectionExpiry: '2026-12-28', // expiringSoon
    },
    {
      id: 'v-3',
      registrationNumber: 'KDK 300C',
      category: '   ', // Uncategorized
      insuranceExpiry: '2027-09-01', // valid
      ntsaInspectionExpiry: null, // notSet
    },
    {
      id: 'v-4',
      registrationNumber: 'KDK 400D',
      category: 'Cargo Truck',
      insuranceExpiry: '2027-05-01', // valid
      ntsaInspectionExpiry: '2027-05-15', // valid
    },
  ];

  const sampleDrivers = [
    { id: 'd-1', licenceExpiry: '2026-12-02' }, // expired
    { id: 'd-2', licenceExpiry: '2027-08-01' }, // valid
  ];

  const sampleReviews = [
    // Insurance (odd count = 3): 4h, 10h, 22h -> avg 12, median 10
    {
      assetType: 'VEHICLE',
      assetId: 'v-1',
      requirementType: 'VEHICLE_INSURANCE',
      status: 'APPROVED',
      submittedAt: '2026-11-10T08:00:00Z',
      reviewedAt: '2026-11-10T12:00:00Z',
    },
    {
      assetType: 'VEHICLE',
      assetId: 'v-2',
      requirementType: 'VEHICLE_INSURANCE',
      status: 'CHANGES_REQUESTED',
      submittedAt: '2026-12-01T08:00:00Z',
      reviewedAt: '2026-12-01T18:00:00Z',
    },
    {
      assetType: 'VEHICLE',
      assetId: 'v-1',
      requirementType: 'VEHICLE_INSURANCE',
      status: 'REJECTED',
      submittedAt: '2026-12-05T00:00:00Z',
      reviewedAt: '2026-12-05T22:00:00Z',
    },
    // NTSA Inspection (even count = 2): 6h, 18h -> avg 12, median 12
    {
      assetType: 'VEHICLE',
      assetId: 'v-1',
      requirementType: 'NTSA_INSPECTION',
      status: 'APPROVED',
      submittedAt: '2026-12-02T06:00:00Z',
      reviewedAt: '2026-12-02T12:00:00Z',
    },
    {
      assetType: 'VEHICLE',
      assetId: 'v-3',
      requirementType: 'NTSA_INSPECTION',
      status: 'APPROVED',
      submittedAt: '2026-12-03T00:00:00Z',
      reviewedAt: '2026-12-03T18:00:00Z',
    },
    // Driver licence (1 review): 12h
    {
      assetType: 'DRIVER',
      assetId: 'd-1',
      requirementType: 'DRIVER_LICENCE',
      status: 'APPROVED',
      submittedAt: '2026-12-04T00:00:00Z',
      reviewedAt: '2026-12-04T12:00:00Z',
    },
    // Pending review (counted in pendingCount, excluded from turnaround)
    {
      assetType: 'VEHICLE',
      assetId: 'v-1',
      requirementType: 'VEHICLE_INSURANCE',
      status: 'PENDING_REVIEW',
      submittedAt: '2026-12-14T10:00:00Z',
      reviewedAt: null,
    },
    // Inverted timestamp (ignored)
    {
      assetType: 'VEHICLE',
      assetId: 'v-2',
      requirementType: 'NTSA_INSPECTION',
      status: 'APPROVED',
      submittedAt: '2026-12-10T10:00:00Z',
      reviewedAt: '2026-12-10T08:00:00Z',
    },
  ];

  it('computes odd/even medians, averages, min/max, decision counts, and urgency-sorted risk buckets', () => {
    const result = buildComplianceAnalytics({
      vehicles: sampleVehicles,
      drivers: sampleDrivers,
      reviews: sampleReviews,
      now: NOW,
    });

    // Overall sorted: [4, 6, 10, 12, 18, 22] -> avg 12, median 11, min 4, max 22
    expect(result.turnaround).toMatchObject({
      completedCount: 6,
      pendingCount: 1,
      approvedCount: 4,
      changesRequestedCount: 1,
      rejectedCount: 1,
      avgHours: 12,
      medianHours: 11,
      minHours: 4,
      maxHours: 22,
    });

    const ins = result.turnaround.byRequirement.find((r) => r.requirementType === 'VEHICLE_INSURANCE');
    const ntsa = result.turnaround.byRequirement.find((r) => r.requirementType === 'NTSA_INSPECTION');
    const lic = result.turnaround.byRequirement.find((r) => r.requirementType === 'DRIVER_LICENCE');
    expect(ins).toMatchObject({ completedCount: 3, avgHours: 12, medianHours: 10, minHours: 4, maxHours: 22 });
    expect(ntsa).toMatchObject({ completedCount: 2, avgHours: 12, medianHours: 12, minHours: 6, maxHours: 18 });
    expect(lic).toMatchObject({ completedCount: 1, avgHours: 12, medianHours: 12 });

    // Vehicle classes sorted by expired DESC, expiringSoon DESC, total DESC, label ASC; Drivers appended last
    expect(result.expiryRiskByClass.map((b) => b.label)).toEqual([
      'Cargo Truck',
      'Delivery Van',
      'Uncategorized',
      'Drivers',
    ]);
    expect(result.expiryRiskByClass[0]).toMatchObject({
      assetCount: 2,
      expired: 1,
      expiringSoon: 1,
      compliant: 2,
      notSet: 0,
      atRiskCount: 2,
      total: 4,
    });
    expect(result.expiryRiskByClass[2]).toMatchObject({
      label: 'Uncategorized',
      compliant: 1,
      notSet: 1,
      total: 2,
    });
    expect(result.expiryRiskByClass[3]).toMatchObject({
      groupType: 'DRIVERS',
      assetCount: 2,
      expired: 1,
      compliant: 1,
      total: 2,
    });
    expect(result.summary).toEqual({
      total: 10,
      expired: 2,
      expiringSoon: 2,
      compliant: 5,
      notSet: 1,
      atRiskCount: 4,
    });
  });

  it('filters turnaround metrics by from/to dates while keeping expiry risk distribution live', () => {
    const result = buildComplianceAnalytics({
      vehicles: sampleVehicles,
      drivers: sampleDrivers,
      reviews: sampleReviews,
      filters: { from: '2026-12-01', to: '2026-12-03' },
      now: NOW,
    });

    // Only reviews on Dec 1 (10h), Dec 2 (6h), Dec 3 (18h)
    expect(result.turnaround.completedCount).toBe(3);
    expect(result.turnaround.medianHours).toBe(10);
    expect(result.turnaround.avgHours).toBe(11.33);
    // Expiry risk remains current across all 10 active obligations
    expect(result.summary.total).toBe(10);
    expect(result.expiryRiskByClass).toHaveLength(4);
  });

  it('scopes both turnaround reviews and expiry risk to a single vehicle and omits Drivers bar', () => {
    const result = buildComplianceAnalytics({
      vehicles: sampleVehicles,
      drivers: sampleDrivers,
      reviews: sampleReviews,
      filters: { vehicleId: 'v-1' },
      now: NOW,
    });

    expect(result.filters.vehicleLabel).toBe('KDK 100A');
    // v-1 reviews: 4h, 22h, 6h -> sorted [4, 6, 22], avg 10.67, median 6 + 1 pending
    expect(result.turnaround.completedCount).toBe(3);
    expect(result.turnaround.pendingCount).toBe(1);
    expect(result.turnaround.medianHours).toBe(6);
    expect(result.expiryRiskByClass).toHaveLength(1);
    expect(result.expiryRiskByClass[0]).toMatchObject({
      label: 'Cargo Truck',
      assetCount: 1,
      expired: 1,
      expiringSoon: 1,
      total: 2,
    });
    expect(result.summary.total).toBe(2);
  });
});

