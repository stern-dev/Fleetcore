import crypto from 'node:crypto';
import { Router } from 'express';
import { and, asc, desc, eq, ilike, inArray, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  drivers,
  fuelTransactions,
  geofences,
  routePlans,
  routePlanStops,
  trips,
  tripStops,
  vehicles,
} from '../../db/schema.ts';
import { type AuthRequest, requireAuth, requireOrgContext, requirePermission } from '../auth.ts';
import { createNotificationIfNew, recordAuditLog } from '../audit.ts';
import { AppError } from '../errors.ts';
import { broadcastToOrganization } from '../ws.ts';
import { hasPermission } from '../../shared/rbac.ts';
import { assessCombinedDispatchCompliance } from '../../shared/fleetIntegrity.ts';
import { validateDispatchOverride } from '../../shared/compliance.ts';
import {
  computePaginationMeta,
  slicePaginatedRows,
  SlidingWindowRateLimiter,
} from '../../shared/fleetIntelligence.ts';
import {
  COORDS_SOURCES,
  deriveVehicleFuelBaseline,
  type FuelHistorySample,
  hhMmToMinutes,
  isCachedCoordFresh,
  isValidHhMm,
  MAX_TOTAL_STOPS,
  REGION_SCOPES,
  ROUTE_OBJECTIVES,
  ROUTE_PLAN_STATUSES,
  sanitizeStopText,
  STOP_PRIORITIES,
  STOP_ROLES,
  stripExpiredCoords,
  TOLL_POLICIES,
} from '../../shared/routeOptimization.ts';
import {
  analyzeOptimizedRoutes,
  geminiBriefSchema,
  isGeminiConfigured,
} from '../services/geminiClient.ts';

export const routePlanRouter = Router();

const aiAnalyzeLimiter = new SlidingWindowRateLimiter();
const AI_ANALYZE_TIER = { name: 'api' as const, maxRequests: 25, windowMs: 60 * 60_000 };
const uuidSchema = z.string().uuid();
const hhMmSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'Time must use HH:MM format')
  .optional()
  .nullable();

function canAccessPlanner(req: AuthRequest): boolean {
  const ctx = req.orgContext;
  if (!ctx) return false;
  if (ctx.role !== 'DRIVER') return true;
  return (
    hasPermission(ctx.role, 'trips:request', ctx.customPermissions) ||
    hasPermission(ctx.role, 'trips:approve', ctx.customPermissions)
  );
}

const stopInputSchema = z.object({
  role: z.enum(STOP_ROLES),
  inputOrder: z.coerce.number().int().min(0).max(MAX_TOTAL_STOPS),
  optimizedOrder: z.coerce.number().int().min(0).max(MAX_TOTAL_STOPS),
  label: z.string().trim().min(1).max(160),
  address: z.string().trim().max(260).optional().nullable(),
  placeId: z.string().trim().max(200).optional().nullable(),
  geofenceId: z.string().uuid().optional().nullable(),
  lat: z.coerce.number().min(-90).max(90).optional().nullable(),
  lng: z.coerce.number().min(-180).max(180).optional().nullable(),
  coordsSource: z.enum(COORDS_SOURCES).default('GOOGLE_PLACES'),
  coordsCachedAt: z.string().optional().nullable(),
  priority: z.enum(STOP_PRIORITIES).default('NORMAL'),
  windowStart: hhMmSchema,
  windowEnd: hhMmSchema,
  serviceMinutes: z.coerce.number().int().min(0).max(480).default(15),
  notes: z.string().trim().max(300).optional().nullable(),
});

const saveRoutePlanSchema = z.object({
  title: z.string().trim().min(2).max(140),
  vehicleId: z.string().uuid().optional().nullable(),
  driverId: z.string().uuid().optional().nullable(),
  objective: z.enum(ROUTE_OBJECTIVES).default('BALANCED'),
  regionScope: z.enum(REGION_SCOPES).default('KE'),
  returnToDepot: z.boolean().default(false),
  tollPolicy: z.enum(TOLL_POLICIES).default('COMPARE'),
  avoidHighways: z.boolean().default(false),
  avoidFerries: z.boolean().default(false),
  plannedDepartureAt: z.string().optional().nullable(),
  fuelEfficiencyKmPerL: z.coerce.number().min(0.5).max(80).default(7.5),
  fuelPricePerLitre: z.coerce.number().min(0).max(2000).default(178),
  estimatedTollAllowance: z.coerce.number().min(0).max(100000).default(0),
  selectedOptionKey: z.string().trim().max(64).optional().nullable(),
  aiBriefJson: geminiBriefSchema.extend({ generatedAt: z.string().optional() }).optional().nullable(),
  stops: z.array(stopInputSchema).min(2).max(MAX_TOTAL_STOPS),
});

function parseOptionalDate(val: string | null | undefined): Date | null {
  if (!val) return null;
  const ms = Date.parse(val);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms);
}

function normalizeStopForDb(
  orgId: string,
  routePlanId: string,
  stop: z.infer<typeof stopInputSchema>,
  now: Date
): typeof routePlanStops.$inferInsert {
  const hasCoords =
    typeof stop.lat === 'number' &&
    typeof stop.lng === 'number' &&
    Number.isFinite(stop.lat) &&
    Number.isFinite(stop.lng);

  let coordsCachedAt: Date | null = null;
  if (hasCoords) {
    if (stop.coordsSource === 'GEOFENCE') {
      coordsCachedAt = now;
    } else {
      const parsed = parseOptionalDate(stop.coordsCachedAt);
      if (parsed && parsed.getTime() <= now.getTime() + 60_000) {
        coordsCachedAt = parsed;
      } else {
        coordsCachedAt = now;
      }
    }
  }

  return {
    organizationId: orgId,
    routePlanId,
    role: stop.role,
    inputOrder: stop.inputOrder,
    optimizedOrder: stop.optimizedOrder,
    label: sanitizeStopText(stop.label, 160),
    address: stop.address ? sanitizeStopText(stop.address, 260) : null,
    placeId: stop.placeId ? sanitizeStopText(stop.placeId, 200) : null,
    geofenceId: stop.geofenceId ?? null,
    lat: hasCoords ? stop.lat!.toFixed(6) : null,
    lng: hasCoords ? stop.lng!.toFixed(6) : null,
    coordsSource: stop.coordsSource,
    coordsCachedAt,
    priority: stop.priority,
    windowStart: isValidHhMm(stop.windowStart) ? stop.windowStart : null,
    windowEnd: isValidHhMm(stop.windowEnd) ? stop.windowEnd : null,
    serviceMinutes: stop.serviceMinutes,
    notes: stop.notes ? sanitizeStopText(stop.notes, 300) : null,
  };
}

function serializePlanDetail(
  plan: typeof routePlans.$inferSelect,
  stops: Array<typeof routePlanStops.$inferSelect>
) {
  const nowMs = Date.now();
  return {
    id: plan.id,
    title: plan.title,
    status: plan.status,
    vehicleId: plan.vehicleId,
    driverId: plan.driverId,
    tripId: plan.tripId,
    objective: plan.objective,
    regionScope: plan.regionScope,
    returnToDepot: plan.returnToDepot,
    tollPolicy: plan.tollPolicy,
    avoidHighways: plan.avoidHighways,
    avoidFerries: plan.avoidFerries,
    plannedDepartureAt: plan.plannedDepartureAt ? plan.plannedDepartureAt.toISOString() : null,
    fuelEfficiencyKmPerL: Number(plan.fuelEfficiencyKmPerL),
    fuelPricePerLitre: Number(plan.fuelPricePerLitre),
    estimatedTollAllowance: Number(plan.estimatedTollAllowance),
    selectedOptionKey: plan.selectedOptionKey,
    aiBriefJson: plan.aiBriefJson ?? null,
    createdAt: plan.createdAt.toISOString(),
    updatedAt: plan.updatedAt.toISOString(),
    stops: stops.map((s) => {
      const fresh = stripExpiredCoords(s, nowMs);
      return {
        id: s.id,
        role: s.role,
        inputOrder: s.inputOrder,
        optimizedOrder: s.optimizedOrder,
        label: s.label,
        address: s.address,
        placeId: s.placeId,
        geofenceId: s.geofenceId,
        lat: fresh.lat,
        lng: fresh.lng,
        coordsSource: s.coordsSource,
        coordsCachedAt: s.coordsCachedAt ? s.coordsCachedAt.toISOString() : null,
        priority: s.priority,
        windowStart: s.windowStart,
        windowEnd: s.windowEnd,
        serviceMinutes: s.serviceMinutes,
        notes: s.notes,
      };
    }),
  };
}

// --- CONTEXT (Vehicles with fuel baseline, Drivers, Tenant Geofences) ---
routePlanRouter.get(
  '/route-plans/context',
  requireAuth,
  requireOrgContext,
  requirePermission('trips:read'),
  async (req: AuthRequest, res) => {
    if (!canAccessPlanner(req)) {
      return res.status(403).json({ error: 'Forbidden: Route Optimizer is restricted to dispatch and operations roles.' });
    }
    try {
      const orgId = req.orgContext!.organizationId;
      const [orgVehicles, orgDrivers, orgGeofences] = await Promise.all([
        db
          .select()
          .from(vehicles)
          .where(and(eq(vehicles.organizationId, orgId), eq(vehicles.isArchived, false)))
          .orderBy(asc(vehicles.registrationNumber)),
        db
          .select()
          .from(drivers)
          .where(eq(drivers.organizationId, orgId))
          .orderBy(asc(drivers.fullName)),
        db
          .select({
            id: geofences.id,
            name: geofences.name,
            zoneType: geofences.zoneType,
            centerLat: geofences.centerLat,
            centerLng: geofences.centerLng,
            radiusMeters: geofences.radiusMeters,
          })
          .from(geofences)
          .where(and(eq(geofences.organizationId, orgId), eq(geofences.isActive, true)))
          .orderBy(asc(geofences.name)),
      ]);

      const fuelByVehicle: Record<string, FuelHistorySample[]> = {};
      if (orgVehicles.length > 0) {
        const vehicleIds = orgVehicles.map((v) => v.id);
        const fuelRows = await db
          .select({
            vehicleId: fuelTransactions.vehicleId,
            calculatedEfficiencyKmPerL: fuelTransactions.calculatedEfficiencyKmPerL,
            unitPrice: fuelTransactions.unitPrice,
            isAnomaly: fuelTransactions.isAnomaly,
          })
          .from(fuelTransactions)
          .where(
            and(
              eq(fuelTransactions.organizationId, orgId),
              inArray(fuelTransactions.vehicleId, vehicleIds)
            )
          )
          .orderBy(desc(fuelTransactions.purchasedAt));

        for (const row of fuelRows) {
          const list = fuelByVehicle[row.vehicleId] ?? [];
          if (list.length < 15) {
            list.push({
              calculatedEfficiencyKmPerL: row.calculatedEfficiencyKmPerL,
              unitPrice: row.unitPrice,
              isAnomaly: row.isAnomaly,
            });
            fuelByVehicle[row.vehicleId] = list;
          }
        }
      }

      const enrichedVehicles = orgVehicles.map((v) => ({
        id: v.id,
        registrationNumber: v.registrationNumber,
        make: v.make,
        model: v.model,
        year: v.year,
        category: v.category,
        fuelType: v.fuelType,
        status: v.status,
        isSafeToOperate: v.isSafeToOperate,
        insuranceExpiry: v.insuranceExpiry,
        ntsaInspectionExpiry: v.ntsaInspectionExpiry,
        fuelBaseline: deriveVehicleFuelBaseline(v, fuelByVehicle[v.id] ?? []),
      }));

      const enrichedDrivers = orgDrivers.map((d) => ({
        id: d.id,
        fullName: d.fullName,
        phone: d.phone,
        licenceNumber: d.licenceNumber,
        licenceClass: d.licenceClass,
        licenceExpiry: d.licenceExpiry,
        availabilityStatus: d.availabilityStatus,
      }));

      const mappedGeofences = orgGeofences
        .map((g) => ({
          id: g.id,
          name: g.name,
          zoneType: g.zoneType,
          lat: Number(g.centerLat),
          lng: Number(g.centerLng),
          radiusMeters: g.radiusMeters,
        }))
        .filter((g) => Number.isFinite(g.lat) && Number.isFinite(g.lng));

      res.json({
        vehicles: enrichedVehicles,
        drivers: enrichedDrivers,
        geofences: mappedGeofences,
        geminiConfigured: isGeminiConfigured(),
      });
    } catch (error) {
      console.error('Load route planner context failed:', error);
      res.status(500).json({ error: 'Unable to load route planner workspace data' });
    }
  }
);

// --- AI ROUTE ANALYSIS (Gemini Interactions API) ---
const analyzeRoutesSchema = z.object({
  planTitle: z.string().trim().min(1).max(140),
  objective: z.enum(ROUTE_OBJECTIVES),
  regionScope: z.enum(REGION_SCOPES),
  tollPolicy: z.enum(TOLL_POLICIES),
  returnToDepot: z.boolean(),
  departureEat: z.string().trim().min(4).max(60),
  vehicle: z.object({
    registrationNumber: z.string().trim().max(32).optional().nullable(),
    category: z.string().trim().min(1).max(60),
    fuelType: z.string().trim().min(1).max(40),
    efficiencyKmPerL: z.coerce.number().min(0.5).max(80),
    efficiencySource: z.string().trim().min(1).max(40),
    pricePerLitreKes: z.coerce.number().min(0).max(2000),
  }),
  deterministicBestKey: z.string().trim().min(1).max(64),
  candidates: z
    .array(
      z.object({
        key: z.string().trim().min(1).max(64),
        label: z.string().trim().min(1).max(80),
        strategy: z.string().trim().min(1).max(40),
        avoidsTolls: z.boolean(),
        distanceKm: z.coerce.number().min(0).max(50000),
        durationMinutes: z.coerce.number().min(0).max(100000),
        staticDurationMinutes: z.coerce.number().min(0).max(100000),
        trafficDelayMinutes: z.coerce.number().min(0).max(100000),
        totalServiceMinutes: z.coerce.number().min(0).max(100000),
        totalWaitMinutes: z.coerce.number().min(0).max(100000),
        totalTripMinutes: z.coerce.number().min(0).max(100000),
        congestionPenaltyPct: z.coerce.number().min(0).max(100),
        estimatedFuelLitres: z.coerce.number().min(0).max(100000),
        estimatedFuelCost: z.coerce.number().min(0).max(100000000),
        hasTolls: z.boolean(),
        tollCost: z.coerce.number().min(0).max(10000000),
        tollSource: z.string().trim().min(1).max(24),
        estimatedTotalCost: z.coerce.number().min(0).max(100000000),
        lateStopCount: z.coerce.number().int().min(0).max(20),
        totalLateMinutes: z.coerce.number().min(0).max(100000),
        hasPriorityInversion: z.boolean(),
        deltaVsBaseline: z
          .object({
            distanceKm: z.coerce.number(),
            durationMinutes: z.coerce.number(),
            fuelLitres: z.coerce.number(),
            totalCostKes: z.coerce.number(),
          })
          .optional()
          .nullable(),
        warnings: z.array(z.string().max(220)).max(8).default([]),
        stops: z
          .array(
            z.object({
              sequenceOrder: z.coerce.number().int().min(0).max(MAX_TOTAL_STOPS),
              inputOrder: z.coerce.number().int().min(0).max(MAX_TOTAL_STOPS),
              role: z.enum(STOP_ROLES),
              label: z.string().trim().min(1).max(140),
              priority: z.enum(STOP_PRIORITIES),
              windowStart: hhMmSchema,
              windowEnd: hhMmSchema,
              serviceMinutes: z.coerce.number().int().min(0).max(480),
              waitMinutes: z.coerce.number().int().min(0).max(2000).default(0),
              etaEat: z.string().trim().min(1).max(32),
              etdEat: z.string().trim().min(1).max(32),
              windowStatus: z.string().trim().min(1).max(20),
              windowDeltaMinutes: z.coerce.number().min(-10000).max(10000),
            })
          )
          .min(2)
          .max(MAX_TOTAL_STOPS),
      })
    )
    .min(1)
    .max(5),
});

routePlanRouter.post(
  '/route-plans/analyze',
  requireAuth,
  requireOrgContext,
  requirePermission('trips:request'),
  async (req: AuthRequest, res) => {
    const orgId = req.orgContext!.organizationId;
    const rateDecision = aiAnalyzeLimiter.check(`ai-route:${orgId}`, AI_ANALYZE_TIER);
    if (!rateDecision.allowed) {
      res.setHeader('Retry-After', String(rateDecision.retryAfterSec));
      return res.status(429).json({
        error: `AI route analysis limit reached for this workspace. Try again in ${Math.ceil(rateDecision.retryAfterSec / 60)} minute(s).`,
        code: 'RATE_LIMITED',
      });
    }

    const parsed = analyzeRoutesSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid route analysis payload',
        details: parsed.error.flatten(),
      });
    }

    try {
      const data = parsed.data;
      const { brief, model } = await analyzeOptimizedRoutes({
        planTitle: data.planTitle,
        objective: data.objective,
        regionScope: data.regionScope,
        tollPolicy: data.tollPolicy,
        returnToDepot: data.returnToDepot,
        departureEat: data.departureEat,
        vehicle: {
          registrationNumber: data.vehicle.registrationNumber ?? null,
          category: data.vehicle.category,
          fuelType: data.vehicle.fuelType,
          efficiencyKmPerL: data.vehicle.efficiencyKmPerL,
          efficiencySource: data.vehicle.efficiencySource,
          pricePerLitreKes: data.vehicle.pricePerLitreKes,
        },
        deterministicBestKey: data.deterministicBestKey,
        candidates: data.candidates.map((c) => ({
          ...c,
          deltaVsBaseline: c.deltaVsBaseline ?? null,
          stops: c.stops.map((s) => ({
            ...s,
            windowStart: s.windowStart ?? null,
            windowEnd: s.windowEnd ?? null,
          })),
        })),
      });

      res.json({ brief, model });
    } catch (err) {
      if (err instanceof AppError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      console.error('Analyze route plans failed:', err);
      res.status(502).json({
        error: 'AI dispatch analysis did not complete. Your live Google Maps routes remain ready — please retry.',
      });
    }
  }
);

// --- LIST SAVED ROUTE PLANS ---
routePlanRouter.get(
  '/route-plans',
  requireAuth,
  requireOrgContext,
  requirePermission('trips:read'),
  async (req: AuthRequest, res) => {
    if (!canAccessPlanner(req)) {
      return res.status(403).json({ error: 'Forbidden: Route plans are restricted to dispatch and operations roles.' });
    }
    try {
      const orgId = req.orgContext!.organizationId;
      const status = String(req.query.status || '').trim().toUpperCase();
      const search = String(req.query.search || '').trim();
      const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
      const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || '20'), 10) || 20));

      const conditions = [eq(routePlans.organizationId, orgId)];
      if (status && status !== 'ALL' && (ROUTE_PLAN_STATUSES as readonly string[]).includes(status)) {
        conditions.push(eq(routePlans.status, status));
      }
      if (search) {
        conditions.push(
          or(
            ilike(routePlans.title, `%${search}%`),
            ilike(vehicles.registrationNumber, `%${search}%`)
          )!
        );
      }

      const rows = await db
        .select({
          plan: routePlans,
          vehicleReg: vehicles.registrationNumber,
          vehicleMake: vehicles.make,
          vehicleModel: vehicles.model,
          driverName: drivers.fullName,
          tripCode: trips.tripCode,
          tripStatus: trips.status,
        })
        .from(routePlans)
        .leftJoin(vehicles, eq(routePlans.vehicleId, vehicles.id))
        .leftJoin(drivers, eq(routePlans.driverId, drivers.id))
        .leftJoin(trips, eq(routePlans.tripId, trips.id))
        .where(and(...conditions))
        .orderBy(desc(routePlans.updatedAt));

      const stopMetaByPlan: Record<string, { count: number; origin: string | null; dest: string | null }> = {};
      if (rows.length > 0) {
        const planIds = rows.map((r) => r.plan.id);
        const stopRows = await db
          .select({
            routePlanId: routePlanStops.routePlanId,
            label: routePlanStops.label,
            optimizedOrder: routePlanStops.optimizedOrder,
          })
          .from(routePlanStops)
          .where(and(eq(routePlanStops.organizationId, orgId), inArray(routePlanStops.routePlanId, planIds)))
          .orderBy(asc(routePlanStops.optimizedOrder));

        for (const s of stopRows) {
          const entry = stopMetaByPlan[s.routePlanId] ?? { count: 0, origin: null, dest: null };
          if (entry.count === 0) entry.origin = s.label;
          entry.dest = s.label;
          entry.count += 1;
          stopMetaByPlan[s.routePlanId] = entry;
        }
      }

      const mapped = rows.map((r) => {
        const meta = stopMetaByPlan[r.plan.id];
        return {
          id: r.plan.id,
          title: r.plan.title,
          status: r.plan.status,
          vehicleId: r.plan.vehicleId,
          vehicleReg: r.vehicleReg,
          vehicleLabel: r.vehicleMake && r.vehicleModel ? `${r.vehicleMake} ${r.vehicleModel}` : null,
          driverId: r.plan.driverId,
          driverName: r.driverName,
          tripId: r.plan.tripId,
          tripCode: r.tripCode,
          tripStatus: r.tripStatus,
          objective: r.plan.objective,
          regionScope: r.plan.regionScope,
          tollPolicy: r.plan.tollPolicy,
          returnToDepot: r.plan.returnToDepot,
          plannedDepartureAt: r.plan.plannedDepartureAt ? r.plan.plannedDepartureAt.toISOString() : null,
          stopCount: meta?.count ?? 0,
          originLabel: meta?.origin ?? null,
          destinationLabel: meta?.dest ?? null,
          selectedOptionKey: r.plan.selectedOptionKey,
          createdAt: r.plan.createdAt.toISOString(),
          updatedAt: r.plan.updatedAt.toISOString(),
        };
      });

      const sliced = slicePaginatedRows(mapped, page, limit);
      res.json({
        plans: sliced.items,
        pagination:
          mapped.length > 0
            ? sliced.pagination
            : computePaginationMeta({ page: 1, limit, total: 0 }),
      });
    } catch (error) {
      console.error('List route plans failed:', error);
      res.status(500).json({ error: 'Unable to load saved route plans' });
    }
  }
);

// --- GET SINGLE ROUTE PLAN ---
routePlanRouter.get(
  '/route-plans/:id',
  requireAuth,
  requireOrgContext,
  requirePermission('trips:read'),
  async (req: AuthRequest, res) => {
    if (!canAccessPlanner(req)) {
      return res.status(403).json({ error: 'Forbidden: Route plans are restricted to dispatch and operations roles.' });
    }
    const id = String(req.params.id || '');
    if (!uuidSchema.safeParse(id).success) {
      return res.status(400).json({ error: 'Invalid route plan identifier' });
    }
    try {
      const orgId = req.orgContext!.organizationId;
      const [plan] = await db
        .select()
        .from(routePlans)
        .where(and(eq(routePlans.id, id), eq(routePlans.organizationId, orgId)))
        .limit(1);
      if (!plan) return res.status(404).json({ error: 'Route plan not found' });

      const stops = await db
        .select()
        .from(routePlanStops)
        .where(and(eq(routePlanStops.routePlanId, plan.id), eq(routePlanStops.organizationId, orgId)))
        .orderBy(asc(routePlanStops.optimizedOrder));

      res.json({ plan: serializePlanDetail(plan, stops) });
    } catch (error) {
      console.error('Get route plan failed:', error);
      res.status(500).json({ error: 'Unable to load route plan' });
    }
  }
);

async function validateStopWindowsAndGeofences(
  orgId: string,
  stops: Array<z.infer<typeof stopInputSchema>>,
  vehicleId: string | null | undefined,
  driverId: string | null | undefined
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  for (let i = 0; i < stops.length; i += 1) {
    const s = stops[i];
    if (isValidHhMm(s.windowStart) && isValidHhMm(s.windowEnd)) {
      if (hhMmToMinutes(s.windowEnd) < hhMmToMinutes(s.windowStart)) {
        return { ok: false, status: 400, error: `Stop "${s.label}" closing time cannot be earlier than opening time.` };
      }
    }
  }

  if (vehicleId) {
    const [v] = await db
      .select({ id: vehicles.id })
      .from(vehicles)
      .where(and(eq(vehicles.id, vehicleId), eq(vehicles.organizationId, orgId)))
      .limit(1);
    if (!v) return { ok: false, status: 404, error: 'Selected vehicle not found in this organization.' };
  }

  if (driverId) {
    const [d] = await db
      .select({ id: drivers.id })
      .from(drivers)
      .where(and(eq(drivers.id, driverId), eq(drivers.organizationId, orgId)))
      .limit(1);
    if (!d) return { ok: false, status: 404, error: 'Selected driver not found in this organization.' };
  }

  const geofenceIds = Array.from(
    new Set(stops.map((s) => s.geofenceId).filter((g): g is string => Boolean(g)))
  );
  if (geofenceIds.length > 0) {
    const found = await db
      .select({ id: geofences.id })
      .from(geofences)
      .where(and(eq(geofences.organizationId, orgId), inArray(geofences.id, geofenceIds)));
    if (found.length !== geofenceIds.length) {
      return { ok: false, status: 404, error: 'One or more selected saved hubs do not belong to this organization.' };
    }
  }

  return { ok: true };
}

// --- CREATE ROUTE PLAN ---
routePlanRouter.post(
  '/route-plans',
  requireAuth,
  requireOrgContext,
  requirePermission('trips:request'),
  async (req: AuthRequest, res) => {
    const parsed = saveRoutePlanSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid route plan payload', details: parsed.error.flatten() });
    }
    try {
      const orgId = req.orgContext!.organizationId;
      const d = parsed.data;
      const check = await validateStopWindowsAndGeofences(orgId, d.stops, d.vehicleId, d.driverId);
      if (!check.ok) return res.status(check.status).json({ error: check.error });

      const now = new Date();
      const plannedDep = parseOptionalDate(d.plannedDepartureAt);

      const { createdPlan, createdStops } = await db.transaction(async (tx) => {
        const [plan] = await tx
          .insert(routePlans)
          .values({
            organizationId: orgId,
            title: sanitizeStopText(d.title, 140),
            status: 'SAVED',
            vehicleId: d.vehicleId ?? null,
            driverId: d.driverId ?? null,
            createdByUserId: req.authUser!.id,
            objective: d.objective,
            regionScope: d.regionScope,
            returnToDepot: d.returnToDepot,
            tollPolicy: d.tollPolicy,
            avoidHighways: d.avoidHighways,
            avoidFerries: d.avoidFerries,
            plannedDepartureAt: plannedDep,
            fuelEfficiencyKmPerL: d.fuelEfficiencyKmPerL.toFixed(2),
            fuelPricePerLitre: d.fuelPricePerLitre.toFixed(2),
            estimatedTollAllowance: d.estimatedTollAllowance.toFixed(2),
            selectedOptionKey: d.selectedOptionKey ? sanitizeStopText(d.selectedOptionKey, 64) : null,
            aiBriefJson: d.aiBriefJson ?? null,
            createdAt: now,
            updatedAt: now,
          })
          .returning();

        const stopValues = d.stops.map((s) => normalizeStopForDb(orgId, plan.id, s, now));
        const insertedStops = await tx.insert(routePlanStops).values(stopValues).returning();
        insertedStops.sort((a, b) => a.optimizedOrder - b.optimizedOrder);
        return { createdPlan: plan, createdStops: insertedStops };
      });

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'ROUTE_PLAN_SAVED',
        entityType: 'ROUTE_PLAN',
        entityId: createdPlan.id,
        newValues: { title: createdPlan.title, stopCount: createdStops.length, objective: createdPlan.objective },
        ipAddress: req.ip,
      });

      res.status(201).json({ plan: serializePlanDetail(createdPlan, createdStops) });
    } catch (error) {
      console.error('Create route plan failed:', error);
      res.status(500).json({ error: 'Unable to save route plan' });
    }
  }
);

// --- UPDATE ROUTE PLAN ---
routePlanRouter.put(
  '/route-plans/:id',
  requireAuth,
  requireOrgContext,
  requirePermission('trips:request'),
  async (req: AuthRequest, res) => {
    const id = String(req.params.id || '');
    if (!uuidSchema.safeParse(id).success) {
      return res.status(400).json({ error: 'Invalid route plan identifier' });
    }
    const parsed = saveRoutePlanSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid route plan payload', details: parsed.error.flatten() });
    }
    try {
      const orgId = req.orgContext!.organizationId;
      const d = parsed.data;
      const [existing] = await db
        .select()
        .from(routePlans)
        .where(and(eq(routePlans.id, id), eq(routePlans.organizationId, orgId)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Route plan not found' });
      if (existing.status === 'DISPATCHED') {
        return res.status(400).json({ error: 'Dispatched route plans cannot be edited. Save a new copy instead.' });
      }

      const check = await validateStopWindowsAndGeofences(orgId, d.stops, d.vehicleId, d.driverId);
      if (!check.ok) return res.status(check.status).json({ error: check.error });

      const now = new Date();
      const plannedDep = parseOptionalDate(d.plannedDepartureAt);

      const { updatedPlan, updatedStops } = await db.transaction(async (tx) => {
        const [plan] = await tx
          .update(routePlans)
          .set({
            title: sanitizeStopText(d.title, 140),
            vehicleId: d.vehicleId ?? null,
            driverId: d.driverId ?? null,
            objective: d.objective,
            regionScope: d.regionScope,
            returnToDepot: d.returnToDepot,
            tollPolicy: d.tollPolicy,
            avoidHighways: d.avoidHighways,
            avoidFerries: d.avoidFerries,
            plannedDepartureAt: plannedDep,
            fuelEfficiencyKmPerL: d.fuelEfficiencyKmPerL.toFixed(2),
            fuelPricePerLitre: d.fuelPricePerLitre.toFixed(2),
            estimatedTollAllowance: d.estimatedTollAllowance.toFixed(2),
            selectedOptionKey: d.selectedOptionKey ? sanitizeStopText(d.selectedOptionKey, 64) : null,
            aiBriefJson: d.aiBriefJson ?? null,
            updatedAt: now,
          })
          .where(and(eq(routePlans.id, existing.id), eq(routePlans.organizationId, orgId)))
          .returning();

        await tx
          .delete(routePlanStops)
          .where(and(eq(routePlanStops.routePlanId, existing.id), eq(routePlanStops.organizationId, orgId)));

        const stopValues = d.stops.map((s) => normalizeStopForDb(orgId, existing.id, s, now));
        const insertedStops = await tx.insert(routePlanStops).values(stopValues).returning();
        insertedStops.sort((a, b) => a.optimizedOrder - b.optimizedOrder);
        return { updatedPlan: plan, updatedStops: insertedStops };
      });

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'ROUTE_PLAN_UPDATED',
        entityType: 'ROUTE_PLAN',
        entityId: updatedPlan.id,
        newValues: { title: updatedPlan.title, stopCount: updatedStops.length },
        ipAddress: req.ip,
      });

      res.json({ plan: serializePlanDetail(updatedPlan, updatedStops) });
    } catch (error) {
      console.error('Update route plan failed:', error);
      res.status(500).json({ error: 'Unable to update route plan' });
    }
  }
);

// --- DELETE ROUTE PLAN ---
routePlanRouter.delete(
  '/route-plans/:id',
  requireAuth,
  requireOrgContext,
  requirePermission('trips:request'),
  async (req: AuthRequest, res) => {
    const id = String(req.params.id || '');
    if (!uuidSchema.safeParse(id).success) {
      return res.status(400).json({ error: 'Invalid route plan identifier' });
    }
    try {
      const orgId = req.orgContext!.organizationId;
      const [existing] = await db
        .select({ id: routePlans.id, title: routePlans.title, status: routePlans.status })
        .from(routePlans)
        .where(and(eq(routePlans.id, id), eq(routePlans.organizationId, orgId)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Route plan not found' });
      if (existing.status === 'DISPATCHED') {
        return res.status(400).json({ error: 'Dispatched route plans linked to a trip cannot be deleted.' });
      }

      await db
        .delete(routePlans)
        .where(and(eq(routePlans.id, existing.id), eq(routePlans.organizationId, orgId)));

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'ROUTE_PLAN_DELETED',
        entityType: 'ROUTE_PLAN',
        entityId: existing.id,
        previousValues: { title: existing.title },
        ipAddress: req.ip,
      });

      res.json({ deleted: true, id: existing.id });
    } catch (error) {
      console.error('Delete route plan failed:', error);
      res.status(500).json({ error: 'Unable to delete route plan' });
    }
  }
);

// --- DISPATCH ROUTE PLAN TO GOVERNED TRIP ---
const dispatchPlanSchema = z.object({
  dispatchImmediately: z.boolean().default(false),
  vehicleId: z.string().uuid().optional().nullable(),
  driverId: z.string().uuid().optional().nullable(),
  plannedDeparture: z.string().optional().nullable(),
  plannedArrival: z.string().optional().nullable(),
  purpose: z.string().trim().min(3).max(240),
  cargoOrPassengers: z.string().trim().max(160).optional().nullable(),
  stopEtas: z.array(z.string().nullable()).max(MAX_TOTAL_STOPS).optional(),
  complianceOverrideConfirmed: z.boolean().optional(),
  overrideReason: z.string().trim().max(300).optional(),
});

routePlanRouter.post(
  '/route-plans/:id/dispatch',
  requireAuth,
  requireOrgContext,
  requirePermission('trips:request'),
  async (req: AuthRequest, res) => {
    const id = String(req.params.id || '');
    if (!uuidSchema.safeParse(id).success) {
      return res.status(400).json({ error: 'Invalid route plan identifier' });
    }

    const parsed = dispatchPlanSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid dispatch payload', details: parsed.error.flatten() });
    }

    const d = parsed.data;
    if (d.dispatchImmediately) {
      const canApprove = hasPermission(req.orgContext!.role, 'trips:approve', req.orgContext!.customPermissions);
      if (!canApprove) {
        return res.status(403).json({
          error: 'Forbidden: Approving and assigning a trip immediately requires trips:approve permission.',
        });
      }
    }

    const orgId = req.orgContext!.organizationId;
    let complianceWarnings: string[] = [];
    let expiredComplianceItems: string[] = [];
    let complianceOverrideUsed = false;

    try {
      const outcome = await db.transaction(async (tx) => {
        const [plan] = await tx
          .select()
          .from(routePlans)
          .where(and(eq(routePlans.id, id), eq(routePlans.organizationId, orgId)))
          .limit(1);
        if (!plan) throw new AppError(404, 'Route plan not found');
        if (plan.status === 'DISPATCHED') {
          throw new AppError(409, 'This route plan has already been dispatched to a trip.');
        }

        const orderedStops = await tx
          .select()
          .from(routePlanStops)
          .where(and(eq(routePlanStops.routePlanId, plan.id), eq(routePlanStops.organizationId, orgId)))
          .orderBy(asc(routePlanStops.optimizedOrder));

        if (orderedStops.length < 2) {
          throw new AppError(400, 'A route plan requires at least an origin and destination to dispatch.');
        }

        const chosenVehicleId = d.vehicleId !== undefined ? d.vehicleId : plan.vehicleId;
        const chosenDriverId = d.driverId !== undefined ? d.driverId : plan.driverId;

        let veh: typeof vehicles.$inferSelect | undefined;
        let drv: typeof drivers.$inferSelect | undefined;

        if (chosenVehicleId) {
          const [row] = await tx
            .select()
            .from(vehicles)
            .where(and(eq(vehicles.id, chosenVehicleId), eq(vehicles.organizationId, orgId)))
            .limit(1);
          if (!row) throw new AppError(404, 'Selected vehicle not found in this organization.');
          veh = row;
        }
        if (chosenDriverId) {
          const [row] = await tx
            .select()
            .from(drivers)
            .where(and(eq(drivers.id, chosenDriverId), eq(drivers.organizationId, orgId)))
            .limit(1);
          if (!row) throw new AppError(404, 'Selected driver not found in this organization.');
          drv = row;
        }

        const now = new Date();
        const plannedDep = parseOptionalDate(d.plannedDeparture) ?? plan.plannedDepartureAt ?? now;
        const parsedArr = parseOptionalDate(d.plannedArrival);
        const plannedArr =
          parsedArr && parsedArr.getTime() > plannedDep.getTime()
            ? parsedArr
            : new Date(plannedDep.getTime() + Math.max(2, orderedStops.length) * 45 * 60_000);

        if (d.dispatchImmediately) {
          if (!veh || !drv) {
            throw new AppError(400, 'Both a vehicle and driver are required to assign a trip immediately.');
          }
          if (!veh.isSafeToOperate || veh.status === 'Under Maintenance' || veh.status === 'Out of Service') {
            throw new AppError(
              400,
              `Vehicle ${veh.registrationNumber} is flagged unsafe or under maintenance and cannot be dispatched.`
            );
          }

          const vehicleConflicts = await tx
            .select({ id: trips.id })
            .from(trips)
            .where(
              and(
                eq(trips.organizationId, orgId),
                eq(trips.vehicleId, veh.id),
                inArray(trips.status, ['ASSIGNED', 'IN_PROGRESS'])
              )
            );
          if (vehicleConflicts.length > 0) {
            throw new AppError(400, `Vehicle ${veh.registrationNumber} is already allocated to an active trip.`);
          }

          const driverConflicts = await tx
            .select({ id: trips.id })
            .from(trips)
            .where(
              and(
                eq(trips.organizationId, orgId),
                eq(trips.driverId, drv.id),
                inArray(trips.status, ['ASSIGNED', 'IN_PROGRESS'])
              )
            );
          if (driverConflicts.length > 0) {
            throw new AppError(400, `Driver ${drv.fullName} is already assigned to an active trip.`);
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
              throw new AppError(
                400,
                `${overrideCheck.error} (${combinedCompliance.warnings.join(' ')})`
              );
            }
            complianceWarnings = combinedCompliance.warnings;
            expiredComplianceItems = combinedCompliance.expiredItems;
            complianceOverrideUsed = combinedCompliance.hasExpiredDocuments;
          }

          await tx.update(vehicles).set({ status: 'Assigned', updatedAt: now }).where(eq(vehicles.id, veh.id));
          await tx
            .update(drivers)
            .set({ availabilityStatus: 'Assigned', updatedAt: now })
            .where(eq(drivers.id, drv.id));
        }

        const nowMs = now.getTime();
        const originStop = orderedStops[0];
        const destStop = orderedStops[orderedStops.length - 1];
        const originFresh = isCachedCoordFresh(originStop.coordsCachedAt, originStop.coordsSource, nowMs);
        const destFresh = isCachedCoordFresh(destStop.coordsCachedAt, destStop.coordsSource, nowMs);

        const suffix = crypto.randomInt(100, 9999);
        const tripCode = `TRP-${now.getUTCFullYear()}-${suffix}`;

        const [createdTrip] = await tx
          .insert(trips)
          .values({
            organizationId: orgId,
            tripCode,
            requestedByUserId: req.authUser!.id,
            approvedByUserId: d.dispatchImmediately ? req.authUser!.id : null,
            vehicleId: veh?.id ?? null,
            driverId: drv?.id ?? null,
            departureLocation: sanitizeStopText(originStop.label, 150),
            destination: sanitizeStopText(destStop.label, 150),
            departureLat: originFresh ? originStop.lat : null,
            departureLng: originFresh ? originStop.lng : null,
            destinationLat: destFresh ? destStop.lat : null,
            destinationLng: destFresh ? destStop.lng : null,
            plannedDeparture: plannedDep,
            plannedArrival: plannedArr,
            purpose: sanitizeStopText(d.purpose, 240),
            cargoOrPassengers: d.cargoOrPassengers ? sanitizeStopText(d.cargoOrPassengers, 160) : null,
            status: d.dispatchImmediately ? 'ASSIGNED' : 'REQUESTED',
            createdAt: now,
            updatedAt: now,
          })
          .returning();

        const tripStopValues: Array<typeof tripStops.$inferInsert> = orderedStops.map((s, idx) => {
          const etaStr = d.stopEtas?.[idx] ?? null;
          const etaDate = parseOptionalDate(etaStr);
          const fresh = isCachedCoordFresh(s.coordsCachedAt, s.coordsSource, nowMs);
          return {
            organizationId: orgId,
            tripId: createdTrip.id,
            sequenceOrder: idx,
            role: s.role,
            label: s.label,
            address: s.address,
            placeId: s.placeId,
            geofenceId: s.geofenceId,
            lat: fresh ? s.lat : null,
            lng: fresh ? s.lng : null,
            coordsSource: s.coordsSource,
            coordsCachedAt: fresh ? s.coordsCachedAt : null,
            priority: s.priority,
            windowStart: s.windowStart,
            windowEnd: s.windowEnd,
            serviceMinutes: s.serviceMinutes,
            plannedEtaAt: etaDate,
            status: 'PENDING',
            createdAt: now,
            updatedAt: now,
          };
        });

        const insertedTripStops = await tx.insert(tripStops).values(tripStopValues).returning();
        insertedTripStops.sort((a, b) => a.sequenceOrder - b.sequenceOrder);

        const [updatedPlan] = await tx
          .update(routePlans)
          .set({
            status: 'DISPATCHED',
            tripId: createdTrip.id,
            vehicleId: veh?.id ?? null,
            driverId: drv?.id ?? null,
            updatedAt: now,
          })
          .where(and(eq(routePlans.id, plan.id), eq(routePlans.organizationId, orgId)))
          .returning();

        return { createdTrip, insertedTripStops, updatedPlan, orderedStops };
      });

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'ROUTE_PLAN_DISPATCHED',
        entityType: 'ROUTE_PLAN',
        entityId: outcome.updatedPlan.id,
        newValues: {
          tripId: outcome.createdTrip.id,
          tripCode: outcome.createdTrip.tripCode,
          status: outcome.createdTrip.status,
          stopCount: outcome.insertedTripStops.length,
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

      if (d.dispatchImmediately && complianceOverrideUsed && expiredComplianceItems.length > 0) {
        await createNotificationIfNew({
          organizationId: orgId,
          category: 'COMPLIANCE',
          severity: 'WARNING',
          title: `Dispatch Compliance Override: ${outcome.createdTrip.tripCode}`,
          message: `${req.authUser!.email} overrode expired compliance items (${expiredComplianceItems.join(', ')}) when dispatching route "${outcome.updatedPlan.title}". Reason: ${d.overrideReason?.trim() || 'Recorded in audit log'}.`,
          dedupKey: `route_dispatch_override_${outcome.createdTrip.id}_${Date.now()}`,
          entityType: 'TRIP',
          entityId: outcome.createdTrip.id,
        });
      }

      broadcastToOrganization(orgId, { type: 'trip:updated', payload: outcome.createdTrip });

      res.status(201).json({
        trip: outcome.createdTrip,
        stops: outcome.insertedTripStops.map((s) => stripExpiredCoords(s)),
        plan: serializePlanDetail(outcome.updatedPlan, outcome.orderedStops),
        complianceWarnings,
      });
    } catch (err) {
      if (err instanceof AppError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      console.error('Dispatch route plan failed:', err);
      res.status(500).json({ error: 'Unable to dispatch route plan to a trip' });
    }
  }
);
