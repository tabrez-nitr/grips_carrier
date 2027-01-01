import {
  cacheSettingsLocal,
  deleteCachedEntry,
  enqueueOfflineCreate,
  enqueueOfflineDelete,
  enqueueOfflineUpdate,
  exportLocalEntries,
  getCachedEntryById,
  getCachedSettingsLocal,
  isOfflineStoreSupported,
  lookupLocalVehicles,
  queryLocalEntries,
  upsertCachedEntries,
  upsertCachedEntry,
} from "./offline-store";
import { setOfflineFlag } from "./offline-sync";
import type {
  AppSettings,
  AuthMeResponse,
  BackupStatus,
  EntriesExportResponse,
  EntriesListResponse,
  EntryFilters,
  EntryFormData,
  StorageUsage,
  VehicleEntry,
} from "./types";

export class ApiError extends Error {
  status: number;
  fields?: Record<string, string>;

  constructor(message: string, status: number, fields?: Record<string, string>) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.fields = fields;
  }
}

function isOutageError(err: unknown): boolean {
  if (err instanceof ApiError) {
    return err.status >= 500;
  }
  return true; // Network failure / TypeError: Failed to fetch
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  let data: unknown = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    const obj = data as {
      detail?: string | { message?: string; fields?: Record<string, string> };
    } | null;
    if (obj && typeof obj.detail === "object" && obj.detail !== null) {
      throw new ApiError(
        obj.detail.message ?? "Request failed.",
        res.status,
        obj.detail.fields
      );
    }
    const msg =
      obj && typeof obj.detail === "string"
        ? obj.detail
        : `Request failed (${res.status})`;
    throw new ApiError(msg, res.status);
  }

  setOfflineFlag(false);
  return data as T;
}

export function buildFilterParams(
  filters: Partial<EntryFilters>,
  includePagination: boolean
): string {
  const params = new URLSearchParams();
  if (filters.q?.trim()) params.set("q", filters.q.trim());
  if (filters.from_date) params.set("from_date", filters.from_date);
  if (filters.to_date) params.set("to_date", filters.to_date);
  if (filters.party?.trim()) params.set("party", filters.party.trim());
  if (filters.sort_by) params.set("sort_by", filters.sort_by);
  if (filters.sort_dir) params.set("sort_dir", filters.sort_dir);
  if (includePagination) {
    params.set("page", String(filters.page ?? 1));
    params.set("page_size", String(filters.page_size ?? 20));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export const api = {
  getMe: () => request<AuthMeResponse>("/api/auth/me"),
  login: (username: string, password: string) =>
    request<{ authenticated: boolean; username: string }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  logout: () =>
    request<{ ok: boolean }>("/api/auth/logout", {
      method: "POST",
    }),

  listEntries: async (filters: EntryFilters): Promise<EntriesListResponse> => {
    try {
      const res = await request<EntriesListResponse>(
        `/api/entries${buildFilterParams(filters, true)}`
      );
      if (isOfflineStoreSupported() && res.items.length > 0) {
        void upsertCachedEntries(res.items);
      }
      return res;
    } catch (err) {
      if (isOfflineStoreSupported() && isOutageError(err)) {
        setOfflineFlag(true);
        return queryLocalEntries(filters);
      }
      throw err;
    }
  },

  exportEntries: async (
    filters: Partial<EntryFilters>
  ): Promise<EntriesExportResponse> => {
    try {
      const res = await request<EntriesExportResponse>(
        `/api/entries/export${buildFilterParams(filters, false)}`
      );
      if (isOfflineStoreSupported() && res.items.length > 0) {
        void upsertCachedEntries(res.items);
      }
      return res;
    } catch (err) {
      if (isOfflineStoreSupported() && isOutageError(err)) {
        setOfflineFlag(true);
        return exportLocalEntries(filters);
      }
      throw err;
    }
  },

  getEntry: async (id: number): Promise<VehicleEntry> => {
    if (id < 0 && isOfflineStoreSupported()) {
      const local = await getCachedEntryById(id);
      if (local) return local;
      throw new ApiError("Offline entry not found.", 404);
    }
    try {
      const entry = await request<VehicleEntry>(`/api/entries/${id}`);
      if (isOfflineStoreSupported()) {
        void upsertCachedEntry(entry);
      }
      return entry;
    } catch (err) {
      if (isOfflineStoreSupported() && isOutageError(err)) {
        setOfflineFlag(true);
        const local = await getCachedEntryById(id);
        if (local) return local;
      }
      throw err;
    }
  },

  createEntry: async (data: EntryFormData): Promise<VehicleEntry> => {
    try {
      const created = await request<VehicleEntry>("/api/entries", {
        method: "POST",
        body: JSON.stringify(data),
      });
      if (isOfflineStoreSupported()) {
        void upsertCachedEntry(created);
      }
      return created;
    } catch (err) {
      if (isOfflineStoreSupported() && isOutageError(err)) {
        setOfflineFlag(true);
        return enqueueOfflineCreate(data);
      }
      throw err;
    }
  },

  updateEntry: async (id: number, data: EntryFormData): Promise<VehicleEntry> => {
    if (id < 0 && isOfflineStoreSupported()) {
      return enqueueOfflineUpdate(id, data);
    }
    try {
      const updated = await request<VehicleEntry>(`/api/entries/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
      });
      if (isOfflineStoreSupported()) {
        void upsertCachedEntry(updated);
      }
      return updated;
    } catch (err) {
      if (isOfflineStoreSupported() && isOutageError(err)) {
        setOfflineFlag(true);
        return enqueueOfflineUpdate(id, data);
      }
      throw err;
    }
  },

  deleteEntry: async (
    id: number
  ): Promise<{ deleted: boolean; id: number; serial_no: number }> => {
    if (id < 0 && isOfflineStoreSupported()) {
      await enqueueOfflineDelete(id);
      return { deleted: true, id, serial_no: Math.abs(id) };
    }
    try {
      const res = await request<{ deleted: boolean; id: number; serial_no: number }>(
        `/api/entries/${id}`,
        { method: "DELETE" }
      );
      if (isOfflineStoreSupported()) {
        void deleteCachedEntry(id);
      }
      return res;
    } catch (err) {
      if (isOfflineStoreSupported() && isOutageError(err)) {
        setOfflineFlag(true);
        await enqueueOfflineDelete(id);
        return { deleted: true, id, serial_no: 0 };
      }
      throw err;
    }
  },

  lookupVehicles: async (q: string): Promise<{ vehicles: string[] }> => {
    try {
      return await request<{ vehicles: string[] }>(
        `/api/lookups/vehicles?q=${encodeURIComponent(q.trim())}`
      );
    } catch (err) {
      if (isOfflineStoreSupported() && isOutageError(err)) {
        return { vehicles: await lookupLocalVehicles(q) };
      }
      throw err;
    }
  },

  lookupParties: () => request<{ parties: string[] }>("/api/lookups/parties"),

  getSettings: async (): Promise<AppSettings> => {
    try {
      const s = await request<AppSettings>("/api/settings");
      if (isOfflineStoreSupported()) {
        void cacheSettingsLocal(s);
      }
      return s;
    } catch (err) {
      if (isOfflineStoreSupported() && isOutageError(err)) {
        const cached = await getCachedSettingsLocal();
        if (cached) {
          setOfflineFlag(true);
          return cached;
        }
      }
      throw err;
    }
  },

  getStorageUsage: () => request<StorageUsage>("/api/settings/storage"),

  getBackupStatus: () => request<BackupStatus>("/api/backup/status"),

  updateSettings: (payload: { party_label?: string; next_serial?: number }) =>
    request<AppSettings>("/api/settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
};
