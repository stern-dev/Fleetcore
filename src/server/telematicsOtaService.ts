import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  organizations,
  telematicsFirmwareReleases,
  telematicsGatewayDevices,
  telematicsGateways,
  telematicsOtaJobs,
  telematicsOtaRollouts,
  vehicles,
} from '../db/schema.ts';
import { createNotificationIfNew, recordAuditLog } from './audit.ts';
import { generateGatewayBearerToken } from './telematicsCrypto.ts';
import { broadcastToOrganization } from './ws.ts';
import {
  buildVendorOtaCommand,
  evaluateRolloutState,
  partitionCanaryDevices,
  type OtaRolloutStatus,
  type OtaVendor,
} from '../shared/telematicsOta.ts';
import { DEMO_ORG_SLUG } from './seed.ts';

export async function reconcileRolloutStatus(orgId: string, rolloutId: string) {
  const [rollout] = await db
    .select()
    .from(telematicsOtaRollouts)
    .where(and(eq(telematicsOtaRollouts.id, rolloutId), eq(telematicsOtaRollouts.organizationId, orgId)))
    .limit(1);

  if (!rollout) return null;

  const jobs = await db
    .select()
    .from(telematicsOtaJobs)
    .where(and(eq(telematicsOtaJobs.organizationId, orgId), eq(telematicsOtaJobs.rolloutId, rolloutId)));

  const progress = evaluateRolloutState({
    currentStatus: rollout.status as OtaRolloutStatus,
    jobs,
    failureThresholdPct: rollout.failureThresholdPct,
  });

  const now = new Date();
  const statusChanged = progress.nextRolloutStatus !== rollout.status;

  if (statusChanged || progress.shouldAutoHalt) {
    await db
      .update(telematicsOtaRollouts)
      .set({
        status: progress.nextRolloutStatus,
        haltedReason: progress.shouldAutoHalt ? progress.haltedReason : rollout.haltedReason,
        completedAt: progress.nextRolloutStatus === 'COMPLETED' ? now : rollout.completedAt,
        updatedAt: now,
      })
      .where(and(eq(telematicsOtaRollouts.id, rollout.id), eq(telematicsOtaRollouts.organizationId, orgId)));

    if (progress.shouldAutoHalt && rollout.status !== 'AUTO_HALTED') {
      await recordAuditLog({
        organizationId: orgId,
        action: 'TELEMATICS_OTA_AUTO_HALTED',
        entityType: 'TELEMATICS_OTA_ROLLOUT',
        entityId: rollout.id,
        newValues: {
          name: rollout.name,
          haltedReason: progress.haltedReason,
          canaryFailurePct: progress.canaryFailurePct,
        },
      });

      await createNotificationIfNew({
        organizationId: orgId,
        category: 'TELEMATICS',
        severity: 'CRITICAL',
        title: `OTA Rollout Auto-Halted: ${rollout.name}`,
        message: progress.haltedReason || 'Failure threshold exceeded; remaining fleet devices held.',
        dedupKey: `ota_halt_${rollout.id}_${new Date().toISOString().slice(0, 13)}`,
        entityType: 'TELEMATICS_OTA_ROLLOUT',
        entityId: rollout.id,
      });
    }
  }

  broadcastToOrganization(orgId, {
    type: 'telematics:ota',
    payload: {
      rolloutId: rollout.id,
      status: progress.nextRolloutStatus,
      progress,
    },
  });

  return progress;
}

export async function processDeviceFirmwareCheckIn(params: {
  orgId: string;
  externalDeviceId?: string | null;
  vehicleId?: string | null;
  firmwareVersion?: string | null;
  otaStatus?: string | null;
  otaError?: string | null;
}) {
  const { orgId, externalDeviceId, vehicleId, firmwareVersion, otaStatus, otaError } = params;

  let device: typeof telematicsGatewayDevices.$inferSelect | undefined;
  if (externalDeviceId) {
    const [found] = await db
      .select()
      .from(telematicsGatewayDevices)
      .where(
        and(
          eq(telematicsGatewayDevices.organizationId, orgId),
          eq(telematicsGatewayDevices.externalDeviceId, externalDeviceId.trim()),
          eq(telematicsGatewayDevices.isActive, true)
        )
      )
      .limit(1);
    device = found;
  } else if (vehicleId) {
    const [found] = await db
      .select()
      .from(telematicsGatewayDevices)
      .where(
        and(
          eq(telematicsGatewayDevices.organizationId, orgId),
          eq(telematicsGatewayDevices.vehicleId, vehicleId),
          eq(telematicsGatewayDevices.isActive, true)
        )
      )
      .limit(1);
    device = found;
  }

  if (!device) return null;

  const cleanVersion = firmwareVersion?.trim() || null;
  const now = new Date();

  if (cleanVersion) {
    await db
      .update(telematicsGatewayDevices)
      .set({
        firmwareVersion: cleanVersion,
        lastSeenAt: now,
        updatedAt: now,
      })
      .where(and(eq(telematicsGatewayDevices.id, device.id), eq(telematicsGatewayDevices.organizationId, orgId)));
  }

  const activeJobs = await db
    .select()
    .from(telematicsOtaJobs)
    .where(
      and(
        eq(telematicsOtaJobs.organizationId, orgId),
        eq(telematicsOtaJobs.deviceId, device.id),
        inArray(telematicsOtaJobs.status, ['QUEUED', 'DISPATCHED', 'DOWNLOADING', 'FLASHING'])
      )
    )
    .orderBy(desc(telematicsOtaJobs.createdAt));

  let updatedJobSummary: {
    jobId: string;
    rolloutId: string;
    status: string;
    targetVersion: string;
    reportedVersion: string | null;
  } | null = null;

  for (const job of activeJobs) {
    if (otaStatus === 'FAILED' || otaError) {
      await db
        .update(telematicsOtaJobs)
        .set({
          status: 'FAILED',
          reportedVersion: cleanVersion || job.reportedVersion,
          errorMessage: otaError || 'Gateway device reported OTA update failure',
          updatedAt: now,
        })
        .where(eq(telematicsOtaJobs.id, job.id));

      await reconcileRolloutStatus(orgId, job.rolloutId);
      updatedJobSummary = {
        jobId: job.id,
        rolloutId: job.rolloutId,
        status: 'FAILED',
        targetVersion: job.targetVersion,
        reportedVersion: cleanVersion || job.reportedVersion,
      };
      break;
    }

    if (cleanVersion && cleanVersion.toLowerCase() === job.targetVersion.trim().toLowerCase()) {
      await db
        .update(telematicsOtaJobs)
        .set({
          status: 'VERIFIED',
          reportedVersion: cleanVersion,
          verifiedAt: now,
          errorMessage: null,
          updatedAt: now,
        })
        .where(eq(telematicsOtaJobs.id, job.id));

      await reconcileRolloutStatus(orgId, job.rolloutId);
      updatedJobSummary = {
        jobId: job.id,
        rolloutId: job.rolloutId,
        status: 'VERIFIED',
        targetVersion: job.targetVersion,
        reportedVersion: cleanVersion,
      };
      break;
    }

    if (otaStatus === 'DOWNLOADING' || otaStatus === 'FLASHING' || otaStatus === 'DISPATCHED') {
      await db
        .update(telematicsOtaJobs)
        .set({
          status: otaStatus,
          dispatchedAt: job.dispatchedAt || now,
          updatedAt: now,
        })
        .where(eq(telematicsOtaJobs.id, job.id));

      await reconcileRolloutStatus(orgId, job.rolloutId);
      updatedJobSummary = {
        jobId: job.id,
        rolloutId: job.rolloutId,
        status: otaStatus,
        targetVersion: job.targetVersion,
        reportedVersion: cleanVersion || job.reportedVersion,
      };
      break;
    }
  }

  // Also check if there is a queued OTA job ready to deliver to this device in the webhook response
  const [queuedJob] = await db
    .select()
    .from(telematicsOtaJobs)
    .where(
      and(
        eq(telematicsOtaJobs.organizationId, orgId),
        eq(telematicsOtaJobs.deviceId, device.id),
        eq(telematicsOtaJobs.status, 'QUEUED')
      )
    )
    .orderBy(desc(telematicsOtaJobs.createdAt))
    .limit(1);

  return {
    deviceId: device.id,
    externalDeviceId: device.externalDeviceId,
    firmwareVersion: cleanVersion || device.firmwareVersion,
    otaUpdate: updatedJobSummary,
    pendingCommand: queuedJob
      ? {
          jobId: queuedJob.id,
          targetVersion: queuedJob.targetVersion,
          commandPayload: queuedJob.commandPayload,
        }
      : null,
  };
}

export function inferDeviceVendor(
  hardwareModel?: string | null,
  providerPreset?: string | null
): OtaVendor | null {
  const preset = (providerPreset || '').toUpperCase();
  if (preset === 'TELTONIKA') return 'TELTONIKA';
  if (preset === 'QUECLINK') return 'QUECLINK';

  const model = (hardwareModel || '').toLowerCase();
  if (model.includes('teltonika') || model.includes('fmb') || model.includes('fmc')) return 'TELTONIKA';
  if (model.includes('queclink') || model.includes('gv5') || model.includes('gv3')) return 'QUECLINK';
  return null;
}

const demoOtaSeededOrgs = new Set<string>();

export async function ensureDemoOtaSeeded(orgId: string) {
  if (demoOtaSeededOrgs.has(orgId)) return;

  const [org] = await db
    .select({ id: organizations.id, slug: organizations.slug })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);

  if (!org || org.slug !== DEMO_ORG_SLUG) {
    demoOtaSeededOrgs.add(orgId);
    return;
  }

  const existingReleases = await db
    .select({ id: telematicsFirmwareReleases.id })
    .from(telematicsFirmwareReleases)
    .where(eq(telematicsFirmwareReleases.organizationId, orgId))
    .limit(1);

  if (existingReleases.length > 0) {
    demoOtaSeededOrgs.add(orgId);
    return;
  }

  const fleetVehicles = await db
    .select()
    .from(vehicles)
    .where(and(eq(vehicles.organizationId, orgId), eq(vehicles.isArchived, false)));

  if (fleetVehicles.length === 0) {
    demoOtaSeededOrgs.add(orgId);
    return;
  }

  // Ensure demo Teltonika & Queclink gateway profiles exist
  const existingGateways = await db
    .select()
    .from(telematicsGateways)
    .where(eq(telematicsGateways.organizationId, orgId));

  let teltonikaGw = existingGateways.find((g) => g.providerPreset === 'TELTONIKA');
  if (!teltonikaGw) {
    const creds = generateGatewayBearerToken();
    const [created] = await db
      .insert(telematicsGateways)
      .values({
        organizationId: orgId,
        name: 'Teltonika Corridor Primary',
        slug: 'teltonika-corridor',
        providerPreset: 'TELTONIKA',
        description: 'FMB003 / FMC130 CAN-bus long-haul OBD-II relay',
        tokenHash: creds.tokenHash,
        tokenPrefix: creds.tokenPrefix,
        hmacEnabled: false,
        status: 'ACTIVE',
      })
      .returning();
    teltonikaGw = created;
  }

  let queclinkGw = existingGateways.find((g) => g.providerPreset === 'QUECLINK');
  if (!queclinkGw) {
    const creds = generateGatewayBearerToken();
    const [created] = await db
      .insert(telematicsGateways)
      .values({
        organizationId: orgId,
        name: 'Queclink Regional Fleet',
        slug: 'queclink-regional',
        providerPreset: 'QUECLINK',
        description: 'GV500MAP / GV350CEU OBD-II distribution relay',
        tokenHash: creds.tokenHash,
        tokenPrefix: creds.tokenPrefix,
        hmacEnabled: false,
        status: 'ACTIVE',
      })
      .returning();
    queclinkGw = created;
  }

  // Ensure mapped physical devices exist for firmware OTA demonstrations
  const existingDevices = await db
    .select()
    .from(telematicsGatewayDevices)
    .where(eq(telematicsGatewayDevices.organizationId, orgId));

  if (existingDevices.length === 0) {
    const sampleSpecs = [
      {
        gatewayId: teltonikaGw.id,
        externalDeviceId: '352093089412781',
        hardwareModel: 'Teltonika FMC003',
        firmwareVersion: '03.29.00.Rev.14',
      },
      {
        gatewayId: teltonikaGw.id,
        externalDeviceId: '352093089412904',
        hardwareModel: 'Teltonika FMC130',
        firmwareVersion: '03.27.14.Rev.05',
      },
      {
        gatewayId: teltonikaGw.id,
        externalDeviceId: '352093089413112',
        hardwareModel: 'Teltonika FMB003',
        firmwareVersion: '03.27.14.Rev.05',
      },
      {
        gatewayId: queclinkGw.id,
        externalDeviceId: '864920051184920',
        hardwareModel: 'Queclink GV500MAP',
        firmwareVersion: 'GV500MAP_R04A08',
      },
      {
        gatewayId: queclinkGw.id,
        externalDeviceId: '864920051185011',
        hardwareModel: 'Queclink GV350CEU',
        firmwareVersion: 'GV500MAP_R04A08',
      },
    ];

    for (let i = 0; i < Math.min(sampleSpecs.length, fleetVehicles.length); i++) {
      const spec = sampleSpecs[i];
      const veh = fleetVehicles[i];
      await db.insert(telematicsGatewayDevices).values({
        organizationId: orgId,
        gatewayId: spec.gatewayId,
        vehicleId: veh.id,
        externalDeviceId: spec.externalDeviceId,
        hardwareModel: spec.hardwareModel,
        firmwareVersion: spec.firmwareVersion,
        isActive: true,
        lastSeenAt: new Date(Date.now() - (i + 1) * 18 * 60 * 1000),
      });
    }
  }

  // Seed signed firmware releases for Teltonika & Queclink
  const [teltonikaRel, queclinkRel] = await db
    .insert(telematicsFirmwareReleases)
    .values([
      {
        organizationId: orgId,
        vendor: 'TELTONIKA',
        hardwareModel: 'Teltonika FMC003 / FMC130',
        version: '03.29.00.Rev.14',
        downloadUrl: 'https://ota.fleetcore.africa/firmware/teltonika/FMC003_03.29.00.Rev.14.e.bin',
        checksumSha256: '4a7f9c12d83e6b0f54a1c389b2e74d91a0f8c23b6e5d4a1c8f0b7e2d9c6a3e10',
        fileSizeKb: 642,
        releaseNotes: 'Improves J1979 Mode 01 fuel-rate polling cadence and CAN bus sleep recovery.',
        isRecommended: true,
      },
      {
        organizationId: orgId,
        vendor: 'QUECLINK',
        hardwareModel: 'Queclink GV500MAP / GV350CEU',
        version: 'GV500MAP_R04A12',
        downloadUrl: 'https://ota.fleetcore.africa/firmware/queclink/GV500MAP_R04A12_enc.bin',
        checksumSha256: '9c3e8b14f20a7d5c61e4b892a3d5f07c1b4e9a6d8f2c5b0e7a1d4c8f3b6e9a21',
        fileSizeKb: 498,
        releaseNotes: 'Adds buffered DTC Mode 03 freeze-frame reporting and low-voltage watchdog guard.',
        isRecommended: true,
      },
    ])
    .returning();

  const allDevices = await db
    .select()
    .from(telematicsGatewayDevices)
    .where(eq(telematicsGatewayDevices.organizationId, orgId));

  const teltonikaDevices = allDevices.filter((d) => inferDeviceVendor(d.hardwareModel) === 'TELTONIKA');
  if (teltonikaDevices.length > 0 && teltonikaRel) {
    const { canary, fleetBatch } = partitionCanaryDevices(teltonikaDevices, 34);
    const [rollout] = await db
      .insert(telematicsOtaRollouts)
      .values({
        organizationId: orgId,
        releaseId: teltonikaRel.id,
        gatewayId: teltonikaGw.id,
        name: 'Teltonika CAN Fuel Precision Patch 03.29.00.Rev.14',
        status: fleetBatch.length > 0 ? 'CANARY_PASSED' : 'COMPLETED',
        canaryPct: 34,
        failureThresholdPct: 25,
        startedAt: new Date(Date.now() - 2 * 3600 * 1000),
      })
      .returning();

    const now = new Date();
    const jobValues = [
      ...canary.map((d) => ({
        organizationId: orgId,
        rolloutId: rollout.id,
        deviceId: d.id,
        vehicleId: d.vehicleId,
        ring: 'CANARY',
        status: 'VERIFIED',
        previousVersion: '03.27.14.Rev.05',
        targetVersion: teltonikaRel.version,
        reportedVersion: teltonikaRel.version,
        commandPayload: buildVendorOtaCommand({
          vendor: 'TELTONIKA',
          externalDeviceId: d.externalDeviceId,
          version: teltonikaRel.version,
          downloadUrl: teltonikaRel.downloadUrl,
          checksumSha256: teltonikaRel.checksumSha256,
        }),
        attempts: 1,
        dispatchedAt: new Date(Date.now() - 95 * 60 * 1000),
        verifiedAt: now,
      })),
      ...fleetBatch.map((d) => ({
        organizationId: orgId,
        rolloutId: rollout.id,
        deviceId: d.id,
        vehicleId: d.vehicleId,
        ring: 'FLEET_BATCH',
        status: 'PENDING_PROMOTION',
        previousVersion: d.firmwareVersion || '03.27.14.Rev.05',
        targetVersion: teltonikaRel.version,
        reportedVersion: d.firmwareVersion || '03.27.14.Rev.05',
        commandPayload: buildVendorOtaCommand({
          vendor: 'TELTONIKA',
          externalDeviceId: d.externalDeviceId,
          version: teltonikaRel.version,
          downloadUrl: teltonikaRel.downloadUrl,
          checksumSha256: teltonikaRel.checksumSha256,
        }),
        attempts: 0,
      })),
    ];

    if (jobValues.length > 0) {
      await db.insert(telematicsOtaJobs).values(jobValues);
    }
  }

  // Ensure second Queclink release stays available for launching a fresh staged rollout
  void queclinkRel;
  demoOtaSeededOrgs.add(orgId);
}
