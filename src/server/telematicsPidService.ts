import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { organizations, telematicsCanPidMappings } from '../db/schema.ts';
import {
  CAN_PID_PRESETS,
  type CanEndianness,
  type CanPidMappingRule,
  type CanProtocolMode,
  type CanTargetMetric,
} from '../shared/canPidMappings.ts';
import { DEMO_ORG_SLUG } from './seed.ts';

export interface CanPidMappingRecord extends CanPidMappingRule {
  organizationId: string;
  hitCount: number;
  lastMatchedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export function serializeCanPidMapping(
  row: typeof telematicsCanPidMappings.$inferSelect
): CanPidMappingRecord {
  return {
    id: row.id,
    organizationId: row.organizationId,
    name: row.name,
    manufacturer: row.manufacturer,
    protocolMode: row.protocolMode as CanProtocolMode,
    matchIdentifier: row.matchIdentifier,
    targetMetric: row.targetMetric as CanTargetMetric,
    j1939Pgn: row.j1939Pgn ?? null,
    j1939Spn: row.j1939Spn ?? null,
    startByte: row.startByte,
    byteLength: row.byteLength,
    endianness: row.endianness as CanEndianness,
    bitMaskHex: row.bitMaskHex ?? null,
    bitShift: row.bitShift,
    signed: row.signed,
    scale: Number(row.scale),
    offset: Number(row.offset),
    minValid: row.minValid !== null && row.minValid !== undefined ? Number(row.minValid) : null,
    maxValid: row.maxValid !== null && row.maxValid !== undefined ? Number(row.maxValid) : null,
    sampleFrameHex: row.sampleFrameHex ?? null,
    notes: row.notes ?? null,
    isActive: row.isActive,
    hitCount: row.hitCount,
    lastMatchedAt: row.lastMatchedAt ? row.lastMatchedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getActiveCanPidMappingsForOrg(orgId: string): Promise<CanPidMappingRule[]> {
  const rows = await db
    .select()
    .from(telematicsCanPidMappings)
    .where(and(eq(telematicsCanPidMappings.organizationId, orgId), eq(telematicsCanPidMappings.isActive, true)))
    .orderBy(desc(telematicsCanPidMappings.createdAt));

  return rows.map(serializeCanPidMapping);
}

export async function recordCanPidMappingHits(orgId: string, matchedRuleIds: string[]) {
  const uniqueIds = Array.from(new Set(matchedRuleIds.filter(Boolean)));
  if (uniqueIds.length === 0) return;

  const now = new Date();
  await db
    .update(telematicsCanPidMappings)
    .set({
      hitCount: sql`${telematicsCanPidMappings.hitCount} + 1`,
      lastMatchedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(telematicsCanPidMappings.organizationId, orgId),
        inArray(telematicsCanPidMappings.id, uniqueIds)
      )
    );
}

export async function ensureDemoCanPidMappingsSeeded(orgId: string) {
  const [org] = await db
    .select({ slug: organizations.slug })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);

  if (!org || org.slug !== DEMO_ORG_SLUG) return;

  const existing = await db
    .select({ id: telematicsCanPidMappings.id })
    .from(telematicsCanPidMappings)
    .where(eq(telematicsCanPidMappings.organizationId, orgId))
    .limit(1);

  if (existing.length > 0) return;

  const starterKeys = ['j1939-fuel-rate', 'scania-fms-highres-odo', 'isuzu-hitachi-fuel-rate'];
  const starters = CAN_PID_PRESETS.filter((p) => starterKeys.includes(p.key));

  await db.insert(telematicsCanPidMappings).values(
    starters.map((preset) => ({
      organizationId: orgId,
      name: preset.rule.name,
      manufacturer: preset.rule.manufacturer,
      protocolMode: preset.rule.protocolMode,
      matchIdentifier: preset.rule.matchIdentifier,
      targetMetric: preset.rule.targetMetric,
      j1939Pgn: preset.rule.j1939Pgn,
      j1939Spn: preset.rule.j1939Spn,
      startByte: preset.rule.startByte,
      byteLength: preset.rule.byteLength,
      endianness: preset.rule.endianness,
      bitMaskHex: preset.rule.bitMaskHex,
      bitShift: preset.rule.bitShift,
      signed: preset.rule.signed,
      scale: preset.rule.scale.toString(),
      offset: preset.rule.offset.toString(),
      minValid: preset.rule.minValid !== null ? preset.rule.minValid.toString() : null,
      maxValid: preset.rule.maxValid !== null ? preset.rule.maxValid.toString() : null,
      sampleFrameHex: preset.rule.sampleFrameHex ?? null,
      notes: preset.rule.notes ?? null,
      isActive: true,
    }))
  );
}
