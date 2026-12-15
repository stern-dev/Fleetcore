import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { geofences } from '../db/schema.ts';
import { haversineDistanceMeters } from '../shared/rbac.ts';
import { createNotificationIfNew } from './audit.ts';
import { broadcastToOrganization } from './ws.ts';

export interface GeofenceCrossingEvent {
  geofenceId: string;
  geofenceName: string;
  zoneType: string;
  event: 'ENTRY' | 'EXIT';
}

export async function evaluateVehicleGeofences(params: {
  organizationId: string;
  vehicleId: string;
  registrationNumber: string;
  prevLat: number | string | null | undefined;
  prevLng: number | string | null | undefined;
  currLat: number;
  currLng: number;
  source: string;
}): Promise<GeofenceCrossingEvent[]> {
  const { organizationId, vehicleId, registrationNumber, prevLat, prevLng, currLat, currLng, source } = params;
  if (!Number.isFinite(currLat) || !Number.isFinite(currLng)) return [];

  const orgGeofences = await db
    .select()
    .from(geofences)
    .where(and(eq(geofences.organizationId, organizationId), eq(geofences.isActive, true)));

  const events: GeofenceCrossingEvent[] = [];
  const hasPrev =
    prevLat !== null &&
    prevLat !== undefined &&
    prevLng !== null &&
    prevLng !== undefined &&
    Number.isFinite(Number(prevLat)) &&
    Number.isFinite(Number(prevLng));

  const hourBucket = new Date().toISOString().slice(0, 13);

  for (const gf of orgGeofences) {
    const centerLat = Number(gf.centerLat);
    const centerLng = Number(gf.centerLng);
    const prevDist = hasPrev
      ? haversineDistanceMeters(Number(prevLat), Number(prevLng), centerLat, centerLng)
      : Infinity;
    const currDist = haversineDistanceMeters(currLat, currLng, centerLat, centerLng);

    const wasInside = prevDist <= gf.radiusMeters;
    const isInside = currDist <= gf.radiusMeters;

    if (!wasInside && isInside && gf.alertOnEntry) {
      const ev: GeofenceCrossingEvent = {
        geofenceId: gf.id,
        geofenceName: gf.name,
        zoneType: gf.zoneType,
        event: 'ENTRY',
      };
      events.push(ev);

      await createNotificationIfNew({
        organizationId,
        category: 'GEOFENCE',
        severity: 'INFO',
        title: `Geofence Entry: ${registrationNumber}`,
        message: `${registrationNumber} entered ${gf.name} (${gf.zoneType}) via ${source}.`,
        dedupKey: `gf_in_${vehicleId}_${gf.id}_${hourBucket}`,
        entityType: 'VEHICLE',
        entityId: vehicleId,
      });

      broadcastToOrganization(organizationId, {
        type: 'geofence:breach',
        payload: {
          vehicleId,
          registrationNumber,
          ...ev,
          lat: currLat,
          lng: currLng,
          source,
          recordedAt: new Date().toISOString(),
        },
      });
    } else if (wasInside && !isInside && gf.alertOnExit) {
      const ev: GeofenceCrossingEvent = {
        geofenceId: gf.id,
        geofenceName: gf.name,
        zoneType: gf.zoneType,
        event: 'EXIT',
      };
      events.push(ev);

      await createNotificationIfNew({
        organizationId,
        category: 'GEOFENCE',
        severity: gf.zoneType === 'DEPOT' || gf.zoneType === 'PORT' ? 'WARNING' : 'INFO',
        title: `Geofence Exit: ${registrationNumber}`,
        message: `${registrationNumber} exited ${gf.name} (${gf.zoneType}) via ${source}.`,
        dedupKey: `gf_out_${vehicleId}_${gf.id}_${hourBucket}`,
        entityType: 'VEHICLE',
        entityId: vehicleId,
      });

      broadcastToOrganization(organizationId, {
        type: 'geofence:breach',
        payload: {
          vehicleId,
          registrationNumber,
          ...ev,
          lat: currLat,
          lng: currLng,
          source,
          recordedAt: new Date().toISOString(),
        },
      });
    }
  }

  return events;
}
