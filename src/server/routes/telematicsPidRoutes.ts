import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import { telematicsCanPidMappings } from '../../db/schema.ts';
import { type AuthRequest, requireAuth, requireOrgContext, requirePermission } from '../auth.ts';
import { recordAuditLog } from '../audit.ts';
import { broadcastToOrganization } from '../ws.ts';
import {
  CAN_PID_PRESETS,
  J1939_TARGET_CATALOG,
  decodeCustomCanFrames,
  isValidBitMaskHex,
  isValidMatchIdentifier,
  normalizeBitMaskHex,
  normalizeHexIdentifier,
  parseRawCanLine,
  type CanPidMappingRule,
} from '../../shared/canPidMappings.ts';
import { normalizeTelemetryFrame } from '../../shared/obd2.ts';
import {
  EAST_AFRICAN_TRUCK_PACKS,
  computeProfileImportPreview,
  exportCanPidProfile,
  parseCanPidProfileText,
  validateImportedRuleCandidate,
  type CanPidProfileRuleInput,
} from '../../shared/canPidProfiles.ts';
import {
  ensureDemoCanPidMappingsSeeded,
  getActiveCanPidMappingsForOrg,
  serializeCanPidMapping,
} from '../telematicsPidService.ts';

export const telematicsPidRouter = Router();

const protocolModeEnum = z.enum(['J1939_PGN', 'CAN_ID', 'OBD_MODE22']);
const endiannessEnum = z.enum(['LITTLE_ENDIAN', 'BIG_ENDIAN']);
const targetMetricEnum = z.enum([
  'fuelRateLph',
  'fuelLevelPct',
  'odometerKm',
  'rpm',
  'speedKmh',
  'coolantTempC',
  'batteryVoltage',
  'engineLoadPct',
]);

const canPidRuleSchema = z.object({
  name: z.string().trim().min(2, 'Rule name must be at least 2 characters').max(120),
  manufacturer: z.string().trim().min(2).max(40).default('GENERIC_J1939'),
  protocolMode: protocolModeEnum.default('J1939_PGN'),
  matchIdentifier: z.string().trim().min(2).max(32),
  targetMetric: targetMetricEnum,
  j1939Pgn: z.coerce.number().int().min(0).max(262143).nullable().optional(),
  j1939Spn: z.coerce.number().int().min(0).max(524287).nullable().optional(),
  startByte: z.coerce.number().int().min(0).max(7).default(0),
  byteLength: z.coerce.number().int().min(1).max(4).default(2),
  endianness: endiannessEnum.default('LITTLE_ENDIAN'),
  bitMaskHex: z.string().trim().max(16).nullable().optional(),
  bitShift: z.coerce.number().int().min(0).max(31).default(0),
  signed: z.boolean().default(false),
  scale: z.coerce.number().finite().refine((n) => n !== 0, 'Scale multiplier cannot be zero'),
  offset: z.coerce.number().finite().default(0),
  minValid: z.coerce.number().finite().nullable().optional(),
  maxValid: z.coerce.number().finite().nullable().optional(),
  sampleFrameHex: z.string().trim().max(240).nullable().optional(),
  notes: z.string().trim().max(400).nullable().optional(),
  isActive: z.boolean().default(true),
});

const canPidUpdateSchema = canPidRuleSchema.partial();

function validateRuleGeometry(input: {
  protocolMode: 'J1939_PGN' | 'CAN_ID' | 'OBD_MODE22';
  matchIdentifier: string;
  startByte: number;
  byteLength: number;
  bitMaskHex?: string | null;
  minValid?: number | null;
  maxValid?: number | null;
}): string | null {
  if (!isValidMatchIdentifier(input.protocolMode, input.matchIdentifier)) {
    return `Invalid ${input.protocolMode} identifier "${input.matchIdentifier}". Use hex CAN ID (e.g. 3B4), J1939 PGN (e.g. FEF2), or Mode 22 PID (e.g. 22104A).`;
  }
  if (!isValidBitMaskHex(input.bitMaskHex)) {
    return 'Bitmask must be a valid 1–8 character hex value (e.g. 0FFF or FF).';
  }
  if (input.startByte + input.byteLength > 8) {
    return `Byte range [${input.startByte}..${input.startByte + input.byteLength - 1}] exceeds standard 8-byte CAN frame length.`;
  }
  if (
    input.minValid !== null &&
    input.minValid !== undefined &&
    input.maxValid !== null &&
    input.maxValid !== undefined &&
    input.minValid > input.maxValid
  ) {
    return 'Minimum valid value cannot exceed maximum valid value.';
  }
  return null;
}

telematicsPidRouter.get(
  '/telematics/pid-mappings',
  requireAuth,
  requireOrgContext,
  requirePermission('tracking:read'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      await ensureDemoCanPidMappingsSeeded(orgId);

      const rows = await db
        .select()
        .from(telematicsCanPidMappings)
        .where(eq(telematicsCanPidMappings.organizationId, orgId))
        .orderBy(desc(telematicsCanPidMappings.createdAt));

      res.json({
        mappings: rows.map(serializeCanPidMapping),
        presets: CAN_PID_PRESETS,
        eastAfricanPacks: EAST_AFRICAN_TRUCK_PACKS,
        targets: J1939_TARGET_CATALOG,
      });
    } catch (error) {
      console.error('List CAN PID mappings failed:', error);
      res.status(500).json({ error: 'Unable to load CAN PID mappings' });
    }
  }
);

telematicsPidRouter.get(
  '/telematics/pid-mappings/export',
  requireAuth,
  requireOrgContext,
  requirePermission('tracking:read'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      await ensureDemoCanPidMappingsSeeded(orgId);

      const format = req.query.format === 'yaml' ? 'yaml' : 'json';
      const activeOnly = req.query.activeOnly === 'true';
      const manufacturerFilter =
        typeof req.query.manufacturer === 'string' && req.query.manufacturer.trim()
          ? req.query.manufacturer.trim().toUpperCase()
          : null;
      const profileName =
        typeof req.query.profileName === 'string' && req.query.profileName.trim()
          ? req.query.profileName.trim().slice(0, 100)
          : `${req.orgContext!.organizationName} CAN PID Profile`;

      const rows = await db
        .select()
        .from(telematicsCanPidMappings)
        .where(eq(telematicsCanPidMappings.organizationId, orgId))
        .orderBy(desc(telematicsCanPidMappings.createdAt));

      const serialized = rows
        .map(serializeCanPidMapping)
        .filter((rule) => {
          if (activeOnly && !rule.isActive) return false;
          if (manufacturerFilter && rule.manufacturer.toUpperCase() !== manufacturerFilter) return false;
          return true;
        });

      const content = exportCanPidProfile(serialized, {
        format,
        profileName,
        region: 'EAST_AFRICA',
        description: `Exported ${serialized.length} CAN PID mapping rule(s) from FleetCore`,
      });

      const safeSlug = req.orgContext!.organizationName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'fleetcore';
      const dateStamp = new Date().toISOString().slice(0, 10);
      const filename = `${safeSlug}-can-pids-${dateStamp}.${format}`;

      res.json({
        format,
        filename,
        profileName,
        ruleCount: serialized.length,
        content,
      });
    } catch (error) {
      console.error('Export CAN PID mappings failed:', error);
      res.status(500).json({ error: 'Unable to export CAN PID mapping profile' });
    }
  }
);

const importProfileSchema = z.object({
  profileText: z.string().min(2).max(250_000).optional(),
  format: z.enum(['auto', 'json', 'yaml']).default('auto'),
  profileName: z.string().trim().max(100).optional(),
  rules: z.array(z.unknown()).min(1).max(100).optional(),
  selectedIndices: z.array(z.number().int().min(0).max(99)).optional(),
  conflictStrategy: z.enum(['SKIP_DUPLICATES']).default('SKIP_DUPLICATES'),
});

telematicsPidRouter.post(
  '/telematics/pid-mappings/import',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (req: AuthRequest, res) => {
    const parsedBody = importProfileSchema.safeParse(req.body || {});
    if (!parsedBody.success) {
      return res.status(400).json({ error: 'Invalid CAN PID import payload', details: parsedBody.error.flatten() });
    }

    const { profileText, format, rules: rawRulesInput, selectedIndices, profileName: explicitProfileName } =
      parsedBody.data;

    let candidateRules: CanPidProfileRuleInput[] = [];
    let resolvedProfileName = explicitProfileName || 'Imported CAN PID Profile';
    let detectedFormat: 'json' | 'yaml' = format === 'yaml' ? 'yaml' : 'json';

    if (profileText) {
      const parsedProfile = parseCanPidProfileText(profileText, format);
      if (!parsedProfile.ok) {
        return res.status(400).json({
          error: parsedProfile.errors[0] || 'Invalid CAN PID profile file',
          errors: parsedProfile.errors,
        });
      }
      candidateRules = parsedProfile.rules;
      resolvedProfileName = explicitProfileName || parsedProfile.profileName;
      detectedFormat = parsedProfile.formatDetected;
    } else if (rawRulesInput) {
      const errors: string[] = [];
      rawRulesInput.forEach((item, idx) => {
        const resCandidate = validateImportedRuleCandidate(item, idx);
        if (resCandidate.ok === true) {
          candidateRules.push(resCandidate.rule);
        } else {
          errors.push(resCandidate.error);
        }
      });
      if (errors.length > 0 || candidateRules.length === 0) {
        return res.status(400).json({ error: errors[0] || 'No valid rules in import payload', errors });
      }
    } else {
      return res.status(400).json({ error: 'Provide either "profileText" (JSON/YAML) or "rules" array to import.' });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const existingRows = await db
        .select()
        .from(telematicsCanPidMappings)
        .where(eq(telematicsCanPidMappings.organizationId, orgId));
      const existingSerialized = existingRows.map(serializeCanPidMapping);

      const preview = computeProfileImportPreview(candidateRules, existingSerialized);
      const selectedSet = Array.isArray(selectedIndices) ? new Set(selectedIndices) : null;

      const itemsToInsert = preview.items.filter((item) => {
        if (item.status !== 'NEW') return false;
        if (selectedSet && !selectedSet.has(item.index)) return false;
        return true;
      });

      const insertedRows =
        itemsToInsert.length === 0
          ? []
          : await db.transaction(async (tx) => {
              const inserted: Array<typeof telematicsCanPidMappings.$inferSelect> = [];
              for (const item of itemsToInsert) {
                const r = item.rule;
                const targetDef = J1939_TARGET_CATALOG[r.targetMetric];
                const [created] = await tx
                  .insert(telematicsCanPidMappings)
                  .values({
                    organizationId: orgId,
                    name: r.name,
                    manufacturer: r.manufacturer.toUpperCase(),
                    protocolMode: r.protocolMode,
                    matchIdentifier: normalizeHexIdentifier(r.matchIdentifier),
                    targetMetric: r.targetMetric,
                    j1939Pgn: r.j1939Pgn ?? targetDef.defaultPgn,
                    j1939Spn: r.j1939Spn ?? targetDef.defaultSpn,
                    startByte: r.startByte,
                    byteLength: r.byteLength,
                    endianness: r.endianness,
                    bitMaskHex: normalizeBitMaskHex(r.bitMaskHex),
                    bitShift: r.bitShift,
                    signed: r.signed,
                    scale: r.scale.toString(),
                    offset: r.offset.toString(),
                    minValid: r.minValid !== null && r.minValid !== undefined ? r.minValid.toString() : null,
                    maxValid: r.maxValid !== null && r.maxValid !== undefined ? r.maxValid.toString() : null,
                    sampleFrameHex: r.sampleFrameHex || null,
                    notes: r.notes || null,
                    isActive: r.isActive,
                    createdByUserId: req.authUser!.id,
                  })
                  .returning();
                inserted.push(created);
              }
              return inserted;
            });

      const importedMappings = insertedRows.map(serializeCanPidMapping);

      if (importedMappings.length > 0) {
        await recordAuditLog({
          organizationId: orgId,
          userId: req.authUser!.id,
          actorEmail: req.authUser!.email,
          action: 'TELEMATICS_CAN_PID_PROFILE_IMPORTED',
          entityType: 'TELEMATICS_CAN_PID',
          entityId: importedMappings[0].id,
          newValues: {
            profileName: resolvedProfileName,
            format: detectedFormat,
            importedCount: importedMappings.length,
            skippedDuplicates: preview.duplicateCount,
            importedNames: importedMappings.map((m) => m.name),
          },
          ipAddress: req.ip,
        });

        broadcastToOrganization(orgId, {
          type: 'telematics:pid_mappings',
          payload: { action: 'IMPORTED', importedCount: importedMappings.length },
        });
      }

      res.status(importedMappings.length > 0 ? 201 : 200).json({
        profileName: resolvedProfileName,
        formatDetected: detectedFormat,
        importedCount: importedMappings.length,
        skippedDuplicates: preview.duplicateCount,
        importedMappings,
        preview,
      });
    } catch (error) {
      console.error('Import CAN PID profile failed:', error);
      res.status(500).json({ error: 'Unable to import CAN PID mapping profile' });
    }
  }
);

telematicsPidRouter.post(
  '/telematics/pid-mappings',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (req: AuthRequest, res) => {
    const parsed = canPidRuleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid CAN PID mapping rule', details: parsed.error.flatten() });
    }

    const d = parsed.data;
    const geometryErr = validateRuleGeometry({
      protocolMode: d.protocolMode,
      matchIdentifier: d.matchIdentifier,
      startByte: d.startByte,
      byteLength: d.byteLength,
      bitMaskHex: d.bitMaskHex,
      minValid: d.minValid,
      maxValid: d.maxValid,
    });
    if (geometryErr) {
      return res.status(400).json({ error: geometryErr });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const targetDef = J1939_TARGET_CATALOG[d.targetMetric];
      const normalizedId = normalizeHexIdentifier(d.matchIdentifier);
      const normalizedMask = normalizeBitMaskHex(d.bitMaskHex);

      const [created] = await db
        .insert(telematicsCanPidMappings)
        .values({
          organizationId: orgId,
          name: d.name,
          manufacturer: d.manufacturer.toUpperCase(),
          protocolMode: d.protocolMode,
          matchIdentifier: normalizedId,
          targetMetric: d.targetMetric,
          j1939Pgn: d.j1939Pgn ?? targetDef.defaultPgn,
          j1939Spn: d.j1939Spn ?? targetDef.defaultSpn,
          startByte: d.startByte,
          byteLength: d.byteLength,
          endianness: d.endianness,
          bitMaskHex: normalizedMask,
          bitShift: d.bitShift,
          signed: d.signed,
          scale: d.scale.toString(),
          offset: d.offset.toString(),
          minValid: d.minValid !== null && d.minValid !== undefined ? d.minValid.toString() : null,
          maxValid: d.maxValid !== null && d.maxValid !== undefined ? d.maxValid.toString() : null,
          sampleFrameHex: d.sampleFrameHex || null,
          notes: d.notes || null,
          isActive: d.isActive,
          createdByUserId: req.authUser!.id,
        })
        .returning();

      const serialized = serializeCanPidMapping(created);

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'TELEMATICS_CAN_PID_CREATED',
        entityType: 'TELEMATICS_CAN_PID',
        entityId: created.id,
        newValues: {
          name: serialized.name,
          protocolMode: serialized.protocolMode,
          matchIdentifier: serialized.matchIdentifier,
          targetMetric: serialized.targetMetric,
          j1939Pgn: serialized.j1939Pgn,
          j1939Spn: serialized.j1939Spn,
        },
        ipAddress: req.ip,
      });

      broadcastToOrganization(orgId, {
        type: 'telematics:pid_mappings',
        payload: { action: 'CREATED', mappingId: created.id },
      });

      res.status(201).json({ mapping: serialized });
    } catch (error) {
      console.error('Create CAN PID mapping failed:', error);
      res.status(500).json({ error: 'Unable to create CAN PID mapping' });
    }
  }
);

telematicsPidRouter.patch(
  '/telematics/pid-mappings/:id',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (req: AuthRequest, res) => {
    const parsed = canPidUpdateSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid CAN PID mapping update', details: parsed.error.flatten() });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const [existing] = await db
        .select()
        .from(telematicsCanPidMappings)
        .where(and(eq(telematicsCanPidMappings.id, req.params.id), eq(telematicsCanPidMappings.organizationId, orgId)))
        .limit(1);

      if (!existing) {
        return res.status(404).json({ error: 'CAN PID mapping rule not found' });
      }

      const d = parsed.data;
      const mergedProtocolMode = (d.protocolMode ?? existing.protocolMode) as 'J1939_PGN' | 'CAN_ID' | 'OBD_MODE22';
      const mergedIdentifier = d.matchIdentifier ?? existing.matchIdentifier;
      const mergedStartByte = d.startByte ?? existing.startByte;
      const mergedByteLength = d.byteLength ?? existing.byteLength;
      const mergedMask = d.bitMaskHex !== undefined ? d.bitMaskHex : existing.bitMaskHex;
      const mergedMin = d.minValid !== undefined ? d.minValid : existing.minValid !== null ? Number(existing.minValid) : null;
      const mergedMax = d.maxValid !== undefined ? d.maxValid : existing.maxValid !== null ? Number(existing.maxValid) : null;

      const geometryErr = validateRuleGeometry({
        protocolMode: mergedProtocolMode,
        matchIdentifier: mergedIdentifier,
        startByte: mergedStartByte,
        byteLength: mergedByteLength,
        bitMaskHex: mergedMask,
        minValid: mergedMin,
        maxValid: mergedMax,
      });
      if (geometryErr) {
        return res.status(400).json({ error: geometryErr });
      }

      const updates: Partial<typeof telematicsCanPidMappings.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (d.name !== undefined) updates.name = d.name;
      if (d.manufacturer !== undefined) updates.manufacturer = d.manufacturer.toUpperCase();
      if (d.protocolMode !== undefined) updates.protocolMode = d.protocolMode;
      if (d.matchIdentifier !== undefined) updates.matchIdentifier = normalizeHexIdentifier(d.matchIdentifier);
      if (d.targetMetric !== undefined) updates.targetMetric = d.targetMetric;
      if (d.j1939Pgn !== undefined) updates.j1939Pgn = d.j1939Pgn;
      if (d.j1939Spn !== undefined) updates.j1939Spn = d.j1939Spn;
      if (d.startByte !== undefined) updates.startByte = d.startByte;
      if (d.byteLength !== undefined) updates.byteLength = d.byteLength;
      if (d.endianness !== undefined) updates.endianness = d.endianness;
      if (d.bitMaskHex !== undefined) updates.bitMaskHex = normalizeBitMaskHex(d.bitMaskHex);
      if (d.bitShift !== undefined) updates.bitShift = d.bitShift;
      if (d.signed !== undefined) updates.signed = d.signed;
      if (d.scale !== undefined) updates.scale = d.scale.toString();
      if (d.offset !== undefined) updates.offset = d.offset.toString();
      if (d.minValid !== undefined) {
        updates.minValid = d.minValid !== null ? d.minValid.toString() : null;
      }
      if (d.maxValid !== undefined) {
        updates.maxValid = d.maxValid !== null ? d.maxValid.toString() : null;
      }
      if (d.sampleFrameHex !== undefined) updates.sampleFrameHex = d.sampleFrameHex || null;
      if (d.notes !== undefined) updates.notes = d.notes || null;
      if (d.isActive !== undefined) updates.isActive = d.isActive;

      const [updated] = await db
        .update(telematicsCanPidMappings)
        .set(updates)
        .where(and(eq(telematicsCanPidMappings.id, existing.id), eq(telematicsCanPidMappings.organizationId, orgId)))
        .returning();

      const serialized = serializeCanPidMapping(updated);

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'TELEMATICS_CAN_PID_UPDATED',
        entityType: 'TELEMATICS_CAN_PID',
        entityId: updated.id,
        newValues: {
          name: serialized.name,
          isActive: serialized.isActive,
          matchIdentifier: serialized.matchIdentifier,
          targetMetric: serialized.targetMetric,
        },
        ipAddress: req.ip,
      });

      broadcastToOrganization(orgId, {
        type: 'telematics:pid_mappings',
        payload: { action: 'UPDATED', mappingId: updated.id },
      });

      res.json({ mapping: serialized });
    } catch (error) {
      console.error('Update CAN PID mapping failed:', error);
      res.status(500).json({ error: 'Unable to update CAN PID mapping' });
    }
  }
);

telematicsPidRouter.delete(
  '/telematics/pid-mappings/:id',
  requireAuth,
  requireOrgContext,
  requirePermission('org:manage'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.orgContext!.organizationId;
      const [existing] = await db
        .select()
        .from(telematicsCanPidMappings)
        .where(and(eq(telematicsCanPidMappings.id, req.params.id), eq(telematicsCanPidMappings.organizationId, orgId)))
        .limit(1);

      if (!existing) {
        return res.status(404).json({ error: 'CAN PID mapping rule not found' });
      }

      await db
        .delete(telematicsCanPidMappings)
        .where(and(eq(telematicsCanPidMappings.id, existing.id), eq(telematicsCanPidMappings.organizationId, orgId)));

      await recordAuditLog({
        organizationId: orgId,
        userId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'TELEMATICS_CAN_PID_DELETED',
        entityType: 'TELEMATICS_CAN_PID',
        entityId: existing.id,
        previousValues: {
          name: existing.name,
          matchIdentifier: existing.matchIdentifier,
          targetMetric: existing.targetMetric,
        },
        ipAddress: req.ip,
      });

      broadcastToOrganization(orgId, {
        type: 'telematics:pid_mappings',
        payload: { action: 'DELETED', mappingId: existing.id },
      });

      res.json({ deleted: true, id: existing.id });
    } catch (error) {
      console.error('Delete CAN PID mapping failed:', error);
      res.status(500).json({ error: 'Unable to delete CAN PID mapping' });
    }
  }
);

const dryRunTestSchema = z.object({
  rawFrames: z.union([z.string().min(2).max(1000), z.array(z.string().max(250)).min(1).max(30)]),
  rule: canPidRuleSchema
    .extend({
      id: z.string().optional(),
      isActive: z.boolean().optional(),
    })
    .optional(),
});

telematicsPidRouter.post(
  '/telematics/pid-mappings/test',
  requireAuth,
  requireOrgContext,
  requirePermission('tracking:write'),
  async (req: AuthRequest, res) => {
    const parsed = dryRunTestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid dry-run test payload', details: parsed.error.flatten() });
    }

    try {
      const orgId = req.orgContext!.organizationId;
      const lines = Array.isArray(parsed.data.rawFrames)
        ? parsed.data.rawFrames
        : parsed.data.rawFrames
            .split(/[\r\n|]+/)
            .map((s) => s.trim())
            .filter(Boolean);

      if (lines.length === 0) {
        return res.status(400).json({ error: 'Provide at least one hex CAN frame to test' });
      }

      let rulesToTest: CanPidMappingRule[] = [];
      if (parsed.data.rule) {
        const r = parsed.data.rule;
        const geometryErr = validateRuleGeometry({
          protocolMode: r.protocolMode,
          matchIdentifier: r.matchIdentifier,
          startByte: r.startByte,
          byteLength: r.byteLength,
          bitMaskHex: r.bitMaskHex,
          minValid: r.minValid,
          maxValid: r.maxValid,
        });
        if (geometryErr) {
          return res.status(400).json({ error: geometryErr });
        }
        rulesToTest = [
          {
            id: r.id || 'draft-rule',
            name: r.name,
            manufacturer: r.manufacturer,
            protocolMode: r.protocolMode,
            matchIdentifier: normalizeHexIdentifier(r.matchIdentifier),
            targetMetric: r.targetMetric,
            j1939Pgn: r.j1939Pgn ?? null,
            j1939Spn: r.j1939Spn ?? null,
            startByte: r.startByte,
            byteLength: r.byteLength,
            endianness: r.endianness,
            bitMaskHex: normalizeBitMaskHex(r.bitMaskHex),
            bitShift: r.bitShift,
            signed: r.signed,
            scale: r.scale,
            offset: r.offset,
            minValid: r.minValid ?? null,
            maxValid: r.maxValid ?? null,
            sampleFrameHex: r.sampleFrameHex ?? null,
            notes: r.notes ?? null,
            isActive: true,
          },
        ];
      } else {
        rulesToTest = await getActiveCanPidMappingsForOrg(orgId);
      }

      const parsedFrames = lines
        .map((line) => parseRawCanLine(line))
        .filter((f): f is NonNullable<typeof f> => Boolean(f));

      const decoded = decodeCustomCanFrames(lines, rulesToTest);
      const normalized = normalizeTelemetryFrame(
        {
          source: 'HARDWARE_CAN',
          rawFrames: lines,
        },
        rulesToTest
      );

      res.json({
        parsedFrames,
        steps: decoded.steps,
        metrics: decoded.metrics,
        normalized,
      });
    } catch (error) {
      console.error('CAN PID mapping test failed:', error);
      res.status(500).json({ error: 'Unable to test CAN frame decoding' });
    }
  }
);
