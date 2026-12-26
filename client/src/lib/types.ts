export type AccountMarker = "green" | "yellow" | null;

export interface VehicleEntry {
  id: number;
  serial_no: number;
  entry_date: string; // YYYY-MM-DD
  vehicle_no: string;
  lr_no: string | null;
  party_name: string | null;
  rate_paise: number | null;
  rate: string | null;
  cash_paise: number | null;
  cash: string | null;
  diesel_paise: number | null;
  diesel: string | null;
  tc_paise: number | null;
  tc: string | null;
  tds_paise: number | null;
  tds: string | null;
  extra_paise: number | null;
  extra: string | null;
  account_paise: number | null;
  account: string | null;
  account_marker: AccountMarker;
  total_advance_paise: number | null;
  total_advance: string | null;
  payment_date: string | null; // YYYY-MM-DD
  remarks: string | null;
  created_at: string;
  updated_at: string;
}

export interface EntryFormData {
  serial_no: string;
  entry_date: string;
  vehicle_no: string;
  lr_no: string;
  party_name: string;
  rate: string;
  cash: string;
  diesel: string;
  tc: string;
  tds: string;
  extra: string;
  account: string;
  account_marker: "" | "green" | "yellow";
  total_advance: string;
  payment_date: string;
  remarks: string;
}

export interface EntriesListResponse {
  items: VehicleEntry[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface EntriesExportResponse {
  items: VehicleEntry[];
  total: number;
}

export interface AppSettings {
  party_label: string;
  next_serial: number;
  max_used_serial: number;
  today_ist: string;
}

export interface StorageUsage {
  used_bytes: number;
  used_mb: number;
  warning_threshold_bytes: number;
  warning_threshold_mb: number;
  limit_bytes: number;
  limit_mb: number;
  warning: boolean;
  entry_count: number;
  excel_stored_in_db: boolean;
}

export interface BackupHistoryItem {
  id: number;
  file_name: string;
  entry_count: number;
  since_timestamp: string | null;
  through_timestamp: string;
  destination: "local_folder" | "manual_download" | "google_drive";
  status: "success" | "failed";
  error_message: string | null;
  created_at: string;
}

export interface BackupStatus {
  last_backup_at: string | null;
  pending_count: number;
  history: BackupHistoryItem[];
}

export interface AuthMeResponse {
  authenticated: boolean;
  username: string;
  today_ist: string;
}

export interface EntryFilters {
  q: string;
  from_date: string;
  to_date: string;
  party: string;
  sort_by: "date" | "serial_no" | "vehicle_no" | "total_advance" | "payment_date";
  sort_dir: "asc" | "desc";
  page: number;
  page_size: number;
}
