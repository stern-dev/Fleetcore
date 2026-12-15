import { Router } from 'express';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import { complianceReviews, documents, drivers, vehicles } from '../../db/schema.ts';
import {
  type AuthRequest,
  requireAuth,
  requireOrgContext,
  requirePermission,
} from '../auth.ts';
import { createNotificationIfNew, recordAuditLog } from '../audit.ts';
import { broadcastToOrganization } from '../ws.ts';
import { ensureDemoComplianceReviewsSeeded } from '../seed.ts';
import { hasPermission } from '../../shared/rbac.ts';
import {
  evaluateDocumentExpiry,
  isIsoDateString,
  isSafeDocumentMime,
  normalizeDocumentMime,
} from '../../shared/documents.ts';
import {
  COMPLIANCE_ASSET_TYPES,
  COMPLIANCE_DECISIONS,
  COMPLIANCE_REQUIREMENT_TYPES,
  COMPLIANCE_WARNING_WINDOW_DAYS,
  buildComplianceAnalytics,
  buildComplianceOverview,
  canReviewTransitionTo,
  getRequirementMeta,
  isRequirementValidForAsset,
  requiresReviewerNote,
  type ComplianceAssetType,
  type ComplianceAttachedDocument,
  type ComplianceRequirementType,
  type ComplianceReviewRecord,
  type ComplianceReviewStatus,
} from '../../shared/compliance.ts';

export const complianceRouter = Router();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;

function isUuid(value: string | undefined | null): value is string {
  return Boolean(value && UUID_RE.test(value.trim()));
}

const uploadedFileSchema = z.object({
  fileName: z.string().trim().min(3, 'File name is required').max(160),
  mimeType: z.string().min(1).max(120),
  dataBase64: z.string().min(1, 'Attached document is required').max(3_000_000, 'File exceeds 2 MB limit'),
});

const submitRenewalSchema = z.object({
  assetType: z.enum(COMPLIANCE_ASSET_TYPES),
  assetId: z.string().uuid(),
  requirementType: z.enum(COMPLIANCE_REQUIREMENT_TYPES),
  proposedExpiryDate: z.string().trim().refine(isIsoDateString, 'Expiry date must be a valid YYYY-MM-DD date'),
  referenceNumber: z.string().trim().max(80).optional().nullable(),
  issuerName: z.string().trim().max(120).optional().nullable(),
  submissionNotes: z.string().trim().max(500).optional().nullable(),
  file: uploadedFileSchema,
});

const myLicenceRenewalSchema = z.object({
  proposedExpiryDate: z.string().trim().refine(isIsoDateString, 'Expiry date must be a valid YYYY-MM-DD date'),
  licenceNumber: z.string().trim().max(80).optional().nullable(),
  submissionNotes: z.string().trim().max(500).optional().nullable(),
  file: uploadedFileSchema,
});

const reviewDecisionSchema = z.object({
  decision: z.enum(COMPLIANCE_DECISIONS),
  approvedExpiryDate: z.string().trim().optional().nullable(),
  referenceNumber: z.string().trim().max(80).optional().nullable(),
  issuerName: z.string().trim().max(120).optional().nullable(),
  reviewerNotes: z.string().trim().max(500).optional().nullable(),
});

function validateUploadedFile(file: z.infer<typeof uploadedFileSchema>):
  | { ok: true; normalizedMime: string; cleanBase64: string; byteSize: number; safeFileName: string }
  | { ok: false; error: string } {
  const normalizedMime = normalizeDocumentMime(file.mimeType);
  if (!isSafeDocumentMime(normalizedMime)) {
    return {
      ok: false,
      error: 'Unsupported file type. Allowed: PDF, JPG, PNG, WEBP, CSV, TXT.',
    };
  }
  const cleanBase64 = file.dataBase64.replace(/^data:[^;]+;base64,/, '');
  const byteSize = Buffer.from(cleanBase64, 'base64').length;
  if (byteSize === 0) {
    return { ok: false, error: 'Uploaded file appears to be empty.' };
  }
  if (byteSize > MAX_DOCUMENT_BYTES) {
    return { ok: false, error: 'File exceeds maximum allowed size of 2 MB.' };
  }
  const safeFileName = file.fileName.replace(/[\r\n"]/g, '').trim();
  return { ok: true, normalizedMime, cleanBase64, byteSize, safeFileName };
}

async function resolveDriverForUser(orgId: string, userId: number, email?: string | null) {
  const [byUser] = await db
    .select({
      id: drivers.id,
      fullName: drivers.fullName,
      email: drivers.email,
      phone: drivers.phone,
      licenceNumber: drivers.licenceNumber,
      licenceClass: drivers.licenceClass,
      licenceExpiry: drivers.licenceExpiry,
      availabilityStatus: drivers.availabilityStatus,
      userId: drivers.userId,
    })
    .from(drivers)
    .where(and(eq(drivers.organizationId, orgId), eq(drivers.userId, userId)))
    .limit(1);

  if (byUser) return byUser;

  const cleanEmail = (email || '').trim().toLowerCase();
  if (!cleanEmail) return null;

  const [byEmail] = await db
    .select({
      id: drivers.id,
      fullName: drivers.fullName,
      email: drivers.email,
      phone: drivers.phone,
      licenceNumber: drivers.licenceNumber,
      licenceClass: drivers.licenceClass,
      licenceExpiry: drivers.licenceExpiry,
      availabilityStatus: drivers.availabilityStatus,
      userId: drivers.userId,
    })
    .from(drivers)
    .where(
      and(
        eq(drivers.organizationId, orgId),
        isNull(drivers.userId),
        sql`lower(${drivers.email}) = ${cleanEmail}`
      )
    )
    .limit(1);

  return byEmail || null;
}

async function hydrateReviews(
  orgId: string,
  rows: Array<typeof complianceReviews.$inferSelect>,
  assetLabels?: Map<string, { label: string; sublabel: string | null }>
): Promise<ComplianceReviewRecord[]> {
  if (rows.length === 0) return [];

  const docIds = Array.from(
    new Set(rows.map((r) => r.documentId).filter((id): id is string => Boolean(id)))
  );
  const docMap = new Map<string, ComplianceAttachedDocument>();

  if (docIds.length > 0) {
    const docRows = await db
      .select({
        id: documents.id,
        title: documents.title,
        fileName: documents.fileName,
        mimeType: documents.mimeType,
        fileSizeBytes: documents.fileSizeBytes,
        expiryDate: documents.expiryDate,
        createdAt: documents.createdAt,
      })
      .from(documents)
      .where(and(eq(documents.organizationId, orgId), inArray(documents.id, docIds)));

    for (const doc of docRows) {
      docMap.set(doc.id, {
        id: doc.id,
        title: doc.title,
        fileName: doc.fileName,
        mimeType: doc.mimeType,
        fileSizeBytes: doc.fileSizeBytes,
        expiryDate: doc.expiryDate,
        createdAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : String(doc.createdAt),
      });
    }
  }

  return rows.map((row) => {
    const assetType = row.assetType as ComplianceAssetType;
    const requirementType = row.requirementType as ComplianceRequirementType;
    const meta = assetLabels?.get(`${assetType}:${row.assetId}`);
    return {
      id: row.id,
      assetType,
      assetId: row.assetId,
      assetLabel: meta?.label || `${assetType === 'VEHICLE' ? 'Vehicle' : 'Driver'} ${row.assetId.slice(0, 8)}`,
      assetSublabel: meta?.sublabel ?? null,
      requirementType,
      status: row.status as ComplianceReviewStatus,
      previousExpiryDate: row.previousExpiryDate,
      proposedExpiryDate: row.proposedExpiryDate,
      approvedExpiryDate: row.approvedExpiryDate,
      referenceNumber: row.referenceNumber,
      issuerName: row.issuerName,
      submissionNotes: row.submissionNotes,
      submittedByUserId: row.submittedByUserId,
      submittedByEmail: row.submittedByEmail,
      submittedByRole: row.submittedByRole,
      submittedAt: row.submittedAt instanceof Date ? row.submittedAt.toISOString() : String(row.submittedAt),
      reviewerNotes: row.reviewerNotes,
      reviewedByUserId: row.reviewedByUserId,
      reviewedByEmail: row.reviewedByEmail,
      reviewedAt: row.reviewedAt
        ? row.reviewedAt instanceof Date
          ? row.reviewedAt.toISOString()
          : String(row.reviewedAt)
        : null,
      document: row.documentId ? docMap.get(row.documentId) ?? null : null,
    };
  });
}

function canReadStaffCompliance(req: AuthRequest): boolean {
  const ctx = req.orgContext;
  if (!ctx || ctx.role === 'DRIVER') return false;
  return (
    hasPermission(ctx.role, 'documents:read', ctx.customPermissions) ||
    hasPermission(ctx.role, 'vehicles:read', ctx.customPermissions) ||
    hasPermission(ctx.role, 'drivers:read', ctx.customPermissions)
  );
}

// GET /compliance/overview — Organization-wide compliance register, summary, and review queue
complianceRouter.get(
  '/compliance/overview',
  requireAuth,
  requireOrgContext,
  async (req: AuthRequest, res) => {
    if (req.orgContext!.role === 'DRIVER') {
      return res.status(403).json({
        error: 'Drivers can only access their own driving licence compliance via the Driver Portal.',
        code: 'FORBIDDEN',
      });
    }
    if (!canReadStaffCompliance(req)) {
      return res.status(403).json({
        error: 'Forbidden: Missing permission to view fleet compliance records.',
        code: 'FORBIDDEN',
      });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const [allVehicles, allDrivers, reviewRows] = await Promise.all([
        db
          .select({
            id: vehicles.id,
            registrationNumber: vehicles.registrationNumber,
            make: vehicles.make,
            model: vehicles.model,
            status: vehicles.status,
            isArchived: vehicles.isArchived,
            insuranceProvider: vehicles.insuranceProvider,
            insurancePolicyNo: vehicles.insurancePolicyNo,
            insuranceExpiry: vehicles.insuranceExpiry,
            ntsaInspectionExpiry: vehicles.ntsaInspectionExpiry,
          })
          .from(vehicles)
          .where(eq(vehicles.organizationId, orgId)),
        db
          .select({
            id: drivers.id,
            fullName: drivers.fullName,
            licenceNumber: drivers.licenceNumber,
            licenceClass: drivers.licenceClass,
            licenceExpiry: drivers.licenceExpiry,
            availabilityStatus: drivers.availabilityStatus,
          })
          .from(drivers)
          .where(eq(drivers.organizationId, orgId)),
        db
          .select()
          .from(complianceReviews)
          .where(eq(complianceReviews.organizationId, orgId))
          .orderBy(desc(complianceReviews.submittedAt)),
      ]);

      const labels = new Map<string, { label: string; sublabel: string | null }>();
      for (const v of allVehicles) {
        const sub = [v.make, v.model].filter(Boolean).join(' ') || null;
        labels.set(`VEHICLE:${v.id}`, {
          label: v.isArchived ? `${v.registrationNumber} (Archived)` : v.registrationNumber,
          sublabel: sub,
        });
      }
      for (const d of allDrivers) {
        labels.set(`DRIVER:${d.id}`, {
          label: d.fullName,
          sublabel: d.licenceNumber ? `${d.licenceNumber} · Class ${d.licenceClass}` : null,
        });
      }

      const hydratedReviews = await hydrateReviews(orgId, reviewRows, labels);
      const activeVehicles = allVehicles.filter((v) => !v.isArchived);
      const overview = buildComplianceOverview({
        vehicles: activeVehicles,
        drivers: allDrivers,
        reviews: hydratedReviews,
      });

      res.json(overview);
    } catch (error) {
      console.error('Load compliance overview failed:', error);
      res.status(500).json({ error: 'Unable to load compliance overview', code: 'INTERNAL_ERROR' });
    }
  }
);

// GET /compliance/asset/:assetType/:assetId — Scoped obligations and review history for one vehicle or driver
complianceRouter.get(
  '/compliance/asset/:assetType/:assetId',
  requireAuth,
  requireOrgContext,
  async (req: AuthRequest, res) => {
    const assetType = String(req.params.assetType || '').toUpperCase() as ComplianceAssetType;
    const assetId = req.params.assetId;
    if (!(COMPLIANCE_ASSET_TYPES as readonly string[]).includes(assetType) || !isUuid(assetId)) {
      return res.status(400).json({ error: 'Invalid asset type or identifier', code: 'VALIDATION_ERROR' });
    }

    const orgId = req.orgContext!.organizationId;
    const { role, customPermissions } = req.orgContext!;

    try {
      if (assetType === 'VEHICLE') {
        if (
          role === 'DRIVER' ||
          !(
            hasPermission(role, 'vehicles:read', customPermissions) ||
            hasPermission(role, 'documents:read', customPermissions)
          )
        ) {
          return res.status(403).json({ error: 'Forbidden: Cannot view vehicle compliance records.', code: 'FORBIDDEN' });
        }

        const [veh] = await db
          .select({
            id: vehicles.id,
            registrationNumber: vehicles.registrationNumber,
            make: vehicles.make,
            model: vehicles.model,
            status: vehicles.status,
            insuranceProvider: vehicles.insuranceProvider,
            insurancePolicyNo: vehicles.insurancePolicyNo,
            insuranceExpiry: vehicles.insuranceExpiry,
            ntsaInspectionExpiry: vehicles.ntsaInspectionExpiry,
          })
          .from(vehicles)
          .where(and(eq(vehicles.id, assetId), eq(vehicles.organizationId, orgId)))
          .limit(1);

        if (!veh) {
          return res.status(404).json({ error: 'Vehicle not found', code: 'NOT_FOUND' });
        }

        const reviewRows = await db
          .select()
          .from(complianceReviews)
          .where(
            and(
              eq(complianceReviews.organizationId, orgId),
              eq(complianceReviews.assetType, 'VEHICLE'),
              eq(complianceReviews.assetId, assetId)
            )
          )
          .orderBy(desc(complianceReviews.submittedAt));

        const labels = new Map<string, { label: string; sublabel: string | null }>([
          [
            `VEHICLE:${veh.id}`,
            { label: veh.registrationNumber, sublabel: [veh.make, veh.model].filter(Boolean).join(' ') || null },
          ],
        ]);
        const reviews = await hydrateReviews(orgId, reviewRows, labels);
        return res.json(buildComplianceOverview({ vehicles: [veh], drivers: [], reviews }));
      }

      // DRIVER asset
      if (role === 'DRIVER') {
        const own = await resolveDriverForUser(orgId, req.authUser!.id, req.authUser!.email);
        if (!own || own.id !== assetId) {
          return res.status(403).json({ error: 'Forbidden: You may only view your own licence compliance.', code: 'FORBIDDEN' });
        }
      } else if (
        !(
          hasPermission(role, 'drivers:read', customPermissions) ||
          hasPermission(role, 'documents:read', customPermissions)
        )
      ) {
        return res.status(403).json({ error: 'Forbidden: Cannot view driver compliance records.', code: 'FORBIDDEN' });
      }

      const [drv] = await db
        .select({
          id: drivers.id,
          fullName: drivers.fullName,
          licenceNumber: drivers.licenceNumber,
          licenceClass: drivers.licenceClass,
          licenceExpiry: drivers.licenceExpiry,
          availabilityStatus: drivers.availabilityStatus,
        })
        .from(drivers)
        .where(and(eq(drivers.id, assetId), eq(drivers.organizationId, orgId)))
        .limit(1);

      if (!drv) {
        return res.status(404).json({ error: 'Driver not found', code: 'NOT_FOUND' });
      }

      const reviewRows = await db
        .select()
        .from(complianceReviews)
        .where(
          and(
            eq(complianceReviews.organizationId, orgId),
            eq(complianceReviews.assetType, 'DRIVER'),
            eq(complianceReviews.assetId, assetId)
          )
        )
        .orderBy(desc(complianceReviews.submittedAt));

      const labels = new Map<string, { label: string; sublabel: string | null }>([
        [
          `DRIVER:${drv.id}`,
          {
            label: drv.fullName,
            sublabel: drv.licenceNumber ? `${drv.licenceNumber} · Class ${drv.licenceClass}` : null,
          },
        ],
      ]);
      const reviews = await hydrateReviews(orgId, reviewRows, labels);
      return res.json(buildComplianceOverview({ vehicles: [], drivers: [drv], reviews }));
    } catch (error) {
      console.error('Load asset compliance failed:', error);
      res.status(500).json({ error: 'Unable to load asset compliance records', code: 'INTERNAL_ERROR' });
    }
  }
);

// POST /compliance/reviews — Staff submits a renewal document for review
complianceRouter.post(
  '/compliance/reviews',
  requireAuth,
  requireOrgContext,
  requirePermission('documents:write'),
  async (req: AuthRequest, res) => {
    if (req.orgContext!.role === 'DRIVER') {
      return res.status(403).json({
        error: 'Drivers must submit renewed driving licences through the Driver Portal self-service upload.',
        code: 'FORBIDDEN',
      });
    }

    const parsed = submitRenewalSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid renewal submission payload',
        code: 'VALIDATION_ERROR',
      });
    }

    const d = parsed.data;
    if (!isRequirementValidForAsset(d.assetType, d.requirementType)) {
      return res.status(400).json({
        error: 'Selected compliance requirement does not apply to the chosen asset type.',
        code: 'VALIDATION_ERROR',
      });
    }

    const fileCheck = validateUploadedFile(d.file);
    if (!fileCheck.ok) {
      return res.status(400).json({ error: fileCheck.error, code: 'VALIDATION_ERROR' });
    }

    const orgId = req.orgContext!.organizationId;
    const meta = getRequirementMeta(d.requirementType);

    try {
      const created = await db.transaction(async (tx) => {
        let assetLabel = '';
        let assetSublabel: string | null = null;
        let previousExpiryDate: string | null = null;

        if (d.assetType === 'VEHICLE') {
          const [veh] = await tx
            .select({
              id: vehicles.id,
              registrationNumber: vehicles.registrationNumber,
              make: vehicles.make,
              model: vehicles.model,
              insuranceExpiry: vehicles.insuranceExpiry,
              ntsaInspectionExpiry: vehicles.ntsaInspectionExpiry,
            })
            .from(vehicles)
            .where(
              and(
                eq(vehicles.id, d.assetId),
                eq(vehicles.organizationId, orgId),
                eq(vehicles.isArchived, false)
              )
            )
            .limit(1);

          if (!veh) throw new Error('NOT_FOUND:Vehicle not found or archived.');
          assetLabel = veh.registrationNumber;
          assetSublabel = [veh.make, veh.model].filter(Boolean).join(' ') || null;
          previousExpiryDate =
            d.requirementType === 'VEHICLE_INSURANCE'
              ? veh.insuranceExpiry || null
              : veh.ntsaInspectionExpiry || null;
        } else {
          const [drv] = await tx
            .select({
              id: drivers.id,
              fullName: drivers.fullName,
              licenceNumber: drivers.licenceNumber,
              licenceClass: drivers.licenceClass,
              licenceExpiry: drivers.licenceExpiry,
            })
            .from(drivers)
            .where(and(eq(drivers.id, d.assetId), eq(drivers.organizationId, orgId)))
            .limit(1);

          if (!drv) throw new Error('NOT_FOUND:Driver not found.');
          assetLabel = drv.fullName;
          assetSublabel = drv.licenceNumber ? `${drv.licenceNumber} · Class ${drv.licenceClass}` : null;
          previousExpiryDate = drv.licenceExpiry || null;
        }

        const [doc] = await tx
          .insert(documents)
          .values({
            organizationId: orgId,
            entityType: meta.documentEntityType,
            entityId: d.assetId,
            title: `${meta.label} Renewal — ${assetLabel}`.slice(0, 120),
            fileName: fileCheck.safeFileName,
            mimeType: fileCheck.normalizedMime,
            fileSizeBytes: fileCheck.byteSize,
            storageKey: `org/${orgId}/compliance/${Date.now()}_${fileCheck.safeFileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`,
            dataBase64: fileCheck.cleanBase64,
            expiryDate: d.proposedExpiryDate,
            uploadedByUserId: req.authUser!.id,
          })
          .returning();

        const [reviewRow] = await tx
          .insert(complianceReviews)
          .values({
            organizationId: orgId,
            assetType: d.assetType,
            assetId: d.assetId,
            requirementType: d.requirementType,
            documentId: doc.id,
            status: 'PENDING_REVIEW',
            previousExpiryDate,
            proposedExpiryDate: d.proposedExpiryDate,
            referenceNumber: d.referenceNumber?.trim() || null,
            issuerName: meta.supportsIssuer ? d.issuerName?.trim() || null : null,
            submissionNotes: d.submissionNotes?.trim() || null,
            submittedByUserId: req.authUser!.id,
            submittedByEmail: req.authUser!.email,
            submittedByRole: req.orgContext!.role,
          })
          .returning();

        return { reviewRow, assetLabel, assetSublabel };
      });

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'COMPLIANCE_RENEWAL_SUBMITTED',
        entityType: 'COMPLIANCE_REVIEW',
        entityId: created.reviewRow.id,
        newValues: {
          assetType: d.assetType,
          assetId: d.assetId,
          assetLabel: created.assetLabel,
          requirementType: d.requirementType,
          proposedExpiryDate: d.proposedExpiryDate,
        },
        ipAddress: req.ip,
      });

      await createNotificationIfNew({
        organizationId: orgId,
        category: 'COMPLIANCE',
        severity: 'INFO',
        title: `Renewal Pending Review: ${created.assetLabel}`,
        message: `${meta.label} renewal (proposed expiry ${d.proposedExpiryDate}) was submitted by ${req.authUser!.email} and is awaiting approval.`,
        dedupKey: `comp_sub_${created.reviewRow.id}`,
        entityType: 'COMPLIANCE_REVIEW',
        entityId: created.reviewRow.id,
      });

      broadcastToOrganization(orgId, {
        type: 'compliance:updated',
        payload: { reviewId: created.reviewRow.id, status: 'PENDING_REVIEW' },
      });

      const labels = new Map([[`${d.assetType}:${d.assetId}`, { label: created.assetLabel, sublabel: created.assetSublabel }]]);
      const [review] = await hydrateReviews(orgId, [created.reviewRow], labels);
      res.status(201).json({ review });
    } catch (error: any) {
      if (typeof error?.message === 'string' && error.message.startsWith('NOT_FOUND:')) {
        return res.status(404).json({ error: error.message.replace('NOT_FOUND:', ''), code: 'NOT_FOUND' });
      }
      console.error('Submit compliance renewal failed:', error);
      res.status(500).json({ error: 'Unable to submit compliance renewal', code: 'INTERNAL_ERROR' });
    }
  }
);

// POST /compliance/reviews/:id/decision — Approve, request changes, or reject a pending renewal review
complianceRouter.post(
  '/compliance/reviews/:id/decision',
  requireAuth,
  requireOrgContext,
  requirePermission('compliance:approve'),
  async (req: AuthRequest, res) => {
    const reviewId = req.params.id;
    if (!isUuid(reviewId)) {
      return res.status(400).json({ error: 'Invalid compliance review identifier', code: 'VALIDATION_ERROR' });
    }

    const parsed = reviewDecisionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid review decision payload',
        code: 'VALIDATION_ERROR',
      });
    }

    const d = parsed.data;
    const trimmedNotes = (d.reviewerNotes || '').trim();
    if (requiresReviewerNote(d.decision) && trimmedNotes.length < 3) {
      return res.status(400).json({
        error: 'Please provide reviewer notes explaining why changes were requested or the renewal was rejected.',
        code: 'VALIDATION_ERROR',
      });
    }

    const rawApprovedExpiry = (d.approvedExpiryDate || '').trim();
    if (rawApprovedExpiry && !isIsoDateString(rawApprovedExpiry)) {
      return res.status(400).json({
        error: 'Approved expiry date must be a valid YYYY-MM-DD date.',
        code: 'VALIDATION_ERROR',
      });
    }

    const orgId = req.orgContext!.organizationId;

    try {
      const outcome = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(complianceReviews)
          .where(and(eq(complianceReviews.id, reviewId), eq(complianceReviews.organizationId, orgId)))
          .limit(1);

        if (!existing) throw new Error('NOT_FOUND:Compliance review not found.');
        if (!canReviewTransitionTo(existing.status, d.decision)) {
          throw new Error(`CONFLICT:This review has already been finalized (${existing.status.replace(/_/g, ' ')}).`);
        }

        const now = new Date();
        const finalExpiryDate =
          d.decision === 'APPROVED' ? rawApprovedExpiry || existing.proposedExpiryDate : null;
        const effectiveRef =
          d.referenceNumber !== undefined
            ? d.referenceNumber?.trim() || null
            : existing.referenceNumber;
        const effectiveIssuer =
          d.issuerName !== undefined
            ? d.issuerName?.trim() || null
            : existing.issuerName;

        const [updatedReview] = await tx
          .update(complianceReviews)
          .set({
            status: d.decision,
            approvedExpiryDate: finalExpiryDate,
            referenceNumber: effectiveRef,
            issuerName: effectiveIssuer,
            reviewerNotes: trimmedNotes || null,
            reviewedByUserId: req.authUser!.id,
            reviewedByEmail: req.authUser!.email,
            reviewedAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(complianceReviews.id, existing.id),
              eq(complianceReviews.organizationId, orgId),
              eq(complianceReviews.status, 'PENDING_REVIEW')
            )
          )
          .returning();

        if (!updatedReview) {
          throw new Error('CONFLICT:This review was already processed by another reviewer.');
        }

        let assetLabel = `${existing.assetType === 'VEHICLE' ? 'Vehicle' : 'Driver'} ${existing.assetId.slice(0, 8)}`;
        let assetSublabel: string | null = null;

        if (existing.assetType === 'VEHICLE') {
          const [veh] = await tx
            .select({
              id: vehicles.id,
              registrationNumber: vehicles.registrationNumber,
              make: vehicles.make,
              model: vehicles.model,
            })
            .from(vehicles)
            .where(and(eq(vehicles.id, existing.assetId), eq(vehicles.organizationId, orgId)))
            .limit(1);

          if (veh) {
            assetLabel = veh.registrationNumber;
            assetSublabel = [veh.make, veh.model].filter(Boolean).join(' ') || null;
          }

          if (d.decision === 'APPROVED' && finalExpiryDate && veh) {
            if (existing.requirementType === 'VEHICLE_INSURANCE') {
              await tx
                .update(vehicles)
                .set({
                  insuranceExpiry: finalExpiryDate,
                  ...(effectiveRef ? { insurancePolicyNo: effectiveRef } : {}),
                  ...(effectiveIssuer ? { insuranceProvider: effectiveIssuer } : {}),
                  updatedAt: now,
                })
                .where(and(eq(vehicles.id, veh.id), eq(vehicles.organizationId, orgId)));
            } else if (existing.requirementType === 'NTSA_INSPECTION') {
              await tx
                .update(vehicles)
                .set({
                  ntsaInspectionExpiry: finalExpiryDate,
                  updatedAt: now,
                })
                .where(and(eq(vehicles.id, veh.id), eq(vehicles.organizationId, orgId)));
            }
          }
        } else {
          const [drv] = await tx
            .select({
              id: drivers.id,
              fullName: drivers.fullName,
              licenceNumber: drivers.licenceNumber,
              licenceClass: drivers.licenceClass,
            })
            .from(drivers)
            .where(and(eq(drivers.id, existing.assetId), eq(drivers.organizationId, orgId)))
            .limit(1);

          if (drv) {
            assetLabel = drv.fullName;
            assetSublabel = drv.licenceNumber ? `${drv.licenceNumber} · Class ${drv.licenceClass}` : null;
          }

          if (d.decision === 'APPROVED' && finalExpiryDate && drv && existing.requirementType === 'DRIVER_LICENCE') {
            await tx
              .update(drivers)
              .set({
                licenceExpiry: finalExpiryDate,
                ...(effectiveRef && effectiveRef !== drv.licenceNumber ? { licenceNumber: effectiveRef } : {}),
                updatedAt: now,
              })
              .where(and(eq(drivers.id, drv.id), eq(drivers.organizationId, orgId)));
          }
        }

        if (d.decision === 'APPROVED' && finalExpiryDate && existing.documentId) {
          await tx
            .update(documents)
            .set({ expiryDate: finalExpiryDate })
            .where(and(eq(documents.id, existing.documentId), eq(documents.organizationId, orgId)));
        }

        return { existing, updatedReview, finalExpiryDate, assetLabel, assetSublabel };
      });

      const meta = getRequirementMeta(outcome.existing.requirementType as ComplianceRequirementType);
      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: `COMPLIANCE_RENEWAL_${d.decision}`,
        entityType: 'COMPLIANCE_REVIEW',
        entityId: outcome.updatedReview.id,
        previousValues: {
          status: outcome.existing.status,
          previousExpiryDate: outcome.existing.previousExpiryDate,
          proposedExpiryDate: outcome.existing.proposedExpiryDate,
        },
        newValues: {
          status: d.decision,
          approvedExpiryDate: outcome.finalExpiryDate,
          referenceNumber: outcome.updatedReview.referenceNumber,
          issuerName: outcome.updatedReview.issuerName,
          reviewerNotes: trimmedNotes || null,
        },
        ipAddress: req.ip,
      });

      const decisionLabel =
        d.decision === 'APPROVED'
          ? 'Approved'
          : d.decision === 'CHANGES_REQUESTED'
            ? 'Changes Requested'
            : 'Rejected';
      const severity =
        d.decision === 'APPROVED' ? 'INFO' : d.decision === 'CHANGES_REQUESTED' ? 'WARNING' : 'CRITICAL';

      await createNotificationIfNew({
        organizationId: orgId,
        userId:
          outcome.existing.submittedByRole === 'DRIVER' && outcome.existing.submittedByUserId
            ? outcome.existing.submittedByUserId
            : null,
        category: 'COMPLIANCE',
        severity,
        title: `${meta.shortLabel} Renewal ${decisionLabel}: ${outcome.assetLabel}`,
        message:
          d.decision === 'APPROVED'
            ? `Approved by ${req.authUser!.email}. Expiry date updated to ${outcome.finalExpiryDate}.`
            : `${decisionLabel} by ${req.authUser!.email}. Note: ${trimmedNotes}`,
        dedupKey: `comp_dec_${outcome.updatedReview.id}_${d.decision}`,
        entityType: 'COMPLIANCE_REVIEW',
        entityId: outcome.updatedReview.id,
      });

      broadcastToOrganization(orgId, {
        type: 'compliance:updated',
        payload: {
          reviewId: outcome.updatedReview.id,
          status: d.decision,
          assetType: outcome.existing.assetType,
          assetId: outcome.existing.assetId,
        },
      });

      const labels = new Map([
        [
          `${outcome.existing.assetType}:${outcome.existing.assetId}`,
          { label: outcome.assetLabel, sublabel: outcome.assetSublabel },
        ],
      ]);
      const [review] = await hydrateReviews(orgId, [outcome.updatedReview], labels);
      res.json({ review });
    } catch (error: any) {
      if (typeof error?.message === 'string' && error.message.startsWith('NOT_FOUND:')) {
        return res.status(404).json({ error: error.message.replace('NOT_FOUND:', ''), code: 'NOT_FOUND' });
      }
      if (typeof error?.message === 'string' && error.message.startsWith('CONFLICT:')) {
        return res.status(409).json({ error: error.message.replace('CONFLICT:', ''), code: 'CONFLICT' });
      }
      if (error?.code === '23505') {
        return res.status(409).json({
          error: 'Another driver in this organization already uses that driving licence number.',
          code: 'CONFLICT',
        });
      }
      console.error('Process compliance review decision failed:', error);
      res.status(500).json({ error: 'Unable to record compliance decision', code: 'INTERNAL_ERROR' });
    }
  }
);

// GET /compliance/my-licence — Driver self-service driving licence status and submissions
complianceRouter.get(
  '/compliance/my-licence',
  requireAuth,
  requireOrgContext,
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const driver = await resolveDriverForUser(orgId, req.authUser!.id, req.authUser!.email);
      if (!driver) {
        return res.json({ driver: null, expiryEvaluation: null, reviews: [] });
      }

      const reviewRows = await db
        .select()
        .from(complianceReviews)
        .where(
          and(
            eq(complianceReviews.organizationId, orgId),
            eq(complianceReviews.assetType, 'DRIVER'),
            eq(complianceReviews.assetId, driver.id),
            eq(complianceReviews.requirementType, 'DRIVER_LICENCE')
          )
        )
        .orderBy(desc(complianceReviews.submittedAt));

      const labels = new Map([
        [
          `DRIVER:${driver.id}`,
          {
            label: driver.fullName,
            sublabel: `${driver.licenceNumber} · Class ${driver.licenceClass}`,
          },
        ],
      ]);
      const reviews = await hydrateReviews(orgId, reviewRows, labels);
      const expiryEvaluation = evaluateDocumentExpiry(
        driver.licenceExpiry,
        new Date(),
        COMPLIANCE_WARNING_WINDOW_DAYS
      );

      res.json({
        driver: {
          id: driver.id,
          fullName: driver.fullName,
          email: driver.email,
          phone: driver.phone,
          licenceNumber: driver.licenceNumber,
          licenceClass: driver.licenceClass,
          licenceExpiry: driver.licenceExpiry,
          availabilityStatus: driver.availabilityStatus,
        },
        expiryEvaluation,
        reviews,
      });
    } catch (error) {
      console.error('Load driver self-service licence failed:', error);
      res.status(500).json({ error: 'Unable to load driving licence compliance status', code: 'INTERNAL_ERROR' });
    }
  }
);

// POST /compliance/my-licence/renew — Driver self-service licence renewal upload (never accepts driverId)
complianceRouter.post(
  '/compliance/my-licence/renew',
  requireAuth,
  requireOrgContext,
  async (req: AuthRequest, res) => {
    const parsed = myLicenceRenewalSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid licence renewal upload',
        code: 'VALIDATION_ERROR',
      });
    }

    const fileCheck = validateUploadedFile(parsed.data.file);
    if (!fileCheck.ok) {
      return res.status(400).json({ error: fileCheck.error, code: 'VALIDATION_ERROR' });
    }

    const orgId = req.orgContext!.organizationId;
    try {
      const driver = await resolveDriverForUser(orgId, req.authUser!.id, req.authUser!.email);
      if (!driver) {
        return res.status(404).json({
          error: 'No driver profile is linked to your account in this organization.',
          code: 'NOT_FOUND',
        });
      }

      const d = parsed.data;
      const reviewRow = await db.transaction(async (tx) => {
        const [doc] = await tx
          .insert(documents)
          .values({
            organizationId: orgId,
            entityType: 'DRIVER',
            entityId: driver.id,
            title: `Driving Licence Renewal — ${driver.fullName}`.slice(0, 120),
            fileName: fileCheck.safeFileName,
            mimeType: fileCheck.normalizedMime,
            fileSizeBytes: fileCheck.byteSize,
            storageKey: `org/${orgId}/compliance/${Date.now()}_${fileCheck.safeFileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`,
            dataBase64: fileCheck.cleanBase64,
            expiryDate: d.proposedExpiryDate,
            uploadedByUserId: req.authUser!.id,
          })
          .returning();

        const [created] = await tx
          .insert(complianceReviews)
          .values({
            organizationId: orgId,
            assetType: 'DRIVER',
            assetId: driver.id,
            requirementType: 'DRIVER_LICENCE',
            documentId: doc.id,
            status: 'PENDING_REVIEW',
            previousExpiryDate: driver.licenceExpiry || null,
            proposedExpiryDate: d.proposedExpiryDate,
            referenceNumber: d.licenceNumber?.trim() || driver.licenceNumber,
            issuerName: 'NTSA',
            submissionNotes: d.submissionNotes?.trim() || null,
            submittedByUserId: req.authUser!.id,
            submittedByEmail: req.authUser!.email,
            submittedByRole: req.orgContext!.role,
          })
          .returning();

        return created;
      });

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'COMPLIANCE_RENEWAL_SUBMITTED',
        entityType: 'COMPLIANCE_REVIEW',
        entityId: reviewRow.id,
        newValues: {
          assetType: 'DRIVER',
          assetId: driver.id,
          assetLabel: driver.fullName,
          requirementType: 'DRIVER_LICENCE',
          proposedExpiryDate: d.proposedExpiryDate,
          selfService: true,
        },
        ipAddress: req.ip,
      });

      await createNotificationIfNew({
        organizationId: orgId,
        category: 'COMPLIANCE',
        severity: 'INFO',
        title: `Driver Licence Renewal Submitted: ${driver.fullName}`,
        message: `${driver.fullName} uploaded a renewed driving licence (proposed expiry ${d.proposedExpiryDate}) for manager verification.`,
        dedupKey: `comp_sub_${reviewRow.id}`,
        entityType: 'COMPLIANCE_REVIEW',
        entityId: reviewRow.id,
      });

      broadcastToOrganization(orgId, {
        type: 'compliance:updated',
        payload: { reviewId: reviewRow.id, status: 'PENDING_REVIEW', assetType: 'DRIVER', assetId: driver.id },
      });

      const labels = new Map([
        [
          `DRIVER:${driver.id}`,
          { label: driver.fullName, sublabel: `${driver.licenceNumber} · Class ${driver.licenceClass}` },
        ],
      ]);
      const [review] = await hydrateReviews(orgId, [reviewRow], labels);
      res.status(201).json({ review });
    } catch (error) {
      console.error('Submit driver self-service licence renewal failed:', error);
      res.status(500).json({ error: 'Unable to upload renewed driving licence', code: 'INTERNAL_ERROR' });
    }
  }
);

// GET /analytics/compliance — Renewal turnaround times & expiry risk distribution across vehicle classes
complianceRouter.get(
  '/analytics/compliance',
  requireAuth,
  requireOrgContext,
  requirePermission('analytics:read'),
  async (req: AuthRequest, res) => {
    if (req.orgContext!.role === 'DRIVER') {
      return res.status(403).json({
        error: 'Drivers do not have access to organization compliance analytics.',
        code: 'FORBIDDEN',
      });
    }

    const rawVehicleId = req.query.vehicleId;
    const rawFrom = req.query.from;
    const rawTo = req.query.to;

    if (
      (rawVehicleId !== undefined && typeof rawVehicleId !== 'string') ||
      (rawFrom !== undefined && typeof rawFrom !== 'string') ||
      (rawTo !== undefined && typeof rawTo !== 'string')
    ) {
      return res.status(400).json({ error: 'Invalid query parameters.', code: 'VALIDATION_ERROR' });
    }

    const vehicleId = typeof rawVehicleId === 'string' ? rawVehicleId.trim() : '';
    const from = typeof rawFrom === 'string' ? rawFrom.trim() : '';
    const to = typeof rawTo === 'string' ? rawTo.trim() : '';

    if (vehicleId && !isUuid(vehicleId)) {
      return res.status(400).json({ error: 'Invalid vehicle identifier.', code: 'VALIDATION_ERROR' });
    }
    if (from && !isIsoDateString(from)) {
      return res.status(400).json({ error: 'Invalid from date. Expected YYYY-MM-DD.', code: 'VALIDATION_ERROR' });
    }
    if (to && !isIsoDateString(to)) {
      return res.status(400).json({ error: 'Invalid to date. Expected YYYY-MM-DD.', code: 'VALIDATION_ERROR' });
    }
    if (from && to && from > to) {
      return res.status(400).json({ error: 'From date cannot be later than to date.', code: 'VALIDATION_ERROR' });
    }

    const orgId = req.orgContext!.organizationId;
    try {
      if (req.orgContext!.isDemo) {
        await ensureDemoComplianceReviewsSeeded(orgId);
      }

      const [orgVehicles, orgDrivers, reviewRows] = await Promise.all([
        db
          .select({
            id: vehicles.id,
            registrationNumber: vehicles.registrationNumber,
            category: vehicles.category,
            insuranceExpiry: vehicles.insuranceExpiry,
            ntsaInspectionExpiry: vehicles.ntsaInspectionExpiry,
          })
          .from(vehicles)
          .where(and(eq(vehicles.organizationId, orgId), eq(vehicles.isArchived, false))),
        db
          .select({
            id: drivers.id,
            licenceExpiry: drivers.licenceExpiry,
          })
          .from(drivers)
          .where(eq(drivers.organizationId, orgId)),
        db
          .select({
            assetType: complianceReviews.assetType,
            assetId: complianceReviews.assetId,
            requirementType: complianceReviews.requirementType,
            status: complianceReviews.status,
            submittedAt: complianceReviews.submittedAt,
            reviewedAt: complianceReviews.reviewedAt,
          })
          .from(complianceReviews)
          .where(eq(complianceReviews.organizationId, orgId)),
      ]);

      return res.json(
        buildComplianceAnalytics({
          vehicles: orgVehicles,
          drivers: orgDrivers,
          reviews: reviewRows,
          filters: {
            vehicleId: vehicleId || null,
            from: from || null,
            to: to || null,
          },
        })
      );
    } catch (error) {
      console.error('Load compliance analytics failed:', error);
      return res.status(500).json({ error: 'Unable to load compliance analytics.', code: 'INTERNAL_ERROR' });
    }
  }
);

