import { haversineDistanceMeters } from '../shared/rbac.ts';

export type VehicleStatusFilter =
  | 'ALL'
  | 'Available'
  | 'On Trip'
  | 'Under Maintenance'
  | 'Out of Service'
  | 'Assigned';

export type TrafficCongestionLevel = 'FREE_FLOW' | 'MODERATE' | 'HEAVY';

export interface TrackingVehicle {
  id: string;
  registrationNumber?: string;
  make?: string;
  model?: string;
  status: string;
  lastLat?: string | number | null;
  lastLng?: string | number | null;
  lastSpeedKmh?: string | number | null;
  lastLocationSource?: string | null;
  fuelType?: string | null;
  currentOdometerKm?: number;
  lastRpm?: number | null;
  lastCoolantTempC?: string | number | null;
  lastFuelLevelPct?: string | number | null;
  lastFuelRateLph?: string | number | null;
  lastInstantKmPerL?: string | number | null;
  lastBatteryVoltage?: string | number | null;
  lastEngineLoadPct?: string | number | null;
  lastTelematicsSource?: string | null;
  lastTelematicsAt?: string | null;
  activeDtcCount?: number;
}

export interface TrackingLocationPing {
  id?: string;
  vehicleId: string;
  lat: string | number;
  lng: string | number;
  speedKmh?: string | number | null;
  source?: string | null;
  recordedAt?: string | Date | null;
}

export interface TrackingGeofence {
  id: string;
  name: string;
  zoneType?: string;
  centerLat: string | number;
  centerLng: string | number;
  radiusMeters: number;
}

export interface TrafficCorridorOverlay {
  id: string;
  name: string;
  corridorCode: string;
  points: [number, number][];
  level: TrafficCongestionLevel;
  label: string;
  color: string;
  avgSpeedKmh: number;
  activeVehicleCount: number;
}

export interface VehicleTelemetryTrail {
  vehicleId: string;
  registrationNumber: string;
  status: string;
  points: [number, number][];
  latestSpeedKmh: number;
  color: string;
}

export const CORE_STATUS_FILTERS: Array<{
  key: VehicleStatusFilter;
  label: string;
  accentColor: string;
}> = [
  { key: 'ALL', label: 'All', accentColor: '#94A3B8' },
  { key: 'On Trip', label: 'On Trip', accentColor: '#38BDF8' },
  { key: 'Available', label: 'Available', accentColor: '#10B981' },
  { key: 'Under Maintenance', label: 'Maintenance', accentColor: '#F59E0B' },
  { key: 'Out of Service', label: 'Out of Service', accentColor: '#F43F5E' },
];

export const TRAFFIC_LEGEND_ITEMS: Array<{
  level: TrafficCongestionLevel;
  label: string;
  color: string;
  speedHint: string;
}> = [
  { level: 'FREE_FLOW', label: 'Free Flow', color: '#10B981', speedHint: '55+ km/h' },
  { level: 'MODERATE', label: 'Moderate', color: '#F59E0B', speedHint: '35–54 km/h' },
  { level: 'HEAVY', label: 'Heavy', color: '#F43F5E', speedHint: '<35 km/h' },
];

interface CorridorSeed {
  id: string;
  name: string;
  corridorCode: string;
  baselineSpeedKmh: number;
  points: [number, number][];
}

const KENYA_FREIGHT_CORRIDORS: CorridorSeed[] = [
  {
    id: 'mombasa-rd-icd',
    name: 'Mombasa Road / Nairobi ICD',
    corridorCode: 'A109-NBO',
    baselineSpeedKmh: 38,
    points: [
      [-1.2921, 36.8219],
      [-1.3266, 36.8895],
      [-1.402, 36.968],
      [-1.515, 37.145],
    ],
  },
  {
    id: 'northern-corridor-nakuru',
    name: 'Nairobi – Nakuru Northern Corridor',
    corridorCode: 'A104-NKU',
    baselineSpeedKmh: 58,
    points: [
      [-1.265, 36.745],
      [-1.168, 36.641],
      [-0.7172, 36.431],
      [-0.3031, 36.08],
    ],
  },
  {
    id: 'nakuru-eldoret-highway',
    name: 'Nakuru – Eldoret Transit Highway',
    corridorCode: 'A104-ELD',
    baselineSpeedKmh: 66,
    points: [
      [-0.3031, 36.08],
      [0.042, 35.724],
      [0.382, 35.425],
      [0.5143, 35.2698],
    ],
  },
  {
    id: 'thika-superhighway',
    name: 'Thika Superhighway Logistics Link',
    corridorCode: 'A2-THK',
    baselineSpeedKmh: 46,
    points: [
      [-1.283, 36.828],
      [-1.2195, 36.889],
      [-1.148, 36.961],
      [-1.0332, 37.0693],
    ],
  },
  {
    id: 'mombasa-mariakani-port',
    name: 'Mombasa Port – Mariakani Weighbridge',
    corridorCode: 'A109-MBA',
    baselineSpeedKmh: 31,
    points: [
      [-4.0435, 39.6682],
      [-3.972, 39.561],
      [-3.861, 39.474],
      [-3.76, 39.381],
    ],
  },
];

export function isValidCoordinate(lat: unknown, lng: unknown): boolean {
  if (lat === null || lat === undefined || lat === '' || lng === null || lng === undefined || lng === '') {
    return false;
  }
  const nLat = Number(lat);
  const nLng = Number(lng);
  return (
    Number.isFinite(nLat) &&
    Number.isFinite(nLng) &&
    nLat >= -90 &&
    nLat <= 90 &&
    nLng >= -180 &&
    nLng <= 180
  );
}

export function filterTrackingVehicles<T extends TrackingVehicle>(
  vehicles: T[],
  statusFilter: VehicleStatusFilter
): T[] {
  if (statusFilter === 'ALL') return vehicles;
  return vehicles.filter((v) => v.status === statusFilter);
}

export function computeStatusCounts(
  vehicles: TrackingVehicle[]
): Record<VehicleStatusFilter, number> {
  const counts: Record<VehicleStatusFilter, number> = {
    ALL: vehicles.length,
    Available: 0,
    'On Trip': 0,
    'Under Maintenance': 0,
    'Out of Service': 0,
    Assigned: 0,
  };

  for (const v of vehicles) {
    if (v.status in counts) {
      counts[v.status as VehicleStatusFilter] += 1;
    }
  }
  return counts;
}

export function extractCoordinateBounds(
  vehicles: TrackingVehicle[],
  geofences: TrackingGeofence[] = []
): { points: [number, number][]; source: 'vehicles' | 'geofences' | 'none' } {
  const vehiclePoints: [number, number][] = [];
  for (const v of vehicles) {
    if (isValidCoordinate(v.lastLat, v.lastLng)) {
      vehiclePoints.push([Number(v.lastLat), Number(v.lastLng)]);
    }
  }
  if (vehiclePoints.length > 0) {
    return { points: vehiclePoints, source: 'vehicles' };
  }

  const geofencePoints: [number, number][] = [];
  for (const gf of geofences) {
    if (isValidCoordinate(gf.centerLat, gf.centerLng)) {
      geofencePoints.push([Number(gf.centerLat), Number(gf.centerLng)]);
    }
  }
  if (geofencePoints.length > 0) {
    return { points: geofencePoints, source: 'geofences' };
  }

  return { points: [], source: 'none' };
}

export function classifyTrafficSpeed(avgSpeedKmh: number): {
  level: TrafficCongestionLevel;
  label: string;
  color: string;
} {
  if (avgSpeedKmh >= 55) {
    return { level: 'FREE_FLOW', label: 'Free Flow', color: '#10B981' };
  }
  if (avgSpeedKmh >= 35) {
    return { level: 'MODERATE', label: 'Moderate Traffic', color: '#F59E0B' };
  }
  return { level: 'HEAVY', label: 'Heavy Congestion', color: '#F43F5E' };
}

export function computeTrafficCorridors(
  vehicles: TrackingVehicle[]
): TrafficCorridorOverlay[] {
  const positionedMoving = vehicles.filter(
    (v) => isValidCoordinate(v.lastLat, v.lastLng) && Number(v.lastSpeedKmh || 0) > 0
  );

  return KENYA_FREIGHT_CORRIDORS.map((corridor) => {
    const matchedSpeeds: number[] = [];

    for (const v of positionedMoving) {
      const vLat = Number(v.lastLat);
      const vLng = Number(v.lastLng);
      const isNearCorridor = corridor.points.some(
        ([cLat, cLng]) => haversineDistanceMeters(vLat, vLng, cLat, cLng) <= 35_000
      );
      if (isNearCorridor) {
        matchedSpeeds.push(Number(v.lastSpeedKmh));
      }
    }

    const avgSpeedKmh =
      matchedSpeeds.length > 0
        ? Math.round(
            (matchedSpeeds.reduce((sum, s) => sum + s, 0) / matchedSpeeds.length) * 0.7 +
              corridor.baselineSpeedKmh * 0.3
          )
        : corridor.baselineSpeedKmh;

    const classification = classifyTrafficSpeed(avgSpeedKmh);

    return {
      id: corridor.id,
      name: corridor.name,
      corridorCode: corridor.corridorCode,
      points: corridor.points,
      avgSpeedKmh,
      activeVehicleCount: matchedSpeeds.length,
      ...classification,
    };
  });
}

export function buildVehicleTelemetryTrails(
  filteredVehicles: TrackingVehicle[],
  recentLocations: TrackingLocationPing[]
): VehicleTelemetryTrail[] {
  const vehicleById = new Map<string, TrackingVehicle>();
  for (const v of filteredVehicles) {
    vehicleById.set(v.id, v);
  }

  const pingsByVehicle = new Map<string, TrackingLocationPing[]>();
  for (const ping of recentLocations) {
    if (!vehicleById.has(ping.vehicleId)) continue;
    if (!isValidCoordinate(ping.lat, ping.lng)) continue;
    const list = pingsByVehicle.get(ping.vehicleId) || [];
    list.push(ping);
    pingsByVehicle.set(ping.vehicleId, list);
  }

  const trails: VehicleTelemetryTrail[] = [];
  for (const v of filteredVehicles) {
    const rawPings = pingsByVehicle.get(v.id) || [];
    const sorted = [...rawPings].sort((a, b) => {
      const ta = a.recordedAt ? new Date(a.recordedAt).getTime() : 0;
      const tb = b.recordedAt ? new Date(b.recordedAt).getTime() : 0;
      return ta - tb;
    });

    const points: [number, number][] = sorted.map((p) => [Number(p.lat), Number(p.lng)]);
    if (isValidCoordinate(v.lastLat, v.lastLng)) {
      const lastPoint: [number, number] = [Number(v.lastLat), Number(v.lastLng)];
      const prev = points[points.length - 1];
      if (!prev || prev[0] !== lastPoint[0] || prev[1] !== lastPoint[1]) {
        points.push(lastPoint);
      }
    }

    if (points.length < 2) continue;

    const latestSpeedKmh = Number(
      v.lastSpeedKmh ?? sorted[sorted.length - 1]?.speedKmh ?? 0
    );
    const color =
      latestSpeedKmh >= 55
        ? '#38BDF8'
        : latestSpeedKmh >= 25
          ? '#10B981'
          : latestSpeedKmh > 0
            ? '#F59E0B'
            : '#94A3B8';

    trails.push({
      vehicleId: v.id,
      registrationNumber: v.registrationNumber || 'Vehicle',
      status: v.status,
      points,
      latestSpeedKmh,
      color,
    });
  }

  return trails;
}
