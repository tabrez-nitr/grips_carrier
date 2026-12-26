-- Multi-Database Expansion Support (Migration 0002)
-- Non-destructive migration: preserves 100% of existing rows in vehicle_entries.
--
-- Architecture:
--   * Primary DB ('DB') holds global control tables: auth_sessions, app_settings,
--     serial_counter (globally unique S.No across all shards), and db_shards.
--   * When DB approaches 400 MB (500 MB D1 Free limit per database), create a new
--     D1 database (e.g. DB_2), apply the same schema, bind it in wrangler.jsonc,
--     and register it in db_shards as is_write_target = 1. Existing DB becomes
--     read-only archive without moving or losing any data.

CREATE TABLE IF NOT EXISTS db_shards (
    shard_id TEXT PRIMARY KEY,
    binding_name TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL,
    min_date TEXT,
    max_date TEXT,
    is_write_target INTEGER NOT NULL DEFAULT 0 CHECK (is_write_target IN (0, 1)),
    is_read_only INTEGER NOT NULL DEFAULT 0 CHECK (is_read_only IN (0, 1)),
    created_at TEXT NOT NULL
);

INSERT OR IGNORE INTO db_shards (
    shard_id, binding_name, label, is_write_target, is_read_only, created_at
) VALUES (
    'DB', 'DB', 'Primary Database', 1, 0, '2026-01-01T00:00:00Z'
);

ALTER TABLE vehicle_entries
    ADD COLUMN shard_id TEXT NOT NULL DEFAULT 'DB';

CREATE INDEX IF NOT EXISTS idx_vehicle_entries_shard_id
    ON vehicle_entries (shard_id);
