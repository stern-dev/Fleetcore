import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { registerSW } from 'virtual:pwa-register';
import { toast } from 'sonner';
import { useAuth } from './AuthContext.tsx';
import { invalidateFleetOdometerQueries } from '../lib/fleetSync.ts';
import {
  deleteQueuedFuel,
  deleteQueuedIncident,
  deleteQueuedInspection,
  listQueuedFuel,
  listQueuedIncidents,
  listQueuedInspections,
  putQueuedFuel,
  putQueuedIncident,
  putQueuedInspection,
  readOfflineSnapshot,
  writeOfflineSnapshot,
} from '../lib/offlineStore.ts';
import {
  areOfflineSnapshotPayloadsEqual,
  buildOfflineSnapshotKey,
  countOutboxStatus,
  evaluateOfflineInspectionSummary,
  filterActiveTripsForOfflineCache,
  filterAssignedVehiclesForOfflineCache,
  isOfflineNetworkError,
  type OfflineInspectionItem,
  type OfflineOperationalSnapshot,
  type QueuedFuelEntry,
  type QueuedIncidentEntry,
  type QueuedInspectionEntry,
} from '../shared/offlineSync.ts';

export interface QueueInspectionInput {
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
}

export interface QueueFuelInput {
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
}

export interface QueueIncidentInput {
  vehicleId: string;
  vehicleReg: string;
  severity?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  title: string;
  description: string;
  location: string;
}

interface OfflineSyncContextValue {
  isOnline: boolean;
  swReady: boolean;
  isSyncing: boolean;
  justSynced: boolean;
  lastSyncedAt: string | null;
  snapshot: OfflineOperationalSnapshot | null;
  pendingInspections: QueuedInspectionEntry[];
  pendingFuel: QueuedFuelEntry[];
  pendingIncidents: QueuedIncidentEntry[];
  pendingCount: number;
  failedCount: number;
  queueInspection: (input: QueueInspectionInput) => Promise<QueuedInspectionEntry>;
  removeQueuedInspection: (localId: string) => Promise<void>;
  queueFuel: (input: QueueFuelInput) => Promise<QueuedFuelEntry>;
  removeQueuedFuel: (localId: string) => Promise<void>;
  queueIncident: (input: QueueIncidentInput) => Promise<QueuedIncidentEntry>;
  removeQueuedIncident: (localId: string) => Promise<void>;
  syncNow: (options?: { source?: 'auto' | 'manual' }) => Promise<void>;
  saveTripsSnapshot: (trips: any[]) => Promise<void>;
  saveTripDetailSnapshot: (tripId: string, detail: any) => Promise<void>;
  saveVehiclesSnapshot: (vehicles: any[]) => Promise<void>;
  saveInspectionsSnapshot: (inspections: any[]) => Promise<void>;
  getCachedTripDetail: (tripId: string) => any | null;
}

const OfflineSyncContext = createContext<OfflineSyncContextValue | null>(null);

function makeLocalId(prefix: 'insp' | 'fuel' | 'inc' = 'insp'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `offline-${prefix}-${crypto.randomUUID()}`;
  }
  return `offline-${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function OfflineSyncProvider({ children }: { children: React.ReactNode }) {
  const { user, activeOrg, apiFetch, can } = useAuth();
  const qc = useQueryClient();

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [swReady, setSwReady] = useState<boolean>(() =>
    typeof navigator !== 'undefined' && 'serviceWorker' in navigator && Boolean(navigator.serviceWorker.controller)
  );
  const [isSyncing, setIsSyncing] = useState(false);
  const [justSynced, setJustSynced] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<OfflineOperationalSnapshot | null>(null);
  const [pendingInspections, setPendingInspections] = useState<QueuedInspectionEntry[]>([]);
  const [pendingFuel, setPendingFuel] = useState<QueuedFuelEntry[]>([]);
  const [pendingIncidents, setPendingIncidents] = useState<QueuedIncidentEntry[]>([]);

  const snapshotRef = useRef<OfflineOperationalSnapshot | null>(null);
  const snapshotQueueRef = useRef<Promise<void>>(Promise.resolve());
  const syncInFlightRef = useRef(false);
  const justSyncedTimerRef = useRef<number | null>(null);
  const prevOnlineRef = useRef<boolean>(isOnline);
  const lastAutoSyncAttemptRef = useRef<{ key: string; pendingCount: number }>({
    key: '',
    pendingCount: 0,
  });
  const apiFetchRef = useRef(apiFetch);
  apiFetchRef.current = apiFetch;
  const canRef = useRef(can);
  canRef.current = can;

  const userUid = user?.uid ?? null;
  const orgId = activeOrg?.id ?? null;

  // Register Vite PWA service worker and monitor active control state
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    let active = true;

    const markReady = () => {
      if (active) {
        setSwReady((prev) => (prev ? prev : true));
      }
    };

    const updateSW = registerSW({
      immediate: true,
      onRegisteredSW(_swUrl, registration) {
        if (registration?.active || navigator.serviceWorker.controller) {
          markReady();
        }
      },
      onOfflineReady() {
        markReady();
      },
    });

    const handleControllerChange = () => markReady();
    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);
    navigator.serviceWorker.ready
      .then(() => markReady())
      .catch(() => {
        // Ignore if registration unavailable
      });

    void updateSW;

    return () => {
      active = false;
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
    };
  }, []);

  // Track live browser connectivity
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Load tenant-scoped snapshot & queued inspections whenever user or workspace changes
  useEffect(() => {
    let cancelled = false;
    if (!userUid || !orgId) {
      snapshotRef.current = null;
      setSnapshot(null);
      setPendingInspections([]);
      setPendingFuel([]);
      setPendingIncidents([]);
      return;
    }

    (async () => {
      const [loadedSnap, loadedInsp, loadedFuel, loadedInc] = await Promise.all([
        readOfflineSnapshot(userUid, orgId),
        listQueuedInspections(userUid, orgId),
        listQueuedFuel(userUid, orgId),
        listQueuedIncidents(userUid, orgId),
      ]);
      if (!cancelled) {
        snapshotRef.current = loadedSnap;
        setSnapshot(loadedSnap);
        setPendingInspections(loadedInsp);
        setPendingFuel(loadedFuel);
        setPendingIncidents(loadedInc);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [orgId, userUid]);

  const updateSnapshot = useCallback(
    (
      mutator: (prev: OfflineOperationalSnapshot) => OfflineOperationalSnapshot
    ): Promise<void> => {
      if (!userUid || !orgId) return Promise.resolve();
      const run = snapshotQueueRef.current.then(async () => {
        const key = buildOfflineSnapshotKey(userUid, orgId);
        const current = snapshotRef.current;
        const hasInMemory = Boolean(current && current.snapshotKey === key);
        const base: OfflineOperationalSnapshot =
          hasInMemory && current
            ? current
            : (await readOfflineSnapshot(userUid, orgId)) || {
                snapshotKey: key,
                userUid,
                organizationId: orgId,
                activeTrips: [],
                tripDetailsById: {},
                assignedVehicles: [],
                recentInspections: [],
                cachedAt: new Date().toISOString(),
              };

        const mutated = mutator(base);
        if (hasInMemory && areOfflineSnapshotPayloadsEqual(base, mutated)) {
          return;
        }
        const next: OfflineOperationalSnapshot = {
          ...mutated,
          cachedAt: new Date().toISOString(),
        };
        snapshotRef.current = next;
        setSnapshot(next);
        await writeOfflineSnapshot(next);
      });
      snapshotQueueRef.current = run.catch(() => undefined);
      return run;
    },
    [orgId, userUid]
  );

  const saveTripsSnapshot = useCallback(
    async (trips: any[]) => {
      await updateSnapshot((prev) => ({
        ...prev,
        activeTrips: filterActiveTripsForOfflineCache(trips),
      }));
    },
    [updateSnapshot]
  );

  const saveTripDetailSnapshot = useCallback(
    async (tripId: string, detail: any) => {
      if (!tripId || !detail) return;
      await updateSnapshot((prev) => {
        const nextDetails = { ...(prev.tripDetailsById || {}), [tripId]: detail };
        const keys = Object.keys(nextDetails);
        if (keys.length > 15) {
          for (const oldKey of keys.slice(0, keys.length - 15)) {
            delete nextDetails[oldKey];
          }
        }
        return {
          ...prev,
          tripDetailsById: nextDetails,
        };
      });
    },
    [updateSnapshot]
  );

  const saveVehiclesSnapshot = useCallback(
    async (vehicles: any[]) => {
      await updateSnapshot((prev) => ({
        ...prev,
        assignedVehicles: filterAssignedVehiclesForOfflineCache(vehicles),
      }));
    },
    [updateSnapshot]
  );

  const saveInspectionsSnapshot = useCallback(
    async (inspections: any[]) => {
      await updateSnapshot((prev) => ({
        ...prev,
        recentInspections: Array.isArray(inspections) ? inspections.slice(0, 25) : [],
      }));
    },
    [updateSnapshot]
  );

  const getCachedTripDetail = useCallback(
    (tripId: string) => {
      if (!snapshot || !tripId) return null;
      const exact = snapshot.tripDetailsById?.[tripId];
      if (exact) return exact;

      const trip = (snapshot.activeTrips || []).find((t) => t.id === tripId);
      if (!trip) return null;

      const vehicle = (snapshot.assignedVehicles || []).find((v) => v.id === trip.vehicleId) || (
        trip.vehicleReg
          ? {
              id: trip.vehicleId,
              registrationNumber: trip.vehicleReg,
              make: trip.vehicleName || '',
              model: '',
              currentOdometerKm: trip.startOdometerKm ?? 0,
            }
          : null
      );

      const driver = trip.driverName
        ? { id: trip.driverId, fullName: trip.driverName }
        : null;

      const linkedInspections = (snapshot.recentInspections || []).filter(
        (insp) => insp.tripId === trip.id || (trip.vehicleId && insp.vehicleId === trip.vehicleId)
      );

      return {
        trip,
        vehicle,
        driver,
        locations: [],
        expenses: [],
        fuelTransactions: [],
        inspections: linkedInspections,
        isOfflineSnapshot: true,
      };
    },
    [snapshot]
  );

  const queueInspection = useCallback(
    async (input: QueueInspectionInput): Promise<QueuedInspectionEntry> => {
      if (!userUid || !orgId) {
        throw new Error('Sign in and select a workspace before saving inspections.');
      }

      const entry: QueuedInspectionEntry = {
        localId: makeLocalId(),
        userUid,
        organizationId: orgId,
        vehicleId: input.vehicleId,
        vehicleReg: input.vehicleReg,
        vehicleModel: input.vehicleModel,
        driverId: input.driverId,
        driverName: input.driverName,
        tripId: input.tripId,
        inspectionType: input.inspectionType,
        odometerKm: input.odometerKm,
        damageNotes: input.damageNotes,
        items: input.items,
        queuedAt: new Date().toISOString(),
        syncStatus: 'PENDING',
        lastError: null,
      };

      await putQueuedInspection(entry);
      const updatedQueue = await listQueuedInspections(userUid, orgId);
      setPendingInspections(updatedQueue);

      const evalSummary = evaluateOfflineInspectionSummary(input.items);
      await updateSnapshot((prev) => ({
        ...prev,
        assignedVehicles: prev.assignedVehicles.map((v) =>
          v.id === input.vehicleId
            ? {
                ...v,
                currentOdometerKm: Math.max(Number(v.currentOdometerKm || 0), input.odometerKm),
                isSafeToOperate: evalSummary.hasCriticalFailure ? false : v.isSafeToOperate,
              }
            : v
        ),
      }));

      return entry;
    },
    [orgId, updateSnapshot, userUid]
  );

  const removeQueuedInspection = useCallback(
    async (localId: string) => {
      await deleteQueuedInspection(localId);
      if (userUid && orgId) {
        setPendingInspections(await listQueuedInspections(userUid, orgId));
      } else {
        setPendingInspections((prev) => prev.filter((item) => item.localId !== localId));
      }
    },
    [orgId, userUid]
  );

  const queueFuel = useCallback(
    async (input: QueueFuelInput): Promise<QueuedFuelEntry> => {
      if (!userUid || !orgId) {
        throw new Error('Sign in and select a workspace before saving fuel logs.');
      }
      const entry: QueuedFuelEntry = {
        localId: makeLocalId('fuel'),
        userUid,
        organizationId: orgId,
        vehicleId: input.vehicleId,
        vehicleReg: input.vehicleReg,
        driverId: input.driverId,
        driverName: input.driverName,
        tripId: input.tripId,
        tripCode: input.tripCode,
        station: input.station,
        fuelType: input.fuelType,
        litres: input.litres,
        unitPrice: input.unitPrice,
        odometerKm: input.odometerKm,
        receiptUrl: input.receiptUrl || null,
        queuedAt: new Date().toISOString(),
        syncStatus: 'PENDING',
        lastError: null,
      };
      await putQueuedFuel(entry);
      setPendingFuel(await listQueuedFuel(userUid, orgId));
      await updateSnapshot((prev) => ({
        ...prev,
        assignedVehicles: prev.assignedVehicles.map((v) =>
          v.id === input.vehicleId
            ? { ...v, currentOdometerKm: Math.max(Number(v.currentOdometerKm || 0), input.odometerKm) }
            : v,
        ),
      }));
      return entry;
    },
    [orgId, updateSnapshot, userUid],
  );

  const removeQueuedFuel = useCallback(
    async (localId: string) => {
      await deleteQueuedFuel(localId);
      if (userUid && orgId) {
        setPendingFuel(await listQueuedFuel(userUid, orgId));
      } else {
        setPendingFuel((prev) => prev.filter((item) => item.localId !== localId));
      }
    },
    [orgId, userUid],
  );

  const queueIncident = useCallback(
    async (input: QueueIncidentInput): Promise<QueuedIncidentEntry> => {
      if (!userUid || !orgId) {
        throw new Error('Sign in and select a workspace before saving incident reports.');
      }
      const entry: QueuedIncidentEntry = {
        localId: makeLocalId('inc'),
        userUid,
        organizationId: orgId,
        vehicleId: input.vehicleId,
        vehicleReg: input.vehicleReg,
        severity: input.severity || 'MEDIUM',
        title: input.title,
        description: input.description,
        location: input.location,
        queuedAt: new Date().toISOString(),
        syncStatus: 'PENDING',
        lastError: null,
      };
      await putQueuedIncident(entry);
      setPendingIncidents(await listQueuedIncidents(userUid, orgId));
      return entry;
    },
    [orgId, userUid],
  );

  const removeQueuedIncident = useCallback(
    async (localId: string) => {
      await deleteQueuedIncident(localId);
      if (userUid && orgId) {
        setPendingIncidents(await listQueuedIncidents(userUid, orgId));
      } else {
        setPendingIncidents((prev) => prev.filter((item) => item.localId !== localId));
      }
    },
    [orgId, userUid],
  );

  const syncNow = useCallback(
    async ({ source = 'manual' }: { source?: 'auto' | 'manual' } = {}) => {
      if (!userUid || !orgId) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setIsOnline(false);
        if (source === 'manual') {
          toast.error('Still offline. Queued records will sync automatically when connectivity returns.');
        }
        return;
      }
      if (syncInFlightRef.current) return;

      syncInFlightRef.current = true;
      setIsSyncing(true);

      try {
        const [inspQueue, fuelQueue, incQueue] = await Promise.all([
          listQueuedInspections(userUid, orgId),
          listQueuedFuel(userUid, orgId),
          listQueuedIncidents(userUid, orgId),
        ]);

        const pickCandidates = <T extends { syncStatus: 'PENDING' | 'FAILED' }>(list: T[]) =>
          source === 'manual' ? list : list.filter((item) => item.syncStatus === 'PENDING');

        let uploadedCount = 0;
        let failedCount = 0;
        let abortedOffline = false;

        // 1. Pre-trip inspections first
        for (const entry of pickCandidates(inspQueue)) {
          try {
            await apiFetchRef.current('/inspections', {
              method: 'POST',
              body: JSON.stringify({
                vehicleId: entry.vehicleId,
                driverId: entry.driverId || null,
                tripId: entry.tripId || null,
                inspectionType: entry.inspectionType,
                odometerKm: entry.odometerKm,
                damageNotes: entry.damageNotes || undefined,
                items: entry.items,
              }),
            });
            await deleteQueuedInspection(entry.localId);
            uploadedCount += 1;
          } catch (err) {
            if (isOfflineNetworkError(err)) {
              setIsOnline(false);
              abortedOffline = true;
              break;
            }
            const errMsg = err instanceof Error ? err.message : 'Unable to sync queued inspection';
            await putQueuedInspection({ ...entry, syncStatus: 'FAILED', lastError: errMsg });
            failedCount += 1;
          }
        }

        // 2. Fuel logs second (preserves monotonic odometer progression)
        if (!abortedOffline) {
          for (const entry of pickCandidates(fuelQueue)) {
            try {
              await apiFetchRef.current('/fuel', {
                method: 'POST',
                body: JSON.stringify({
                  vehicleId: entry.vehicleId,
                  driverId: entry.driverId || null,
                  tripId: entry.tripId || null,
                  station: entry.station,
                  fuelType: entry.fuelType,
                  litres: entry.litres,
                  unitPrice: entry.unitPrice,
                  odometerKm: entry.odometerKm,
                  receiptUrl: entry.receiptUrl || null,
                }),
              });
              await deleteQueuedFuel(entry.localId);
              uploadedCount += 1;
            } catch (err) {
              if (isOfflineNetworkError(err)) {
                setIsOnline(false);
                abortedOffline = true;
                break;
              }
              const errMsg = err instanceof Error ? err.message : 'Unable to sync queued fuel log';
              await putQueuedFuel({ ...entry, syncStatus: 'FAILED', lastError: errMsg });
              failedCount += 1;
            }
          }
        }

        // 3. Roadside incident reports third
        if (!abortedOffline) {
          for (const entry of pickCandidates(incQueue)) {
            try {
              await apiFetchRef.current('/incidents', {
                method: 'POST',
                body: JSON.stringify({
                  vehicleId: entry.vehicleId,
                  severity: entry.severity,
                  title: entry.title,
                  description: entry.description,
                  location: entry.location,
                }),
              });
              await deleteQueuedIncident(entry.localId);
              uploadedCount += 1;
            } catch (err) {
              if (isOfflineNetworkError(err)) {
                setIsOnline(false);
                abortedOffline = true;
                break;
              }
              const errMsg = err instanceof Error ? err.message : 'Unable to sync queued incident';
              await putQueuedIncident({ ...entry, syncStatus: 'FAILED', lastError: errMsg });
              failedCount += 1;
            }
          }
        }

        if (!abortedOffline) {
          // Refresh active trips, assigned vehicles, and recent inspections for offline readiness
          const nextTrips = canRef.current('trips:read')
            ? await apiFetchRef.current<{ trips: any[] }>('/trips').then((r) => r.trips || []).catch(() => null)
            : null;
          const nextVehicles = canRef.current('vehicles:read')
            ? await apiFetchRef.current<{ vehicles: any[] }>('/vehicles?limit=50')
                .then((r) => r.vehicles || [])
                .catch(() => null)
            : null;
          const nextInspections = canRef.current('inspections:read')
            ? await apiFetchRef.current<{ inspections: any[] }>('/inspections')
                .then((r) => r.inspections || [])
                .catch(() => null)
            : null;

          const activeTripsSubset = nextTrips ? filterActiveTripsForOfflineCache(nextTrips) : null;
          const detailEntries: Array<[string, any]> = [];
          if (activeTripsSubset && canRef.current('trips:read')) {
            const topActive = activeTripsSubset.slice(0, 5);
            const fetchedDetails = await Promise.all(
              topActive.map((t) =>
                apiFetchRef.current<any>(`/trips/${t.id}`)
                  .then((detail) => [t.id, detail] as [string, any])
                  .catch(() => null)
              )
            );
            for (const pair of fetchedDetails) {
              if (pair) detailEntries.push(pair);
            }
          }

          await updateSnapshot((prev) => {
            const mergedDetails = { ...(prev.tripDetailsById || {}) };
            for (const [tid, detail] of detailEntries) {
              mergedDetails[tid] = detail;
            }
            return {
              ...prev,
              activeTrips: activeTripsSubset ?? prev.activeTrips,
              assignedVehicles: nextVehicles
                ? filterAssignedVehiclesForOfflineCache(nextVehicles)
                : prev.assignedVehicles,
              recentInspections: nextInspections
                ? nextInspections.slice(0, 25)
                : prev.recentInspections,
              tripDetailsById: mergedDetails,
            };
          });

          invalidateFleetOdometerQueries(qc);
          setLastSyncedAt(new Date().toISOString());

          if (uploadedCount > 0 || source === 'manual') {
            if (justSyncedTimerRef.current) {
              window.clearTimeout(justSyncedTimerRef.current);
            }
            setJustSynced(true);
            justSyncedTimerRef.current = window.setTimeout(() => setJustSynced(false), 3500);
          }

          if (uploadedCount > 0 && failedCount === 0) {
            toast.success(
              `Synced ${uploadedCount} offline ${uploadedCount === 1 ? 'record' : 'records'} and refreshed fleet data`
            );
          } else if (failedCount > 0) {
            toast.error(
              `${uploadedCount} synced, ${failedCount} queued ${failedCount === 1 ? 'record needs' : 'records need'} review`
            );
          } else if (source === 'manual') {
            toast.success('Background trip, vehicle, and inspection cache updated');
          }
        }

        const [refreshedInsp, refreshedFuel, refreshedInc] = await Promise.all([
          listQueuedInspections(userUid, orgId),
          listQueuedFuel(userUid, orgId),
          listQueuedIncidents(userUid, orgId),
        ]);
        setPendingInspections(refreshedInsp);
        setPendingFuel(refreshedFuel);
        setPendingIncidents(refreshedInc);
      } finally {
        syncInFlightRef.current = false;
        setIsSyncing(false);
      }
    },
    [orgId, qc, updateSnapshot, userUid]
  );

  // Automatically trigger background sync when connectivity returns or tab gains focus with pending entries
  const { pendingCount, failedCount } = useMemo(
    () => countOutboxStatus(pendingInspections, pendingFuel, pendingIncidents),
    [pendingFuel, pendingIncidents, pendingInspections],
  );
  const pendingOnlyCount = pendingCount;

  useEffect(() => {
    const scopeKey = userUid && orgId ? buildOfflineSnapshotKey(userUid, orgId) : '';
    const wentOnline = !prevOnlineRef.current && isOnline;
    prevOnlineRef.current = isOnline;

    if (!isOnline || !scopeKey) {
      if (!isOnline) {
        lastAutoSyncAttemptRef.current = { key: scopeKey, pendingCount: 0 };
      }
      return;
    }

    const prevAttempt = lastAutoSyncAttemptRef.current;
    const newPendingForScope =
      pendingOnlyCount > 0 &&
      (prevAttempt.key !== scopeKey || prevAttempt.pendingCount !== pendingOnlyCount);

    if (wentOnline || newPendingForScope) {
      lastAutoSyncAttemptRef.current = { key: scopeKey, pendingCount: pendingOnlyCount };
      void syncNow({ source: 'auto' });
    } else if (pendingOnlyCount === 0 && prevAttempt.pendingCount !== 0) {
      lastAutoSyncAttemptRef.current = { key: scopeKey, pendingCount: 0 };
    }
  }, [isOnline, orgId, pendingOnlyCount, syncNow, userUid]);

  useEffect(() => {
    const handleVisibilityOrFocus = () => {
      if (
        document.visibilityState === 'visible' &&
        navigator.onLine &&
        pendingOnlyCount > 0 &&
        !syncInFlightRef.current
      ) {
        void syncNow({ source: 'auto' });
      }
    };
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    return () => {
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [pendingOnlyCount, syncNow]);

  useEffect(() => {
    return () => {
      if (justSyncedTimerRef.current) {
        window.clearTimeout(justSyncedTimerRef.current);
      }
    };
  }, []);

  const contextValue = useMemo(
    () => ({
      isOnline,
      swReady,
      isSyncing,
      justSynced,
      lastSyncedAt,
      snapshot,
      pendingInspections,
      pendingFuel,
      pendingIncidents,
      pendingCount,
      failedCount,
      queueInspection,
      removeQueuedInspection,
      queueFuel,
      removeQueuedFuel,
      queueIncident,
      removeQueuedIncident,
      syncNow,
      saveTripsSnapshot,
      saveTripDetailSnapshot,
      saveVehiclesSnapshot,
      saveInspectionsSnapshot,
      getCachedTripDetail,
    }),
    [
      failedCount,
      getCachedTripDetail,
      isOnline,
      isSyncing,
      justSynced,
      lastSyncedAt,
      pendingCount,
      pendingFuel,
      pendingIncidents,
      pendingInspections,
      queueFuel,
      queueIncident,
      queueInspection,
      removeQueuedFuel,
      removeQueuedIncident,
      removeQueuedInspection,
      saveInspectionsSnapshot,
      saveTripDetailSnapshot,
      saveTripsSnapshot,
      saveVehiclesSnapshot,
      snapshot,
      swReady,
      syncNow,
    ]
  );

  return (
    <OfflineSyncContext.Provider value={contextValue}>
      {children}
    </OfflineSyncContext.Provider>
  );
}

export function useOfflineSync() {
  const ctx = useContext(OfflineSyncContext);
  if (!ctx) throw new Error('useOfflineSync must be used inside OfflineSyncProvider');
  return ctx;
}
