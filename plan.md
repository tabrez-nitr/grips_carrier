# Grips Carrier — Project Guide & Architecture (`plan.md`)

A private, single-owner transport register and GST invoice Excel filler web application built for **Cloudflare Free Plan** (single origin: Next.js static export + FastAPI Python Worker + Cloudflare D1).

Designed & crafted by **Tabrez**.

---

## 1. Tech Stack

- **Frontend (`client/`)**: Next.js 15 (App Router, `output: "export"`, `trailingSlash: true`), TypeScript, Tailwind CSS v4, Lucide icons.
  - **Excel export/patching**: `exceljs` + `jszip`
  - **PDF export**: `jspdf` + `jspdf-autotable`
  - **Browser PDF parsing (GST Filler)**: `unpdf`
  - **Offline mirror & sync queue**: IndexedDB (`client/src/lib/offline-store.ts`)
  - **Periodic local folder backup**: File System Access API + IndexedDB (`client/src/lib/backup-folder.ts`)
  - **PWA**: `client/public/manifest.json` (white top/bottom bars, `display: "standalone"`, `logo.png` resized to `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`)
- **Backend (`server/`)**: FastAPI (`>=0.115.0,<0.142.0`) on **Cloudflare Python Workers**, accessing D1 via `request.scope["env"].DB`.
- **Database**: Cloudflare D1 (SQLite-compatible, 500 MB per-database free limit, 5 GB total across databases), designed for zero-data-loss multi-DB sharding.

---

## 2. Repository Map

```text
.
├── plan.md                          # This guide
├── README.md                        # Setup, D1, Time Travel & deploy guide
├── logo.png                         # Master brand logo (synced to client/public/)
├── .gitignore                       # Ignores secrets (.dev.vars, .env*), *.sqlite, build artifacts
├── client/                          # Next.js static export frontend -> client/out/
│   ├── public/
│   │   ├── manifest.json            # White standalone PWA manifest
│   │   ├── logo.png                 # Brand logo (?v=5 cache-bust)
│   │   ├── icon-192.png
│   │   ├── icon-512.png
│   │   └── apple-touch-icon.png
│   └── src/
│       ├── app/
│       │   ├── layout.tsx           # Title, PWA metadata, themeColor: #ffffff
│       │   ├── globals.css          # Grips Carrier palette (#F57C1F, #F8FAFC), @layer components, animations
│       │   ├── not-found.tsx        # 404 page with logo
│       │   ├── login/page.tsx       # Minimal private sign-in (no registration)
│       │   ├── page.tsx             # Vehicle Register (main screen)
│       │   ├── entries/new/page.tsx # New vehicle entry form
│       │   ├── entries/edit/page.tsx# Edit entry form (?id=...&focus=payment_date)
│       │   ├── gst-filler/page.tsx  # GST Invoice Excel Filler (ported from excel_filler)
│       │   ├── settings/page.tsx    # Register preferences (Next S.No) + Tabrez credit
│       │   └── config/page.tsx      # HIDDEN route (not linked in nav): Storage usage & Folder backup
│       ├── components/
│       │   ├── AppShell.tsx         # Slim header, cached auth, mobile menu, account dropdown,
│       │   │                        # silent auto-backup scheduler, offline sync engine & status banner
│       │   ├── RecordSummaryList.tsx# Clean vertical row list (NO spreadsheet grid)
│       │   ├── RecordDetailPanel.tsx# Animated blurred modal (mobile) / slide-over drawer (desktop)
│       │   ├── EntryForm.tsx        # Shared Create/Edit form (editable S.No, 3 sections, rupee prefix)
│       │   ├── FilterBar.tsx        # Search/dates/sort; mobile collapses behind Filters -> search -> More
│       │   ├── ExportExcelModal.tsx # Date-range modal with Download Excel & Download PDF
│       │   ├── DatePickerInput.tsx  # Custom DD/MM/YYYY calendar popover (z-[100], overflow-visible parents)
│       │   ├── ConfirmDialog.tsx    # Blurred animated confirmation modal
│       │   └── GstFillerApp.tsx     # Minimal 2-step GST filler (Excel + Drive/Local PDFs, batching, Reverify)
│       └── lib/
│           ├── api.ts               # Typed API client with transparent IndexedDB offline fallback
│           ├── offline-store.ts     # Full IndexedDB mirror, FIFO outbox, local filter/sort/paginate
│           ├── offline-sync.ts      # Idempotent outbox replay + full/delta mirror sync
│           ├── backup-folder.ts     # Persistent local-folder backup helper (two-phase verify-then-confirm)
│           ├── excel.ts             # Light-styled 13-col ExcelJS generator (no orange, no AutoFilter, no formulas)
│           ├── pdf.ts               # Light-styled 13-col landscape A4 jsPDF generator
│           ├── money.ts             # Exact integer paise/rupee formatting (ZERO floats)
│           ├── dates.ts             # DD/MM/YYYY & Asia/Kolkata helpers
│           ├── types.ts             # Shared TypeScript interfaces
│           └── gst/                 # Browser-native GST processor (excel-processor.ts, pdf-parser.ts, types.ts)
└── server/
    ├── wrangler.jsonc               # Worker name: "grips-carrier", main: "src/main.py", DB binding, assets
    ├── pyproject.toml               # Pinned fastapi>=0.115.0,<0.142.0
    ├── .dev.vars.example            # Local secrets template (OWNER_USERNAME, OWNER_PASSWORD, GOOGLE_API_KEY)
    ├── main.py                      # Local convenience wrapper for `uvicorn main:app --reload`
    ├── dev_server.py                # Injects local SQLite D1 adapter + auto-reloads .dev.vars on change
    ├── migrations/
    │   ├── 0001_initial.sql         # vehicle_entries, serial_counter, app_settings, auth_sessions
    │   ├── 0002_multi_db_ready.sql  # db_shards registry + vehicle_entries.shard_id (default 'DB')
    │   ├── 0003_backup_tracking.sql # backup_history + app_settings.last_backup_at
    │   └── 0004_sync_support.sql    # client_mutation_id (unique index) + deleted_entries tombstones
    ├── src/
    │   ├── main.py                  # FastAPI app, mounts routers, exports Default = asgi.entrypoint(app)
    │   ├── auth.py                  # Constant-time owner auth, SHA-256 D1 sessions (30-day cookie)
    │   ├── db.py                    # D1 prepared statement wrappers (None -> js.null in Pyodide) + atomic S.No
    │   ├── shards.py                # Multi-D1 shard routing + D1 meta.size_after storage check
    │   ├── backup.py                # Incremental delta backup logic (updated_at > last_backup_at)
    │   ├── schemas.py               # Pydantic models, validation, entry serialization
    │   ├── money.py                 # Exact string/integer rupee <-> paise parser (ZERO floats)
    │   ├── dates.py                 # ISO YYYY-MM-DD validation, Asia/Kolkata today, UTC timestamps
    │   └── routes/
    │       ├── auth.py              # /api/health, /api/auth/login, /api/auth/logout, /api/auth/me
    │       ├── entries.py           # CRUD, /api/entries/export, /api/entries/sync, editable S.No, idempotency
    │       ├── settings.py          # /api/lookups/*, /api/settings, /api/settings/storage
    │       ├── backup.py            # /api/backup/status, /api/backup/download-delta, /api/backup/confirm
    │       └── gst.py               # /api/gst/drive/{status,list,file/{id}} (js.fetch on Workers, urllib locally)
    └── tests/
        └── test_acceptance.py       # Automated pytest acceptance suite
```

---

## 3. Database Schema & Migrations

1. **`0001_initial.sql`**
   - `vehicle_entries`: `id`, `serial_no` (unique), `entry_date` (`YYYY-MM-DD`), `vehicle_no`, `lr_no`, `party_name`, `rate_paise`, `cash_paise`, `diesel_paise`, `tc_paise`, `tds_paise`, `extra_paise`, `account_paise`, `account_marker`, `total_advance_paise`, `payment_date`, `remarks`, `created_at` (UTC), `updated_at` (UTC).
   - `serial_counter`: single-row atomic S.No allocator.
   - `app_settings`: key-value store (`party_label`, `last_backup_at`).
   - `auth_sessions`: SHA-256 hashed tokens only, 30-day TTL (`SESSION_TTL_HOURS=720`).
2. **`0002_multi_db_ready.sql`**
   - Adds `db_shards` registry and `vehicle_entries.shard_id DEFAULT 'DB'` so you can later add `DB_2` at ~400 MB without migrating or losing data.
3. **`0003_backup_tracking.sql`**
   - Adds `backup_history` and initializes `last_backup_at`.
4. **`0004_sync_support.sql`**
   - Adds `client_mutation_id` (unique partial index for idempotent offline create replay) and `deleted_entries` tombstones for incremental mirror sync.

> **Important:** Legacy columns `party_name` and `account_marker` remain nullable in the DB so **zero historical data is lost**, even though they were removed from the UI and exports.

---

## 4. Product & UI Decisions (Do Not Accidentally Revert)

- **Brand**: **Grips Carrier** (`#F57C1F` orange primary actions/icons, `#F8FAFC` light canvas, `#FFFFFF` cards, `#111827` headings, `#2563EB` links).
- **Header navigation**: **Register | GST Filler | Settings** + account menu (`rounded-lg` trigger with initial badge, profile card, Settings, Sign out).
- **Hidden route `/config`**: Holds **Storage consumption** (`500 MB` limit, `400 MB` warning) and **Folder backup**. Never link `/config` in navigation or UI.
- **Credit**: `"Designed & crafted by Tabrez"` appears **only** at the bottom of `/settings/`.
- **Register list**: Original vertical row list (`S.No: N • Date • L/R • Adv Paid DD/MM/YYYY`), compact font sizing, NO spreadsheet grid, NO `___ records matching` subtitle.
- **Removed from UI & exports**: `Reports` page, `Party Name`, `A/C Marker`.
- **Relabeled**: `Payment Date` → **`Advance Pay Date`** (UI) / **`Adv Pay Date`** (PDF) / **`Adv Paid`** (summary list). Underlying DB column remains `payment_date`.
- **Remarks**: Kept in the form, detail panel, and database — **excluded** from generated Excel and PDF exports.
- **S.No**: Auto-generated by default, **editable** on both create and edit (`409` on duplicate; bumps `serial_counter` when increased).
- **Exports (Excel & PDF)**:
  - Exact 13 columns: `S.No | Date | Vehicle No. | Rate | L/R | Cash | Diesel | TC | TDS | Extra | A/C (Account) | Total Advance | Advance Pay Date`.
  - Always sorted **Date & S.No ascending (1 → N)** — no order selector in the modal.
  - Centered **`Grips Carrier`** heading + date range underneath. No `Amounts in INR`.
  - **Light colors only** (`#F3F4F6` header, dark bold text). **Excel** has no orange, no AutoFilter dropdown arrows, no bold/grey highlight on `Total Advance`, and zero financial formulas.
- **Money**: All amounts entered manually (never auto-calculated/reconciled). Stored as nullable integer paise (`NULL` = blank/unknown, `0` = NIL).
- **Calendar**: Custom `DatePickerInput` (`DD/MM/YYYY`) with `z-[100]`; parent cards in `EntryForm` and `ExportExcelModal` use `overflow-visible` so popovers never clip.
- **Animations**: Subtle `animate-page-in`, `animate-modal-in`, `animate-backdrop-in` (respects `prefers-reduced-motion`). Mobile details open as a centered blurred popup (`backdrop-blur-sm`).

---

## 5. Critical Cloudflare Python Workers Gotchas (Already Fixed)

1. **FastAPI version pin**: `fastapi>=0.115.0,<0.142.0` in `server/pyproject.toml`. FastAPI `>=0.142.0` imports `opentelemetry-api` at startup, calling `uuid4()` and crashing Workers with `OSError: [Errno 29] Randomness is not allowed while a Worker is starting`.
2. **No relative imports in `server/src/`**: Wrangler loads `src/main.py` as top-level `/session/metadata/main.py` with no parent package. Keep all imports direct relative to `src/`. `dev_server.py` loads `src/main.py` via `importlib` to avoid colliding with `server/main.py`.
3. **No POSIX sockets or import-time `ssl`**: `routes/gst.py` uses async `js.fetch` on Cloudflare Workers and falls back lazily to `urllib` + `certifi` only in local CPython (`uvicorn`).
4. **D1 `None` binding**: `db.py` converts Python `None` to `js.null` in Pyodide so D1 never throws `D1_TYPE_ERROR: Type 'undefined' not supported`.
5. **D1 storage size**: `shards.py` reads `meta.size_after` returned by D1 queries (because `PRAGMA page_count`/`page_size` can fail or be restricted in production D1), falling back to PRAGMAs locally.

---

## 6. Local Development & Testing

### Backend (`server/`)
```bash
cp server/.dev.vars.example server/.dev.vars  # set OWNER_USERNAME, OWNER_PASSWORD, optional GOOGLE_API_KEY
cd server
source .venv/bin/activate
uvicorn main:app --reload                     # runs on http://127.0.0.1:8000 (auto-reloads .dev.vars)
```

### Frontend (`client/`)
```bash
cd client
npm run dev                                   # runs on http://localhost:3000, proxies /api/* -> :8000
```

### Tests & Build
```bash
# Backend acceptance tests
cd server && PYTHONPATH=src .venv/bin/pytest -v

# Frontend type-check & production static export
cd client && npm run lint && npm run build
```

---

## 7. Production Deployment (Cloudflare)

```bash
# 1. Apply any new D1 migrations remotely (currently up to 0004_sync_support.sql)
cd server && npx wrangler d1 migrations apply DB --remote

# 2. Ensure secrets are configured (never put in wrangler.jsonc or git)
npx wrangler secret put OWNER_USERNAME
npx wrangler secret put OWNER_PASSWORD
npx wrangler secret put GOOGLE_API_KEY   # optional, for GST Filler Drive mode

# 3. Build static frontend
cd ../client && npm run build

# 4. Deploy Worker + Static Assets
cd ../server && uv run pywrangler deploy
```

> `database_id` in `server/wrangler.jsonc` is a public identifier (not a secret) and must stay in `wrangler.jsonc`.

---

## 8. Offline Fallback & Sync Summary

- **Full mirror**: After sign-in, `AppShell` runs `flushOutboxToServer()` then `syncMirrorFromServer()` (`GET /api/entries/sync`), mirroring all records into IndexedDB (`entries_cache`).
- **Outage behavior**: Network or `5xx` errors (never `401`/`400`/`409`/`422`) transparently read/filter/sort/export from IndexedDB and queue creates/updates/deletes in `sync_outbox`.
- **Auto-recovery**: Replays outbox in FIFO order on `online`, `visibilitychange`, and a `20s` retry poll (only active while offline or pending changes exist). Auto-assigns next free `S.No` on `409` collisions during offline replay.
- **Sign out safety**: Warns if unsynced outbox items exist; clears local cache on logout.
- **Periodic folder backup**: Two-phase save (`mark_backed_up=false` → write & verify file size > 0 → `POST /api/backup/confirm`). Driven by a persisted `localStorage` timestamp polled every `30s` inside `AppShell` so route changes never reset the schedule.

---

## 9. Optional Next Step

- **Phase 4 (cold offline boot)**: Add a static-only service worker caching HTML/JS/CSS/icons (strictly excluding `/api/*`) so the app can even open from scratch when the Cloudflare Worker itself returns `502` or the device has no internet.
