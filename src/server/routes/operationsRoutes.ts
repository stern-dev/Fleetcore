import { Router } from 'express';
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  drivers,
  expenses,
  fuelTransactions,
  inspections,
  maintenanceRecords,
  routePlans,
  tripLocations,
  trips,
  tripStops,
  vehicleAssignments,
  vehicleCatalog,
  vehicles,
} from '../../db/schema.ts';
import { type AuthRequest, requireAuth, requireOrgContext, requirePermission } from '../auth.ts';
import { createNotificationIfNew, recordAuditLog } from '../audit.ts';
import { canTransitionTrip, hasPermission, type TripStatus } from '../../shared/rbac.ts';
import {
  assessCombinedDispatchCompliance,
  getRequiredTripTransitionPermissions,
  pickPriorityActiveTrip,
  validateMonotonicOdometer,
} from '../../shared/fleetIntegrity.ts';
import { validateDispatchOverride } from '../../shared/compliance.ts';
import { computePaginationMeta, slicePaginatedRows } from '../../shared/fleetIntelligence.ts';
import {
  canTransitionTripStop,
  sanitizeStopText,
  stripExpiredCoords,
  TRIP_STOP_STATUSES,
  type TripStopStatus,
} from '../../shared/routeOptimization.ts';
import { verifyTenantEntityRefs } from '../tenantGuards.ts';
import { buildCatalogScopeKey } from '../../shared/vehicleCatalog.ts';
import { ensureVehicleCatalogSeeded } from '../seed.ts';
import { AppError } from '../errors.ts';
import { assertVehicleQuota, getOrganizationUsageAndLimits } from '../quotas.ts';
import { broadcastToOrganization } from '../ws.ts';

export const operationsRouter = Router();

// --- VEHICLES ---
operationsRouter.get(
  '/vehicles',
  requireAuth,
  requireOrgContext,
  requirePermission('vehicles:read'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const search = String(req.query.search || '').trim();
      const status = String(req.query.status || '').trim();
      const category = String(req.query.category || '').trim();
      const includeArchived = req.query.archived === 'true';
      const sortBy = String(req.query.sortBy || 'createdAt');
      const sortDir = req.query.sortDir === 'asc' ? 'asc' : 'desc';
      const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
      const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || '20'), 10) || 20));

      const conditions = [eq(vehicles.organizationId, orgId)];
      if (!includeArchived) conditions.push(eq(vehicles.isArchived, false));
      if (status && status !== 'ALL') conditions.push(eq(vehicles.status, status));
      if (category && category !== 'ALL') conditions.push(eq(vehicles.category, category));
      if (search) {
        conditions.push(
          or(
            ilike(vehicles.registrationNumber, `%${search}%`),
            ilike(vehicles.make, `%${search}%`),
            ilike(vehicles.model, `%${search}%`),
            ilike(vehicles.chassisNumber, `%${search}%`)
          )!
        );
      }

      const sortColumn =
        sortBy === 'registrationNumber'
          ? vehicles.registrationNumber
          : sortBy === 'currentOdometerKm'
            ? vehicles.currentOdometerKm
            : sortBy === 'year'
              ? vehicles.year
              : vehicles.createdAt;

      const allRows = await db
        .select()
        .from(vehicles)
        .where(and(...conditions))
        .orderBy(sortDir === 'asc' ? asc(sortColumn) : desc(sortColumn));

      const total = allRows.length;
      const paginated = allRows.slice((page - 1) * limit, page * limit);

      let enrichedVehicles = paginated as Array<Record<string, unknown>>;
      if (paginated.length > 0) {
        const vehicleIds = paginated.map((v) => v.id);
        const [activeTripRows, activeAssignmentRows] = await Promise.all([
          db
            .select({
              id: trips.id,
              tripCode: trips.tripCode,
              status: trips.status,
              destination: trips.destination,
              vehicleId: trips.vehicleId,
              driverId: trips.driverId,
              driverName: drivers.fullName,
            })
            .from(trips)
            .leftJoin(drivers, eq(trips.driverId, drivers.id))
            .where(
              and(
                eq(trips.organizationId, orgId),
                inArray(trips.vehicleId, vehicleIds),
                inArray(trips.status, ['APPROVED', 'ASSIGNED', 'IN_PROGRESS'])
              )
            )
            .orderBy(desc(trips.updatedAt)),
          db
            .select({
              vehicleId: vehicleAssignments.vehicleId,
              driverId: vehicleAssignments.driverId,
              driverName: drivers.fullName,
            })
            .from(vehicleAssignments)
            .innerJoin(drivers, eq(vehicleAssignments.driverId, drivers.id))
            .where(
              and(
                eq(vehicleAssignments.organizationId, orgId),
                inArray(vehicleAssignments.vehicleId, vehicleIds),
                eq(vehicleAssignments.isActive, true)
              )
            )
            .orderBy(desc(vehicleAssignments.createdAt)),
        ]);

        const tripsByVehicle = new Map<string, typeof activeTripRows>();
        for (const t of activeTripRows) {
          if (!t.vehicleId) continue;
          const list = tripsByVehicle.get(t.vehicleId) || [];
          list.push(t);
          tripsByVehicle.set(t.vehicleId, list);
        }

        const assignmentByVehicle = new Map<string, (typeof activeAssignmentRows)[number]>();
        for (const a of activeAssignmentRows) {
          if (!assignmentByVehicle.has(a.vehicleId)) {
            assignmentByVehicle.set(a.vehicleId, a);
          }
        }

        enrichedVehicles = paginated.map((v) => {
          const bestTrip = pickPriorityActiveTrip(tripsByVehicle.get(v.id) || []);
          const assignment = assignmentByVehicle.get(v.id) || null;
          return {
            ...v,
            assignedDriverId: bestTrip?.driverId || assignment?.driverId || null,
            assignedDriverName: bestTrip?.driverName || assignment?.driverName || null,
            activeTrip: bestTrip
              ? {
                  id: bestTrip.id,
                  tripCode: bestTrip.tripCode,
                  status: bestTrip.status,
                  destination: bestTrip.destination,
                  driverId: bestTrip.driverId,
                  driverName: bestTrip.driverName,
                }
              : null,
          };
        });
      }

      const usage = await getOrganizationUsageAndLimits(orgId);

      res.json({
        vehicles: enrichedVehicles,
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
        usage,
      });
    } catch (error) {
      console.error('List vehicles failed:', error);
      res.status(500).json({ error: 'Unable to load vehicles' });
    }
  }
);

const vehicleUpdateSchema = z.object({
  registrationNumber: z.string().min(3).max(24).optional(),
  make: z.string().min(1).max(60).optional(),
  model: z.string().min(1).max(60).optional(),
  year: z.coerce.number().int().min(1980).max(2030).optional(),
  category: z.string().min(2).max(50).optional(),
  chassisNumber: z.string().min(3).max(64).optional(),
  engineNumber: z.string().min(3).max(64).optional(),
  fuelType: z.enum(['Diesel', 'Petrol', 'Hybrid', 'Electric']).optional(),
  transmission: z.enum(['Manual', 'Automatic']).optional(),
  departmentId: z.string().uuid().optional().nullable(),
  purchaseDate: z.string().optional().nullable(),
  purchasePrice: z.coerce.number().min(0).optional(),
  currentEstimatedValue: z.coerce.number().min(0).optional(),
  currentOdometerKm: z.coerce.number().int().min(0).optional(),
  condition: z.string().optional(),
  status: z
    .enum(['Available', 'Assigned', 'On Trip', 'Under Maintenance', 'Inactive', 'Out of Service'])
    .optional(),
  insuranceProvider: z.string().optional().nullable(),
  insurancePolicyNo: z.string().optional().nullable(),
  insuranceExpiry: z.string().optional().nullable(),
  ntsaInspectionExpiry: z.string().optional().nullable(),
  serviceIntervalKm: z.coerce.number().int().min(1000).optional(),
  nextServiceOdometerKm: z.coerce.number().int().min(0).optional(),
  nextServiceDate: z.string().optional().nullable(),
  photoUrl: z.string().optional().nullable(),
  isArchived: z.boolean().optional(),
  isSafeToOperate: z.boolean().optional(),
});

const vehicleSchema = z.object({
  registrationNumber: z.string().min(3).max(24),
  make: z.string().min(1).max(60),
  model: z.string().min(1).max(60),
  year: z.coerce.number().int().min(1980).max(2030),
  category: z.string().min(2).max(50).default('Cargo Truck'),
  chassisNumber: z.string().min(3).max(64),
  engineNumber: z.string().min(3).max(64),
  fuelType: z.enum(['Diesel', 'Petrol', 'Hybrid', 'Electric']).default('Diesel'),
  transmission: z.enum(['Manual', 'Automatic']).default('Manual'),
  departmentId: z.string().uuid().optional().nullable(),
  purchaseDate: z.string().optional().nullable(),
  purchasePrice: z.coerce.number().min(0).default(0),
  currentEstimatedValue: z.coerce.number().min(0).default(0),
  currentOdometerKm: z.coerce.number().int().min(0).default(0),
  condition: z.string().default('Good'),
  status: z
    .enum(['Available', 'Assigned', 'On Trip', 'Under Maintenance', 'Inactive', 'Out of Service'])
    .default('Available'),
  insuranceProvider: z.string().optional().nullable(),
  insurancePolicyNo: z.string().optional().nullable(),
  insuranceExpiry: z.string().optional().nullable(),
  ntsaInspectionExpiry: z.string().optional().nullable(),
  serviceIntervalKm: z.coerce.number().int().min(1000).default(10000),
  nextServiceOdometerKm: z.coerce.number().int().min(0).default(10000),
  nextServiceDate: z.string().optional().nullable(),
  photoUrl: z.string().optional().nullable(),
});

operationsRouter.post(
  '/vehicles',
  requireAuth,
  requireOrgContext,
  requirePermission('vehicles:write'),
  async (req: AuthRequest, res) => {
    const parsed = vehicleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid vehicle details', details: parsed.error.flatten() });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const regNormalized = parsed.data.registrationNumber.trim().toUpperCase();

      await assertVehicleQuota(orgId);

      const duplicate = await db
        .select({ id: vehicles.id })
        .from(vehicles)
        .where(and(eq(vehicles.organizationId, orgId), eq(vehicles.registrationNumber, regNormalized)))
        .limit(1);

      if (duplicate.length > 0) {
        return res.status(409).json({ error: `Vehicle ${regNormalized} is already registered in this organization.` });
      }

      const cleanMake = parsed.data.make.trim();
      const cleanModel = parsed.data.model.trim();

      const [created] = await db
        .insert(vehicles)
        .values({
          organizationId: orgId,
          departmentId: parsed.data.departmentId ?? null,
          registrationNumber: regNormalized,
          make: cleanMake,
          model: cleanModel,
          year: parsed.data.year,
          category: parsed.data.category,
          chassisNumber: parsed.data.chassisNumber.trim(),
          engineNumber: parsed.data.engineNumber.trim(),
          fuelType: parsed.data.fuelType,
          transmission: parsed.data.transmission,
          purchaseDate: parsed.data.purchaseDate ?? null,
          purchasePrice: parsed.data.purchasePrice.toFixed(2),
          currentEstimatedValue: parsed.data.currentEstimatedValue.toFixed(2),
          currentOdometerKm: parsed.data.currentOdometerKm,
          condition: parsed.data.condition,
          status: parsed.data.status,
          insuranceProvider: parsed.data.insuranceProvider ?? null,
          insurancePolicyNo: parsed.data.insurancePolicyNo ?? null,
          insuranceExpiry: parsed.data.insuranceExpiry ?? null,
          ntsaInspectionExpiry: parsed.data.ntsaInspectionExpiry ?? null,
          serviceIntervalKm: parsed.data.serviceIntervalKm,
          nextServiceOdometerKm:
            parsed.data.nextServiceOdometerKm || parsed.data.currentOdometerKm + parsed.data.serviceIntervalKm,
          nextServiceDate: parsed.data.nextServiceDate ?? null,
          photoUrl: parsed.data.photoUrl || '/src/assets/images/fleet_vehicle_truck_1796553183071.jpg',
          lastLat: '-1.321900',
          lastLng: '36.890200',
          lastLocationSource: 'MANUAL',
        })
        .returning();

      // Auto-save custom make/model into the organization's catalog if not already present
      await ensureVehicleCatalogSeeded();
      const systemScopeKey = buildCatalogScopeKey(null, cleanMake, cleanModel);
      const orgScopeKey = buildCatalogScopeKey(orgId, cleanMake, cleanModel);
      const existingCatalog = await db
        .select({ id: vehicleCatalog.id })
        .from(vehicleCatalog)
        .where(inArray(vehicleCatalog.scopeKey, [systemScopeKey, orgScopeKey]))
        .limit(1);

      let catalogSaved = false;
      if (existingCatalog.length === 0) {
        await db
          .insert(vehicleCatalog)
          .values({
            organizationId: orgId,
            scopeKey: orgScopeKey,
            make: cleanMake,
            model: cleanModel,
            defaultCategory: parsed.data.category,
            defaultFuelType: parsed.data.fuelType,
            defaultTransmission: parsed.data.transmission,
            segment: 'Custom Fleet Entry',
            isSystem: false,
          })
          .onConflictDoNothing({ target: vehicleCatalog.scopeKey });
        catalogSaved = true;
      }

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'VEHICLE_REGISTERED',
        entityType: 'VEHICLE',
        entityId: created.id,
        newValues: { registrationNumber: created.registrationNumber, make: created.make, model: created.model },
        ipAddress: req.ip,
      });

      res.status(201).json({ vehicle: created, catalogSaved });
    } catch (error) {
      if (error instanceof AppError) {
        return res.status(error.status).json({
          error: error.message,
          code: error.code,
          requestId: req.requestId || 'unknown',
          ...(error.details ? { details: error.details } : {}),
        });
      }
      console.error('Create vehicle failed:', error);
      res.status(500).json({ error: 'Unable to register vehicle', code: 'INTERNAL_ERROR' });
    }
  }
);

operationsRouter.get(
  '/vehicles/catalog',
  requireAuth,
  requireOrgContext,
  requirePermission('vehicles:read'),
  async (req: AuthRequest, res) => {
    try {
      await ensureVehicleCatalogSeeded();
      const orgId = req.orgContext!.organizationId;
      const rows = await db
        .select()
        .from(vehicleCatalog)
        .where(or(isNull(vehicleCatalog.organizationId), eq(vehicleCatalog.organizationId, orgId)))
        .orderBy(asc(vehicleCatalog.make), asc(vehicleCatalog.model));

      res.json({ catalog: rows });
    } catch (error) {
      console.error('Load vehicle catalog failed:', error);
      res.status(500).json({ error: 'Unable to load vehicle make/model catalog' });
    }
  }
);

operationsRouter.get(
  '/vehicles/:id',
  requireAuth,
  requireOrgContext,
  requirePermission('vehicles:read'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const [vehicle] = await db
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.id, req.params.id), eq(vehicles.organizationId, orgId)))
        .limit(1);

      if (!vehicle) return res.status(404).json({ error: 'Vehicle not found' });

      const [assignments, vehicleTrips, vehicleFuel, vehicleMaintenance, vehicleInspections, vehicleExpenses] =
        await Promise.all([
          db
            .select({ assignment: vehicleAssignments, driver: drivers })
            .from(vehicleAssignments)
            .innerJoin(drivers, eq(vehicleAssignments.driverId, drivers.id))
            .where(and(eq(vehicleAssignments.vehicleId, vehicle.id), eq(vehicleAssignments.organizationId, orgId)))
            .orderBy(desc(vehicleAssignments.startDate)),
          db
            .select()
            .from(trips)
            .where(and(eq(trips.vehicleId, vehicle.id), eq(trips.organizationId, orgId)))
            .orderBy(desc(trips.createdAt))
            .limit(20),
          db
            .select()
            .from(fuelTransactions)
            .where(and(eq(fuelTransactions.vehicleId, vehicle.id), eq(fuelTransactions.organizationId, orgId)))
            .orderBy(desc(fuelTransactions.purchasedAt))
            .limit(20),
          db
            .select()
            .from(maintenanceRecords)
            .where(and(eq(maintenanceRecords.vehicleId, vehicle.id), eq(maintenanceRecords.organizationId, orgId)))
            .orderBy(desc(maintenanceRecords.createdAt))
            .limit(20),
          db
            .select()
            .from(inspections)
            .where(and(eq(inspections.vehicleId, vehicle.id), eq(inspections.organizationId, orgId)))
            .orderBy(desc(inspections.inspectedAt))
            .limit(20),
          db
            .select()
            .from(expenses)
            .where(and(eq(expenses.vehicleId, vehicle.id), eq(expenses.organizationId, orgId)))
            .orderBy(desc(expenses.createdAt))
            .limit(20),
        ]);

      res.json({
        vehicle,
        assignments: assignments.map((a) => ({ ...a.assignment, driverName: a.driver.fullName, driverPhone: a.driver.phone })),
        trips: vehicleTrips,
        fuelTransactions: vehicleFuel,
        maintenanceRecords: vehicleMaintenance,
        inspections: vehicleInspections,
        expenses: vehicleExpenses,
      });
    } catch (error) {
      console.error('Get vehicle details failed:', error);
      res.status(500).json({ error: 'Unable to load vehicle profile' });
    }
  }
);

operationsRouter.patch(
  '/vehicles/:id',
  requireAuth,
  requireOrgContext,
  requirePermission('vehicles:write'),
  async (req: AuthRequest, res) => {
    const parsed = vehicleUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid vehicle update', details: parsed.error.flatten() });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const [existing] = await db
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.id, req.params.id), eq(vehicles.organizationId, orgId)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Vehicle not found' });

      const d = parsed.data;
      const updatePayload: Record<string, unknown> = { updatedAt: new Date() };
      if (d.registrationNumber !== undefined) updatePayload.registrationNumber = d.registrationNumber.trim().toUpperCase();
      if (d.make !== undefined) updatePayload.make = d.make;
      if (d.model !== undefined) updatePayload.model = d.model;
      if (d.year !== undefined) updatePayload.year = d.year;
      if (d.category !== undefined) updatePayload.category = d.category;
      if (d.condition !== undefined) updatePayload.condition = d.condition;
      if (d.status !== undefined) updatePayload.status = d.status;
      if (d.currentOdometerKm !== undefined) {
        if (d.currentOdometerKm < existing.currentOdometerKm) {
          return res.status(400).json({
            error: `Odometer reading cannot decrease below current ${existing.currentOdometerKm} km`,
          });
        }
        updatePayload.currentOdometerKm = d.currentOdometerKm;
      }
      if (d.insuranceProvider !== undefined) updatePayload.insuranceProvider = d.insuranceProvider;
      if (d.insurancePolicyNo !== undefined) updatePayload.insurancePolicyNo = d.insurancePolicyNo;
      if (d.insuranceExpiry !== undefined) updatePayload.insuranceExpiry = d.insuranceExpiry;
      if (d.ntsaInspectionExpiry !== undefined) updatePayload.ntsaInspectionExpiry = d.ntsaInspectionExpiry;
      if (d.nextServiceOdometerKm !== undefined) updatePayload.nextServiceOdometerKm = d.nextServiceOdometerKm;
      if (d.nextServiceDate !== undefined) updatePayload.nextServiceDate = d.nextServiceDate;
      if (d.isArchived !== undefined) updatePayload.isArchived = d.isArchived;
      if (d.isSafeToOperate !== undefined) updatePayload.isSafeToOperate = d.isSafeToOperate;

      const [updated] = await db
        .update(vehicles)
        .set(updatePayload)
        .where(and(eq(vehicles.id, existing.id), eq(vehicles.organizationId, orgId)))
        .returning();

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: d.isArchived ? 'VEHICLE_ARCHIVED' : 'VEHICLE_UPDATED',
        entityType: 'VEHICLE',
        entityId: updated.id,
        previousValues: existing,
        newValues: updated,
        ipAddress: req.ip,
      });

      res.json({ vehicle: updated });
    } catch (error) {
      console.error('Update vehicle failed:', error);
      res.status(500).json({ error: 'Unable to update vehicle' });
    }
  }
);

operationsRouter.post(
  '/vehicles/:id/assign',
  requireAuth,
  requireOrgContext,
  requirePermission('vehicles:write'),
  async (req: AuthRequest, res) => {
    const parsed = z.object({ driverId: z.string().uuid(), notes: z.string().optional() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Valid driverId is required' });

    try {
      const orgId = req.orgContext!.organizationId;
      const [vehicle] = await db
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.id, req.params.id), eq(vehicles.organizationId, orgId)))
        .limit(1);
      if (!vehicle) return res.status(404).json({ error: 'Vehicle not found' });
      if (!vehicle.isSafeToOperate || vehicle.status === 'Under Maintenance' || vehicle.status === 'Out of Service') {
        return res.status(400).json({ error: 'Cannot assign a vehicle that is unsafe, out of service, or under maintenance.' });
      }

      const [driver] = await db
        .select()
        .from(drivers)
        .where(and(eq(drivers.id, parsed.data.driverId), eq(drivers.organizationId, orgId)))
        .limit(1);
      if (!driver) return res.status(404).json({ error: 'Driver not found in this organization' });

      const assignment = await db.transaction(async (tx) => {
        await tx
          .update(vehicleAssignments)
          .set({ isActive: false, endDate: new Date() })
          .where(and(eq(vehicleAssignments.vehicleId, vehicle.id), eq(vehicleAssignments.isActive, true)));

        const [created] = await tx
          .insert(vehicleAssignments)
          .values({
            organizationId: orgId,
            vehicleId: vehicle.id,
            driverId: driver.id,
            assignedByUserId: req.authUser!.id,
            isActive: true,
            notes: parsed.data.notes || null,
          })
          .returning();

        if (vehicle.status === 'Available') {
          await tx
            .update(vehicles)
            .set({ status: 'Assigned', updatedAt: new Date() })
            .where(eq(vehicles.id, vehicle.id));
        }
        if (driver.availabilityStatus === 'Available') {
          await tx
            .update(drivers)
            .set({ availabilityStatus: 'Assigned', updatedAt: new Date() })
            .where(eq(drivers.id, driver.id));
        }

        return created;
      });

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'VEHICLE_ASSIGNED_TO_DRIVER',
        entityType: 'VEHICLE_ASSIGNMENT',
        entityId: assignment.id,
        newValues: { vehicleId: vehicle.id, driverId: driver.id },
        ipAddress: req.ip,
      });

      res.status(201).json({ assignment });
    } catch (error) {
      console.error('Vehicle assignment failed:', error);
      res.status(500).json({ error: 'Unable to assign driver to vehicle' });
    }
  }
);

// --- DRIVERS ---
operationsRouter.get(
  '/drivers',
  requireAuth,
  requireOrgContext,
  requirePermission('drivers:read'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const search = String(req.query.search || '').trim();
      const status = String(req.query.status || '').trim();

      const conditions = [eq(drivers.organizationId, orgId)];
      if (status && status !== 'ALL') conditions.push(eq(drivers.availabilityStatus, status));
      if (search) {
        conditions.push(
          or(
            ilike(drivers.fullName, `%${search}%`),
            ilike(drivers.licenceNumber, `%${search}%`),
            ilike(drivers.phone, `%${search}%`)
          )!
        );
      }

      const list = await db
        .select()
        .from(drivers)
        .where(and(...conditions))
        .orderBy(asc(drivers.fullName));

      res.json({ drivers: list });
    } catch (error) {
      console.error('List drivers failed:', error);
      res.status(500).json({ error: 'Unable to load drivers' });
    }
  }
);

const driverUpdateSchema = z.object({
  fullName: z.string().min(2).max(100).optional(),
  email: z.string().email().optional().nullable(),
  phone: z.string().min(6).max(30).optional(),
  nationalId: z.string().max(30).optional().nullable(),
  emergencyContactName: z.string().max(100).optional().nullable(),
  emergencyContactPhone: z.string().max(30).optional().nullable(),
  licenceNumber: z.string().min(4).max(40).optional(),
  licenceClass: z.string().min(1).max(20).optional(),
  licenceExpiry: z.string().min(8).optional(),
  availabilityStatus: z.enum(['Available', 'Assigned', 'On Trip', 'Off Duty', 'Suspended']).optional(),
  departmentId: z.string().uuid().optional().nullable(),
});

const driverSchema = z.object({
  fullName: z.string().min(2).max(100),
  email: z.string().email().optional().nullable(),
  phone: z.string().min(6).max(30),
  nationalId: z.string().max(30).optional().nullable(),
  emergencyContactName: z.string().max(100).optional().nullable(),
  emergencyContactPhone: z.string().max(30).optional().nullable(),
  licenceNumber: z.string().min(4).max(40),
  licenceClass: z.string().min(1).max(20).default('BCE'),
  licenceExpiry: z.string().min(8),
  availabilityStatus: z.enum(['Available', 'Assigned', 'On Trip', 'Off Duty', 'Suspended']).default('Available'),
  departmentId: z.string().uuid().optional().nullable(),
});

operationsRouter.post(
  '/drivers',
  requireAuth,
  requireOrgContext,
  requirePermission('drivers:write'),
  async (req: AuthRequest, res) => {
    const parsed = driverSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid driver details', details: parsed.error.flatten() });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const licenceNorm = parsed.data.licenceNumber.trim().toUpperCase();
      const existing = await db
        .select({ id: drivers.id })
        .from(drivers)
        .where(and(eq(drivers.organizationId, orgId), eq(drivers.licenceNumber, licenceNorm)))
        .limit(1);
      if (existing.length > 0) {
        return res.status(409).json({ error: `Driver with licence ${licenceNorm} already exists.` });
      }

      const [created] = await db
        .insert(drivers)
        .values({
          organizationId: orgId,
          departmentId: parsed.data.departmentId ?? null,
          fullName: parsed.data.fullName.trim(),
          email: parsed.data.email ?? null,
          phone: parsed.data.phone.trim(),
          nationalId: parsed.data.nationalId ?? null,
          emergencyContactName: parsed.data.emergencyContactName ?? null,
          emergencyContactPhone: parsed.data.emergencyContactPhone ?? null,
          licenceNumber: licenceNorm,
          licenceClass: parsed.data.licenceClass,
          licenceExpiry: parsed.data.licenceExpiry,
          availabilityStatus: parsed.data.availabilityStatus,
        })
        .returning();

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'DRIVER_REGISTERED',
        entityType: 'DRIVER',
        entityId: created.id,
        newValues: { fullName: created.fullName, licenceNumber: created.licenceNumber },
        ipAddress: req.ip,
      });

      res.status(201).json({ driver: created });
    } catch (error) {
      console.error('Create driver failed:', error);
      res.status(500).json({ error: 'Unable to register driver' });
    }
  }
);

operationsRouter.get(
  '/drivers/:id',
  requireAuth,
  requireOrgContext,
  requirePermission('drivers:read'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const [driver] = await db
        .select()
        .from(drivers)
        .where(and(eq(drivers.id, req.params.id), eq(drivers.organizationId, orgId)))
        .limit(1);
      if (!driver) return res.status(404).json({ error: 'Driver not found' });

      const [assignments, driverTrips, driverFuel, driverInspections] = await Promise.all([
        db
          .select({ assignment: vehicleAssignments, vehicle: vehicles })
          .from(vehicleAssignments)
          .innerJoin(vehicles, eq(vehicleAssignments.vehicleId, vehicles.id))
          .where(and(eq(vehicleAssignments.driverId, driver.id), eq(vehicleAssignments.organizationId, orgId)))
          .orderBy(desc(vehicleAssignments.startDate)),
        db
          .select()
          .from(trips)
          .where(and(eq(trips.driverId, driver.id), eq(trips.organizationId, orgId)))
          .orderBy(desc(trips.createdAt)),
        db
          .select()
          .from(fuelTransactions)
          .where(and(eq(fuelTransactions.driverId, driver.id), eq(fuelTransactions.organizationId, orgId)))
          .orderBy(desc(fuelTransactions.purchasedAt))
          .limit(15),
        db
          .select()
          .from(inspections)
          .where(and(eq(inspections.driverId, driver.id), eq(inspections.organizationId, orgId)))
          .orderBy(desc(inspections.inspectedAt))
          .limit(15),
      ]);

      const completedTrips = driverTrips.filter((t) => t.status === 'COMPLETED' || t.status === 'REVIEWED');
      const totalDistanceKm = completedTrips.reduce((sum, t) => sum + (t.distanceTravelledKm || 0), 0);

      res.json({
        driver,
        stats: {
          totalTrips: driverTrips.length,
          completedTrips: completedTrips.length,
          totalDistanceKm,
        },
        assignments: assignments.map((a) => ({
          ...a.assignment,
          registrationNumber: a.vehicle.registrationNumber,
          makeModel: `${a.vehicle.make} ${a.vehicle.model}`,
        })),
        trips: driverTrips,
        fuelTransactions: driverFuel,
        inspections: driverInspections,
      });
    } catch (error) {
      console.error('Get driver details failed:', error);
      res.status(500).json({ error: 'Unable to load driver profile' });
    }
  }
);

operationsRouter.patch(
  '/drivers/:id',
  requireAuth,
  requireOrgContext,
  requirePermission('drivers:write'),
  async (req: AuthRequest, res) => {
    const parsed = driverUpdateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid driver update' });

    try {
      const orgId = req.orgContext!.organizationId;
      const [updated] = await db
        .update(drivers)
        .set({ ...parsed.data, updatedAt: new Date() })
        .where(and(eq(drivers.id, req.params.id), eq(drivers.organizationId, orgId)))
        .returning();
      if (!updated) return res.status(404).json({ error: 'Driver not found' });
      res.json({ driver: updated });
    } catch (error) {
      console.error('Update driver failed:', error);
      res.status(500).json({ error: 'Unable to update driver' });
    }
  }
);

// --- TRIPS & DISPATCH ---
operationsRouter.get(
  '/trips',
  requireAuth,
  requireOrgContext,
  requirePermission('trips:read'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const status = String(req.query.status || '').trim();
      const search = String(req.query.search || '').trim();

      const conditions = [eq(trips.organizationId, orgId)];
      if (status && status !== 'ALL') conditions.push(eq(trips.status, status));
      if (search) {
        conditions.push(
          or(
            ilike(trips.tripCode, `%${search}%`),
            ilike(trips.departureLocation, `%${search}%`),
            ilike(trips.destination, `%${search}%`),
            ilike(trips.purpose, `%${search}%`)
          )!
        );
      }

      const rows = await db
        .select({
          trip: trips,
          vehicleReg: vehicles.registrationNumber,
          vehicleName: sql<string>`concat(${vehicles.make}, ' ', ${vehicles.model})`,
          driverName: drivers.fullName,
        })
        .from(trips)
        .leftJoin(vehicles, eq(trips.vehicleId, vehicles.id))
        .leftJoin(drivers, eq(trips.driverId, drivers.id))
        .where(and(...conditions))
        .orderBy(desc(trips.createdAt));

      const stopSummaryByTrip: Record<string, { total: number; completed: number; nextStopLabel: string | null }> = {};
      if (rows.length > 0) {
        const tripIds = rows.map((r) => r.trip.id);
        const allStops = await db
          .select({
            tripId: tripStops.tripId,
            label: tripStops.label,
            status: tripStops.status,
            sequenceOrder: tripStops.sequenceOrder,
          })
          .from(tripStops)
          .where(and(eq(tripStops.organizationId, orgId), inArray(tripStops.tripId, tripIds)))
          .orderBy(asc(tripStops.sequenceOrder));

        for (const s of allStops) {
          const entry = stopSummaryByTrip[s.tripId] ?? { total: 0, completed: 0, nextStopLabel: null };
          entry.total += 1;
          if (s.status === 'COMPLETED' || s.status === 'SKIPPED') {
            entry.completed += 1;
          } else if (entry.nextStopLabel === null) {
            entry.nextStopLabel = s.label;
          }
          stopSummaryByTrip[s.tripId] = entry;
        }
      }

      const mapped = rows.map((r) => {
        const summary = stopSummaryByTrip[r.trip.id];
        return {
          ...r.trip,
          vehicleReg: r.vehicleReg,
          vehicleName: r.vehicleName,
          driverName: r.driverName,
          stopCount: summary?.total ?? 0,
          completedStopCount: summary?.completed ?? 0,
          nextStopLabel: summary?.nextStopLabel ?? null,
        };
      });

      const hasPagination = req.query.page !== undefined || req.query.limit !== undefined;
      if (hasPagination) {
        const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
        const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || '25'), 10) || 25));
        const sliced = slicePaginatedRows(mapped, page, limit);
        return res.json({ trips: sliced.items, pagination: sliced.pagination });
      }

      res.json({
        trips: mapped,
        pagination: computePaginationMeta({ page: 1, limit: Math.max(1, mapped.length), total: mapped.length }),
      });
    } catch (error) {
      console.error('List trips failed:', error);
      res.status(500).json({ error: 'Unable to load trips' });
    }
  }
);

operationsRouter.get(
  '/trips/:id',
  requireAuth,
  requireOrgContext,
  requirePermission('trips:read'),
  async (req: AuthRequest, res) => {
    try {
      if (!z.string().uuid().safeParse(req.params.id).success) {
        return res.status(400).json({ error: 'Invalid trip identifier' });
      }
      const orgId = req.orgContext!.organizationId;
      const [row] = await db
        .select({
          trip: trips,
          vehicle: vehicles,
          driver: drivers,
        })
        .from(trips)
        .leftJoin(vehicles, eq(trips.vehicleId, vehicles.id))
        .leftJoin(drivers, eq(trips.driverId, drivers.id))
        .where(and(eq(trips.id, req.params.id), eq(trips.organizationId, orgId)))
        .limit(1);

      if (!row) return res.status(404).json({ error: 'Trip not found' });

      const [locations, tripExpenses, tripFuel, tripInspections, orderedStops, linkedPlans] = await Promise.all([
        db
          .select()
          .from(tripLocations)
          .where(and(eq(tripLocations.tripId, row.trip.id), eq(tripLocations.organizationId, orgId)))
          .orderBy(asc(tripLocations.recordedAt)),
        db
          .select()
          .from(expenses)
          .where(and(eq(expenses.tripId, row.trip.id), eq(expenses.organizationId, orgId))),
        db
          .select()
          .from(fuelTransactions)
          .where(and(eq(fuelTransactions.tripId, row.trip.id), eq(fuelTransactions.organizationId, orgId))),
        db
          .select()
          .from(inspections)
          .where(and(eq(inspections.tripId, row.trip.id), eq(inspections.organizationId, orgId))),
        db
          .select()
          .from(tripStops)
          .where(and(eq(tripStops.tripId, row.trip.id), eq(tripStops.organizationId, orgId)))
          .orderBy(asc(tripStops.sequenceOrder)),
        db
          .select({ id: routePlans.id, title: routePlans.title })
          .from(routePlans)
          .where(and(eq(routePlans.tripId, row.trip.id), eq(routePlans.organizationId, orgId)))
          .limit(1),
      ]);

      const stopsWithFreshCoords = orderedStops.map((s) => stripExpiredCoords(s));

      res.json({
        trip: row.trip,
        vehicle: row.vehicle,
        driver: row.driver,
        locations,
        stops: stopsWithFreshCoords,
        routePlan: linkedPlans[0] ?? null,
        expenses: tripExpenses,
        fuelTransactions: tripFuel,
        inspections: tripInspections,
      });
    } catch (error) {
      console.error('Get trip failed:', error);
      res.status(500).json({ error: 'Unable to load trip details' });
    }
  }
);

const createTripSchema = z.object({
  departureLocation: z.string().min(2).max(150),
  destination: z.string().min(2).max(150),
  plannedDeparture: z.string().min(8),
  plannedArrival: z.string().min(8),
  purpose: z.string().min(3).max(240),
  cargoOrPassengers: z.string().max(160).optional(),
  departmentId: z.string().uuid().optional().nullable(),
  vehicleId: z.string().uuid().optional().nullable(),
  driverId: z.string().uuid().optional().nullable(),
  departureLat: z.coerce.number().optional(),
  departureLng: z.coerce.number().optional(),
  destinationLat: z.coerce.number().optional(),
  destinationLng: z.coerce.number().optional(),
});

operationsRouter.post(
  '/trips',
  requireAuth,
  requireOrgContext,
  requirePermission('trips:request'),
  async (req: AuthRequest, res) => {
    const parsed = createTripSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid trip request', details: parsed.error.flatten() });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const d = parsed.data;
      const plannedDep = new Date(d.plannedDeparture);
      const plannedArr = new Date(d.plannedArrival);
      if (plannedArr <= plannedDep) {
        return res.status(400).json({ error: 'Planned arrival must be after planned departure' });
      }

      const refCheck = await verifyTenantEntityRefs(orgId, {
        departmentId: d.departmentId,
        vehicleId: d.vehicleId,
        driverId: d.driverId,
      });
      if (!refCheck.ok) {
        return res.status(refCheck.status).json({ error: refCheck.error });
      }

      const tripCode = `TRP-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 899)}`;
      const [created] = await db
        .insert(trips)
        .values({
          organizationId: orgId,
          tripCode,
          departmentId: d.departmentId ?? null,
          requestedByUserId: req.authUser!.id,
          vehicleId: d.vehicleId ?? null,
          driverId: d.driverId ?? null,
          departureLocation: d.departureLocation,
          destination: d.destination,
          departureLat: d.departureLat !== undefined ? d.departureLat.toFixed(6) : '-1.321900',
          departureLng: d.departureLng !== undefined ? d.departureLng.toFixed(6) : '36.890200',
          destinationLat: d.destinationLat !== undefined ? d.destinationLat.toFixed(6) : '-4.043500',
          destinationLng: d.destinationLng !== undefined ? d.destinationLng.toFixed(6) : '39.668200',
          plannedDeparture: plannedDep,
          plannedArrival: plannedArr,
          purpose: d.purpose,
          cargoOrPassengers: d.cargoOrPassengers || null,
          status: 'REQUESTED',
        })
        .returning();

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'TRIP_REQUESTED',
        entityType: 'TRIP',
        entityId: created.id,
        newValues: { tripCode: created.tripCode, destination: created.destination },
        ipAddress: req.ip,
      });

      res.status(201).json({ trip: created });
    } catch (error) {
      console.error('Create trip failed:', error);
      res.status(500).json({ error: 'Unable to submit trip request' });
    }
  }
);

const transitionSchema = z.object({
  targetStatus: z.enum(['APPROVED', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'REVIEWED', 'REJECTED', 'CANCELLED']),
  vehicleId: z.string().uuid().optional(),
  driverId: z.string().uuid().optional(),
  startOdometerKm: z.coerce.number().int().min(0).optional(),
  endOdometerKm: z.coerce.number().int().min(0).optional(),
  rejectionReason: z.string().optional(),
  completionNotes: z.string().optional(),
  complianceOverrideConfirmed: z.boolean().optional(),
  overrideReason: z.string().max(300).optional(),
});

operationsRouter.post(
  '/trips/:id/transition',
  requireAuth,
  requireOrgContext,
  async (req: AuthRequest, res) => {
    const parsed = transitionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid trip transition payload', details: parsed.error.flatten() });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const d = parsed.data;
      const target = d.targetStatus as TripStatus;

      const requiredPerms = getRequiredTripTransitionPermissions(target);
      const hasTargetPermission = requiredPerms.some((perm) =>
        hasPermission(req.orgContext!.role, perm, req.orgContext!.customPermissions)
      );
      if (!hasTargetPermission) {
        return res.status(403).json({
          error: `Forbidden: Missing permission (${requiredPerms.join(' or ')}) to transition trip to ${target}`,
        });
      }

      const [existing] = await db
        .select()
        .from(trips)
        .where(and(eq(trips.id, req.params.id), eq(trips.organizationId, orgId)))
        .limit(1);

      if (!existing) return res.status(404).json({ error: 'Trip not found' });

      if (!canTransitionTrip(existing.status, target)) {
        return res.status(400).json({
          error: `Invalid state transition from ${existing.status} to ${target}`,
        });
      }

      let complianceWarnings: string[] = [];
      let expiredComplianceItems: string[] = [];
      let complianceOverrideUsed = false;

      const result = await db.transaction(async (tx) => {
        const updateData: Record<string, unknown> = { status: target, updatedAt: new Date() };
        const chosenVehicleId = d.vehicleId || existing.vehicleId;
        const chosenDriverId = d.driverId || existing.driverId;

        if (target === 'APPROVED') {
          updateData.approvedByUserId = req.authUser!.id;
        }

        if (target === 'REJECTED' || target === 'CANCELLED') {
          if (!d.rejectionReason || d.rejectionReason.trim().length < 3) {
            throw new Error('VALIDATION:Please provide a reason for rejection or cancellation.');
          }
          updateData.rejectionReason = d.rejectionReason.trim();
        }

        if (target === 'ASSIGNED') {
          if (!chosenVehicleId || !chosenDriverId) {
            throw new Error('VALIDATION:Both vehicle and driver are required to assign a trip.');
          }

          const [veh] = await tx
            .select()
            .from(vehicles)
            .where(and(eq(vehicles.id, chosenVehicleId), eq(vehicles.organizationId, orgId)))
            .limit(1);
          const [drv] = await tx
            .select()
            .from(drivers)
            .where(and(eq(drivers.id, chosenDriverId), eq(drivers.organizationId, orgId)))
            .limit(1);

          if (!veh || !drv) throw new Error('VALIDATION:Selected vehicle or driver does not belong to this organization.');
          if (!veh.isSafeToOperate || veh.status === 'Under Maintenance' || veh.status === 'Out of Service') {
            throw new Error(`VALIDATION:Vehicle ${veh.registrationNumber} is flagged unsafe or under maintenance and cannot be dispatched.`);
          }

          const conflictingVehicleTrips = await tx
            .select({ id: trips.id, tripCode: trips.tripCode })
            .from(trips)
            .where(
              and(
                eq(trips.organizationId, orgId),
                eq(trips.vehicleId, veh.id),
                inArray(trips.status, ['ASSIGNED', 'IN_PROGRESS'])
              )
            );
          if (conflictingVehicleTrips.some((t) => t.id !== existing.id)) {
            throw new Error(`VALIDATION:Vehicle ${veh.registrationNumber} is already allocated to an active trip.`);
          }

          const conflictingDriverTrips = await tx
            .select({ id: trips.id })
            .from(trips)
            .where(
              and(
                eq(trips.organizationId, orgId),
                eq(trips.driverId, drv.id),
                inArray(trips.status, ['ASSIGNED', 'IN_PROGRESS'])
              )
            );
          if (conflictingDriverTrips.some((t) => t.id !== existing.id)) {
            throw new Error(`VALIDATION:Driver ${drv.fullName} is already assigned to an active trip.`);
          }

          const combinedCompliance = assessCombinedDispatchCompliance(veh, drv);
          if (combinedCompliance.requiresOverride) {
            const overrideCheck = validateDispatchOverride({
              hasExpiredDocuments: combinedCompliance.hasExpiredDocuments,
              requiresOverride: combinedCompliance.requiresOverride,
              complianceOverrideConfirmed: d.complianceOverrideConfirmed,
              overrideReason: d.overrideReason,
            });
            if (!overrideCheck.ok) {
              throw new Error(
                `VALIDATION:${overrideCheck.error} (${combinedCompliance.warnings.join(' ')})`
              );
            }
            complianceWarnings = combinedCompliance.warnings;
            expiredComplianceItems = combinedCompliance.expiredItems;
            complianceOverrideUsed = combinedCompliance.hasExpiredDocuments;
          }

          updateData.vehicleId = veh.id;
          updateData.driverId = drv.id;
          await tx.update(vehicles).set({ status: 'Assigned', updatedAt: new Date() }).where(eq(vehicles.id, veh.id));
          await tx.update(drivers).set({ availabilityStatus: 'Assigned', updatedAt: new Date() }).where(eq(drivers.id, drv.id));
        }

        if (target === 'IN_PROGRESS') {
          if (!chosenVehicleId || !chosenDriverId) {
            throw new Error('VALIDATION:Trip must have an assigned vehicle and driver before starting.');
          }
          const [veh] = await tx
            .select()
            .from(vehicles)
            .where(and(eq(vehicles.id, chosenVehicleId), eq(vehicles.organizationId, orgId)))
            .limit(1);
          if (!veh) {
            throw new Error('VALIDATION:Assigned vehicle not found in this organization.');
          }
          if (!veh.isSafeToOperate || veh.status === 'Under Maintenance' || veh.status === 'Out of Service') {
            throw new Error(
              `VALIDATION:Vehicle ${veh.registrationNumber} is flagged unsafe or under maintenance and cannot start dispatch.`
            );
          }
          const currentVehOdo = veh.currentOdometerKm ?? 0;
          const startOdo = d.startOdometerKm ?? currentVehOdo;
          if (d.startOdometerKm !== undefined) {
            const odoCheck = validateMonotonicOdometer(startOdo, currentVehOdo);
            if (!odoCheck.valid) {
              throw new Error(`VALIDATION:${odoCheck.reason}`);
            }
          }
          updateData.actualDeparture = new Date();
          updateData.startOdometerKm = startOdo;

          await tx
            .update(vehicles)
            .set({
              status: 'On Trip',
              ...(startOdo > currentVehOdo ? { currentOdometerKm: startOdo } : {}),
              updatedAt: new Date(),
            })
            .where(eq(vehicles.id, chosenVehicleId));
          await tx.update(drivers).set({ availabilityStatus: 'On Trip', updatedAt: new Date() }).where(eq(drivers.id, chosenDriverId));
        }

        if (target === 'COMPLETED') {
          const startOdo = existing.startOdometerKm ?? 0;
          const endOdo = d.endOdometerKm;
          let currentVehOdo = 0;
          if (chosenVehicleId) {
            const [veh] = await tx
              .select()
              .from(vehicles)
              .where(and(eq(vehicles.id, chosenVehicleId), eq(vehicles.organizationId, orgId)))
              .limit(1);
            currentVehOdo = veh?.currentOdometerKm ?? 0;
          }
          if (endOdo === undefined) {
            throw new Error(`VALIDATION:Ending odometer is required (minimum ${Math.max(startOdo, currentVehOdo).toLocaleString()} km).`);
          }
          const odoCheck = validateMonotonicOdometer(endOdo, currentVehOdo, startOdo);
          if (!odoCheck.valid) {
            throw new Error(`VALIDATION:${odoCheck.reason}`);
          }

          const distance = endOdo - startOdo;
          updateData.actualArrival = new Date();
          updateData.endOdometerKm = endOdo;
          updateData.distanceTravelledKm = distance;
          updateData.completionNotes = d.completionNotes || null;

          if (chosenVehicleId) {
            await tx
              .update(vehicles)
              .set({ status: 'Available', currentOdometerKm: endOdo, updatedAt: new Date() })
              .where(eq(vehicles.id, chosenVehicleId));
          }
          if (chosenDriverId) {
            await tx
              .update(drivers)
              .set({ availabilityStatus: 'Available', updatedAt: new Date() })
              .where(eq(drivers.id, chosenDriverId));
          }
        }

        if (target === 'CANCELLED') {
          if (chosenVehicleId) {
            const [veh] = await tx
              .select()
              .from(vehicles)
              .where(and(eq(vehicles.id, chosenVehicleId), eq(vehicles.organizationId, orgId)))
              .limit(1);
            if (
              veh &&
              veh.isSafeToOperate &&
              veh.status !== 'Under Maintenance' &&
              veh.status !== 'Out of Service' &&
              veh.status !== 'Inactive'
            ) {
              await tx.update(vehicles).set({ status: 'Available', updatedAt: new Date() }).where(eq(vehicles.id, chosenVehicleId));
            }
          }
          if (chosenDriverId) {
            const [drv] = await tx
              .select()
              .from(drivers)
              .where(and(eq(drivers.id, chosenDriverId), eq(drivers.organizationId, orgId)))
              .limit(1);
            if (drv && (drv.availabilityStatus === 'Assigned' || drv.availabilityStatus === 'On Trip')) {
              await tx.update(drivers).set({ availabilityStatus: 'Available', updatedAt: new Date() }).where(eq(drivers.id, chosenDriverId));
            }
          }
        }

        const [updated] = await tx
          .update(trips)
          .set(updateData)
          .where(and(eq(trips.id, existing.id), eq(trips.organizationId, orgId)))
          .returning();

        return updated;
      });

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: `TRIP_${target}`,
        entityType: 'TRIP',
        entityId: result.id,
        previousValues: { status: existing.status },
        newValues: {
          status: result.status,
          distanceTravelledKm: result.distanceTravelledKm,
          ...(complianceWarnings.length > 0
            ? {
                complianceWarnings,
                expiredComplianceItems,
                complianceOverrideConfirmed: Boolean(d.complianceOverrideConfirmed),
                overrideReason: d.overrideReason?.trim() || null,
              }
            : {}),
        },
        ipAddress: req.ip,
      });

      if (target === 'ASSIGNED' && complianceOverrideUsed && expiredComplianceItems.length > 0) {
        await createNotificationIfNew({
          organizationId: orgId,
          category: 'COMPLIANCE',
          severity: 'WARNING',
          title: `Dispatch Compliance Override: ${result.tripCode}`,
          message: `${req.authUser!.email} overrode expired compliance items (${expiredComplianceItems.join(', ')}). Reason: ${d.overrideReason?.trim() || 'Recorded in audit log'}.`,
          dedupKey: `trip_override_${result.id}_${Date.now()}`,
          entityType: 'TRIP',
          entityId: result.id,
        });
      }

      if (target === 'APPROVED' || target === 'COMPLETED') {
        await createNotificationIfNew({
          organizationId: orgId,
          category: 'TRIP',
          severity: 'INFO',
          title: `Trip ${result.tripCode} ${target === 'APPROVED' ? 'Approved' : 'Completed'}`,
          message: `${result.departureLocation} → ${result.destination}${result.distanceTravelledKm ? ` (${result.distanceTravelledKm} km)` : ''}.`,
          dedupKey: `trip_${result.id}_${target}`,
          entityType: 'TRIP',
          entityId: result.id,
        });
      }

      broadcastToOrganization(orgId, { type: 'trip:updated', payload: result });
      res.json({ trip: result, complianceWarnings });
    } catch (error: any) {
      if (typeof error?.message === 'string' && error.message.startsWith('VALIDATION:')) {
        return res.status(400).json({ error: error.message.replace('VALIDATION:', '') });
      }
      console.error('Trip transition failed:', error);
      res.status(500).json({ error: 'Unable to transition trip state' });
    }
  }
);

const updateTripStopSchema = z.object({
  status: z.enum(TRIP_STOP_STATUSES),
  driverNotes: z.string().max(400).optional().nullable(),
});

operationsRouter.patch(
  '/trips/:id/stops/:stopId',
  requireAuth,
  requireOrgContext,
  async (req: AuthRequest, res) => {
    const tripId = String(req.params.id || '');
    const stopId = String(req.params.stopId || '');
    if (!z.string().uuid().safeParse(tripId).success || !z.string().uuid().safeParse(stopId).success) {
      return res.status(400).json({ error: 'Invalid trip or stop identifier' });
    }

    const canExecute = hasPermission(req.orgContext!.role, 'trips:execute', req.orgContext!.customPermissions);
    const canApprove = hasPermission(req.orgContext!.role, 'trips:approve', req.orgContext!.customPermissions);
    if (!canExecute && !canApprove) {
      return res.status(403).json({ error: 'Forbidden: Missing permission to update trip stops' });
    }

    const parsed = updateTripStopSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid stop update payload', details: parsed.error.flatten() });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const [tripRow] = await db
        .select()
        .from(trips)
        .where(and(eq(trips.id, tripId), eq(trips.organizationId, orgId)))
        .limit(1);
      if (!tripRow) return res.status(404).json({ error: 'Trip not found' });

      if (req.orgContext!.role === 'DRIVER' && !canApprove) {
        const [driverRow] = await db
          .select({ id: drivers.id })
          .from(drivers)
          .where(and(eq(drivers.organizationId, orgId), eq(drivers.userId, req.authUser!.id)))
          .limit(1);
        if (!driverRow || tripRow.driverId !== driverRow.id) {
          return res.status(403).json({ error: 'Forbidden: You can only update stops on trips assigned to you' });
        }
      }

      if (['CANCELLED', 'REJECTED', 'REVIEWED'].includes(tripRow.status)) {
        return res.status(400).json({ error: `Cannot update stops on a ${tripRow.status.toLowerCase()} trip` });
      }

      const [existingStop] = await db
        .select()
        .from(tripStops)
        .where(
          and(
            eq(tripStops.id, stopId),
            eq(tripStops.tripId, tripRow.id),
            eq(tripStops.organizationId, orgId)
          )
        )
        .limit(1);
      if (!existingStop) return res.status(404).json({ error: 'Trip stop not found' });

      const nextStatus = parsed.data.status as TripStopStatus;
      if (!canTransitionTripStop(existingStop.status as TripStopStatus, nextStatus)) {
        return res.status(400).json({
          error: `Cannot transition stop from ${existingStop.status} to ${nextStatus}`,
        });
      }

      const now = new Date();
      const cleanedNotes =
        parsed.data.driverNotes !== undefined
          ? parsed.data.driverNotes
            ? sanitizeStopText(parsed.data.driverNotes, 400)
            : null
          : existingStop.driverNotes;

      const patch: Partial<typeof tripStops.$inferInsert> = {
        status: nextStatus,
        driverNotes: cleanedNotes,
        updatedByUserId: req.authUser!.id,
        updatedAt: now,
      };
      if (nextStatus === 'ARRIVED') {
        patch.arrivedAt = existingStop.arrivedAt ?? now;
      } else if (nextStatus === 'COMPLETED' || nextStatus === 'SKIPPED') {
        patch.arrivedAt = existingStop.arrivedAt ?? now;
        patch.completedAt = now;
      } else if (nextStatus === 'PENDING') {
        patch.arrivedAt = null;
        patch.completedAt = null;
      }

      const [updated] = await db
        .update(tripStops)
        .set(patch)
        .where(and(eq(tripStops.id, existingStop.id), eq(tripStops.organizationId, orgId)))
        .returning();

      const allTripStops = await db
        .select({ status: tripStops.status, label: tripStops.label })
        .from(tripStops)
        .where(and(eq(tripStops.tripId, tripRow.id), eq(tripStops.organizationId, orgId)))
        .orderBy(asc(tripStops.sequenceOrder));

      const completedCount = allTripStops.filter((s) => s.status === 'COMPLETED' || s.status === 'SKIPPED').length;
      const nextStop = allTripStops.find((s) => s.status === 'PENDING' || s.status === 'ARRIVED');

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'TRIP_STOP_UPDATED',
        entityType: 'TRIP',
        entityId: tripRow.id,
        previousValues: { stopId: existingStop.id, label: existingStop.label, status: existingStop.status },
        newValues: { stopId: updated.id, label: updated.label, status: updated.status },
        ipAddress: req.ip,
      });

      broadcastToOrganization(orgId, {
        type: 'trip:updated',
        payload: { ...tripRow, stopCount: allTripStops.length, completedStopCount: completedCount },
      });

      res.json({
        stop: stripExpiredCoords(updated),
        summary: {
          stopCount: allTripStops.length,
          completedStopCount: completedCount,
          nextStopLabel: nextStop?.label ?? null,
        },
      });
    } catch (error) {
      console.error('Update trip stop failed:', error);
      res.status(500).json({ error: 'Unable to update trip stop status' });
    }
  }
);

