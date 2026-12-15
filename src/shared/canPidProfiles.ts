import { JSON_SCHEMA, dump as yamlDump, load as yamlLoad } from 'js-yaml';
import {
  J1939_TARGET_CATALOG,
  isValidBitMaskHex,
  isValidMatchIdentifier,
  normalizeBitMaskHex,
  normalizeHexIdentifier,
  normalizeJ1939TargetPgn,
  type CanEndianness,
  type CanPidMappingRule,
  type CanProtocolMode,
  type CanTargetMetric,
} from './canPidMappings.ts';

export interface CanPidProfileRuleInput {
  name: string;
  manufacturer: string;
  protocolMode: CanProtocolMode;
  matchIdentifier: string;
  targetMetric: CanTargetMetric;
  j1939Pgn: number | null;
  j1939Spn: number | null;
  startByte: number;
  byteLength: number;
  endianness: CanEndianness;
  bitMaskHex: string | null;
  bitShift: number;
  signed: boolean;
  scale: number;
  offset: number;
  minValid: number | null;
  maxValid: number | null;
  sampleFrameHex?: string | null;
  notes?: string | null;
  isActive: boolean;
}

export interface CanPidProfileDocument {
  schemaVersion: '1.0';
  profileName: string;
  region: string;
  description?: string;
  exportedAt: string;
  rules: CanPidProfileRuleInput[];
}

export interface EastAfricanTruckPack {
  id: string;
  truckFamily: string;
  models: string;
  corridorFocus: string;
  busProtocol: string;
  summary: string;
  rules: CanPidProfileRuleInput[];
}

export const EAST_AFRICAN_TRUCK_PACKS: EastAfricanTruckPack[] = [
  {
    id: 'ea-isuzu-nqr-frr-fvr',
    truckFamily: 'Isuzu NQR / FRR / FVR',
    models: 'NQR 81 · FRR 90 · FVR 34 (4HK1 / 6HK1)',
    corridorFocus: 'Nairobi–Mombasa regional distribution & FMCG haulage',
    busProtocol: 'J1939 250 kbps + Hitachi ECM 11-bit CAN (0x3B4)',
    summary:
      'Combines proprietary Isuzu ECM bitmasked fuel flow with standard J1939 tank level and high-resolution distance.',
    rules: [
      {
        name: 'Isuzu 4HK1/6HK1 ECM Proprietary Fuel Rate (0x3B4)',
        manufacturer: 'ISUZU',
        protocolMode: 'CAN_ID',
        matchIdentifier: '3B4',
        targetMetric: 'fuelRateLph',
        j1939Pgn: 65266,
        j1939Spn: 183,
        startByte: 2,
        byteLength: 2,
        endianness: 'BIG_ENDIAN',
        bitMaskHex: '0FFF',
        bitShift: 0,
        signed: false,
        scale: 0.02,
        offset: 0,
        minValid: 0,
        maxValid: 200,
        sampleFrameHex: '3B4#0000834800000000',
        notes: 'Hitachi ECM 12-bit fuel burn signal (bytes 2–3 BE & 0x0FFF) * 0.02 L/h.',
        isActive: true,
      },
      {
        name: 'Isuzu J1939 Primary Tank Fuel Level (PGN 65276 / SPN 96)',
        manufacturer: 'ISUZU',
        protocolMode: 'J1939_PGN',
        matchIdentifier: 'FEFC',
        targetMetric: 'fuelLevelPct',
        j1939Pgn: 65276,
        j1939Spn: 96,
        startByte: 1,
        byteLength: 1,
        endianness: 'LITTLE_ENDIAN',
        bitMaskHex: null,
        bitShift: 0,
        signed: false,
        scale: 0.4,
        offset: 0,
        minValid: 0,
        maxValid: 100,
        sampleFrameHex: '18FEFC00#FFAEFFFFFFFFFFFF',
        notes: 'Standard J1939 DD1 primary tank sender (0.4% per bit).',
        isActive: true,
      },
      {
        name: 'Isuzu J1939 High-Res Odometer (PGN 65217 / SPN 917)',
        manufacturer: 'ISUZU',
        protocolMode: 'J1939_PGN',
        matchIdentifier: 'FEC1',
        targetMetric: 'odometerKm',
        j1939Pgn: 65217,
        j1939Spn: 917,
        startByte: 0,
        byteLength: 4,
        endianness: 'LITTLE_ENDIAN',
        bitMaskHex: null,
        bitShift: 0,
        signed: false,
        scale: 0.005,
        offset: 0,
        minValid: 0,
        maxValid: 5000000,
        sampleFrameHex: '18FEC100#80D02B02FFFFFFFF',
        notes: '5-meter resolution J1939 VDHR odometer on Deutsch 9-pin connector.',
        isActive: true,
      },
    ],
  },
  {
    id: 'ea-scania-rg-coach',
    truckFamily: 'Scania R-Series, G-Series & Coaches',
    models: 'R440 / R500 · G410 · K360/K410 Intercity Bus',
    corridorFocus: 'Northern Corridor long-haul prime movers & express coaches',
    busProtocol: 'SAE J1939 FMS Interface (250 kbps)',
    summary:
      'Complete FMS-standard Scania mapping covering fuel burn, 5-meter odometer precision, tank level, and engine RPM.',
    rules: [
      {
        name: 'Scania FMS Engine Fuel Rate (PGN 65266 / SPN 183)',
        manufacturer: 'SCANIA',
        protocolMode: 'J1939_PGN',
        matchIdentifier: 'FEF2',
        targetMetric: 'fuelRateLph',
        j1939Pgn: 65266,
        j1939Spn: 183,
        startByte: 0,
        byteLength: 2,
        endianness: 'LITTLE_ENDIAN',
        bitMaskHex: null,
        bitShift: 0,
        signed: false,
        scale: 0.05,
        offset: 0,
        minValid: 0,
        maxValid: 250,
        sampleFrameHex: '18FEF200#4001FFFFFFFFFFFF',
        notes: 'Scania FMS LFE1 instantaneous diesel rate (0.05 L/h per bit).',
        isActive: true,
      },
      {
        name: 'Scania FMS High-Res Vehicle Distance (PGN 65217 / SPN 917)',
        manufacturer: 'SCANIA',
        protocolMode: 'J1939_PGN',
        matchIdentifier: 'FEC1',
        targetMetric: 'odometerKm',
        j1939Pgn: 65217,
        j1939Spn: 917,
        startByte: 0,
        byteLength: 4,
        endianness: 'LITTLE_ENDIAN',
        bitMaskHex: null,
        bitShift: 0,
        signed: false,
        scale: 0.005,
        offset: 0,
        minValid: 0,
        maxValid: 5000000,
        sampleFrameHex: '18FEC100#80D02B02FFFFFFFF',
        notes: 'Scania FMS high-resolution total distance (5 m/bit).',
        isActive: true,
      },
      {
        name: 'Scania FMS Fuel Level 1 (PGN 65276 / SPN 96)',
        manufacturer: 'SCANIA',
        protocolMode: 'J1939_PGN',
        matchIdentifier: 'FEFC',
        targetMetric: 'fuelLevelPct',
        j1939Pgn: 65276,
        j1939Spn: 96,
        startByte: 1,
        byteLength: 1,
        endianness: 'LITTLE_ENDIAN',
        bitMaskHex: null,
        bitShift: 0,
        signed: false,
        scale: 0.4,
        offset: 0,
        minValid: 0,
        maxValid: 100,
        sampleFrameHex: '18FEFC00#FFB4FFFFFFFFFFFF',
        notes: 'Scania primary diesel tank level (0.4% per bit).',
        isActive: true,
      },
      {
        name: 'Scania FMS Engine Speed EEC1 (PGN 61444 / SPN 190)',
        manufacturer: 'SCANIA',
        protocolMode: 'J1939_PGN',
        matchIdentifier: 'F004',
        targetMetric: 'rpm',
        j1939Pgn: 61444,
        j1939Spn: 190,
        startByte: 3,
        byteLength: 2,
        endianness: 'LITTLE_ENDIAN',
        bitMaskHex: null,
        bitShift: 0,
        signed: false,
        scale: 0.125,
        offset: 0,
        minValid: 0,
        maxValid: 4500,
        sampleFrameHex: '0CF00400#FFFFFF2034FFFFFF',
        notes: 'EEC1 engine speed (bytes 3–4 LE * 0.125 RPM).',
        isActive: true,
      },
    ],
  },
  {
    id: 'ea-mercedes-actros-axor',
    truckFamily: 'Mercedes-Benz Actros & Axor',
    models: 'Actros 2644 / 3340 · Axor 1840 / 2628',
    corridorFocus: 'Cross-border container & petroleum tanker transport',
    busProtocol: 'Daimler FMS J1939 Gateway (250 kbps)',
    summary:
      'Calibrated for Mercedes-Benz FleetBoard / FMS connectors reporting LFE1 fuel rate, VDHR odometer, and tank volume.',
    rules: [
      {
        name: 'Actros / Axor FMS Engine Fuel Rate (PGN 65266 / SPN 183)',
        manufacturer: 'MERCEDES',
        protocolMode: 'J1939_PGN',
        matchIdentifier: 'FEF2',
        targetMetric: 'fuelRateLph',
        j1939Pgn: 65266,
        j1939Spn: 183,
        startByte: 0,
        byteLength: 2,
        endianness: 'LITTLE_ENDIAN',
        bitMaskHex: null,
        bitShift: 0,
        signed: false,
        scale: 0.05,
        offset: 0,
        minValid: 0,
        maxValid: 250,
        sampleFrameHex: '18FEF227#9001FFFFFFFFFFFF',
        notes: 'Daimler FMS source 0x27 fuel rate broadcast (0.05 L/h per bit).',
        isActive: true,
      },
      {
        name: 'Actros / Axor High-Res Odometer (PGN 65217 / SPN 917)',
        manufacturer: 'MERCEDES',
        protocolMode: 'J1939_PGN',
        matchIdentifier: 'FEC1',
        targetMetric: 'odometerKm',
        j1939Pgn: 65217,
        j1939Spn: 917,
        startByte: 0,
        byteLength: 4,
        endianness: 'LITTLE_ENDIAN',
        bitMaskHex: null,
        bitShift: 0,
        signed: false,
        scale: 0.005,
        offset: 0,
        minValid: 0,
        maxValid: 5000000,
        sampleFrameHex: '18FEC1EE#40B58E03FFFFFFFF',
        notes: 'Actros instrument cluster / tachograph source 0xEE VDHR odometer.',
        isActive: true,
      },
      {
        name: 'Actros / Axor Primary Fuel Level (PGN 65276 / SPN 96)',
        manufacturer: 'MERCEDES',
        protocolMode: 'J1939_PGN',
        matchIdentifier: 'FEFC',
        targetMetric: 'fuelLevelPct',
        j1939Pgn: 65276,
        j1939Spn: 96,
        startByte: 1,
        byteLength: 1,
        endianness: 'LITTLE_ENDIAN',
        bitMaskHex: null,
        bitShift: 0,
        signed: false,
        scale: 0.4,
        offset: 0,
        minValid: 0,
        maxValid: 100,
        sampleFrameHex: '18FEFC21#FFC8FFFFFFFFFFFF',
        notes: 'Daimler body controller fuel sender percentage (0.4%/bit).',
        isActive: true,
      },
    ],
  },
  {
    id: 'ea-faw-shacman-howo',
    truckFamily: 'FAW, Shacman & Sinotruk Howo',
    models: 'Howo A7 / T7H · Shacman F3000 / X3000 · FAW J6P',
    corridorFocus: 'Heavy construction tippers, cement mixers & transit cargo',
    busProtocol: 'Weichai / Sinotruk J1939 (250 kbps)',
    summary:
      'Maps Weichai WP10/WP12 ECM fuel flow alongside standard PGN 65248 vehicle distance common on Sinotruk and Shacman chassis.',
    rules: [
      {
        name: 'Weichai / Howo J1939 Engine Fuel Rate (PGN 65266 / SPN 183)',
        manufacturer: 'SHACMAN',
        protocolMode: 'J1939_PGN',
        matchIdentifier: 'FEF2',
        targetMetric: 'fuelRateLph',
        j1939Pgn: 65266,
        j1939Spn: 183,
        startByte: 0,
        byteLength: 2,
        endianness: 'LITTLE_ENDIAN',
        bitMaskHex: null,
        bitShift: 0,
        signed: false,
        scale: 0.05,
        offset: 0,
        minValid: 0,
        maxValid: 250,
        sampleFrameHex: '18FEF200#E001FFFFFFFFFFFF',
        notes: 'Weichai/Bosch EDC17 fuel burn rate (0.05 L/h per bit).',
        isActive: true,
      },
      {
        name: 'Sinotruk / Shacman Standard Total Distance (PGN 65248 / SPN 245)',
        manufacturer: 'HOWO',
        protocolMode: 'J1939_PGN',
        matchIdentifier: 'FEE0',
        targetMetric: 'odometerKm',
        j1939Pgn: 65248,
        j1939Spn: 245,
        startByte: 4,
        byteLength: 4,
        endianness: 'LITTLE_ENDIAN',
        bitMaskHex: null,
        bitShift: 0,
        signed: false,
        scale: 0.125,
        offset: 0,
        minValid: 0,
        maxValid: 5000000,
        sampleFrameHex: '18FEE000#FFFFFFFF409C1900',
        notes: 'Total Vehicle Distance in bytes 4–7 (0.125 km/bit) for Howo/Shacman clusters.',
        isActive: true,
      },
      {
        name: 'FAW / Shacman Primary Fuel Tank Level (PGN 65276 / SPN 96)',
        manufacturer: 'FAW',
        protocolMode: 'J1939_PGN',
        matchIdentifier: 'FEFC',
        targetMetric: 'fuelLevelPct',
        j1939Pgn: 65276,
        j1939Spn: 96,
        startByte: 1,
        byteLength: 1,
        endianness: 'LITTLE_ENDIAN',
        bitMaskHex: null,
        bitShift: 0,
        signed: false,
        scale: 0.4,
        offset: 0,
        minValid: 0,
        maxValid: 100,
        sampleFrameHex: '18FEFC00#FF96FFFFFFFFFFFF',
        notes: 'Dash display fuel tank percentage (0.4% per bit).',
        isActive: true,
      },
    ],
  },
  {
    id: 'ea-fuso-hino-500-700',
    truckFamily: 'Mitsubishi Fuso & Hino 500/700',
    models: 'Fuso Fighter / Canter · Hino 500 (J08E) & 700',
    corridorFocus: 'Urban freight, cold-chain reefers & medium commercial haulage',
    busProtocol: 'J1939 + Extended OBD-II Mode 22 Cluster Poll',
    summary:
      'Combines J1939 diesel fuel burn and standard distance with Mode 22 extended cluster polling for tank level on local-spec Japanese trucks.',
    rules: [
      {
        name: 'Hino 500/700 & Fuso J1939 Fuel Rate (PGN 65266 / SPN 183)',
        manufacturer: 'HINO',
        protocolMode: 'J1939_PGN',
        matchIdentifier: 'FEF2',
        targetMetric: 'fuelRateLph',
        j1939Pgn: 65266,
        j1939Spn: 183,
        startByte: 0,
        byteLength: 2,
        endianness: 'LITTLE_ENDIAN',
        bitMaskHex: null,
        bitShift: 0,
        signed: false,
        scale: 0.05,
        offset: 0,
        minValid: 0,
        maxValid: 220,
        sampleFrameHex: '18FEF200#1801FFFFFFFFFFFF',
        notes: 'Hino J08E / Fuso 6M60 J1939 engine fuel rate (0.05 L/h per bit).',
        isActive: true,
      },
      {
        name: 'Hino / Fuso Mode 22 Cluster Fuel Level (22104A)',
        manufacturer: 'FUSO',
        protocolMode: 'OBD_MODE22',
        matchIdentifier: '22104A',
        targetMetric: 'fuelLevelPct',
        j1939Pgn: 65276,
        j1939Spn: 96,
        startByte: 0,
        byteLength: 1,
        endianness: 'BIG_ENDIAN',
        bitMaskHex: null,
        bitShift: 0,
        signed: false,
        scale: 0.5,
        offset: 0,
        minValid: 0,
        maxValid: 100,
        sampleFrameHex: '7E8 04 62 10 4A 90',
        notes: 'Polls Mode 22 PID 104A over ELM327/gateway when chassis J1939 DD1 is absent.',
        isActive: true,
      },
      {
        name: 'Hino / Fuso Standard Total Distance (PGN 65248 / SPN 245)',
        manufacturer: 'HINO',
        protocolMode: 'J1939_PGN',
        matchIdentifier: 'FEE0',
        targetMetric: 'odometerKm',
        j1939Pgn: 65248,
        j1939Spn: 245,
        startByte: 4,
        byteLength: 4,
        endianness: 'LITTLE_ENDIAN',
        bitMaskHex: null,
        bitShift: 0,
        signed: false,
        scale: 0.125,
        offset: 0,
        minValid: 0,
        maxValid: 5000000,
        sampleFrameHex: '18FEE000#FFFFFFFF00C40900',
        notes: 'Standard J1939 total distance (bytes 4–7 LE * 0.125 km/bit).',
        isActive: true,
      },
    ],
  },
];

export function serializeRuleForExport(rule: CanPidMappingRule | CanPidProfileRuleInput): CanPidProfileRuleInput {
  return {
    name: rule.name,
    manufacturer: rule.manufacturer,
    protocolMode: rule.protocolMode,
    matchIdentifier: normalizeHexIdentifier(rule.matchIdentifier),
    targetMetric: rule.targetMetric,
    j1939Pgn: rule.j1939Pgn ?? null,
    j1939Spn: rule.j1939Spn ?? null,
    startByte: rule.startByte,
    byteLength: rule.byteLength,
    endianness: rule.endianness,
    bitMaskHex: normalizeBitMaskHex(rule.bitMaskHex),
    bitShift: rule.bitShift,
    signed: Boolean(rule.signed),
    scale: Number(rule.scale),
    offset: Number(rule.offset),
    minValid: rule.minValid !== null && rule.minValid !== undefined ? Number(rule.minValid) : null,
    maxValid: rule.maxValid !== null && rule.maxValid !== undefined ? Number(rule.maxValid) : null,
    sampleFrameHex: rule.sampleFrameHex ?? null,
    notes: rule.notes ?? null,
    isActive: rule.isActive !== undefined ? Boolean(rule.isActive) : true,
  };
}

export function exportCanPidProfile(
  rules: Array<CanPidMappingRule | CanPidProfileRuleInput>,
  options: {
    format: 'json' | 'yaml';
    profileName?: string;
    region?: string;
    description?: string;
    exportedAt?: string;
  }
): string {
  const doc: CanPidProfileDocument = {
    schemaVersion: '1.0',
    profileName: options.profileName?.trim() || 'FleetCore CAN PID Profile',
    region: options.region?.trim() || 'EAST_AFRICA',
    ...(options.description?.trim() ? { description: options.description.trim() } : {}),
    exportedAt: options.exportedAt || new Date().toISOString(),
    rules: rules.map(serializeRuleForExport),
  };

  if (options.format === 'json') {
    return JSON.stringify(doc, null, 2);
  }

  return yamlDump(doc, {
    schema: JSON_SCHEMA,
    indent: 2,
    lineWidth: 120,
    noRefs: true,
  });
}

const VALID_PROTOCOLS = new Set<CanProtocolMode>(['J1939_PGN', 'CAN_ID', 'OBD_MODE22']);
const VALID_ENDIANNESS = new Set<CanEndianness>(['LITTLE_ENDIAN', 'BIG_ENDIAN']);
const VALID_METRICS = new Set<CanTargetMetric>(Object.keys(J1939_TARGET_CATALOG) as CanTargetMetric[]);

export function validateImportedRuleCandidate(
  raw: unknown,
  index: number
): { ok: true; rule: CanPidProfileRuleInput } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: `Rule #${index + 1}: must be an object.` };
  }
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (name.length < 2 || name.length > 120) {
    return { ok: false, error: `Rule #${index + 1}: "name" must be 2–120 characters.` };
  }

  const manufacturer =
    typeof obj.manufacturer === 'string' && obj.manufacturer.trim().length >= 2
      ? obj.manufacturer.trim().toUpperCase().slice(0, 40)
      : 'CUSTOM';

  const protocolMode = String(obj.protocolMode ?? 'J1939_PGN').trim().toUpperCase() as CanProtocolMode;
  if (!VALID_PROTOCOLS.has(protocolMode)) {
    return { ok: false, error: `Rule #${index + 1} (${name}): invalid protocolMode "${protocolMode}".` };
  }

  const matchIdentifierRaw =
    obj.matchIdentifier !== undefined && obj.matchIdentifier !== null ? String(obj.matchIdentifier) : '';
  const matchIdentifier = normalizeHexIdentifier(matchIdentifierRaw);
  if (!isValidMatchIdentifier(protocolMode, matchIdentifier)) {
    return {
      ok: false,
      error: `Rule #${index + 1} (${name}): invalid ${protocolMode} identifier "${matchIdentifierRaw}".`,
    };
  }

  const targetMetric = String(obj.targetMetric ?? '').trim() as CanTargetMetric;
  if (!VALID_METRICS.has(targetMetric)) {
    return {
      ok: false,
      error: `Rule #${index + 1} (${name}): unsupported targetMetric "${String(obj.targetMetric)}".`,
    };
  }

  const targetDef = J1939_TARGET_CATALOG[targetMetric];
  const j1939Pgn =
    obj.j1939Pgn !== undefined && obj.j1939Pgn !== null && obj.j1939Pgn !== ''
      ? Math.trunc(Number(obj.j1939Pgn))
      : targetDef.defaultPgn;
  const j1939Spn =
    obj.j1939Spn !== undefined && obj.j1939Spn !== null && obj.j1939Spn !== ''
      ? Math.trunc(Number(obj.j1939Spn))
      : targetDef.defaultSpn;

  if (!Number.isInteger(j1939Pgn) || j1939Pgn < 0 || j1939Pgn > 262143) {
    return { ok: false, error: `Rule #${index + 1} (${name}): j1939Pgn out of 0..262143 range.` };
  }
  if (!Number.isInteger(j1939Spn) || j1939Spn < 0 || j1939Spn > 524287) {
    return { ok: false, error: `Rule #${index + 1} (${name}): j1939Spn out of 0..524287 range.` };
  }

  const startByte = Math.trunc(Number(obj.startByte ?? 0));
  const byteLength = Math.trunc(Number(obj.byteLength ?? 2));
  if (!Number.isInteger(startByte) || startByte < 0 || startByte > 7) {
    return { ok: false, error: `Rule #${index + 1} (${name}): startByte must be 0..7.` };
  }
  if (!Number.isInteger(byteLength) || byteLength < 1 || byteLength > 4) {
    return { ok: false, error: `Rule #${index + 1} (${name}): byteLength must be 1..4.` };
  }
  if (startByte + byteLength > 8) {
    return {
      ok: false,
      error: `Rule #${index + 1} (${name}): byte window [${startByte}..${startByte + byteLength - 1}] exceeds 8-byte CAN frame.`,
    };
  }

  const endianness = String(obj.endianness ?? 'LITTLE_ENDIAN').trim().toUpperCase() as CanEndianness;
  if (!VALID_ENDIANNESS.has(endianness)) {
    return { ok: false, error: `Rule #${index + 1} (${name}): invalid endianness "${endianness}".` };
  }

  const bitMaskRaw =
    obj.bitMaskHex !== undefined && obj.bitMaskHex !== null ? String(obj.bitMaskHex) : null;
  if (!isValidBitMaskHex(bitMaskRaw)) {
    return { ok: false, error: `Rule #${index + 1} (${name}): invalid bitMaskHex "${bitMaskRaw}".` };
  }
  const bitMaskHex = normalizeBitMaskHex(bitMaskRaw);

  const bitShift = Math.trunc(Number(obj.bitShift ?? 0));
  if (!Number.isInteger(bitShift) || bitShift < 0 || bitShift > 31) {
    return { ok: false, error: `Rule #${index + 1} (${name}): bitShift must be 0..31.` };
  }

  const scale = Number(obj.scale ?? 1);
  if (!Number.isFinite(scale) || scale === 0) {
    return { ok: false, error: `Rule #${index + 1} (${name}): scale must be finite and non-zero.` };
  }

  const offset = Number(obj.offset ?? 0);
  if (!Number.isFinite(offset)) {
    return { ok: false, error: `Rule #${index + 1} (${name}): offset must be finite.` };
  }

  const minValid =
    obj.minValid !== undefined && obj.minValid !== null && obj.minValid !== ''
      ? Number(obj.minValid)
      : null;
  const maxValid =
    obj.maxValid !== undefined && obj.maxValid !== null && obj.maxValid !== ''
      ? Number(obj.maxValid)
      : null;
  if ((minValid !== null && !Number.isFinite(minValid)) || (maxValid !== null && !Number.isFinite(maxValid))) {
    return { ok: false, error: `Rule #${index + 1} (${name}): minValid/maxValid must be finite numbers.` };
  }
  if (minValid !== null && maxValid !== null && minValid > maxValid) {
    return { ok: false, error: `Rule #${index + 1} (${name}): minValid cannot exceed maxValid.` };
  }

  return {
    ok: true,
    rule: {
      name,
      manufacturer,
      protocolMode,
      matchIdentifier,
      targetMetric,
      j1939Pgn,
      j1939Spn,
      startByte,
      byteLength,
      endianness,
      bitMaskHex,
      bitShift,
      signed: Boolean(obj.signed),
      scale,
      offset,
      minValid,
      maxValid,
      sampleFrameHex: typeof obj.sampleFrameHex === 'string' && obj.sampleFrameHex.trim() ? obj.sampleFrameHex.trim().slice(0, 240) : null,
      notes: typeof obj.notes === 'string' && obj.notes.trim() ? obj.notes.trim().slice(0, 400) : null,
      isActive: obj.isActive !== undefined ? Boolean(obj.isActive) : true,
    },
  };
}

export interface ParsedCanProfileResult {
  ok: boolean;
  formatDetected: 'json' | 'yaml';
  profileName: string;
  region: string;
  rules: CanPidProfileRuleInput[];
  errors: string[];
}

export function parseCanPidProfileText(
  rawText: string,
  formatHint: 'auto' | 'json' | 'yaml' = 'auto'
): ParsedCanProfileResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: false, formatDetected: 'json', profileName: '', region: '', rules: [], errors: ['Profile text is empty.'] };
  }
  if (trimmed.length > 250_000) {
    return {
      ok: false,
      formatDetected: 'json',
      profileName: '',
      region: '',
      rules: [],
      errors: ['Profile exceeds 250 KB maximum size limit.'],
    };
  }

  const looksJson = trimmed.startsWith('{') || trimmed.startsWith('[');
  const formatDetected: 'json' | 'yaml' =
    formatHint === 'json' || formatHint === 'yaml' ? formatHint : looksJson ? 'json' : 'yaml';

  let parsedRaw: unknown;
  try {
    if (formatDetected === 'json') {
      parsedRaw = JSON.parse(trimmed);
    } else {
      parsedRaw = yamlLoad(trimmed, { schema: JSON_SCHEMA, json: true });
    }
  } catch (err: any) {
    return {
      ok: false,
      formatDetected,
      profileName: '',
      region: '',
      rules: [],
      errors: [`${formatDetected.toUpperCase()} syntax error: ${err?.message || 'Unable to parse input'}`],
    };
  }

  let profileName = 'Imported CAN Profile';
  let region = 'EAST_AFRICA';
  let candidateList: unknown[];

  if (Array.isArray(parsedRaw)) {
    candidateList = parsedRaw;
  } else if (parsedRaw && typeof parsedRaw === 'object') {
    const docObj = parsedRaw as Record<string, unknown>;
    if (typeof docObj.profileName === 'string' && docObj.profileName.trim()) {
      profileName = docObj.profileName.trim().slice(0, 100);
    }
    if (typeof docObj.region === 'string' && docObj.region.trim()) {
      region = docObj.region.trim().slice(0, 60);
    }
    if (!Array.isArray(docObj.rules)) {
      return {
        ok: false,
        formatDetected,
        profileName,
        region,
        rules: [],
        errors: ['Expected a "rules" array at top level or an array of rule definitions.'],
      };
    }
    candidateList = docObj.rules;
  } else {
    return {
      ok: false,
      formatDetected,
      profileName,
      region,
      rules: [],
      errors: ['Profile root must be an object with a "rules" array or a JSON/YAML array of rules.'],
    };
  }

  if (candidateList.length === 0) {
    return {
      ok: false,
      formatDetected,
      profileName,
      region,
      rules: [],
      errors: ['Profile contains zero CAN PID rules.'],
    };
  }

  if (candidateList.length > 100) {
    return {
      ok: false,
      formatDetected,
      profileName,
      region,
      rules: [],
      errors: ['Profile exceeds maximum of 100 rules per import batch.'],
    };
  }

  const rules: CanPidProfileRuleInput[] = [];
  const errors: string[] = [];
  candidateList.forEach((item, idx) => {
    const res = validateImportedRuleCandidate(item, idx);
    if (res.ok === true) {
      rules.push(res.rule);
    } else {
      errors.push(res.error);
    }
  });

  return {
    ok: errors.length === 0 && rules.length > 0,
    formatDetected,
    profileName,
    region,
    rules,
    errors,
  };
}

export function getRuleConflictKey(rule: {
  protocolMode: CanProtocolMode;
  matchIdentifier: string;
  targetMetric: CanTargetMetric;
}): string {
  const raw = normalizeHexIdentifier(rule.matchIdentifier);
  let canonicalId = raw;

  if (rule.protocolMode === 'J1939_PGN') {
    const parsed = normalizeJ1939TargetPgn(raw);
    if (parsed.pgnNum !== null) {
      canonicalId = parsed.pgnNum.toString(16).toUpperCase().padStart(4, '0');
    }
  } else if (rule.protocolMode === 'CAN_ID') {
    const num = Number.parseInt(raw, 16);
    if (!Number.isNaN(num)) {
      canonicalId = num.toString(16).toUpperCase();
    }
  } else if (rule.protocolMode === 'OBD_MODE22') {
    if (!raw.includes(':') && raw.length === 4) {
      canonicalId = `22${raw}`;
    }
  }

  return `${rule.protocolMode}::${canonicalId}::${rule.targetMetric}`;
}

export interface ProfileImportPreviewItem {
  index: number;
  rule: CanPidProfileRuleInput;
  conflictKey: string;
  status: 'NEW' | 'DUPLICATE_EXISTING' | 'DUPLICATE_IN_FILE';
  matchedExistingRuleName?: string;
}

export function computeProfileImportPreview(
  incomingRules: CanPidProfileRuleInput[],
  existingRules: Array<Pick<CanPidMappingRule, 'name' | 'protocolMode' | 'matchIdentifier' | 'targetMetric'>>
): {
  items: ProfileImportPreviewItem[];
  newCount: number;
  duplicateCount: number;
} {
  const existingByKey = new Map<string, string>();
  for (const ex of existingRules) {
    existingByKey.set(getRuleConflictKey(ex), ex.name);
  }

  const seenInFile = new Set<string>();
  let newCount = 0;
  let duplicateCount = 0;

  const items: ProfileImportPreviewItem[] = incomingRules.map((rule, index) => {
    const conflictKey = getRuleConflictKey(rule);
    const existingName = existingByKey.get(conflictKey);
    if (existingName) {
      duplicateCount += 1;
      return {
        index,
        rule,
        conflictKey,
        status: 'DUPLICATE_EXISTING',
        matchedExistingRuleName: existingName,
      };
    }
    if (seenInFile.has(conflictKey)) {
      duplicateCount += 1;
      return {
        index,
        rule,
        conflictKey,
        status: 'DUPLICATE_IN_FILE',
      };
    }
    seenInFile.add(conflictKey);
    newCount += 1;
    return {
      index,
      rule,
      conflictKey,
      status: 'NEW',
    };
  });

  return { items, newCount, duplicateCount };
}

export interface CanSignalStreamPoint {
  seq: number;
  timestampLabel: string;
  recordedAt: string;
  fuelRateLph: number | null;
  odometerKm: number | null;
  odometerDeltaKm: number;
  fuelLevelPct?: number | null;
  speedKmh?: number | null;
  rawFrameHex: string;
  matchedRuleNames: string[];
  source: 'SIMULATOR' | 'LIVE_VEHICLE';
}

export interface RawCanSignalInputPoint {
  timestampLabel: string;
  recordedAt: string;
  fuelRateLph: number | null;
  odometerKm: number | null;
  fuelLevelPct?: number | null;
  speedKmh?: number | null;
  rawFrameHex: string;
  matchedRuleNames?: string[];
  source: 'SIMULATOR' | 'LIVE_VEHICLE';
}

export function buildTelemetryDeltaSeries(points: RawCanSignalInputPoint[]): CanSignalStreamPoint[] {
  let prevOdometer: number | null = null;
  return points.map((pt, idx) => {
    let odometerDeltaKm = 0;
    if (pt.odometerKm !== null && Number.isFinite(pt.odometerKm)) {
      if (prevOdometer !== null) {
        odometerDeltaKm = Math.max(0, Number((pt.odometerKm - prevOdometer).toFixed(3)));
      }
      prevOdometer = pt.odometerKm;
    }

    return {
      seq: idx + 1,
      timestampLabel: pt.timestampLabel,
      recordedAt: pt.recordedAt,
      fuelRateLph: pt.fuelRateLph !== null && Number.isFinite(pt.fuelRateLph) ? Number(pt.fuelRateLph.toFixed(2)) : null,
      odometerKm: pt.odometerKm !== null && Number.isFinite(pt.odometerKm) ? Number(pt.odometerKm.toFixed(3)) : null,
      odometerDeltaKm,
      fuelLevelPct:
        pt.fuelLevelPct !== undefined && pt.fuelLevelPct !== null && Number.isFinite(pt.fuelLevelPct)
          ? Number(pt.fuelLevelPct.toFixed(1))
          : null,
      speedKmh:
        pt.speedKmh !== undefined && pt.speedKmh !== null && Number.isFinite(pt.speedKmh)
          ? Number(pt.speedKmh.toFixed(1))
          : null,
      rawFrameHex: pt.rawFrameHex,
      matchedRuleNames: pt.matchedRuleNames ?? [],
      source: pt.source,
    };
  });
}

