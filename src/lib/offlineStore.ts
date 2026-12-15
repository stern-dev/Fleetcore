import {
  buildOfflineSnapshotKey,
  type OfflineOperationalSnapshot,
  type QueuedFuelEntry,
  type QueuedIncidentEntry,
  type QueuedInspectionEntry,
} from '../shared/offlineSync.ts';

const DB_NAME = 'fleetcore_offline_v1';
const DB_VERSION = 2;
const SNAPSHOT_STORE = 'snapshots';
const INSPECTION_OUTBOX_STORE = 'inspection_outbox';
const FUEL_OUTBOX_STORE = 'fuel_outbox';
const INCIDENT_OUTBOX_STORE = 'incident_outbox';

const FALLBACK_SNAPSHOT_PREFIX = 'fleetcore:offline-snapshot:';
const FALLBACK_INSPECTION_OUTBOX_KEY = 'fleetcore:offline-outbox';
const FALLBACK_FUEL_OUTBOX_KEY = 'fleetcore:offline-fuel-outbox';
const FALLBACK_INCIDENT_OUTBOX_KEY = 'fleetcore:offline-incident-outbox';

interface BaseOutboxRecord {
  localId: string;
  userUid: string;
  organizationId: string;
  queuedAt: string;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = window.indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
            db.createObjectStore(SNAPSHOT_STORE, { keyPath: 'snapshotKey' });
          }
          if (!db.objectStoreNames.contains(INSPECTION_OUTBOX_STORE)) {
            db.createObjectStore(INSPECTION_OUTBOX_STORE, { keyPath: 'localId' });
          }
          if (!db.objectStoreNames.contains(FUEL_OUTBOX_STORE)) {
            db.createObjectStore(FUEL_OUTBOX_STORE, { keyPath: 'localId' });
          }
          if (!db.objectStoreNames.contains(INCIDENT_OUTBOX_STORE)) {
            db.createObjectStore(INCIDENT_OUTBOX_STORE, { keyPath: 'localId' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

function readFallbackList<T>(key: string): T[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeFallbackList<T>(key: string, entries: T[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(key, JSON.stringify(entries));
  } catch {
    // Ignore quota errors
  }
}

async function listOutboxEntries<T extends BaseOutboxRecord>(
  storeName: string,
  fallbackKey: string,
  userUid: string,
  organizationId: string,
): Promise<T[]> {
  const db = await openOfflineDb();
  let all: T[] = [];
  if (db) {
    all = await new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => resolve((req.result as T[]) || []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
  } else {
    all = readFallbackList<T>(fallbackKey);
  }
  return all
    .filter((entry) => entry.userUid === userUid && entry.organizationId === organizationId)
    .sort((a, b) => new Date(a.queuedAt).getTime() - new Date(b.queuedAt).getTime());
}

async function putOutboxEntry<T extends BaseOutboxRecord>(
  storeName: string,
  fallbackKey: string,
  entry: T,
): Promise<void> {
  const db = await openOfflineDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(entry);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    return;
  }
  const existing = readFallbackList<T>(fallbackKey).filter((item) => item.localId !== entry.localId);
  existing.push(entry);
  writeFallbackList(fallbackKey, existing);
}

async function deleteOutboxEntry<T extends BaseOutboxRecord>(
  storeName: string,
  fallbackKey: string,
  localId: string,
): Promise<void> {
  const db = await openOfflineDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(localId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    return;
  }
  writeFallbackList(
    fallbackKey,
    readFallbackList<T>(fallbackKey).filter((item) => item.localId !== localId),
  );
}

export async function readOfflineSnapshot(
  userUid: string,
  organizationId: string,
): Promise<OfflineOperationalSnapshot | null> {
  const key = buildOfflineSnapshotKey(userUid, organizationId);
  const db = await openOfflineDb();
  if (db) {
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(SNAPSHOT_STORE, 'readonly');
        const store = tx.objectStore(SNAPSHOT_STORE);
        const req = store.get(key);
        req.onsuccess = () => resolve((req.result as OfflineOperationalSnapshot | undefined) ?? null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(`${FALLBACK_SNAPSHOT_PREFIX}${key}`);
    return raw ? (JSON.parse(raw) as OfflineOperationalSnapshot) : null;
  } catch {
    return null;
  }
}

export async function writeOfflineSnapshot(snapshot: OfflineOperationalSnapshot): Promise<void> {
  const db = await openOfflineDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(SNAPSHOT_STORE, 'readwrite');
        tx.objectStore(SNAPSHOT_STORE).put(snapshot);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    return;
  }
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      `${FALLBACK_SNAPSHOT_PREFIX}${snapshot.snapshotKey}`,
      JSON.stringify(snapshot),
    );
  } catch {
    // Ignore quota errors
  }
}

export const listQueuedInspections = (userUid: string, organizationId: string) =>
  listOutboxEntries<QueuedInspectionEntry>(
    INSPECTION_OUTBOX_STORE,
    FALLBACK_INSPECTION_OUTBOX_KEY,
    userUid,
    organizationId,
  );

export const putQueuedInspection = (entry: QueuedInspectionEntry) =>
  putOutboxEntry<QueuedInspectionEntry>(INSPECTION_OUTBOX_STORE, FALLBACK_INSPECTION_OUTBOX_KEY, entry);

export const deleteQueuedInspection = (localId: string) =>
  deleteOutboxEntry<QueuedInspectionEntry>(INSPECTION_OUTBOX_STORE, FALLBACK_INSPECTION_OUTBOX_KEY, localId);

export const listQueuedFuel = (userUid: string, organizationId: string) =>
  listOutboxEntries<QueuedFuelEntry>(FUEL_OUTBOX_STORE, FALLBACK_FUEL_OUTBOX_KEY, userUid, organizationId);

export const putQueuedFuel = (entry: QueuedFuelEntry) =>
  putOutboxEntry<QueuedFuelEntry>(FUEL_OUTBOX_STORE, FALLBACK_FUEL_OUTBOX_KEY, entry);

export const deleteQueuedFuel = (localId: string) =>
  deleteOutboxEntry<QueuedFuelEntry>(FUEL_OUTBOX_STORE, FALLBACK_FUEL_OUTBOX_KEY, localId);

export const listQueuedIncidents = (userUid: string, organizationId: string) =>
  listOutboxEntries<QueuedIncidentEntry>(
    INCIDENT_OUTBOX_STORE,
    FALLBACK_INCIDENT_OUTBOX_KEY,
    userUid,
    organizationId,
  );

export const putQueuedIncident = (entry: QueuedIncidentEntry) =>
  putOutboxEntry<QueuedIncidentEntry>(INCIDENT_OUTBOX_STORE, FALLBACK_INCIDENT_OUTBOX_KEY, entry);

export const deleteQueuedIncident = (localId: string) =>
  deleteOutboxEntry<QueuedIncidentEntry>(INCIDENT_OUTBOX_STORE, FALLBACK_INCIDENT_OUTBOX_KEY, localId);

export async function clearOfflineDataForUser(userUid: string): Promise<void> {
  const db = await openOfflineDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const storeNames = [
          SNAPSHOT_STORE,
          INSPECTION_OUTBOX_STORE,
          FUEL_OUTBOX_STORE,
          INCIDENT_OUTBOX_STORE,
        ];
        const tx = db.transaction(storeNames, 'readwrite');

        const snapStore = tx.objectStore(SNAPSHOT_STORE);
        const snapReq = snapStore.getAll();
        snapReq.onsuccess = () => {
          const rows = (snapReq.result as OfflineOperationalSnapshot[]) || [];
          for (const row of rows) {
            if (row.userUid === userUid) snapStore.delete(row.snapshotKey);
          }
        };

        for (const outName of [INSPECTION_OUTBOX_STORE, FUEL_OUTBOX_STORE, INCIDENT_OUTBOX_STORE]) {
          const store = tx.objectStore(outName);
          const req = store.getAll();
          req.onsuccess = () => {
            const items = (req.result as BaseOutboxRecord[]) || [];
            for (const item of items) {
              if (item.userUid === userUid) store.delete(item.localId);
            }
          };
        }

        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const prefix = `${FALLBACK_SNAPSHOT_PREFIX}${userUid}::`;
      for (let i = window.localStorage.length - 1; i >= 0; i--) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(prefix)) {
          window.localStorage.removeItem(k);
        }
      }
      for (const key of [
        FALLBACK_INSPECTION_OUTBOX_KEY,
        FALLBACK_FUEL_OUTBOX_KEY,
        FALLBACK_INCIDENT_OUTBOX_KEY,
      ]) {
        writeFallbackList(
          key,
          readFallbackList<BaseOutboxRecord>(key).filter((item) => item.userUid !== userUid),
        );
      }
    } catch {
      // Ignore storage errors
    }
  }
}
