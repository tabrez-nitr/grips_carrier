"""D1 database helper abstractions.

Provides a clean async API around Cloudflare D1 prepared statements
so queries work seamlessly in Pyodide/Workers runtime as well as
unit/integration tests backed by a local SQLite adapter.
"""

from __future__ import annotations

from typing import Any

from fastapi import HTTPException, Request


def get_db(request: Request) -> Any:
    """Return the Cloudflare D1 DB binding from request scope."""
    env = request.scope.get("env")
    db = getattr(env, "DB", None) if env is not None else None
    if db is None:
        raise HTTPException(status_code=500, detail="Database binding DB is not available.")
    return db


def _to_py(value: Any) -> Any:
    """Convert Pyodide JsProxy objects to native Python objects."""
    if value is None:
        return None
    if hasattr(value, "to_py"):
        return value.to_py()
    return value


def _to_d1_param(value: Any) -> Any:
    """Convert Python None to JS null in Pyodide so D1 never sees undefined."""
    if value is None:
        try:
            from js import null as js_null  # type: ignore

            return js_null
        except ImportError:
            return None
    return value


def _prepare(db: Any, sql: str, params: tuple[Any, ...] | list[Any] = ()) -> Any:
    stmt = db.prepare(sql)
    if params:
        stmt = stmt.bind(*(_to_d1_param(p) for p in params))
    return stmt


async def fetch_one(
    db: Any, sql: str, params: tuple[Any, ...] | list[Any] = ()
) -> dict[str, Any] | None:
    """Execute a prepared statement and return the first row as a dict, or None."""
    stmt = _prepare(db, sql, params)
    row = await stmt.first()
    if row is None:
        return None
    py_row = _to_py(row)
    if isinstance(py_row, dict):
        return py_row
    return None


async def fetch_all(
    db: Any, sql: str, params: tuple[Any, ...] | list[Any] = ()
) -> list[dict[str, Any]]:
    """Execute a prepared statement and return all rows as a list of dicts."""
    stmt = _prepare(db, sql, params)
    result = await stmt.all()
    py_res = _to_py(result)
    if isinstance(py_res, dict):
        rows = py_res.get("results") or []
        return [dict(r) for r in rows]
    if isinstance(py_res, list):
        return [dict(r) for r in py_res]
    return []


async def execute(
    db: Any, sql: str, params: tuple[Any, ...] | list[Any] = ()
) -> dict[str, Any]:
    """Execute a write statement and return metadata (changes, last_row_id)."""
    stmt = _prepare(db, sql, params)
    result = await stmt.run()
    py_res = _to_py(result)
    if isinstance(py_res, dict):
        return py_res
    return {}


async def allocate_serial_no(db: Any) -> int:
    """Atomically allocate the next permanent serial number from serial_counter.

    Uses UPDATE ... RETURNING inside D1's single-writer SQLite engine so
    concurrent creates never collide and deleted numbers are never reused.
    """
    row = await fetch_one(
        db,
        """
        UPDATE serial_counter
        SET next_serial = next_serial + 1
        WHERE id = 1
        RETURNING next_serial - 1 AS serial_no
        """,
    )
    if not row or row.get("serial_no") is None:
        # Defensive bootstrap if serial_counter row is missing
        await execute(
            db,
            """
            INSERT OR IGNORE INTO serial_counter (id, next_serial)
            VALUES (1, COALESCE((SELECT MAX(serial_no) + 1 FROM vehicle_entries), 1))
            """,
        )
        row = await fetch_one(
            db,
            """
            UPDATE serial_counter
            SET next_serial = next_serial + 1
            WHERE id = 1
            RETURNING next_serial - 1 AS serial_no
            """,
        )
    if not row or row.get("serial_no") is None:
        raise RuntimeError("Failed to allocate serial number.")
    return int(row["serial_no"])
