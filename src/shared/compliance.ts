import {
  evaluateDocumentExpiry,
  type DocumentEntityType,
  type DocumentExpiryStatus,
} from './documents.ts';

export const COMPLIANCE_ASSET_TYPES = ['VEHICLE', 'DRIVER'] as const;
export type ComplianceAssetType = (typeof COMPLIANCE_ASSET_TYPES)[number];

export const COMPLIANCE_REQUIREMENT_TYPES = [
  'VEHICLE_INSURANCE',
  'NTSA_INSPECTION',
  'DRIVER_LICENCE',
] as const;
export type ComplianceRequirementType = (typeof COMPLIANCE_REQUIREMENT_TYPES)[number];

export const COMPLIANCE_REVIEW_STATUSES = [
  'PENDING_REVIEW',
  'APPROVED',
  'CHANGES_REQUESTED',
  'REJECTED',
] as const;
export type ComplianceReviewStatus = (typeof COMPLIANCE_REVIEW_STATUSES)[number];

export const COMPLIANCE_DECISIONS = [
  'APPROVED',
  'CHANGES_REQUESTED',
  'REJECTED',
] as const;
export type ComplianceDecision = (typeof COMPLIANCE_DECISIONS)[number];

export const COMPLIANCE_WARNING_WINDOW_DAYS = 30;
export const COMPLIANCE_OVERRIDE_MIN_REASON_LENGTH = 5;

export type ComplianceAlertStage = '30d' | 'expired';

export interface ComplianceRequirementMeta {
  type: ComplianceRequirementType;
  label: string;
  shortLabel: string;
  assetType: ComplianceAssetType;
  documentEntityType: DocumentEntityType;
  referenceLabel: string;
  referencePlaceholder: string;
  supportsIssuer: boolean;
  issuerLabel: string;
  issuerPlaceholder: string;
}

export const COMPLIANCE_REQUIREMENT_META: Record<ComplianceRequirementType, ComplianceRequirementMeta> = {
  VEHICLE_INSURANCE: {
    type: 'VEHICLE_INSURANCE',
    label: 'Vehicle Insurance',
    shortLabel: 'Insurance',
    assetType: 'VEHICLE',
    documentEntityType: 'INSURANCE',
    referenceLabel: 'Policy Number',
    referencePlaceholder: 'e.g. POL-KE-2026-88412',
    supportsIssuer: true,
    issuerLabel: 'Insurance Provider',
    issuerPlaceholder: 'e.g. Jubilee / APA / Britam',
  },
  NTSA_INSPECTION: {
    type: 'NTSA_INSPECTION',
    label: 'NTSA Inspection Certificate',
    shortLabel: 'NTSA Inspection',
    assetType: 'VEHICLE',
    documentEntityType: 'VEHICLE',
    referenceLabel: 'Certificate Number',
    referencePlaceholder: 'e.g. NTSA-MV-449201',
    supportsIssuer: false,
    issuerLabel: '',
    issuerPlaceholder: '',
  },
  DRIVER_LICENCE: {
    type: 'DRIVER_LICENCE',
    label: 'Driving Licence',
    shortLabel: 'Driving Licence',
    assetType: 'DRIVER',
    documentEntityType: 'DRIVER',
    referenceLabel: 'Licence Number',
    referencePlaceholder: 'e.g. DL-KE-884120',
    supportsIssuer: false,
    issuerLabel: '',
    issuerPlaceholder: '',
  },
};

export function getRequirementMeta(type: ComplianceRequirementType): ComplianceRequirementMeta {
  return COMPLIANCE_REQUIREMENT_META[type];
}

export function isRequirementValidForAsset(
  assetType: ComplianceAssetType,
  requirementType: ComplianceRequirementType,
): boolean {
  return COMPLIANCE_REQUIREMENT_META[requirementType]?.assetType === assetType;
}

export function classifyExpiryAlertStage(
  expiryDate: string | null | undefined,
  now: Date = new Date(),
  warningWindowDays: number = COMPLIANCE_WARNING_WINDOW_DAYS,
): ComplianceAlertStage | null {
  const evaluation = evaluateDocumentExpiry(expiryDate, now, warningWindowDays);
  if (evaluation.status === 'EXPIRED') return 'expired';
  if (evaluation.status === 'EXPIRING_SOON') return '30d';
  return null;
}

export function buildComplianceAlertDedupKey(
  prefix: string,
  entityId: string,
  expiryDate: string,
  stage: ComplianceAlertStage,
): string {
  return `${prefix}_${entityId}_${expiryDate}_${stage}`;
}

export function canReviewTransitionTo(
  currentStatus: string,
  decision: ComplianceDecision,
): boolean {
  if (currentStatus !== 'PENDING_REVIEW') return false;
  return (COMPLIANCE_DECISIONS as readonly string[]).includes(decision);
}

export function requiresReviewerNote(decision: ComplianceDecision): boolean {
  return decision === 'CHANGES_REQUESTED' || decision === 'REJECTED';
}

export function validateDispatchOverride(input: {
  hasExpiredDocuments: boolean;
  requiresOverride: boolean;
  complianceOverrideConfirmed?: boolean;
  overrideReason?: string | null;
}): { ok: true } | { ok: false; error: string } {
  if (!input.requiresOverride) {
    return { ok: true };
  }

  if (input.hasExpiredDocuments) {
    if (input.complianceOverrideConfirmed !== true) {
      return {
        ok: false,
        error: 'Dispatch override confirmation is required when a vehicle or driver has an expired compliance document.',
      };
    }
    const trimmed = (input.overrideReason || '').trim();
    if (trimmed.length < COMPLIANCE_OVERRIDE_MIN_REASON_LENGTH) {
      return {
        ok: false,
        error: `Provide an override reason of at least ${COMPLIANCE_OVERRIDE_MIN_REASON_LENGTH} characters for the audit log.`,
      };
    }
    return { ok: true };
  }

  if (input.complianceOverrideConfirmed === false) {
    return {
      ok: false,
      error: 'Manager override confirmation is required to dispatch a non-available driver.',
    };
  }

  return { ok: true };
}

export interface ComplianceAttachedDocument {
  id: string;
  title: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  expiryDate: string | null;
  createdAt: string;
}

export interface ComplianceReviewRecord {
  id: string;
  assetType: ComplianceAssetType;
  assetId: string;
  assetLabel: string;
  assetSublabel: string | null;
  requirementType: ComplianceRequirementType;
  status: ComplianceReviewStatus;
  previousExpiryDate: string | null;
  proposedExpiryDate: string;
  approvedExpiryDate: string | null;
  referenceNumber: string | null;
  issuerName: string | null;
  submissionNotes: string | null;
  submittedByUserId: number | null;
  submittedByEmail: string | null;
  submittedByRole: string | null;
  submittedAt: string;
  reviewerNotes: string | null;
  reviewedByUserId: number | null;
  reviewedByEmail: string | null;
  reviewedAt: string | null;
  document: ComplianceAttachedDocument | null;
}

export interface ComplianceObligationItem {
  key: string;
  assetType: ComplianceAssetType;
  assetId: string;
  assetLabel: string;
  assetSublabel: string | null;
  assetStatus: string | null;
  requirementType: ComplianceRequirementType;
  requirementLabel: string;
  currentExpiryDate: string | null;
  currentReference: string | null;
  currentIssuer: string | null;
  expiryStatus: DocumentExpiryStatus;
  expiryLabel: string;
  daysRemaining: number | null;
  latestReview: ComplianceReviewRecord | null;
  openReview: ComplianceReviewRecord | null;
}

export interface ComplianceOverviewSummary {
  totalObligations: number;
  expiredCount: number;
  expiringSoonCount: number;
  pendingReviewCount: number;
  changesRequestedCount: number;
  validCount: number;
  missingDateCount: number;
}

export interface ComplianceOverviewResponse {
  summary: ComplianceOverviewSummary;
  obligations: ComplianceObligationItem[];
  reviews: ComplianceReviewRecord[];
  generatedAt: string;
}

const EXPIRY_URGENCY_RANK: Record<DocumentExpiryStatus, number> = {
  EXPIRED: 0,
  EXPIRING_SOON: 1,
  NONE: 2,
  VALID: 3,
};

export function buildComplianceObligationKey(
  assetType: ComplianceAssetType,
  assetId: string,
  requirementType: ComplianceRequirementType,
): string {
  return `${assetType}:${assetId}:${requirementType}`;
}

export function buildComplianceOverview(params: {
  vehicles: Array<{
    id: string;
    registrationNumber: string;
    make?: string | null;
    model?: string | null;
    status?: string | null;
    insuranceProvider?: string | null;
    insurancePolicyNo?: string | null;
    insuranceExpiry?: string | null;
    ntsaInspectionExpiry?: string | null;
  }>;
  drivers: Array<{
    id: string;
    fullName: string;
    licenceNumber?: string | null;
    licenceClass?: string | null;
    licenceExpiry?: string | null;
    availabilityStatus?: string | null;
  }>;
  reviews: ComplianceReviewRecord[];
  now?: Date;
}): ComplianceOverviewResponse {
  const now = params.now || new Date();

  const sortedReviews = [...params.reviews].sort(
    (a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime(),
  );

  const latestByKey = new Map<string, ComplianceReviewRecord>();
  const openByKey = new Map<string, ComplianceReviewRecord>();
  let pendingReviewCount = 0;
  let changesRequestedCount = 0;

  for (const rev of sortedReviews) {
    const key = buildComplianceObligationKey(rev.assetType, rev.assetId, rev.requirementType);
    if (!latestByKey.has(key)) {
      latestByKey.set(key, rev);
    }
    if ((rev.status === 'PENDING_REVIEW' || rev.status === 'CHANGES_REQUESTED') && !openByKey.has(key)) {
      openByKey.set(key, rev);
    }
    if (rev.status === 'PENDING_REVIEW') pendingReviewCount += 1;
    if (rev.status === 'CHANGES_REQUESTED') changesRequestedCount += 1;
  }

  const obligations: ComplianceObligationItem[] = [];

  for (const v of params.vehicles) {
    const sublabel = [v.make, v.model].filter(Boolean).join(' ') || null;

    const insEval = evaluateDocumentExpiry(v.insuranceExpiry, now, COMPLIANCE_WARNING_WINDOW_DAYS);
    const insKey = buildComplianceObligationKey('VEHICLE', v.id, 'VEHICLE_INSURANCE');
    obligations.push({
      key: insKey,
      assetType: 'VEHICLE',
      assetId: v.id,
      assetLabel: v.registrationNumber,
      assetSublabel: sublabel,
      assetStatus: v.status || null,
      requirementType: 'VEHICLE_INSURANCE',
      requirementLabel: COMPLIANCE_REQUIREMENT_META.VEHICLE_INSURANCE.label,
      currentExpiryDate: v.insuranceExpiry || null,
      currentReference: v.insurancePolicyNo || null,
      currentIssuer: v.insuranceProvider || null,
      expiryStatus: insEval.status,
      expiryLabel: v.insuranceExpiry ? insEval.label : 'Not set',
      daysRemaining: insEval.daysRemaining,
      latestReview: latestByKey.get(insKey) || null,
      openReview: openByKey.get(insKey) || null,
    });

    const ntsaEval = evaluateDocumentExpiry(v.ntsaInspectionExpiry, now, COMPLIANCE_WARNING_WINDOW_DAYS);
    const ntsaKey = buildComplianceObligationKey('VEHICLE', v.id, 'NTSA_INSPECTION');
    obligations.push({
      key: ntsaKey,
      assetType: 'VEHICLE',
      assetId: v.id,
      assetLabel: v.registrationNumber,
      assetSublabel: sublabel,
      assetStatus: v.status || null,
      requirementType: 'NTSA_INSPECTION',
      requirementLabel: COMPLIANCE_REQUIREMENT_META.NTSA_INSPECTION.label,
      currentExpiryDate: v.ntsaInspectionExpiry || null,
      currentReference: null,
      currentIssuer: 'NTSA',
      expiryStatus: ntsaEval.status,
      expiryLabel: v.ntsaInspectionExpiry ? ntsaEval.label : 'Not set',
      daysRemaining: ntsaEval.daysRemaining,
      latestReview: latestByKey.get(ntsaKey) || null,
      openReview: openByKey.get(ntsaKey) || null,
    });
  }

  for (const d of params.drivers) {
    const licEval = evaluateDocumentExpiry(d.licenceExpiry, now, COMPLIANCE_WARNING_WINDOW_DAYS);
    const licKey = buildComplianceObligationKey('DRIVER', d.id, 'DRIVER_LICENCE');
    const sublabel = d.licenceNumber
      ? `${d.licenceNumber}${d.licenceClass ? ` · Class ${d.licenceClass}` : ''}`
      : null;
    obligations.push({
      key: licKey,
      assetType: 'DRIVER',
      assetId: d.id,
      assetLabel: d.fullName,
      assetSublabel: sublabel,
      assetStatus: d.availabilityStatus || null,
      requirementType: 'DRIVER_LICENCE',
      requirementLabel: COMPLIANCE_REQUIREMENT_META.DRIVER_LICENCE.label,
      currentExpiryDate: d.licenceExpiry || null,
      currentReference: d.licenceNumber || null,
      currentIssuer: 'NTSA',
      expiryStatus: licEval.status,
      expiryLabel: d.licenceExpiry ? licEval.label : 'Not set',
      daysRemaining: licEval.daysRemaining,
      latestReview: latestByKey.get(licKey) || null,
      openReview: openByKey.get(licKey) || null,
    });
  }

  obligations.sort((a, b) => {
    const rankDiff = EXPIRY_URGENCY_RANK[a.expiryStatus] - EXPIRY_URGENCY_RANK[b.expiryStatus];
    if (rankDiff !== 0) return rankDiff;
    const aDays = a.daysRemaining ?? Number.MAX_SAFE_INTEGER;
    const bDays = b.daysRemaining ?? Number.MAX_SAFE_INTEGER;
    if (aDays !== bDays) return aDays - bDays;
    return a.assetLabel.localeCompare(b.assetLabel) || a.requirementLabel.localeCompare(b.requirementLabel);
  });

  let expiredCount = 0;
  let expiringSoonCount = 0;
  let validCount = 0;
  let missingDateCount = 0;
  for (const item of obligations) {
    if (item.expiryStatus === 'EXPIRED') expiredCount += 1;
    else if (item.expiryStatus === 'EXPIRING_SOON') expiringSoonCount += 1;
    else if (item.expiryStatus === 'VALID') validCount += 1;
    else missingDateCount += 1;
  }

  return {
    summary: {
      totalObligations: obligations.length,
      expiredCount,
      expiringSoonCount,
      pendingReviewCount,
      changesRequestedCount,
      validCount,
      missingDateCount,
    },
    obligations,
    reviews: sortedReviews,
    generatedAt: now.toISOString(),
  };
}
