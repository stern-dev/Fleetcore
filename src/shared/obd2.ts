import {
  decodeCustomCanFrames,
  type CanPidMappingRule,
} from './canPidMappings.ts';

export type TelematicsSource = 'HARDWARE_CAN' | 'ELM327_BLE' | 'ELM327_SERIAL' | 'SIMULATED';

export interface DtcCatalogEntry {
  code: string;
  title: string;
  description: string;
  severity: 'WARNING' | 'CRITICAL';
  recommendedService: string;
}

const DTC_CATALOG: Record<string, Omit<DtcCatalogEntry, 'code'>> = {
  P0217: {
    title: 'Engine Coolant Overtemperature Condition',
    description: 'Coolant temperature exceeded safe operating threshold. Risk of head gasket or cylinder thermal damage.',
    severity: 'CRITICAL',
    recommendedService: 'Cooling system pressure test, thermostat & radiator fan inspection',
  },
  P0300: {
    title: 'Random / Multiple Cylinder Misfire Detected',
    description: 'Irregular combustion detected across cylinders under load, increasing unburnt fuel consumption.',
    severity: 'CRITICAL',
    recommendedService: 'Fuel injector balance check, ignition/compression diagnostics',
  },
  P0087: {
    title: 'Fuel Rail / System Pressure Too Low',
    description: 'Common-rail fuel delivery pressure dropped below ECM target. Potential clogged filter or high-pressure pump wear.',
    severity: 'CRITICAL',
    recommendedService: 'Primary/secondary fuel filter replacement & rail pressure test',
  },
  P0299: {
    title: 'Turbocharger / Supercharger Underboost',
    description: 'Boost pressure below commanded curve, causing sluggish acceleration and elevated soot/fuel burn.',
    severity: 'WARNING',
    recommendedService: 'Inspect intercooler hoses, wastegate actuator, and turbo vanes',
  },
  P0171: {
    title: 'System Too Lean (Bank 1)',
    description: 'Air-fuel ratio running lean due to vacuum leak, MAF drift, or fuel delivery restriction.',
    severity: 'WARNING',
    recommendedService: 'MAF sensor cleaning, intake leak smoke test & fuel trim check',
  },
  P0401: {
    title: 'Exhaust Gas Recirculation Flow Insufficient',
    description: 'EGR valve or cooler passage restricted, elevating combustion temperatures and NOx emissions.',
    severity: 'WARNING',
    recommendedService: 'EGR valve and cooler decarbonization service',
  },
  P0420: {
    title: 'Catalyst System Efficiency Below Threshold',
    description: 'Aftertreatment conversion efficiency degraded; check downstream oxygen/NOx sensors and DPF.',
    severity: 'WARNING',
    recommendedService: 'Exhaust aftertreatment & sensor diagnostics',
  },
  P0562: {
    title: 'Charging System Voltage Low',
    description: 'Control module voltage dropped below 11.8V; alternator output or battery bank failing.',
    severity: 'CRITICAL',
    recommendedService: 'Alternator output test, belt tension & battery load test',
  },
  P20EE: {
    title: 'SCR NOx Catalyst Efficiency Below Threshold',
    description: 'AdBlue/DEF dosing or SCR conversion below regulatory threshold; may trigger engine derate.',
    severity: 'WARNING',
    recommendedService: 'DEF injector & SCR catalyst inspection',
  },
  U0100: {
    title: 'Lost Communication With ECM / PCM',
    description: 'Intermittent CAN-High / CAN-Low bus drop between telematics gateway and engine control module.',
    severity: 'CRITICAL',
    recommendedService: 'Inspect J1939/OBD-II harness, termination resistors & ECM grounds',
  },
};

export function describeDtcCode(rawCode: string): DtcCatalogEntry {
  const code = rawCode.trim().toUpperCase();
  const known = DTC_CATALOG[code];
  if (known) {
    return { code, ...known };
  }

  const prefix = code[0];
  const subsystem =
    prefix === 'P'
      ? 'Powertrain / Engine & Transmission'
      : prefix === 'C'
        ? 'Chassis / ABS & Stability'
        : prefix === 'B'
          ? 'Body / Cabin Electronics'
          : prefix === 'U'
            ? 'CAN Network Communication'
            : 'Vehicle Diagnostic';

  const isCritical = prefix === 'U' || /^P0(2|3|5|6)/.test(code);
  return {
    code,
    title: `${subsystem} Fault (${code})`,
    description: `Active SAE J2012 trouble code ${code} reported on OBD-II CAN bus.`,
    severity: isCritical ? 'CRITICAL' : 'WARNING',
    recommendedService: `Run full OBD-II scan tool diagnostics for ${code}`,
  };
}

export interface Obd2MetricInput {
  vehicleId?: string;
  tripId?: string | null;
  source?: TelematicsSource;
  rpm?: number;
  speedKmh?: number;
  coolantTempC?: number | null;
  intakeTempC?: number | null;
  engineLoadPct?: number | null;
  throttlePct?: number | null;
  mafGramsPerSec?: number | null;
  fuelRateLph?: number | null;
  fuelLevelPct?: number | null;
  batteryVoltage?: number | null;
  odometerKm?: number | null;
  milOn?: boolean;
  activeDtcs?: string[];
  rawFrames?: string[];
  rawFrameHex?: string | null;
  fuelType?: string;
  recordedAt?: string;
}

export interface NormalizedTelemetry {
  source: TelematicsSource;
  rpm: number;
  speedKmh: number;
  coolantTempC: number | null;
  intakeTempC: number | null;
  engineLoadPct: number | null;
  throttlePct: number | null;
  mafGramsPerSec: number | null;
  fuelRateLph: number;
  instantKmPerL: number;
  fuelLevelPct: number | null;
  batteryVoltage: number | null;
  odometerKm: number | null;
  milOn: boolean;
  activeDtcs: string[];
  rawFrameHex: string | null;
}

export interface DiagnosticFinding {
  alertType: 'DTC_FAULT' | 'COOLANT_OVERHEAT' | 'LOW_VOLTAGE' | 'FUEL_BURN_ANOMALY' | 'EXCESSIVE_IDLE';
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  dtcCode: string | null;
  title: string;
  description: string;
  metricValue: string;
  dedupKey: string;
}

function decodeDtcBytes(b1: number, b2: number): string | null {
  if (b1 === 0 && b2 === 0) return null;
  const categories = ['P', 'C', 'B', 'U'];
  const cat = categories[(b1 >> 6) & 0x03];
  const d1 = (b1 >> 4) & 0x03;
  const d2 = b1 & 0x0f;
  const d3 = (b2 >> 4) & 0x0f;
  const d4 = b2 & 0x0f;
  return `${cat}${d1}${d2.toString(16).toUpperCase()}${d3.toString(16).toUpperCase()}${d4.toString(16).toUpperCase()}`;
}

/**
 * Decodes raw ASCII hex ELM327 / OBD-II CAN response lines into structured metrics & DTCs.
 * Supports standard responses (`41 0C 1A F8`), 11-bit CAN ID prefixes (`7E8 04 41 0C 1A F8`),
 * and Mode 03 DTC frames (`43 03 00 02 17`).
 */
export function decodeRawCanFrames(
  rawLines: string[],
  customRules: CanPidMappingRule[] = []
): Partial<Obd2MetricInput> & { matchedCustomRuleIds?: string[] } {
  const out: Partial<Obd2MetricInput> & { matchedCustomRuleIds?: string[] } = {};
  const dtcSet = new Set<string>();
  const cleanedLines: string[] = [];

  const customDecoded =
    customRules.length > 0
      ? decodeCustomCanFrames(rawLines, customRules)
      : { metrics: {}, steps: [], matchedRuleIds: [] };
  const customMatchedLines = new Set(customDecoded.steps.map((s) => s.matchedFrame));

  for (const rawLine of rawLines) {
    const clean = rawLine.replace(/>/g, ' ').trim();
    if (!clean || /NO DATA|SEARCHING|STOPPED|OK|ELM327|AT/i.test(clean)) continue;
    cleanedLines.push(clean);
    if (customMatchedLines.has(clean)) continue;

    // Tokenize hex bytes (strip optional 3-char CAN header + PCI length byte like "7E8 04 41 ...")
    let tokens = clean
      .split(/[\s,]+/)
      .map((t) => t.trim().toUpperCase())
      .filter((t) => /^[0-9A-F]{2,4}$/.test(t));

    if (tokens.length >= 3 && /^[0-9A-F]{3}$/.test(tokens[0])) {
      // Remove 11-bit CAN arbitration ID (e.g., 7E8) and ISO-TP length byte if present
      tokens = tokens.slice(1);
      if (tokens.length >= 2 && /^[0-9A-F]{2}$/.test(tokens[0]) && ['41', '43', '49'].includes(tokens[1])) {
        tokens = tokens.slice(1);
      }
    }

    const bytes = tokens
      .filter((t) => /^[0-9A-F]{2}$/.test(t))
      .map((t) => Number.parseInt(t, 16));

    if (bytes.length < 2) continue;

    // Mode 03 Stored DTCs: 43 [count or DTC pairs...]
    if (bytes[0] === 0x43) {
      // ELM327 CAN (ISO 15765) sends byte[1] as number of DTCs or first byte depending on protocol.
      // Handle both even-byte (43 A1 B1 A2 B2) and ISO-TP count-prefixed (43 02 03 00 02 17) payloads.
      const startIndex = bytes.length % 2 === 0 ? 2 : 1;
      for (let i = startIndex; i + 1 < bytes.length; i += 2) {
        const dtc = decodeDtcBytes(bytes[i], bytes[i + 1]);
        if (dtc) dtcSet.add(dtc);
      }
      continue;
    }

    // Mode 01 Current Powertrain Data: 41 <PID> <A> [B] [C] [D]
    if (bytes[0] === 0x41) {
      let idx = 1;
      while (idx < bytes.length - 1) {
        const pid = bytes[idx];
        const A = bytes[idx + 1];
        const B = bytes[idx + 2] ?? 0;
        const C = bytes[idx + 3] ?? 0;
        const D = bytes[idx + 4] ?? 0;

        switch (pid) {
          case 0x01:
            out.milOn = (A & 0x80) !== 0;
            idx += 5;
            break;
          case 0x04:
            out.engineLoadPct = Number(((A * 100) / 255).toFixed(1));
            idx += 2;
            break;
          case 0x05:
            out.coolantTempC = A - 40;
            idx += 2;
            break;
          case 0x0c:
            out.rpm = Math.round(((A * 256) + B) / 4);
            idx += 3;
            break;
          case 0x0d:
            out.speedKmh = A;
            idx += 2;
            break;
          case 0x0f:
            out.intakeTempC = A - 40;
            idx += 2;
            break;
          case 0x10:
            out.mafGramsPerSec = Number((((A * 256) + B) / 100).toFixed(2));
            idx += 3;
            break;
          case 0x11:
            out.throttlePct = Number(((A * 100) / 255).toFixed(1));
            idx += 2;
            break;
          case 0x2f:
            out.fuelLevelPct = Number(((A * 100) / 255).toFixed(1));
            idx += 2;
            break;
          case 0x42:
            out.batteryVoltage = Number((((A * 256) + B) / 1000).toFixed(2));
            idx += 3;
            break;
          case 0x5e:
            out.fuelRateLph = Number((((A * 256) + B) / 20).toFixed(2));
            idx += 3;
            break;
          case 0xa6:
            out.odometerKm = Math.round((((A << 24) >>> 0) + (B << 16) + (C << 8) + D) / 10);
            idx += 5;
            break;
          default:
            idx = bytes.length;
            break;
        }
      }
    }
  }

  // Apply decoded custom CAN / J1939 / Mode 22 PID metrics with priority over fallback Mode 01 bytes
  if (customDecoded.metrics.rpm !== undefined) out.rpm = customDecoded.metrics.rpm;
  if (customDecoded.metrics.speedKmh !== undefined) out.speedKmh = customDecoded.metrics.speedKmh;
  if (customDecoded.metrics.coolantTempC !== undefined) out.coolantTempC = customDecoded.metrics.coolantTempC;
  if (customDecoded.metrics.engineLoadPct !== undefined) out.engineLoadPct = customDecoded.metrics.engineLoadPct;
  if (customDecoded.metrics.fuelRateLph !== undefined) out.fuelRateLph = customDecoded.metrics.fuelRateLph;
  if (customDecoded.metrics.fuelLevelPct !== undefined) out.fuelLevelPct = customDecoded.metrics.fuelLevelPct;
  if (customDecoded.metrics.batteryVoltage !== undefined) out.batteryVoltage = customDecoded.metrics.batteryVoltage;
  if (customDecoded.metrics.odometerKm !== undefined) out.odometerKm = customDecoded.metrics.odometerKm;
  if (customDecoded.matchedRuleIds.length > 0) {
    out.matchedCustomRuleIds = customDecoded.matchedRuleIds;
  }

  if (dtcSet.size > 0) {
    out.activeDtcs = Array.from(dtcSet);
  }
  if (cleanedLines.length > 0) {
    out.rawFrameHex = cleanedLines.join(' | ').slice(0, 500);
  }
  return out;
}

export function normalizeTelemetryFrame(
  input: Obd2MetricInput,
  customRules: CanPidMappingRule[] = []
): NormalizedTelemetry {
  const rawFrameList =
    Array.isArray(input.rawFrames) && input.rawFrames.length > 0
      ? input.rawFrames
      : customRules.length > 0 && typeof input.rawFrameHex === 'string' && input.rawFrameHex.trim()
        ? input.rawFrameHex
            .split('|')
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
  const decoded =
    rawFrameList.length > 0 ? decodeRawCanFrames(rawFrameList, customRules) : {};

  const mergedDtcSet = new Set<string>();
  for (const code of [...(decoded.activeDtcs || []), ...(input.activeDtcs || [])]) {
    const clean = code.trim().toUpperCase();
    if (/^[PCBU][0-9A-F]{4}$/.test(clean)) {
      mergedDtcSet.add(clean);
    }
  }

  const rpm = Math.max(0, Math.min(9000, Math.round(input.rpm ?? decoded.rpm ?? 0)));
  const speedKmh = Math.max(0, Math.min(240, Number((input.speedKmh ?? decoded.speedKmh ?? 0).toFixed(2))));
  const coolantTempC = input.coolantTempC ?? decoded.coolantTempC ?? null;
  const intakeTempC = input.intakeTempC ?? decoded.intakeTempC ?? null;
  const engineLoadPct = input.engineLoadPct ?? decoded.engineLoadPct ?? null;
  const throttlePct = input.throttlePct ?? decoded.throttlePct ?? null;
  const mafGramsPerSec = input.mafGramsPerSec ?? decoded.mafGramsPerSec ?? null;
  const fuelLevelPct = input.fuelLevelPct ?? decoded.fuelLevelPct ?? null;
  const batteryVoltage = input.batteryVoltage ?? decoded.batteryVoltage ?? null;
  const odometerKm = input.odometerKm ?? decoded.odometerKm ?? null;
  const activeDtcs = Array.from(mergedDtcSet);
  const milOn = Boolean(input.milOn ?? decoded.milOn ?? activeDtcs.length > 0);

  let fuelRateLph = input.fuelRateLph ?? decoded.fuelRateLph ?? null;
  if (fuelRateLph === null || fuelRateLph === undefined) {
    if (mafGramsPerSec !== null && mafGramsPerSec > 0) {
      // Diesel stoichiometric/excess-air burn ~0.23 L/h per g/s MAF; Petrol ~0.329 L/h per g/s
      const factor = (input.fuelType || 'Diesel').toLowerCase() === 'petrol' ? 0.329 : 0.235;
      fuelRateLph = Number((mafGramsPerSec * factor).toFixed(2));
    } else if (rpm > 0) {
      const loadFactor = ((engineLoadPct ?? 30) / 100) * 1.4 + 0.35;
      fuelRateLph = Number(Math.max(0.8, (rpm / 1000) * 4.2 * loadFactor).toFixed(2));
    } else {
      fuelRateLph = 0;
    }
  }
  fuelRateLph = Math.max(0, Number(fuelRateLph.toFixed(2)));

  const instantKmPerL =
    speedKmh >= 3 && fuelRateLph > 0.1
      ? Number(Math.min(45, speedKmh / fuelRateLph).toFixed(2))
      : 0;

  return {
    source: input.source || 'SIMULATED',
    rpm,
    speedKmh,
    coolantTempC: coolantTempC !== null ? Number(coolantTempC.toFixed(1)) : null,
    intakeTempC: intakeTempC !== null ? Number(intakeTempC.toFixed(1)) : null,
    engineLoadPct: engineLoadPct !== null ? Number(engineLoadPct.toFixed(1)) : null,
    throttlePct: throttlePct !== null ? Number(throttlePct.toFixed(1)) : null,
    mafGramsPerSec: mafGramsPerSec !== null ? Number(mafGramsPerSec.toFixed(2)) : null,
    fuelRateLph,
    instantKmPerL,
    fuelLevelPct: fuelLevelPct !== null ? Number(fuelLevelPct.toFixed(1)) : null,
    batteryVoltage: batteryVoltage !== null ? Number(batteryVoltage.toFixed(2)) : null,
    odometerKm,
    milOn,
    activeDtcs,
    rawFrameHex: input.rawFrameHex || decoded.rawFrameHex || null,
  };
}

export function evaluateTelemetryDiagnostics(
  vehicleId: string,
  regNumber: string,
  telemetry: NormalizedTelemetry
): DiagnosticFinding[] {
  const findings: DiagnosticFinding[] = [];

  for (const code of telemetry.activeDtcs) {
    const info = describeDtcCode(code);
    findings.push({
      alertType: 'DTC_FAULT',
      severity: info.severity,
      dtcCode: info.code,
      title: `${regNumber}: ${info.code} — ${info.title}`,
      description: `${info.description} Recommended action: ${info.recommendedService}.`,
      metricValue: info.code,
      dedupKey: `dtc_${vehicleId}_${info.code}`,
    });
  }

  if (telemetry.coolantTempC !== null && telemetry.coolantTempC >= 101) {
    const isCritical = telemetry.coolantTempC >= 108;
    findings.push({
      alertType: 'COOLANT_OVERHEAT',
      severity: isCritical ? 'CRITICAL' : 'WARNING',
      dtcCode: isCritical ? 'P0217' : null,
      title: `${regNumber}: High Engine Coolant Temperature (${telemetry.coolantTempC.toFixed(1)} °C)`,
      description: isCritical
        ? 'Engine coolant reached critical thermal limit (>108 °C). Pull over safely and inspect cooling system.'
        : 'Engine coolant temperature running elevated (>101 °C) under load.',
      metricValue: `${telemetry.coolantTempC.toFixed(1)} °C`,
      dedupKey: `coolant_${vehicleId}_${isCritical ? 'CRIT' : 'WARN'}`,
    });
  }

  if (telemetry.batteryVoltage !== null && telemetry.batteryVoltage > 0 && telemetry.batteryVoltage <= 11.7) {
    const isCritical = telemetry.batteryVoltage < 11.3;
    findings.push({
      alertType: 'LOW_VOLTAGE',
      severity: isCritical ? 'CRITICAL' : 'WARNING',
      dtcCode: isCritical ? 'P0562' : null,
      title: `${regNumber}: Low Charging / Battery Voltage (${telemetry.batteryVoltage.toFixed(2)} V)`,
      description: 'Control module voltage dropped below healthy 12V/24V alternator charge floor.',
      metricValue: `${telemetry.batteryVoltage.toFixed(2)} V`,
      dedupKey: `voltage_${vehicleId}`,
    });
  }

  if (telemetry.speedKmh <= 2 && telemetry.rpm >= 600 && telemetry.fuelRateLph >= 4.2) {
    findings.push({
      alertType: 'EXCESSIVE_IDLE',
      severity: 'WARNING',
      dtcCode: null,
      title: `${regNumber}: High Idle Fuel Burn (${telemetry.fuelRateLph.toFixed(1)} L/h)`,
      description: `Vehicle stationary at ${telemetry.rpm} RPM burning ${telemetry.fuelRateLph.toFixed(1)} L/h.`,
      metricValue: `${telemetry.fuelRateLph.toFixed(1)} L/h`,
      dedupKey: `idle_${vehicleId}`,
    });
  }

  if (telemetry.speedKmh >= 35 && telemetry.instantKmPerL > 0 && telemetry.instantKmPerL < 2.1) {
    findings.push({
      alertType: 'FUEL_BURN_ANOMALY',
      severity: 'WARNING',
      dtcCode: null,
      title: `${regNumber}: Elevated Fuel Consumption (${telemetry.instantKmPerL.toFixed(2)} km/L)`,
      description: `Instant fuel economy dropped to ${telemetry.instantKmPerL.toFixed(2)} km/L at ${telemetry.speedKmh.toFixed(0)} km/h (${telemetry.fuelRateLph.toFixed(1)} L/h).`,
      metricValue: `${telemetry.instantKmPerL.toFixed(2)} km/L`,
      dedupKey: `fuelburn_${vehicleId}`,
    });
  }

  return findings;
}

export function encodeObd2PidHexSummary(t: NormalizedTelemetry): string {
  const rpmRaw = Math.max(0, Math.min(65535, Math.round(t.rpm * 4)));
  const speedRaw = Math.max(0, Math.min(255, Math.round(t.speedKmh)));
  const coolantRaw = Math.max(0, Math.min(255, Math.round((t.coolantTempC ?? 85) + 40)));
  const fuelRateRaw = Math.max(0, Math.min(65535, Math.round(t.fuelRateLph * 20)));
  const hex = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');
  const frames = [
    `41 0C ${hex((rpmRaw >> 8) & 0xff)} ${hex(rpmRaw & 0xff)}`,
    `41 0D ${hex(speedRaw)}`,
    `41 05 ${hex(coolantRaw)}`,
    `41 5E ${hex((fuelRateRaw >> 8) & 0xff)} ${hex(fuelRateRaw & 0xff)}`,
  ];
  if (t.activeDtcs.length > 0) {
    frames.push(`43 ${hex(t.activeDtcs.length)} ${t.activeDtcs.join(' ')}`);
  }
  return frames.join(' | ');
}

export type SimulatedFaultScenario = 'NONE' | 'COOLANT_SPIKE' | 'MISFIRE_P0300' | 'LOW_FUEL_RAIL_P0087' | 'LOW_VOLTAGE_P0562';

export function generateSimulatedObd2Frame(params: {
  speedKmh: number;
  fuelType?: string;
  prevFuelLevelPct?: number | null;
  prevCoolantTempC?: number | null;
  odometerKm?: number | null;
  injectFault?: SimulatedFaultScenario;
}): NormalizedTelemetry {
  const speed = Math.max(0, params.speedKmh);
  const moving = speed > 4;
  const baseRpm = moving ? Math.round(1150 + speed * 24 + (Math.random() * 140 - 70)) : Math.round(680 + Math.random() * 60);
  const engineLoadPct = moving
    ? Number(Math.min(94, 34 + speed * 0.48 + Math.random() * 14).toFixed(1))
    : Number((16 + Math.random() * 7).toFixed(1));
  const throttlePct = moving
    ? Number(Math.min(88, 22 + speed * 0.42 + Math.random() * 10).toFixed(1))
    : Number((11 + Math.random() * 3).toFixed(1));
  const mafGramsPerSec = moving
    ? Number((28 + speed * 0.68 + engineLoadPct * 0.35).toFixed(2))
    : Number((7.5 + Math.random() * 1.8).toFixed(2));

  let coolantTempC = params.prevCoolantTempC ?? 84;
  coolantTempC = Number(
    Math.min(96, Math.max(78, coolantTempC + (moving ? 0.6 : -0.3) + (Math.random() * 0.8 - 0.4))).toFixed(1)
  );
  let batteryVoltage = Number((13.9 + (Math.random() * 0.4 - 0.15)).toFixed(2));
  let fuelRateMultiplier = 1;
  const activeDtcs: string[] = [];

  if (params.injectFault === 'COOLANT_SPIKE') {
    coolantTempC = Number((110.4 + Math.random() * 2.5).toFixed(1));
    activeDtcs.push('P0217');
  } else if (params.injectFault === 'MISFIRE_P0300') {
    fuelRateMultiplier = 1.45;
    activeDtcs.push('P0300');
  } else if (params.injectFault === 'LOW_FUEL_RAIL_P0087') {
    fuelRateMultiplier = 1.3;
    activeDtcs.push('P0087');
  } else if (params.injectFault === 'LOW_VOLTAGE_P0562') {
    batteryVoltage = Number((11.15 + Math.random() * 0.2).toFixed(2));
    activeDtcs.push('P0562');
  }

  const prevLevel = params.prevFuelLevelPct ?? 74.5;
  const fuelLevelPct = Number(Math.max(6, prevLevel - (moving ? 0.12 : 0.03)).toFixed(1));

  const factor = (params.fuelType || 'Diesel').toLowerCase() === 'petrol' ? 0.329 : 0.235;
  const fuelRateLph = Number((mafGramsPerSec * factor * fuelRateMultiplier).toFixed(2));

  const normalized = normalizeTelemetryFrame({
    source: 'SIMULATED',
    rpm: baseRpm,
    speedKmh: speed,
    coolantTempC,
    intakeTempC: Number((31 + Math.random() * 6).toFixed(1)),
    engineLoadPct,
    throttlePct,
    mafGramsPerSec,
    fuelRateLph,
    fuelLevelPct,
    batteryVoltage,
    odometerKm: params.odometerKm ?? null,
    milOn: activeDtcs.length > 0,
    activeDtcs,
  });

  return {
    ...normalized,
    rawFrameHex: encodeObd2PidHexSummary(normalized),
  };
}
