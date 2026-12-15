import { Router } from 'express';
import { and, desc, eq, ilike, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import { inspectPerformanceIndexes } from '../../db/indexes.ts';
import { timingSafeEqual } from 'node:crypto';
import {
  auditLogs,
  documents,
  drivers,
  expenses,
  fuelTransactions,
  incidents,
  inspections,
  invoices,
  maintenanceRecords,
  maintenanceSchedules,
  mpesaTransactions,
  notificationPreferences,
  notifications,
  organizationNotificationSettings,
  organizationSubscriptions,
  organizations,
  outboundMessages,
  subscriptionPlans,
  telematicsAlerts,
  telematicsGatewayDevices,
  telematicsGateways,
  tripLocations,
  trips,
  vehicles,
} from '../../db/schema.ts';
import {
  type AuthRequest,
  requireAuth,
  requireOrgContext,
  requirePermission,
  requireSuperAdmin,
} from '../auth.ts';
import { recordAuditLog, runAutomatedComplianceScan } from '../audit.ts';
import { validateEnvironment } from '../env.ts';
import { getOrganizationUsageAndLimits } from '../quotas.ts';
import { getWatchdogStatus, runSilentGatewayCheck } from '../watchdog.ts';
import { getActiveWebSocketCount } from '../ws.ts';
import { ensurePlansSeeded } from '../seed.ts';
import {
  OUTBOUND_CHANNELS,
  OUTBOUND_EVENT_TYPES,
  OUTBOUND_RECIPIENT_ROLES,
  OUTBOUND_STATUSES,
  SMS_MIN_SEVERITIES,
  buildBrandedEmailHtml,
  normalizeOutboundEmail,
  normalizeOutboundPhone,
  parseRecipientList,
} from '../../shared/outboundAlerts.ts';
import {
  buildAndSendWeeklyDigest,
  checkOutboundRateLimit,
  dispatchOutboundMessage,
  getOrDefaultOrgNotificationSettings,
  getOutboundProviderStatus,
  resolvePublicAppOrigin,
  retryOutboundMessage,
  serializeOutboundMessage,
} from '../services/outboundDelivery.ts';
import {
  dispatchStkPush,
  getMpesaEnvironment,
  isDarajaConfigured,
  normalizeKenyanPhone,
  parseDarajaCallbackPayload,
  queryLiveDarajaStkStatus,
  settleMpesaTransaction,
} from '../services/mpesa.ts';
import {
  DOCUMENT_ENTITY_TYPES,
  isIsoDateString,
  isSafeDocumentMime,
  normalizeDocumentMime,
} from '../../shared/documents.ts';
import { buildUtilizationHeatmap } from '../../shared/utilizationHeatmap.ts';
import {
  computeDriverScorecards,
  computePaginationMeta,
  slicePaginatedRows,
} from '../../shared/fleetIntelligence.ts';
import { hasPermission } from '../../shared/rbac.ts';

export const intelligenceAdminRouter = Router();

// --- REAL ANALYTICS & BUSINESS INTELLIGENCE ---
intelligenceAdminRouter.get(
  '/analytics/overview',
  requireAuth,
  requireOrgContext,
  requirePermission('analytics:read'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const vehicleFilter = String(req.query.vehicleId || '').trim();
      const driverFilter = String(req.query.driverId || '').trim();
      const departmentFilter = String(req.query.departmentId || '').trim();
      const categoryFilter = String(req.query.expenseCategory || '').trim();
      const fromDate = String(req.query.from || '').trim();
      const toDate = String(req.query.to || '').trim();

      const [
        orgVehicles,
        orgDrivers,
        orgTrips,
        orgFuel,
        orgExpenses,
        orgMaintenance,
        orgMaintenanceSchedules,
        orgTelemetryPings,
      ] = await Promise.all([
        db.select().from(vehicles).where(and(eq(vehicles.organizationId, orgId), eq(vehicles.isArchived, false))),
        db.select().from(drivers).where(eq(drivers.organizationId, orgId)),
        db.select().from(trips).where(eq(trips.organizationId, orgId)),
        db.select().from(fuelTransactions).where(eq(fuelTransactions.organizationId, orgId)),
        db.select().from(expenses).where(eq(expenses.organizationId, orgId)),
        db.select().from(maintenanceRecords).where(eq(maintenanceRecords.organizationId, orgId)),
        db
          .select()
          .from(maintenanceSchedules)
          .where(and(eq(maintenanceSchedules.organizationId, orgId), eq(maintenanceSchedules.isActive, true))),
        db
          .select()
          .from(tripLocations)
          .where(eq(tripLocations.organizationId, orgId))
          .orderBy(desc(tripLocations.recordedAt))
          .limit(400),
      ]);

      const filteredVehicles = orgVehicles.filter((v) => {
        if (vehicleFilter && v.id !== vehicleFilter) return false;
        if (departmentFilter && v.departmentId !== departmentFilter) return false;
        return true;
      });
      const vehicleIds = new Set(filteredVehicles.map((v) => v.id));

      const inDateRange = (dateLike: Date | string | null | undefined) => {
        if (!dateLike) return true;
        const d = typeof dateLike === 'string' ? dateLike.slice(0, 10) : dateLike.toISOString().slice(0, 10);
        if (fromDate && d < fromDate) return false;
        if (toDate && d > toDate) return false;
        return true;
      };

      const filteredTrips = orgTrips.filter((t) => {
        if (vehicleFilter && t.vehicleId !== vehicleFilter) return false;
        if (driverFilter && t.driverId !== driverFilter) return false;
        if (departmentFilter && t.departmentId !== departmentFilter) return false;
        return inDateRange(t.createdAt);
      });

      const filteredFuel = orgFuel.filter((f) => {
        if (vehicleFilter && f.vehicleId !== vehicleFilter) return false;
        if (driverFilter && f.driverId !== driverFilter) return false;
        if (departmentFilter && !vehicleIds.has(f.vehicleId)) return false;
        return inDateRange(f.purchasedAt);
      });

      const filteredExpenses = orgExpenses.filter((e) => {
        if (vehicleFilter && e.vehicleId !== vehicleFilter) return false;
        if (driverFilter && e.driverId !== driverFilter) return false;
        if (departmentFilter && e.departmentId !== departmentFilter) return false;
        if (categoryFilter && categoryFilter !== 'ALL' && e.category !== categoryFilter) return false;
        return inDateRange(e.expenseDate);
      });

      const filteredMaint = orgMaintenance.filter((m) => {
        if (vehicleFilter && m.vehicleId !== vehicleFilter) return false;
        if (departmentFilter && !vehicleIds.has(m.vehicleId)) return false;
        return inDateRange(m.scheduledDate || m.createdAt);
      });

      const filteredSchedules = orgMaintenanceSchedules.filter((s) => {
        if (vehicleFilter && s.vehicleId !== vehicleFilter) return false;
        if (departmentFilter && !vehicleIds.has(s.vehicleId)) return false;
        return true;
      });

      const totalVehicles = filteredVehicles.length;
      const availableVehicles = filteredVehicles.filter((v) => v.status === 'Available').length;
      const onTripVehicles = filteredVehicles.filter((v) => v.status === 'On Trip').length;
      const maintenanceVehicles = filteredVehicles.filter(
        (v) => v.status === 'Under Maintenance' || v.status === 'Out of Service'
      ).length;
      const activeVehicles = filteredVehicles.filter(
        (v) => v.status !== 'Inactive' && v.status !== 'Out of Service'
      ).length;
      const utilizedVehicles = filteredVehicles.filter(
        (v) => v.status === 'On Trip' || v.status === 'Assigned'
      ).length;
      const utilizationRate = totalVehicles > 0 ? Math.round((utilizedVehicles / totalVehicles) * 100) : 0;

      const totalTrips = filteredTrips.length;
      const activeTrips = filteredTrips.filter((t) => ['APPROVED', 'ASSIGNED', 'IN_PROGRESS'].includes(t.status)).length;
      const completedTrips = filteredTrips.filter((t) => ['COMPLETED', 'REVIEWED'].includes(t.status)).length;
      const totalDistanceKm = filteredTrips.reduce((s, t) => s + (t.distanceTravelledKm || 0), 0);

      const currentMonthPrefix = new Date().toISOString().slice(0, 7);
      const fuelThisMonthLogs = filteredFuel.filter(
        (f) => f.purchasedAt.toISOString().slice(0, 7) === currentMonthPrefix
      );
      const fuelLitresThisMonth =
        Math.round(fuelThisMonthLogs.reduce((s, f) => s + Number(f.litres || 0), 0) * 10) / 10;
      const fuelExpenditureThisMonth =
        Math.round(fuelThisMonthLogs.reduce((s, f) => s + Number(f.totalAmount || 0), 0) * 100) / 100;
      const fuelTransactionsThisMonth = fuelThisMonthLogs.length;

      const scheduledMaintenanceCount = filteredSchedules.length;
      const openMaintenanceCount = filteredMaint.filter(
        (m) => !['COMPLETED', 'CANCELLED'].includes(m.status)
      ).length;
      const upcomingMaintenanceTasks = scheduledMaintenanceCount + openMaintenanceCount;

      const fuelExpenditure = filteredFuel.reduce((s, f) => s + Number(f.totalAmount || 0), 0);
      const maintenanceExpenditure = filteredMaint.reduce((s, m) => s + Number(m.totalCost || 0), 0);
      const otherExpenses = filteredExpenses
        .filter((e) => e.status !== 'REJECTED')
        .reduce((s, e) => s + Number(e.amount || 0), 0);
      const totalOperationalExpenditure = fuelExpenditure + maintenanceExpenditure + otherExpenses;

      // Monthly Fuel vs Maintenance series
      const monthlyMap = new Map<string, { month: string; fuel: number; maintenance: number; expenses: number }>();
      const touchMonth = (ym: string) => {
        if (!monthlyMap.has(ym)) monthlyMap.set(ym, { month: ym, fuel: 0, maintenance: 0, expenses: 0 });
        return monthlyMap.get(ym)!;
      };
      for (const f of filteredFuel) {
        const ym = f.purchasedAt.toISOString().slice(0, 7);
        touchMonth(ym).fuel += Number(f.totalAmount || 0);
      }
      for (const m of filteredMaint) {
        const ym = (m.scheduledDate || m.createdAt.toISOString().slice(0, 10)).slice(0, 7);
        touchMonth(ym).maintenance += Number(m.totalCost || 0);
      }
      for (const e of filteredExpenses) {
        if (e.status === 'REJECTED') continue;
        const ym = e.expenseDate.slice(0, 7);
        touchMonth(ym).expenses += Number(e.amount || 0);
      }
      const monthlySeries = Array.from(monthlyMap.values()).sort((a, b) => a.month.localeCompare(b.month));

      // Expense breakdown by category
      const catMap = new Map<string, number>();
      if (fuelExpenditure > 0) catMap.set('Fuel', fuelExpenditure);
      if (maintenanceExpenditure > 0) catMap.set('Maintenance', maintenanceExpenditure);
      for (const e of filteredExpenses) {
        if (e.status === 'REJECTED') continue;
        catMap.set(e.category, (catMap.get(e.category) || 0) + Number(e.amount || 0));
      }
      const expenseBreakdown = Array.from(catMap.entries()).map(([category, total]) => ({
        category,
        total: Math.round(total * 100) / 100,
      }));

      // Fuel efficiency & cost per vehicle
      const vehiclePerf = filteredVehicles.map((v) => {
        const vFuel = filteredFuel.filter((f) => f.vehicleId === v.id);
        const vMaint = filteredMaint.filter((m) => m.vehicleId === v.id);
        const vExp = filteredExpenses.filter((e) => e.vehicleId === v.id && e.status !== 'REJECTED');
        const effLogs = vFuel.filter((f) => f.calculatedEfficiencyKmPerL !== null);
        const avgEfficiency =
          effLogs.length > 0
            ? Math.round((effLogs.reduce((s, f) => s + Number(f.calculatedEfficiencyKmPerL), 0) / effLogs.length) * 100) / 100
            : 0;
        const fuelSum = vFuel.reduce((s, f) => s + Number(f.totalAmount), 0);
        const maintSum = vMaint.reduce((s, m) => s + Number(m.totalCost), 0);
        const expSum = vExp.reduce((s, e) => s + Number(e.amount), 0);
        const totalCost = Math.round((fuelSum + maintSum + expSum) * 100) / 100;
        const downtimeHours = vMaint.reduce((s, m) => s + Number(m.downtimeHours || 0), 0);
        const costLogs = vFuel.filter((f) => f.costPerKm !== null);
        const avgCostPerKm =
          costLogs.length > 0
            ? Math.round((costLogs.reduce((s, f) => s + Number(f.costPerKm), 0) / costLogs.length) * 100) / 100
            : 0;

        return {
          vehicleId: v.id,
          registrationNumber: v.registrationNumber,
          name: `${v.make} ${v.model}`,
          status: v.status,
          avgEfficiencyKmPerL: avgEfficiency,
          avgCostPerKm,
          fuelCost: Math.round(fuelSum * 100) / 100,
          maintenanceCost: Math.round(maintSum * 100) / 100,
          totalOperatingCost: totalCost,
          downtimeHours,
        };
      });

      const driverPerformance = orgDrivers.map((d) => {
        const dTrips = filteredTrips.filter((t) => t.driverId === d.id);
        const dCompleted = dTrips.filter((t) => ['COMPLETED', 'REVIEWED'].includes(t.status));
        const dDistance = dCompleted.reduce((s, t) => s + (t.distanceTravelledKm || 0), 0);
        return {
          driverId: d.id,
          fullName: d.fullName,
          availabilityStatus: d.availabilityStatus,
          safetyScore: Number(d.safetyScore),
          tripCount: dTrips.length,
          completedTrips: dCompleted.length,
          distanceKm: dDistance,
        };
      });

      const filteredTelemetry = orgTelemetryPings.filter((p) => {
        if (vehicleFilter && p.vehicleId !== vehicleFilter) return false;
        if (departmentFilter && !vehicleIds.has(p.vehicleId)) return false;
        return inDateRange(p.recordedAt);
      });

      const utilizationHeatmap = buildUtilizationHeatmap({
        vehicles: filteredVehicles,
        trips: filteredTrips,
        telemetryPings: filteredTelemetry,
      });

      const anomalies = filteredFuel.filter((f) => f.isAnomaly);

      res.json({
        kpis: {
          totalVehicles,
          activeVehicles,
          availableVehicles,
          onTripVehicles,
          maintenanceVehicles,
          totalDrivers: orgDrivers.length,
          totalTrips,
          activeTrips,
          completedTrips,
          totalDistanceKm,
          fuelLitresThisMonth,
          fuelExpenditureThisMonth,
          fuelTransactionsThisMonth,
          upcomingMaintenanceTasks,
          scheduledMaintenanceCount,
          openMaintenanceCount,
          fuelExpenditure: Math.round(fuelExpenditure * 100) / 100,
          maintenanceExpenditure: Math.round(maintenanceExpenditure * 100) / 100,
          totalOperationalExpenditure: Math.round(totalOperationalExpenditure * 100) / 100,
          utilizationRate,
        },
        monthlySeries,
        expenseBreakdown,
        vehiclePerformance: vehiclePerf,
        mostExpensiveVehicles: [...vehiclePerf].sort((a, b) => b.totalOperatingCost - a.totalOperatingCost).slice(0, 5),
        driverPerformance,
        fuelAnomaliesCount: anomalies.length,
        utilizationHeatmap,
      });
    } catch (error) {
      console.error('Analytics query failed:', error);
      res.status(500).json({ error: 'Unable to compute fleet analytics' });
    }
  }
);

// --- DRIVER ECO-DRIVING & SAFETY SCORECARDS ---
intelligenceAdminRouter.get(
  '/analytics/driver-scorecards',
  requireAuth,
  requireOrgContext,
  requirePermission('drivers:read'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const [orgDrivers, orgTrips, orgFuel, orgInspections, orgIncidents, orgAlerts] = await Promise.all([
        db.select().from(drivers).where(eq(drivers.organizationId, orgId)),
        db.select().from(trips).where(eq(trips.organizationId, orgId)),
        db.select().from(fuelTransactions).where(eq(fuelTransactions.organizationId, orgId)),
        db.select().from(inspections).where(eq(inspections.organizationId, orgId)),
        db.select().from(incidents).where(eq(incidents.organizationId, orgId)),
        db.select().from(telematicsAlerts).where(eq(telematicsAlerts.organizationId, orgId)),
      ]);

      const scorecards = computeDriverScorecards({
        drivers: orgDrivers,
        trips: orgTrips,
        fuelTransactions: orgFuel,
        inspections: orgInspections,
        incidents: orgIncidents,
        telematicsAlerts: orgAlerts,
      });

      const avgFleetScore =
        scorecards.length > 0
          ? Math.round(scorecards.reduce((a, s) => a + s.overallScore, 0) / scorecards.length)
          : 0;

      res.json({
        scorecards,
        summary: {
          driverCount: scorecards.length,
          avgFleetScore,
          eliteCount: scorecards.filter((s) => s.tier === 'ELITE').length,
          coachingCount: scorecards.filter((s) => s.tier === 'COACHING').length,
        },
      });
    } catch (error) {
      console.error('Compute driver scorecards failed:', error);
      res.status(500).json({ error: 'Unable to compute driver scorecards' });
    }
  }
);

intelligenceAdminRouter.post(
  '/analytics/driver-scorecards/sync',
  requireAuth,
  requireOrgContext,
  requirePermission('drivers:write'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const [orgDrivers, orgTrips, orgFuel, orgInspections, orgIncidents, orgAlerts] = await Promise.all([
        db.select().from(drivers).where(eq(drivers.organizationId, orgId)),
        db.select().from(trips).where(eq(trips.organizationId, orgId)),
        db.select().from(fuelTransactions).where(eq(fuelTransactions.organizationId, orgId)),
        db.select().from(inspections).where(eq(inspections.organizationId, orgId)),
        db.select().from(incidents).where(eq(incidents.organizationId, orgId)),
        db.select().from(telematicsAlerts).where(eq(telematicsAlerts.organizationId, orgId)),
      ]);

      const scorecards = computeDriverScorecards({
        drivers: orgDrivers,
        trips: orgTrips,
        fuelTransactions: orgFuel,
        inspections: orgInspections,
        incidents: orgIncidents,
        telematicsAlerts: orgAlerts,
      });

      for (const sc of scorecards) {
        await db
          .update(drivers)
          .set({ safetyScore: sc.overallScore.toFixed(2), updatedAt: new Date() })
          .where(and(eq(drivers.id, sc.driverId), eq(drivers.organizationId, orgId)));
      }

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'DRIVER_SCORECARDS_SYNCED',
        entityType: 'DRIVER',
        newValues: { driversUpdated: scorecards.length },
        ipAddress: req.ip,
      });

      res.json({ updatedCount: scorecards.length, scorecards });
    } catch (error) {
      console.error('Sync driver scorecards failed:', error);
      res.status(500).json({ error: 'Unable to sync driver scorecards' });
    }
  }
);

// --- DAILY FLEET DIGEST ---
intelligenceAdminRouter.get(
  '/analytics/daily-digest',
  requireAuth,
  requireOrgContext,
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const now = new Date();
      const in14Days = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const staleCutoff = new Date(now.getTime() - 6 * 60 * 60 * 1000);

      const [orgVehicles, orgDrivers, activeTripsRows, openAlertsRows, openMaintRows, devicesRows, unreadNotifs] =
        await Promise.all([
          db.select().from(vehicles).where(and(eq(vehicles.organizationId, orgId), eq(vehicles.isArchived, false))),
          db.select().from(drivers).where(eq(drivers.organizationId, orgId)),
          db
            .select({ id: trips.id })
            .from(trips)
            .where(and(eq(trips.organizationId, orgId), eq(trips.status, 'IN_PROGRESS'))),
          db
            .select({ id: telematicsAlerts.id, alertType: telematicsAlerts.alertType, severity: telematicsAlerts.severity })
            .from(telematicsAlerts)
            .where(and(eq(telematicsAlerts.organizationId, orgId), ne(telematicsAlerts.status, 'RESOLVED'))),
          db
            .select({ id: maintenanceRecords.id })
            .from(maintenanceRecords)
            .where(
              and(
                eq(maintenanceRecords.organizationId, orgId),
                inArray(maintenanceRecords.status, ['REQUESTED', 'IN_PROGRESS'])
              )
            ),
          db
            .select({ id: telematicsGatewayDevices.id, lastSeenAt: telematicsGatewayDevices.lastSeenAt })
            .from(telematicsGatewayDevices)
            .where(and(eq(telematicsGatewayDevices.organizationId, orgId), eq(telematicsGatewayDevices.isActive, true))),
          db
            .select({ id: notifications.id, severity: notifications.severity })
            .from(notifications)
            .where(and(eq(notifications.organizationId, orgId), eq(notifications.isRead, false))),
        ]);

      const expiringCompliance14d =
        orgVehicles.filter(
          (v) =>
            (v.insuranceExpiry && v.insuranceExpiry <= in14Days) ||
            (v.ntsaInspectionExpiry && v.ntsaInspectionExpiry <= in14Days)
        ).length + orgDrivers.filter((d) => d.licenceExpiry && d.licenceExpiry <= in14Days).length;

      const overdueMaintenance =
        orgVehicles.filter((v) => v.nextServiceOdometerKm > 0 && v.currentOdometerKm >= v.nextServiceOdometerKm).length +
        openMaintRows.length;

      const fuelAnomaliesAndTheft = openAlertsRows.filter(
        (a) => a.alertType === 'FUEL_THEFT_SUSPECTED' || a.alertType === 'UNLOGGED_REFILL'
      ).length;

      const silentGateways = devicesRows.filter(
        (d) => d.lastSeenAt && new Date(d.lastSeenAt).getTime() < staleCutoff.getTime()
      ).length;

      res.json({
        generatedAt: now.toISOString(),
        activeTrips: activeTripsRows.length,
        fuelAnomaliesAndTheft,
        expiringCompliance14d,
        overdueMaintenance,
        silentGateways,
        unreadCriticalNotifications: unreadNotifs.filter((n) => n.severity === 'CRITICAL').length,
        totalOpenTelematicsAlerts: openAlertsRows.length,
      });
    } catch (error) {
      console.error('Daily fleet digest failed:', error);
      res.status(500).json({ error: 'Unable to compute daily fleet digest' });
    }
  }
);

// --- GLOBAL QUICK-SEARCH PALETTE ---
intelligenceAdminRouter.get(
  '/search',
  requireAuth,
  requireOrgContext,
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const q = String(req.query.q || '').trim();
      if (q.length < 2) {
        return res.json({ vehicles: [], drivers: [], trips: [], gateways: [] });
      }
      const pattern = `%${q}%`;
      const perms = req.orgContext!.customPermissions;
      const role = req.orgContext!.role;

      const canVehicles = hasPermission(role, 'vehicles:read', perms);
      const canDrivers = hasPermission(role, 'drivers:read', perms);
      const canTrips = hasPermission(role, 'trips:read', perms);
      const canGateways = hasPermission(role, 'tracking:read', perms);

      const [vehResults, drvResults, tripResults, gwResults] = await Promise.all([
        canVehicles
          ? db
              .select({
                id: vehicles.id,
                registrationNumber: vehicles.registrationNumber,
                make: vehicles.make,
                model: vehicles.model,
                status: vehicles.status,
              })
              .from(vehicles)
              .where(
                and(
                  eq(vehicles.organizationId, orgId),
                  eq(vehicles.isArchived, false),
                  or(
                    ilike(vehicles.registrationNumber, pattern),
                    ilike(vehicles.make, pattern),
                    ilike(vehicles.model, pattern),
                    ilike(vehicles.chassisNumber, pattern)
                  )!
                )
              )
              .limit(5)
          : Promise.resolve([]),
        canDrivers
          ? db
              .select({
                id: drivers.id,
                fullName: drivers.fullName,
                licenceNumber: drivers.licenceNumber,
                phone: drivers.phone,
                availabilityStatus: drivers.availabilityStatus,
              })
              .from(drivers)
              .where(
                and(
                  eq(drivers.organizationId, orgId),
                  or(
                    ilike(drivers.fullName, pattern),
                    ilike(drivers.licenceNumber, pattern),
                    ilike(drivers.phone, pattern)
                  )!
                )
              )
              .limit(5)
          : Promise.resolve([]),
        canTrips
          ? db
              .select({
                id: trips.id,
                tripCode: trips.tripCode,
                departureLocation: trips.departureLocation,
                destination: trips.destination,
                status: trips.status,
              })
              .from(trips)
              .where(
                and(
                  eq(trips.organizationId, orgId),
                  or(
                    ilike(trips.tripCode, pattern),
                    ilike(trips.departureLocation, pattern),
                    ilike(trips.destination, pattern),
                    ilike(trips.purpose, pattern)
                  )!
                )
              )
              .limit(5)
          : Promise.resolve([]),
        canGateways
          ? db
              .select({
                id: telematicsGateways.id,
                name: telematicsGateways.name,
                slug: telematicsGateways.slug,
                providerPreset: telematicsGateways.providerPreset,
                status: telematicsGateways.status,
              })
              .from(telematicsGateways)
              .where(
                and(
                  eq(telematicsGateways.organizationId, orgId),
                  or(
                    ilike(telematicsGateways.name, pattern),
                    ilike(telematicsGateways.slug, pattern),
                    ilike(telematicsGateways.providerPreset, pattern)
                  )!
                )
              )
              .limit(5)
          : Promise.resolve([]),
      ]);

      res.json({
        vehicles: vehResults,
        drivers: drvResults,
        trips: tripResults,
        gateways: gwResults,
      });
    } catch (error) {
      console.error('Global search failed:', error);
      res.status(500).json({ error: 'Search query failed' });
    }
  }
);

// --- SYSTEM COMPLIANCE & DATABASE INDEX HEALTH ---
intelligenceAdminRouter.get(
  '/system/health',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (_req: AuthRequest, res) => {
    try {
      const dbStart = Date.now();
      await db.execute(sql`SELECT 1`);
      const dbLatencyMs = Date.now() - dbStart;
      const indexHealth = await inspectPerformanceIndexes();
      const readiness = validateEnvironment();
      const overallHealthy = indexHealth.healthy && readiness.ready;

      res.json({
        status: overallHealthy ? 'HEALTHY' : 'DEGRADED',
        checkedAt: new Date().toISOString(),
        uptimeSec: Math.round(process.uptime()),
        database: {
          connected: true,
          latencyMs: dbLatencyMs,
        },
        indexes: indexHealth,
        watchdog: getWatchdogStatus(),
        websocketClients: getActiveWebSocketCount(),
        readiness,
      });
    } catch (error) {
      console.error('System health check failed:', error);
      res.status(500).json({ error: 'Unable to check system health', code: 'INTERNAL_ERROR' });
    }
  }
);

intelligenceAdminRouter.post(
  '/system/compliance-scan',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const complianceAlertsCreated = await runAutomatedComplianceScan(orgId);
      const silentGatewayAlertsCreated = await runSilentGatewayCheck(orgId);
      res.json({
        complianceAlertsCreated,
        silentGatewayAlertsCreated,
        totalCreated: complianceAlertsCreated + silentGatewayAlertsCreated,
      });
    } catch (error) {
      console.error('Manual compliance scan failed:', error);
      res.status(500).json({ error: 'Unable to run compliance scan' });
    }
  }
);

// --- NOTIFICATIONS ---
intelligenceAdminRouter.get(
  '/notifications',
  requireAuth,
  requireOrgContext,
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const list = await db
        .select()
        .from(notifications)
        .where(eq(notifications.organizationId, orgId))
        .orderBy(desc(notifications.createdAt))
        .limit(60);

      const [prefs] = await db
        .select()
        .from(notificationPreferences)
        .where(and(eq(notificationPreferences.organizationId, orgId), eq(notificationPreferences.userId, req.authUser!.id)))
        .limit(1);

      res.json({
        notifications: list,
        unreadCount: list.filter((n) => !n.isRead).length,
        preferences: prefs || {
          inAppEnabled: true,
          emailEnabled: true,
          smsEnabled: false,
          complianceAlerts: true,
          fuelAnomalies: true,
          tripUpdates: true,
          maintenanceReminders: true,
          telematicsAlerts: true,
        },
        providerStatus: getOutboundProviderStatus(),
      });
    } catch (error) {
      console.error('Load notifications failed:', error);
      res.status(500).json({ error: 'Unable to load notifications' });
    }
  }
);

intelligenceAdminRouter.post(
  '/notifications/scan',
  requireAuth,
  requireOrgContext,
  async (req: AuthRequest, res) => {
    const newAlerts = await runAutomatedComplianceScan(req.orgContext!.organizationId);
    res.json({ newAlerts });
  }
);

intelligenceAdminRouter.post(
  '/notifications/:id/read',
  requireAuth,
  requireOrgContext,
  async (req: AuthRequest, res) => {
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(and(eq(notifications.id, req.params.id), eq(notifications.organizationId, req.orgContext!.organizationId)));
    res.json({ ok: true });
  }
);

intelligenceAdminRouter.post(
  '/notifications/read-all',
  requireAuth,
  requireOrgContext,
  async (req: AuthRequest, res) => {
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(eq(notifications.organizationId, req.orgContext!.organizationId));
    res.json({ ok: true });
  }
);

intelligenceAdminRouter.put(
  '/notifications/preferences',
  requireAuth,
  requireOrgContext,
  async (req: AuthRequest, res) => {
    const parsed = z
      .object({
        inAppEnabled: z.boolean(),
        emailEnabled: z.boolean(),
        smsEnabled: z.boolean().optional(),
        complianceAlerts: z.boolean(),
        fuelAnomalies: z.boolean(),
        tripUpdates: z.boolean(),
        maintenanceReminders: z.boolean(),
        telematicsAlerts: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid preferences' });

    const payload = {
      inAppEnabled: parsed.data.inAppEnabled,
      emailEnabled: parsed.data.emailEnabled,
      smsEnabled: parsed.data.smsEnabled ?? false,
      complianceAlerts: parsed.data.complianceAlerts,
      fuelAnomalies: parsed.data.fuelAnomalies,
      tripUpdates: parsed.data.tripUpdates,
      maintenanceReminders: parsed.data.maintenanceReminders,
      telematicsAlerts: parsed.data.telematicsAlerts ?? true,
    };

    try {
      const orgId = req.orgContext!.organizationId;
      const [existing] = await db
        .select()
        .from(notificationPreferences)
        .where(and(eq(notificationPreferences.organizationId, orgId), eq(notificationPreferences.userId, req.authUser!.id)))
        .limit(1);

      if (existing) {
        const [updated] = await db
          .update(notificationPreferences)
          .set({ ...payload, updatedAt: new Date() })
          .where(eq(notificationPreferences.id, existing.id))
          .returning();
        return res.json({ preferences: updated });
      }

      const [created] = await db
        .insert(notificationPreferences)
        .values({ organizationId: orgId, userId: req.authUser!.id, ...payload })
        .returning();
      res.json({ preferences: created });
    } catch (error) {
      console.error('Save preferences failed:', error);
      res.status(500).json({ error: 'Unable to save preferences' });
    }
  }
);

// --- OUTBOUND EMAIL / SMS DELIVERY SETTINGS, LOGS & WEEKLY DIGEST ---

const orgDeliverySettingsSchema = z.object({
  emailEnabled: z.boolean(),
  smsEnabled: z.boolean(),
  autoSendInvites: z.boolean(),
  autoSendPasswordResets: z.boolean(),
  complianceExpiryEmail: z.boolean(),
  complianceExpirySms: z.boolean(),
  renewalReviewEmail: z.boolean(),
  offlineTrackerEmail: z.boolean(),
  offlineTrackerSms: z.boolean(),
  maintenanceEmail: z.boolean(),
  fuelAnomalyEmail: z.boolean(),
  notifyDriverOnLicenceExpiry: z.boolean(),
  smsMinSeverity: z.enum(SMS_MIN_SEVERITIES),
  recipientRoles: z.array(z.enum(OUTBOUND_RECIPIENT_ROLES)).max(10),
  additionalEmails: z.array(z.string().max(254)).max(25),
  additionalPhones: z.array(z.string().max(32)).max(25),
  weeklyDigestEnabled: z.boolean(),
  weeklyDigestDay: z.number().int().min(0).max(6),
  weeklyDigestHourUtc: z.number().int().min(0).max(23),
});

function canReadDeliverySettings(req: AuthRequest): boolean {
  const ctx = req.orgContext;
  if (!ctx) return false;
  return (
    hasPermission(ctx.role, 'org:manage', ctx.customPermissions) ||
    hasPermission(ctx.role, 'audit:read', ctx.customPermissions)
  );
}

intelligenceAdminRouter.get(
  '/notifications/delivery/settings',
  requireAuth,
  requireOrgContext,
  async (req: AuthRequest, res) => {
    if (!canReadDeliverySettings(req)) {
      return res.status(403).json({ error: 'Insufficient permissions to view delivery settings', code: 'FORBIDDEN' });
    }
    try {
      const settings = await getOrDefaultOrgNotificationSettings(req.orgContext!.organizationId);
      return res.json({
        settings,
        providerStatus: getOutboundProviderStatus(),
        isDemo: req.orgContext!.isDemo,
      });
    } catch (error) {
      console.error('Load outbound delivery settings failed:', error);
      return res.status(500).json({ error: 'Unable to load outbound delivery settings', code: 'INTERNAL_ERROR' });
    }
  }
);

intelligenceAdminRouter.put(
  '/notifications/delivery/settings',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (req: AuthRequest, res) => {
    const parsed = orgDeliverySettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid outbound delivery settings',
        code: 'VALIDATION_ERROR',
      });
    }

    const parsedEmails = parseRecipientList(parsed.data.additionalEmails, 'email', 15);
    if (parsedEmails.invalid.length > 0) {
      return res.status(400).json({
        error: `Invalid email recipient: ${parsedEmails.invalid[0]}`,
        code: 'VALIDATION_ERROR',
      });
    }
    const parsedPhones = parseRecipientList(parsed.data.additionalPhones, 'phone', 15);
    if (parsedPhones.invalid.length > 0) {
      return res.status(400).json({
        error: `Invalid SMS phone number: ${parsedPhones.invalid[0]} (use +2547... or E.164 format)`,
        code: 'VALIDATION_ERROR',
      });
    }

    const uniqueRoles = Array.from(new Set(parsed.data.recipientRoles));
    const orgId = req.orgContext!.organizationId;
    const now = new Date();
    const values = {
      emailEnabled: parsed.data.emailEnabled,
      smsEnabled: parsed.data.smsEnabled,
      autoSendInvites: parsed.data.autoSendInvites,
      autoSendPasswordResets: parsed.data.autoSendPasswordResets,
      complianceExpiryEmail: parsed.data.complianceExpiryEmail,
      complianceExpirySms: parsed.data.complianceExpirySms,
      renewalReviewEmail: parsed.data.renewalReviewEmail,
      offlineTrackerEmail: parsed.data.offlineTrackerEmail,
      offlineTrackerSms: parsed.data.offlineTrackerSms,
      maintenanceEmail: parsed.data.maintenanceEmail,
      fuelAnomalyEmail: parsed.data.fuelAnomalyEmail,
      notifyDriverOnLicenceExpiry: parsed.data.notifyDriverOnLicenceExpiry,
      smsMinSeverity: parsed.data.smsMinSeverity,
      recipientRoles: uniqueRoles,
      additionalEmails: parsedEmails.valid,
      additionalPhones: parsedPhones.valid,
      weeklyDigestEnabled: parsed.data.weeklyDigestEnabled,
      weeklyDigestDay: parsed.data.weeklyDigestDay,
      weeklyDigestHourUtc: parsed.data.weeklyDigestHourUtc,
      updatedByUserId: req.authUser!.id,
      updatedAt: now,
    };

    try {
      const [existing] = await db
        .select({ id: organizationNotificationSettings.id })
        .from(organizationNotificationSettings)
        .where(eq(organizationNotificationSettings.organizationId, orgId))
        .limit(1);

      if (existing) {
        await db
          .update(organizationNotificationSettings)
          .set(values)
          .where(eq(organizationNotificationSettings.id, existing.id));
      } else {
        await db.insert(organizationNotificationSettings).values({
          organizationId: orgId,
          ...values,
        });
      }

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'NOTIFICATION_DELIVERY_SETTINGS_UPDATED',
        entityType: 'ORGANIZATION',
        entityId: orgId,
        newValues: {
          emailEnabled: values.emailEnabled,
          smsEnabled: values.smsEnabled,
          smsMinSeverity: values.smsMinSeverity,
          recipientRoles: values.recipientRoles,
          additionalEmailCount: values.additionalEmails.length,
          additionalPhoneCount: values.additionalPhones.length,
          weeklyDigestEnabled: values.weeklyDigestEnabled,
        },
        ipAddress: req.ip,
      });

      const settings = await getOrDefaultOrgNotificationSettings(orgId);
      return res.json({
        settings,
        providerStatus: getOutboundProviderStatus(),
        isDemo: req.orgContext!.isDemo,
      });
    } catch (error) {
      console.error('Save outbound delivery settings failed:', error);
      return res.status(500).json({ error: 'Unable to save outbound delivery settings', code: 'INTERNAL_ERROR' });
    }
  }
);

intelligenceAdminRouter.get(
  '/notifications/delivery/logs',
  requireAuth,
  requireOrgContext,
  async (req: AuthRequest, res) => {
    if (!canReadDeliverySettings(req)) {
      return res.status(403).json({ error: 'Insufficient permissions to view delivery logs', code: 'FORBIDDEN' });
    }

    const rawChannel = typeof req.query.channel === 'string' ? req.query.channel.trim().toUpperCase() : '';
    const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';
    const rawEvent = typeof req.query.eventType === 'string' ? req.query.eventType.trim().toUpperCase() : '';
    const rawSearch = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const pageSize = Math.max(5, Math.min(50, Number.parseInt(String(req.query.pageSize || '20'), 10) || 20));

    if (rawChannel && rawChannel !== 'ALL' && !(OUTBOUND_CHANNELS as readonly string[]).includes(rawChannel)) {
      return res.status(400).json({ error: 'Invalid channel filter', code: 'VALIDATION_ERROR' });
    }
    if (rawStatus && rawStatus !== 'ALL' && !(OUTBOUND_STATUSES as readonly string[]).includes(rawStatus)) {
      return res.status(400).json({ error: 'Invalid status filter', code: 'VALIDATION_ERROR' });
    }
    if (rawEvent && rawEvent !== 'ALL' && !(OUTBOUND_EVENT_TYPES as readonly string[]).includes(rawEvent)) {
      return res.status(400).json({ error: 'Invalid eventType filter', code: 'VALIDATION_ERROR' });
    }

    const orgId = req.orgContext!.organizationId;
    const conditions = [eq(outboundMessages.organizationId, orgId)];
    if (rawChannel && rawChannel !== 'ALL') conditions.push(eq(outboundMessages.channel, rawChannel));
    if (rawStatus && rawStatus !== 'ALL') conditions.push(eq(outboundMessages.status, rawStatus));
    if (rawEvent && rawEvent !== 'ALL') conditions.push(eq(outboundMessages.eventType, rawEvent));
    if (rawSearch) {
      const pattern = `%${rawSearch}%`;
      conditions.push(
        or(
          ilike(outboundMessages.recipient, pattern),
          ilike(outboundMessages.subject, pattern),
          ilike(outboundMessages.bodyPreview, pattern),
        )!,
      );
    }

    try {
      const whereClause = and(...conditions);
      const [rows, countRows, summaryRows] = await Promise.all([
        db
          .select()
          .from(outboundMessages)
          .where(whereClause)
          .orderBy(desc(outboundMessages.createdAt))
          .limit(pageSize)
          .offset((page - 1) * pageSize),
        db.select({ count: sql<number>`count(*)::int` }).from(outboundMessages).where(whereClause),
        db
          .select({ status: outboundMessages.status, count: sql<number>`count(*)::int` })
          .from(outboundMessages)
          .where(eq(outboundMessages.organizationId, orgId))
          .groupBy(outboundMessages.status),
      ]);

      const total = Number(countRows[0]?.count ?? 0);
      const summary = { total: 0, sent: 0, failed: 0, notConfigured: 0, skippedDemo: 0 };
      for (const s of summaryRows) {
        const c = Number(s.count ?? 0);
        summary.total += c;
        if (s.status === 'SENT') summary.sent += c;
        else if (s.status === 'FAILED') summary.failed += c;
        else if (s.status === 'NOT_CONFIGURED') summary.notConfigured += c;
        else if (s.status === 'SKIPPED_DEMO') summary.skippedDemo += c;
      }

      return res.json({
        items: rows.map(serializeOutboundMessage),
        pagination: {
          page,
          limit: pageSize,
          pageSize,
          total,
          totalPages: Math.max(1, Math.ceil(total / pageSize)),
        },
        summary,
        providerStatus: getOutboundProviderStatus(),
      });
    } catch (error) {
      console.error('Load outbound delivery logs failed:', error);
      return res.status(500).json({ error: 'Unable to load outbound delivery logs', code: 'INTERNAL_ERROR' });
    }
  }
);

intelligenceAdminRouter.post(
  '/notifications/delivery/test',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (req: AuthRequest, res) => {
    const parsed = z
      .object({
        channel: z.enum(OUTBOUND_CHANNELS),
        recipient: z.string().trim().min(3).max(254),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Provide a valid channel and recipient.', code: 'VALIDATION_ERROR' });
    }

    const { channel, recipient } = parsed.data;
    const normalized = channel === 'EMAIL' ? normalizeOutboundEmail(recipient) : normalizeOutboundPhone(recipient);
    if (!normalized) {
      return res.status(400).json({
        error:
          channel === 'EMAIL'
            ? 'Enter a valid email address.'
            : 'Enter a valid phone number (e.g. +254712345678 or 0712345678).',
        code: 'VALIDATION_ERROR',
      });
    }

    const orgId = req.orgContext!.organizationId;
    if (!checkOutboundRateLimit(`test_send:${orgId}`, 10, 60 * 60 * 1000)) {
      return res.status(429).json({
        error: 'Test message rate limit reached (10 per hour). Please wait before sending another.',
        code: 'RATE_LIMITED',
      });
    }

    try {
      const orgName = req.orgContext!.organizationName;
      const origin = resolvePublicAppOrigin(req);
      const subject = `FleetCore Test Notification — ${orgName}`;
      const text =
        channel === 'EMAIL'
          ? `This is a test notification from ${orgName} on FleetCore triggered by ${req.authUser!.email}. If you received this email, outbound delivery is working.\n\nManage settings: ${origin}/app/settings?tab=delivery`
          : `FleetCore test SMS for ${orgName}. Outbound SMS delivery is active.`;

      const delivery = await dispatchOutboundMessage({
        organizationId: orgId,
        orgName,
        isDemo: req.orgContext!.isDemo,
        channel,
        eventType: 'TEST',
        severity: 'INFO',
        recipient: normalized,
        subject: channel === 'EMAIL' ? subject : null,
        text,
        html:
          channel === 'EMAIL'
            ? buildBrandedEmailHtml({
                orgName,
                eyebrow: 'Delivery Test',
                heading: 'Outbound Email Connected',
                intro: `This test message was sent by ${req.authUser!.email} to verify outbound email delivery for ${orgName}.`,
                ctaLabel: 'Open Delivery Settings',
                ctaUrl: `${origin}/app/settings?tab=delivery`,
                tone: 'emerald',
              })
            : null,
        bodyPreview: `Test ${channel.toLowerCase()} dispatched by ${req.authUser!.email}.`,
        triggeredByUserId: req.authUser!.id,
      });

      return res.json({ ok: true, delivery });
    } catch (error) {
      console.error('Send test outbound message failed:', error);
      return res.status(500).json({ error: 'Unable to dispatch test message', code: 'INTERNAL_ERROR' });
    }
  }
);

intelligenceAdminRouter.post(
  '/notifications/delivery/logs/:id/retry',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (req: AuthRequest, res) => {
    try {
      const result = await retryOutboundMessage(req.orgContext!.organizationId, req.params.id);
      if (!result.ok) {
        return res.status(result.status).json({ error: result.error, code: result.status === 404 ? 'NOT_FOUND' : 'VALIDATION_ERROR' });
      }
      return res.json({ ok: true, record: result.record });
    } catch (error) {
      console.error('Retry outbound message failed:', error);
      return res.status(500).json({ error: 'Unable to retry delivery', code: 'INTERNAL_ERROR' });
    }
  }
);

intelligenceAdminRouter.post(
  '/notifications/delivery/digest/send',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (req: AuthRequest, res) => {
    const orgId = req.orgContext!.organizationId;
    if (!checkOutboundRateLimit(`digest_send:${orgId}`, 4, 60 * 60 * 1000)) {
      return res.status(429).json({
        error: 'Digest send limit reached (4 per hour). Please wait before triggering another summary.',
        code: 'RATE_LIMITED',
      });
    }

    try {
      const result = await buildAndSendWeeklyDigest(orgId, {
        triggeredByUserId: req.authUser!.id,
        origin: resolvePublicAppOrigin(req),
        force: true,
      });

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'WEEKLY_DIGEST_SENT',
        entityType: 'ORGANIZATION',
        entityId: orgId,
        newValues: {
          weekKey: result.weekKey,
          recipientCount: result.recipientCount,
          sentCount: result.sentCount,
          demoCount: result.demoCount,
          failedCount: result.failedCount,
          notConfiguredCount: result.notConfiguredCount,
        },
        ipAddress: req.ip,
      });

      return res.json({ ok: true, ...result });
    } catch (error) {
      console.error('Send weekly digest failed:', error);
      return res.status(500).json({ error: 'Unable to dispatch weekly digest', code: 'INTERNAL_ERROR' });
    }
  }
);

// --- DOCUMENTS (MIME + SIZE VALIDATION) ---

intelligenceAdminRouter.get(
  '/documents',
  requireAuth,
  requireOrgContext,
  requirePermission('documents:read'),
  async (req: AuthRequest, res) => {
    try {
      const list = await db
        .select({
          id: documents.id,
          entityType: documents.entityType,
          entityId: documents.entityId,
          title: documents.title,
          fileName: documents.fileName,
          mimeType: documents.mimeType,
          fileSizeBytes: documents.fileSizeBytes,
          expiryDate: documents.expiryDate,
          createdAt: documents.createdAt,
        })
        .from(documents)
        .where(eq(documents.organizationId, req.orgContext!.organizationId))
        .orderBy(desc(documents.createdAt));

      res.json({ documents: list });
    } catch (error) {
      console.error('List documents failed:', error);
      res.status(500).json({ error: 'Unable to load documents' });
    }
  }
);

intelligenceAdminRouter.post(
  '/documents',
  requireAuth,
  requireOrgContext,
  requirePermission('documents:write'),
  async (req: AuthRequest, res) => {
    const parsed = z
      .object({
        entityType: z.enum(DOCUMENT_ENTITY_TYPES),
        entityId: z.string().min(1).max(128),
        title: z.string().trim().min(2).max(120),
        fileName: z.string().trim().min(3).max(160),
        mimeType: z.string().min(1).max(120),
        dataBase64: z.string().max(3_000_000),
        expiryDate: z.string().trim().optional().nullable(),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid document payload or file exceeds 2MB limit',
        code: 'VALIDATION_ERROR',
      });
    }
    const normalizedMime = normalizeDocumentMime(parsed.data.mimeType);
    if (!isSafeDocumentMime(normalizedMime)) {
      return res.status(400).json({
        error: 'Unsupported file type. Allowed: PDF, JPG, PNG, WEBP, CSV, TXT.',
        code: 'VALIDATION_ERROR',
      });
    }

    const rawExpiry = parsed.data.expiryDate ? parsed.data.expiryDate.trim() : '';
    if (rawExpiry && !isIsoDateString(rawExpiry)) {
      return res.status(400).json({
        error: 'Expiry date must be a valid YYYY-MM-DD date.',
        code: 'VALIDATION_ERROR',
      });
    }
    const normalizedExpiry = rawExpiry || null;

    try {
      const cleanBase64 = parsed.data.dataBase64.replace(/^data:[^;]+;base64,/, '');
      const byteSize = Buffer.from(cleanBase64, 'base64').length;
      if (byteSize === 0) {
        return res.status(400).json({ error: 'Uploaded file appears to be empty.', code: 'VALIDATION_ERROR' });
      }
      if (byteSize > 2 * 1024 * 1024) {
        return res.status(400).json({ error: 'File exceeds maximum allowed size of 2 MB', code: 'VALIDATION_ERROR' });
      }

      const [created] = await db
        .insert(documents)
        .values({
          organizationId: req.orgContext!.organizationId,
          entityType: parsed.data.entityType,
          entityId: parsed.data.entityId,
          title: parsed.data.title,
          fileName: parsed.data.fileName,
          mimeType: normalizedMime,
          fileSizeBytes: byteSize,
          storageKey: `org/${req.orgContext!.organizationId}/${Date.now()}_${parsed.data.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`,
          dataBase64: cleanBase64,
          expiryDate: normalizedExpiry,
          uploadedByUserId: req.authUser!.id,
        })
        .returning({
          id: documents.id,
          entityType: documents.entityType,
          entityId: documents.entityId,
          title: documents.title,
          fileName: documents.fileName,
          mimeType: documents.mimeType,
          fileSizeBytes: documents.fileSizeBytes,
          expiryDate: documents.expiryDate,
          createdAt: documents.createdAt,
        });

      await recordAuditLog({
        organizationId: req.orgContext!.organizationId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'DOCUMENT_UPLOADED',
        entityType: 'DOCUMENT',
        entityId: created.id,
        newValues: {
          title: created.title,
          fileName: created.fileName,
          category: created.entityType,
          expiryDate: created.expiryDate,
        },
        ipAddress: req.ip,
      });

      res.status(201).json({ document: created });
    } catch (error) {
      console.error('Document upload failed:', error);
      res.status(500).json({ error: 'Unable to store document', code: 'INTERNAL_ERROR' });
    }
  }
);

async function canDriverAccessDocument(
  req: AuthRequest,
  doc: { entityType: string; entityId: string; uploadedByUserId: number | null }
): Promise<boolean> {
  if (req.orgContext!.role !== 'DRIVER') return true;
  if (doc.uploadedByUserId && doc.uploadedByUserId === req.authUser!.id) return true;
  if (doc.entityType !== 'DRIVER') return true;
  const orgId = req.orgContext!.organizationId;
  const cleanEmail = (req.authUser!.email || '').trim().toLowerCase();
  const [own] = await db
    .select({ id: drivers.id })
    .from(drivers)
    .where(
      and(
        eq(drivers.organizationId, orgId),
        or(
          eq(drivers.userId, req.authUser!.id),
          cleanEmail ? and(isNull(drivers.userId), sql`lower(${drivers.email}) = ${cleanEmail}`) : sql`false`
        )
      )
    )
    .limit(1);
  return Boolean(own && own.id === doc.entityId);
}

intelligenceAdminRouter.get(
  '/documents/:id/preview',
  requireAuth,
  requireOrgContext,
  requirePermission('documents:read'),
  async (req: AuthRequest, res) => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.id)) {
      return res.status(400).json({ error: 'Invalid document identifier', code: 'VALIDATION_ERROR' });
    }
    try {
      const [doc] = await db
        .select()
        .from(documents)
        .where(and(eq(documents.id, req.params.id), eq(documents.organizationId, req.orgContext!.organizationId)))
        .limit(1);
      if (!doc || !doc.dataBase64) {
        return res.status(404).json({ error: 'Document not found', code: 'NOT_FOUND' });
      }
      if (!(await canDriverAccessDocument(req, doc))) {
        return res.status(403).json({ error: 'Forbidden: You cannot access another driver document', code: 'FORBIDDEN' });
      }
      const safeMime = normalizeDocumentMime(doc.mimeType);
      if (!isSafeDocumentMime(safeMime)) {
        return res.status(415).json({ error: 'Inline preview is not permitted for this file type', code: 'BAD_REQUEST' });
      }
      const buf = Buffer.from(doc.dataBase64, 'base64');
      res.setHeader('Content-Type', safeMime);
      res.setHeader('Content-Disposition', `inline; filename="${doc.fileName.replace(/["\r\n]/g, '')}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=60');
      res.send(buf);
    } catch (error) {
      console.error('Document preview failed:', error);
      res.status(500).json({ error: 'Unable to load document preview', code: 'INTERNAL_ERROR' });
    }
  }
);

intelligenceAdminRouter.get(
  '/documents/:id/download',
  requireAuth,
  requireOrgContext,
  requirePermission('documents:read'),
  async (req: AuthRequest, res) => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.id)) {
      return res.status(400).json({ error: 'Invalid document identifier', code: 'VALIDATION_ERROR' });
    }
    try {
      const [doc] = await db
        .select()
        .from(documents)
        .where(and(eq(documents.id, req.params.id), eq(documents.organizationId, req.orgContext!.organizationId)))
        .limit(1);
      if (!doc || !doc.dataBase64) return res.status(404).json({ error: 'Document not found', code: 'NOT_FOUND' });
      if (!(await canDriverAccessDocument(req, doc))) {
        return res.status(403).json({ error: 'Forbidden: You cannot download another driver document', code: 'FORBIDDEN' });
      }

      const buf = Buffer.from(doc.dataBase64, 'base64');
      res.setHeader('Content-Type', normalizeDocumentMime(doc.mimeType));
      res.setHeader('Content-Disposition', `attachment; filename="${doc.fileName.replace(/["\r\n]/g, '')}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(buf);
    } catch (error) {
      console.error('Document download failed:', error);
      res.status(500).json({ error: 'Unable to download document', code: 'INTERNAL_ERROR' });
    }
  }
);

intelligenceAdminRouter.delete(
  '/documents/:id',
  requireAuth,
  requireOrgContext,
  requirePermission('documents:write'),
  async (req: AuthRequest, res) => {
    try {
      const [deleted] = await db
        .delete(documents)
        .where(and(eq(documents.id, req.params.id), eq(documents.organizationId, req.orgContext!.organizationId)))
        .returning({
          id: documents.id,
          title: documents.title,
          fileName: documents.fileName,
          entityType: documents.entityType,
        });

      if (!deleted) {
        return res.status(404).json({ error: 'Document not found', code: 'NOT_FOUND' });
      }

      await recordAuditLog({
        organizationId: req.orgContext!.organizationId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'DOCUMENT_DELETED',
        entityType: 'DOCUMENT',
        entityId: deleted.id,
        previousValues: deleted,
        ipAddress: req.ip,
      });

      res.json({ ok: true, id: deleted.id });
    } catch (error) {
      console.error('Document delete failed:', error);
      res.status(500).json({ error: 'Unable to delete document', code: 'INTERNAL_ERROR' });
    }
  }
);

// --- REPORTS EXPORT (CSV & PRINTABLE PDF DATA) ---
function toCsv(headers: string[], rows: Array<Array<string | number | boolean | null | undefined>>): string {
  const esc = (v: unknown) => {
    const str = v === null || v === undefined ? '' : String(v);
    return `"${str.replace(/"/g, '""')}"`;
  };
  return [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
}

intelligenceAdminRouter.get(
  '/reports/export',
  requireAuth,
  requireOrgContext,
  requirePermission('reports:export'),
  async (req: AuthRequest, res) => {
    const type = String(req.query.type || 'vehicles');
    const format = String(req.query.format || 'csv');
    const orgId = req.orgContext!.organizationId;

    try {
      let headers: string[] = [];
      let rows: Array<Array<string | number | boolean | null>> = [];
      let title = 'FleetCore Report';

      if (type === 'vehicles') {
        title = 'Vehicle Registry & Compliance Report';
        const data = await db.select().from(vehicles).where(eq(vehicles.organizationId, orgId));
        headers = ['Registration', 'Make', 'Model', 'Year', 'Category', 'Status', 'Odometer (km)', 'Insurance Expiry', 'NTSA Expiry'];
        rows = data.map((v) => [
          v.registrationNumber,
          v.make,
          v.model,
          v.year,
          v.category,
          v.status,
          v.currentOdometerKm,
          v.insuranceExpiry || '',
          v.ntsaInspectionExpiry || '',
        ]);
      } else if (type === 'drivers') {
        title = 'Drivers & NTSA Licence Report';
        const data = await db.select().from(drivers).where(eq(drivers.organizationId, orgId));
        headers = ['Full Name', 'Phone', 'Licence No', 'Class', 'Licence Expiry', 'Status', 'Safety Score'];
        rows = data.map((d) => [d.fullName, d.phone, d.licenceNumber, d.licenceClass, d.licenceExpiry, d.availabilityStatus, d.safetyScore]);
      } else if (type === 'trips') {
        title = 'Trips & Dispatch Performance Report';
        const data = await db.select().from(trips).where(eq(trips.organizationId, orgId));
        headers = ['Trip Code', 'Departure', 'Destination', 'Status', 'Distance (km)', 'Purpose'];
        rows = data.map((t) => [t.tripCode, t.departureLocation, t.destination, t.status, t.distanceTravelledKm, t.purpose]);
      } else if (type === 'fuel') {
        title = 'Fuel Consumption & Efficiency Report';
        const data = await db.select().from(fuelTransactions).where(eq(fuelTransactions.organizationId, orgId));
        headers = ['Station', 'Fuel Type', 'Litres', 'Unit Price', 'Total Amount', 'Odometer (km)', 'Efficiency (km/L)', 'Cost/km', 'Anomaly'];
        rows = data.map((f) => [
          f.station,
          f.fuelType,
          f.litres,
          f.unitPrice,
          f.totalAmount,
          f.odometerKm,
          f.calculatedEfficiencyKmPerL || '',
          f.costPerKm || '',
          f.isAnomaly ? 'YES' : 'NO',
        ]);
      } else if (type === 'expenses') {
        title = 'Operational Expenses Report';
        const data = await db.select().from(expenses).where(eq(expenses.organizationId, orgId));
        headers = ['Date', 'Category', 'Amount', 'Currency', 'Status', 'Description'];
        rows = data.map((e) => [e.expenseDate, e.category, e.amount, e.currency, e.status, e.description]);
      } else if (type === 'maintenance') {
        title = 'Maintenance & Workshop Expenditure Report';
        const data = await db.select().from(maintenanceRecords).where(eq(maintenanceRecords.organizationId, orgId));
        headers = ['Title', 'Type', 'Garage', 'Labour Cost', 'Parts Cost', 'Total Cost', 'Downtime (h)', 'Status'];
        rows = data.map((m) => [m.title, m.maintenanceType, m.garageName, m.labourCost, m.partsCost, m.totalCost, m.downtimeHours, m.status]);
      } else if (type === 'inspections') {
        title = 'Vehicle Safety Inspections Report';
        const data = await db.select().from(inspections).where(eq(inspections.organizationId, orgId));
        headers = ['Type', 'Odometer (km)', 'Overall Result', 'Critical Fail', 'Approval Status', 'Notes'];
        rows = data.map((i) => [i.inspectionType, i.odometerKm, i.overallResult, i.hasCriticalFailure, i.approvalStatus, i.damageNotes || '']);
      } else {
        title = 'Fleet Performance Executive Summary';
        const data = await db.select().from(vehicles).where(eq(vehicles.organizationId, orgId));
        headers = ['Registration', 'Status', 'Safe to Operate', 'Odometer (km)', 'Estimated Value'];
        rows = data.map((v) => [v.registrationNumber, v.status, v.isSafeToOperate, v.currentOdometerKm, v.currentEstimatedValue]);
      }

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'REPORT_EXPORTED',
        entityType: 'REPORT',
        entityId: `${type}.${format}`,
        ipAddress: req.ip,
      });

      if (format === 'json' || format === 'pdf') {
        return res.json({
          title,
          organizationName: req.orgContext!.organizationName,
          generatedAt: new Date().toISOString(),
          headers,
          rows,
        });
      }

      const csv = toCsv(headers, rows);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="fleetcore-${type}-report.csv"`);
      res.send(csv);
    } catch (error) {
      console.error('Export report failed:', error);
      res.status(500).json({ error: 'Unable to export report' });
    }
  }
);

// --- AUDIT LOGS (IMMUTABLE READ-ONLY WITH OPT-IN PAGINATION) ---
intelligenceAdminRouter.get(
  '/audit-logs',
  requireAuth,
  requireOrgContext,
  requirePermission('audit:read'),
  async (req: AuthRequest, res) => {
    try {
      const search = String(req.query.search || '').trim().toLowerCase();
      const rows = await db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.organizationId, req.orgContext!.organizationId))
        .orderBy(desc(auditLogs.createdAt))
        .limit(500);

      const filtered = search
        ? rows.filter(
            (l) =>
              l.action.toLowerCase().includes(search) ||
              l.entityType.toLowerCase().includes(search) ||
              (l.actorEmail || '').toLowerCase().includes(search) ||
              (l.entityId || '').toLowerCase().includes(search)
          )
        : rows;

      const hasPagination = req.query.page !== undefined || req.query.limit !== undefined;
      if (hasPagination) {
        const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
        const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || '25'), 10) || 25));
        const sliced = slicePaginatedRows(filtered, page, limit);
        return res.json({ logs: sliced.items, pagination: sliced.pagination });
      }

      const defaultLogs = filtered.slice(0, 150);
      res.json({
        logs: defaultLogs,
        pagination: computePaginationMeta({ page: 1, limit: Math.max(1, defaultLogs.length), total: filtered.length }),
      });
    } catch (error) {
      console.error('Load audit logs failed:', error);
      res.status(500).json({ error: 'Unable to load audit logs' });
    }
  }
);

// --- BILLING & SUBSCRIPTIONS + M-PESA DARAJA STK PUSH ---
intelligenceAdminRouter.get(
  '/billing/overview',
  requireAuth,
  requireOrgContext,
  async (req: AuthRequest, res) => {
    try {
      await ensurePlansSeeded();
      const orgId = req.orgContext!.organizationId;
      const [sub] = await db
        .select({
          subscription: organizationSubscriptions,
          plan: subscriptionPlans,
        })
        .from(organizationSubscriptions)
        .innerJoin(subscriptionPlans, eq(organizationSubscriptions.planId, subscriptionPlans.id))
        .where(eq(organizationSubscriptions.organizationId, orgId))
        .limit(1);

      const allPlans = await db.select().from(subscriptionPlans).where(eq(subscriptionPlans.isActive, true));
      allPlans.sort((a, b) => Number(a.monthlyPriceKes) - Number(b.monthlyPriceKes));

      const [orgInvoices, orgTransactions] = await Promise.all([
        db
          .select()
          .from(invoices)
          .where(eq(invoices.organizationId, orgId))
          .orderBy(desc(invoices.issuedAt)),
        db
          .select()
          .from(mpesaTransactions)
          .where(eq(mpesaTransactions.organizationId, orgId))
          .orderBy(desc(mpesaTransactions.createdAt))
          .limit(100),
      ]);

      const txByInvoice = new Map<string, typeof orgTransactions>();
      for (const txRow of orgTransactions) {
        const list = txByInvoice.get(txRow.invoiceId) || [];
        list.push(txRow);
        txByInvoice.set(txRow.invoiceId, list);
      }

      const invoicesWithTransactions = orgInvoices.map((inv) => ({
        ...inv,
        transactions: txByInvoice.get(inv.id) || [],
      }));

      const usage = await getOrganizationUsageAndLimits(orgId);

      res.json({
        subscription: sub?.subscription || null,
        currentPlan: sub?.plan || null,
        plans: allPlans,
        invoices: invoicesWithTransactions,
        usage,
        mpesaConfigured: isDarajaConfigured(),
        mpesaEnvironment: getMpesaEnvironment(),
      });
    } catch (error) {
      console.error('Billing overview failed:', error);
      res.status(500).json({ error: 'Unable to load billing overview' });
    }
  }
);

intelligenceAdminRouter.post(
  '/billing/change-plan',
  requireAuth,
  requireOrgContext,
  requirePermission('billing:manage'),
  async (req: AuthRequest, res) => {
    const parsed = z
      .object({
        planCode: z.enum(['starter', 'business', 'professional', 'enterprise']),
        mpesaPhone: z.string().optional(),
        initiateStk: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid plan change request' });

    try {
      const orgId = req.orgContext!.organizationId;
      const [plan] = await db
        .select()
        .from(subscriptionPlans)
        .where(eq(subscriptionPlans.code, parsed.data.planCode))
        .limit(1);
      if (!plan) return res.status(404).json({ error: 'Plan not found' });

      let normalizedPhone: string | null = null;
      if (parsed.data.mpesaPhone?.trim()) {
        try {
          normalizedPhone = normalizeKenyanPhone(parsed.data.mpesaPhone);
        } catch (err) {
          return res.status(400).json({ error: (err as Error).message });
        }
      }

      const now = new Date();
      const nextPeriod = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

      const [existingSub] = await db
        .select()
        .from(organizationSubscriptions)
        .where(eq(organizationSubscriptions.organizationId, orgId))
        .limit(1);

      let subId = existingSub?.id;
      if (existingSub) {
        await db
          .update(organizationSubscriptions)
          .set({
            mpesaPhone: normalizedPhone || existingSub.mpesaPhone,
            updatedAt: now,
          })
          .where(eq(organizationSubscriptions.id, existingSub.id));
      } else {
        const [createdSub] = await db
          .insert(organizationSubscriptions)
          .values({
            organizationId: orgId,
            planId: plan.id,
            status: 'TRIAL',
            currentPeriodStart: now,
            currentPeriodEnd: nextPeriod,
            billingEmail: req.authUser!.email,
            mpesaPhone: normalizedPhone,
          })
          .returning();
        subId = createdSub.id;
      }

      const invoiceNumber = `INV-FC-${Date.now().toString().slice(-6)}`;
      const mpesaConfigured = isDarajaConfigured();
      const mpesaEnvironment = getMpesaEnvironment();

      const [inv] = await db
        .insert(invoices)
        .values({
          organizationId: orgId,
          subscriptionId: subId ?? null,
          planId: plan.id,
          invoiceNumber,
          amountKes: plan.monthlyPriceKes,
          currency: 'KES',
          status: 'PENDING',
          paymentProvider: 'MPESA',
          notes: `Subscription upgrade invoice for ${plan.name}. Pay via M-Pesa STK Push to activate.`,
        })
        .returning();

      let createdTx: typeof mpesaTransactions.$inferSelect | null = null;
      let finalInv = inv;

      if (parsed.data.initiateStk && normalizedPhone) {
        const dispatch = await dispatchStkPush({
          phoneNumber: normalizedPhone,
          amountKes: Number(plan.monthlyPriceKes),
          invoiceNumber,
          organizationName: req.orgContext!.organizationName,
        });

        const [txRow] = await db
          .insert(mpesaTransactions)
          .values({
            organizationId: orgId,
            invoiceId: inv.id,
            initiatedByUserId: req.authUser!.id,
            phoneNumber: normalizedPhone,
            amountKes: plan.monthlyPriceKes,
            merchantRequestId: dispatch.merchantRequestId,
            checkoutRequestId: dispatch.checkoutRequestId,
            status: 'PENDING',
            resultDesc: dispatch.customerMessage,
            isSandbox: dispatch.isSandbox,
          })
          .returning();
        createdTx = txRow;

        const [updatedInv] = await db
          .update(invoices)
          .set({
            status: 'PROCESSING',
            checkoutRequestId: dispatch.checkoutRequestId,
            lastError: null,
            notes: dispatch.isSandbox
              ? `Sandbox STK Push initiated to ${normalizedPhone}. Awaiting sandbox confirmation.`
              : `M-Pesa STK Push sent to ${normalizedPhone}. Awaiting Safaricom callback.`,
            updatedAt: now,
          })
          .where(eq(invoices.id, inv.id))
          .returning();
        finalInv = updatedInv;
      }

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'SUBSCRIPTION_INVOICE_CREATED',
        entityType: 'INVOICE',
        entityId: inv.id,
        newValues: {
          planCode: plan.code,
          invoiceNumber,
          initiateStk: Boolean(parsed.data.initiateStk && normalizedPhone),
        },
        ipAddress: req.ip,
      });

      res.json({
        invoice: finalInv,
        transaction: createdTx,
        mpesaConfigured,
        mpesaEnvironment,
        message: createdTx
          ? `Invoice ${invoiceNumber} issued and M-Pesa STK prompt dispatched to ${normalizedPhone}.`
          : `Invoice ${invoiceNumber} issued for ${plan.name}. Complete M-Pesa payment to activate.`,
      });
    } catch (error) {
      console.error('Change plan failed:', error);
      res.status(500).json({ error: 'Unable to create subscription invoice' });
    }
  }
);

intelligenceAdminRouter.post(
  '/billing/mpesa/stk-push',
  requireAuth,
  requireOrgContext,
  requirePermission('billing:manage'),
  async (req: AuthRequest, res) => {
    const parsed = z
      .object({
        invoiceId: z.string().uuid(),
        phoneNumber: z.string().min(9),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid invoiceId and Kenyan M-Pesa phone number are required.' });
    }

    let normalizedPhone: string;
    try {
      normalizedPhone = normalizeKenyanPhone(parsed.data.phoneNumber);
    } catch (err) {
      return res.status(400).json({ error: (err as Error).message });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const [invoice] = await db
        .select()
        .from(invoices)
        .where(and(eq(invoices.id, parsed.data.invoiceId), eq(invoices.organizationId, orgId)))
        .limit(1);

      if (!invoice) {
        return res.status(404).json({ error: 'Invoice not found for this organization.' });
      }
      if (invoice.status === 'PAID') {
        return res.status(409).json({ error: 'This invoice has already been paid.' });
      }

      const dispatch = await dispatchStkPush({
        phoneNumber: normalizedPhone,
        amountKes: Number(invoice.amountKes),
        invoiceNumber: invoice.invoiceNumber,
        organizationName: req.orgContext!.organizationName,
      });

      const now = new Date();
      const [txRow] = await db
        .insert(mpesaTransactions)
        .values({
          organizationId: orgId,
          invoiceId: invoice.id,
          initiatedByUserId: req.authUser!.id,
          phoneNumber: normalizedPhone,
          amountKes: invoice.amountKes,
          merchantRequestId: dispatch.merchantRequestId,
          checkoutRequestId: dispatch.checkoutRequestId,
          status: 'PENDING',
          resultDesc: dispatch.customerMessage,
          isSandbox: dispatch.isSandbox,
        })
        .returning();

      const [updatedInvoice] = await db
        .update(invoices)
        .set({
          status: 'PROCESSING',
          checkoutRequestId: dispatch.checkoutRequestId,
          lastError: null,
          notes: dispatch.isSandbox
            ? `Sandbox STK Push initiated to ${normalizedPhone}. Awaiting sandbox simulation.`
            : `M-Pesa STK Push dispatched to ${normalizedPhone}. Awaiting Safaricom callback.`,
          updatedAt: now,
        })
        .where(eq(invoices.id, invoice.id))
        .returning();

      await db
        .update(organizationSubscriptions)
        .set({ mpesaPhone: normalizedPhone, updatedAt: now })
        .where(eq(organizationSubscriptions.organizationId, orgId));

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'MPESA_STK_INITIATED',
        entityType: 'INVOICE',
        entityId: invoice.id,
        newValues: {
          checkoutRequestId: dispatch.checkoutRequestId,
          phoneNumber: normalizedPhone,
          amountKes: invoice.amountKes,
          isSandbox: dispatch.isSandbox,
        },
        ipAddress: req.ip,
      });

      res.status(201).json({
        transaction: txRow,
        invoice: updatedInvoice,
        dispatch,
      });
    } catch (error) {
      console.error('M-Pesa STK Push failed:', error);
      res.status(502).json({ error: (error as Error).message || 'Unable to initiate M-Pesa STK Push' });
    }
  }
);

intelligenceAdminRouter.get(
  '/billing/mpesa/status/:checkoutRequestId',
  requireAuth,
  requireOrgContext,
  requirePermission('billing:manage'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const checkoutRequestId = String(req.params.checkoutRequestId || '').trim();
      if (!checkoutRequestId) return res.status(400).json({ error: 'checkoutRequestId is required' });

      const [txRow] = await db
        .select()
        .from(mpesaTransactions)
        .where(
          and(
            eq(mpesaTransactions.checkoutRequestId, checkoutRequestId),
            eq(mpesaTransactions.organizationId, orgId)
          )
        )
        .limit(1);

      if (!txRow) return res.status(404).json({ error: 'M-Pesa transaction not found' });

      if ((txRow.status === 'INITIATED' || txRow.status === 'PENDING') && !txRow.isSandbox && isDarajaConfigured()) {
        try {
          const liveResult = await queryLiveDarajaStkStatus(checkoutRequestId);
          if (liveResult) {
            const settled = await settleMpesaTransaction({
              checkoutRequestId,
              organizationId: orgId,
              resultCode: liveResult.resultCode,
              resultDesc: liveResult.resultDesc,
              actorUserId: req.authUser!.id,
              actorEmail: req.authUser!.email,
              ipAddress: req.ip,
            });
            if (settled.found) {
              return res.json({
                transaction: settled.transaction,
                invoice: settled.invoice,
                subscription: settled.subscription,
              });
            }
          }
        } catch (queryErr) {
          console.warn('Daraja STK query fallback notice:', (queryErr as Error).message);
        }
      }

      const [invoice] = await db
        .select()
        .from(invoices)
        .where(and(eq(invoices.id, txRow.invoiceId), eq(invoices.organizationId, orgId)))
        .limit(1);

      const [subscription] = await db
        .select()
        .from(organizationSubscriptions)
        .where(eq(organizationSubscriptions.organizationId, orgId))
        .limit(1);

      res.json({
        transaction: txRow,
        invoice: invoice || null,
        subscription: subscription || null,
      });
    } catch (error) {
      console.error('M-Pesa status check failed:', error);
      res.status(500).json({ error: 'Unable to query M-Pesa transaction status' });
    }
  }
);

intelligenceAdminRouter.get(
  '/billing/invoices/:id/transactions',
  requireAuth,
  requireOrgContext,
  async (req: AuthRequest, res) => {
    const idCheck = z.string().uuid().safeParse(req.params.id);
    if (!idCheck.success) return res.status(400).json({ error: 'Invalid invoice ID' });

    try {
      const orgId = req.orgContext!.organizationId;
      const rows = await db
        .select()
        .from(mpesaTransactions)
        .where(and(eq(mpesaTransactions.organizationId, orgId), eq(mpesaTransactions.invoiceId, idCheck.data)))
        .orderBy(desc(mpesaTransactions.createdAt));

      res.json({ transactions: rows });
    } catch (error) {
      console.error('Load invoice transactions failed:', error);
      res.status(500).json({ error: 'Unable to load M-Pesa transaction attempts' });
    }
  }
);

intelligenceAdminRouter.post('/billing/mpesa/callback', async (req, res) => {
  try {
    const expectedSecret = process.env.MPESA_CALLBACK_SECRET?.trim();
    if (expectedSecret) {
      const provided = String(
        req.query.token || req.headers['x-mpesa-callback-secret'] || ''
      ).trim();
      const a = Buffer.from(provided);
      const b = Buffer.from(expectedSecret);
      if (a.length !== b.length || !timingSafeEqual(a, b)) {
        return res.status(401).json({ ResultCode: 1, ResultDesc: 'Unauthorized callback token' });
      }
    }

    const parsed = parseDarajaCallbackPayload(req.body);
    const settled = await settleMpesaTransaction({
      checkoutRequestId: parsed.checkoutRequestId,
      resultCode: parsed.resultCode,
      resultDesc: parsed.resultDesc,
      mpesaReceiptNumber: parsed.mpesaReceiptNumber,
      transactionDate: parsed.transactionDate,
      callbackPayload: parsed.rawBody,
      ipAddress: req.ip,
    });

    if (!settled.found) {
      console.warn('Daraja callback received for unknown CheckoutRequestID:', parsed.checkoutRequestId);
    }

    res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
  } catch (error) {
    console.error('Daraja callback error:', error);
    res.status(400).json({ ResultCode: 1, ResultDesc: (error as Error).message || 'Invalid callback payload' });
  }
});

intelligenceAdminRouter.post(
  '/billing/mpesa/sandbox-simulate',
  requireAuth,
  requireOrgContext,
  requirePermission('billing:manage'),
  async (req: AuthRequest, res) => {
    const parsed = z
      .object({
        checkoutRequestId: z.string().min(5),
        outcome: z.enum(['PAID', 'CANCELLED', 'FAILED']),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid checkoutRequestId and simulation outcome are required.' });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const [txRow] = await db
        .select()
        .from(mpesaTransactions)
        .where(
          and(
            eq(mpesaTransactions.checkoutRequestId, parsed.data.checkoutRequestId),
            eq(mpesaTransactions.organizationId, orgId)
          )
        )
        .limit(1);

      if (!txRow) {
        return res.status(404).json({ error: 'Sandbox M-Pesa transaction not found.' });
      }
      if (!txRow.isSandbox) {
        return res.status(403).json({
          error: 'Sandbox simulation is forbidden on live Daraja transactions.',
        });
      }

      const resultCode =
        parsed.data.outcome === 'PAID' ? 0 : parsed.data.outcome === 'CANCELLED' ? 1032 : 1;
      const resultDesc =
        parsed.data.outcome === 'PAID'
          ? 'The service request is processed successfully. [Sandbox Simulated]'
          : parsed.data.outcome === 'CANCELLED'
            ? 'Request cancelled by user [Sandbox Simulated]'
            : 'Insufficient funds in M-Pesa account [Sandbox Simulated]';

      const receipt =
        parsed.data.outcome === 'PAID'
          ? `SFC${Date.now().toString().slice(-7).toUpperCase()}`
          : null;

      const settled = await settleMpesaTransaction({
        checkoutRequestId: txRow.checkoutRequestId,
        organizationId: orgId,
        resultCode,
        resultDesc,
        mpesaReceiptNumber: receipt,
        transactionDate: new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14),
        callbackPayload: {
          simulated: true,
          outcome: parsed.data.outcome,
          simulatedByUserId: req.authUser!.id,
        },
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        ipAddress: req.ip,
      });

      if (!settled.found) {
        return res.status(404).json({ error: 'Transaction not found' });
      }

      res.json({
        settled: true,
        alreadySettled: settled.alreadySettled,
        transaction: settled.transaction,
        invoice: settled.invoice,
        subscription: settled.subscription,
      });
    } catch (error) {
      console.error('Sandbox simulation failed:', error);
      res.status(500).json({ error: 'Unable to simulate M-Pesa callback' });
    }
  }
);

// --- SUPER ADMIN ---
intelligenceAdminRouter.get(
  '/super-admin/overview',
  requireAuth,
  requireSuperAdmin,
  async (_req: AuthRequest, res) => {
    try {
      await ensurePlansSeeded();
      const [allOrgs, allPlans, recentAudit] = await Promise.all([
        db.select().from(organizations).orderBy(desc(organizations.createdAt)),
        db.select().from(subscriptionPlans),
        db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(40),
      ]);

      allPlans.sort((a, b) => Number(a.monthlyPriceKes) - Number(b.monthlyPriceKes));

      const [{ totalVehicles }] = await db
        .select({ totalVehicles: sql<number>`count(*)::int` })
        .from(vehicles)
        .where(eq(vehicles.isArchived, false));
      const [{ totalTrips }] = await db.select({ totalTrips: sql<number>`count(*)::int` }).from(trips);

      res.json({
        metrics: {
          totalOrganizations: allOrgs.length,
          activeOrganizations: allOrgs.filter((o) => o.status === 'ACTIVE').length,
          totalVehicles,
          totalTrips,
        },
        organizations: allOrgs,
        plans: allPlans,
        auditLogs: recentAudit,
      });
    } catch (error) {
      console.error('Super admin overview failed:', error);
      res.status(500).json({ error: 'Unable to load platform metrics' });
    }
  }
);

intelligenceAdminRouter.patch(
  '/super-admin/organizations/:id/status',
  requireAuth,
  requireSuperAdmin,
  async (req: AuthRequest, res) => {
    const parsed = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid status' });

    try {
      const [updated] = await db
        .update(organizations)
        .set({ status: parsed.data.status, updatedAt: new Date() })
        .where(eq(organizations.id, req.params.id))
        .returning();
      if (!updated) return res.status(404).json({ error: 'Organization not found' });

      await recordAuditLog({
        organizationId: updated.id,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: `PLATFORM_ORG_${parsed.data.status}`,
        entityType: 'ORGANIZATION',
        entityId: updated.id,
        ipAddress: req.ip,
      });

      res.json({ organization: updated });
    } catch (error) {
      console.error('Super admin toggle org failed:', error);
      res.status(500).json({ error: 'Unable to update organization status' });
    }
  }
);

intelligenceAdminRouter.patch(
  '/super-admin/plans/:id',
  requireAuth,
  requireSuperAdmin,
  async (req: AuthRequest, res) => {
    const parsed = z
      .object({
        monthlyPriceKes: z.coerce.number().min(0),
        vehicleLimit: z.coerce.number().int().min(1),
        userLimit: z.coerce.number().int().min(1),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid plan parameters' });

    try {
      const planId = Number.parseInt(req.params.id, 10);
      const [updated] = await db
        .update(subscriptionPlans)
        .set({
          monthlyPriceKes: parsed.data.monthlyPriceKes.toFixed(2),
          vehicleLimit: parsed.data.vehicleLimit,
          userLimit: parsed.data.userLimit,
        })
        .where(eq(subscriptionPlans.id, planId))
        .returning();
      if (!updated) return res.status(404).json({ error: 'Plan not found' });
      res.json({ plan: updated });
    } catch (error) {
      console.error('Update plan failed:', error);
      res.status(500).json({ error: 'Unable to update subscription plan' });
    }
  }
);
