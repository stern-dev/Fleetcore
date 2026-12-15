import { and, eq, isNotNull, lte } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  auditLogs,
  complianceReviews,
  documents,
  drivers,
  maintenanceSchedules,
  notifications,
  vehicles,
} from '../db/schema.ts';
import {
  COMPLIANCE_WARNING_WINDOW_DAYS,
  buildComplianceAlertDedupKey,
  classifyExpiryAlertStage,
} from '../shared/compliance.ts';
import { broadcastToOrganization } from './ws.ts';
import { fanOutNotificationAlert } from './services/outboundDelivery.ts';

export async function recordAuditLog(params: {
  organizationId?: string | null;
  userId?: number | null;
  actorEmail?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  previousValues?: unknown;
  newValues?: unknown;
  ipAddress?: string | null;
}) {
  try {
    await db.insert(auditLogs).values({
      organizationId: params.organizationId ?? null,
      userId: params.userId ?? null,
      actorEmail: params.actorEmail ?? null,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId ?? null,
      previousValues: params.previousValues ?? null,
      newValues: params.newValues ?? null,
      ipAddress: params.ipAddress ?? null,
    });
  } catch (error) {
    console.error('Audit log write failed:', error);
  }
}

export async function createNotificationIfNew(params: {
  organizationId: string;
  userId?: number | null;
  category: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  title: string;
  message: string;
  dedupKey?: string;
  entityType?: string;
  entityId?: string;
}) {
  try {
    if (params.dedupKey) {
      const existing = await db
        .select({ id: notifications.id })
        .from(notifications)
        .where(
          and(
            eq(notifications.organizationId, params.organizationId),
            eq(notifications.dedupKey, params.dedupKey)
          )
        )
        .limit(1);
      if (existing.length > 0) return null;
    }

    const [created] = await db
      .insert(notifications)
      .values({
        organizationId: params.organizationId,
        userId: params.userId ?? null,
        category: params.category,
        severity: params.severity,
        title: params.title,
        message: params.message,
        dedupKey: params.dedupKey ?? null,
        entityType: params.entityType ?? null,
        entityId: params.entityId ?? null,
      })
      .returning();

    broadcastToOrganization(params.organizationId, {
      type: 'notification:created',
      payload: created,
    });

    void fanOutNotificationAlert(created).catch((err) =>
      console.warn('[audit] Outbound alert fan-out error:', err instanceof Error ? err.message : String(err))
    );

    return created;
  } catch (error) {
    console.error('Notification creation failed:', error);
    return null;
  }
}

export async function runAutomatedComplianceScan(organizationId: string) {
  const now = new Date();
  const in30Days = new Date(
    now.getTime() + COMPLIANCE_WARNING_WINDOW_DAYS * 24 * 60 * 60 * 1000
  ).toISOString().slice(0, 10);
  let createdCount = 0;

  try {
    const orgVehicles = await db
      .select()
      .from(vehicles)
      .where(and(eq(vehicles.organizationId, organizationId), eq(vehicles.isArchived, false)));

    for (const v of orgVehicles) {
      const insStage = classifyExpiryAlertStage(v.insuranceExpiry, now, COMPLIANCE_WARNING_WINDOW_DAYS);
      if (v.insuranceExpiry && insStage) {
        const isExpired = insStage === 'expired';
        const n = await createNotificationIfNew({
          organizationId,
          category: 'COMPLIANCE',
          severity: isExpired ? 'CRITICAL' : 'WARNING',
          title: isExpired
            ? `Insurance Expired: ${v.registrationNumber}`
            : `Insurance Expiring Soon: ${v.registrationNumber}`,
          message: `${v.make} ${v.model} (${v.registrationNumber}) insurance policy ${v.insurancePolicyNo || ''} ${isExpired ? 'expired on' : 'expires on'} ${v.insuranceExpiry}.`.replace(/\s+/g, ' '),
          dedupKey: buildComplianceAlertDedupKey('ins', v.id, v.insuranceExpiry, insStage),
          entityType: 'VEHICLE',
          entityId: v.id,
        });
        if (n) createdCount++;
      }

      const ntsaStage = classifyExpiryAlertStage(v.ntsaInspectionExpiry, now, COMPLIANCE_WARNING_WINDOW_DAYS);
      if (v.ntsaInspectionExpiry && ntsaStage) {
        const isExpired = ntsaStage === 'expired';
        const n = await createNotificationIfNew({
          organizationId,
          category: 'COMPLIANCE',
          severity: isExpired ? 'CRITICAL' : 'WARNING',
          title: `NTSA Inspection ${isExpired ? 'Expired' : 'Due Soon'}: ${v.registrationNumber}`,
          message: `NTSA annual motor vehicle inspection for ${v.registrationNumber} ${isExpired ? 'expired on' : 'expires on'} ${v.ntsaInspectionExpiry}.`,
          dedupKey: buildComplianceAlertDedupKey('ntsa', v.id, v.ntsaInspectionExpiry, ntsaStage),
          entityType: 'VEHICLE',
          entityId: v.id,
        });
        if (n) createdCount++;
      }

      if (v.nextServiceOdometerKm > 0 && v.currentOdometerKm >= v.nextServiceOdometerKm - 500) {
        const overdue = v.currentOdometerKm >= v.nextServiceOdometerKm;
        const n = await createNotificationIfNew({
          organizationId,
          category: 'MAINTENANCE',
          severity: overdue ? 'CRITICAL' : 'WARNING',
          title: `Service ${overdue ? 'Overdue' : 'Approaching'}: ${v.registrationNumber}`,
          message: `${v.registrationNumber} is at ${v.currentOdometerKm.toLocaleString()} km (service threshold ${v.nextServiceOdometerKm.toLocaleString()} km).`,
          dedupKey: `svc_${v.id}_${v.nextServiceOdometerKm}`,
          entityType: 'VEHICLE',
          entityId: v.id,
        });
        if (n) createdCount++;
      }
    }

    const orgDrivers = await db.select().from(drivers).where(eq(drivers.organizationId, organizationId));
    for (const d of orgDrivers) {
      const licStage = classifyExpiryAlertStage(d.licenceExpiry, now, COMPLIANCE_WARNING_WINDOW_DAYS);
      if (d.licenceExpiry && licStage) {
        const isExpired = licStage === 'expired';
        const n = await createNotificationIfNew({
          organizationId,
          category: 'COMPLIANCE',
          severity: isExpired ? 'CRITICAL' : 'WARNING',
          title: `Driving Licence ${isExpired ? 'Expired' : 'Expiring Soon'}: ${d.fullName}`,
          message: `NTSA licence ${d.licenceNumber} for ${d.fullName} ${isExpired ? 'expired on' : 'expires on'} ${d.licenceExpiry}.`,
          dedupKey: buildComplianceAlertDedupKey('lic', d.id, d.licenceExpiry, licStage),
          entityType: 'DRIVER',
          entityId: d.id,
        });
        if (n) createdCount++;
      }
    }

    const dueSchedules = await db
      .select()
      .from(maintenanceSchedules)
      .where(
        and(
          eq(maintenanceSchedules.organizationId, organizationId),
          eq(maintenanceSchedules.isActive, true),
          lte(maintenanceSchedules.nextDueDate, in30Days)
        )
      );

    for (const sched of dueSchedules) {
      if (sched.nextDueDate) {
        const n = await createNotificationIfNew({
          organizationId,
          category: 'MAINTENANCE',
          severity: 'WARNING',
          title: `Scheduled Service Due: ${sched.serviceType}`,
          message: `Preventive schedule (${sched.serviceType}) is due on ${sched.nextDueDate}.`,
          dedupKey: `sched_${sched.id}_${sched.nextDueDate}`,
          entityType: 'MAINTENANCE_SCHEDULE',
          entityId: sched.id,
        });
        if (n) createdCount++;
      }
    }

    // Skip documents attached to compliance review submissions to avoid duplicate alerts alongside asset expiry dates
    const linkedReviewDocs = await db
      .select({ documentId: complianceReviews.documentId })
      .from(complianceReviews)
      .where(and(eq(complianceReviews.organizationId, organizationId), isNotNull(complianceReviews.documentId)));
    const linkedDocIds = new Set(linkedReviewDocs.map((r) => r.documentId).filter(Boolean) as string[]);

    const expiringDocs = await db
      .select({
        id: documents.id,
        fileName: documents.fileName,
        entityType: documents.entityType,
        expiryDate: documents.expiryDate,
      })
      .from(documents)
      .where(
        and(
          eq(documents.organizationId, organizationId),
          isNotNull(documents.expiryDate),
          lte(documents.expiryDate, in30Days)
        )
      );

    for (const doc of expiringDocs) {
      if (!doc.expiryDate || linkedDocIds.has(doc.id)) continue;
      const docStage = classifyExpiryAlertStage(doc.expiryDate, now, COMPLIANCE_WARNING_WINDOW_DAYS);
      if (!docStage) continue;
      const isExpired = docStage === 'expired';
      const n = await createNotificationIfNew({
        organizationId,
        category: 'COMPLIANCE',
        severity: isExpired ? 'CRITICAL' : 'WARNING',
        title: `Document ${isExpired ? 'Expired' : 'Expiring Soon'}: ${doc.fileName}`,
        message: `${doc.entityType} document "${doc.fileName}" ${isExpired ? 'expired on' : 'expires on'} ${doc.expiryDate}.`,
        dedupKey: buildComplianceAlertDedupKey('doc', doc.id, doc.expiryDate, docStage),
        entityType: 'DOCUMENT',
        entityId: doc.id,
      });
      if (n) createdCount++;
    }
  } catch (error) {
    console.error('Automated compliance scan failed:', error);
  }

  return createdCount;
}
