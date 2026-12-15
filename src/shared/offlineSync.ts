export interface OfflineInspectionItem {
  key: string;
  label: string;
  category: string;
  status: 'PASS' | 'FAIL' | 'NA';
  critical: boolean;
}

export interface QueuedInspectionEntry {
  localId: string;
  userUid: string;
  organizationId: string;
  vehicleId: string;
  vehicleReg: string;
  vehicleModel?: string;
  driverId: string | null;
  driverName?: string | null;
  tripId: string | null;
  inspectionType: 'PRE_TRIP' | 'POST_TRIP' | 'ADHOC';
  odometerKm: number;
  damageNotes?: string;
  items: OfflineInspectionItem[];
  queuedAt: string;
  syncStatus: 'PENDING' | 'FAILED';
  lastError?: string | null;
}

export type OfflineOutboxKind = 'INSPECTION' | 'FUEL' | 'INCIDENT';

export interface QueuedFuelEntry {
  localId: string;
  userUid: string;
  organizationId: string;
  vehicleId: string;
  vehicleReg: string;
  driverId: string | null;
  driverName?: string | null;
  tripId: string | null;
  tripCode?: string | null;
  station: string;
  fuelType: string;
  litres: number;
  unitPrice: number;
  odometerKm: number;
  receiptUrl?: string | null;
  queuedAt: string;
  syncStatus: 'PENDING' | 'FAILED';
  lastError?: string | null;
}

export interface QueuedIncidentEntry {
  localId: string;
  userUid: string;
  organizationId: string;
  vehicleId: string;
  vehicleReg: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  title: string;
  description: string;
  location: string;
  queuedAt: string;
  syncStatus: 'PENDING' | 'FAILED';
  lastError?: string | null;
}

export interface OfflineOperationalSnapshot {
  snapshotKey: string;
  userUid: string;
  organizationId: string;
  activeTrips: any[];
  tripDetailsById: Record<string, any>;
  assignedVehicles: any[];
  recentInspections: any[];
  cachedAt: string;
}

export interface HeaderSyncStateInput {
  isOnline: boolean;
  swReady: boolean;
  isSyncing: boolean;
  pendingCount: number;
  failedCount: number;
  justSynced: boolean;
}

export interface HeaderSyncStateResult {
  visible: boolean;
  mode: 'hidden' | 'offline' | 'syncing' | 'error' | 'pending' | 'synced';
  label: string;
  canSync: boolean;
}

const ACTIVE_TRIP_STATUSES = new Set(['IN_PROGRESS', 'ASSIGNED', 'APPROVED']);

export function buildOfflineSnapshotKey(userUid: string, organizationId: string): string {
  return `${userUid.trim()}::${organizationId.trim()}`;
}

export function isOfflineNetworkError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (!error) return false;
  const msg = error instanceof Error ? error.message : String(error);
  const lower = msg.toLowerCase();
  return (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('load failed') ||
    lower.includes('network request failed') ||
    lower.includes('offline')
  );
}

export function filterActiveTripsForOfflineCache(trips: any[]): any[] {
  if (!Array.isArray(trips)) return [];
  const active = trips.filter((t) => ACTIVE_TRIP_STATUSES.has(String(t?.status || '')));
  if (active.length > 0) {
    return active.slice(0, 20);
  }
  return trips.slice(0, 10);
}

export function filterAssignedVehiclesForOfflineCache(vehicles: any[]): any[] {
  if (!Array.isArray(vehicles)) return [];
  const prioritized = vehicles.filter(
    (v) =>
      Boolean(v?.assignedDriverId) ||
      Boolean(v?.activeTrip) ||
      v?.status === 'Assigned' ||
      v?.status === 'On Trip' ||
      v?.status === 'Available'
  );
  return (prioritized.length > 0 ? prioritized : vehicles).slice(0, 50);
}

export function evaluateOfflineInspectionSummary(items: OfflineInspectionItem[]) {
  const hasCriticalFailure = items.some((item) => item.critical && item.status === 'FAIL');
  const hasAnyFailure = items.some((item) => item.status === 'FAIL');
  const overallResult = hasCriticalFailure || hasAnyFailure ? 'FAIL' : 'PASS';
  return {
    hasCriticalFailure,
    overallResult,
  };
}

export function mergeInspectionsWithQueue(
  serverInspections: any[],
  queuedEntries: QueuedInspectionEntry[]
): any[] {
  const queuedRows = [...queuedEntries]
    .sort((a, b) => new Date(b.queuedAt).getTime() - new Date(a.queuedAt).getTime())
    .map((entry) => {
      const summary = evaluateOfflineInspectionSummary(entry.items);
      return {
        id: entry.localId,
        vehicleId: entry.vehicleId,
        vehicleReg: entry.vehicleReg,
        vehicleModel: entry.vehicleModel,
        driverId: entry.driverId,
        driverName: entry.driverName || 'Driver',
        tripId: entry.tripId,
        inspectionType: entry.inspectionType,
        odometerKm: entry.odometerKm,
        damageNotes: entry.damageNotes || null,
        items: entry.items,
        overallResult: summary.overallResult,
        hasCriticalFailure: summary.hasCriticalFailure,
        approvalStatus: entry.syncStatus === 'FAILED' ? 'SYNC_FAILED' : 'PENDING_SYNC',
        inspectedAt: entry.queuedAt,
        isOfflineQueued: true,
        syncStatus: entry.syncStatus,
        lastError: entry.lastError || null,
      };
    });

  return [...queuedRows, ...(Array.isArray(serverInspections) ? serverInspections : [])];
}

export function mergeFuelWithQueue(
  serverTransactions: any[],
  queuedEntries: QueuedFuelEntry[],
): any[] {
  const queuedRows = [...queuedEntries]
    .sort((a, b) => new Date(b.queuedAt).getTime() - new Date(a.queuedAt).getTime())
    .map((entry) => ({
      id: entry.localId,
      vehicleId: entry.vehicleId,
      vehicleReg: entry.vehicleReg,
      driverId: entry.driverId,
      driverName: entry.driverName || 'Driver',
      tripId: entry.tripId,
      tripCode: entry.tripCode || null,
      station: entry.station,
      fuelType: entry.fuelType,
      litres: entry.litres.toFixed(2),
      unitPrice: entry.unitPrice.toFixed(2),
      totalAmount: (entry.litres * entry.unitPrice).toFixed(2),
      odometerKm: entry.odometerKm,
      receiptUrl: entry.receiptUrl || null,
      status: entry.syncStatus === 'FAILED' ? 'SYNC_FAILED' : 'PENDING_SYNC',
      purchasedAt: entry.queuedAt,
      isOfflineQueued: true,
      syncStatus: entry.syncStatus,
      lastError: entry.lastError || null,
    }));

  return [...queuedRows, ...(Array.isArray(serverTransactions) ? serverTransactions : [])];
}

export function mergeIncidentsWithQueue(
  serverIncidents: any[],
  queuedEntries: QueuedIncidentEntry[],
): any[] {
  const queuedRows = [...queuedEntries]
    .sort((a, b) => new Date(b.queuedAt).getTime() - new Date(a.queuedAt).getTime())
    .map((entry) => ({
      id: entry.localId,
      vehicleId: entry.vehicleId,
      vehicleReg: entry.vehicleReg,
      severity: entry.severity,
      title: entry.title,
      description: entry.description,
      location: entry.location,
      status: entry.syncStatus === 'FAILED' ? 'SYNC_FAILED' : 'PENDING_SYNC',
      reportedAt: entry.queuedAt,
      createdAt: entry.queuedAt,
      isOfflineQueued: true,
      syncStatus: entry.syncStatus,
      lastError: entry.lastError || null,
    }));

  return [...queuedRows, ...(Array.isArray(serverIncidents) ? serverIncidents : [])];
}

export function countOutboxStatus(
  ...queues: Array<ReadonlyArray<{ syncStatus: 'PENDING' | 'FAILED' }>>
): { pendingCount: number; failedCount: number; totalCount: number } {
  let pendingCount = 0;
  let failedCount = 0;
  for (const queue of queues) {
    for (const item of queue) {
      if (item.syncStatus === 'FAILED') failedCount += 1;
      else pendingCount += 1;
    }
  }
  return { pendingCount, failedCount, totalCount: pendingCount + failedCount };
}

export function resolveHeaderSyncIndicator(input: HeaderSyncStateInput): HeaderSyncStateResult {
  const { isOnline, swReady, isSyncing, pendingCount, failedCount, justSynced } = input;
  const totalQueued = pendingCount + failedCount;
  const visible = !isOnline || isSyncing || totalQueued > 0 || justSynced;

  if (!visible) {
    return {
      visible: false,
      mode: 'hidden',
      label: 'Online',
      canSync: false,
    };
  }

  if (isSyncing) {
    return {
      visible: true,
      mode: 'syncing',
      label: totalQueued > 0 ? `Syncing (${totalQueued})` : 'Syncing...',
      canSync: false,
    };
  }

  if (!isOnline) {
    const swSuffix = swReady ? 'Offline · SW' : 'Offline';
    return {
      visible: true,
      mode: 'offline',
      label: totalQueued > 0 ? `${swSuffix} · ${totalQueued} queued` : swSuffix,
      canSync: false,
    };
  }

  if (failedCount > 0) {
    return {
      visible: true,
      mode: 'error',
      label: `${totalQueued} sync ${totalQueued === 1 ? 'issue' : 'issues'}`,
      canSync: true,
    };
  }

  if (pendingCount > 0) {
    return {
      visible: true,
      mode: 'pending',
      label: `${pendingCount} pending`,
      canSync: true,
    };
  }

  return {
    visible: true,
    mode: 'synced',
    label: 'Synced',
    canSync: true,
  };
}

export function areOfflineSnapshotPayloadsEqual(
  prev: OfflineOperationalSnapshot | null | undefined,
  next: OfflineOperationalSnapshot | null | undefined
): boolean {
  if (!prev || !next) return false;
  if (prev.snapshotKey !== next.snapshotKey) return false;
  try {
    return (
      JSON.stringify({
        activeTrips: prev.activeTrips,
        tripDetailsById: prev.tripDetailsById,
        assignedVehicles: prev.assignedVehicles,
        recentInspections: prev.recentInspections,
      }) ===
      JSON.stringify({
        activeTrips: next.activeTrips,
        tripDetailsById: next.tripDetailsById,
        assignedVehicles: next.assignedVehicles,
        recentInspections: next.recentInspections,
      })
    );
  } catch {
    return false;
  }
}
