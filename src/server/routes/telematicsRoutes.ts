import { Router } from 'express';
import { and, desc, eq, gte, inArray, lte, ne } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  fuelTransactions,
  maintenanceRecords,
  maintenanceSchedules,
  telematicsAlerts,
  telematicsFirmwareReleases,
  telematicsGatewayDevices,
  telematicsGateways,
  telematicsOtaJobs,
  telematicsOtaRollouts,
  telematicsSamples,
  trips,
  vehicles,
} from '../../db/schema.ts';
import { type AuthRequest, requireAuth, requireOrgContext, requirePermission } from '../auth.ts';
import { createNotificationIfNew, recordAuditLog } from '../audit.ts';
import { broadcastToOrganization } from '../ws.ts';
import {
  evaluateTelemetryDiagnostics,
  generateSimulatedObd2Frame,
  normalizeTelemetryFrame,
  type Obd2MetricInput,
  type SimulatedFaultScenario,
} from '../../shared/obd2.ts';
import {
  buildSampleFrameForRule,
  decodeCustomCanFrames,
  type CanPidMappingRule,
} from '../../shared/canPidMappings.ts';
import {
  evaluateCanFuelAnomaly,
  evaluateOdometerMaintenanceTriggers,
} from '../../shared/fleetIntelligence.ts';
import {
  getActiveCanPidMappingsForOrg,
  recordCanPidMappingHits,
} from '../telematicsPidService.ts';

export const telematicsRouter = Router();

const telemetryFrameSchema = z.object({
  vehicleId: z.string().uuid().optional(),
  registrationNumber: z.string().min(2).max(32).optional(),
  chassisNumber: z.string().min(3).max(64).optional(),
  tripId: z.string().uuid().optional().nullable(),
  source: z.enum(['HARDWARE_CAN', 'ELM327_BLE', 'ELM327_SERIAL', 'SIMULATED']).default('HARDWARE_CAN'),
  rpm: z.coerce.number().min(0).max(9000).optional(),
  speedKmh: z.coerce.number().min(0).max(240).optional(),
  coolantTempC: z.coerce.number().min(-40).max(215).optional().nullable(),
  intakeTempC: z.coerce.number().min(-40).max(215).optional().nullable(),
  engineLoadPct: z.coerce.number().min(0).max(100).optional().nullable(),
  throttlePct: z.coerce.number().min(0).max(100).optional().nullable(),
  mafGramsPerSec: z.coerce.number().min(0).max(1000).optional().nullable(),
  fuelRateLph: z.coerce.number().min(0).max(250).optional().nullable(),
  fuelLevelPct: z.coerce.number().min(0).max(100).optional().nullable(),
  batteryVoltage: z.coerce.number().min(0).max(48).optional().nullable(),
  odometerKm: z.coerce.number().int().min(0).optional().nullable(),
  milOn: z.boolean().optional(),
  activeDtcs: z.array(z.string().max(12)).max(25).optional(),
  rawFrames: z.array(z.string().max(250)).max(30).optional(),
  rawFrameHex: z.string().max(500).optional().nullable(),
  recordedAt: z.string().optional(),
});

const ingestBatchSchema = z.union([
  telemetryFrameSchema,
  z.object({
    frames: z.array(telemetryFrameSchema).min(1).max(100),
  }),
]);

async function recomputeVehicleActiveAlertCount(orgId: string, vehicleId: string): Promise<number> {
  const openAlerts = await db
    .select({ id: telematicsAlerts.id })
    .from(telematicsAlerts)
    .where(
      and(
        eq(telematicsAlerts.organizationId, orgId),
        eq(telematicsAlerts.vehicleId, vehicleId),
        ne(telematicsAlerts.status, 'RESOLVED')
      )
    );
  const count = openAlerts.length;
  await db
    .update(vehicles)
    .set({ activeDtcCount: count, updatedAt: new Date() })
    .where(and(eq(vehicles.id, vehicleId), eq(vehicles.organizationId, orgId)));
  return count;
}

export async function ingestTelemetryForVehicle(params: {
  orgId: string;
  veh: typeof vehicles.$inferSelect;
  input: Obd2MetricInput;
  customRules?: CanPidMappingRule[];
}) {
  const { orgId, veh, input } = params;
  const activeRules = params.customRules ?? (await getActiveCanPidMappingsForOrg(orgId));

  let validTripId: string | null = null;
  if (input.tripId) {
    const [trip] = await db
      .select({ id: trips.id })
      .from(trips)
      .where(and(eq(trips.id, input.tripId), eq(trips.organizationId, orgId)))
      .limit(1);
    validTripId = trip?.id ?? null;
  }

  const rawFrameList =
    Array.isArray(input.rawFrames) && input.rawFrames.length > 0
      ? input.rawFrames
      : activeRules.length > 0 && typeof input.rawFrameHex === 'string' && input.rawFrameHex.trim()
        ? input.rawFrameHex
            .split('|')
            .map((s) => s.trim())
            .filter(Boolean)
        : [];

  const customDecoded =
    activeRules.length > 0 && rawFrameList.length > 0
      ? decodeCustomCanFrames(rawFrameList, activeRules)
      : { metrics: {}, steps: [], matchedRuleIds: [] };

  const normalized = normalizeTelemetryFrame(
    {
      ...input,
      fuelType: veh.fuelType,
    },
    activeRules
  );

  if (customDecoded.matchedRuleIds.length > 0) {
    await recordCanPidMappingHits(orgId, customDecoded.matchedRuleIds);
  }

  const recordedAt = input.recordedAt ? new Date(input.recordedAt) : new Date();
  const safeRecordedAt = Number.isNaN(recordedAt.getTime()) ? new Date() : recordedAt;

  const [sample] = await db
    .insert(telematicsSamples)
    .values({
      organizationId: orgId,
      vehicleId: veh.id,
      tripId: validTripId,
      source: normalized.source,
      rpm: normalized.rpm,
      speedKmh: normalized.speedKmh.toFixed(2),
      coolantTempC: normalized.coolantTempC !== null ? normalized.coolantTempC.toFixed(1) : null,
      intakeTempC: normalized.intakeTempC !== null ? normalized.intakeTempC.toFixed(1) : null,
      engineLoadPct: normalized.engineLoadPct !== null ? normalized.engineLoadPct.toFixed(1) : null,
      throttlePct: normalized.throttlePct !== null ? normalized.throttlePct.toFixed(1) : null,
      mafGramsPerSec: normalized.mafGramsPerSec !== null ? normalized.mafGramsPerSec.toFixed(2) : null,
      fuelRateLph: normalized.fuelRateLph.toFixed(2),
      instantKmPerL: normalized.instantKmPerL.toFixed(2),
      fuelLevelPct: normalized.fuelLevelPct !== null ? normalized.fuelLevelPct.toFixed(1) : null,
      batteryVoltage: normalized.batteryVoltage !== null ? normalized.batteryVoltage.toFixed(2) : null,
      odometerKm: normalized.odometerKm,
      milOn: normalized.milOn,
      activeDtcsJson: normalized.activeDtcs,
      rawFrameHex: normalized.rawFrameHex,
      recordedAt: safeRecordedAt,
    })
    .returning();

  // Evaluate faults & threshold anomalies
  const findings = evaluateTelemetryDiagnostics(veh.id, veh.registrationNumber, normalized);
  const existingOpenAlerts = await db
    .select()
    .from(telematicsAlerts)
    .where(
      and(
        eq(telematicsAlerts.organizationId, orgId),
        eq(telematicsAlerts.vehicleId, veh.id),
        ne(telematicsAlerts.status, 'RESOLVED')
      )
    );

  const createdAlerts: Array<typeof telematicsAlerts.$inferSelect> = [];
  for (const finding of findings) {
    const duplicate = existingOpenAlerts.find(
      (a) =>
        a.alertType === finding.alertType &&
        (a.dtcCode || null) === (finding.dtcCode || null)
    );
    if (duplicate) continue;

    const [createdAlert] = await db
      .insert(telematicsAlerts)
      .values({
        organizationId: orgId,
        vehicleId: veh.id,
        sampleId: sample.id,
        alertType: finding.alertType,
        severity: finding.severity,
        dtcCode: finding.dtcCode,
        title: finding.title,
        description: finding.description,
        metricValue: finding.metricValue,
        source: normalized.source,
        status: 'ACTIVE',
      })
      .returning();

    createdAlerts.push(createdAlert);
    existingOpenAlerts.push(createdAlert);

    await createNotificationIfNew({
      organizationId: orgId,
      category: 'TELEMATICS',
      severity: finding.severity,
      title: finding.title,
      message: finding.description,
      dedupKey: `${finding.dedupKey}_${new Date().toISOString().slice(0, 13)}`,
      entityType: 'VEHICLE',
      entityId: veh.id,
    });

    broadcastToOrganization(orgId, {
      type: 'telematics:alert',
      payload: {
        ...createdAlert,
        vehicleReg: veh.registrationNumber,
        vehicleModel: `${veh.make} ${veh.model}`,
      },
    });
  }

  // Evaluate CAN tank fuel theft & unlogged refill vs fuel receipts (+/- 6h window)
  if (normalized.fuelLevelPct !== null && veh.lastFuelLevelPct !== null) {
    const windowStart = new Date(safeRecordedAt.getTime() - 6 * 60 * 60 * 1000);
    const windowEnd = new Date(safeRecordedAt.getTime() + 6 * 60 * 60 * 1000);
    const nearbyReceipts = await db
      .select({ id: fuelTransactions.id })
      .from(fuelTransactions)
      .where(
        and(
          eq(fuelTransactions.organizationId, orgId),
          eq(fuelTransactions.vehicleId, veh.id),
          gte(fuelTransactions.purchasedAt, windowStart),
          lte(fuelTransactions.purchasedAt, windowEnd)
        )
      )
      .limit(1);

    const fuelAnomaly = evaluateCanFuelAnomaly({
      prevFuelLevelPct: Number(veh.lastFuelLevelPct),
      currFuelLevelPct: normalized.fuelLevelPct,
      prevOdometerKm: veh.currentOdometerKm,
      currOdometerKm: normalized.odometerKm ?? veh.currentOdometerKm,
      matchingReceiptRecently: nearbyReceipts.length > 0,
    });

    if (fuelAnomaly && fuelAnomaly.type) {
      const duplicateFuelAlert = existingOpenAlerts.find((a) => a.alertType === fuelAnomaly.type);
      if (!duplicateFuelAlert) {
        const [createdFuelAlert] = await db
          .insert(telematicsAlerts)
          .values({
            organizationId: orgId,
            vehicleId: veh.id,
            sampleId: sample.id,
            alertType: fuelAnomaly.type,
            severity: fuelAnomaly.severity,
            dtcCode: null,
            title: `${veh.registrationNumber}: ${fuelAnomaly.title}`,
            description: fuelAnomaly.description,
            metricValue: `${fuelAnomaly.deltaPct > 0 ? '+' : ''}${fuelAnomaly.deltaPct}% (~${fuelAnomaly.estimatedLitres} L)`,
            source: normalized.source,
            status: 'ACTIVE',
          })
          .returning();

        createdAlerts.push(createdFuelAlert);
        existingOpenAlerts.push(createdFuelAlert);

        await createNotificationIfNew({
          organizationId: orgId,
          category: 'FUEL',
          severity: fuelAnomaly.severity,
          title: `${veh.registrationNumber}: ${fuelAnomaly.title}`,
          message: fuelAnomaly.description,
          dedupKey: `can_fuel_${fuelAnomaly.type}_${veh.id}_${new Date().toISOString().slice(0, 13)}`,
          entityType: 'VEHICLE',
          entityId: veh.id,
        });

        broadcastToOrganization(orgId, {
          type: 'telematics:alert',
          payload: {
            ...createdFuelAlert,
            vehicleReg: veh.registrationNumber,
            vehicleModel: `${veh.make} ${veh.model}`,
          },
        });
      }
    }
  }

  const nextOdometer =
    normalized.odometerKm && normalized.odometerKm > veh.currentOdometerKm
      ? normalized.odometerKm
      : veh.currentOdometerKm;

  // Auto-generate deduplicated preventive maintenance work orders from CAN odometer thresholds
  if (nextOdometer >= veh.nextServiceOdometerKm || nextOdometer > veh.currentOdometerKm) {
    const [activeScheds, openWos] = await Promise.all([
      db
        .select({
          id: maintenanceSchedules.id,
          serviceType: maintenanceSchedules.serviceType,
          nextDueOdometerKm: maintenanceSchedules.nextDueOdometerKm,
        })
        .from(maintenanceSchedules)
        .where(
          and(
            eq(maintenanceSchedules.organizationId, orgId),
            eq(maintenanceSchedules.vehicleId, veh.id),
            eq(maintenanceSchedules.isActive, true)
          )
        ),
      db
        .select({ title: maintenanceRecords.title })
        .from(maintenanceRecords)
        .where(
          and(
            eq(maintenanceRecords.organizationId, orgId),
            eq(maintenanceRecords.vehicleId, veh.id),
            inArray(maintenanceRecords.status, ['REQUESTED', 'IN_PROGRESS'])
          )
        ),
    ]);

    const maintDecision = evaluateOdometerMaintenanceTriggers({
      vehicleId: veh.id,
      registrationNumber: veh.registrationNumber,
      currentOdometerKm: nextOdometer,
      nextServiceOdometerKm: veh.nextServiceOdometerKm,
      activeSchedules: activeScheds,
      openMaintenanceTitles: openWos.map((w) => w.title),
    });

    const autoTitles: Array<{ title: string; desc: string; dedupKey: string }> = [];
    if (maintDecision.shouldCreateVehicleWo) {
      autoTitles.push({
        title: maintDecision.vehicleWoTitle,
        desc: `Auto-generated from live CAN odometer (${nextOdometer.toLocaleString()} km >= ${veh.nextServiceOdometerKm.toLocaleString()} km interval).`,
        dedupKey: `auto_wo_veh_${veh.id}_${veh.nextServiceOdometerKm}`,
      });
    }
    for (const ds of maintDecision.dueSchedules) {
      autoTitles.push({
        title: ds.title,
        desc: `Auto-generated from active service schedule "${ds.serviceType}" at CAN odometer ${nextOdometer.toLocaleString()} km (threshold ${ds.dueOdometerKm.toLocaleString()} km).`,
        dedupKey: `auto_wo_sched_${ds.scheduleId}_${ds.dueOdometerKm}`,
      });
    }

    for (const item of autoTitles) {
      const [createdWo] = await db
        .insert(maintenanceRecords)
        .values({
          organizationId: orgId,
          vehicleId: veh.id,
          maintenanceType: 'PREVENTIVE',
          title: item.title,
          description: item.desc,
          garageName: 'Preventive Service Queue',
          mechanicName: 'Pending Assignment',
          labourCost: '0.00',
          partsCost: '0.00',
          totalCost: '0.00',
          odometerAtServiceKm: nextOdometer,
          downtimeHours: '0',
          scheduledDate: new Date().toISOString().slice(0, 10),
          status: 'REQUESTED',
        })
        .returning();

      await createNotificationIfNew({
        organizationId: orgId,
        category: 'MAINTENANCE',
        severity: 'WARNING',
        title: `Auto Work Order: ${veh.registrationNumber}`,
        message: `${item.title} queued automatically from CAN odometer telemetry.`,
        dedupKey: item.dedupKey,
        entityType: 'MAINTENANCE',
        entityId: createdWo.id,
      });

      broadcastToOrganization(orgId, {
        type: 'maintenance:created',
        payload: createdWo,
      });
    }
  }

  const activeAlertCount = existingOpenAlerts.length;

  await db
    .update(vehicles)
    .set({
      lastSpeedKmh: normalized.speedKmh.toFixed(2),
      lastRpm: normalized.rpm,
      lastCoolantTempC: normalized.coolantTempC !== null ? normalized.coolantTempC.toFixed(1) : veh.lastCoolantTempC,
      lastFuelLevelPct: normalized.fuelLevelPct !== null ? normalized.fuelLevelPct.toFixed(1) : veh.lastFuelLevelPct,
      lastFuelRateLph: normalized.fuelRateLph.toFixed(2),
      lastInstantKmPerL: normalized.instantKmPerL.toFixed(2),
      lastBatteryVoltage: normalized.batteryVoltage !== null ? normalized.batteryVoltage.toFixed(2) : veh.lastBatteryVoltage,
      lastEngineLoadPct: normalized.engineLoadPct !== null ? normalized.engineLoadPct.toFixed(1) : veh.lastEngineLoadPct,
      lastTelematicsSource: normalized.source,
      lastTelematicsAt: safeRecordedAt,
      activeDtcCount: activeAlertCount,
      currentOdometerKm: nextOdometer,
      updatedAt: new Date(),
    })
    .where(and(eq(vehicles.id, veh.id), eq(vehicles.organizationId, orgId)));

  broadcastToOrganization(orgId, {
    type: 'telematics:frame',
    payload: {
      vehicleId: veh.id,
      registrationNumber: veh.registrationNumber,
      sample,
      activeAlertCount,
    },
  });

  return { sample, createdAlerts, activeAlertCount };
}

// --- TELEMATICS OVERVIEW & ALERTS FEED ---
telematicsRouter.get(
  '/telematics/fleet',
  requireAuth,
  requireOrgContext,
  requirePermission('tracking:read'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const [fleetVehicles, alertsRows] = await Promise.all([
        db
          .select()
          .from(vehicles)
          .where(and(eq(vehicles.organizationId, orgId), eq(vehicles.isArchived, false)))
          .orderBy(desc(vehicles.lastTelematicsAt)),
        db
          .select({
            alert: telematicsAlerts,
            vehicleReg: vehicles.registrationNumber,
            vehicleMake: vehicles.make,
            vehicleModel: vehicles.model,
            maintenanceTitle: maintenanceRecords.title,
            maintenanceStatus: maintenanceRecords.status,
          })
          .from(telematicsAlerts)
          .innerJoin(vehicles, eq(telematicsAlerts.vehicleId, vehicles.id))
          .leftJoin(maintenanceRecords, eq(telematicsAlerts.maintenanceRecordId, maintenanceRecords.id))
          .where(eq(telematicsAlerts.organizationId, orgId))
          .orderBy(desc(telematicsAlerts.createdAt))
          .limit(60),
      ]);

      const alerts = alertsRows.map((row) => ({
        ...row.alert,
        vehicleReg: row.vehicleReg,
        vehicleModel: `${row.vehicleMake} ${row.vehicleModel}`,
        maintenanceTitle: row.maintenanceTitle,
        maintenanceStatus: row.maintenanceStatus,
      }));

      const openAlerts = alerts.filter((a) => a.status !== 'RESOLVED');
      const streamingVehicles = fleetVehicles.filter((v) => Boolean(v.lastTelematicsAt));
      const avgFuelRateLph =
        streamingVehicles.length > 0
          ? Number(
              (
                streamingVehicles.reduce((acc, v) => acc + Number(v.lastFuelRateLph || 0), 0) /
                streamingVehicles.length
              ).toFixed(2)
            )
          : 0;

      res.json({
        vehicles: fleetVehicles,
        alerts,
        summary: {
          streamingVehicles: streamingVehicles.length,
          activeCriticalAlerts: openAlerts.filter((a) => a.severity === 'CRITICAL').length,
          activeWarningAlerts: openAlerts.filter((a) => a.severity === 'WARNING').length,
          avgFuelRateLph,
        },
      });
    } catch (error) {
      console.error('Load telematics fleet failed:', error);
      res.status(500).json({ error: 'Unable to load fleet telematics' });
    }
  }
);

// --- VEHICLE TELEMATICS HISTORY & FUEL RECONCILIATION ---
telematicsRouter.get(
  '/telematics/vehicles/:vehicleId',
  requireAuth,
  requireOrgContext,
  requirePermission('vehicles:read'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const [veh] = await db
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.id, req.params.vehicleId), eq(vehicles.organizationId, orgId)))
        .limit(1);

      if (!veh) return res.status(404).json({ error: 'Vehicle not found' });

      const [samplesDesc, alertRows, fuelRows, linkedDevices, latestOtaRows] = await Promise.all([
        db
          .select()
          .from(telematicsSamples)
          .where(and(eq(telematicsSamples.organizationId, orgId), eq(telematicsSamples.vehicleId, veh.id)))
          .orderBy(desc(telematicsSamples.recordedAt))
          .limit(60),
        db
          .select({
            alert: telematicsAlerts,
            maintenanceTitle: maintenanceRecords.title,
            maintenanceStatus: maintenanceRecords.status,
          })
          .from(telematicsAlerts)
          .leftJoin(maintenanceRecords, eq(telematicsAlerts.maintenanceRecordId, maintenanceRecords.id))
          .where(and(eq(telematicsAlerts.organizationId, orgId), eq(telematicsAlerts.vehicleId, veh.id)))
          .orderBy(desc(telematicsAlerts.createdAt))
          .limit(40),
        db
          .select()
          .from(fuelTransactions)
          .where(and(eq(fuelTransactions.organizationId, orgId), eq(fuelTransactions.vehicleId, veh.id)))
          .orderBy(desc(fuelTransactions.purchasedAt))
          .limit(10),
        db
          .select({
            device: telematicsGatewayDevices,
            gatewayName: telematicsGateways.name,
            gatewaySlug: telematicsGateways.slug,
            gatewayPreset: telematicsGateways.providerPreset,
          })
          .from(telematicsGatewayDevices)
          .leftJoin(telematicsGateways, eq(telematicsGatewayDevices.gatewayId, telematicsGateways.id))
          .where(
            and(
              eq(telematicsGatewayDevices.organizationId, orgId),
              eq(telematicsGatewayDevices.vehicleId, veh.id),
              eq(telematicsGatewayDevices.isActive, true)
            )
          )
          .orderBy(desc(telematicsGatewayDevices.updatedAt))
          .limit(1),
        db
          .select({
            job: telematicsOtaJobs,
            rolloutName: telematicsOtaRollouts.name,
            rolloutStatus: telematicsOtaRollouts.status,
            vendor: telematicsFirmwareReleases.vendor,
          })
          .from(telematicsOtaJobs)
          .innerJoin(telematicsOtaRollouts, eq(telematicsOtaJobs.rolloutId, telematicsOtaRollouts.id))
          .innerJoin(telematicsFirmwareReleases, eq(telematicsOtaRollouts.releaseId, telematicsFirmwareReleases.id))
          .where(
            and(
              eq(telematicsOtaJobs.organizationId, orgId),
              eq(telematicsOtaJobs.vehicleId, veh.id)
            )
          )
          .orderBy(desc(telematicsOtaJobs.createdAt))
          .limit(1),
      ]);

      const samples = [...samplesDesc].reverse();
      const movingSamples = samples.filter((s) => Number(s.instantKmPerL || 0) > 0);
      const avgCanEconomyKmPerL =
        movingSamples.length > 0
          ? Number(
              (
                movingSamples.reduce((acc, s) => acc + Number(s.instantKmPerL || 0), 0) /
                movingSamples.length
              ).toFixed(2)
            )
          : null;
      const avgFuelRateLph =
        samples.length > 0
          ? Number(
              (samples.reduce((acc, s) => acc + Number(s.fuelRateLph || 0), 0) / samples.length).toFixed(2)
            )
          : null;

      const fuelSlipEffs = fuelRows
        .map((f) => Number(f.calculatedEfficiencyKmPerL || 0))
        .filter((n) => n > 0);
      const avgSlipKmPerL =
        fuelSlipEffs.length > 0
          ? Number((fuelSlipEffs.reduce((a, b) => a + b, 0) / fuelSlipEffs.length).toFixed(2))
          : null;

      const linked = linkedDevices[0];
      const latestOta = latestOtaRows[0];

      res.json({
        vehicle: veh,
        samples,
        alerts: alertRows.map((r) => ({
          ...r.alert,
          maintenanceTitle: r.maintenanceTitle,
          maintenanceStatus: r.maintenanceStatus,
        })),
        linkedDevice: linked
          ? {
              ...linked.device,
              gatewayName: linked.gatewayName,
              gatewaySlug: linked.gatewaySlug,
              gatewayPreset: linked.gatewayPreset,
            }
          : null,
        latestOtaJob: latestOta
          ? {
              ...latestOta.job,
              rolloutName: latestOta.rolloutName,
              rolloutStatus: latestOta.rolloutStatus,
              vendor: latestOta.vendor,
            }
          : null,
        reconciliation: {
          avgCanEconomyKmPerL,
          avgFuelRateLph,
          avgSlipKmPerL,
          variancePct:
            avgCanEconomyKmPerL && avgSlipKmPerL
              ? Number((((avgSlipKmPerL - avgCanEconomyKmPerL) / avgCanEconomyKmPerL) * 100).toFixed(1))
              : null,
          sampleCount: samples.length,
        },
      });
    } catch (error) {
      console.error('Load vehicle telematics failed:', error);
      res.status(500).json({ error: 'Unable to load vehicle CAN telemetry' });
    }
  }
);

// --- AUTHENTICATED TELEMATICS INGESTION (SINGLE OR OFFLINE BATCH) ---
telematicsRouter.post(
  '/telematics/ingest',
  requireAuth,
  requireOrgContext,
  requirePermission('tracking:write'),
  async (req: AuthRequest, res) => {
    const parsed = ingestBatchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid OBD-II telemetry payload', details: parsed.error.flatten() });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const frames = 'frames' in parsed.data ? parsed.data.frames : [parsed.data];
      const activeRules = await getActiveCanPidMappingsForOrg(orgId);

      const vehicleIds = Array.from(new Set(frames.map((f) => f.vehicleId).filter(Boolean) as string[]));
      const vehicleList =
        vehicleIds.length > 0
          ? await db
              .select()
              .from(vehicles)
              .where(and(eq(vehicles.organizationId, orgId), inArray(vehicles.id, vehicleIds)))
          : [];
      const vehById = new Map(vehicleList.map((v) => [v.id, v]));

      const ingestedSamples: unknown[] = [];
      const createdAlerts: unknown[] = [];

      for (const frame of frames) {
        let veh = frame.vehicleId ? vehById.get(frame.vehicleId) : undefined;
        if (!veh && frame.registrationNumber) {
          const [found] = await db
            .select()
            .from(vehicles)
            .where(
              and(
                eq(vehicles.organizationId, orgId),
                eq(vehicles.registrationNumber, frame.registrationNumber.trim().toUpperCase())
              )
            )
            .limit(1);
          veh = found;
        }
        if (!veh) continue;

        const result = await ingestTelemetryForVehicle({
          orgId,
          veh,
          input: frame,
          customRules: activeRules,
        });
        ingestedSamples.push(result.sample);
        createdAlerts.push(...result.createdAlerts);
      }

      if (ingestedSamples.length === 0) {
        return res.status(404).json({ error: 'No matching vehicle found in organization for telemetry frame' });
      }

      res.status(201).json({
        ingestedCount: ingestedSamples.length,
        samples: ingestedSamples,
        alertsCreated: createdAlerts,
      });
    } catch (error) {
      console.error('Telematics ingest failed:', error);
      res.status(500).json({ error: 'Unable to ingest OBD-II telemetry' });
    }
  }
);

// Hardware gateway endpoints (/telematics/gateway, /telematics/gateways/*) are served by telematicsGatewayRouter.

// --- LIVE CAN BUS STREAM SIMULATOR STEP ---
const simStepSchema = z.object({
  vehicleId: z.string().uuid().optional(),
  injectFault: z
    .enum(['NONE', 'COOLANT_SPIKE', 'MISFIRE_P0300', 'LOW_FUEL_RAIL_P0087', 'LOW_VOLTAGE_P0562'])
    .default('NONE'),
  customFrameHex: z.string().max(400).optional(),
  applyCustomPidRules: z.boolean().default(true),
});

telematicsRouter.post(
  '/telematics/simulate/step',
  requireAuth,
  requireOrgContext,
  requirePermission('tracking:write'),
  async (req: AuthRequest, res) => {
    const parsed = simStepSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid simulation parameters' });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const { vehicleId, injectFault, customFrameHex, applyCustomPidRules } = parsed.data;
      const activeRules = applyCustomPidRules ? await getActiveCanPidMappingsForOrg(orgId) : [];

      let targetVehicles: Array<typeof vehicles.$inferSelect> = [];
      if (vehicleId) {
        targetVehicles = await db
          .select()
          .from(vehicles)
          .where(and(eq(vehicles.id, vehicleId), eq(vehicles.organizationId, orgId)))
          .limit(1);
      } else {
        const activeTrips = await db
          .select({ vehicleId: trips.vehicleId })
          .from(trips)
          .where(and(eq(trips.organizationId, orgId), eq(trips.status, 'IN_PROGRESS')));
        const activeIds = Array.from(new Set(activeTrips.map((t) => t.vehicleId).filter(Boolean) as string[]));
        if (activeIds.length > 0) {
          targetVehicles = await db
            .select()
            .from(vehicles)
            .where(and(eq(vehicles.organizationId, orgId), inArray(vehicles.id, activeIds)));
        } else {
          targetVehicles = await db
            .select()
            .from(vehicles)
            .where(and(eq(vehicles.organizationId, orgId), eq(vehicles.isArchived, false)))
            .limit(3);
        }
      }

      if (targetVehicles.length === 0) {
        return res.status(404).json({ error: 'No active fleet vehicles available for CAN simulation' });
      }

      const samples: unknown[] = [];
      const alertsCreated: unknown[] = [];
      const injectedFrames = customFrameHex
        ? customFrameHex
            .split(/[\r\n|]+/)
            .map((s) => s.trim())
            .filter(Boolean)
        : [];

      for (let i = 0; i < targetVehicles.length; i++) {
        const veh = targetVehicles[i];
        const baseSpeed =
          Number(veh.lastSpeedKmh || 0) > 4
            ? Number(veh.lastSpeedKmh)
            : veh.status === 'On Trip'
              ? 64
              : 42 + i * 11;
        const speedKmh = Number(Math.max(12, Math.min(96, baseSpeed + (Math.random() * 8 - 4))).toFixed(1));
        const faultForUnit: SimulatedFaultScenario = i === 0 ? injectFault : 'NONE';

        const generated = generateSimulatedObd2Frame({
          speedKmh,
          fuelType: veh.fuelType,
          prevFuelLevelPct: veh.lastFuelLevelPct ? Number(veh.lastFuelLevelPct) : 74.5,
          prevCoolantTempC: veh.lastCoolantTempC ? Number(veh.lastCoolantTempC) : 84.5,
          odometerKm: veh.currentOdometerKm,
          injectFault: faultForUnit,
        });

        const simInput: Obd2MetricInput = { ...generated };
        const extraRawFrames: string[] = [];

        if (i === 0 && injectedFrames.length > 0) {
          extraRawFrames.push(...injectedFrames);
          const customProbe = decodeCustomCanFrames(injectedFrames, activeRules);
          if (customProbe.metrics.fuelRateLph !== undefined) delete simInput.fuelRateLph;
          if (customProbe.metrics.fuelLevelPct !== undefined) delete simInput.fuelLevelPct;
          if (customProbe.metrics.odometerKm !== undefined) delete simInput.odometerKm;
          if (customProbe.metrics.rpm !== undefined) delete simInput.rpm;
          if (customProbe.metrics.speedKmh !== undefined) delete simInput.speedKmh;
          if (customProbe.metrics.coolantTempC !== undefined) delete simInput.coolantTempC;
          if (customProbe.metrics.batteryVoltage !== undefined) delete simInput.batteryVoltage;
          if (customProbe.metrics.engineLoadPct !== undefined) delete simInput.engineLoadPct;
        } else if (activeRules.length > 0) {
          const fuelRule = activeRules.find((r) => r.targetMetric === 'fuelRateLph');
          if (fuelRule && generated.fuelRateLph >= (fuelRule.minValid ?? 0) && generated.fuelRateLph <= (fuelRule.maxValid ?? 999)) {
            extraRawFrames.push(buildSampleFrameForRule(fuelRule, generated.fuelRateLph));
            delete simInput.fuelRateLph;
          }
          const odoRule = activeRules.find((r) => r.targetMetric === 'odometerKm');
          const nextOdo = (veh.currentOdometerKm || 0) + 1;
          if (odoRule && nextOdo >= (odoRule.minValid ?? 0) && nextOdo <= (odoRule.maxValid ?? 9999999)) {
            extraRawFrames.push(buildSampleFrameForRule(odoRule, nextOdo));
            delete simInput.odometerKm;
          }
        }

        if (extraRawFrames.length > 0) {
          const baseFrames = generated.rawFrameHex
            ? generated.rawFrameHex.split('|').map((s) => s.trim()).filter(Boolean)
            : [];
          simInput.rawFrames = [...baseFrames, ...extraRawFrames];
          simInput.rawFrameHex = simInput.rawFrames.join(' | ').slice(0, 500);
        }

        const result = await ingestTelemetryForVehicle({
          orgId,
          veh,
          input: simInput,
          customRules: activeRules,
        });
        samples.push(result.sample);
        alertsCreated.push(...result.createdAlerts);
      }

      res.json({
        simulatedCount: samples.length,
        samples,
        alertsCreated,
      });
    } catch (error) {
      console.error('CAN simulation step failed:', error);
      res.status(500).json({ error: 'Unable to step CAN telemetry simulation' });
    }
  }
);

// --- ONE-CLICK MAINTENANCE WORK ORDER FROM TELEMATICS ALERT ---
const workOrderSchema = z.object({
  garageName: z.string().min(2).max(120).optional(),
  putVehicleInMaintenance: z.boolean().optional(),
  notes: z.string().max(400).optional(),
});

telematicsRouter.post(
  '/telematics/alerts/:alertId/work-order',
  requireAuth,
  requireOrgContext,
  requirePermission('maintenance:write'),
  async (req: AuthRequest, res) => {
    const parsed = workOrderSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid work order parameters' });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const [alert] = await db
        .select()
        .from(telematicsAlerts)
        .where(and(eq(telematicsAlerts.id, req.params.alertId), eq(telematicsAlerts.organizationId, orgId)))
        .limit(1);

      if (!alert) return res.status(404).json({ error: 'Diagnostic alert not found' });
      if (alert.maintenanceRecordId) {
        const [existingWo] = await db
          .select()
          .from(maintenanceRecords)
          .where(eq(maintenanceRecords.id, alert.maintenanceRecordId))
          .limit(1);
        return res.json({ alert, maintenanceRecord: existingWo, alreadyCreated: true });
      }

      const [veh] = await db
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.id, alert.vehicleId), eq(vehicles.organizationId, orgId)))
        .limit(1);
      if (!veh) return res.status(404).json({ error: 'Linked vehicle not found' });

      const putInMaint = parsed.data.putVehicleInMaintenance ?? alert.severity === 'CRITICAL';
      const garageName = parsed.data.garageName?.trim() || 'FleetCore Diagnostic Workshop';
      const title = alert.dtcCode
        ? `OBD-II ${alert.dtcCode}: ${alert.title.replace(`${veh.registrationNumber}: `, '').slice(0, 110)}`
        : alert.title.replace(`${veh.registrationNumber}: `, '').slice(0, 140);

      const { record, updatedAlert } = await db.transaction(async (tx) => {
        const [createdWo] = await tx
          .insert(maintenanceRecords)
          .values({
            organizationId: orgId,
            vehicleId: veh.id,
            maintenanceType: 'CORRECTIVE',
            title,
            description: `${alert.description}${parsed.data.notes ? ` Notes: ${parsed.data.notes.trim()}` : ''} [Source: ${alert.source}, Metric: ${alert.metricValue || 'N/A'}]`,
            garageName,
            mechanicName: 'Assigned Diagnostic Technician',
            labourCost: '0.00',
            partsCost: '0.00',
            totalCost: '0.00',
            odometerAtServiceKm: veh.currentOdometerKm,
            downtimeHours: '0',
            scheduledDate: new Date().toISOString().slice(0, 10),
            status: 'REQUESTED',
          })
          .returning();

        const [nextAlert] = await tx
          .update(telematicsAlerts)
          .set({
            status: 'WORK_ORDER_CREATED',
            maintenanceRecordId: createdWo.id,
            acknowledgedByUserId: req.authUser!.id,
            updatedAt: new Date(),
          })
          .where(eq(telematicsAlerts.id, alert.id))
          .returning();

        if (putInMaint) {
          await tx
            .update(vehicles)
            .set({
              status: 'Under Maintenance',
              isSafeToOperate: false,
              updatedAt: new Date(),
            })
            .where(eq(vehicles.id, veh.id));
        }

        return { record: createdWo, updatedAlert: nextAlert };
      });

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'TELEMATICS_WORK_ORDER_CREATED',
        entityType: 'MAINTENANCE',
        entityId: record.id,
        newValues: {
          alertId: alert.id,
          dtcCode: alert.dtcCode,
          vehicleId: veh.id,
          putVehicleInMaintenance: putInMaint,
        },
        ipAddress: req.ip,
      });

      await createNotificationIfNew({
        organizationId: orgId,
        category: 'MAINTENANCE',
        severity: alert.severity === 'CRITICAL' ? 'CRITICAL' : 'INFO',
        title: `Work Order Created: ${veh.registrationNumber}`,
        message: `${title} assigned to ${garageName}.`,
        dedupKey: `wo_alert_${alert.id}`,
        entityType: 'MAINTENANCE',
        entityId: record.id,
      });

      broadcastToOrganization(orgId, {
        type: 'telematics:alert',
        payload: {
          ...updatedAlert,
          vehicleReg: veh.registrationNumber,
          maintenanceTitle: record.title,
          maintenanceStatus: record.status,
        },
      });
      broadcastToOrganization(orgId, {
        type: 'maintenance:created',
        payload: record,
      });

      res.status(201).json({ alert: updatedAlert, maintenanceRecord: record });
    } catch (error) {
      console.error('Create work order from telematics alert failed:', error);
      res.status(500).json({ error: 'Unable to create corrective work order' });
    }
  }
);

// --- ACKNOWLEDGE / RESOLVE TELEMATICS ALERT ---
telematicsRouter.post(
  '/telematics/alerts/:alertId/status',
  requireAuth,
  requireOrgContext,
  requirePermission('maintenance:write'),
  async (req: AuthRequest, res) => {
    const parsed = z.object({ status: z.enum(['ACKNOWLEDGED', 'RESOLVED']) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid alert status' });

    try {
      const orgId = req.orgContext!.organizationId;
      const [existing] = await db
        .select()
        .from(telematicsAlerts)
        .where(and(eq(telematicsAlerts.id, req.params.alertId), eq(telematicsAlerts.organizationId, orgId)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Alert not found' });

      const [updated] = await db
        .update(telematicsAlerts)
        .set({
          status: parsed.data.status,
          acknowledgedByUserId: req.authUser!.id,
          resolvedAt: parsed.data.status === 'RESOLVED' ? new Date() : null,
          updatedAt: new Date(),
        })
        .where(eq(telematicsAlerts.id, existing.id))
        .returning();

      const activeAlertCount = await recomputeVehicleActiveAlertCount(orgId, existing.vehicleId);

      broadcastToOrganization(orgId, {
        type: 'telematics:alert',
        payload: {
          ...updated,
          activeAlertCount,
        },
      });

      res.json({ alert: updated, activeAlertCount });
    } catch (error) {
      console.error('Update telematics alert status failed:', error);
      res.status(500).json({ error: 'Unable to update alert status' });
    }
  }
);

// --- CAN FUEL THEFT & REFILL RECONCILIATION ---
telematicsRouter.get(
  '/telematics/fuel-reconciliation',
  requireAuth,
  requireOrgContext,
  requirePermission('fuel:read'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const [fuelAlertRows, fleetVehicles, recentSamples, recentReceipts] = await Promise.all([
        db
          .select({
            alert: telematicsAlerts,
            vehicleReg: vehicles.registrationNumber,
            vehicleMake: vehicles.make,
            vehicleModel: vehicles.model,
          })
          .from(telematicsAlerts)
          .innerJoin(vehicles, eq(telematicsAlerts.vehicleId, vehicles.id))
          .where(
            and(
              eq(telematicsAlerts.organizationId, orgId),
              inArray(telematicsAlerts.alertType, ['FUEL_THEFT_SUSPECTED', 'UNLOGGED_REFILL'])
            )
          )
          .orderBy(desc(telematicsAlerts.createdAt))
          .limit(50),
        db
          .select()
          .from(vehicles)
          .where(and(eq(vehicles.organizationId, orgId), eq(vehicles.isArchived, false))),
        db
          .select()
          .from(telematicsSamples)
          .where(eq(telematicsSamples.organizationId, orgId))
          .orderBy(desc(telematicsSamples.recordedAt))
          .limit(300),
        db
          .select()
          .from(fuelTransactions)
          .where(eq(fuelTransactions.organizationId, orgId))
          .orderBy(desc(fuelTransactions.purchasedAt))
          .limit(200),
      ]);

      const vehicleComparisons = fleetVehicles
        .map((veh) => {
          const vSamples = recentSamples.filter(
            (s) => s.vehicleId === veh.id && Number(s.instantKmPerL || 0) > 0
          );
          const vReceipts = recentReceipts.filter((f) => f.vehicleId === veh.id);
          const receiptEffs = vReceipts
            .map((r) => Number(r.calculatedEfficiencyKmPerL || 0))
            .filter((n) => n > 0);
          const avgCanKmPerL =
            vSamples.length > 0
              ? Number(
                  (vSamples.reduce((a, s) => a + Number(s.instantKmPerL || 0), 0) / vSamples.length).toFixed(2)
                )
              : null;
          const avgSlipKmPerL =
            receiptEffs.length > 0
              ? Number((receiptEffs.reduce((a, b) => a + b, 0) / receiptEffs.length).toFixed(2))
              : null;
          const variancePct =
            avgCanKmPerL && avgSlipKmPerL
              ? Number((((avgSlipKmPerL - avgCanKmPerL) / avgCanKmPerL) * 100).toFixed(1))
              : null;
          const openAlerts = fuelAlertRows.filter(
            (a) => a.alert.vehicleId === veh.id && a.alert.status !== 'RESOLVED'
          ).length;

          return {
            vehicleId: veh.id,
            registrationNumber: veh.registrationNumber,
            makeModel: `${veh.make} ${veh.model}`,
            currentFuelLevelPct: veh.lastFuelLevelPct !== null ? Number(veh.lastFuelLevelPct) : null,
            avgCanKmPerL,
            avgSlipKmPerL,
            variancePct,
            receiptCount: vReceipts.length,
            openAlerts,
          };
        })
        .filter((v) => v.avgCanKmPerL !== null || v.avgSlipKmPerL !== null || v.openAlerts > 0);

      const alerts = fuelAlertRows.map((r) => ({
        ...r.alert,
        vehicleReg: r.vehicleReg,
        vehicleModel: `${r.vehicleMake} ${r.vehicleModel}`,
      }));

      res.json({
        alerts,
        summary: {
          openTheftAlerts: alerts.filter((a) => a.alertType === 'FUEL_THEFT_SUSPECTED' && a.status !== 'RESOLVED').length,
          openUnloggedRefills: alerts.filter((a) => a.alertType === 'UNLOGGED_REFILL' && a.status !== 'RESOLVED').length,
          flaggedReceipts: recentReceipts.filter((r) => r.isAnomaly).length,
        },
        vehicleComparisons,
      });
    } catch (error) {
      console.error('Fuel reconciliation failed:', error);
      res.status(500).json({ error: 'Unable to compute CAN fuel reconciliation' });
    }
  }
);

