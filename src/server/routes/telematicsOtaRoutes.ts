import crypto from 'node:crypto';
import type express from 'express';
import { Router } from 'express';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  telematicsFirmwareReleases,
  telematicsGatewayDevices,
  telematicsGateways,
  telematicsOtaJobs,
  telematicsOtaRollouts,
  vehicles,
} from '../../db/schema.ts';
import { type AuthRequest, requireAuth, requireOrgContext, requirePermission } from '../auth.ts';
import { recordAuditLog } from '../audit.ts';
import { hashGatewayToken } from '../telematicsCrypto.ts';
import { broadcastToOrganization } from '../ws.ts';
import { isIpAllowedByAllowlist, normalizeIpAddress } from '../../shared/telematicsGateways.ts';
import {
  buildVendorOtaCommand,
  buildVendorVersionCheckCommand,
  compareVersionDrift,
  evaluateRolloutState,
  isValidHttpsFirmwareUrl,
  isValidSha256Hex,
  partitionCanaryDevices,
  type OtaRolloutStatus,
  type OtaVendor,
} from '../../shared/telematicsOta.ts';
import {
  ensureDemoOtaSeeded,
  inferDeviceVendor,
  reconcileRolloutStatus,
} from '../telematicsOtaService.ts';

export const telematicsOtaRouter = Router();

const otaVendorEnum = z.enum(['TELTONIKA', 'QUECLINK']);

// --- PUBLIC HARDWARE OTA COMMAND POLL ENDPOINT ---
// Hardware trackers poll this endpoint with x-telematics-token + ?deviceId=<IMEI>
// to fetch queued AT+GTUPD or Teltonika Codec 12 OTA manifests.
telematicsOtaRouter.get(
  '/telematics/gateway/:gatewaySlug/commands',
  async (req: express.Request, res: express.Response) => {
    const gatewaySlug = String(req.params.gatewaySlug || '').trim().toLowerCase();
    const externalDeviceId = String(req.query.deviceId || req.query.imei || '').trim();
    const headerToken = String(req.headers['x-telematics-token'] || '').trim();
    const authHeader = String(req.headers.authorization || '').trim();
    const rawToken =
      headerToken || (authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '');

    if (!rawToken || rawToken.length < 16) {
      return res.status(401).json({ error: 'Unauthorized: Missing or invalid telematics gateway token' });
    }
    if (!externalDeviceId) {
      return res.status(400).json({ error: 'deviceId or imei query parameter is required' });
    }

    try {
      const tokenHash = hashGatewayToken(rawToken);
      const [gw] = await db
        .select()
        .from(telematicsGateways)
        .where(eq(telematicsGateways.tokenHash, tokenHash))
        .limit(1);

      if (!gw) {
        return res.status(401).json({ error: 'Unauthorized: Unrecognized gateway token' });
      }

      const expectedBuf = Buffer.from(gw.tokenHash, 'hex');
      const actualBuf = Buffer.from(tokenHash, 'hex');
      if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
        return res.status(401).json({ error: 'Unauthorized: Token mismatch' });
      }
      if (gw.slug !== gatewaySlug) {
        return res.status(401).json({ error: 'Unauthorized: Token does not match gateway route' });
      }
      if (gw.status !== 'ACTIVE') {
        return res.status(403).json({ error: 'Gateway profile is paused' });
      }

      const clientIp = normalizeIpAddress(req.ip);
      if (!isIpAllowedByAllowlist(clientIp, gw.ipAllowlist)) {
        return res.status(403).json({ error: 'Forbidden: Source IP not in gateway allowlist' });
      }

      const [device] = await db
        .select()
        .from(telematicsGatewayDevices)
        .where(
          and(
            eq(telematicsGatewayDevices.organizationId, gw.organizationId),
            eq(telematicsGatewayDevices.externalDeviceId, externalDeviceId),
            eq(telematicsGatewayDevices.isActive, true)
          )
        )
        .limit(1);

      if (!device) {
        return res.status(404).json({ error: 'Mapped gateway device not found' });
      }

      const pendingJobs = await db
        .select({
          job: telematicsOtaJobs,
          rolloutStatus: telematicsOtaRollouts.status,
          downloadUrl: telematicsFirmwareReleases.downloadUrl,
          checksumSha256: telematicsFirmwareReleases.checksumSha256,
          vendor: telematicsFirmwareReleases.vendor,
        })
        .from(telematicsOtaJobs)
        .innerJoin(telematicsOtaRollouts, eq(telematicsOtaJobs.rolloutId, telematicsOtaRollouts.id))
        .innerJoin(telematicsFirmwareReleases, eq(telematicsOtaRollouts.releaseId, telematicsFirmwareReleases.id))
        .where(
          and(
            eq(telematicsOtaJobs.organizationId, gw.organizationId),
            eq(telematicsOtaJobs.deviceId, device.id),
            inArray(telematicsOtaJobs.status, ['QUEUED', 'DISPATCHED'])
          )
        )
        .orderBy(desc(telematicsOtaJobs.createdAt));

      const activeJobs = pendingJobs.filter(
        (row) => row.rolloutStatus !== 'PAUSED' && row.rolloutStatus !== 'AUTO_HALTED' && row.rolloutStatus !== 'ABORTED'
      );

      const now = new Date();
      for (const row of activeJobs) {
        if (row.job.status === 'QUEUED') {
          await db
            .update(telematicsOtaJobs)
            .set({
              status: 'DISPATCHED',
              attempts: row.job.attempts + 1,
              dispatchedAt: now,
              updatedAt: now,
            })
            .where(eq(telematicsOtaJobs.id, row.job.id));
          await reconcileRolloutStatus(gw.organizationId, row.job.rolloutId);
        }
      }

      res.json({
        deviceId: device.externalDeviceId,
        currentFirmwareVersion: device.firmwareVersion,
        commands: activeJobs.map((row) => ({
          jobId: row.job.id,
          rolloutId: row.job.rolloutId,
          vendor: row.vendor,
          targetVersion: row.job.targetVersion,
          downloadUrl: row.downloadUrl,
          checksumSha256: row.checksumSha256,
          commandPayload: row.job.commandPayload,
        })),
      });
    } catch (error) {
      console.error('Poll gateway OTA commands failed:', error);
      res.status(500).json({ error: 'Unable to fetch pending OTA commands' });
    }
  }
);

// --- OPERATOR OTA DASHBOARD PAYLOAD ---
telematicsOtaRouter.get(
  '/telematics/ota',
  requireAuth,
  requireOrgContext,
  requirePermission('tracking:read'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      await ensureDemoOtaSeeded(orgId);

      // Activate any scheduled rollouts whose start time has arrived
      const now = new Date();
      const scheduledRollouts = await db
        .select()
        .from(telematicsOtaRollouts)
        .where(
          and(
            eq(telematicsOtaRollouts.organizationId, orgId),
            eq(telematicsOtaRollouts.status, 'SCHEDULED')
          )
        );
      for (const r of scheduledRollouts) {
        if (!r.scheduledFor || r.scheduledFor <= now) {
          await db
            .update(telematicsOtaJobs)
            .set({ status: 'QUEUED', updatedAt: now })
            .where(
              and(
                eq(telematicsOtaJobs.organizationId, orgId),
                eq(telematicsOtaJobs.rolloutId, r.id),
                eq(telematicsOtaJobs.ring, 'CANARY'),
                eq(telematicsOtaJobs.status, 'SCHEDULED')
              )
            );
          await db
            .update(telematicsOtaRollouts)
            .set({ status: 'CANARY_ACTIVE', startedAt: now, updatedAt: now })
            .where(eq(telematicsOtaRollouts.id, r.id));
        }
      }

      const [releases, rolloutRows, jobRows, deviceRows] = await Promise.all([
        db
          .select()
          .from(telematicsFirmwareReleases)
          .where(eq(telematicsFirmwareReleases.organizationId, orgId))
          .orderBy(desc(telematicsFirmwareReleases.createdAt)),
        db
          .select({
            rollout: telematicsOtaRollouts,
            release: telematicsFirmwareReleases,
            gatewayName: telematicsGateways.name,
            gatewaySlug: telematicsGateways.slug,
          })
          .from(telematicsOtaRollouts)
          .innerJoin(telematicsFirmwareReleases, eq(telematicsOtaRollouts.releaseId, telematicsFirmwareReleases.id))
          .leftJoin(telematicsGateways, eq(telematicsOtaRollouts.gatewayId, telematicsGateways.id))
          .where(eq(telematicsOtaRollouts.organizationId, orgId))
          .orderBy(desc(telematicsOtaRollouts.createdAt))
          .limit(30),
        db
          .select({
            job: telematicsOtaJobs,
            externalDeviceId: telematicsGatewayDevices.externalDeviceId,
            hardwareModel: telematicsGatewayDevices.hardwareModel,
            currentDeviceVersion: telematicsGatewayDevices.firmwareVersion,
            lastSeenAt: telematicsGatewayDevices.lastSeenAt,
            vehicleReg: vehicles.registrationNumber,
            vehicleMake: vehicles.make,
            vehicleModel: vehicles.model,
          })
          .from(telematicsOtaJobs)
          .innerJoin(telematicsGatewayDevices, eq(telematicsOtaJobs.deviceId, telematicsGatewayDevices.id))
          .innerJoin(vehicles, eq(telematicsOtaJobs.vehicleId, vehicles.id))
          .where(eq(telematicsOtaJobs.organizationId, orgId))
          .orderBy(telematicsOtaJobs.ring, vehicles.registrationNumber),
        db
          .select({
            device: telematicsGatewayDevices,
            vehicleReg: vehicles.registrationNumber,
            vehicleMake: vehicles.make,
            vehicleModel: vehicles.model,
            gatewayName: telematicsGateways.name,
            gatewayPreset: telematicsGateways.providerPreset,
          })
          .from(telematicsGatewayDevices)
          .innerJoin(vehicles, eq(telematicsGatewayDevices.vehicleId, vehicles.id))
          .leftJoin(telematicsGateways, eq(telematicsGatewayDevices.gatewayId, telematicsGateways.id))
          .where(eq(telematicsGatewayDevices.organizationId, orgId))
          .orderBy(vehicles.registrationNumber),
      ]);

      const jobsByRollout = new Map<string, typeof jobRows>();
      const latestJobByDevice = new Map<string, (typeof jobRows)[number]>();
      for (const row of jobRows) {
        const list = jobsByRollout.get(row.job.rolloutId) || [];
        list.push(row);
        jobsByRollout.set(row.job.rolloutId, list);
        if (!latestJobByDevice.has(row.job.deviceId)) {
          latestJobByDevice.set(row.job.deviceId, row);
        }
      }

      const rollouts = rolloutRows.map((row) => {
        const rJobs = jobsByRollout.get(row.rollout.id) || [];
        const progress = evaluateRolloutState({
          currentStatus: row.rollout.status as OtaRolloutStatus,
          jobs: rJobs.map((j) => ({ ring: j.job.ring, status: j.job.status })),
          failureThresholdPct: row.rollout.failureThresholdPct,
        });
        return {
          ...row.rollout,
          vendor: row.release.vendor as OtaVendor,
          targetVersion: row.release.version,
          hardwareModel: row.release.hardwareModel,
          downloadUrl: row.release.downloadUrl,
          checksumSha256: row.release.checksumSha256,
          gatewayName: row.gatewayName,
          gatewaySlug: row.gatewaySlug,
          progress,
          jobs: rJobs.map((j) => ({
            ...j.job,
            externalDeviceId: j.externalDeviceId,
            hardwareModel: j.hardwareModel,
            currentDeviceVersion: j.currentDeviceVersion,
            lastSeenAt: j.lastSeenAt,
            vehicleReg: j.vehicleReg,
            vehicleLabel: `${j.vehicleMake} ${j.vehicleModel}`,
          })),
        };
      });

      const recommendedByVendor = new Map<string, typeof telematicsFirmwareReleases.$inferSelect>();
      for (const rel of releases) {
        if (!recommendedByVendor.has(rel.vendor) || rel.isRecommended) {
          if (!recommendedByVendor.has(rel.vendor) || rel.isRecommended) {
            const current = recommendedByVendor.get(rel.vendor);
            if (!current || rel.isRecommended) {
              recommendedByVendor.set(rel.vendor, rel);
            }
          }
        }
      }

      const devices = deviceRows.map((row) => {
        const vendor = inferDeviceVendor(row.device.hardwareModel, row.gatewayPreset);
        const targetRel = vendor ? recommendedByVendor.get(vendor) : undefined;
        const latestJob = latestJobByDevice.get(row.device.id);
        return {
          ...row.device,
          vendor,
          vehicleReg: row.vehicleReg,
          vehicleLabel: `${row.vehicleMake} ${row.vehicleModel}`,
          gatewayName: row.gatewayName,
          gatewayPreset: row.gatewayPreset,
          recommendedVersion: targetRel?.version || null,
          versionDrift: compareVersionDrift(row.device.firmwareVersion, targetRel?.version),
          latestJob: latestJob
            ? {
                id: latestJob.job.id,
                rolloutId: latestJob.job.rolloutId,
                ring: latestJob.job.ring,
                status: latestJob.job.status,
                targetVersion: latestJob.job.targetVersion,
                errorMessage: latestJob.job.errorMessage,
                verifiedAt: latestJob.job.verifiedAt,
              }
            : null,
        };
      });

      res.json({ releases, rollouts, devices });
    } catch (error) {
      console.error('Load OTA workspace failed:', error);
      res.status(500).json({ error: 'Unable to load firmware OTA workspace' });
    }
  }
);

// --- FIRMWARE RELEASE CATALOG ---
const createReleaseSchema = z.object({
  vendor: otaVendorEnum,
  hardwareModel: z.string().trim().min(2).max(80),
  version: z.string().trim().min(2).max(60),
  downloadUrl: z.string().trim().max(500),
  checksumSha256: z.string().trim(),
  fileSizeKb: z.coerce.number().int().min(16).max(65536).default(512),
  releaseNotes: z.string().trim().max(400).optional(),
  isRecommended: z.boolean().default(true),
});

telematicsOtaRouter.post(
  '/telematics/ota/releases',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (req: AuthRequest, res) => {
    const parsed = createReleaseSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid firmware release payload', details: parsed.error.flatten() });
    }
    if (!isValidHttpsFirmwareUrl(parsed.data.downloadUrl)) {
      return res.status(400).json({
        error: 'Firmware download URL must use HTTPS on a public host (private/local addresses are blocked)',
      });
    }
    if (!isValidSha256Hex(parsed.data.checksumSha256)) {
      return res.status(400).json({ error: 'Checksum must be a valid 64-character SHA-256 hex digest' });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const cleanChecksum = parsed.data.checksumSha256.trim().toLowerCase();

      if (parsed.data.isRecommended) {
        await db
          .update(telematicsFirmwareReleases)
          .set({ isRecommended: false, updatedAt: new Date() })
          .where(
            and(
              eq(telematicsFirmwareReleases.organizationId, orgId),
              eq(telematicsFirmwareReleases.vendor, parsed.data.vendor)
            )
          );
      }

      const [release] = await db
        .insert(telematicsFirmwareReleases)
        .values({
          organizationId: orgId,
          vendor: parsed.data.vendor,
          hardwareModel: parsed.data.hardwareModel,
          version: parsed.data.version,
          downloadUrl: parsed.data.downloadUrl.trim(),
          checksumSha256: cleanChecksum,
          fileSizeKb: parsed.data.fileSizeKb,
          releaseNotes: parsed.data.releaseNotes || null,
          isRecommended: parsed.data.isRecommended,
          createdByUserId: req.authUser!.id,
        })
        .returning();

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'TELEMATICS_FIRMWARE_RELEASE_ADDED',
        entityType: 'TELEMATICS_FIRMWARE_RELEASE',
        entityId: release.id,
        newValues: {
          vendor: release.vendor,
          hardwareModel: release.hardwareModel,
          version: release.version,
          checksumSha256: release.checksumSha256,
        },
        ipAddress: req.ip,
      });

      broadcastToOrganization(orgId, { type: 'telematics:ota', payload: { releaseId: release.id } });
      res.status(201).json({ release });
    } catch (error: any) {
      if (String(error?.code) === '23505') {
        return res.status(409).json({ error: 'This firmware version is already registered for that hardware model' });
      }
      console.error('Create firmware release failed:', error);
      res.status(500).json({ error: 'Unable to register firmware release' });
    }
  }
);

telematicsOtaRouter.delete(
  '/telematics/ota/releases/:id',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const [existing] = await db
        .select()
        .from(telematicsFirmwareReleases)
        .where(
          and(
            eq(telematicsFirmwareReleases.id, req.params.id),
            eq(telematicsFirmwareReleases.organizationId, orgId)
          )
        )
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Firmware release not found' });

      await db
        .delete(telematicsFirmwareReleases)
        .where(
          and(
            eq(telematicsFirmwareReleases.id, existing.id),
            eq(telematicsFirmwareReleases.organizationId, orgId)
          )
        );
      broadcastToOrganization(orgId, { type: 'telematics:ota', payload: { deletedReleaseId: existing.id } });
      res.json({ deleted: true, id: existing.id });
    } catch (error) {
      console.error('Delete firmware release failed:', error);
      res.status(500).json({ error: 'Unable to delete firmware release' });
    }
  }
);

// --- STAGED OTA ROLLOUT SCHEDULING ---
const createRolloutSchema = z.object({
  name: z.string().trim().min(3).max(100),
  releaseId: z.string().uuid(),
  gatewayId: z.string().uuid().optional().nullable(),
  deviceIds: z.array(z.string().uuid()).max(200).optional(),
  canaryPct: z.coerce.number().int().min(5).max(100).default(20),
  failureThresholdPct: z.coerce.number().int().min(5).max(100).default(25),
  scheduledFor: z.string().optional().nullable(),
});

telematicsOtaRouter.post(
  '/telematics/ota/rollouts',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (req: AuthRequest, res) => {
    const parsed = createRolloutSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid OTA rollout configuration', details: parsed.error.flatten() });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const [release] = await db
        .select()
        .from(telematicsFirmwareReleases)
        .where(
          and(
            eq(telematicsFirmwareReleases.id, parsed.data.releaseId),
            eq(telematicsFirmwareReleases.organizationId, orgId)
          )
        )
        .limit(1);
      if (!release) return res.status(404).json({ error: 'Selected firmware release not found' });

      let validGatewayId: string | null = null;
      if (parsed.data.gatewayId) {
        const [gw] = await db
          .select({ id: telematicsGateways.id })
          .from(telematicsGateways)
          .where(
            and(eq(telematicsGateways.id, parsed.data.gatewayId), eq(telematicsGateways.organizationId, orgId))
          )
          .limit(1);
        if (!gw) return res.status(404).json({ error: 'Selected gateway profile not found' });
        validGatewayId = gw.id;
      }

      const deviceRows = await db
        .select({
          device: telematicsGatewayDevices,
          gatewayPreset: telematicsGateways.providerPreset,
        })
        .from(telematicsGatewayDevices)
        .leftJoin(telematicsGateways, eq(telematicsGatewayDevices.gatewayId, telematicsGateways.id))
        .where(
          and(
            eq(telematicsGatewayDevices.organizationId, orgId),
            eq(telematicsGatewayDevices.isActive, true)
          )
        );

      const requestedIds = parsed.data.deviceIds?.length ? new Set(parsed.data.deviceIds) : null;
      const matchedDevices = deviceRows
        .filter((row) => {
          if (validGatewayId && row.device.gatewayId !== validGatewayId) return false;
          if (requestedIds) return requestedIds.has(row.device.id);
          return inferDeviceVendor(row.device.hardwareModel, row.gatewayPreset) === release.vendor;
        })
        .map((row) => row.device);

      if (matchedDevices.length === 0) {
        return res.status(400).json({
          error: `No active mapped ${release.vendor} gateway devices matched this rollout scope`,
        });
      }

      let scheduledDate: Date | null = null;
      if (parsed.data.scheduledFor) {
        const d = new Date(parsed.data.scheduledFor);
        if (Number.isNaN(d.getTime())) {
          return res.status(400).json({ error: 'Invalid scheduledFor date/time' });
        }
        scheduledDate = d;
      }

      const now = new Date();
      const isFutureScheduled = Boolean(scheduledDate && scheduledDate.getTime() > now.getTime() + 15_000);
      const { canary, fleetBatch } = partitionCanaryDevices(matchedDevices, parsed.data.canaryPct);

      const initialStatus: OtaRolloutStatus = isFutureScheduled ? 'SCHEDULED' : 'CANARY_ACTIVE';
      const [rollout] = await db
        .insert(telematicsOtaRollouts)
        .values({
          organizationId: orgId,
          releaseId: release.id,
          gatewayId: validGatewayId,
          name: parsed.data.name,
          status: initialStatus,
          canaryPct: parsed.data.canaryPct,
          failureThresholdPct: parsed.data.failureThresholdPct,
          scheduledFor: scheduledDate,
          startedAt: isFutureScheduled ? null : now,
          createdByUserId: req.authUser!.id,
        })
        .returning();

      const jobInserts = [
        ...canary.map((dev) => ({
          organizationId: orgId,
          rolloutId: rollout.id,
          deviceId: dev.id,
          vehicleId: dev.vehicleId,
          ring: 'CANARY',
          status: isFutureScheduled ? 'SCHEDULED' : 'QUEUED',
          previousVersion: dev.firmwareVersion || null,
          targetVersion: release.version,
          reportedVersion: dev.firmwareVersion || null,
          commandPayload: buildVendorOtaCommand({
            vendor: release.vendor as OtaVendor,
            externalDeviceId: dev.externalDeviceId,
            version: release.version,
            downloadUrl: release.downloadUrl,
            checksumSha256: release.checksumSha256,
          }),
        })),
        ...fleetBatch.map((dev) => ({
          organizationId: orgId,
          rolloutId: rollout.id,
          deviceId: dev.id,
          vehicleId: dev.vehicleId,
          ring: 'FLEET_BATCH',
          status: 'PENDING_PROMOTION',
          previousVersion: dev.firmwareVersion || null,
          targetVersion: release.version,
          reportedVersion: dev.firmwareVersion || null,
          commandPayload: buildVendorOtaCommand({
            vendor: release.vendor as OtaVendor,
            externalDeviceId: dev.externalDeviceId,
            version: release.version,
            downloadUrl: release.downloadUrl,
            checksumSha256: release.checksumSha256,
          }),
        })),
      ];

      await db.insert(telematicsOtaJobs).values(jobInserts);

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'TELEMATICS_OTA_ROLLOUT_SCHEDULED',
        entityType: 'TELEMATICS_OTA_ROLLOUT',
        entityId: rollout.id,
        newValues: {
          name: rollout.name,
          vendor: release.vendor,
          targetVersion: release.version,
          canaryCount: canary.length,
          fleetBatchCount: fleetBatch.length,
          status: initialStatus,
        },
        ipAddress: req.ip,
      });

      broadcastToOrganization(orgId, {
        type: 'telematics:ota',
        payload: { rolloutId: rollout.id, status: initialStatus },
      });

      res.status(201).json({
        rollout,
        canaryCount: canary.length,
        fleetBatchCount: fleetBatch.length,
      });
    } catch (error) {
      console.error('Create OTA rollout failed:', error);
      res.status(500).json({ error: 'Unable to schedule OTA firmware rollout' });
    }
  }
);

telematicsOtaRouter.post(
  '/telematics/ota/rollouts/:id/promote',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const [rollout] = await db
        .select()
        .from(telematicsOtaRollouts)
        .where(
          and(eq(telematicsOtaRollouts.id, req.params.id), eq(telematicsOtaRollouts.organizationId, orgId))
        )
        .limit(1);

      if (!rollout) return res.status(404).json({ error: 'OTA rollout not found' });
      if (rollout.status === 'AUTO_HALTED' || rollout.status === 'ABORTED') {
        return res.status(400).json({
          error: `Cannot promote rollout in ${rollout.status} state. Retry failed canary jobs or abort.`,
        });
      }

      const now = new Date();
      await db
        .update(telematicsOtaJobs)
        .set({ status: 'QUEUED', updatedAt: now })
        .where(
          and(
            eq(telematicsOtaJobs.organizationId, orgId),
            eq(telematicsOtaJobs.rolloutId, rollout.id),
            inArray(telematicsOtaJobs.status, ['PENDING_PROMOTION', 'SCHEDULED'])
          )
        );

      await db
        .update(telematicsOtaRollouts)
        .set({
          status: 'FLEET_ACTIVE',
          promotedAt: now,
          startedAt: rollout.startedAt || now,
          updatedAt: now,
        })
        .where(eq(telematicsOtaRollouts.id, rollout.id));

      const progress = await reconcileRolloutStatus(orgId, rollout.id);

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'TELEMATICS_OTA_FLEET_PROMOTED',
        entityType: 'TELEMATICS_OTA_ROLLOUT',
        entityId: rollout.id,
        newValues: { name: rollout.name, heldPromoted: true },
        ipAddress: req.ip,
      });

      res.json({ promoted: true, progress });
    } catch (error) {
      console.error('Promote OTA rollout failed:', error);
      res.status(500).json({ error: 'Unable to promote rollout to fleet batch' });
    }
  }
);

const rolloutActionSchema = z.object({
  action: z.enum(['PAUSE', 'RESUME', 'ABORT', 'RETRY_FAILED']),
});

telematicsOtaRouter.post(
  '/telematics/ota/rollouts/:id/action',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (req: AuthRequest, res) => {
    const parsed = rolloutActionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid rollout action' });

    try {
      const orgId = req.orgContext!.organizationId;
      const [rollout] = await db
        .select()
        .from(telematicsOtaRollouts)
        .where(
          and(eq(telematicsOtaRollouts.id, req.params.id), eq(telematicsOtaRollouts.organizationId, orgId))
        )
        .limit(1);
      if (!rollout) return res.status(404).json({ error: 'OTA rollout not found' });

      const now = new Date();
      if (parsed.data.action === 'PAUSE') {
        await db
          .update(telematicsOtaRollouts)
          .set({ status: 'PAUSED', updatedAt: now })
          .where(eq(telematicsOtaRollouts.id, rollout.id));
      } else if (parsed.data.action === 'ABORT') {
        await db
          .update(telematicsOtaJobs)
          .set({ status: 'CANCELLED', updatedAt: now })
          .where(
            and(
              eq(telematicsOtaJobs.organizationId, orgId),
              eq(telematicsOtaJobs.rolloutId, rollout.id),
              inArray(telematicsOtaJobs.status, ['PENDING_PROMOTION', 'SCHEDULED', 'QUEUED', 'DISPATCHED'])
            )
          );
        await db
          .update(telematicsOtaRollouts)
          .set({ status: 'ABORTED', completedAt: now, updatedAt: now })
          .where(eq(telematicsOtaRollouts.id, rollout.id));
      } else if (parsed.data.action === 'RESUME') {
        await db
          .update(telematicsOtaRollouts)
          .set({ status: 'CANARY_ACTIVE', haltedReason: null, updatedAt: now })
          .where(eq(telematicsOtaRollouts.id, rollout.id));
        await reconcileRolloutStatus(orgId, rollout.id);
      } else if (parsed.data.action === 'RETRY_FAILED') {
        await db
          .update(telematicsOtaJobs)
          .set({ status: 'QUEUED', errorMessage: null, updatedAt: now })
          .where(
            and(
              eq(telematicsOtaJobs.organizationId, orgId),
              eq(telematicsOtaJobs.rolloutId, rollout.id),
              eq(telematicsOtaJobs.status, 'FAILED')
            )
          );
        await db
          .update(telematicsOtaRollouts)
          .set({ status: 'CANARY_ACTIVE', haltedReason: null, updatedAt: now })
          .where(eq(telematicsOtaRollouts.id, rollout.id));
        await reconcileRolloutStatus(orgId, rollout.id);
      }

      broadcastToOrganization(orgId, {
        type: 'telematics:ota',
        payload: { rolloutId: rollout.id, action: parsed.data.action },
      });
      res.json({ ok: true, action: parsed.data.action });
    } catch (error) {
      console.error('OTA rollout action failed:', error);
      res.status(500).json({ error: 'Unable to update rollout state' });
    }
  }
);

// --- INTERACTIVE OTA LIFECYCLE SIMULATOR ---
const simulateOtaSchema = z.object({
  mode: z.enum([
    'STEP_CANARY',
    'VERIFY_ALL_CANARY',
    'INJECT_CANARY_FAILURE',
    'STEP_FLEET',
    'VERIFY_ALL_FLEET',
  ]),
  jobId: z.string().uuid().optional(),
});

const SIM_PROGRESSION: Record<string, string> = {
  SCHEDULED: 'QUEUED',
  QUEUED: 'DISPATCHED',
  DISPATCHED: 'DOWNLOADING',
  DOWNLOADING: 'FLASHING',
  FLASHING: 'VERIFIED',
};

telematicsOtaRouter.post(
  '/telematics/ota/rollouts/:id/simulate',
  requireAuth,
  requireOrgContext,
  requirePermission('tracking:write'),
  async (req: AuthRequest, res) => {
    const parsed = simulateOtaSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid OTA simulation mode' });

    try {
      const orgId = req.orgContext!.organizationId;
      const [rollout] = await db
        .select()
        .from(telematicsOtaRollouts)
        .where(
          and(eq(telematicsOtaRollouts.id, req.params.id), eq(telematicsOtaRollouts.organizationId, orgId))
        )
        .limit(1);
      if (!rollout) return res.status(404).json({ error: 'OTA rollout not found' });
      if (rollout.status === 'PAUSED' || rollout.status === 'ABORTED' || rollout.status === 'AUTO_HALTED') {
        return res.status(400).json({ error: `Rollout is ${rollout.status}. Resume or retry failed jobs first.` });
      }

      const jobs = await db
        .select()
        .from(telematicsOtaJobs)
        .where(and(eq(telematicsOtaJobs.organizationId, orgId), eq(telematicsOtaJobs.rolloutId, rollout.id)));

      const now = new Date();
      const targetRing =
        parsed.data.mode === 'STEP_FLEET' || parsed.data.mode === 'VERIFY_ALL_FLEET'
          ? 'FLEET_BATCH'
          : 'CANARY';

      let ringJobs = jobs.filter((j) => j.ring === targetRing);
      if (parsed.data.jobId) {
        ringJobs = ringJobs.filter((j) => j.id === parsed.data.jobId);
      }

      let updatedCount = 0;

      if (parsed.data.mode === 'INJECT_CANARY_FAILURE') {
        const candidate =
          ringJobs.find((j) => j.status !== 'FAILED' && j.status !== 'CANCELLED') || ringJobs[0];
        if (!candidate) {
          return res.status(400).json({ error: 'No canary device job available to fail' });
        }
        await db
          .update(telematicsOtaJobs)
          .set({
            status: 'FAILED',
            attempts: candidate.attempts + 1,
            errorMessage: 'Simulated flash verification failure: SHA-256 block mismatch / battery < 11.8V',
            updatedAt: now,
          })
          .where(eq(telematicsOtaJobs.id, candidate.id));
        updatedCount = 1;
      } else if (parsed.data.mode === 'VERIFY_ALL_CANARY' || parsed.data.mode === 'VERIFY_ALL_FLEET') {
        for (const job of ringJobs) {
          if (job.status === 'PENDING_PROMOTION' || job.status === 'VERIFIED' || job.status === 'CANCELLED') {
            continue;
          }
          await db
            .update(telematicsOtaJobs)
            .set({
              status: 'VERIFIED',
              attempts: Math.max(1, job.attempts),
              dispatchedAt: job.dispatchedAt || now,
              reportedVersion: job.targetVersion,
              verifiedAt: now,
              errorMessage: null,
              updatedAt: now,
            })
            .where(eq(telematicsOtaJobs.id, job.id));

          await db
            .update(telematicsGatewayDevices)
            .set({ firmwareVersion: job.targetVersion, lastSeenAt: now, updatedAt: now })
            .where(eq(telematicsGatewayDevices.id, job.deviceId));
          updatedCount += 1;
        }
      } else {
        // Step active jobs one state forward
        for (const job of ringJobs) {
          const nextState = SIM_PROGRESSION[job.status];
          if (!nextState) continue;
          const isVerified = nextState === 'VERIFIED';
          await db
            .update(telematicsOtaJobs)
            .set({
              status: nextState,
              attempts: nextState === 'DISPATCHED' ? job.attempts + 1 : job.attempts,
              dispatchedAt: nextState === 'DISPATCHED' ? now : job.dispatchedAt,
              reportedVersion: isVerified ? job.targetVersion : job.reportedVersion,
              verifiedAt: isVerified ? now : job.verifiedAt,
              updatedAt: now,
            })
            .where(eq(telematicsOtaJobs.id, job.id));

          if (isVerified) {
            await db
              .update(telematicsGatewayDevices)
              .set({ firmwareVersion: job.targetVersion, lastSeenAt: now, updatedAt: now })
              .where(eq(telematicsGatewayDevices.id, job.deviceId));
          }
          updatedCount += 1;
        }
      }

      const progress = await reconcileRolloutStatus(orgId, rollout.id);
      res.json({ updatedCount, progress });
    } catch (error) {
      console.error('OTA simulate failed:', error);
      res.status(500).json({ error: 'Unable to simulate OTA rollout step' });
    }
  }
);

// --- BATCH VERSION VERIFICATION AUDIT ---
const verifyBatchSchema = z.object({
  vendor: otaVendorEnum.optional(),
  targetReleaseId: z.string().uuid().optional(),
  deviceIds: z.array(z.string().uuid()).max(200).optional(),
  simulateCheckIn: z.boolean().default(true),
});

telematicsOtaRouter.post(
  '/telematics/ota/verify-batch',
  requireAuth,
  requireOrgContext,
  requirePermission('tracking:write'),
  async (req: AuthRequest, res) => {
    const parsed = verifyBatchSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid batch version verification payload' });

    try {
      const orgId = req.orgContext!.organizationId;
      const [deviceRows, releases] = await Promise.all([
        db
          .select({
            device: telematicsGatewayDevices,
            vehicleReg: vehicles.registrationNumber,
            gatewayPreset: telematicsGateways.providerPreset,
          })
          .from(telematicsGatewayDevices)
          .innerJoin(vehicles, eq(telematicsGatewayDevices.vehicleId, vehicles.id))
          .leftJoin(telematicsGateways, eq(telematicsGatewayDevices.gatewayId, telematicsGateways.id))
          .where(
            and(
              eq(telematicsGatewayDevices.organizationId, orgId),
              eq(telematicsGatewayDevices.isActive, true)
            )
          ),
        db
          .select()
          .from(telematicsFirmwareReleases)
          .where(eq(telematicsFirmwareReleases.organizationId, orgId))
          .orderBy(desc(telematicsFirmwareReleases.createdAt)),
      ]);

      const selectedRelease = parsed.data.targetReleaseId
        ? releases.find((r) => r.id === parsed.data.targetReleaseId)
        : undefined;
      const filterIds = parsed.data.deviceIds?.length ? new Set(parsed.data.deviceIds) : null;

      const now = new Date();
      const results = [];

      for (const row of deviceRows) {
        if (filterIds && !filterIds.has(row.device.id)) continue;
        const vendor = inferDeviceVendor(row.device.hardwareModel, row.gatewayPreset);
        if (parsed.data.vendor && vendor !== parsed.data.vendor) continue;
        if (selectedRelease && vendor !== selectedRelease.vendor) continue;

        const targetRel =
          selectedRelease ||
          releases.find((r) => r.vendor === vendor && r.isRecommended) ||
          releases.find((r) => r.vendor === vendor);

        if (parsed.data.simulateCheckIn) {
          await db
            .update(telematicsGatewayDevices)
            .set({ lastSeenAt: now, updatedAt: now })
            .where(eq(telematicsGatewayDevices.id, row.device.id));
        }

        results.push({
          deviceId: row.device.id,
          externalDeviceId: row.device.externalDeviceId,
          vehicleReg: row.vehicleReg,
          vendor,
          reportedVersion: row.device.firmwareVersion || null,
          targetVersion: targetRel?.version || null,
          drift: compareVersionDrift(row.device.firmwareVersion, targetRel?.version),
          commandQueued: vendor
            ? buildVendorVersionCheckCommand(vendor, row.device.externalDeviceId)
            : 'getver',
          checkedAt: now.toISOString(),
        });
      }

      broadcastToOrganization(orgId, {
        type: 'telematics:ota',
        payload: { batchVerifiedCount: results.length },
      });

      res.json({
        checkedCount: results.length,
        upToDateCount: results.filter((r) => r.drift === 'UP_TO_DATE').length,
        outdatedCount: results.filter((r) => r.drift === 'OUTDATED').length,
        unknownCount: results.filter((r) => r.drift === 'UNKNOWN').length,
        results,
      });
    } catch (error) {
      console.error('Batch version verification failed:', error);
      res.status(500).json({ error: 'Unable to run batch version verification' });
    }
  }
);
