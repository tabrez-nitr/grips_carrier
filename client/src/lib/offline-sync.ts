/**
 * Background sync engine for Grips Carrier:
 *   1. Replays pending offline outbox mutations in FIFO order (with idempotent
 *      client_mutation_id so retries never duplicate rows).
 *   2. Pulls full or incremental delta mirror into IndexedDB so all entries
 *      remain viewable, searchable, and exportable during server/DB outages.
 */

import {
  deleteCachedEntry,
  getLastSyncCursor,
  listOutboxItems,
  remapOutboxTempId,
  removeOutboxItem,
  replaceAllCachedEntries,
  setLastSyncCursor,
  updateOutboxItem,
  upsertCachedEntries,
  upsertCachedEntry,
} from "./offline-store";
import type { VehicleEntry } from "./types";

let syncInFlight = false;
let isOfflineState = false;

export function getOfflineFlag(): boolean {
  return isOfflineState;
}

export function setOfflineFlag(offline: boolean): void {
  if (isOfflineState !== offline) {
    isOfflineState = offline;
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("tr-offline-status-changed"));
    }
  }
}

export async function getOfflineSummary(): Promise<{
  offline: boolean;
  pendingCount: number;
  conflictCount: number;
}> {
  const items = await listOutboxItems();
  const pendingCount = items.filter((i) => i.status === "pending").length;
  const conflictCount = items.filter((i) => i.status === "conflict").length;
  return {
    offline: isOfflineState,
    pendingCount,
    conflictCount,
  };
}

export async function checkServerHealth(): Promise<boolean> {
  try {
    const res = await fetch("/api/health", { cache: "no-store" });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Pull full mirror on first visit, or fast incremental delta + deleted IDs afterwards.
 */
export async function syncMirrorFromServer(): Promise<boolean> {
  try {
    const since = await getLastSyncCursor();
    const url = since
      ? `/api/entries/sync?since=${encodeURIComponent(since)}`
      : "/api/entries/sync";
    const res = await fetch(url, { credentials: "include" });
    if (!res.ok) {
      if (res.status >= 500) setOfflineFlag(true);
      return false;
    }

    const data = (await res.json()) as {
      mode: "full" | "delta";
      items: VehicleEntry[];
      deleted_ids: number[];
      cursor: string;
    };

    if (data.mode === "full") {
      await replaceAllCachedEntries(data.items);
    } else {
      await upsertCachedEntries(data.items, data.deleted_ids ?? []);
    }
    if (data.cursor) {
      await setLastSyncCursor(data.cursor);
    }
    setOfflineFlag(false);
    return true;
  } catch {
    setOfflineFlag(true);
    return false;
  }
}

/**
 * Replay queued offline mutations in FIFO order, then refresh the local mirror.
 */
export async function flushOutboxToServer(): Promise<{
  synced: number;
  remaining: number;
  conflicts: number;
}> {
  if (syncInFlight) {
    const items = await listOutboxItems();
    return {
      synced: 0,
      remaining: items.filter((i) => i.status === "pending").length,
      conflicts: items.filter((i) => i.status === "conflict").length,
    };
  }

  syncInFlight = true;
  let synced = 0;

  try {
    const items = await listOutboxItems();
    if (items.length === 0) {
      return { synced: 0, remaining: 0, conflicts: 0 };
    }

    const healthy = await checkServerHealth();
    if (!healthy) {
      setOfflineFlag(true);
      return {
        synced: 0,
        remaining: items.filter((i) => i.status === "pending").length,
        conflicts: items.filter((i) => i.status === "conflict").length,
      };
    }

    for (const item of items) {
      if (item.id === undefined || item.status === "conflict") continue;

      try {
        if (item.type === "create" && item.payload) {
          let res = await fetch("/api/entries", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(item.payload),
          });

          // If another device took that S.No while offline, auto-assign the next free S.No
          if (res.status === 409) {
            const retryPayload = { ...item.payload, serial_no: "" };
            res = await fetch("/api/entries", {
              method: "POST",
              credentials: "include",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(retryPayload),
            });
          }

          if (res.status >= 500) {
            setOfflineFlag(true);
            break;
          }
          if (res.status === 401) {
            break;
          }
          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            await updateOutboxItem({
              ...item,
              status: "conflict",
              error: typeof errData.detail === "string" ? errData.detail : "Sync failed.",
            });
            continue;
          }

          const saved = (await res.json()) as VehicleEntry;
          await deleteCachedEntry(item.entry_id);
          await upsertCachedEntry(saved);
          await remapOutboxTempId(item.entry_id, saved.id);
          await removeOutboxItem(item.id);
          synced++;
        } else if (item.type === "update" && item.payload) {
          const res = await fetch(`/api/entries/${item.entry_id}`, {
            method: "PUT",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(item.payload),
          });

          if (res.status >= 500) {
            setOfflineFlag(true);
            break;
          }
          if (res.status === 401) {
            break;
          }
          if (res.status === 404) {
            // Entry was deleted remotely — drop stale update cleanly
            await deleteCachedEntry(item.entry_id);
            await removeOutboxItem(item.id);
            continue;
          }
          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            await updateOutboxItem({
              ...item,
              status: "conflict",
              error:
                typeof errData.detail === "string"
                  ? errData.detail
                  : errData.detail?.message || "Update conflict.",
            });
            continue;
          }

          const updated = (await res.json()) as VehicleEntry;
          await upsertCachedEntry(updated);
          await removeOutboxItem(item.id);
          synced++;
        } else if (item.type === "delete") {
          const res = await fetch(`/api/entries/${item.entry_id}`, {
            method: "DELETE",
            credentials: "include",
          });

          if (res.status >= 500) {
            setOfflineFlag(true);
            break;
          }
          if (res.status === 401) {
            break;
          }
          if (res.ok || res.status === 404) {
            await deleteCachedEntry(item.entry_id);
            await removeOutboxItem(item.id);
            synced++;
          }
        }
      } catch {
        setOfflineFlag(true);
        break;
      }
    }

    if (synced > 0) {
      await syncMirrorFromServer();
    } else {
      setOfflineFlag(false);
    }

    const after = await listOutboxItems();
    window.dispatchEvent(new Event("tr-offline-status-changed"));
    if (synced > 0) {
      window.dispatchEvent(new Event("tr-offline-synced"));
    }
    return {
      synced,
      remaining: after.filter((i) => i.status === "pending").length,
      conflicts: after.filter((i) => i.status === "conflict").length,
    };
  } finally {
    syncInFlight = false;
  }
}
