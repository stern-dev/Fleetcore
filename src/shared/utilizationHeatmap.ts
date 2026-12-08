export type HeatmapActivityState = 'IDLE' | 'ACTIVE' | 'PEAK';

export interface HeatmapVehicleInput {
  id: string;
  registrationNumber: string;
  make?: string | null;
  model?: string | null;
  status?: string | null;
}

export interface HeatmapTripInput {
  id?: string;
  tripCode?: string | null;
  vehicleId?: string | null;
  status?: string | null;
  plannedDeparture?: string | Date | null;
  plannedArrival?: string | Date | null;
  actualDeparture?: string | Date | null;
  actualArrival?: string | Date | null;
}

export interface HeatmapTelemetryPingInput {
  vehicleId?: string | null;
  speedKmh?: number | string | null;
  recordedAt?: string | Date | null;
}

export interface UtilizationHeatmapCell {
  vehicleId: string;
  registrationNumber: string;
  vehicleLabel: string;
  vehicleStatus: string;
  hour: number;
  hourLabel: string;
  density: number;
  gpsDensity: number;
  activeMinutes: number;
  idleMinutes: number;
  tripCount: number;
  pingCount: number;
  movingPingCount: number;
  avgSpeedKmh: number;
  state: HeatmapActivityState;
}

export interface UtilizationHeatmapVehicleRow {
  vehicleId: string;
  registrationNumber: string;
  vehicleLabel: string;
  status: string;
  activeHoursCount: number;
  peakHoursCount: number;
  idleHoursCount: number;
  avgDensity: number;
  cells: UtilizationHeatmapCell[];
}

export interface UtilizationHeatmapSummary {
  peakHour: number;
  peakHourLabel: string;
  peakDensityPct: number;
  fleetActivePct: number;
  fleetIdlePct: number;
  totalVehicleHours: number;
  activeVehicleHours: number;
  idleVehicleHours: number;
  topVehicle: { registrationNumber: string; activeHoursCount: number; avgDensity: number } | null;
  mostIdleVehicle: { registrationNumber: string; idleHoursCount: number; avgDensity: number } | null;
}

export interface UtilizationHeatmapPayload {
  hours: { hour: number; label: string; shortLabel: string; fleetAvgDensity: number }[];
  vehicles: UtilizationHeatmapVehicleRow[];
  summary: UtilizationHeatmapSummary;
  generatedAt: string;
}

const ACTIVE_TRIP_STATUSES = new Set(['ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'REVIEWED']);
const HOUR_MS = 3600 * 1000;
const MAX_TRIP_SPAN_HOURS = 72;

function toValidMs(value: string | Date | null | undefined): number | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  const ms = d.getTime();
  return Number.isFinite(ms) ? ms : null;
}

export function formatHourSlot(hour: number): string {
  const h = Math.max(0, Math.min(23, Math.floor(hour)));
  return `${String(h).padStart(2, '0')}:00`;
}

export function classifyHeatmapState(density: number): HeatmapActivityState {
  if (density >= 70) return 'PEAK';
  if (density >= 25) return 'ACTIVE';
  return 'IDLE';
}

export function buildUtilizationHeatmap(params: {
  vehicles: HeatmapVehicleInput[];
  trips: HeatmapTripInput[];
  telemetryPings: HeatmapTelemetryPingInput[];
  now?: Date;
}): UtilizationHeatmapPayload {
  const nowDate = params.now ?? new Date();
  const nowMs = nowDate.getTime();
  const vehicleList = Array.isArray(params.vehicles) ? params.vehicles : [];
  const tripList = Array.isArray(params.trips) ? params.trips : [];
  const pingList = Array.isArray(params.telemetryPings) ? params.telemetryPings : [];

  interface BucketAccumulator {
    tripWeightedMinutes: number;
    tripRawMinutes: number;
    tripIds: Set<string>;
    pingCount: number;
    movingPingCount: number;
    speedSum: number;
    speedSamples: number;
  }

  const bucketsByVehicle = new Map<string, BucketAccumulator[]>();
  const ensureBuckets = (vehicleId: string): BucketAccumulator[] => {
    let arr = bucketsByVehicle.get(vehicleId);
    if (!arr) {
      arr = Array.from({ length: 24 }, () => ({
        tripWeightedMinutes: 0,
        tripRawMinutes: 0,
        tripIds: new Set<string>(),
        pingCount: 0,
        movingPingCount: 0,
        speedSum: 0,
        speedSamples: 0,
      }));
      bucketsByVehicle.set(vehicleId, arr);
    }
    return arr;
  };

  for (const v of vehicleList) {
    ensureBuckets(v.id);
  }

  // 1. Project trip dispatch windows into 24 hourly buckets
  for (let i = 0; i < tripList.length; i += 1) {
    const trip = tripList[i];
    if (!trip.vehicleId || !bucketsByVehicle.has(trip.vehicleId)) continue;
    const status = String(trip.status || '').toUpperCase();
    if (!ACTIVE_TRIP_STATUSES.has(status)) continue;

    const startMs = toValidMs(trip.actualDeparture) ?? toValidMs(trip.plannedDeparture);
    if (startMs === null) continue;

    let endMs = toValidMs(trip.actualArrival);
    if (endMs === null) {
      const plannedEnd = toValidMs(trip.plannedArrival);
      if (status === 'IN_PROGRESS') {
        endMs = Math.max(nowMs, plannedEnd ?? startMs + HOUR_MS);
      } else {
        endMs = plannedEnd ?? startMs + 2 * HOUR_MS;
      }
    }
    if (endMs <= startMs) {
      endMs = startMs + 30 * 60 * 1000;
    }

    const cappedEndMs = Math.min(endMs, startMs + MAX_TRIP_SPAN_HOURS * HOUR_MS);
    const weight = status === 'ASSIGNED' ? 0.55 : 1;
    const tripKey = trip.id || trip.tripCode || `trip-${i}`;
    const buckets = ensureBuckets(trip.vehicleId);

    const startDate = new Date(startMs);
    const firstHourFloor = new Date(
      startDate.getFullYear(),
      startDate.getMonth(),
      startDate.getDate(),
      startDate.getHours(),
      0,
      0,
      0
    ).getTime();

    for (let hStart = firstHourFloor; hStart < cappedEndMs; hStart += HOUR_MS) {
      const hEnd = hStart + HOUR_MS;
      const overlapMs = Math.min(cappedEndMs, hEnd) - Math.max(startMs, hStart);
      if (overlapMs <= 0) continue;
      const overlapMinutes = Math.min(60, overlapMs / 60000);
      const hourOfDay = new Date(hStart).getHours();
      const bucket = buckets[hourOfDay];
      bucket.tripRawMinutes = Math.min(60, bucket.tripRawMinutes + overlapMinutes);
      bucket.tripWeightedMinutes = Math.min(
        60,
        bucket.tripWeightedMinutes + overlapMinutes * weight
      );
      bucket.tripIds.add(tripKey);
    }
  }

  // 2. Fold GPS telemetry pings into 24 hourly buckets
  for (const ping of pingList) {
    if (!ping.vehicleId || !bucketsByVehicle.has(ping.vehicleId)) continue;
    const recMs = toValidMs(ping.recordedAt);
    if (recMs === null) continue;
    const hourOfDay = new Date(recMs).getHours();
    const bucket = ensureBuckets(ping.vehicleId)[hourOfDay];
    bucket.pingCount += 1;

    const speed = Number(ping.speedKmh ?? 0);
    if (Number.isFinite(speed) && speed > 2) {
      bucket.movingPingCount += 1;
      bucket.speedSum += speed;
      bucket.speedSamples += 1;
    }
  }

  // 3. Build normalized vehicle rows & cells
  const vehicleRows: UtilizationHeatmapVehicleRow[] = vehicleList.map((v) => {
    const buckets = ensureBuckets(v.id);
    const vehicleLabel = [v.make, v.model].filter(Boolean).join(' ') || 'Fleet Asset';
    const vehicleStatus = v.status || 'Available';

    const cells: UtilizationHeatmapCell[] = buckets.map((b, hour) => {
      const tripPct = Math.min(100, Math.round((b.tripWeightedMinutes / 60) * 100));
      const gpsScore =
        b.pingCount === 0
          ? 0
          : Math.min(100, b.movingPingCount * 32 + (b.pingCount - b.movingPingCount) * 12);
      const avgSpeedKmh =
        b.speedSamples > 0 ? Math.round((b.speedSum / b.speedSamples) * 10) / 10 : 0;

      const gpsDensity =
        b.pingCount === 0
          ? 0
          : Math.min(
              100,
              b.movingPingCount * 35 +
                (avgSpeedKmh > 0 ? Math.min(30, Math.round(avgSpeedKmh / 2)) : 0)
            );

      const combinedRaw = Math.max(tripPct, gpsScore, Math.round(tripPct * 0.72 + gpsScore * 0.48));
      const density = Math.min(100, combinedRaw);

      const gpsEstimatedMinutes =
        b.pingCount > 0 ? Math.min(60, b.movingPingCount * 15 + 10) : 0;
      const activeMinutes = Math.min(
        60,
        Math.round(Math.max(b.tripRawMinutes, gpsEstimatedMinutes))
      );
      const idleMinutes = Math.max(0, 60 - activeMinutes);

      return {
        vehicleId: v.id,
        registrationNumber: v.registrationNumber,
        vehicleLabel,
        vehicleStatus,
        hour,
        hourLabel: formatHourSlot(hour),
        density,
        gpsDensity,
        activeMinutes,
        idleMinutes,
        tripCount: b.tripIds.size,
        pingCount: b.pingCount,
        movingPingCount: b.movingPingCount,
        avgSpeedKmh,
        state: classifyHeatmapState(density),
      };
    });

    const activeHoursCount = cells.filter((c) => c.density >= 25).length;
    const peakHoursCount = cells.filter((c) => c.density >= 70).length;
    const idleHoursCount = 24 - activeHoursCount;
    const avgDensity =
      cells.length > 0
        ? Math.round(cells.reduce((sum, c) => sum + c.density, 0) / cells.length)
        : 0;

    return {
      vehicleId: v.id,
      registrationNumber: v.registrationNumber,
      vehicleLabel,
      status: vehicleStatus,
      activeHoursCount,
      peakHoursCount,
      idleHoursCount,
      avgDensity,
      cells,
    };
  });

  vehicleRows.sort((a, b) => {
    if (b.activeHoursCount !== a.activeHoursCount) return b.activeHoursCount - a.activeHoursCount;
    if (b.avgDensity !== a.avgDensity) return b.avgDensity - a.avgDensity;
    return a.registrationNumber.localeCompare(b.registrationNumber);
  });

  // 4. Hourly fleet averages & summary KPIs
  const hours = Array.from({ length: 24 }, (_, hour) => {
    const fleetAvgDensity =
      vehicleRows.length > 0
        ? Math.round(
            vehicleRows.reduce((sum, row) => sum + row.cells[hour].density, 0) / vehicleRows.length
          )
        : 0;
    return {
      hour,
      label: `${formatHourSlot(hour)} – ${String(hour).padStart(2, '0')}:59`,
      shortLabel: String(hour).padStart(2, '0'),
      fleetAvgDensity,
    };
  });

  let peakHourEntry = hours[0];
  for (const h of hours) {
    if (h.fleetAvgDensity > peakHourEntry.fleetAvgDensity) {
      peakHourEntry = h;
    }
  }

  const totalVehicleHours = vehicleRows.length * 24;
  const activeVehicleHours = vehicleRows.reduce((sum, r) => sum + r.activeHoursCount, 0);
  const idleVehicleHours = Math.max(0, totalVehicleHours - activeVehicleHours);
  const fleetActivePct =
    totalVehicleHours > 0 ? Math.round((activeVehicleHours / totalVehicleHours) * 100) : 0;
  const fleetIdlePct = totalVehicleHours > 0 ? 100 - fleetActivePct : 0;

  const topVehicle =
    vehicleRows.length > 0
      ? {
          registrationNumber: vehicleRows[0].registrationNumber,
          activeHoursCount: vehicleRows[0].activeHoursCount,
          avgDensity: vehicleRows[0].avgDensity,
        }
      : null;

  const idleSorted = [...vehicleRows].sort((a, b) => {
    if (b.idleHoursCount !== a.idleHoursCount) return b.idleHoursCount - a.idleHoursCount;
    return a.avgDensity - b.avgDensity;
  });
  const mostIdleVehicle =
    idleSorted.length > 0
      ? {
          registrationNumber: idleSorted[0].registrationNumber,
          idleHoursCount: idleSorted[0].idleHoursCount,
          avgDensity: idleSorted[0].avgDensity,
        }
      : null;

  return {
    hours,
    vehicles: vehicleRows,
    summary: {
      peakHour: peakHourEntry.hour,
      peakHourLabel: peakHourEntry.label,
      peakDensityPct: peakHourEntry.fleetAvgDensity,
      fleetActivePct,
      fleetIdlePct,
      totalVehicleHours,
      activeVehicleHours,
      idleVehicleHours,
      topVehicle,
      mostIdleVehicle,
    },
    generatedAt: nowDate.toISOString(),
  };
}
