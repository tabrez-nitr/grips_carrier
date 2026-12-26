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

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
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
    const obj = data as { detail?: string | { message?: string; fields?: Record<string, string> } } | null;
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

  listEntries: (filters: EntryFilters) =>
    request<EntriesListResponse>(`/api/entries${buildFilterParams(filters, true)}`),

  exportEntries: (filters: Partial<EntryFilters>) =>
    request<EntriesExportResponse>(`/api/entries/export${buildFilterParams(filters, false)}`),

  getEntry: (id: number) => request<VehicleEntry>(`/api/entries/${id}`),

  createEntry: (data: EntryFormData) =>
    request<VehicleEntry>("/api/entries", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  updateEntry: (id: number, data: EntryFormData) =>
    request<VehicleEntry>(`/api/entries/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  deleteEntry: (id: number) =>
    request<{ deleted: boolean; id: number; serial_no: number }>(`/api/entries/${id}`, {
      method: "DELETE",
    }),

  lookupVehicles: (q: string) =>
    request<{ vehicles: string[] }>(
      `/api/lookups/vehicles?q=${encodeURIComponent(q.trim())}`
    ),

  lookupParties: () => request<{ parties: string[] }>("/api/lookups/parties"),

  getSettings: () => request<AppSettings>("/api/settings"),

  getStorageUsage: () => request<StorageUsage>("/api/settings/storage"),

  getBackupStatus: () => request<BackupStatus>("/api/backup/status"),

  updateSettings: (payload: { party_label?: string; next_serial?: number }) =>
    request<AppSettings>("/api/settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
};
