-- Offline Sync Support (Migration 0004)
-- Non-destructive migration: preserves all existing rows.
--
--   * client_mutation_id enables idempotent retries so replaying an offline
--     create never produces duplicate entries.
--   * deleted_entries stores lightweight tombstones so incremental client
--     mirrors drop entries deleted on another device.

ALTER TABLE vehicle_entries
    ADD COLUMN client_mutation_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_vehicle_entries_client_mutation_id
    ON vehicle_entries (client_mutation_id)
    WHERE client_mutation_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS deleted_entries (
    entry_id INTEGER NOT NULL,
    shard_id TEXT NOT NULL DEFAULT 'DB',
    deleted_at TEXT NOT NULL,
    PRIMARY KEY (entry_id, shard_id)
);

CREATE INDEX IF NOT EXISTS idx_deleted_entries_deleted_at
    ON deleted_entries (deleted_at);
