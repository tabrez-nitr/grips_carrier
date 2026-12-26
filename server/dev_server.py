"""Local uvicorn development wrapper for Transport Register.

Lets you run the FastAPI app directly with uvicorn and a local SQLite database
matching the Cloudflare D1 schema — without modifying src/main.py for Workers.

Usage (from server/):
    .venv/bin/uvicorn dev_server:app --reload --port 8787
"""

from __future__ import annotations

import importlib.util
from pathlib import Path
import sqlite3
import sys
from types import SimpleNamespace
from typing import Any

BASE_DIR = Path(__file__).resolve().parent
SRC_DIR = BASE_DIR / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

# Load server/src/main.py under a distinct module name so it never collides
# with server/main.py when running `uvicorn main:app --reload`.
_spec = importlib.util.spec_from_file_location("worker_main", SRC_DIR / "main.py")
assert _spec and _spec.loader
_worker_main = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_worker_main)
fastapi_app = _worker_main.app

MIGRATIONS_DIR = BASE_DIR / "migrations"
DB_PATH = BASE_DIR / ".local_dev.sqlite"
DEV_VARS_PATH = BASE_DIR / ".dev.vars"


def _load_dev_vars(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.exists():
        return values
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        values[key.strip()] = value.strip().strip('"').strip("'")
    return values


class LocalD1Statement:
    def __init__(self, conn: sqlite3.Connection, sql: str, params: tuple[Any, ...] = ()):
        self._conn = conn
        self._sql = sql
        self._params = params

    def bind(self, *params: Any) -> "LocalD1Statement":
        return LocalD1Statement(self._conn, self._sql, params)

    async def first(self) -> dict[str, Any] | None:
        cur = self._conn.execute(self._sql, self._params)
        row = cur.fetchone()
        self._conn.commit()
        if row is None:
            return None
        return dict(row)

    async def all(self) -> dict[str, Any]:
        cur = self._conn.execute(self._sql, self._params)
        rows = cur.fetchall()
        self._conn.commit()
        return {"results": [dict(r) for r in rows]}

    async def run(self) -> dict[str, Any]:
        cur = self._conn.execute(self._sql, self._params)
        self._conn.commit()
        return {"changes": cur.rowcount, "last_row_id": cur.lastrowid}


class LocalD1Database:
    def __init__(self, db_path: Path):
        self.conn = sqlite3.connect(str(db_path), check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self._apply_migrations()

    def _apply_migrations(self) -> None:
        self.conn.execute(
            """
            CREATE TABLE IF NOT EXISTS _local_migrations (
                name TEXT PRIMARY KEY
            )
            """
        )
        applied = {
            row[0]
            for row in self.conn.execute("SELECT name FROM _local_migrations").fetchall()
        }
        for migration_file in sorted(MIGRATIONS_DIR.glob("*.sql")):
            if migration_file.name in applied:
                continue
            self.conn.executescript(migration_file.read_text(encoding="utf-8"))
            self.conn.execute(
                "INSERT INTO _local_migrations (name) VALUES (?)",
                (migration_file.name,),
            )
        self.conn.commit()

    def prepare(self, sql: str) -> LocalD1Statement:
        return LocalD1Statement(self.conn, sql)


class LocalEnvMiddleware:
    def __init__(self, asgi_app: Any, db: LocalD1Database, dev_vars_path: Path):
        self.asgi_app = asgi_app
        self.db = db
        self.dev_vars_path = dev_vars_path
        self._last_mtime: float | None = None
        self._env: SimpleNamespace | None = None
        self._refresh_env()

    def _refresh_env(self) -> SimpleNamespace:
        mtime = self.dev_vars_path.stat().st_mtime if self.dev_vars_path.exists() else None
        if self._env is None or mtime != self._last_mtime:
            self._last_mtime = mtime
            vars_map = _load_dev_vars(self.dev_vars_path)
            self._env = SimpleNamespace(
                DB=self.db,
                OWNER_USERNAME=vars_map.get("OWNER_USERNAME"),
                OWNER_PASSWORD=vars_map.get("OWNER_PASSWORD"),
                OWNER_PASSWORD_HASH=vars_map.get("OWNER_PASSWORD_HASH"),
                SESSION_TTL_HOURS=vars_map.get("SESSION_TTL_HOURS", "720"),
                GOOGLE_API_KEY=vars_map.get("GOOGLE_API_KEY"),
            )
            if not self._env.OWNER_USERNAME or not (
                self._env.OWNER_PASSWORD or self._env.OWNER_PASSWORD_HASH
            ):
                print(
                    "[dev_server] Warning: OWNER_USERNAME / OWNER_PASSWORD not found in "
                    "server/.dev.vars. Copy server/.dev.vars.example to server/.dev.vars "
                    "before signing in."
                )
        return self._env

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        if scope["type"] == "http":
            scope = dict(scope)
            scope["env"] = self._refresh_env()
        await self.asgi_app(scope, receive, send)


app = LocalEnvMiddleware(fastapi_app, LocalD1Database(DB_PATH), DEV_VARS_PATH)
