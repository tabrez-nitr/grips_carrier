/**
 * Read-only secondary node (IndexedDB mirror) for Grips Carrier.
 *
 * The Cloudflare Worker / D1 backend is the primary node and handles ALL writes
 * as well as live reads. This local store only caches data pulled from the
 * primary node so the app remains readable (viewing, searching, filtering,
 * sorting, lookups, and Excel/PDF exports) when offline or when the server is
 * unavailable. It NEVER queues or applies local mutations when offline.
 *
 * Stores:
 *   - entries_cache: read-only local mirror of vehicle entries from the primary node.
 *   - meta: sync cursor, cached settings, and cached user info.
 */

import type {
  AppSettings,
  EntriesExportResponse,
  EntriesListResponse,
  EntryFilters,
  VehicleEntry,
} from "./types";

const IDB_NAME = "grips_carrier_offline_db";
const IDB_VERSION = 2;
const STORE_ENTRIES = "entries_cache";
const STORE_OUTBOX = "sync_outbox"; // legacy v1 store, removed on upgrade
const STORE_META = "meta";

export function isOfflineStoreSupported(): boolean {
  return typeof window !== "undefined" && typeof indexedDB !== "undefined";
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_ENTRIES)) {
        db.createObjectStore(STORE_ENTRIES, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META);
      }
      // Drop legacy offline write queue from v1 — local storage is strictly read-only.
      if (db.objectStoreNames.contains(STORE_OUTBOX)) {
        db.deleteObjectStore(STORE_OUTBOX);
      }
      if (event.oldVersion > 0 && event.oldVersion < 2 && req.transaction) {
        const metaStore = req.transaction.objectStore(STORE_META);
        metaStore.delete("temp_id_counter");
        metaStore.delete("last_synced_at");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function reqPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getMeta<T>(key: string): Promise<T | null> {
  if (!isOfflineStoreSupported()) return null;
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(STORE_META, "readonly");
    const val = await reqPromise(tx.objectStore(STORE_META).get(key));
    db.close();
    return (val as T) ?? null;
  } catch {
    return null;
  }
}

export async function setMeta<T>(key: string, value: T): Promise<void> {
  if (!isOfflineStoreSupported()) return;
  const db = await openOfflineDb();
  const tx = db.transaction(STORE_META, "readwrite");
  tx.objectStore(STORE_META).put(value, key);
  await txDone(tx);
  db.close();
}

export async function cacheSettingsLocal(settings: AppSettings): Promise<void> {
  await setMeta("settings", settings);
}

export async function getCachedSettingsLocal(): Promise<AppSettings | null> {
  return getMeta<AppSettings>("settings");
}

export async function getLastSyncCursor(): Promise<string> {
  return (await getMeta<string>("last_synced_at")) ?? "";
}

export async function setLastSyncCursor(cursor: string): Promise<void> {
  await setMeta("last_synced_at", cursor);
}

export async function replaceAllCachedEntries(entries: VehicleEntry[]): Promise<void> {
  if (!isOfflineStoreSupported()) return;
  const db = await openOfflineDb();
  const tx = db.transaction(STORE_ENTRIES, "readwrite");
  const store = tx.objectStore(STORE_ENTRIES);

  store.clear();
  for (const entry of entries) {
    store.put(entry);
  }
  await txDone(tx);
  db.close();
}

export async function upsertCachedEntries(
  entries: VehicleEntry[],
  deletedIds: number[] = []
): Promise<void> {
  if (!isOfflineStoreSupported()) return;
  const db = await openOfflineDb();
  const tx = db.transaction(STORE_ENTRIES, "readwrite");
  const store = tx.objectStore(STORE_ENTRIES);
  for (const entry of entries) {
    store.put(entry);
  }
  for (const id of deletedIds) {
    store.delete(id);
  }
  await txDone(tx);
  db.close();
}

export async function upsertCachedEntry(entry: VehicleEntry): Promise<void> {
  await upsertCachedEntries([entry], []);
}

export async function deleteCachedEntry(id: number): Promise<void> {
  await upsertCachedEntries([], [id]);
}

export async function getCachedEntryById(id: number): Promise<VehicleEntry | null> {
  if (!isOfflineStoreSupported()) return null;
  const db = await openOfflineDb();
  const tx = db.transaction(STORE_ENTRIES, "readonly");
  const val = (await reqPromise(tx.objectStore(STORE_ENTRIES).get(id))) as
    | VehicleEntry
    | undefined;
  db.close();
  return val ?? null;
}

export async function getAllCachedEntries(): Promise<VehicleEntry[]> {
  if (!isOfflineStoreSupported()) return [];
  const db = await openOfflineDb();
  const tx = db.transaction(STORE_ENTRIES, "readonly");
  const all = (await reqPromise(tx.objectStore(STORE_ENTRIES).getAll())) as VehicleEntry[];
  db.close();
  return all ?? [];
}

export async function clearAllOfflineData(): Promise<void> {
  if (!isOfflineStoreSupported()) return;
  const db = await openOfflineDb();
  const tx = db.transaction([STORE_ENTRIES, STORE_META], "readwrite");
  tx.objectStore(STORE_ENTRIES).clear();
  tx.objectStore(STORE_META).clear();
  await txDone(tx);
  db.close();
  window.dispatchEvent(new Event("tr-offline-status-changed"));
}

function filterAndSortLocal(
  entries: VehicleEntry[],
  filters: Partial<EntryFilters>
): VehicleEntry[] {
  const q = (filters.q ?? "").trim().toLowerCase();
  const from = filters.from_date ?? "";
  const to = filters.to_date ?? "";
  const party = (filters.party ?? "").trim();

  const filtered = entries.filter((e) => {
    if (from && e.entry_date < from) return false;
    if (to && e.entry_date > to) return false;
    if (party && (e.party_name ?? "") !== party) return false;
    if (q) {
      const veh = (e.vehicle_no ?? "").toLowerCase();
      const lr = (e.lr_no ?? "").toLowerCase();
      if (!veh.includes(q) && !lr.includes(q)) return false;
    }
    return true;
  });

  const sortBy = filters.sort_by ?? "date";
  const dir = filters.sort_dir === "asc" ? 1 : -1;

  filtered.sort((a, b) => {
    let cmp = 0;
    if (sortBy === "serial_no") {
      cmp = a.serial_no - b.serial_no;
    } else if (sortBy === "vehicle_no") {
      cmp = a.vehicle_no.localeCompare(b.vehicle_no);
    } else if (sortBy === "total_advance") {
      cmp = (a.total_advance_paise ?? -1) - (b.total_advance_paise ?? -1);
    } else if (sortBy === "payment_date") {
      cmp = (a.payment_date ?? "").localeCompare(b.payment_date ?? "");
    } else {
      cmp = a.entry_date.localeCompare(b.entry_date);
      if (cmp === 0) cmp = a.serial_no - b.serial_no;
    }
    if (cmp === 0) cmp = a.id - b.id;
    return cmp * dir;
  });

  return filtered;
}

export async function queryLocalEntries(
  filters: EntryFilters
): Promise<EntriesListResponse> {
  const all = await getAllCachedEntries();
  const sorted = filterAndSortLocal(all, filters);
  const total = sorted.length;
  const pageSize = filters.page_size || 20;
  const page = filters.page || 1;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const start = (page - 1) * pageSize;
  return {
    items: sorted.slice(start, start + pageSize),
    total,
    page,
    page_size: pageSize,
    total_pages: totalPages,
  };
}

export async function exportLocalEntries(
  filters: Partial<EntryFilters>
): Promise<EntriesExportResponse> {
  const all = await getAllCachedEntries();
  const items = filterAndSortLocal(all, filters);
  return { items, total: items.length };
}

export async function lookupLocalVehicles(q: string): Promise<string[]> {
  const all = await getAllCachedEntries();
  const search = q.trim().toLowerCase();
  const unique = new Set<string>();
  for (const e of all) {
    if (!e.vehicle_no) continue;
    if (!search || e.vehicle_no.toLowerCase().includes(search)) {
      unique.add(e.vehicle_no);
    }
  }
  return Array.from(unique).sort().slice(0, 25);
}

export async function lookupLocalParties(): Promise<string[]> {
  const all = await getAllCachedEntries();
  const unique = new Set<string>();
  for (const e of all) {
    const party = (e.party_name ?? "").trim();
    if (party) unique.add(party);
  }
  return Array.from(unique).sort().slice(0, 200);
}
