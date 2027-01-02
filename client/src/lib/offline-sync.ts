/**
 * Read-mirror sync engine for Grips Carrier.
 *
 * Syncs data one way from the primary node (Cloudflare Worker / D1 server)
 * into the read-only local IndexedDB secondary node so entries stay viewable,
 * searchable, and exportable during server outages or when offline.
 * All writes go strictly to the primary node.
 */

import {
  getLastSyncCursor,
  replaceAllCachedEntries,
  setLastSyncCursor,
  upsertCachedEntries,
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

export async function checkServerHealth(): Promise<boolean> {
  try {
    const res = await fetch("/api/health", { cache: "no-store" });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Pull full mirror from the primary node on first visit, or incremental delta
 * + deleted IDs afterwards. Never pushes local mutations to the server.
 */
export async function syncMirrorFromServer(): Promise<boolean> {
  if (syncInFlight) return false;
  syncInFlight = true;

  try {
    const since = await getLastSyncCursor();
    const url = since
      ? `/api/entries/sync?since=${encodeURIComponent(since)}`
      : "/api/entries/sync";
    const res = await fetch(url, { credentials: "include", cache: "no-store" });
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

    const wasOffline = isOfflineState;
    if (data.mode === "full") {
      await replaceAllCachedEntries(data.items);
    } else {
      await upsertCachedEntries(data.items, data.deleted_ids ?? []);
    }
    if (data.cursor) {
      await setLastSyncCursor(data.cursor);
    }
    setOfflineFlag(false);
    if (wasOffline && typeof window !== "undefined") {
      window.dispatchEvent(new Event("tr-mirror-synced"));
    }
    return true;
  } catch {
    setOfflineFlag(true);
    return false;
  } finally {
    syncInFlight = false;
  }
}
