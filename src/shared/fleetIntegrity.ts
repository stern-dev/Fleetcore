import type { Permission, TripStatus } from './rbac.ts';

export interface DispatchActiveTripContext {
  id: string;
  tripCode: string;
  status: string;
  destination: string;
  driverId: string | null;
  driverName: string | null;
}

export interface DispatchPrefillVehicle {
  id: string;
  registrationNumber?: string;
  fuelType?: string | null;
  currentOdometerKm?: number | null;
  assignedDriverId?: string | null;
  assignedDriverName?: string | null;
  activeTrip?: DispatchActiveTripContext | null;
}

export interface ResolvedDispatchPrefill {
  driverId: string;
  driverName: string | null;
  tripId: string;
  tripCode: string | null;
  tripStatus: string | null;
  tripDestination: string | null;
  fuelType: 'Diesel' | 'Petrol' | 'Electric' | 'Hybrid';
  odometerKm: string;
  currentOdometerKm: number;
  source: 'ACTIVE_TRIP' | 'VEHICLE_ASSIGNMENT' | 'NONE';
}

export interface OdometerValidationResult {
  valid: boolean;
  minAllowedKm: number;
  reason: string | null;
}

const TRIP_STATUS_PRIORITY: Record<string, number> = {
  IN_PROGRESS: 3,
  ASSIGNED: 2,
  APPROVED: 1,
};

export function pickPriorityActiveTrip<T extends { status: string }>(
  candidateTrips: T[]
): T | null {
  let best: T | null = null;
  let bestRank = 0;

  for (const trip of candidateTrips) {
    const rank = TRIP_STATUS_PRIORITY[trip.status] || 0;
    if (rank > bestRank) {
      best = trip;
      bestRank = rank;
    }
  }
  return best;
}

export function normalizeFuelTypeForLog(
  vehicleFuelType?: string | null
): 'Diesel' | 'Petrol' | 'Electric' | 'Hybrid' {
  if (
    vehicleFuelType === 'Diesel' ||
    vehicleFuelType === 'Petrol' ||
    vehicleFuelType === 'Electric' ||
    vehicleFuelType === 'Hybrid'
  ) {
    return vehicleFuelType;
  }
  return 'Diesel';
}

export function resolveVehicleDispatchPrefill(
  vehicle: DispatchPrefillVehicle | null | undefined
): ResolvedDispatchPrefill {
  if (!vehicle) {
    return {
      driverId: '',
      driverName: null,
      tripId: '',
      tripCode: null,
      tripStatus: null,
      tripDestination: null,
      fuelType: 'Diesel',
      odometerKm: '',
      currentOdometerKm: 0,
      source: 'NONE',
    };
  }

  const currentOdo = Number(vehicle.currentOdometerKm ?? 0);
  const activeTrip = vehicle.activeTrip || null;

  if (activeTrip && (activeTrip.driverId || activeTrip.id)) {
    return {
      driverId: activeTrip.driverId || vehicle.assignedDriverId || '',
      driverName: activeTrip.driverName || vehicle.assignedDriverName || null,
      tripId: activeTrip.id,
      tripCode: activeTrip.tripCode,
      tripStatus: activeTrip.status,
      tripDestination: activeTrip.destination,
      fuelType: normalizeFuelTypeForLog(vehicle.fuelType),
      odometerKm: String(currentOdo),
      currentOdometerKm: currentOdo,
      source: activeTrip.driverId
        ? 'ACTIVE_TRIP'
        : vehicle.assignedDriverId
          ? 'VEHICLE_ASSIGNMENT'
          : 'NONE',
    };
  }

  if (vehicle.assignedDriverId) {
    return {
      driverId: vehicle.assignedDriverId,
      driverName: vehicle.assignedDriverName || null,
      tripId: '',
      tripCode: null,
      tripStatus: null,
      tripDestination: null,
      fuelType: normalizeFuelTypeForLog(vehicle.fuelType),
      odometerKm: String(currentOdo),
      currentOdometerKm: currentOdo,
      source: 'VEHICLE_ASSIGNMENT',
    };
  }

  return {
    driverId: '',
    driverName: null,
    tripId: '',
    tripCode: null,
    tripStatus: null,
    tripDestination: null,
    fuelType: normalizeFuelTypeForLog(vehicle.fuelType),
    odometerKm: String(currentOdo),
    currentOdometerKm: currentOdo,
    source: 'NONE',
  };
}

export function validateMonotonicOdometer(
  newOdometerKm: number,
  currentVehicleOdometerKm: number,
  lastFuelOdometerKm?: number | null
): OdometerValidationResult {
  const minAllowedKm = Math.max(
    Number(currentVehicleOdometerKm || 0),
    Number(lastFuelOdometerKm ?? 0)
  );

  if (!Number.isFinite(newOdometerKm) || newOdometerKm < 0) {
    return {
      valid: false,
      minAllowedKm,
      reason: 'Enter a valid non-negative odometer reading in kilometres.',
    };
  }

  if (newOdometerKm < minAllowedKm) {
    return {
      valid: false,
      minAllowedKm,
      reason: `Odometer (${newOdometerKm.toLocaleString()} km) cannot be lower than current recorded reading (${minAllowedKm.toLocaleString()} km).`,
    };
  }

  return {
    valid: true,
    minAllowedKm,
    reason: null,
  };
}

const TRIP_TRANSITION_PERMISSIONS: Record<TripStatus, Permission[]> = {
  REQUESTED: ['trips:approve'],
  APPROVED: ['trips:approve'],
  ASSIGNED: ['trips:approve'],
  IN_PROGRESS: ['trips:execute'],
  COMPLETED: ['trips:execute'],
  REVIEWED: ['trips:approve'],
  REJECTED: ['trips:approve'],
  CANCELLED: ['trips:approve'],
};

export function getRequiredTripTransitionPermissions(targetStatus: TripStatus): Permission[] {
  return TRIP_TRANSITION_PERMISSIONS[targetStatus] ?? ['trips:approve'];
}

export interface DriverComplianceAssessment {
  compliant: boolean;
  requiresOverride: boolean;
  isLicenceExpired: boolean;
  isNonActiveStatus: boolean;
  warnings: string[];
}

export function assessDriverDispatchCompliance(
  driver: {
    fullName?: string | null;
    licenceExpiry?: string | null;
    availabilityStatus?: string | null;
  } | null | undefined,
  now: Date = new Date()
): DriverComplianceAssessment {
  if (!driver) {
    return {
      compliant: true,
      requiresOverride: false,
      isLicenceExpired: false,
      isNonActiveStatus: false,
      warnings: [],
    };
  }

  const warnings: string[] = [];
  let isLicenceExpired = false;
  let isNonActiveStatus = false;

  const rawExpiry = String(driver.licenceExpiry || '').trim();
  if (rawExpiry) {
    const expiryIso = rawExpiry.slice(0, 10);
    const todayIso = now.toISOString().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(expiryIso)) {
      if (expiryIso < todayIso) {
        isLicenceExpired = true;
        warnings.push(`Driving licence expired on ${expiryIso}.`);
      }
    } else {
      const parsed = new Date(rawExpiry);
      if (!Number.isNaN(parsed.getTime()) && parsed.getTime() < now.getTime()) {
        isLicenceExpired = true;
        warnings.push(`Driving licence expired (${rawExpiry}).`);
      }
    }
  }

  const status = String(driver.availabilityStatus || '').trim();
  if (status && status !== 'Available') {
    isNonActiveStatus = true;
    warnings.push(`Driver status is "${status}" instead of Available.`);
  }

  const compliant = warnings.length === 0;
  return {
    compliant,
    requiresOverride: !compliant,
    isLicenceExpired,
    isNonActiveStatus,
    warnings,
  };
}
