import { Router } from 'express';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  documents,
  drivers,
  expenses,
  fuelTransactions,
  geofences,
  incidents,
  inspectionTemplates,
  inspections,
  maintenanceRecords,
  maintenanceSchedules,
  telematicsSamples,
  tripLocations,
  trips,
  vehicles,
} from '../../db/schema.ts';
import { type AuthRequest, requireAuth, requireOrgContext, requirePermission } from '../auth.ts';
import { createNotificationIfNew, recordAuditLog } from '../audit.ts';
import { evaluateVehicleGeofences } from '../geofenceService.ts';
import { calculateFuelMetrics, hasPermission } from '../../shared/rbac.ts';
import { validateMonotonicOdometer } from '../../shared/fleetIntegrity.ts';
import { computePaginationMeta, slicePaginatedRows } from '../../shared/fleetIntelligence.ts';
import { isSafeHttpOrRelativeUrl, verifyTenantEntityRefs } from '../tenantGuards.ts';
import { broadcastToOrganization } from '../ws.ts';

const RECEIPT_ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

export const financeComplianceRouter = Router();

// --- FUEL MANAGEMENT ---
financeComplianceRouter.get(
  '/fuel',
  requireAuth,
  requireOrgContext,
  requirePermission('fuel:read'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const rows = await db
        .select({
          fuel: fuelTransactions,
          vehicleReg: vehicles.registrationNumber,
          vehicleModel: sql<string>`concat(${vehicles.make}, ' ', ${vehicles.model})`,
          driverName: drivers.fullName,
          tripCode: trips.tripCode,
        })
        .from(fuelTransactions)
        .innerJoin(vehicles, eq(fuelTransactions.vehicleId, vehicles.id))
        .leftJoin(drivers, eq(fuelTransactions.driverId, drivers.id))
        .leftJoin(trips, eq(fuelTransactions.tripId, trips.id))
        .where(eq(fuelTransactions.organizationId, orgId))
        .orderBy(desc(fuelTransactions.purchasedAt));

      const search = String(req.query.search || '').trim().toLowerCase();
      const statusFilter = String(req.query.status || '').trim();
      const anomalyOnly = req.query.anomalyOnly === 'true';

      let mapped = rows.map((r) => ({
        ...r.fuel,
        vehicleReg: r.vehicleReg,
        vehicleModel: r.vehicleModel,
        driverName: r.driverName,
        tripCode: r.tripCode,
      }));

      if (statusFilter && statusFilter !== 'ALL') {
        mapped = mapped.filter((t) => t.status === statusFilter);
      }
      if (anomalyOnly) {
        mapped = mapped.filter((t) => t.isAnomaly);
      }
      if (search) {
        mapped = mapped.filter(
          (t) =>
            t.vehicleReg.toLowerCase().includes(search) ||
            t.station.toLowerCase().includes(search) ||
            (t.driverName || '').toLowerCase().includes(search) ||
            (t.tripCode || '').toLowerCase().includes(search)
        );
      }

      const hasPagination = req.query.page !== undefined || req.query.limit !== undefined;
      if (hasPagination) {
        const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
        const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || '25'), 10) || 25));
        const sliced = slicePaginatedRows(mapped, page, limit);
        return res.json({ transactions: sliced.items, pagination: sliced.pagination });
      }

      res.json({
        transactions: mapped,
        pagination: computePaginationMeta({ page: 1, limit: Math.max(1, mapped.length), total: mapped.length }),
      });
    } catch (error) {
      console.error('List fuel failed:', error);
      res.status(500).json({ error: 'Unable to load fuel transactions' });
    }
  }
);

const fuelSchema = z.object({
  vehicleId: z.string().uuid(),
  driverId: z.string().uuid().optional().nullable(),
  tripId: z.string().uuid().optional().nullable(),
  station: z.string().min(2).max(120),
  fuelType: z.enum(['Diesel', 'Petrol', 'Electric', 'Hybrid']).default('Diesel'),
  litres: z.coerce.number().positive().max(2000),
  unitPrice: z.coerce.number().positive().max(10000),
  odometerKm: z.coerce.number().int().min(0),
  purchasedAt: z.string().optional(),
  receiptUrl: z.string().optional().nullable(),
});

financeComplianceRouter.post(
  '/fuel',
  requireAuth,
  requireOrgContext,
  requirePermission('fuel:submit'),
  async (req: AuthRequest, res) => {
    const parsed = fuelSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid fuel transaction', details: parsed.error.flatten() });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const d = parsed.data;

      const [veh] = await db
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.id, d.vehicleId), eq(vehicles.organizationId, orgId)))
        .limit(1);
      if (!veh) return res.status(404).json({ error: 'Vehicle not found' });

      // Prevent duplicate submission with identical vehicle + odometer + litres within last hour
      const existingLogs = await db
        .select()
        .from(fuelTransactions)
        .where(and(eq(fuelTransactions.vehicleId, veh.id), eq(fuelTransactions.organizationId, orgId)))
        .orderBy(desc(fuelTransactions.odometerKm))
        .limit(5);

      const exactDup = existingLogs.find(
        (l) => l.odometerKm === d.odometerKm && Math.abs(Number(l.litres) - d.litres) < 0.01
      );
      if (exactDup) {
        return res.status(409).json({ error: 'Duplicate fuel submission detected for this vehicle and odometer reading.' });
      }

      const lastLog = existingLogs[0];
      const odoCheck = validateMonotonicOdometer(
        d.odometerKm,
        veh.currentOdometerKm,
        lastLog ? lastLog.odometerKm : null
      );
      if (!odoCheck.valid) {
        return res.status(400).json({ error: odoCheck.reason });
      }

      if (!isSafeHttpOrRelativeUrl(d.receiptUrl)) {
        return res.status(400).json({ error: 'Receipt URL must use http(s) or a valid relative path' });
      }

      const refCheck = await verifyTenantEntityRefs(orgId, {
        driverId: d.driverId,
        tripId: d.tripId,
      });
      if (!refCheck.ok) {
        return res.status(refCheck.status).json({ error: refCheck.error });
      }

      const baseline = veh.category.includes('Heavy') ? 4.0 : veh.category.includes('Van') ? 9.5 : 6.0;
      const metrics = calculateFuelMetrics({
        litres: d.litres,
        unitPrice: d.unitPrice,
        currentOdometerKm: d.odometerKm,
        previousOdometerKm: lastLog ? lastLog.odometerKm : null,
        baselineEfficiencyKmPerL: baseline,
        anomalyThresholdPct: req.orgContext!.fuelAnomalyThresholdPct,
      });

      const [created] = await db
        .insert(fuelTransactions)
        .values({
          organizationId: orgId,
          vehicleId: veh.id,
          driverId: d.driverId ?? null,
          tripId: d.tripId ?? null,
          station: d.station.trim(),
          fuelType: d.fuelType,
          litres: d.litres.toFixed(2),
          unitPrice: d.unitPrice.toFixed(2),
          totalAmount: metrics.totalAmount.toFixed(2),
          odometerKm: d.odometerKm,
          previousOdometerKm: lastLog ? lastLog.odometerKm : null,
          calculatedEfficiencyKmPerL: metrics.efficiencyKmPerL !== null ? metrics.efficiencyKmPerL.toFixed(2) : null,
          costPerKm: metrics.costPerKm !== null ? metrics.costPerKm.toFixed(2) : null,
          isAnomaly: metrics.isAnomaly,
          anomalyReason: metrics.anomalyReason,
          receiptUrl: d.receiptUrl ?? null,
          status: 'PENDING',
          purchasedAt: d.purchasedAt ? new Date(d.purchasedAt) : new Date(),
        })
        .returning();

      if (d.odometerKm > veh.currentOdometerKm) {
        await db
          .update(vehicles)
          .set({ currentOdometerKm: d.odometerKm, updatedAt: new Date() })
          .where(eq(vehicles.id, veh.id));
      }

      if (metrics.isAnomaly && metrics.anomalyReason) {
        await createNotificationIfNew({
          organizationId: orgId,
          category: 'FUEL',
          severity: 'WARNING',
          title: `Fuel Anomaly Detected: ${veh.registrationNumber}`,
          message: metrics.anomalyReason,
          dedupKey: `fuel_anom_tx_${created.id}`,
          entityType: 'FUEL_TRANSACTION',
          entityId: created.id,
        });
      }

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'FUEL_LOGGED',
        entityType: 'FUEL_TRANSACTION',
        entityId: created.id,
        newValues: { vehicle: veh.registrationNumber, litres: d.litres, totalAmount: metrics.totalAmount },
        ipAddress: req.ip,
      });

      res.status(201).json({ transaction: created });
    } catch (error) {
      console.error('Create fuel failed:', error);
      res.status(500).json({ error: 'Unable to record fuel transaction' });
    }
  }
);

financeComplianceRouter.post(
  '/receipts/upload',
  requireAuth,
  requireOrgContext,
  async (req: AuthRequest, res) => {
    const canSubmitReceipt =
      hasPermission(req.orgContext!.role, 'fuel:submit', req.orgContext!.customPermissions) ||
      hasPermission(req.orgContext!.role, 'expenses:submit', req.orgContext!.customPermissions);
    if (!canSubmitReceipt) {
      return res.status(403).json({ error: 'Forbidden: Missing permission fuel:submit or expenses:submit' });
    }

    const parsed = z
      .object({
        entityType: z.enum(['FUEL', 'EXPENSE']).default('FUEL'),
        entityId: z.string().min(1).max(120).optional(),
        title: z.string().min(2).max(120).optional(),
        fileName: z.string().min(3).max(160),
        mimeType: z.string(),
        dataBase64: z.string().min(8).max(3_000_000),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid receipt attachment payload or file exceeds 2 MB limit' });
    }
    if (!RECEIPT_ALLOWED_MIME_TYPES.has(parsed.data.mimeType)) {
      return res.status(400).json({ error: 'Unsupported receipt file type. Allowed: JPG, PNG, WEBP, or PDF.' });
    }

    try {
      const cleanBase64 = parsed.data.dataBase64.replace(/^data:[^;]+;base64,/, '').trim();
      const buffer = Buffer.from(cleanBase64, 'base64');
      if (buffer.length === 0) {
        return res.status(400).json({ error: 'Uploaded receipt file is empty.' });
      }
      if (buffer.length > 2 * 1024 * 1024) {
        return res.status(400).json({ error: 'Receipt file exceeds maximum allowed size of 2 MB.' });
      }

      const orgId = req.orgContext!.organizationId;
      const safeFileName = parsed.data.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
      const [created] = await db
        .insert(documents)
        .values({
          organizationId: orgId,
          entityType: parsed.data.entityType,
          entityId: parsed.data.entityId || 'pending-attachment',
          title: parsed.data.title || `${parsed.data.entityType} Receipt · ${safeFileName}`,
          fileName: safeFileName,
          mimeType: parsed.data.mimeType,
          fileSizeBytes: buffer.length,
          storageKey: `org/${orgId}/receipts/${Date.now()}_${safeFileName}`,
          dataBase64: cleanBase64,
          uploadedByUserId: req.authUser!.id,
        })
        .returning({
          id: documents.id,
          title: documents.title,
          fileName: documents.fileName,
          mimeType: documents.mimeType,
          fileSizeBytes: documents.fileSizeBytes,
          createdAt: documents.createdAt,
        });

      const receiptUrl = `/api/v1/documents/${created.id}/download`;
      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'RECEIPT_UPLOADED',
        entityType: parsed.data.entityType,
        entityId: created.id,
        newValues: { fileName: created.fileName, mimeType: created.mimeType, fileSizeBytes: created.fileSizeBytes },
        ipAddress: req.ip,
      });

      res.status(201).json({ document: created, receiptUrl });
    } catch (error) {
      console.error('Receipt upload failed:', error);
      res.status(500).json({ error: 'Unable to store receipt attachment' });
    }
  }
);

financeComplianceRouter.post(
  '/fuel/:id/review',
  requireAuth,
  requireOrgContext,
  requirePermission('fuel:approve'),
  async (req: AuthRequest, res) => {
    const parsed = z
      .object({
        status: z.enum(['APPROVED', 'REJECTED']),
        reviewNotes: z.string().max(400).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid review decision' });

    try {
      const orgId = req.orgContext!.organizationId;
      const [existing] = await db
        .select()
        .from(fuelTransactions)
        .where(and(eq(fuelTransactions.id, req.params.id), eq(fuelTransactions.organizationId, orgId)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Fuel transaction not found' });

      const trimmedNotes = (parsed.data.reviewNotes || '').trim();
      if (parsed.data.status === 'REJECTED' && trimmedNotes.length < 3) {
        return res.status(400).json({ error: 'A review reason (minimum 3 characters) is required when rejecting a fuel transaction.' });
      }
      if (existing.isAnomaly && trimmedNotes.length < 3) {
        return res.status(400).json({ error: 'A review note (minimum 3 characters) is required when reviewing a flagged fuel efficiency anomaly.' });
      }

      const [updated] = await db
        .update(fuelTransactions)
        .set({
          status: parsed.data.status,
          reviewNotes: trimmedNotes || null,
          approvedByUserId: req.authUser!.id,
        })
        .where(and(eq(fuelTransactions.id, existing.id), eq(fuelTransactions.organizationId, orgId)))
        .returning();

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: `FUEL_${parsed.data.status}`,
        entityType: 'FUEL_TRANSACTION',
        entityId: updated.id,
        previousValues: { status: existing.status, isAnomaly: existing.isAnomaly },
        newValues: { status: updated.status, reviewNotes: updated.reviewNotes },
        ipAddress: req.ip,
      });

      res.json({ transaction: updated });
    } catch (error) {
      console.error('Review fuel failed:', error);
      res.status(500).json({ error: 'Unable to review fuel transaction' });
    }
  }
);

// --- EXPENSE MANAGEMENT ---
financeComplianceRouter.get(
  '/expenses',
  requireAuth,
  requireOrgContext,
  requirePermission('expenses:read'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const category = String(req.query.category || '').trim();
      const status = String(req.query.status || '').trim();

      const conditions = [eq(expenses.organizationId, orgId)];
      if (category && category !== 'ALL') conditions.push(eq(expenses.category, category));
      if (status && status !== 'ALL') conditions.push(eq(expenses.status, status));

      const rows = await db
        .select({
          expense: expenses,
          vehicleReg: vehicles.registrationNumber,
          driverName: drivers.fullName,
          tripCode: trips.tripCode,
        })
        .from(expenses)
        .leftJoin(vehicles, eq(expenses.vehicleId, vehicles.id))
        .leftJoin(drivers, eq(expenses.driverId, drivers.id))
        .leftJoin(trips, eq(expenses.tripId, trips.id))
        .where(and(...conditions))
        .orderBy(desc(expenses.expenseDate));

      const search = String(req.query.search || '').trim().toLowerCase();
      let mapped = rows.map((r) => ({
        ...r.expense,
        vehicleReg: r.vehicleReg,
        driverName: r.driverName,
        tripCode: r.tripCode,
      }));

      if (search) {
        mapped = mapped.filter(
          (e) =>
            e.description.toLowerCase().includes(search) ||
            e.category.toLowerCase().includes(search) ||
            (e.vehicleReg || '').toLowerCase().includes(search) ||
            (e.driverName || '').toLowerCase().includes(search)
        );
      }

      const hasPagination = req.query.page !== undefined || req.query.limit !== undefined;
      if (hasPagination) {
        const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
        const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || '25'), 10) || 25));
        const sliced = slicePaginatedRows(mapped, page, limit);
        return res.json({ expenses: sliced.items, pagination: sliced.pagination });
      }

      res.json({
        expenses: mapped,
        pagination: computePaginationMeta({ page: 1, limit: Math.max(1, mapped.length), total: mapped.length }),
      });
    } catch (error) {
      console.error('List expenses failed:', error);
      res.status(500).json({ error: 'Unable to load expenses' });
    }
  }
);

const expenseSchema = z.object({
  category: z.enum([
    'Fuel',
    'Maintenance',
    'Repairs',
    'Insurance',
    'Parking',
    'Tolls',
    'Driver allowances',
    'Licences',
    'Miscellaneous',
  ]),
  amount: z.coerce.number().positive(),
  currency: z.string().default('KES'),
  description: z.string().min(3).max(240),
  expenseDate: z.string().min(8),
  vehicleId: z.string().uuid().optional().nullable(),
  tripId: z.string().uuid().optional().nullable(),
  driverId: z.string().uuid().optional().nullable(),
  departmentId: z.string().uuid().optional().nullable(),
  receiptUrl: z.string().optional().nullable(),
});

financeComplianceRouter.post(
  '/expenses',
  requireAuth,
  requireOrgContext,
  requirePermission('expenses:submit'),
  async (req: AuthRequest, res) => {
    const parsed = expenseSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid expense payload', details: parsed.error.flatten() });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const d = parsed.data;
      if (!isSafeHttpOrRelativeUrl(d.receiptUrl)) {
        return res.status(400).json({ error: 'Receipt URL must use http(s) or a valid relative path' });
      }
      const refCheck = await verifyTenantEntityRefs(orgId, {
        vehicleId: d.vehicleId,
        driverId: d.driverId,
        tripId: d.tripId,
        departmentId: d.departmentId,
      });
      if (!refCheck.ok) {
        return res.status(refCheck.status).json({ error: refCheck.error });
      }
      const [created] = await db
        .insert(expenses)
        .values({
          organizationId: orgId,
          vehicleId: d.vehicleId ?? null,
          tripId: d.tripId ?? null,
          driverId: d.driverId ?? null,
          departmentId: d.departmentId ?? null,
          category: d.category,
          amount: d.amount.toFixed(2),
          currency: d.currency || req.orgContext!.currency,
          description: d.description.trim(),
          expenseDate: d.expenseDate,
          receiptUrl: d.receiptUrl ?? null,
          status: 'PENDING',
          submittedByUserId: req.authUser!.id,
        })
        .returning();

      await createNotificationIfNew({
        organizationId: orgId,
        category: 'EXPENSE',
        severity: 'INFO',
        title: `New Expense Submitted: ${d.category}`,
        message: `${d.currency} ${d.amount.toLocaleString()} — ${d.description}`,
        dedupKey: `exp_sub_${created.id}`,
        entityType: 'EXPENSE',
        entityId: created.id,
      });

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'EXPENSE_SUBMITTED',
        entityType: 'EXPENSE',
        entityId: created.id,
        newValues: { category: d.category, amount: created.amount },
        ipAddress: req.ip,
      });

      res.status(201).json({ expense: created });
    } catch (error) {
      console.error('Create expense failed:', error);
      res.status(500).json({ error: 'Unable to submit expense' });
    }
  }
);

financeComplianceRouter.post(
  '/expenses/:id/review',
  requireAuth,
  requireOrgContext,
  requirePermission('expenses:approve'),
  async (req: AuthRequest, res) => {
    const parsed = z
      .object({
        status: z.enum(['APPROVED', 'REJECTED']),
        rejectionReason: z.string().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid review decision' });
    if (parsed.data.status === 'REJECTED' && (!parsed.data.rejectionReason || parsed.data.rejectionReason.trim().length < 3)) {
      return res.status(400).json({ error: 'Rejection reason is required when rejecting an expense' });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const [existing] = await db
        .select()
        .from(expenses)
        .where(and(eq(expenses.id, req.params.id), eq(expenses.organizationId, orgId)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Expense not found' });

      const [updated] = await db
        .update(expenses)
        .set({
          status: parsed.data.status,
          rejectionReason: parsed.data.rejectionReason ?? null,
          reviewedByUserId: req.authUser!.id,
          updatedAt: new Date(),
        })
        .where(eq(expenses.id, existing.id))
        .returning();

      await createNotificationIfNew({
        organizationId: orgId,
        category: 'EXPENSE',
        severity: parsed.data.status === 'REJECTED' ? 'WARNING' : 'INFO',
        title: `Expense ${parsed.data.status}: ${existing.category}`,
        message: `${existing.currency} ${Number(existing.amount).toLocaleString()} (${existing.description})`,
        dedupKey: `exp_rev_${existing.id}_${parsed.data.status}`,
        entityType: 'EXPENSE',
        entityId: existing.id,
      });

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: `EXPENSE_${parsed.data.status}`,
        entityType: 'EXPENSE',
        entityId: updated.id,
        previousValues: { status: existing.status },
        newValues: { status: updated.status, rejectionReason: updated.rejectionReason },
        ipAddress: req.ip,
      });

      res.json({ expense: updated });
    } catch (error) {
      console.error('Review expense failed:', error);
      res.status(500).json({ error: 'Unable to review expense' });
    }
  }
);

// --- MAINTENANCE MANAGEMENT ---
financeComplianceRouter.get(
  '/maintenance',
  requireAuth,
  requireOrgContext,
  requirePermission('maintenance:read'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const includeArchived = req.query.includeArchived === 'true';
      const scheduleConditions = [eq(maintenanceSchedules.organizationId, orgId)];
      if (!includeArchived) {
        scheduleConditions.push(eq(maintenanceSchedules.isActive, true));
      }

      const [records, schedules] = await Promise.all([
        db
          .select({
            record: maintenanceRecords,
            vehicleReg: vehicles.registrationNumber,
            vehicleModel: sql<string>`concat(${vehicles.make}, ' ', ${vehicles.model})`,
          })
          .from(maintenanceRecords)
          .innerJoin(vehicles, eq(maintenanceRecords.vehicleId, vehicles.id))
          .where(eq(maintenanceRecords.organizationId, orgId))
          .orderBy(desc(maintenanceRecords.createdAt)),
        db
          .select({
            schedule: maintenanceSchedules,
            vehicleReg: vehicles.registrationNumber,
            currentOdometerKm: vehicles.currentOdometerKm,
          })
          .from(maintenanceSchedules)
          .innerJoin(vehicles, eq(maintenanceSchedules.vehicleId, vehicles.id))
          .where(and(...scheduleConditions))
          .orderBy(desc(maintenanceSchedules.isActive), asc(maintenanceSchedules.nextDueDate)),
      ]);

      res.json({
        records: records.map((r) => ({ ...r.record, vehicleReg: r.vehicleReg, vehicleModel: r.vehicleModel })),
        schedules: schedules.map((s) => ({
          ...s.schedule,
          vehicleReg: s.vehicleReg,
          currentOdometerKm: s.currentOdometerKm,
        })),
      });
    } catch (error) {
      console.error('Load maintenance failed:', error);
      res.status(500).json({ error: 'Unable to load maintenance records' });
    }
  }
);

const maintenanceSchema = z.object({
  vehicleId: z.string().uuid(),
  maintenanceType: z.enum(['PREVENTIVE', 'CORRECTIVE']).default('PREVENTIVE'),
  title: z.string().min(3).max(140),
  description: z.string().optional(),
  garageName: z.string().min(2).max(120),
  mechanicName: z.string().optional(),
  labourCost: z.coerce.number().min(0).default(0),
  partsCost: z.coerce.number().min(0).default(0),
  odometerAtServiceKm: z.coerce.number().int().min(0).optional(),
  downtimeHours: z.coerce.number().min(0).default(0),
  invoiceRef: z.string().optional(),
  scheduledDate: z.string().optional(),
  putVehicleInMaintenance: z.boolean().default(true),
});

financeComplianceRouter.post(
  '/maintenance/records',
  requireAuth,
  requireOrgContext,
  requirePermission('maintenance:write'),
  async (req: AuthRequest, res) => {
    const parsed = maintenanceSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid maintenance request', details: parsed.error.flatten() });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const d = parsed.data;
      const [veh] = await db
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.id, d.vehicleId), eq(vehicles.organizationId, orgId)))
        .limit(1);
      if (!veh) return res.status(404).json({ error: 'Vehicle not found' });

      if (d.odometerAtServiceKm !== undefined) {
        const odoCheck = validateMonotonicOdometer(d.odometerAtServiceKm, veh.currentOdometerKm);
        if (!odoCheck.valid) {
          return res.status(400).json({ error: odoCheck.reason });
        }
      }

      const resolvedServiceOdometer = d.odometerAtServiceKm ?? veh.currentOdometerKm;
      const totalCost = Math.round((d.labourCost + d.partsCost) * 100) / 100;
      const created = await db.transaction(async (tx) => {
        const [rec] = await tx
          .insert(maintenanceRecords)
          .values({
            organizationId: orgId,
            vehicleId: veh.id,
            maintenanceType: d.maintenanceType,
            title: d.title,
            description: d.description ?? null,
            garageName: d.garageName,
            mechanicName: d.mechanicName ?? null,
            labourCost: d.labourCost.toFixed(2),
            partsCost: d.partsCost.toFixed(2),
            totalCost: totalCost.toFixed(2),
            odometerAtServiceKm: resolvedServiceOdometer,
            downtimeHours: d.downtimeHours.toFixed(2),
            invoiceRef: d.invoiceRef ?? null,
            status: d.putVehicleInMaintenance ? 'IN_PROGRESS' : 'REQUESTED',
            scheduledDate: d.scheduledDate || new Date().toISOString().slice(0, 10),
          })
          .returning();

        const vehicleUpdate: Record<string, unknown> = { updatedAt: new Date() };
        if (d.putVehicleInMaintenance) {
          vehicleUpdate.status = 'Under Maintenance';
        }
        if (resolvedServiceOdometer > veh.currentOdometerKm) {
          vehicleUpdate.currentOdometerKm = resolvedServiceOdometer;
        }
        if (d.putVehicleInMaintenance || resolvedServiceOdometer > veh.currentOdometerKm) {
          await tx
            .update(vehicles)
            .set(vehicleUpdate)
            .where(eq(vehicles.id, veh.id));
        }
        return rec;
      });

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'MAINTENANCE_RECORDED',
        entityType: 'MAINTENANCE',
        entityId: created.id,
        newValues: { vehicle: veh.registrationNumber, title: d.title, totalCost },
        ipAddress: req.ip,
      });

      res.status(201).json({ record: created });
    } catch (error) {
      console.error('Create maintenance record failed:', error);
      res.status(500).json({ error: 'Unable to create maintenance work order' });
    }
  }
);

financeComplianceRouter.post(
  '/maintenance/records/:id/complete',
  requireAuth,
  requireOrgContext,
  requirePermission('maintenance:write'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const [existing] = await db
        .select()
        .from(maintenanceRecords)
        .where(and(eq(maintenanceRecords.id, req.params.id), eq(maintenanceRecords.organizationId, orgId)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Maintenance record not found' });

      const updated = await db.transaction(async (tx) => {
        const [rec] = await tx
          .update(maintenanceRecords)
          .set({
            status: 'COMPLETED',
            completedAt: new Date(),
            approvedByUserId: req.authUser!.id,
            updatedAt: new Date(),
          })
          .where(eq(maintenanceRecords.id, existing.id))
          .returning();

        const [veh] = await tx.select().from(vehicles).where(eq(vehicles.id, existing.vehicleId)).limit(1);
        if (veh && veh.status === 'Under Maintenance') {
          await tx
            .update(vehicles)
            .set({
              status: veh.isSafeToOperate ? 'Available' : 'Out of Service',
              condition: 'Good',
              nextServiceOdometerKm: veh.currentOdometerKm + veh.serviceIntervalKm,
              updatedAt: new Date(),
            })
            .where(eq(vehicles.id, veh.id));
        }

        return rec;
      });

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'MAINTENANCE_COMPLETED',
        entityType: 'MAINTENANCE',
        entityId: updated.id,
        ipAddress: req.ip,
      });

      res.json({ record: updated });
    } catch (error) {
      console.error('Complete maintenance failed:', error);
      res.status(500).json({ error: 'Unable to complete maintenance record' });
    }
  }
);

financeComplianceRouter.post(
  '/maintenance/schedules',
  requireAuth,
  requireOrgContext,
  requirePermission('maintenance:write'),
  async (req: AuthRequest, res) => {
    const parsed = z
      .object({
        vehicleId: z.string().uuid(),
        serviceType: z.string().min(3).max(120),
        intervalKm: z.coerce.number().int().min(500).optional().nullable(),
        intervalDays: z.coerce.number().int().min(7).optional().nullable(),
        nextDueOdometerKm: z.coerce.number().int().min(0).optional().nullable(),
        nextDueDate: z.string().optional().nullable(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid schedule payload' });

    try {
      const orgId = req.orgContext!.organizationId;
      const refCheck = await verifyTenantEntityRefs(orgId, { vehicleId: parsed.data.vehicleId });
      if (!refCheck.ok) {
        return res.status(refCheck.status).json({ error: refCheck.error });
      }

      const [created] = await db
        .insert(maintenanceSchedules)
        .values({
          organizationId: orgId,
          vehicleId: parsed.data.vehicleId,
          serviceType: parsed.data.serviceType.trim(),
          intervalKm: parsed.data.intervalKm ?? null,
          intervalDays: parsed.data.intervalDays ?? null,
          nextDueOdometerKm: parsed.data.nextDueOdometerKm ?? null,
          nextDueDate: parsed.data.nextDueDate || null,
          isActive: true,
        })
        .returning();

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'MAINTENANCE_SCHEDULE_CREATED',
        entityType: 'MAINTENANCE_SCHEDULE',
        entityId: created.id,
        newValues: { serviceType: created.serviceType, nextDueOdometerKm: created.nextDueOdometerKm, nextDueDate: created.nextDueDate },
        ipAddress: req.ip,
      });

      res.status(201).json({ schedule: created });
    } catch (error) {
      console.error('Create maintenance schedule failed:', error);
      res.status(500).json({ error: 'Unable to create service schedule' });
    }
  }
);

financeComplianceRouter.patch(
  '/maintenance/schedules/:id',
  requireAuth,
  requireOrgContext,
  requirePermission('maintenance:write'),
  async (req: AuthRequest, res) => {
    const parsed = z
      .object({
        serviceType: z.string().min(3).max(120).optional(),
        intervalKm: z.coerce.number().int().min(500).optional().nullable(),
        intervalDays: z.coerce.number().int().min(7).optional().nullable(),
        nextDueOdometerKm: z.coerce.number().int().min(0).optional().nullable(),
        nextDueDate: z.string().optional().nullable(),
        isActive: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid schedule update payload' });

    try {
      const orgId = req.orgContext!.organizationId;
      const [existing] = await db
        .select()
        .from(maintenanceSchedules)
        .where(and(eq(maintenanceSchedules.id, req.params.id), eq(maintenanceSchedules.organizationId, orgId)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Service schedule not found' });

      const d = parsed.data;
      const [updated] = await db
        .update(maintenanceSchedules)
        .set({
          ...(d.serviceType !== undefined ? { serviceType: d.serviceType.trim() } : {}),
          ...(d.intervalKm !== undefined ? { intervalKm: d.intervalKm } : {}),
          ...(d.intervalDays !== undefined ? { intervalDays: d.intervalDays } : {}),
          ...(d.nextDueOdometerKm !== undefined ? { nextDueOdometerKm: d.nextDueOdometerKm } : {}),
          ...(d.nextDueDate !== undefined ? { nextDueDate: d.nextDueDate || null } : {}),
          ...(d.isActive !== undefined ? { isActive: d.isActive } : {}),
        })
        .where(and(eq(maintenanceSchedules.id, existing.id), eq(maintenanceSchedules.organizationId, orgId)))
        .returning();

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: d.isActive === false ? 'MAINTENANCE_SCHEDULE_ARCHIVED' : 'MAINTENANCE_SCHEDULE_UPDATED',
        entityType: 'MAINTENANCE_SCHEDULE',
        entityId: updated.id,
        previousValues: { serviceType: existing.serviceType, isActive: existing.isActive },
        newValues: { serviceType: updated.serviceType, isActive: updated.isActive, nextDueOdometerKm: updated.nextDueOdometerKm },
        ipAddress: req.ip,
      });

      res.json({ schedule: updated });
    } catch (error) {
      console.error('Update maintenance schedule failed:', error);
      res.status(500).json({ error: 'Unable to update service schedule' });
    }
  }
);

// --- INSPECTIONS & INCIDENTS ---
financeComplianceRouter.get(
  '/inspections',
  requireAuth,
  requireOrgContext,
  requirePermission('inspections:read'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const [inspectionRows, templates, incidentRows] = await Promise.all([
        db
          .select({
            inspection: inspections,
            vehicleReg: vehicles.registrationNumber,
            vehicleModel: sql<string>`concat(${vehicles.make}, ' ', ${vehicles.model})`,
            driverName: drivers.fullName,
          })
          .from(inspections)
          .innerJoin(vehicles, eq(inspections.vehicleId, vehicles.id))
          .leftJoin(drivers, eq(inspections.driverId, drivers.id))
          .where(eq(inspections.organizationId, orgId))
          .orderBy(desc(inspections.inspectedAt)),
        db.select().from(inspectionTemplates).where(eq(inspectionTemplates.organizationId, orgId)),
        db
          .select({
            incident: incidents,
            vehicleReg: vehicles.registrationNumber,
            driverName: drivers.fullName,
          })
          .from(incidents)
          .innerJoin(vehicles, eq(incidents.vehicleId, vehicles.id))
          .leftJoin(drivers, eq(incidents.driverId, drivers.id))
          .where(eq(incidents.organizationId, orgId))
          .orderBy(desc(incidents.reportedAt)),
      ]);

      res.json({
        inspections: inspectionRows.map((r) => ({
          ...r.inspection,
          vehicleReg: r.vehicleReg,
          vehicleModel: r.vehicleModel,
          driverName: r.driverName,
        })),
        templates,
        incidents: incidentRows.map((i) => ({ ...i.incident, vehicleReg: i.vehicleReg, driverName: i.driverName })),
      });
    } catch (error) {
      console.error('Load inspections failed:', error);
      res.status(500).json({ error: 'Unable to load inspections' });
    }
  }
);

const submitInspectionSchema = z.object({
  vehicleId: z.string().uuid(),
  driverId: z.string().uuid().optional().nullable(),
  tripId: z.string().uuid().optional().nullable(),
  inspectionType: z.enum(['PRE_TRIP', 'POST_TRIP', 'PERIODIC']).default('PRE_TRIP'),
  odometerKm: z.coerce.number().int().min(0),
  damageNotes: z.string().optional(),
  items: z
    .array(
      z.object({
        key: z.string(),
        label: z.string(),
        category: z.string(),
        status: z.enum(['PASS', 'FAIL', 'NA']),
        critical: z.boolean().default(false),
        notes: z.string().optional(),
      })
    )
    .min(1),
});

financeComplianceRouter.post(
  '/inspections',
  requireAuth,
  requireOrgContext,
  requirePermission('inspections:submit'),
  async (req: AuthRequest, res) => {
    const parsed = submitInspectionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid inspection checklist', details: parsed.error.flatten() });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const d = parsed.data;

      const [veh] = await db
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.id, d.vehicleId), eq(vehicles.organizationId, orgId)))
        .limit(1);
      if (!veh) return res.status(404).json({ error: 'Vehicle not found' });

      const odoCheck = validateMonotonicOdometer(d.odometerKm, veh.currentOdometerKm);
      if (!odoCheck.valid) {
        return res.status(400).json({ error: odoCheck.reason });
      }

      const refCheck = await verifyTenantEntityRefs(orgId, {
        driverId: d.driverId,
        tripId: d.tripId,
      });
      if (!refCheck.ok) {
        return res.status(refCheck.status).json({ error: refCheck.error });
      }

      const hasAnyFail = d.items.some((item) => item.status === 'FAIL');
      const hasCriticalFailure = d.items.some((item) => item.status === 'FAIL' && item.critical);
      const overallResult = hasAnyFail ? 'FAIL' : 'PASS';

      const created = await db.transaction(async (tx) => {
        const [insp] = await tx
          .insert(inspections)
          .values({
            organizationId: orgId,
            vehicleId: veh.id,
            driverId: d.driverId ?? null,
            tripId: d.tripId ?? null,
            inspectionType: d.inspectionType,
            odometerKm: d.odometerKm,
            itemsJson: d.items,
            overallResult,
            hasCriticalFailure,
            damageNotes: d.damageNotes ?? null,
            approvalStatus: hasCriticalFailure ? 'FLAGGED' : 'APPROVED',
          })
          .returning();

        const vehicleUpdate: Record<string, unknown> = { updatedAt: new Date() };
        if (d.odometerKm > veh.currentOdometerKm) {
          vehicleUpdate.currentOdometerKm = d.odometerKm;
        }
        if (hasCriticalFailure) {
          vehicleUpdate.isSafeToOperate = false;
          vehicleUpdate.status = 'Out of Service';
          vehicleUpdate.condition = 'Critical Inspection Failure';
        }
        if (hasCriticalFailure || d.odometerKm > veh.currentOdometerKm) {
          await tx
            .update(vehicles)
            .set(vehicleUpdate)
            .where(eq(vehicles.id, veh.id));
        }

        return insp;
      });

      if (hasCriticalFailure) {
        await createNotificationIfNew({
          organizationId: orgId,
          category: 'INSPECTION',
          severity: 'CRITICAL',
          title: `Critical Inspection Failure: ${veh.registrationNumber}`,
          message: `Vehicle flagged unsafe after ${d.inspectionType} checklist. Dispatch blocked until cleared by Maintenance/Fleet Manager.`,
          dedupKey: `crit_insp_${created.id}`,
          entityType: 'VEHICLE',
          entityId: veh.id,
        });
      }

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: hasCriticalFailure ? 'INSPECTION_CRITICAL_FAIL' : 'INSPECTION_SUBMITTED',
        entityType: 'INSPECTION',
        entityId: created.id,
        newValues: { vehicle: veh.registrationNumber, overallResult, hasCriticalFailure },
        ipAddress: req.ip,
      });

      res.status(201).json({ inspection: created });
    } catch (error) {
      console.error('Submit inspection failed:', error);
      res.status(500).json({ error: 'Unable to record inspection' });
    }
  }
);

financeComplianceRouter.post(
  '/inspections/:id/clear',
  requireAuth,
  requireOrgContext,
  requirePermission('inspections:approve'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const [existing] = await db
        .select()
        .from(inspections)
        .where(and(eq(inspections.id, req.params.id), eq(inspections.organizationId, orgId)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Inspection not found' });

      const updated = await db.transaction(async (tx) => {
        const [insp] = await tx
          .update(inspections)
          .set({ approvalStatus: 'CLEARED', reviewedByUserId: req.authUser!.id })
          .where(eq(inspections.id, existing.id))
          .returning();

        await tx
          .update(vehicles)
          .set({
            isSafeToOperate: true,
            status: 'Available',
            condition: 'Good',
            updatedAt: new Date(),
          })
          .where(eq(vehicles.id, existing.vehicleId));
        return insp;
      });

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'VEHICLE_CLEARED_SAFE',
        entityType: 'INSPECTION',
        entityId: updated.id,
        ipAddress: req.ip,
      });

      res.json({ inspection: updated });
    } catch (error) {
      console.error('Clear inspection failed:', error);
      res.status(500).json({ error: 'Unable to clear inspection' });
    }
  }
);

financeComplianceRouter.post(
  '/incidents',
  requireAuth,
  requireOrgContext,
  requirePermission('inspections:submit'),
  async (req: AuthRequest, res) => {
    const parsed = z
      .object({
        vehicleId: z.string().uuid(),
        driverId: z.string().uuid().optional().nullable(),
        tripId: z.string().uuid().optional().nullable(),
        severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).default('MEDIUM'),
        title: z.string().min(3).max(140),
        description: z.string().min(5).max(500),
        location: z.string().max(140).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid incident report' });

    try {
      const orgId = req.orgContext!.organizationId;
      const refCheck = await verifyTenantEntityRefs(orgId, {
        vehicleId: parsed.data.vehicleId,
        driverId: parsed.data.driverId,
        tripId: parsed.data.tripId,
      });
      if (!refCheck.ok) {
        return res.status(refCheck.status).json({ error: refCheck.error });
      }
      const [created] = await db
        .insert(incidents)
        .values({ organizationId: orgId, ...parsed.data })
        .returning();

      await createNotificationIfNew({
        organizationId: orgId,
        category: 'INCIDENT',
        severity: parsed.data.severity === 'CRITICAL' || parsed.data.severity === 'HIGH' ? 'CRITICAL' : 'WARNING',
        title: `Incident Reported: ${parsed.data.title}`,
        message: parsed.data.description,
        dedupKey: `inc_${created.id}`,
        entityType: 'INCIDENT',
        entityId: created.id,
      });

      res.status(201).json({ incident: created });
    } catch (error) {
      console.error('Report incident failed:', error);
      res.status(500).json({ error: 'Unable to report incident' });
    }
  }
);

// --- GPS TRACKING & GEOFENCES ---
financeComplianceRouter.get(
  '/tracking/fleet',
  requireAuth,
  requireOrgContext,
  requirePermission('tracking:read'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const [fleetVehicles, orgGeofences, recentLocations] = await Promise.all([
        db
          .select()
          .from(vehicles)
          .where(and(eq(vehicles.organizationId, orgId), eq(vehicles.isArchived, false))),
        db.select().from(geofences).where(eq(geofences.organizationId, orgId)),
        db
          .select()
          .from(tripLocations)
          .where(eq(tripLocations.organizationId, orgId))
          .orderBy(desc(tripLocations.recordedAt))
          .limit(80),
      ]);

      res.json({
        vehicles: fleetVehicles,
        geofences: orgGeofences,
        recentLocations,
      });
    } catch (error) {
      console.error('Load tracking fleet failed:', error);
      res.status(500).json({ error: 'Unable to load tracking telemetry' });
    }
  }
);

const ingestSchema = z.object({
  vehicleId: z.string().uuid(),
  tripId: z.string().uuid().optional().nullable(),
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  speedKmh: z.coerce.number().min(0).max(240).default(0),
  heading: z.coerce.number().int().min(0).max(360).default(0),
  source: z.enum(['MANUAL', 'SIMULATED', 'HARDWARE_GPS']).default('MANUAL'),
});

financeComplianceRouter.post(
  '/tracking/ingest',
  requireAuth,
  requireOrgContext,
  requirePermission('tracking:write'),
  async (req: AuthRequest, res) => {
    const parsed = ingestSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid telemetry coordinates' });

    try {
      const orgId = req.orgContext!.organizationId;
      const d = parsed.data;
      const [veh] = await db
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.id, d.vehicleId), eq(vehicles.organizationId, orgId)))
        .limit(1);
      if (!veh) return res.status(404).json({ error: 'Vehicle not found' });

      const [ping] = await db
        .insert(tripLocations)
        .values({
          organizationId: orgId,
          vehicleId: veh.id,
          tripId: d.tripId ?? null,
          lat: d.lat.toFixed(6),
          lng: d.lng.toFixed(6),
          speedKmh: d.speedKmh.toFixed(2),
          heading: d.heading,
          source: d.source,
        })
        .returning();

      await db
        .update(vehicles)
        .set({
          lastLat: d.lat.toFixed(6),
          lastLng: d.lng.toFixed(6),
          lastSpeedKmh: d.speedKmh.toFixed(2),
          lastLocationSource: d.source,
          lastLocationAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(vehicles.id, veh.id));

      // Evaluate geofence proximity using unified service
      const geofenceEvents = await evaluateVehicleGeofences({
        organizationId: orgId,
        vehicleId: veh.id,
        registrationNumber: veh.registrationNumber,
        prevLat: veh.lastLat,
        prevLng: veh.lastLng,
        currLat: d.lat,
        currLng: d.lng,
        source: d.source,
      });

      broadcastToOrganization(orgId, {
        type: 'location:updated',
        payload: {
          vehicleId: veh.id,
          registrationNumber: veh.registrationNumber,
          lat: d.lat,
          lng: d.lng,
          speedKmh: d.speedKmh,
          source: d.source,
          recordedAt: ping.recordedAt,
          geofenceEvents,
        },
      });

      res.status(201).json({ ping, geofenceEvents });
    } catch (error) {
      console.error('GPS ingest failed:', error);
      res.status(500).json({ error: 'Unable to ingest telemetry ping' });
    }
  }
);

financeComplianceRouter.post(
  '/tracking/simulate/step',
  requireAuth,
  requireOrgContext,
  requirePermission('tracking:write'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const activeTrips = await db
        .select()
        .from(trips)
        .where(and(eq(trips.organizationId, orgId), eq(trips.status, 'IN_PROGRESS')));

      const updates: Array<Record<string, unknown>> = [];
      for (const trip of activeTrips) {
        if (!trip.vehicleId) continue;
        const [veh] = await db.select().from(vehicles).where(eq(vehicles.id, trip.vehicleId)).limit(1);
        if (!veh) continue;

        const currLat = Number(veh.lastLat || trip.departureLat || -1.3219);
        const currLng = Number(veh.lastLng || trip.departureLng || 36.8902);
        const destLat = Number(trip.destinationLat || -4.0435);
        const destLng = Number(trip.destinationLng || 39.6682);

        const nextLat = currLat + (destLat - currLat) * 0.08;
        const nextLng = currLng + (destLng - currLng) * 0.08;
        const speedKmh = Math.round((58 + Math.random() * 24) * 10) / 10;

        await db.insert(tripLocations).values({
          organizationId: orgId,
          vehicleId: veh.id,
          tripId: trip.id,
          lat: nextLat.toFixed(6),
          lng: nextLng.toFixed(6),
          speedKmh: speedKmh.toFixed(2),
          heading: 135,
          source: 'SIMULATED',
        });

        await db
          .update(vehicles)
          .set({
            lastLat: nextLat.toFixed(6),
            lastLng: nextLng.toFixed(6),
            lastSpeedKmh: speedKmh.toFixed(2),
            lastLocationSource: 'SIMULATED',
            lastLocationAt: new Date(),
          })
          .where(eq(vehicles.id, veh.id));

        const geofenceEvents = await evaluateVehicleGeofences({
          organizationId: orgId,
          vehicleId: veh.id,
          registrationNumber: veh.registrationNumber,
          prevLat: veh.lastLat,
          prevLng: veh.lastLng,
          currLat: nextLat,
          currLng: nextLng,
          source: 'SIMULATED',
        });

        const payload = {
          vehicleId: veh.id,
          registrationNumber: veh.registrationNumber,
          lat: nextLat,
          lng: nextLng,
          speedKmh,
          source: 'SIMULATED',
          recordedAt: new Date().toISOString(),
          geofenceEvents,
        };
        updates.push(payload);
        broadcastToOrganization(orgId, { type: 'location:updated', payload });
      }

      res.json({ simulatedCount: updates.length, updates });
    } catch (error) {
      console.error('Simulation step failed:', error);
      res.status(500).json({ error: 'Unable to step GPS simulation' });
    }
  }
);

financeComplianceRouter.get(
  '/tracking/trips/:tripId/replay',
  requireAuth,
  requireOrgContext,
  requirePermission('tracking:read'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const [tripRow] = await db
        .select({
          trip: trips,
          vehicleReg: vehicles.registrationNumber,
          vehicleMake: vehicles.make,
          vehicleModel: vehicles.model,
          driverName: drivers.fullName,
        })
        .from(trips)
        .leftJoin(vehicles, eq(trips.vehicleId, vehicles.id))
        .leftJoin(drivers, eq(trips.driverId, drivers.id))
        .where(and(eq(trips.id, req.params.tripId), eq(trips.organizationId, orgId)))
        .limit(1);

      if (!tripRow) return res.status(404).json({ error: 'Trip not found' });

      const [rawLocations, orgGeofences, tripSamples] = await Promise.all([
        db
          .select()
          .from(tripLocations)
          .where(and(eq(tripLocations.organizationId, orgId), eq(tripLocations.tripId, tripRow.trip.id)))
          .orderBy(asc(tripLocations.recordedAt)),
        db.select().from(geofences).where(and(eq(geofences.organizationId, orgId), eq(geofences.isActive, true))),
        tripRow.trip.vehicleId
          ? db
              .select()
              .from(telematicsSamples)
              .where(
                and(
                  eq(telematicsSamples.organizationId, orgId),
                  eq(telematicsSamples.vehicleId, tripRow.trip.vehicleId)
                )
              )
              .orderBy(desc(telematicsSamples.recordedAt))
              .limit(200)
          : Promise.resolve([]),
      ]);

      // Fallback synthetic anchor points if trip has departure/destination coordinates but zero GPS pings yet
      const baseLocations =
        rawLocations.length > 0
          ? rawLocations
          : tripRow.trip.departureLat && tripRow.trip.destinationLat
            ? [
                {
                  id: `${tripRow.trip.id}-start`,
                  lat: tripRow.trip.departureLat,
                  lng: tripRow.trip.departureLng || '36.890200',
                  speedKmh: '0',
                  heading: 0,
                  source: 'PLANNED_ORIGIN',
                  recordedAt: tripRow.trip.actualDeparture || tripRow.trip.plannedDeparture,
                },
                {
                  id: `${tripRow.trip.id}-end`,
                  lat: tripRow.trip.destinationLat,
                  lng: tripRow.trip.destinationLng || '39.668200',
                  speedKmh: '0',
                  heading: 0,
                  source: 'PLANNED_DEST',
                  recordedAt: tripRow.trip.actualArrival || tripRow.trip.plannedArrival,
                },
              ]
            : [];

      const waypoints = baseLocations.map((pt, idx) => {
        const ptTime = new Date(pt.recordedAt).getTime();
        let matchedSample: (typeof tripSamples)[number] | null = null;
        let bestDelta = 15 * 60 * 1000;
        for (const s of tripSamples) {
          const delta = Math.abs(new Date(s.recordedAt).getTime() - ptTime);
          if (delta <= bestDelta) {
            bestDelta = delta;
            matchedSample = s;
          }
        }
        return {
          index: idx,
          id: pt.id,
          lat: Number(pt.lat),
          lng: Number(pt.lng),
          speedKmh: Number(pt.speedKmh || matchedSample?.speedKmh || 0),
          heading: Number(pt.heading || 0),
          source: pt.source,
          recordedAt: new Date(pt.recordedAt).toISOString(),
          rpm: matchedSample ? matchedSample.rpm : null,
          fuelRateLph: matchedSample?.fuelRateLph ? Number(matchedSample.fuelRateLph) : null,
          fuelLevelPct: matchedSample?.fuelLevelPct ? Number(matchedSample.fuelLevelPct) : null,
          coolantTempC: matchedSample?.coolantTempC ? Number(matchedSample.coolantTempC) : null,
          instantKmPerL: matchedSample?.instantKmPerL ? Number(matchedSample.instantKmPerL) : null,
        };
      });

      const speeds = waypoints.map((w) => w.speedKmh).filter((s) => s > 0);
      res.json({
        trip: {
          ...tripRow.trip,
          vehicleReg: tripRow.vehicleReg,
          vehicleModel: tripRow.vehicleMake ? `${tripRow.vehicleMake} ${tripRow.vehicleModel}` : null,
          driverName: tripRow.driverName,
        },
        waypoints,
        geofences: orgGeofences,
        summary: {
          waypointCount: waypoints.length,
          hasLiveTrace: rawLocations.length > 0,
          maxSpeedKmh: speeds.length ? Math.max(...speeds) : 0,
          avgSpeedKmh: speeds.length
            ? Number((speeds.reduce((a, b) => a + b, 0) / speeds.length).toFixed(1))
            : 0,
        },
      });
    } catch (error) {
      console.error('Trip replay query failed:', error);
      res.status(500).json({ error: 'Unable to load trip replay telemetry' });
    }
  }
);

financeComplianceRouter.post(
  '/tracking/geofences',
  requireAuth,
  requireOrgContext,
  requirePermission('tracking:write'),
  async (req: AuthRequest, res) => {
    const parsed = z
      .object({
        name: z.string().min(2).max(100),
        zoneType: z.enum(['DEPOT', 'PORT', 'CHECKPOINT', 'CUSTOMER']).default('DEPOT'),
        centerLat: z.coerce.number().min(-90).max(90),
        centerLng: z.coerce.number().min(-180).max(180),
        radiusMeters: z.coerce.number().int().min(100).max(50000).default(1500),
        alertOnEntry: z.boolean().default(true),
        alertOnExit: z.boolean().default(true),
      })
      .safeParse(req.body);

    if (!parsed.success) return res.status(400).json({ error: 'Invalid geofence payload' });

    try {
      const [created] = await db
        .insert(geofences)
        .values({
          organizationId: req.orgContext!.organizationId,
          name: parsed.data.name,
          zoneType: parsed.data.zoneType,
          centerLat: parsed.data.centerLat.toFixed(6),
          centerLng: parsed.data.centerLng.toFixed(6),
          radiusMeters: parsed.data.radiusMeters,
          alertOnEntry: parsed.data.alertOnEntry,
          alertOnExit: parsed.data.alertOnExit,
        })
        .returning();

      res.status(201).json({ geofence: created });
    } catch (error) {
      console.error('Create geofence failed:', error);
      res.status(500).json({ error: 'Unable to create geofence' });
    }
  }
);
