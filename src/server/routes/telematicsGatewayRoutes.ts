import crypto from 'node:crypto';
import type express from 'express';
import { Router } from 'express';
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  organizations,
  telematicsGatewayDeliveries,
  telematicsGatewayDevices,
  telematicsGateways,
  tripLocations,
  vehicles,
} from '../../db/schema.ts';
import { type AuthRequest, requireAuth, requireOrgContext, requirePermission } from '../auth.ts';
import { recordAuditLog } from '../audit.ts';
import { evaluateVehicleGeofences } from '../geofenceService.ts';
import { broadcastToOrganization } from '../ws.ts';
import {
  computeWebhookHmacSignature,
  generateGatewayBearerToken,
  generateHmacSecret,
  hashGatewayToken,
  verifyWebhookHmacSignature,
} from '../telematicsCrypto.ts';
import {
  adaptIncomingProviderPayload,
  isIpAllowedByAllowlist,
  isValidIpv4OrCidr,
  normalizeGatewaySlug,
  normalizeIpAddress,
  type GatewayProviderPreset,
} from '../../shared/telematicsGateways.ts';
import { ingestTelemetryForVehicle } from './telematicsRoutes.ts';
import { ensureDemoOtaSeeded, processDeviceFirmwareCheckIn } from '../telematicsOtaService.ts';
import { getActiveCanPidMappingsForOrg } from '../telematicsPidService.ts';

export const telematicsGatewayRouter = Router();

const providerPresetEnum = z.enum(['GENERIC', 'TELTONIKA', 'QUECLINK', 'CALAMP']);
const gatewayStatusEnum = z.enum(['ACTIVE', 'PAUSED']);

function serializeGateway(g: typeof telematicsGateways.$inferSelect) {
  return {
    id: g.id,
    organizationId: g.organizationId,
    name: g.name,
    slug: g.slug,
    providerPreset: g.providerPreset as GatewayProviderPreset,
    description: g.description,
    tokenPrefix: g.tokenPrefix,
    hmacEnabled: g.hmacEnabled,
    hmacSecretPrefix: g.hmacSecretPrefix,
    ipAllowlist: g.ipAllowlist || [],
    status: g.status as 'ACTIVE' | 'PAUSED',
    lastDeliveryAt: g.lastDeliveryAt,
    deliveryCount: g.deliveryCount,
    endpointPath: `/api/v1/telematics/gateway/${g.slug}`,
    createdAt: g.createdAt,
    updatedAt: g.updatedAt,
  };
}

function summarizePayload(body: unknown): string {
  try {
    const str = typeof body === 'string' ? body : JSON.stringify(body);
    return (str || '').slice(0, 280);
  } catch {
    return '';
  }
}

async function recordGatewayDelivery(params: {
  organizationId: string;
  gateway?: typeof telematicsGateways.$inferSelect | null;
  endpointPath: string;
  httpStatus: number;
  outcome: string;
  sourceIp?: string | null;
  externalDeviceId?: string | null;
  vehicleId?: string | null;
  vehicleReg?: string | null;
  framesIngested?: number;
  alertsTriggered?: number;
  latencyMs: number;
  isTest?: boolean;
  errorMessage?: string | null;
  payloadSummary?: string | null;
}) {
  const [delivery] = await db
    .insert(telematicsGatewayDeliveries)
    .values({
      organizationId: params.organizationId,
      gatewayId: params.gateway?.id ?? null,
      gatewayName: params.gateway?.name ?? 'Legacy Organization Gateway',
      gatewaySlug: params.gateway?.slug ?? null,
      endpointPath: params.endpointPath,
      httpStatus: params.httpStatus,
      outcome: params.outcome,
      sourceIp: params.sourceIp || null,
      externalDeviceId: params.externalDeviceId || null,
      vehicleId: params.vehicleId || null,
      vehicleReg: params.vehicleReg || null,
      framesIngested: params.framesIngested ?? 0,
      alertsTriggered: params.alertsTriggered ?? 0,
      latencyMs: Math.max(0, Math.round(params.latencyMs)),
      isTest: Boolean(params.isTest),
      errorMessage: params.errorMessage || null,
      payloadSummary: params.payloadSummary || null,
    })
    .returning();

  broadcastToOrganization(params.organizationId, {
    type: 'telematics:delivery',
    payload: delivery,
  });

  return delivery;
}

async function resolveVehicleForGatewayFrame(
  orgId: string,
  frame: ReturnType<typeof adaptIncomingProviderPayload>[number]
): Promise<typeof vehicles.$inferSelect | undefined> {
  if (frame.externalDeviceId) {
    const [mapping] = await db
      .select()
      .from(telematicsGatewayDevices)
      .where(
        and(
          eq(telematicsGatewayDevices.organizationId, orgId),
          eq(telematicsGatewayDevices.externalDeviceId, frame.externalDeviceId),
          eq(telematicsGatewayDevices.isActive, true)
        )
      )
      .limit(1);

    if (mapping) {
      const [veh] = await db
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.organizationId, orgId), eq(vehicles.id, mapping.vehicleId)))
        .limit(1);
      if (veh) {
        await db
          .update(telematicsGatewayDevices)
          .set({ lastSeenAt: new Date(), updatedAt: new Date() })
          .where(eq(telematicsGatewayDevices.id, mapping.id));
        return veh;
      }
    }
  }

  if (frame.vehicleId && z.string().uuid().safeParse(frame.vehicleId).success) {
    const [veh] = await db
      .select()
      .from(vehicles)
      .where(and(eq(vehicles.organizationId, orgId), eq(vehicles.id, frame.vehicleId)))
      .limit(1);
    if (veh) return veh;
  }

  if (frame.registrationNumber) {
    const [veh] = await db
      .select()
      .from(vehicles)
      .where(
        and(
          eq(vehicles.organizationId, orgId),
          eq(vehicles.registrationNumber, frame.registrationNumber.trim().toUpperCase())
        )
      )
      .limit(1);
    if (veh) return veh;
  }

  if (frame.chassisNumber) {
    const [veh] = await db
      .select()
      .from(vehicles)
      .where(and(eq(vehicles.organizationId, orgId), eq(vehicles.chassisNumber, frame.chassisNumber.trim())))
      .limit(1);
    if (veh) return veh;
  }

  return undefined;
}

async function processAuthenticatedGatewayIngest(params: {
  orgId: string;
  gateway: typeof telematicsGateways.$inferSelect | null;
  endpointPath: string;
  body: unknown;
  rawBody: Buffer | string;
  signatureHeader?: string;
  clientIp: string;
  isTest?: boolean;
  startTimeMs: number;
}) {
  const { orgId, gateway, endpointPath, body, rawBody, signatureHeader, clientIp, isTest, startTimeMs } = params;
  const payloadSummary = summarizePayload(body);

  if (gateway) {
    if (gateway.status !== 'ACTIVE') {
      const delivery = await recordGatewayDelivery({
        organizationId: orgId,
        gateway,
        endpointPath,
        httpStatus: 403,
        outcome: 'PAUSED',
        sourceIp: clientIp,
        latencyMs: Date.now() - startTimeMs,
        isTest,
        errorMessage: 'Gateway profile is paused. Resume the gateway before sending frames.',
        payloadSummary,
      });
      return { status: 403, body: { error: 'Gateway profile is paused' }, delivery };
    }

    if (!isIpAllowedByAllowlist(clientIp, gateway.ipAllowlist)) {
      const delivery = await recordGatewayDelivery({
        organizationId: orgId,
        gateway,
        endpointPath,
        httpStatus: 403,
        outcome: 'IP_BLOCKED',
        sourceIp: clientIp,
        latencyMs: Date.now() - startTimeMs,
        isTest,
        errorMessage: `Source IP ${clientIp || 'unknown'} is not permitted by gateway IP allowlist`,
        payloadSummary,
      });
      return { status: 403, body: { error: 'Forbidden: Source IP not in gateway allowlist' }, delivery };
    }

    if (gateway.hmacEnabled) {
      if (!gateway.hmacSecret || !verifyWebhookHmacSignature(gateway.hmacSecret, rawBody, signatureHeader)) {
        const delivery = await recordGatewayDelivery({
          organizationId: orgId,
          gateway,
          endpointPath,
          httpStatus: 401,
          outcome: 'HMAC_FAILED',
          sourceIp: clientIp,
          latencyMs: Date.now() - startTimeMs,
          isTest,
          errorMessage: 'Missing or invalid x-telematics-signature HMAC-SHA256 header',
          payloadSummary,
        });
        return { status: 401, body: { error: 'Unauthorized: Invalid webhook HMAC signature' }, delivery };
      }
    }
  }

  const adaptedFrames = adaptIncomingProviderPayload(
    body,
    gateway?.providerPreset as GatewayProviderPreset | undefined
  );

  if (adaptedFrames.length === 0) {
    const delivery = await recordGatewayDelivery({
      organizationId: orgId,
      gateway,
      endpointPath,
      httpStatus: 400,
      outcome: 'INVALID_PAYLOAD',
      sourceIp: clientIp,
      latencyMs: Date.now() - startTimeMs,
      isTest,
      errorMessage: 'Payload could not be parsed into OBD-II telemetry frames',
      payloadSummary,
    });
    return { status: 400, body: { error: 'Invalid gateway telemetry payload' }, delivery };
  }

  const activeCanRules = await getActiveCanPidMappingsForOrg(orgId);
  const ingestedSamples: unknown[] = [];
  const createdAlerts: unknown[] = [];
  let firstVehicle: typeof vehicles.$inferSelect | undefined;
  const firstExternalId = adaptedFrames.find((f) => f.externalDeviceId)?.externalDeviceId || null;
  let lastOtaCheckIn: Awaited<ReturnType<typeof processDeviceFirmwareCheckIn>> = null;

  for (const frame of adaptedFrames.slice(0, 100)) {
    const veh = await resolveVehicleForGatewayFrame(orgId, frame);
    if (!veh) continue;
    if (!firstVehicle) firstVehicle = veh;

    const result = await ingestTelemetryForVehicle({
      orgId,
      veh,
      input: {
        ...frame,
        source: 'HARDWARE_CAN',
      },
      customRules: activeCanRules,
    });
    ingestedSamples.push(result.sample);
    createdAlerts.push(...result.createdAlerts);

    if (frame.lat !== undefined && frame.lng !== undefined) {
      await db.insert(tripLocations).values({
        organizationId: orgId,
        vehicleId: veh.id,
        tripId: frame.tripId ?? null,
        lat: frame.lat.toFixed(6),
        lng: frame.lng.toFixed(6),
        speedKmh: (frame.speedKmh ?? 0).toFixed(2),
        heading: frame.heading ?? 0,
        source: 'HARDWARE_GPS',
      });

      await db
        .update(vehicles)
        .set({
          lastLat: frame.lat.toFixed(6),
          lastLng: frame.lng.toFixed(6),
          lastLocationSource: 'HARDWARE_GPS',
          lastLocationAt: new Date(),
        })
        .where(eq(vehicles.id, veh.id));

      const geofenceEvents = await evaluateVehicleGeofences({
        organizationId: orgId,
        vehicleId: veh.id,
        registrationNumber: veh.registrationNumber,
        prevLat: veh.lastLat,
        prevLng: veh.lastLng,
        currLat: frame.lat,
        currLng: frame.lng,
        source: 'HARDWARE_GPS',
      });

      broadcastToOrganization(orgId, {
        type: 'location:updated',
        payload: {
          vehicleId: veh.id,
          registrationNumber: veh.registrationNumber,
          lat: frame.lat,
          lng: frame.lng,
          speedKmh: frame.speedKmh ?? 0,
          source: 'HARDWARE_GPS',
          recordedAt: new Date().toISOString(),
          geofenceEvents,
        },
      });
    }

    const otaCheckIn = await processDeviceFirmwareCheckIn({
      orgId,
      externalDeviceId: frame.externalDeviceId,
      vehicleId: veh.id,
      firmwareVersion: frame.firmwareVersion,
      otaStatus: frame.otaStatus,
      otaError: frame.otaError,
    });
    if (otaCheckIn) {
      lastOtaCheckIn = otaCheckIn;
    }
  }

  if (ingestedSamples.length === 0) {
    const delivery = await recordGatewayDelivery({
      organizationId: orgId,
      gateway,
      endpointPath,
      httpStatus: 404,
      outcome: 'UNMAPPED_DEVICE',
      sourceIp: clientIp,
      externalDeviceId: firstExternalId,
      latencyMs: Date.now() - startTimeMs,
      isTest,
      errorMessage: firstExternalId
        ? `No active device mapping or vehicle matched identifier "${firstExternalId}"`
        : 'No vehicle matched deviceId, registrationNumber, chassisNumber, or vehicleId',
      payloadSummary,
    });
    return { status: 404, body: { error: 'No matching vehicle or device mapping found' }, delivery };
  }

  if (gateway) {
    await db
      .update(telematicsGateways)
      .set({
        lastDeliveryAt: new Date(),
        deliveryCount: sql`${telematicsGateways.deliveryCount} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(telematicsGateways.id, gateway.id));
  }

  const delivery = await recordGatewayDelivery({
    organizationId: orgId,
    gateway,
    endpointPath,
    httpStatus: 201,
    outcome: 'ACCEPTED',
    sourceIp: clientIp,
    externalDeviceId: firstExternalId,
    vehicleId: firstVehicle?.id || null,
    vehicleReg: firstVehicle?.registrationNumber || null,
    framesIngested: ingestedSamples.length,
    alertsTriggered: createdAlerts.length,
    latencyMs: Date.now() - startTimeMs,
    isTest,
    payloadSummary,
  });

  return {
    status: 201,
    body: {
      organizationId: orgId,
      gatewayId: gateway?.id || null,
      gatewaySlug: gateway?.slug || null,
      matchedVehicleReg: firstVehicle?.registrationNumber || null,
      ingestedCount: ingestedSamples.length,
      alertsCreatedCount: createdAlerts.length,
      otaCheckIn: lastOtaCheckIn,
    },
    delivery,
  };
}

// --- PUBLIC WEBHOOK INGESTION (SHARED & NAMED GATEWAY ROUTES) ---
async function handlePublicGatewayWebhook(
  req: express.Request & { rawBody?: Buffer },
  res: express.Response
) {
  const startTimeMs = Date.now();
  const gatewaySlug = req.params.gatewaySlug ? String(req.params.gatewaySlug).trim().toLowerCase() : null;
  const endpointPath = gatewaySlug
    ? `/api/v1/telematics/gateway/${gatewaySlug}`
    : '/api/v1/telematics/gateway';
  const clientIp = normalizeIpAddress(req.ip);

  const headerToken = String(req.headers['x-telematics-token'] || '').trim();
  const authHeader = String(req.headers.authorization || '').trim();
  const rawToken =
    headerToken || (authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '');

  if (!rawToken || rawToken.length < 16) {
    return res.status(401).json({ error: 'Unauthorized: Missing or invalid telematics gateway token' });
  }

  try {
    const tokenHash = hashGatewayToken(rawToken);
    const rawBody: Buffer | string = req.rawBody ?? JSON.stringify(req.body ?? {});
    const sigHeader = req.headers['x-telematics-signature']
      ? String(req.headers['x-telematics-signature'])
      : undefined;

    // 1. Check multi-gateway table first
    const [gw] = await db
      .select()
      .from(telematicsGateways)
      .where(eq(telematicsGateways.tokenHash, tokenHash))
      .limit(1);

    if (gw) {
      const expectedBuf = Buffer.from(gw.tokenHash, 'hex');
      const actualBuf = Buffer.from(tokenHash, 'hex');
      if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
        return res.status(401).json({ error: 'Unauthorized: Gateway token mismatch' });
      }

      if (gatewaySlug && gw.slug !== gatewaySlug) {
        await recordGatewayDelivery({
          organizationId: gw.organizationId,
          gateway: gw,
          endpointPath,
          httpStatus: 401,
          outcome: 'AUTH_FAILED',
          sourceIp: clientIp,
          latencyMs: Date.now() - startTimeMs,
          errorMessage: `Token belongs to "${gw.slug}", not "${gatewaySlug}"`,
          payloadSummary: summarizePayload(req.body),
        });
        return res.status(401).json({ error: 'Unauthorized: Token does not match gateway route' });
      }

      const result = await processAuthenticatedGatewayIngest({
        orgId: gw.organizationId,
        gateway: gw,
        endpointPath,
        body: req.body,
        rawBody,
        signatureHeader: sigHeader,
        clientIp,
        startTimeMs,
      });
      return res.status(result.status).json(result.body);
    }

    // 2. Fallback to legacy organization-level gateway token (only on shared /gateway route)
    if (!gatewaySlug) {
      const [org] = await db
        .select()
        .from(organizations)
        .where(eq(organizations.telematicsGatewayTokenHash, tokenHash))
        .limit(1);

      if (org && org.telematicsGatewayTokenHash) {
        const expectedBuf = Buffer.from(org.telematicsGatewayTokenHash, 'hex');
        const actualBuf = Buffer.from(tokenHash, 'hex');
        if (expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf)) {
          const result = await processAuthenticatedGatewayIngest({
            orgId: org.id,
            gateway: null,
            endpointPath,
            body: req.body,
            rawBody,
            clientIp,
            startTimeMs,
          });
          return res.status(result.status).json(result.body);
        }
      }
    }

    return res.status(401).json({ error: 'Unauthorized: Unrecognized telematics gateway token' });
  } catch (error) {
    console.error('Telematics gateway webhook error:', error);
    return res.status(500).json({ error: 'Unable to process hardware gateway telemetry' });
  }
}

telematicsGatewayRouter.post('/telematics/gateway', handlePublicGatewayWebhook);
telematicsGatewayRouter.post('/telematics/gateway/:gatewaySlug', handlePublicGatewayWebhook);

// --- LEGACY GATEWAY CONFIG COMPATIBILITY ---
telematicsGatewayRouter.get(
  '/telematics/gateway-config',
  requireAuth,
  requireOrgContext,
  requirePermission('tracking:read'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const [org] = await db
        .select({
          id: organizations.id,
          prefix: organizations.telematicsGatewayPrefix,
          hasToken: organizations.telematicsGatewayTokenHash,
        })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1);

      res.json({
        configured: Boolean(org?.hasToken),
        tokenPrefix: org?.prefix || null,
        endpointPath: '/api/v1/telematics/gateway',
      });
    } catch (error) {
      console.error('Get gateway config failed:', error);
      res.status(500).json({ error: 'Unable to load gateway configuration' });
    }
  }
);

telematicsGatewayRouter.post(
  '/telematics/gateway-config/rotate',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const { token, tokenHash, tokenPrefix } = generateGatewayBearerToken();

      await db
        .update(organizations)
        .set({
          telematicsGatewayTokenHash: tokenHash,
          telematicsGatewayPrefix: tokenPrefix,
          updatedAt: new Date(),
        })
        .where(eq(organizations.id, orgId));

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'TELEMATICS_GATEWAY_TOKEN_ROTATED',
        entityType: 'ORGANIZATION',
        entityId: orgId,
        newValues: { tokenPrefix },
        ipAddress: req.ip,
      });

      res.json({
        token,
        tokenPrefix,
        endpointPath: '/api/v1/telematics/gateway',
      });
    } catch (error) {
      console.error('Rotate gateway token failed:', error);
      res.status(500).json({ error: 'Unable to rotate telematics gateway token' });
    }
  }
);

// --- MULTI-GATEWAY CONSOLE MANAGEMENT ENDPOINTS ---
telematicsGatewayRouter.get(
  '/telematics/gateways',
  requireAuth,
  requireOrgContext,
  requirePermission('tracking:read'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      await ensureDemoOtaSeeded(orgId);
      const [gatewayRows, deviceRows, deliveryRows, legacyOrgRows, fleetVehicles] = await Promise.all([
        db
          .select()
          .from(telematicsGateways)
          .where(eq(telematicsGateways.organizationId, orgId))
          .orderBy(desc(telematicsGateways.createdAt)),
        db
          .select({
            device: telematicsGatewayDevices,
            vehicleReg: vehicles.registrationNumber,
            vehicleMake: vehicles.make,
            vehicleModel: vehicles.model,
            gatewayName: telematicsGateways.name,
            gatewaySlug: telematicsGateways.slug,
          })
          .from(telematicsGatewayDevices)
          .innerJoin(vehicles, eq(telematicsGatewayDevices.vehicleId, vehicles.id))
          .leftJoin(telematicsGateways, eq(telematicsGatewayDevices.gatewayId, telematicsGateways.id))
          .where(eq(telematicsGatewayDevices.organizationId, orgId))
          .orderBy(desc(telematicsGatewayDevices.createdAt)),
        db
          .select()
          .from(telematicsGatewayDeliveries)
          .where(eq(telematicsGatewayDeliveries.organizationId, orgId))
          .orderBy(desc(telematicsGatewayDeliveries.createdAt))
          .limit(80),
        db
          .select({
            prefix: organizations.telematicsGatewayPrefix,
            hasToken: organizations.telematicsGatewayTokenHash,
          })
          .from(organizations)
          .where(eq(organizations.id, orgId))
          .limit(1),
        db
          .select({
            id: vehicles.id,
            registrationNumber: vehicles.registrationNumber,
            make: vehicles.make,
            model: vehicles.model,
            status: vehicles.status,
          })
          .from(vehicles)
          .where(and(eq(vehicles.organizationId, orgId), eq(vehicles.isArchived, false)))
          .orderBy(vehicles.registrationNumber),
      ]);

      res.json({
        gateways: gatewayRows.map(serializeGateway),
        devices: deviceRows.map((row) => ({
          ...row.device,
          vehicleReg: row.vehicleReg,
          vehicleLabel: `${row.vehicleMake} ${row.vehicleModel}`,
          gatewayName: row.gatewayName,
          gatewaySlug: row.gatewaySlug,
        })),
        deliveries: deliveryRows,
        vehicles: fleetVehicles,
        legacyGateway: {
          configured: Boolean(legacyOrgRows[0]?.hasToken),
          tokenPrefix: legacyOrgRows[0]?.prefix || null,
          endpointPath: '/api/v1/telematics/gateway',
        },
      });
    } catch (error) {
      console.error('List telematics gateways failed:', error);
      res.status(500).json({ error: 'Unable to load telematics gateways' });
    }
  }
);

const createGatewaySchema = z.object({
  name: z.string().trim().min(2, 'Gateway name must be at least 2 characters').max(80),
  slug: z.string().trim().min(3).max(48).optional(),
  providerPreset: providerPresetEnum.default('GENERIC'),
  description: z.string().trim().max(240).optional(),
  hmacEnabled: z.boolean().default(false),
  ipAllowlist: z.array(z.string().trim()).max(32).default([]),
});

telematicsGatewayRouter.post(
  '/telematics/gateways',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (req: AuthRequest, res) => {
    const parsed = createGatewaySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid gateway configuration', details: parsed.error.flatten() });
    }

    const invalidIps = parsed.data.ipAllowlist.filter((entry) => !isValidIpv4OrCidr(entry));
    if (invalidIps.length > 0) {
      return res.status(400).json({ error: `Invalid IPv4 or CIDR entries: ${invalidIps.join(', ')}` });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      let slug = normalizeGatewaySlug(parsed.data.slug || parsed.data.name);

      const [existingSlug] = await db
        .select({ id: telematicsGateways.id })
        .from(telematicsGateways)
        .where(and(eq(telematicsGateways.organizationId, orgId), eq(telematicsGateways.slug, slug)))
        .limit(1);
      if (existingSlug) {
        slug = `${slug.slice(0, 42)}-${crypto.randomBytes(2).toString('hex')}`;
      }

      const { token, tokenHash, tokenPrefix } = generateGatewayBearerToken();
      const hmacData = parsed.data.hmacEnabled ? generateHmacSecret() : null;

      const [created] = await db
        .insert(telematicsGateways)
        .values({
          organizationId: orgId,
          name: parsed.data.name,
          slug,
          providerPreset: parsed.data.providerPreset,
          description: parsed.data.description || null,
          tokenHash,
          tokenPrefix,
          hmacEnabled: parsed.data.hmacEnabled,
          hmacSecret: hmacData?.secret || null,
          hmacSecretPrefix: hmacData?.secretPrefix || null,
          ipAllowlist: Array.from(new Set(parsed.data.ipAllowlist)),
          status: 'ACTIVE',
          createdByUserId: req.authUser!.id,
        })
        .returning();

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'TELEMATICS_GATEWAY_CREATED',
        entityType: 'TELEMATICS_GATEWAY',
        entityId: created.id,
        newValues: {
          name: created.name,
          slug: created.slug,
          providerPreset: created.providerPreset,
          hmacEnabled: created.hmacEnabled,
          ipAllowlist: created.ipAllowlist,
        },
        ipAddress: req.ip,
      });

      res.status(201).json({
        gateway: serializeGateway(created),
        token,
        hmacSecret: hmacData?.secret || null,
      });
    } catch (error) {
      console.error('Create telematics gateway failed:', error);
      res.status(500).json({ error: 'Unable to create gateway profile' });
    }
  }
);

const updateGatewaySchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  providerPreset: providerPresetEnum.optional(),
  description: z.string().trim().max(240).nullable().optional(),
  hmacEnabled: z.boolean().optional(),
  ipAllowlist: z.array(z.string().trim()).max(32).optional(),
  status: gatewayStatusEnum.optional(),
});

telematicsGatewayRouter.patch(
  '/telematics/gateways/:id',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (req: AuthRequest, res) => {
    const parsed = updateGatewaySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid gateway update payload', details: parsed.error.flatten() });
    }

    if (parsed.data.ipAllowlist) {
      const invalidIps = parsed.data.ipAllowlist.filter((entry) => !isValidIpv4OrCidr(entry));
      if (invalidIps.length > 0) {
        return res.status(400).json({ error: `Invalid IPv4 or CIDR entries: ${invalidIps.join(', ')}` });
      }
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const [existing] = await db
        .select()
        .from(telematicsGateways)
        .where(and(eq(telematicsGateways.id, req.params.id), eq(telematicsGateways.organizationId, orgId)))
        .limit(1);

      if (!existing) return res.status(404).json({ error: 'Gateway profile not found' });

      let newlyGeneratedHmacSecret: string | null = null;
      let nextHmacSecret = existing.hmacSecret;
      let nextHmacPrefix = existing.hmacSecretPrefix;

      if (parsed.data.hmacEnabled === true && !existing.hmacSecret) {
        const gen = generateHmacSecret();
        nextHmacSecret = gen.secret;
        nextHmacPrefix = gen.secretPrefix;
        newlyGeneratedHmacSecret = gen.secret;
      }

      const [updated] = await db
        .update(telematicsGateways)
        .set({
          ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
          ...(parsed.data.providerPreset !== undefined ? { providerPreset: parsed.data.providerPreset } : {}),
          ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
          ...(parsed.data.hmacEnabled !== undefined ? { hmacEnabled: parsed.data.hmacEnabled } : {}),
          ...(parsed.data.ipAllowlist !== undefined
            ? { ipAllowlist: Array.from(new Set(parsed.data.ipAllowlist)) }
            : {}),
          ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
          hmacSecret: nextHmacSecret,
          hmacSecretPrefix: nextHmacPrefix,
          updatedAt: new Date(),
        })
        .where(and(eq(telematicsGateways.id, existing.id), eq(telematicsGateways.organizationId, orgId)))
        .returning();

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'TELEMATICS_GATEWAY_UPDATED',
        entityType: 'TELEMATICS_GATEWAY',
        entityId: updated.id,
        previousValues: {
          status: existing.status,
          hmacEnabled: existing.hmacEnabled,
          ipAllowlist: existing.ipAllowlist,
        },
        newValues: {
          status: updated.status,
          hmacEnabled: updated.hmacEnabled,
          ipAllowlist: updated.ipAllowlist,
        },
        ipAddress: req.ip,
      });

      res.json({
        gateway: serializeGateway(updated),
        hmacSecret: newlyGeneratedHmacSecret,
      });
    } catch (error) {
      console.error('Update telematics gateway failed:', error);
      res.status(500).json({ error: 'Unable to update gateway profile' });
    }
  }
);

telematicsGatewayRouter.post(
  '/telematics/gateways/:id/rotate-token',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const [existing] = await db
        .select()
        .from(telematicsGateways)
        .where(and(eq(telematicsGateways.id, req.params.id), eq(telematicsGateways.organizationId, orgId)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Gateway profile not found' });

      const { token, tokenHash, tokenPrefix } = generateGatewayBearerToken();
      const [updated] = await db
        .update(telematicsGateways)
        .set({ tokenHash, tokenPrefix, updatedAt: new Date() })
        .where(and(eq(telematicsGateways.id, existing.id), eq(telematicsGateways.organizationId, orgId)))
        .returning();

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'TELEMATICS_GATEWAY_TOKEN_ROTATED',
        entityType: 'TELEMATICS_GATEWAY',
        entityId: updated.id,
        newValues: { slug: updated.slug, tokenPrefix },
        ipAddress: req.ip,
      });

      res.json({ gateway: serializeGateway(updated), token });
    } catch (error) {
      console.error('Rotate named gateway token failed:', error);
      res.status(500).json({ error: 'Unable to rotate gateway token' });
    }
  }
);

telematicsGatewayRouter.post(
  '/telematics/gateways/:id/rotate-hmac',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const [existing] = await db
        .select()
        .from(telematicsGateways)
        .where(and(eq(telematicsGateways.id, req.params.id), eq(telematicsGateways.organizationId, orgId)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Gateway profile not found' });

      const { secret, secretPrefix } = generateHmacSecret();
      const [updated] = await db
        .update(telematicsGateways)
        .set({
          hmacEnabled: true,
          hmacSecret: secret,
          hmacSecretPrefix: secretPrefix,
          updatedAt: new Date(),
        })
        .where(and(eq(telematicsGateways.id, existing.id), eq(telematicsGateways.organizationId, orgId)))
        .returning();

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'TELEMATICS_GATEWAY_HMAC_ROTATED',
        entityType: 'TELEMATICS_GATEWAY',
        entityId: updated.id,
        newValues: { slug: updated.slug, hmacSecretPrefix: secretPrefix },
        ipAddress: req.ip,
      });

      res.json({ gateway: serializeGateway(updated), hmacSecret: secret });
    } catch (error) {
      console.error('Rotate HMAC secret failed:', error);
      res.status(500).json({ error: 'Unable to rotate HMAC signing secret' });
    }
  }
);

telematicsGatewayRouter.delete(
  '/telematics/gateways/:id',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const [existing] = await db
        .select()
        .from(telematicsGateways)
        .where(and(eq(telematicsGateways.id, req.params.id), eq(telematicsGateways.organizationId, orgId)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Gateway profile not found' });

      await db
        .delete(telematicsGateways)
        .where(and(eq(telematicsGateways.id, existing.id), eq(telematicsGateways.organizationId, orgId)));

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'TELEMATICS_GATEWAY_REVOKED',
        entityType: 'TELEMATICS_GATEWAY',
        entityId: existing.id,
        previousValues: { name: existing.name, slug: existing.slug },
        ipAddress: req.ip,
      });

      res.json({ deleted: true, id: existing.id });
    } catch (error) {
      console.error('Delete telematics gateway failed:', error);
      res.status(500).json({ error: 'Unable to revoke gateway profile' });
    }
  }
);

// --- DEVICE ID / IMEI TO VEHICLE MAPPING ---
const mapDeviceSchema = z.object({
  externalDeviceId: z.string().trim().min(3, 'Enter IMEI or hardware device ID').max(80),
  vehicleId: z.string().uuid('Select a valid vehicle'),
  gatewayId: z.string().uuid().optional().nullable(),
  hardwareModel: z.string().trim().max(80).optional(),
  firmwareVersion: z.string().trim().max(40).optional(),
});

telematicsGatewayRouter.post(
  '/telematics/gateways/devices',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (req: AuthRequest, res) => {
    const parsed = mapDeviceSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid hardware device mapping', details: parsed.error.flatten() });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const [veh] = await db
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.id, parsed.data.vehicleId), eq(vehicles.organizationId, orgId)))
        .limit(1);
      if (!veh) return res.status(404).json({ error: 'Selected vehicle does not belong to this workspace' });

      let validGatewayId: string | null = null;
      if (parsed.data.gatewayId) {
        const [gw] = await db
          .select({ id: telematicsGateways.id })
          .from(telematicsGateways)
          .where(and(eq(telematicsGateways.id, parsed.data.gatewayId), eq(telematicsGateways.organizationId, orgId)))
          .limit(1);
        if (!gw) return res.status(404).json({ error: 'Selected gateway profile not found' });
        validGatewayId = gw.id;
      }

      const extId = parsed.data.externalDeviceId.trim();
      const [existing] = await db
        .select()
        .from(telematicsGatewayDevices)
        .where(
          and(
            eq(telematicsGatewayDevices.organizationId, orgId),
            eq(telematicsGatewayDevices.externalDeviceId, extId)
          )
        )
        .limit(1);

      let device: typeof telematicsGatewayDevices.$inferSelect;
      if (existing) {
        const [updated] = await db
          .update(telematicsGatewayDevices)
          .set({
            vehicleId: veh.id,
            gatewayId: validGatewayId,
            hardwareModel: parsed.data.hardwareModel || existing.hardwareModel,
            firmwareVersion: parsed.data.firmwareVersion || existing.firmwareVersion,
            isActive: true,
            updatedAt: new Date(),
          })
          .where(eq(telematicsGatewayDevices.id, existing.id))
          .returning();
        device = updated;
      } else {
        const [inserted] = await db
          .insert(telematicsGatewayDevices)
          .values({
            organizationId: orgId,
            gatewayId: validGatewayId,
            vehicleId: veh.id,
            externalDeviceId: extId,
            hardwareModel: parsed.data.hardwareModel || null,
            firmwareVersion: parsed.data.firmwareVersion || null,
            isActive: true,
          })
          .returning();
        device = inserted;
      }

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'TELEMATICS_DEVICE_MAPPED',
        entityType: 'TELEMATICS_GATEWAY_DEVICE',
        entityId: device.id,
        newValues: { externalDeviceId: extId, vehicleId: veh.id, vehicleReg: veh.registrationNumber },
        ipAddress: req.ip,
      });

      res.status(201).json({
        device: {
          ...device,
          vehicleReg: veh.registrationNumber,
          vehicleLabel: `${veh.make} ${veh.model}`,
        },
      });
    } catch (error) {
      console.error('Map hardware device failed:', error);
      res.status(500).json({ error: 'Unable to save hardware device mapping' });
    }
  }
);

telematicsGatewayRouter.delete(
  '/telematics/gateways/devices/:deviceId',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const [existing] = await db
        .select()
        .from(telematicsGatewayDevices)
        .where(
          and(
            eq(telematicsGatewayDevices.id, req.params.deviceId),
            eq(telematicsGatewayDevices.organizationId, orgId)
          )
        )
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Device mapping not found' });

      await db
        .delete(telematicsGatewayDevices)
        .where(
          and(
            eq(telematicsGatewayDevices.id, existing.id),
            eq(telematicsGatewayDevices.organizationId, orgId)
          )
        );

      res.json({ deleted: true, id: existing.id });
    } catch (error) {
      console.error('Delete device mapping failed:', error);
      res.status(500).json({ error: 'Unable to remove device mapping' });
    }
  }
);

// --- LIVE WEBHOOK TEST SIMULATOR ---
const testWebhookSchema = z.object({
  payload: z.record(z.string(), z.unknown()),
  simulateHmacFailure: z.boolean().optional(),
  simulatePausedOrBadIp: z.boolean().optional(),
});

telematicsGatewayRouter.post(
  '/telematics/gateways/:id/test',
  requireAuth,
  requireOrgContext,
  requirePermission('tracking:write'),
  async (req: AuthRequest, res) => {
    const parsed = testWebhookSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid test webhook payload' });
    }

    const startTimeMs = Date.now();
    try {
      const orgId = req.orgContext!.organizationId;
      const [gw] = await db
        .select()
        .from(telematicsGateways)
        .where(and(eq(telematicsGateways.id, req.params.id), eq(telematicsGateways.organizationId, orgId)))
        .limit(1);
      if (!gw) return res.status(404).json({ error: 'Gateway profile not found' });

      const rawJson = JSON.stringify(parsed.data.payload);
      let computedSig: string | undefined;
      if (gw.hmacEnabled && gw.hmacSecret) {
        computedSig = parsed.data.simulateHmacFailure
          ? 'sha256=0000000000000000000000000000000000000000000000000000000000000000'
          : computeWebhookHmacSignature(gw.hmacSecret, rawJson);
      }

      const testIp = parsed.data.simulatePausedOrBadIp ? '198.51.100.99' : normalizeIpAddress(req.ip) || '127.0.0.1';
      const result = await processAuthenticatedGatewayIngest({
        orgId,
        gateway: gw,
        endpointPath: `/api/v1/telematics/gateway/${gw.slug}`,
        body: parsed.data.payload,
        rawBody: rawJson,
        signatureHeader: computedSig,
        clientIp: testIp,
        isTest: true,
        startTimeMs,
      });

      res.status(result.status).json({
        ...result.body,
        httpStatus: result.status,
        computedSignaturePreview: computedSig ? `${computedSig.slice(0, 22)}...` : null,
        delivery: result.delivery,
      });
    } catch (error) {
      console.error('Webhook test simulation failed:', error);
      res.status(500).json({ error: 'Unable to execute live webhook test' });
    }
  }
);
