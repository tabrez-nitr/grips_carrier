-- Transport Register D1 Schema (Migration 0001)
-- All monetary amounts and Rate are stored as nullable INTEGER values in paise.
-- Dates are stored as ISO YYYY-MM-DD calendar date text.
-- Audit timestamps are stored as UTC ISO-8601 text.

CREATE TABLE IF NOT EXISTS vehicle_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    serial_no INTEGER NOT NULL UNIQUE,
    entry_date TEXT NOT NULL,
    vehicle_no TEXT NOT NULL,
    lr_no TEXT,
    party_name TEXT,
    rate_paise INTEGER,
    cash_paise INTEGER,
    diesel_paise INTEGER,
    tc_paise INTEGER,
    tds_paise INTEGER,
    extra_paise INTEGER,
    account_paise INTEGER,
    account_marker TEXT CHECK (account_marker IS NULL OR account_marker IN ('green', 'yellow')),
    total_advance_paise INTEGER,
    payment_date TEXT,
    remarks TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- Indexes for date filtering, vehicle/LR lookup, party filter, and stable pagination
CREATE INDEX IF NOT EXISTS idx_vehicle_entries_entry_date_id
    ON vehicle_entries (entry_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_vehicle_entries_vehicle_no
    ON vehicle_entries (vehicle_no);
CREATE INDEX IF NOT EXISTS idx_vehicle_entries_lr_no
    ON vehicle_entries (lr_no);
CREATE INDEX IF NOT EXISTS idx_vehicle_entries_party_name
    ON vehicle_entries (party_name);

-- Atomic serial number allocator (never reuses deleted serial numbers)
CREATE TABLE IF NOT EXISTS serial_counter (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    next_serial INTEGER NOT NULL CHECK (next_serial >= 1)
);

INSERT OR IGNORE INTO serial_counter (id, next_serial) VALUES (1, 1);

-- Key-value application settings (e.g., customizable party label)
CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO app_settings (key, value, updated_at)
VALUES ('party_label', 'Party Name', '2026-01-01T00:00:00Z');

-- Server-side session tokens (stored as SHA-256 hex digest only)
CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires_at
    ON auth_sessions (expires_at);
