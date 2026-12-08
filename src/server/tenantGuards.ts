import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { departments, drivers, trips, vehicles } from '../db/schema.ts';

export function isSafeHttpOrRelativeUrl(url: string | null | undefined): boolean {
  if (!url) return true;
  const trimmed = url.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/')) {
    return !trimmed.startsWith('//');
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export async function verifyTenantEntityRefs(
  orgId: string,
  refs: {
    vehicleId?: string | null;
    driverId?: string | null;
    tripId?: string | null;
    departmentId?: string | null;
  }
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  if (refs.vehicleId) {
    const [row] = await db
      .select({ id: vehicles.id })
      .from(vehicles)
      .where(and(eq(vehicles.id, refs.vehicleId), eq(vehicles.organizationId, orgId)))
      .limit(1);
    if (!row) {
      return { ok: false, status: 404, error: 'Vehicle not found in this organization' };
    }
  }

  if (refs.driverId) {
    const [row] = await db
      .select({ id: drivers.id })
      .from(drivers)
      .where(and(eq(drivers.id, refs.driverId), eq(drivers.organizationId, orgId)))
      .limit(1);
    if (!row) {
      return { ok: false, status: 404, error: 'Driver not found in this organization' };
    }
  }

  if (refs.tripId) {
    const [row] = await db
      .select({ id: trips.id })
      .from(trips)
      .where(and(eq(trips.id, refs.tripId), eq(trips.organizationId, orgId)))
      .limit(1);
    if (!row) {
      return { ok: false, status: 404, error: 'Trip not found in this organization' };
    }
  }

  if (refs.departmentId) {
    const [row] = await db
      .select({ id: departments.id })
      .from(departments)
      .where(and(eq(departments.id, refs.departmentId), eq(departments.organizationId, orgId)))
      .limit(1);
    if (!row) {
      return { ok: false, status: 404, error: 'Department not found in this organization' };
    }
  }

  return { ok: true };
}
