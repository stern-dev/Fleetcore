export interface DriverIdentityUser {
  id?: string | number | null;
  email?: string | null;
  fullName?: string | null;
  role?: string | null;
}

export interface PendingChecklistItem {
  vehicleId: string;
  vehicleReg: string;
  vehicleLabel: string;
  currentOdometerKm: number;
  linkedTripId: string | null;
  linkedTripCode: string | null;
  reason: string;
  severity: 'HIGH' | 'DUE';
}

export interface DriverPortalSummary {
  scopeMode: 'DRIVER_SCOPED' | 'MANAGER_PREVIEW';
  matchedDriver: any | null;
  dailyRoutes: any[];
  scopedTrips: any[];
  pendingChecklists: PendingChecklistItem[];
  recentInspections: any[];
  recentFuelLogs: any[];
  fuelStats: {
    submissionCount: number;
    pendingApprovalCount: number;
    totalLitres: number;
    totalSpend: number;
  };
  kpis: {
    dailyRoutesCount: number;
    activeInTransitCount: number;
    pendingChecklistsCount: number;
    fuelSubmissionsCount: number;
    fuelSpendTotal: number;
  };
}

const ROUTE_PRIORITY: Record<string, number> = {
  IN_PROGRESS: 5,
  ASSIGNED: 4,
  APPROVED: 3,
  REQUESTED: 2,
  COMPLETED: 1,
  REVIEWED: 0,
  REJECTED: -1,
  CANCELLED: -1,
};

function toLocalDateKey(value?: string | Date | null, fallbackNow?: Date): string {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const tzRef = fallbackNow || d;
  void tzRef;
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function resolveDriverScope(
  user: DriverIdentityUser | null | undefined,
  drivers: any[]
): { matchedDriver: any | null; scopeMode: 'DRIVER_SCOPED' | 'MANAGER_PREVIEW' } {
  if (!user || !Array.isArray(drivers) || drivers.length === 0) {
    return { matchedDriver: null, scopeMode: 'MANAGER_PREVIEW' };
  }

  const byUserId =
    user.id !== undefined && user.id !== null
      ? drivers.find((d) => d.userId !== undefined && d.userId !== null && String(d.userId) === String(user.id))
      : null;
  if (byUserId) {
    return { matchedDriver: byUserId, scopeMode: 'DRIVER_SCOPED' };
  }

  const normEmail = user.email?.trim().toLowerCase();
  const byEmail = normEmail
    ? drivers.find((d) => typeof d.email === 'string' && d.email.trim().toLowerCase() === normEmail)
    : null;
  if (byEmail) {
    return { matchedDriver: byEmail, scopeMode: 'DRIVER_SCOPED' };
  }

  return { matchedDriver: null, scopeMode: 'MANAGER_PREVIEW' };
}

export function buildDriverPortalSummary(params: {
  user: DriverIdentityUser | null | undefined;
  drivers: any[];
  trips: any[];
  vehicles: any[];
  inspections: any[];
  fuelTransactions: any[];
  now?: Date;
}): DriverPortalSummary {
  const { user, drivers, trips, vehicles, inspections, fuelTransactions } = params;
  const now = params.now || new Date();
  const todayKey = toLocalDateKey(now);

  const { matchedDriver, scopeMode } = resolveDriverScope(user, drivers);
  const driverId = matchedDriver?.id || null;

  // 1. Scoped trips & Daily Assigned Routes
  const scopedTrips = (
    driverId ? trips.filter((t) => t.driverId === driverId) : trips
  )
    .slice()
    .sort((a, b) => {
      const rankDiff = (ROUTE_PRIORITY[b.status] ?? 0) - (ROUTE_PRIORITY[a.status] ?? 0);
      if (rankDiff !== 0) return rankDiff;
      return new Date(b.plannedDeparture || b.createdAt || 0).getTime() -
        new Date(a.plannedDeparture || a.createdAt || 0).getTime();
    });

  const dailyRoutes = scopedTrips.filter((t) => {
    if (['IN_PROGRESS', 'ASSIGNED', 'APPROVED'].includes(t.status)) return true;
    const depKey = toLocalDateKey(t.plannedDeparture);
    const actKey = toLocalDateKey(t.actualDeparture || t.createdAt);
    return depKey === todayKey || actKey === todayKey;
  });

  // 2. Candidate vehicles for checklist evaluation
  const vehicleById = new Map<string, any>();
  for (const v of vehicles) {
    vehicleById.set(v.id, v);
  }

  const candidateVehicles = new Map<string, { vehicle: any; linkedTrip: any | null }>();

  for (const trip of dailyRoutes) {
    if (trip.vehicleId && ['ASSIGNED', 'IN_PROGRESS', 'APPROVED'].includes(trip.status)) {
      const veh = vehicleById.get(trip.vehicleId);
      if (veh && !candidateVehicles.has(veh.id)) {
        candidateVehicles.set(veh.id, { vehicle: veh, linkedTrip: trip });
      }
    }
  }

  for (const veh of vehicles) {
    if (veh.isArchived) continue;
    const matchesDriver = driverId
      ? veh.assignedDriverId === driverId || veh.activeTrip?.driverId === driverId
      : Boolean(veh.assignedDriverId || veh.activeTrip);
    if (matchesDriver && !candidateVehicles.has(veh.id)) {
      candidateVehicles.set(veh.id, {
        vehicle: veh,
        linkedTrip: veh.activeTrip || null,
      });
    }
  }

  // Latest inspections per vehicle
  const sortedInspections = (
    driverId
      ? inspections.filter(
          (i) => i.driverId === driverId || candidateVehicles.has(i.vehicleId)
        )
      : inspections
  )
    .slice()
    .sort(
      (a, b) =>
        new Date(b.inspectedAt || b.createdAt || 0).getTime() -
        new Date(a.inspectedAt || a.createdAt || 0).getTime()
    );

  const latestInspectionByVehicle = new Map<string, any>();
  for (const insp of sortedInspections) {
    if (!latestInspectionByVehicle.has(insp.vehicleId)) {
      latestInspectionByVehicle.set(insp.vehicleId, insp);
    }
  }

  const pendingChecklists: PendingChecklistItem[] = [];
  for (const { vehicle, linkedTrip } of candidateVehicles.values()) {
    const latest = latestInspectionByVehicle.get(vehicle.id);
    const inspectedToday = latest ? toLocalDateKey(latest.inspectedAt || latest.createdAt) === todayKey : false;

    if (latest && (latest.approvalStatus === 'FLAGGED' || latest.hasCriticalFailure)) {
      pendingChecklists.push({
        vehicleId: vehicle.id,
        vehicleReg: vehicle.registrationNumber,
        vehicleLabel: `${vehicle.make || ''} ${vehicle.model || ''}`.trim() || 'Fleet Unit',
        currentOdometerKm: Number(vehicle.currentOdometerKm || 0),
        linkedTripId: linkedTrip?.id || null,
        linkedTripCode: linkedTrip?.tripCode || null,
        reason: 'Critical defect flagged — re-inspection or workshop clearance required',
        severity: 'HIGH',
      });
      continue;
    }

    if (!inspectedToday) {
      pendingChecklists.push({
        vehicleId: vehicle.id,
        vehicleReg: vehicle.registrationNumber,
        vehicleLabel: `${vehicle.make || ''} ${vehicle.model || ''}`.trim() || 'Fleet Unit',
        currentOdometerKm: Number(vehicle.currentOdometerKm || 0),
        linkedTripId: linkedTrip?.id || null,
        linkedTripCode: linkedTrip?.tripCode || null,
        reason: linkedTrip
          ? `Pre-trip safety check due for ${linkedTrip.tripCode}`
          : 'Daily pre-trip safety checklist pending today',
        severity: linkedTrip?.status === 'ASSIGNED' || linkedTrip?.status === 'IN_PROGRESS' ? 'HIGH' : 'DUE',
      });
    }
  }

  pendingChecklists.sort((a, b) => {
    if (a.severity === b.severity) return a.vehicleReg.localeCompare(b.vehicleReg);
    return a.severity === 'HIGH' ? -1 : 1;
  });

  // 3. Fuel log submission history
  const driverVehicleIds = new Set(candidateVehicles.keys());
  const scopedFuel = (
    driverId
      ? fuelTransactions.filter(
          (f) => f.driverId === driverId || (f.vehicleId && driverVehicleIds.has(f.vehicleId))
        )
      : fuelTransactions
  )
    .slice()
    .sort(
      (a, b) =>
        new Date(b.purchasedAt || b.createdAt || 0).getTime() -
        new Date(a.purchasedAt || a.createdAt || 0).getTime()
    );

  const thirtyDaysAgo = now.getTime() - 30 * 24 * 60 * 60 * 1000;
  let totalLitres = 0;
  let totalSpend = 0;
  let pendingApprovalCount = 0;

  for (const tx of scopedFuel) {
    if (tx.status === 'PENDING') pendingApprovalCount += 1;
    const txTime = new Date(tx.purchasedAt || tx.createdAt || 0).getTime();
    if (!Number.isFinite(txTime) || txTime >= thirtyDaysAgo) {
      totalLitres += Number(tx.litres || 0);
      totalSpend += Number(tx.totalAmount || 0);
    }
  }

  const activeInTransitCount = dailyRoutes.filter((t) =>
    ['IN_PROGRESS', 'ASSIGNED'].includes(t.status)
  ).length;

  return {
    scopeMode,
    matchedDriver,
    dailyRoutes,
    scopedTrips,
    pendingChecklists,
    recentInspections: sortedInspections.slice(0, 6),
    recentFuelLogs: scopedFuel.slice(0, 8),
    fuelStats: {
      submissionCount: scopedFuel.length,
      pendingApprovalCount,
      totalLitres: Math.round(totalLitres * 10) / 10,
      totalSpend: Math.round(totalSpend * 100) / 100,
    },
    kpis: {
      dailyRoutesCount: dailyRoutes.length,
      activeInTransitCount,
      pendingChecklistsCount: pendingChecklists.length,
      fuelSubmissionsCount: scopedFuel.length,
      fuelSpendTotal: Math.round(totalSpend * 100) / 100,
    },
  };
}
