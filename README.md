# Transport Register

A private, single-owner vehicle register built with **Next.js (App Router, TypeScript, Tailwind CSS)**, **FastAPI on Cloudflare Python Workers**, **Cloudflare D1**, and client-side **ExcelJS** `.xlsx` export.

Designed for daily transport entries, updating payment dates/remarks later, and downloading filtered date ranges as real Excel workbooks—all from a single origin on Cloudflare's free plan.

---

## Project structure

```text
.
├── client/                     # Next.js static export frontend
│   ├── src/app/
│   │   ├── page.tsx            # Vehicle register (list, search, filters, details drawer)
│   │   ├── login/page.tsx      # Private sign-in (no public registration)
│   │   ├── entries/new/        # Dedicated Create Entry form
│   │   ├── entries/edit/       # Dedicated Edit Entry form (?id=...&focus=payment_date)
│   │   ├── reports/page.tsx    # Reports & Excel export screen
│   │   └── settings/page.tsx   # Party label & starting S.No settings
│   ├── src/components/         # AppShell, FilterBar, EntryForm, RecordSummaryList, RecordDetailPanel
│   └── src/lib/                # API client, exact paise money helpers, IST date helpers, ExcelJS exporter
└── server/                     # FastAPI Cloudflare Python Worker + D1
    ├── migrations/
    │   └── 0001_initial.sql    # Versioned D1 SQLite schema & indexes
    ├── src/
    │   ├── main.py             # FastAPI routes + Workers ASGI entrypoint
    │   ├── auth.py             # Single-owner auth & SHA-256 hashed D1 sessions
    │   ├── db.py               # Prepared-statement D1 helper + atomic serial allocator
    │   ├── money.py            # Exact integer paise parser/formatter (no floats)
    │   └── dates.py            # ISO date validation & Asia/Kolkata today helper
    ├── tests/
    │   └── test_acceptance.py  # Automated acceptance test suite
    ├── pyproject.toml          # Python Worker dependencies
    ├── wrangler.jsonc          # Worker, D1 binding ("DB"), and Static Assets config
    └── .dev.vars.example       # Local environment secrets template
```

---

## Key design & data rules

- **No spreadsheet UI**: The Register and Reports preview show clean, read-only vertical record summaries. All edits happen in dedicated form controls. Excel is strictly a downloadable `.xlsx` format.
- **Exact money in paise**: `Rate` and all monetary columns are stored in nullable `INTEGER` columns in paise (`₹1,250.75` → `125075`). Server and client never use floating-point math to convert user input.
- **Blank vs Zero**: Empty inputs are stored as SQL `NULL` (unknown); explicit `0` / `0.00` is stored as `0` (NIL).
- **Manual totals**: Every amount, including `A/C (Account)` and `Total Advance`, is entered manually and never auto-calculated or rejected for mismatching.
- **Permanent serial numbers**: Allocated atomically via `UPDATE serial_counter SET next_serial = next_serial + 1 WHERE id = 1 RETURNING next_serial - 1 AS serial_no`. Never changed on edit and never reused after delete. Configurable starting S.No in **Settings**.
- **Dates**: Stored as ISO `YYYY-MM-DD` calendar dates, defaulted to today in `Asia/Kolkata`, and displayed as `DD/MM/YYYY`.
- **A/C Marker**: Independent `None` / `Green` / `Yellow` selector stored separately from the amount and exported as a green or yellow cell fill in Excel. No payment status is inferred from color.
- **ExcelJS export**:
  - Exact columns: `S.No | Date | Vehicle No. | Rate | L/R | Cash | Diesel | TC | TDS | Extra | A/C (Account) | Total Advance | Party Name | Payment Date | Remarks`
  - Real Excel dates, numeric amounts, literal text storage (leading zeros like `003462` and text starting with `=` remain literal), bold headers, borders, AutoFilter, frozen header row, zero formulas.
  - Filename: `Transport_Register_DD-MM-YYYY_to_DD-MM-YYYY.xlsx`.

---

## Prerequisites

- **Node.js** 20+ (and `npm`)
- **Python** 3.12+ (or 3.13)
- **`uv`** (recommended for Cloudflare Python Workers / `pywrangler`)
- **Cloudflare account** (Free plan works)

---

## Local setup

### 1. Build the static frontend

```bash
cd client
npm install
npm run build
```

This creates the static export in `client/out/`, which Wrangler serves via Workers Static Assets.

### 2. Configure local secrets

Copy the example file and set your local-only login credentials (never commit `server/.dev.vars`):

```bash
cp server/.dev.vars.example server/.dev.vars
```

Edit `server/.dev.vars`:

```env
OWNER_USERNAME=owner
OWNER_PASSWORD=your-local-password
SESSION_TTL_HOURS=720
```

> Optional: Instead of `OWNER_PASSWORD`, you may supply a salted SHA-256 hash using `OWNER_PASSWORD_HASH=sha256$<salt>$<hex_digest>`.

### 3. Apply D1 migrations locally

From `server/`:

```bash
cd server
npx wrangler d1 migrations apply DB --local
```

This initializes a fresh local SQLite-backed D1 database under `server/.wrangler/state/`—completely separate from production.

### 4. Run the app locally (single origin via Python Worker)

Using `uv` and `pywrangler`:

```bash
cd server
uv run pywrangler dev
```

Open `http://127.0.0.1:8787` and sign in with the credentials from `server/.dev.vars`.

> **Frontend hot-reload option:** If actively editing React components, you can run `cd client && npm run dev` (`http://localhost:3000`) while `pywrangler dev` runs on port `8787`. Next.js rewrites `/api/*` to `http://127.0.0.1:8787/api/*` in development mode.

---

## Running tests

### Backend acceptance tests (FastAPI + SQLite D1 schema)

```bash
cd server
python3 -m venv .venv
.venv/bin/pip install fastapi pytest httpx
.venv/bin/pytest -v
```

### Frontend type check & production static build

```bash
cd client
npm run lint
npm run build
```

---

## Cloudflare D1 setup & production deployment

> Do not deploy to a live account until you have reviewed and approved your Cloudflare account configuration.

### 1. Create a production D1 database

```bash
cd server
npx wrangler d1 create transport-register-db
```

Copy the returned `database_id` into `server/wrangler.jsonc` under `d1_databases[0].database_id`.

### 2. Set production secrets

```bash
cd server
npx wrangler secret put OWNER_USERNAME
npx wrangler secret put OWNER_PASSWORD
```

*(Never put production passwords in `wrangler.jsonc` or git.)*

### 3. Apply migrations to production D1

```bash
cd server
npx wrangler d1 migrations apply DB --remote
```

### 4. Build frontend & deploy Worker + Static Assets

```bash
cd client
npm run build

cd ../server
uv run pywrangler deploy
```

---

## Backups, SQL export & D1 Time Travel recovery

### Export your D1 database as SQL

```bash
cd server
npx wrangler d1 export DB --remote --output=backup-transport-register.sql
```

For local backup:

```bash
npx wrangler d1 export DB --local --output=backup-local.sql
```

### D1 Time Travel recovery

Cloudflare D1 includes automatic Time Travel point-in-time recovery (up to 7 days on the Free plan, 30 days on Paid).

```bash
# View database bookmark/info
npx wrangler d1 time-travel info transport-register-db

# Restore to a specific UTC timestamp
npx wrangler d1 time-travel restore transport-register-db --timestamp="2026-12-23T12:00:00Z"
```

---

## Cloudflare Free Plan notes & limits

- **Workers Free plan**: 100,000 requests/day, 10 ms CPU time per invocation. Static assets served from Workers Static Assets are free and do not count as Worker invocations when `run_worker_first` is scoped to `["/api/*"]` (already configured in `wrangler.jsonc`).
- **D1 Free plan**: **500 MB per database** (5 GB total across multiple databases), 5 million rows read/day, 100,000 rows written/day.
- **Expanding to multiple D1 databases (zero data loss)**:
  1. When Settings warns at **400 MB**, create a new database: `npx wrangler d1 create transport-register-db-2`.
  2. Add it as a new binding (`DB_2`) in `server/wrangler.jsonc` and apply the same migrations (`npx wrangler d1 migrations apply DB_2 --remote`).
  3. Register it in the primary `DB`'s `db_shards` table and switch `is_write_target`:
     ```sql
     UPDATE db_shards SET is_write_target = 0, is_read_only = 1 WHERE shard_id = 'DB';
     INSERT INTO db_shards (shard_id, binding_name, label, is_write_target, is_read_only, created_at)
     VALUES ('DB_2', 'DB_2', 'Database 2', 1, 0, datetime('now'));
     ```
  4. All existing records in `DB` remain untouched and searchable/exportable, while new entries route to `DB_2` with globally unique `S.No` values allocated from the primary `DB`.
- **No paid add-ons required** for this architecture.
- **Auth hashing note**: For staying comfortably within the 10 ms CPU limit on the Workers Free plan, this app uses constant-time `hmac.compare_digest` (for `OWNER_PASSWORD`) or salted `sha256$<salt>$<hex>` (for `OWNER_PASSWORD_HASH`). Avoid excessively high PBKDF2 iteration counts on the free tier.
