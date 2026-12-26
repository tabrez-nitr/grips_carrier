"""Multi-D1 database shard registry helpers.

Lets Grips Carrier start on a single Cloudflare D1 database ('DB') and expand
seamlessly to multiple D1 databases ('DB_2', 'DB_3', ...) without migrating or
losing any previously saved data.
"""

from __future__ import annotations

from typing import Any

from fastapi import HTTPException

from db import fetch_all, fetch_one


def get_primary_db(env: Any) -> Any:
    db = getattr(env, "DB", None) if env is not None else None
    if db is None:
        raise HTTPException(status_code=500, detail="Primary database binding DB is not available.")
    return db


async def get_registered_shards(env: Any) -> list[dict[str, Any]]:
    """Return metadata + live DB binding for every bound shard registered in db_shards.

    Falls back cleanly to just the primary 'DB' binding if db_shards does not exist yet.
    """
    primary_db = get_primary_db(env)
    try:
        rows = await fetch_all(
            primary_db,
            """
            SELECT shard_id, binding_name, label, min_date, max_date,
                   is_write_target, is_read_only, created_at
            FROM db_shards
            ORDER BY created_at ASC, shard_id ASC
            """,
        )
    except Exception:
        return [
            {
                "shard_id": "DB",
                "binding_name": "DB",
                "label": "Primary Database",
                "is_write_target": 1,
                "is_read_only": 0,
                "db": primary_db,
            }
        ]

    shards: list[dict[str, Any]] = []
    for row in rows:
        binding_name = str(row["binding_name"])
        db = getattr(env, binding_name, None)
        if db is None:
            continue
        shards.append({**row, "db": db})

    if not shards:
        shards.append(
            {
                "shard_id": "DB",
                "binding_name": "DB",
                "label": "Primary Database",
                "is_write_target": 1,
                "is_read_only": 0,
                "db": primary_db,
            }
        )
    return shards


async def get_write_shard(env: Any) -> dict[str, Any]:
    """Return the active writable shard for new vehicle_entries inserts."""
    shards = await get_registered_shards(env)
    for shard in shards:
        if shard.get("is_write_target") and not shard.get("is_read_only"):
            return shard
    for shard in reversed(shards):
        if not shard.get("is_read_only"):
            return shard
    raise HTTPException(
        status_code=503,
        detail="All configured databases are marked read-only. Register a new writable D1 shard in db_shards.",
    )


async def get_shard_storage(db: Any) -> tuple[int, int]:
    """Return (used_bytes, entry_count) for a single D1/SQLite database.

    On Cloudflare D1, reads `meta.size_after` from the query result (official
    database size in bytes, since PRAGMA statements can be restricted in D1).
    Falls back to SQLite `PRAGMA page_count * PRAGMA page_size` locally.
    """
    entry_count = 0
    used_bytes = 0

    try:
        stmt = db.prepare("SELECT COUNT(*) AS total FROM vehicle_entries")
        raw = await stmt.all()
        py_res = raw.to_py() if hasattr(raw, "to_py") else raw
        if isinstance(py_res, dict):
            results = py_res.get("results") or []
            if results and isinstance(results[0], dict):
                entry_count = int(results[0].get("total") or 0)
            meta = py_res.get("meta")
            if isinstance(meta, dict) and meta.get("size_after") is not None:
                used_bytes = int(meta["size_after"])
    except Exception:
        pass

    if used_bytes == 0:
        try:
            page_count_row = await fetch_one(db, "PRAGMA page_count")
            page_size_row = await fetch_one(db, "PRAGMA page_size")

            def _first_int(row: dict[str, Any] | None, fallback: int = 0) -> int:
                if not row:
                    return fallback
                val = next(iter(row.values()), fallback)
                try:
                    return int(val)
                except (TypeError, ValueError):
                    return fallback

            used_bytes = _first_int(page_count_row, 0) * _first_int(page_size_row, 4096)
        except Exception:
            used_bytes = 0

    return used_bytes, entry_count
