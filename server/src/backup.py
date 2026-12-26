"""Incremental local-folder backup tracking service.

Tracks ONLY entries added or edited since the previous successful backup
(using `vehicle_entries.updated_at > last_backup_at`). The browser writes the
backup JSON file directly into a user-selected local folder via the File System
Access API (or downloads it manually).
"""

from __future__ import annotations

import json
from typing import Any

from .dates import utc_now_iso
from .db import execute, fetch_all, fetch_one
from .schemas import serialize_entry
from .shards import get_primary_db, get_registered_shards


async def get_last_backup_at(primary_db: Any) -> str:
    try:
        row = await fetch_one(
            primary_db,
            "SELECT value FROM app_settings WHERE key = 'last_backup_at'",
        )
        return str(row["value"]).strip() if row and row.get("value") else ""
    except Exception:
        return ""


async def set_last_backup_at(primary_db: Any, timestamp: str) -> None:
    now_iso = utc_now_iso()
    await execute(
        primary_db,
        """
        INSERT INTO app_settings (key, value, updated_at)
        VALUES ('last_backup_at', ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
        """,
        (timestamp, now_iso),
    )


async def collect_delta_entries(
    env: Any, since_timestamp: str | None = None
) -> tuple[str, list[dict[str, Any]], str]:
    """Collect all entries added or edited after `since_timestamp` across all shards."""
    primary_db = get_primary_db(env)
    since = (
        since_timestamp
        if since_timestamp is not None
        else await get_last_backup_at(primary_db)
    )
    shards = await get_registered_shards(env)

    rows: list[dict[str, Any]] = []
    for shard in shards:
        if since:
            shard_rows = await fetch_all(
                shard["db"],
                """
                SELECT * FROM vehicle_entries
                WHERE updated_at > ?
                ORDER BY updated_at ASC, serial_no ASC, id ASC
                """,
                (since,),
            )
        else:
            shard_rows = await fetch_all(
                shard["db"],
                """
                SELECT * FROM vehicle_entries
                ORDER BY updated_at ASC, serial_no ASC, id ASC
                """,
            )
        rows.extend(shard_rows)

    rows.sort(key=lambda r: (str(r.get("updated_at") or ""), int(r.get("serial_no") or 0)))
    serialized = [serialize_entry(r) for r in rows]
    max_updated_at = (
        max(str(r["updated_at"]) for r in rows if r.get("updated_at"))
        if rows
        else since
    )
    return since, serialized, max_updated_at


async def count_pending_changes(env: Any) -> tuple[str, int]:
    primary_db = get_primary_db(env)
    since = await get_last_backup_at(primary_db)
    shards = await get_registered_shards(env)

    total = 0
    for shard in shards:
        if since:
            row = await fetch_one(
                shard["db"],
                "SELECT COUNT(*) AS cnt FROM vehicle_entries WHERE updated_at > ?",
                (since,),
            )
        else:
            row = await fetch_one(
                shard["db"],
                "SELECT COUNT(*) AS cnt FROM vehicle_entries",
            )
        total += int(row["cnt"]) if row else 0
    return since, total


async def get_backup_status(env: Any) -> dict[str, Any]:
    primary_db = get_primary_db(env)
    last_backup_at, pending_count = await count_pending_changes(env)
    try:
        history = await fetch_all(
            primary_db,
            """
            SELECT id, file_name, entry_count, since_timestamp,
                   through_timestamp, destination, status, error_message, created_at
            FROM backup_history
            ORDER BY id DESC
            LIMIT 10
            """,
        )
    except Exception:
        history = []

    return {
        "last_backup_at": last_backup_at or None,
        "pending_count": pending_count,
        "history": history,
    }


def build_backup_payload(
    since: str,
    through: str,
    entries: list[dict[str, Any]],
) -> tuple[str, bytes]:
    now_iso = utc_now_iso()
    safe_ts = now_iso.replace(":", "-")
    file_name = f"grips_carrier_backup_{safe_ts}_{len(entries)}rows.json"
    doc = {
        "app": "Grips Carrier",
        "schema_version": 1,
        "backup_type": "incremental" if since else "full_initial",
        "created_at": now_iso,
        "since_updated_at": since or None,
        "through_updated_at": through or None,
        "entry_count": len(entries),
        "entries": entries,
    }
    return file_name, json.dumps(doc, indent=2, ensure_ascii=False).encode("utf-8")


async def record_backup_run(
    primary_db: Any,
    *,
    file_name: str,
    entry_count: int,
    since_timestamp: str,
    through_timestamp: str,
    destination: str,
    status: str,
    error_message: str | None = None,
) -> None:
    await execute(
        primary_db,
        """
        INSERT INTO backup_history (
            file_name, drive_file_id, entry_count, since_timestamp,
            through_timestamp, destination, status, error_message, created_at
        ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            file_name,
            entry_count,
            since_timestamp or None,
            through_timestamp,
            destination,
            status,
            error_message,
            utc_now_iso(),
        ),
    )
