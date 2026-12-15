import type { Permission, TripStatus } from './rbac.ts';
import { evaluateDocumentExpiry } from './documents.ts';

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
  isLicenceExpiringSoon: boolean;
  isNonActiveStatus: boolean;
  warnings: string[];
  advisories: string[];
}

export interface VehicleComplianceAssessment {
  compliant: boolean;
  requiresOverride: boolean;
  hasExpiredDocuments: boolean;
  isInsuranceExpired: boolean;
  isInspectionExpired: boolean;
  warnings: string[];
  advisories: string[];
  expiredItems: string[];
}

export interface CombinedDispatchComplianceAssessment {
  compliant: boolean;
  requiresOverride: boolean;
  hasExpiredDocuments: boolean;
  warnings: string[];
  advisories: string[];
  expiredItems: string[];
  driver: DriverComplianceAssessment;
  vehicle: VehicleComplianceAssessment;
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
      isLicenceExpiringSoon: false,
      isNonActiveStatus: false,
      warnings: [],
      advisories: [],
    };
  }

  const warnings: string[] = [];
  const advisories: string[] = [];
  let isLicenceExpired = false;
  let isLicenceExpiringSoon = false;
  let isNonActiveStatus = false;

  const rawExpiry = String(driver.licenceExpiry || '').trim();
  if (rawExpiry) {
    const expiryIso = rawExpiry.slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(expiryIso)) {
      const evaluation = evaluateDocumentExpiry(expiryIso, now, 30);
      if (evaluation.status === 'EXPIRED') {
        isLicenceExpired = true;
        warnings.push(
          evaluation.daysRemaining === 0
            ? `Driving licence expires today (${expiryIso}).`
            : `Driving licence expired on ${expiryIso}.`
        );
      } else if (evaluation.status === 'EXPIRING_SOON') {
        isLicenceExpiringSoon = true;
        advisories.push(`Driving licence expires on ${expiryIso} (${evaluation.label.toLowerCase()}).`);
      }
    } else {
      const parsed = new Date(rawExpiry);
      if (!Number.isNaN(parsed.getTime()) && parsed.getTime() <= now.getTime()) {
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
    isLicenceExpiringSoon,
    isNonActiveStatus,
    warnings,
    advisories,
  };
}

export function assessVehicleDispatchCompliance(
  vehicle: {
    registrationNumber?: string | null;
    insuranceExpiry?: string | null;
    ntsaInspectionExpiry?: string | null;
  } | null | undefined,
  now: Date = new Date()
): VehicleComplianceAssessment {
  if (!vehicle) {
    return {
      compliant: true,
      requiresOverride: false,
      hasExpiredDocuments: false,
      isInsuranceExpired: false,
      isInspectionExpired: false,
      warnings: [],
      advisories: [],
      expiredItems: [],
    };
  }

  const label = vehicle.registrationNumber ? `${vehicle.registrationNumber} ` : '';
  const warnings: string[] = [];
  const advisories: string[] = [];
  const expiredItems: string[] = [];
  let isInsuranceExpired = false;
  let isInspectionExpired = false;

  const insExpiry = String(vehicle.insuranceExpiry || '').trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(insExpiry)) {
    const insEval = evaluateDocumentExpiry(insExpiry, now, 30);
    if (insEval.status === 'EXPIRED') {
      isInsuranceExpired = true;
      expiredItems.push(`Vehicle insurance (${insExpiry})`);
      warnings.push(
        insEval.daysRemaining === 0
          ? `${label}insurance expires today (${insExpiry}).`
          : `${label}insurance expired on ${insExpiry}.`
      );
    } else if (insEval.status === 'EXPIRING_SOON') {
      advisories.push(`${label}insurance expires on ${insExpiry} (${insEval.label.toLowerCase()}).`);
    }
  }

  const ntsaExpiry = String(vehicle.ntsaInspectionExpiry || '').trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(ntsaExpiry)) {
    const ntsaEval = evaluateDocumentExpiry(ntsaExpiry, now, 30);
    if (ntsaEval.status === 'EXPIRED') {
      isInspectionExpired = true;
      expiredItems.push(`NTSA inspection (${ntsaExpiry})`);
      warnings.push(
        ntsaEval.daysRemaining === 0
          ? `${label}NTSA inspection certificate expires today (${ntsaExpiry}).`
          : `${label}NTSA inspection certificate expired on ${ntsaExpiry}.`
      );
    } else if (ntsaEval.status === 'EXPIRING_SOON') {
      advisories.push(`${label}NTSA inspection expires on ${ntsaExpiry} (${ntsaEval.label.toLowerCase()}).`);
    }
  }

  const hasExpiredDocuments = isInsuranceExpired || isInspectionExpired;
  return {
    compliant: !hasExpiredDocuments,
    requiresOverride: hasExpiredDocuments,
    hasExpiredDocuments,
    isInsuranceExpired,
    isInspectionExpired,
    warnings,
    advisories,
    expiredItems,
  };
}

export function assessCombinedDispatchCompliance(
  vehicle: Parameters<typeof assessVehicleDispatchCompliance>[0],
  driver: Parameters<typeof assessDriverDispatchCompliance>[0],
  now: Date = new Date()
): CombinedDispatchComplianceAssessment {
  const veh = assessVehicleDispatchCompliance(vehicle, now);
  const drv = assessDriverDispatchCompliance(driver, now);
  const expiredItems = [...veh.expiredItems];
  if (drv.isLicenceExpired) {
    expiredItems.push(`Driving licence (${String(driver?.licenceExpiry || '').slice(0, 10) || 'expired'})`);
  }
  const warnings = [...veh.warnings, ...drv.warnings];
  const advisories = [...veh.advisories, ...drv.advisories];
  const hasExpiredDocuments = veh.hasExpiredDocuments || drv.isLicenceExpired;
  return {
    compliant: warnings.length === 0,
    requiresOverride: veh.requiresOverride || drv.requiresOverride,
    hasExpiredDocuments,
    warnings,
    advisories,
    expiredItems,
    driver: drv,
    vehicle: veh,
  };
}
