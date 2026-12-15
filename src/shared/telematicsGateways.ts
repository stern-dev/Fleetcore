import type { Obd2MetricInput } from './obd2.ts';

export type GatewayProviderPreset = 'GENERIC' | 'TELTONIKA' | 'QUECLINK' | 'CALAMP';

export interface GatewayPresetDefinition {
  id: GatewayProviderPreset;
  label: string;
  vendorName: string;
  defaultHardwareModel: string;
  deviceIdLabel: string;
  protocolNote: string;
  samplePayload: (opts: { registrationNumber?: string; externalDeviceId?: string }) => Record<string, unknown>;
}

export const GATEWAY_PROVIDER_PRESETS: Record<GatewayProviderPreset, GatewayPresetDefinition> = {
  GENERIC: {
    id: 'GENERIC',
    label: 'Generic OBD-II / Raw CAN',
    vendorName: 'FleetCore Standard Webhook',
    defaultHardwareModel: 'ELM327 / CAN-Bus HTTP Relay',
    deviceIdLabel: 'Device Serial / IMEI',
    protocolNote: 'Accepts normalized SAE J1979 metrics or pipe/array raw hex Mode 01 & Mode 03 CAN frames.',
    samplePayload: ({ registrationNumber, externalDeviceId }) => ({
      ...(externalDeviceId ? { deviceId: externalDeviceId } : { registrationNumber: registrationNumber || 'KDK 412T' }),
      source: 'HARDWARE_CAN',
      rpm: 1920,
      speedKmh: 68,
      coolantTempC: 88.4,
      fuelRateLph: 15.8,
      fuelLevelPct: 72.5,
      batteryVoltage: 14.1,
      engineLoadPct: 54.0,
      rawFrames: ['41 0C 1E 00', '41 0D 44', '41 05 80', '41 5E 01 3C'],
    }),
  },
  TELTONIKA: {
    id: 'TELTONIKA',
    label: 'Teltonika FMB / FMC',
    vendorName: 'Teltonika Telematics',
    defaultHardwareModel: 'FMB003 / FMC003 / FMB920 + OBD-II',
    deviceIdLabel: '15-Digit IMEI',
    protocolNote: 'Maps Teltonika AVL IO telemetry JSON (imei, sp, rpm/io36, io32 coolant, io48 fuel, io66 voltage, io115 fuel rate).',
    samplePayload: ({ externalDeviceId, registrationNumber }) => ({
      imei: externalDeviceId || '352093089412781',
      ...(registrationNumber ? { registrationNumber } : {}),
      ts: new Date().toISOString(),
      io: {
        sp: 72,
        rpm: 2040,
        io32: 89.2,
        io48: 68.5,
        io66: 14120, // mV
        io115: 16.2,
        io31: 58,
      },
      dtcs: [],
    }),
  },
  QUECLINK: {
    id: 'QUECLINK',
    label: 'Queclink GV Series',
    vendorName: 'Queclink Wireless Solutions',
    defaultHardwareModel: 'GV500MAP / GV350CEU',
    deviceIdLabel: 'Unique Device ID / IMEI',
    protocolNote: 'Maps Queclink OBD-II JSON relay payloads (uniqueId, rpm, spd, ect, fli, fcr, vbat, mil, dtc).',
    samplePayload: ({ externalDeviceId, registrationNumber }) => ({
      uniqueId: externalDeviceId || '864920051184920',
      ...(registrationNumber ? { registrationNumber } : {}),
      reportType: 'GTOBD',
      spd: 64,
      rpm: 1780,
      ect: 86.5,
      fli: 74.0,
      fcr: 14.6,
      vbat: 13.95,
      mil: false,
      dtc: [],
    }),
  },
  CALAMP: {
    id: 'CALAMP',
    label: 'CalAmp LMU Series',
    vendorName: 'CalAmp',
    defaultHardwareModel: 'LMU-3030 / LMU-4233',
    deviceIdLabel: 'ESN / Mobile ID',
    protocolNote: 'Maps CalAmp LM Direct JSON relays containing esn and nested obd engine diagnostic objects.',
    samplePayload: ({ externalDeviceId, registrationNumber }) => ({
      esn: externalDeviceId || '482019440182',
      ...(registrationNumber ? { registrationNumber } : {}),
      obd: {
        rpm: 1860,
        speedKph: 70,
        coolantC: 87.8,
        fuelPct: 65.2,
        fuelRateLph: 15.1,
        batteryV: 14.05,
        engineLoadPct: 49.5,
        dtcs: [],
      },
    }),
  },
};

export function normalizeGatewaySlug(input: string): string {
  const clean = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return clean.length >= 3 ? clean : `gw-${clean || 'telematics'}`;
}

export function normalizeIpAddress(rawIp: string | null | undefined): string {
  if (!rawIp) return '';
  let ip = String(rawIp).split(',')[0].trim();
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice('::ffff:'.length);
  }
  if (ip === '::1') return '127.0.0.1';
  // Strip port if IPv4:port
  const portMatch = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(ip);
  if (portMatch) return portMatch[1];
  return ip;
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    value = ((value << 8) | n) >>> 0;
  }
  return value;
}

export function isValidIpv4OrCidr(entry: string): boolean {
  const clean = entry.trim();
  if (!clean) return false;
  if (!clean.includes('/')) {
    return ipv4ToInt(clean) !== null;
  }
  const [ipPart, maskPart, ...extra] = clean.split('/');
  if (extra.length > 0 || !/^\d{1,2}$/.test(maskPart)) return false;
  const maskBits = Number(maskPart);
  if (maskBits < 0 || maskBits > 32) return false;
  return ipv4ToInt(ipPart) !== null;
}

export function isIpAllowedByAllowlist(rawIp: string | null | undefined, allowlist: string[] | null | undefined): boolean {
  if (!allowlist || allowlist.length === 0) return true;
  const cleanIp = normalizeIpAddress(rawIp);
  const ipNum = ipv4ToInt(cleanIp);
  if (ipNum === null) return false;

  for (const ruleRaw of allowlist) {
    const rule = ruleRaw.trim();
    if (!rule) continue;
    if (!rule.includes('/')) {
      const target = ipv4ToInt(rule);
      if (target !== null && target === ipNum) return true;
      continue;
    }
    const [cidrIp, maskStr] = rule.split('/');
    const cidrNum = ipv4ToInt(cidrIp);
    const maskBits = Number(maskStr);
    if (cidrNum === null || Number.isNaN(maskBits) || maskBits < 0 || maskBits > 32) continue;
    const mask = maskBits === 0 ? 0 : (~0 << (32 - maskBits)) >>> 0;
    if ((ipNum & mask) === (cidrNum & mask)) return true;
  }
  return false;
}

export function parseIpAllowlistText(raw: string): { entries: string[]; invalid: string[] } {
  const tokens = raw
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const unique = Array.from(new Set(tokens));
  const invalid = unique.filter((entry) => !isValidIpv4OrCidr(entry));
  return {
    entries: unique.filter((entry) => isValidIpv4OrCidr(entry)),
    invalid,
  };
}

export interface AdaptedGatewayFrame extends Obd2MetricInput {
  registrationNumber?: string;
  chassisNumber?: string;
  externalDeviceId?: string;
  firmwareVersion?: string;
  otaStatus?: string;
  otaError?: string;
  lat?: number;
  lng?: number;
  heading?: number;
}

function asOptionalNum(v: unknown): number | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function asDtcArray(v: unknown): string[] | undefined {
  if (Array.isArray(v)) {
    const list = v.map((item) => String(item).trim().toUpperCase()).filter(Boolean);
    return list;
  }
  if (typeof v === 'string' && v.trim()) {
    return v
      .split(/[\s,|]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
  }
  return undefined;
}

function adaptSingleRecord(rec: Record<string, unknown>, _preset?: GatewayProviderPreset): AdaptedGatewayFrame {
  const io = (rec.io && typeof rec.io === 'object' ? rec.io : (rec.state as any)?.reported?.io || {}) as Record<string, unknown>;
  const obd = (rec.obd && typeof rec.obd === 'object' ? rec.obd : {}) as Record<string, unknown>;

  const externalDeviceId =
    [rec.externalDeviceId, rec.deviceId, rec.imei, rec.uniqueId, rec.esn, rec.serialNumber]
      .find((v) => typeof v === 'string' && v.trim().length > 0)
      ?.toString()
      .trim() || undefined;

  const registrationNumber =
    [rec.registrationNumber, rec.plate, rec.vehicleReg]
      .find((v) => typeof v === 'string' && v.trim().length > 0)
      ?.toString()
      .trim() || undefined;

  const chassisNumber =
    [rec.chassisNumber, rec.vin]
      .find((v) => typeof v === 'string' && v.trim().length > 0)
      ?.toString()
      .trim() || undefined;

  // Teltonika io66 can be mV (> 1000) -> convert to Volts
  const rawIo66 = asOptionalNum(io.io66 ?? io.extVoltage);
  const teltonikaVoltage = rawIo66 !== undefined ? (rawIo66 > 100 ? Number((rawIo66 / 1000).toFixed(2)) : rawIo66) : undefined;

  const rpm = asOptionalNum(rec.rpm ?? io.rpm ?? io.io36 ?? obd.rpm);
  const speedKmh = asOptionalNum(rec.speedKmh ?? rec.spd ?? io.sp ?? io.speed ?? obd.speedKph ?? obd.speedKmh);
  const coolantTempC = asOptionalNum(rec.coolantTempC ?? rec.ect ?? io.io32 ?? io.coolantTemp ?? obd.coolantC ?? obd.coolantTempC);
  const fuelLevelPct = asOptionalNum(rec.fuelLevelPct ?? rec.fli ?? io.io48 ?? io.fuelLevel ?? obd.fuelPct ?? obd.fuelLevelPct);
  const fuelRateLph = asOptionalNum(rec.fuelRateLph ?? rec.fcr ?? io.io115 ?? io.fuelRate ?? obd.fuelRateLph);
  const batteryVoltage = asOptionalNum(rec.batteryVoltage ?? rec.vbat ?? teltonikaVoltage ?? obd.batteryV ?? obd.batteryVoltage);
  const engineLoadPct = asOptionalNum(rec.engineLoadPct ?? io.io31 ?? io.engineLoad ?? obd.engineLoadPct);
  const mafGramsPerSec = asOptionalNum(rec.mafGramsPerSec ?? io.maf ?? obd.maf);
  const throttlePct = asOptionalNum(rec.throttlePct ?? io.throttle ?? obd.throttlePct);
  const intakeTempC = asOptionalNum(rec.intakeTempC ?? io.intakeTemp ?? obd.intakeTempC);
  const odometerKm = asOptionalNum(rec.odometerKm ?? io.odometerKm ?? obd.odometerKm);

  const activeDtcs = asDtcArray(rec.activeDtcs ?? rec.dtcs ?? rec.dtc ?? io.dtcs ?? obd.dtcs);
  const milOn =
    typeof rec.milOn === 'boolean'
      ? rec.milOn
      : typeof rec.mil === 'boolean'
        ? rec.mil
        : undefined;

  const rawFrameList =
    Array.isArray(rec.rawFrames)
      ? rec.rawFrames
      : Array.isArray(rec.canFrames)
        ? rec.canFrames
        : Array.isArray(io.canFrames)
          ? io.canFrames
          : Array.isArray(obd.rawFrames)
            ? obd.rawFrames
            : null;

  const rawFrames = rawFrameList
    ? rawFrameList.map((f) => String(f)).filter(Boolean)
    : typeof rec.rawFrameHex === 'string' && rec.rawFrameHex.trim()
      ? rec.rawFrameHex.split('|').map((s) => s.trim()).filter(Boolean)
      : undefined;

  const firmwareVersion =
    [rec.firmwareVersion, rec.fwVersion, rec.fw, rec.ver, io.fw, io.ver, obd.fw, obd.fwVersion]
      .find((v) => typeof v === 'string' && v.trim().length > 0)
      ?.toString()
      .trim() || undefined;

  const otaStatus =
    [rec.otaStatus, rec.fotaStatus]
      .find((v) => typeof v === 'string' && v.trim().length > 0)
      ?.toString()
      .trim()
      .toUpperCase() || undefined;

  const otaError =
    [rec.otaError, rec.fotaError]
      .find((v) => typeof v === 'string' && v.trim().length > 0)
      ?.toString()
      .trim() || undefined;

  const gpsObj = (rec.gps && typeof rec.gps === 'object' ? rec.gps : {}) as Record<string, unknown>;
  const lat = asOptionalNum(rec.lat ?? rec.latitude ?? gpsObj.lat ?? gpsObj.latitude ?? io.lat);
  const lng = asOptionalNum(rec.lng ?? rec.lon ?? rec.longitude ?? gpsObj.lng ?? gpsObj.lon ?? gpsObj.longitude ?? io.lng);
  const heading = asOptionalNum(rec.heading ?? rec.angle ?? gpsObj.heading ?? io.angle);

  return {
    vehicleId: typeof rec.vehicleId === 'string' ? rec.vehicleId : undefined,
    tripId: typeof rec.tripId === 'string' ? rec.tripId : undefined,
    registrationNumber,
    chassisNumber,
    externalDeviceId,
    firmwareVersion,
    otaStatus,
    otaError,
    lat: lat !== undefined && lat >= -90 && lat <= 90 ? lat : undefined,
    lng: lng !== undefined && lng >= -180 && lng <= 180 ? lng : undefined,
    heading: heading !== undefined && heading >= 0 && heading <= 360 ? Math.round(heading) : undefined,
    source:
      rec.source === 'ELM327_BLE' || rec.source === 'ELM327_SERIAL' || rec.source === 'SIMULATED'
        ? rec.source
        : 'HARDWARE_CAN',
    rpm,
    speedKmh,
    coolantTempC,
    intakeTempC,
    engineLoadPct,
    throttlePct,
    mafGramsPerSec,
    fuelRateLph,
    fuelLevelPct,
    batteryVoltage,
    odometerKm,
    milOn,
    activeDtcs,
    rawFrames,
    rawFrameHex: typeof rec.rawFrameHex === 'string' ? rec.rawFrameHex : undefined,
    recordedAt: typeof rec.recordedAt === 'string' ? rec.recordedAt : typeof rec.ts === 'string' ? rec.ts : undefined,
  };
}

export function adaptIncomingProviderPayload(
  body: unknown,
  preset?: GatewayProviderPreset
): AdaptedGatewayFrame[] {
  if (!body || typeof body !== 'object') return [];
  const obj = body as Record<string, unknown>;
  if (Array.isArray(obj.frames)) {
    return obj.frames
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => adaptSingleRecord(item, preset));
  }
  if (Array.isArray(obj.records)) {
    return obj.records
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => adaptSingleRecord(item, preset));
  }
  return [adaptSingleRecord(obj, preset)];
}
