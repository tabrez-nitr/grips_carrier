/**
 * Full offline IndexedDB mirror & outbox queue for Grips Carrier.
 *
 * Stores:
 *   - entries_cache: complete local mirror of all vehicle entries (supports
 *     offline viewing, search, date filtering, sorting, pagination & exports).
 *   - sync_outbox: FIFO queue of pending create/update/delete mutations with
 *     client_mutation_id for duplicate-free idempotent replay.
 *   - meta: sync cursor, cached settings, and temporary negative ID sequence.
 */

import type {
  AppSettings,
  EntriesExportResponse,
  EntriesListResponse,
  EntryFilters,
  EntryFormData,
  VehicleEntry,
} from "./types";

const IDB_NAME = "grips_carrier_offline_db";
const IDB_VERSION = 1;
const STORE_ENTRIES = "entries_cache";
const STORE_OUTBOX = "sync_outbox";
const STORE_META = "meta";

export interface OutboxItem {
  id?: number;
  client_mutation_id: string;
  type: "create" | "update" | "delete";
  entry_id: number;
  payload?: EntryFormData & { client_mutation_id?: string };
  status: "pending" | "conflict";
  error?: string;
  created_at: string;
}

export function isOfflineStoreSupported(): boolean {
  return typeof window !== "undefined" && typeof indexedDB !== "undefined";
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_ENTRIES)) {
        db.createObjectStore(STORE_ENTRIES, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
        db.createObjectStore(STORE_OUTBOX, { keyPath: "id", autoIncrement: true });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META);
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

function parseRupeesToPaiseClient(raw: string): number | null {
  const cleaned = raw.replace(/₹/g, "").replace(/,/g, "").replace(/^INR/i, "").trim();
  if (cleaned === "") return null;
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const [rupeesStr, fracStr = ""] = cleaned.split(".");
  return Number(rupeesStr) * 100 + Number(fracStr.padEnd(2, "0"));
}

function formatPaisePlainClient(paise: number | null): string | null {
  if (paise === null) return null;
  const abs = Math.abs(Math.trunc(paise));
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  return rem === 0 ? String(rupees) : `${rupees}.${String(rem).padStart(2, "0")}`;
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

  // Preserve any unsynced offline-created entries (negative IDs)
  const existing = (await reqPromise(store.getAll())) as VehicleEntry[];
  const tempEntries = existing.filter((e) => e.id < 0);

  store.clear();
  for (const entry of entries) {
    store.put(entry);
  }
  for (const temp of tempEntries) {
    store.put(temp);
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
  const val = (await reqPromise(tx.objectStore(STORE_ENTRIES).get(id))) as VehicleEntry | undefined;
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

function buildLocalEntry(id: number, form: EntryFormData, existing?: VehicleEntry): VehicleEntry {
  const nowIso = new Date().toISOString();
  const rate_paise = parseRupeesToPaiseClient(form.rate);
  const cash_paise = parseRupeesToPaiseClient(form.cash);
  const diesel_paise = parseRupeesToPaiseClient(form.diesel);
  const tc_paise = parseRupeesToPaiseClient(form.tc);
  const tds_paise = parseRupeesToPaiseClient(form.tds);
  const extra_paise = parseRupeesToPaiseClient(form.extra);
  const account_paise = parseRupeesToPaiseClient(form.account);
  const total_advance_paise = parseRupeesToPaiseClient(form.total_advance);

  const parsedSno = Number(form.serial_no.trim());
  const serial_no =
    Number.isInteger(parsedSno) && parsedSno >= 1
      ? parsedSno
      : existing?.serial_no ?? Math.abs(id);

  return {
    id,
    serial_no,
    entry_date: form.entry_date,
    vehicle_no: form.vehicle_no.trim(),
    lr_no: form.lr_no.trim() || null,
    party_name: form.party_name.trim() || null,
    rate_paise,
    rate: formatPaisePlainClient(rate_paise),
    cash_paise,
    cash: formatPaisePlainClient(cash_paise),
    diesel_paise,
    diesel: formatPaisePlainClient(diesel_paise),
    tc_paise,
    tc: formatPaisePlainClient(tc_paise),
    tds_paise,
    tds: formatPaisePlainClient(tds_paise),
    extra_paise,
    extra: formatPaisePlainClient(extra_paise),
    account_paise,
    account: formatPaisePlainClient(account_paise),
    account_marker: form.account_marker ? form.account_marker : null,
    total_advance_paise,
    total_advance: formatPaisePlainClient(total_advance_paise),
    payment_date: form.payment_date || null,
    remarks: form.remarks.trim() || null,
    created_at: existing?.created_at ?? nowIso,
    updated_at: nowIso,
  };
}

function generateMutationId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `mut_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

async function nextTempEntryId(): Promise<number> {
  const prev = (await getMeta<number>("temp_id_counter")) ?? 0;
  const next = prev - 1;
  await setMeta("temp_id_counter", next);
  return next;
}

export async function enqueueOfflineCreate(form: EntryFormData): Promise<VehicleEntry> {
  const tempId = await nextTempEntryId();
  const mutationId = generateMutationId();

  // Compute next local S.No if user left it blank
  let effectiveForm = form;
  if (!form.serial_no.trim()) {
    const all = await getAllCachedEntries();
    const maxSno = all.reduce((max, e) => Math.max(max, e.serial_no || 0), 0);
    const cachedSettings = await getCachedSettingsLocal();
    const nextSno = Math.max(maxSno + 1, cachedSettings?.next_serial ?? 1);
    effectiveForm = { ...form, serial_no: String(nextSno) };
  }

  const localEntry = buildLocalEntry(tempId, effectiveForm);
  await upsertCachedEntry(localEntry);

  const db = await openOfflineDb();
  const tx = db.transaction(STORE_OUTBOX, "readwrite");
  const item: OutboxItem = {
    client_mutation_id: mutationId,
    type: "create",
    entry_id: tempId,
    payload: { ...effectiveForm, client_mutation_id: mutationId },
    status: "pending",
    created_at: new Date().toISOString(),
  };
  tx.objectStore(STORE_OUTBOX).add(item);
  await txDone(tx);
  db.close();

  window.dispatchEvent(new Event("tr-offline-status-changed"));
  return localEntry;
}

export async function enqueueOfflineUpdate(
  id: number,
  form: EntryFormData
): Promise<VehicleEntry> {
  const existing = (await getCachedEntryById(id)) ?? undefined;
  const localEntry = buildLocalEntry(id, form, existing);
  await upsertCachedEntry(localEntry);

  const db = await openOfflineDb();
  const tx = db.transaction(STORE_OUTBOX, "readwrite");
  const store = tx.objectStore(STORE_OUTBOX);

  // If updating an unsynced offline create, fold directly into that create item
  if (id < 0) {
    const all = (await reqPromise(store.getAll())) as OutboxItem[];
    const createItem = all.find((i) => i.type === "create" && i.entry_id === id);
    if (createItem && createItem.id !== undefined) {
      createItem.payload = {
        ...form,
        client_mutation_id: createItem.client_mutation_id,
      };
      createItem.status = "pending";
      createItem.error = undefined;
      store.put(createItem);
      await txDone(tx);
      db.close();
      window.dispatchEvent(new Event("tr-offline-status-changed"));
      return localEntry;
    }
  }

  const item: OutboxItem = {
    client_mutation_id: generateMutationId(),
    type: "update",
    entry_id: id,
    payload: { ...form },
    status: "pending",
    created_at: new Date().toISOString(),
  };
  store.add(item);
  await txDone(tx);
  db.close();

  window.dispatchEvent(new Event("tr-offline-status-changed"));
  return localEntry;
}

export async function enqueueOfflineDelete(id: number): Promise<void> {
  await deleteCachedEntry(id);

  const db = await openOfflineDb();
  const tx = db.transaction(STORE_OUTBOX, "readwrite");
  const store = tx.objectStore(STORE_OUTBOX);

  if (id < 0) {
    // Cancel pending offline create/updates for a row that never reached the server
    const all = (await reqPromise(store.getAll())) as OutboxItem[];
    for (const item of all) {
      if (item.entry_id === id && item.id !== undefined) {
        store.delete(item.id);
      }
    }
    await txDone(tx);
    db.close();
    window.dispatchEvent(new Event("tr-offline-status-changed"));
    return;
  }

  const item: OutboxItem = {
    client_mutation_id: generateMutationId(),
    type: "delete",
    entry_id: id,
    status: "pending",
    created_at: new Date().toISOString(),
  };
  store.add(item);
  await txDone(tx);
  db.close();

  window.dispatchEvent(new Event("tr-offline-status-changed"));
}

export async function listOutboxItems(): Promise<OutboxItem[]> {
  if (!isOfflineStoreSupported()) return [];
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(STORE_OUTBOX, "readonly");
    const items = (await reqPromise(tx.objectStore(STORE_OUTBOX).getAll())) as OutboxItem[];
    db.close();
    return (items ?? []).sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
  } catch {
    return [];
  }
}

export async function removeOutboxItem(id: number): Promise<void> {
  if (!isOfflineStoreSupported()) return;
  const db = await openOfflineDb();
  const tx = db.transaction(STORE_OUTBOX, "readwrite");
  tx.objectStore(STORE_OUTBOX).delete(id);
  await txDone(tx);
  db.close();
}

export async function updateOutboxItem(item: OutboxItem): Promise<void> {
  if (!isOfflineStoreSupported()) return;
  const db = await openOfflineDb();
  const tx = db.transaction(STORE_OUTBOX, "readwrite");
  tx.objectStore(STORE_OUTBOX).put(item);
  await txDone(tx);
  db.close();
}

export async function remapOutboxTempId(tempId: number, realId: number): Promise<void> {
  if (!isOfflineStoreSupported()) return;
  const db = await openOfflineDb();
  const tx = db.transaction(STORE_OUTBOX, "readwrite");
  const store = tx.objectStore(STORE_OUTBOX);
  const items = (await reqPromise(store.getAll())) as OutboxItem[];
  for (const item of items) {
    if (item.entry_id === tempId && item.id !== undefined) {
      item.entry_id = realId;
      store.put(item);
    }
  }
  await txDone(tx);
  db.close();
}

export async function clearAllOfflineData(): Promise<void> {
  if (!isOfflineStoreSupported()) return;
  const db = await openOfflineDb();
  const tx = db.transaction([STORE_ENTRIES, STORE_OUTBOX, STORE_META], "readwrite");
  tx.objectStore(STORE_ENTRIES).clear();
  tx.objectStore(STORE_OUTBOX).clear();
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
