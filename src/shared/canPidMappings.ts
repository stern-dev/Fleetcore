export type CanProtocolMode = 'J1939_PGN' | 'CAN_ID' | 'OBD_MODE22';
export type CanEndianness = 'LITTLE_ENDIAN' | 'BIG_ENDIAN';
export type CanTargetMetric =
  | 'fuelRateLph'
  | 'fuelLevelPct'
  | 'odometerKm'
  | 'rpm'
  | 'speedKmh'
  | 'coolantTempC'
  | 'batteryVoltage'
  | 'engineLoadPct';

export interface CanPidMappingRule {
  id: string;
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

export interface J1939TargetDefinition {
  metric: CanTargetMetric;
  label: string;
  unit: string;
  category: 'FUEL' | 'ODOMETER' | 'ENGINE';
  defaultPgn: number;
  defaultPgnHex: string;
  defaultSpn: number;
  spnName: string;
  standardResolution: string;
  decimals: number;
}

export const J1939_TARGET_CATALOG: Record<CanTargetMetric, J1939TargetDefinition> = {
  fuelRateLph: {
    metric: 'fuelRateLph',
    label: 'J1939 Engine Fuel Rate',
    unit: 'L/h',
    category: 'FUEL',
    defaultPgn: 65266,
    defaultPgnHex: 'FEF2',
    defaultSpn: 183,
    spnName: 'Engine Fuel Rate',
    standardResolution: '0.05 L/h per bit (2 bytes LE)',
    decimals: 2,
  },
  fuelLevelPct: {
    metric: 'fuelLevelPct',
    label: 'J1939 Fuel Level 1',
    unit: '%',
    category: 'FUEL',
    defaultPgn: 65276,
    defaultPgnHex: 'FEFC',
    defaultSpn: 96,
    spnName: 'Fuel Level 1',
    standardResolution: '0.4% per bit (1 byte)',
    decimals: 1,
  },
  odometerKm: {
    metric: 'odometerKm',
    label: 'J1939 Total Vehicle Distance (Odometer)',
    unit: 'km',
    category: 'ODOMETER',
    defaultPgn: 65217,
    defaultPgnHex: 'FEC1',
    defaultSpn: 917,
    spnName: 'High Resolution Total Vehicle Distance',
    standardResolution: '0.005 km/bit (PGN 65217) or 0.125 km/bit (PGN 65248)',
    decimals: 0,
  },
  rpm: {
    metric: 'rpm',
    label: 'J1939 Engine Speed',
    unit: 'RPM',
    category: 'ENGINE',
    defaultPgn: 61444,
    defaultPgnHex: 'F004',
    defaultSpn: 190,
    spnName: 'Engine Speed',
    standardResolution: '0.125 RPM per bit (2 bytes LE)',
    decimals: 0,
  },
  speedKmh: {
    metric: 'speedKmh',
    label: 'J1939 Wheel-Based Vehicle Speed',
    unit: 'km/h',
    category: 'ENGINE',
    defaultPgn: 65265,
    defaultPgnHex: 'FEF1',
    defaultSpn: 84,
    spnName: 'Wheel-Based Vehicle Speed',
    standardResolution: '1/256 km/h per bit (2 bytes LE)',
    decimals: 2,
  },
  coolantTempC: {
    metric: 'coolantTempC',
    label: 'J1939 Engine Coolant Temperature',
    unit: '°C',
    category: 'ENGINE',
    defaultPgn: 65262,
    defaultPgnHex: 'FEEE',
    defaultSpn: 110,
    spnName: 'Engine Coolant Temperature',
    standardResolution: '1 °C/bit, offset -40 (1 byte)',
    decimals: 1,
  },
  batteryVoltage: {
    metric: 'batteryVoltage',
    label: 'J1939 Battery Potential / Alternator',
    unit: 'V',
    category: 'ENGINE',
    defaultPgn: 65271,
    defaultPgnHex: 'FEF7',
    defaultSpn: 168,
    spnName: 'Battery Potential / Power Input 1',
    standardResolution: '0.05 V per bit (2 bytes LE)',
    decimals: 2,
  },
  engineLoadPct: {
    metric: 'engineLoadPct',
    label: 'J1939 Engine Percent Load',
    unit: '%',
    category: 'ENGINE',
    defaultPgn: 61443,
    defaultPgnHex: 'F003',
    defaultSpn: 92,
    spnName: 'Engine Percent Load At Current Speed',
    standardResolution: '1% per bit (1 byte)',
    decimals: 1,
  },
};

export interface CanPidPresetTemplate {
  key: string;
  name: string;
  manufacturer: string;
  summary: string;
  rule: Omit<CanPidMappingRule, 'id' | 'isActive'>;
}

export const CAN_PID_PRESETS: CanPidPresetTemplate[] = [
  {
    key: 'j1939-fuel-rate',
    name: 'SAE J1939 Engine Fuel Rate (PGN 65266 / SPN 183)',
    manufacturer: 'GENERIC_J1939',
    summary: 'Standard heavy-duty J1939 LFE1 fuel burn rate (bytes 0–1 LE, 0.05 L/h per bit).',
    rule: {
      name: 'SAE J1939 Engine Fuel Rate (PGN 65266 / SPN 183)',
      manufacturer: 'GENERIC_J1939',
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
      notes: 'Decodes 0x0140 LE (320) * 0.05 = 16.00 L/h on J1939 PGN 65266.',
    },
  },
  {
    key: 'scania-fms-highres-odo',
    name: 'Scania / FMS J1939 High-Res Odometer (PGN 65217 / SPN 917)',
    manufacturer: 'SCANIA',
    summary: '5-meter resolution J1939 total vehicle distance (bytes 0–3 LE, 0.005 km/bit).',
    rule: {
      name: 'Scania / FMS J1939 High-Res Odometer (PGN 65217 / SPN 917)',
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
      notes: 'Decodes 0x022BD080 LE (36,425,856) * 0.005 = 182,129 km.',
    },
  },
  {
    key: 'isuzu-hitachi-fuel-rate',
    name: 'Isuzu / Hitachi ECM Proprietary Fuel Rate (0x3B4)',
    manufacturer: 'ISUZU',
    summary: '11-bit proprietary ECM fuel flow frame using 12-bit bitmask 0x0FFF (bytes 2–3 BE).',
    rule: {
      name: 'Isuzu / Hitachi ECM Proprietary Fuel Rate (0x3B4)',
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
      notes: 'Extracts bytes 2–3 (0x8348), masks 0x0FFF -> 0x0348 (840) * 0.02 = 16.80 L/h.',
    },
  },
  {
    key: 'toyota-denso-mode22-fuel',
    name: 'Toyota / Denso Mode 22 Fuel Tank Level (22104A)',
    manufacturer: 'TOYOTA',
    summary: 'Extended OBD-II Service 22 PID polling via ELM327/gateway (byte 0, 0.5%/bit).',
    rule: {
      name: 'Toyota / Denso Mode 22 Fuel Tank Level (22104A)',
      manufacturer: 'TOYOTA',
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
      notes: 'Polls 22104A over ELM327; response 62 10 4A 90 -> 144 * 0.5 = 72.0%.',
    },
  },
  {
    key: 'j1939-std-odometer',
    name: 'Volvo / Heavy J1939 Standard Odometer (PGN 65248 / SPN 245)',
    manufacturer: 'VOLVO',
    summary: 'Standard J1939 Total Vehicle Distance (bytes 4–7 LE, 0.125 km/bit).',
    rule: {
      name: 'Volvo / Heavy J1939 Standard Odometer (PGN 65248 / SPN 245)',
      manufacturer: 'VOLVO',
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
      notes: 'Decodes bytes 4–7 (0x00199C40 LE = 1,678,400) * 0.125 = 209,800 km.',
    },
  },
  {
    key: 'j1939-fuel-level',
    name: 'SAE J1939 Fuel Level 1 (PGN 65276 / SPN 96)',
    manufacturer: 'GENERIC_J1939',
    summary: 'Standard J1939 DD1 primary tank level (byte 1, 0.4% per bit).',
    rule: {
      name: 'SAE J1939 Fuel Level 1 (PGN 65276 / SPN 96)',
      manufacturer: 'GENERIC_J1939',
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
      notes: 'Decodes byte 1 (0xAE = 174) * 0.4 = 69.6%.',
    },
  },
];

export interface ParsedCanFrame {
  rawLine: string;
  canIdHex: string | null;
  canIdNumeric: number | null;
  j1939PgnHex: string | null;
  j1939PgnNumber: number | null;
  isMode22Response: boolean;
  mode22PidHex: string | null;
  payloadBytes: number[];
}

export interface CustomCanDecodeStep {
  ruleId: string;
  ruleName: string;
  protocolMode: CanProtocolMode;
  matchIdentifier: string;
  targetMetric: CanTargetMetric;
  j1939Pgn: number | null;
  j1939Spn: number | null;
  matchedFrame: string;
  matched: boolean;
  status: 'DECODED' | 'OUT_OF_RANGE' | 'NOT_ENOUGH_BYTES' | 'NO_MATCH';
  extractedHex: string | null;
  rawUnsignedInt: number | null;
  maskedInt: number | null;
  signedInt: number | null;
  scaledValue: number | null;
  roundedValue: number | null;
  unit: string;
  reason?: string;
}

export function normalizeHexIdentifier(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/^0X/, '')
    .replace(/\s+/g, '');
}

export function isValidMatchIdentifier(mode: CanProtocolMode, raw: string): boolean {
  const clean = normalizeHexIdentifier(raw);
  if (mode === 'J1939_PGN') {
    // Either 4-6 hex chars (e.g. FEF2, 00FEF2), 8-hex-char CAN ID (18FEF200), or decimal PGN (65266)
    if (/^[0-9A-F]{4,8}$/.test(clean)) return true;
    if (/^\d{4,6}$/.test(clean)) {
      const n = Number(clean);
      return n >= 0 && n <= 0x3ffff;
    }
    return false;
  }
  if (mode === 'CAN_ID') {
    return /^[0-9A-F]{2,8}$/.test(clean);
  }
  // OBD_MODE22: either "22104A" / "104A" or "7E8:22104A"
  if (clean.includes(':')) {
    const [ecu, pid, ...rest] = clean.split(':');
    if (rest.length > 0) return false;
    return /^[0-9A-F]{3,8}$/.test(ecu) && /^(?:22)?[0-9A-F]{4}$/.test(pid);
  }
  return /^(?:22)?[0-9A-F]{4}$/.test(clean);
}

export function normalizeBitMaskHex(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const clean = raw.trim().toUpperCase().replace(/^0X/, '').replace(/\s+/g, '');
  return clean.length > 0 ? clean : null;
}

export function isValidBitMaskHex(raw: string | null | undefined): boolean {
  const clean = normalizeBitMaskHex(raw);
  if (!clean) return true;
  return /^[0-9A-F]{1,8}$/.test(clean);
}

export function extractJ1939PgnFromCanId(canIdNum: number): number {
  // J1939 29-bit ID: [Priority 3b][EDP 1b][DP 1b][PF 8b][PS 8b][SA 8b]
  const pf = (canIdNum >>> 16) & 0xff;
  const edpDpPfPs = (canIdNum >>> 8) & 0x3ffff;
  if (pf >= 240) {
    return edpDpPfPs;
  }
  return edpDpPfPs & 0x3ff00;
}

export function normalizeJ1939TargetPgn(rawIdentifier: string): { pgnNum: number | null; canIdHex: string | null } {
  const clean = normalizeHexIdentifier(rawIdentifier);
  if (/^\d{4,6}$/.test(clean)) {
    const n = Number(clean);
    return { pgnNum: n <= 0x3ffff ? n : null, canIdHex: null };
  }
  if (/^[0-9A-F]{8}$/.test(clean)) {
    const canIdNum = Number.parseInt(clean, 16);
    return { pgnNum: extractJ1939PgnFromCanId(canIdNum), canIdHex: clean.padStart(8, '0') };
  }
  if (/^[0-9A-F]{4,6}$/.test(clean)) {
    return { pgnNum: Number.parseInt(clean, 16), canIdHex: null };
  }
  return { pgnNum: null, canIdHex: null };
}

function parseHexByteString(hexStr: string): number[] {
  const compact = hexStr.replace(/[\s,]+/g, '').toUpperCase();
  if (!/^[0-9A-F]+$/.test(compact) || compact.length % 2 !== 0) {
    return hexStr
      .split(/[\s,]+/)
      .map((t) => t.trim().toUpperCase())
      .filter((t) => /^[0-9A-F]{2}$/.test(t))
      .map((t) => Number.parseInt(t, 16));
  }
  const bytes: number[] = [];
  for (let i = 0; i < compact.length; i += 2) {
    bytes.push(Number.parseInt(compact.slice(i, i + 2), 16));
  }
  return bytes;
}

export function parseRawCanLine(rawLine: string): ParsedCanFrame | null {
  const clean = rawLine.replace(/>/g, ' ').trim();
  if (!clean || /NO DATA|SEARCHING|STOPPED|OK|ELM327|AT/i.test(clean)) return null;

  // Format A: SocketCAN / Gateway compact format "18FEF200#4001FFFFFFFFFFFF" or "3B4#0000834800000000"
  if (clean.includes('#')) {
    const [idRaw, dataRaw = ''] = clean.split('#', 2);
    const idHex = normalizeHexIdentifier(idRaw);
    if (/^[0-9A-F]{2,8}$/.test(idHex)) {
      const payloadBytes = parseHexByteString(dataRaw);
      const canIdNum = Number.parseInt(idHex, 16);
      const isExtended = idHex.length >= 7 || canIdNum > 0x7ff;
      const pgnNum = isExtended ? extractJ1939PgnFromCanId(canIdNum) : null;

      let isMode22Response = false;
      let mode22PidHex: string | null = null;
      let effectivePayload = payloadBytes;
      if (!isExtended && payloadBytes.length >= 4 && payloadBytes[1] === 0x62 && payloadBytes[0] <= 7) {
        isMode22Response = true;
        mode22PidHex = `${payloadBytes[2].toString(16).toUpperCase().padStart(2, '0')}${payloadBytes[3].toString(16).toUpperCase().padStart(2, '0')}`;
        effectivePayload = payloadBytes.slice(4);
      } else if (!isExtended && payloadBytes.length >= 3 && payloadBytes[0] === 0x62) {
        isMode22Response = true;
        mode22PidHex = `${payloadBytes[1].toString(16).toUpperCase().padStart(2, '0')}${payloadBytes[2].toString(16).toUpperCase().padStart(2, '0')}`;
        effectivePayload = payloadBytes.slice(3);
      }

      return {
        rawLine: clean,
        canIdHex: idHex,
        canIdNumeric: canIdNum,
        j1939PgnHex: pgnNum !== null ? pgnNum.toString(16).toUpperCase().padStart(4, '0') : null,
        j1939PgnNumber: pgnNum,
        isMode22Response,
        mode22PidHex,
        payloadBytes: effectivePayload,
      };
    }
  }

  // Format B: Space/comma-separated hex tokens ("7E8 04 62 10 4A 90", "18FEF200 40 01 FF ...", "3B4 00 00 83 48 ...")
  const tokens = clean
    .split(/[\s,]+/)
    .map((t) => normalizeHexIdentifier(t))
    .filter((t) => /^[0-9A-F]{2,8}$/.test(t));

  if (tokens.length < 2) return null;

  let canIdHex: string | null = null;
  let canIdNumeric: number | null = null;
  let byteTokens = tokens;

  if (/^[0-9A-F]{3,8}$/.test(tokens[0]) && tokens[0].length !== 2) {
    canIdHex = tokens[0];
    canIdNumeric = Number.parseInt(canIdHex, 16);
    byteTokens = tokens.slice(1);
  }

  const rawBytes = byteTokens
    .filter((t) => /^[0-9A-F]{2}$/.test(t))
    .map((t) => Number.parseInt(t, 16));

  if (rawBytes.length === 0) return null;

  const isExtended = canIdHex !== null && (canIdHex.length >= 7 || (canIdNumeric ?? 0) > 0x7ff);
  const j1939PgnNumber = isExtended && canIdNumeric !== null ? extractJ1939PgnFromCanId(canIdNumeric) : null;

  let isMode22Response = false;
  let mode22PidHex: string | null = null;
  let payloadBytes = rawBytes;

  // ISO-TP single-frame Mode 22 response: [PCI_len] 62 [PID_HI] [PID_LO] [DATA...]
  if (rawBytes.length >= 4 && rawBytes[1] === 0x62 && rawBytes[0] >= 3 && rawBytes[0] <= 7) {
    isMode22Response = true;
    mode22PidHex = `${rawBytes[2].toString(16).toUpperCase().padStart(2, '0')}${rawBytes[3].toString(16).toUpperCase().padStart(2, '0')}`;
    payloadBytes = rawBytes.slice(4);
  } else if (rawBytes.length >= 3 && rawBytes[0] === 0x62) {
    isMode22Response = true;
    mode22PidHex = `${rawBytes[1].toString(16).toUpperCase().padStart(2, '0')}${rawBytes[2].toString(16).toUpperCase().padStart(2, '0')}`;
    payloadBytes = rawBytes.slice(3);
  }

  return {
    rawLine: clean,
    canIdHex,
    canIdNumeric,
    j1939PgnHex: j1939PgnNumber !== null ? j1939PgnNumber.toString(16).toUpperCase().padStart(4, '0') : null,
    j1939PgnNumber,
    isMode22Response,
    mode22PidHex,
    payloadBytes,
  };
}

function doesRuleMatchParsedFrame(rule: CanPidMappingRule, frame: ParsedCanFrame): boolean {
  const target = normalizeHexIdentifier(rule.matchIdentifier);
  if (!target) return false;

  if (rule.protocolMode === 'J1939_PGN') {
    const normalized = normalizeJ1939TargetPgn(target);
    if (normalized.canIdHex && frame.canIdHex) {
      if (frame.canIdHex.padStart(8, '0') === normalized.canIdHex) return true;
    }
    if (normalized.pgnNum !== null && frame.j1939PgnNumber !== null) {
      return frame.j1939PgnNumber === normalized.pgnNum;
    }
    return false;
  }

  if (rule.protocolMode === 'CAN_ID') {
    if (!frame.canIdHex) return false;
    const frameId = frame.canIdNumeric;
    const targetId = Number.parseInt(target, 16);
    if (frameId !== null && !Number.isNaN(targetId)) {
      return frameId === targetId;
    }
    return frame.canIdHex === target;
  }

  // OBD_MODE22
  if (!frame.isMode22Response || !frame.mode22PidHex) return false;
  let expectedEcu: string | null = null;
  let expectedPid = target;
  if (target.includes(':')) {
    const [ecuPart, pidPart] = target.split(':', 2);
    expectedEcu = ecuPart;
    expectedPid = pidPart;
  }
  const normalizedPid = expectedPid.startsWith('22') && expectedPid.length === 6 ? expectedPid.slice(2) : expectedPid;
  if (frame.mode22PidHex !== normalizedPid) return false;
  if (expectedEcu && frame.canIdHex) {
    return Number.parseInt(frame.canIdHex, 16) === Number.parseInt(expectedEcu, 16);
  }
  return true;
}

export function roundDecodedMetric(metric: CanTargetMetric, value: number): number {
  const decimals = J1939_TARGET_CATALOG[metric]?.decimals ?? 2;
  if (decimals === 0) return Math.round(value);
  return Number(value.toFixed(decimals));
}

export function evaluateRuleAgainstParsedFrame(
  rule: CanPidMappingRule,
  frame: ParsedCanFrame
): CustomCanDecodeStep {
  const targetDef = J1939_TARGET_CATALOG[rule.targetMetric];
  const unit = targetDef?.unit || '';

  if (!doesRuleMatchParsedFrame(rule, frame)) {
    return {
      ruleId: rule.id,
      ruleName: rule.name,
      protocolMode: rule.protocolMode,
      matchIdentifier: rule.matchIdentifier,
      targetMetric: rule.targetMetric,
      j1939Pgn: rule.j1939Pgn,
      j1939Spn: rule.j1939Spn,
      matchedFrame: frame.rawLine,
      matched: false,
      status: 'NO_MATCH',
      extractedHex: null,
      rawUnsignedInt: null,
      maskedInt: null,
      signedInt: null,
      scaledValue: null,
      roundedValue: null,
      unit,
      reason: 'Frame ID / PID did not match rule filter',
    };
  }

  const startByte = Math.max(0, Math.min(7, Math.trunc(rule.startByte)));
  const byteLength = Math.max(1, Math.min(4, Math.trunc(rule.byteLength)));
  if (startByte + byteLength > frame.payloadBytes.length) {
    return {
      ruleId: rule.id,
      ruleName: rule.name,
      protocolMode: rule.protocolMode,
      matchIdentifier: rule.matchIdentifier,
      targetMetric: rule.targetMetric,
      j1939Pgn: rule.j1939Pgn,
      j1939Spn: rule.j1939Spn,
      matchedFrame: frame.rawLine,
      matched: true,
      status: 'NOT_ENOUGH_BYTES',
      extractedHex: null,
      rawUnsignedInt: null,
      maskedInt: null,
      signedInt: null,
      scaledValue: null,
      roundedValue: null,
      unit,
      reason: `Expected bytes [${startByte}..${startByte + byteLength - 1}], payload only has ${frame.payloadBytes.length} bytes`,
    };
  }

  const slice = frame.payloadBytes.slice(startByte, startByte + byteLength);
  const extractedHex = slice.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');

  let rawUnsigned = 0;
  if (rule.endianness === 'LITTLE_ENDIAN') {
    for (let i = slice.length - 1; i >= 0; i--) {
      rawUnsigned = rawUnsigned * 256 + slice[i];
    }
  } else {
    for (let i = 0; i < slice.length; i++) {
      rawUnsigned = rawUnsigned * 256 + slice[i];
    }
  }

  let workingBigInt = BigInt(rawUnsigned);
  const cleanMask = normalizeBitMaskHex(rule.bitMaskHex);
  let effectiveBits = byteLength * 8;

  if (cleanMask) {
    const maskBig = BigInt(`0x${cleanMask}`);
    workingBigInt = workingBigInt & maskBig;
    const shiftedMask = maskBig >> BigInt(Math.max(0, Math.min(31, Math.trunc(rule.bitShift || 0))));
    if (shiftedMask > 0n) {
      effectiveBits = shiftedMask.toString(2).length;
    }
  }

  const bitShift = Math.max(0, Math.min(31, Math.trunc(rule.bitShift || 0)));
  if (bitShift > 0) {
    workingBigInt = workingBigInt >> BigInt(bitShift);
  }

  const maskedInt = Number(workingBigInt);
  let signedInt = maskedInt;

  if (rule.signed && effectiveBits >= 2) {
    const signThreshold = 2 ** (effectiveBits - 1);
    const fullRange = 2 ** effectiveBits;
    if (signedInt >= signThreshold) {
      signedInt -= fullRange;
    }
  }

  const scale = Number.isFinite(rule.scale) ? rule.scale : 1;
  const offset = Number.isFinite(rule.offset) ? rule.offset : 0;
  const scaledValue = Number((signedInt * scale + offset).toFixed(6));
  const roundedValue = roundDecodedMetric(rule.targetMetric, scaledValue);

  if (
    !Number.isFinite(scaledValue) ||
    (rule.minValid !== null && rule.minValid !== undefined && scaledValue < rule.minValid) ||
    (rule.maxValid !== null && rule.maxValid !== undefined && scaledValue > rule.maxValid)
  ) {
    return {
      ruleId: rule.id,
      ruleName: rule.name,
      protocolMode: rule.protocolMode,
      matchIdentifier: rule.matchIdentifier,
      targetMetric: rule.targetMetric,
      j1939Pgn: rule.j1939Pgn,
      j1939Spn: rule.j1939Spn,
      matchedFrame: frame.rawLine,
      matched: true,
      status: 'OUT_OF_RANGE',
      extractedHex,
      rawUnsignedInt: rawUnsigned,
      maskedInt,
      signedInt,
      scaledValue,
      roundedValue,
      unit,
      reason: `Decoded value ${scaledValue} ${unit} outside valid bounds [${rule.minValid ?? '-∞'} .. ${rule.maxValid ?? '+∞'}]`,
    };
  }

  return {
    ruleId: rule.id,
    ruleName: rule.name,
    protocolMode: rule.protocolMode,
    matchIdentifier: rule.matchIdentifier,
    targetMetric: rule.targetMetric,
    j1939Pgn: rule.j1939Pgn,
    j1939Spn: rule.j1939Spn,
    matchedFrame: frame.rawLine,
    matched: true,
    status: 'DECODED',
    extractedHex,
    rawUnsignedInt: rawUnsigned,
    maskedInt,
    signedInt,
    scaledValue,
    roundedValue,
    unit,
  };
}

export function decodeCustomCanFrames(
  rawLines: string[],
  rules: CanPidMappingRule[]
): {
  metrics: Partial<Record<CanTargetMetric, number>>;
  steps: CustomCanDecodeStep[];
  matchedRuleIds: string[];
} {
  const metrics: Partial<Record<CanTargetMetric, number>> = {};
  const steps: CustomCanDecodeStep[] = [];
  const matchedRuleIds = new Set<string>();

  const activeRules = rules.filter((r) => r.isActive);
  if (activeRules.length === 0 || rawLines.length === 0) {
    return { metrics, steps, matchedRuleIds: [] };
  }

  const parsedFrames = rawLines
    .flatMap((line) => line.split('|'))
    .map((line) => parseRawCanLine(line))
    .filter((f): f is ParsedCanFrame => Boolean(f));

  for (const frame of parsedFrames) {
    for (const rule of activeRules) {
      const step = evaluateRuleAgainstParsedFrame(rule, frame);
      if (step.matched) {
        steps.push(step);
        if (step.status === 'DECODED' && step.roundedValue !== null) {
          metrics[rule.targetMetric] = step.roundedValue;
          matchedRuleIds.add(rule.id);
        }
      }
    }
  }

  return {
    metrics,
    steps,
    matchedRuleIds: Array.from(matchedRuleIds),
  };
}

export function extractMode22PollCommands(rules: CanPidMappingRule[]): string[] {
  const cmds = new Set<string>();
  for (const rule of rules) {
    if (!rule.isActive || rule.protocolMode !== 'OBD_MODE22') continue;
    const clean = normalizeHexIdentifier(rule.matchIdentifier);
    const pidPart = clean.includes(':') ? clean.split(':', 2)[1] : clean;
    const fullCmd = pidPart.startsWith('22') && pidPart.length === 6 ? pidPart : `22${pidPart}`;
    if (/^22[0-9A-F]{4}$/.test(fullCmd)) {
      cmds.add(fullCmd);
    }
  }
  return Array.from(cmds);
}

/**
 * Encodes a numeric engineering value into a valid raw CAN / OBD Mode 22 hex frame
 * using a custom PID rule, enabling realistic sandbox & live verification tests.
 */
export function buildSampleFrameForRule(rule: CanPidMappingRule, engineeringValue: number): string {
  const scale = rule.scale !== 0 ? rule.scale : 1;
  const offset = rule.offset || 0;
  const rawAfterShift = Math.max(0, Math.round((engineeringValue - offset) / scale));
  const bitShift = Math.max(0, Math.min(31, Math.trunc(rule.bitShift || 0)));
  let rawBeforeMask = BigInt(rawAfterShift) << BigInt(bitShift);

  const cleanMask = normalizeBitMaskHex(rule.bitMaskHex);
  if (cleanMask) {
    rawBeforeMask = rawBeforeMask & BigInt(`0x${cleanMask}`);
  }

  const byteLength = Math.max(1, Math.min(4, Math.trunc(rule.byteLength)));
  const startByte = Math.max(0, Math.min(7, Math.trunc(rule.startByte)));

  const valueBytes: number[] = [];
  let temp = Number(rawBeforeMask);
  for (let i = 0; i < byteLength; i++) {
    valueBytes.push(temp & 0xff);
    temp = Math.floor(temp / 256);
  }
  if (rule.endianness === 'BIG_ENDIAN') {
    valueBytes.reverse();
  }

  const hex = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');

  if (rule.protocolMode === 'OBD_MODE22') {
    const clean = normalizeHexIdentifier(rule.matchIdentifier);
    const [ecuRaw, pidRaw] = clean.includes(':') ? clean.split(':', 2) : ['7E8', clean];
    const pidHex = pidRaw.startsWith('22') && pidRaw.length === 6 ? pidRaw.slice(2) : pidRaw.slice(0, 4);
    const dataLen = Math.max(startByte + byteLength, byteLength);
    const data = new Array<number>(dataLen).fill(0);
    for (let i = 0; i < byteLength; i++) {
      data[startByte + i] = valueBytes[i];
    }
    const pci = 3 + data.length;
    return `${ecuRaw} ${hex(pci)} 62 ${pidHex.slice(0, 2)} ${pidHex.slice(2, 4)} ${data.map(hex).join(' ')}`;
  }

  const payload = new Array<number>(8).fill(rule.protocolMode === 'J1939_PGN' ? 0xff : 0x00);
  for (let i = 0; i < byteLength && startByte + i < 8; i++) {
    payload[startByte + i] = valueBytes[i];
  }

  let canId = normalizeHexIdentifier(rule.matchIdentifier);
  if (rule.protocolMode === 'J1939_PGN') {
    const { pgnNum, canIdHex } = normalizeJ1939TargetPgn(canId);
    if (canIdHex) {
      canId = canIdHex;
    } else if (pgnNum !== null) {
      // Build 29-bit J1939 broadcast ID with Priority 6 (0x18) + PGN + Source Address 0x00
      canId = `18${pgnNum.toString(16).toUpperCase().padStart(4, '0')}00`;
    }
  }

  return `${canId}#${payload.map(hex).join('')}`;
}
