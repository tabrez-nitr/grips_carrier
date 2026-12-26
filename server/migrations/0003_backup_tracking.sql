-- Incremental Backup Tracking (Migration 0003)
-- Non-destructive migration: tracks only entries added or edited since the last backup.

CREATE TABLE IF NOT EXISTS backup_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_name TEXT NOT NULL,
    drive_file_id TEXT,
    entry_count INTEGER NOT NULL,
    since_timestamp TEXT,
    through_timestamp TEXT NOT NULL,
    destination TEXT NOT NULL, -- 'google_drive' or 'manual_download'
    status TEXT NOT NULL,      -- 'success' or 'failed'
    error_message TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_backup_history_created_at
    ON backup_history (created_at DESC);

INSERT OR IGNORE INTO app_settings (key, value, updated_at)
VALUES ('last_backup_at', '', '2026-01-01T00:00:00Z');
