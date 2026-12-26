"""Lookup and application settings routes."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from ..auth import require_auth
from ..dates import today_kolkata_iso, utc_now_iso
from ..db import execute, fetch_all, fetch_one, get_db
from ..schemas import SettingsUpdatePayload
from ..shards import get_registered_shards, get_shard_storage

router = APIRouter(prefix="/api", tags=["settings"])

STORAGE_WARNING_BYTES = 400 * 1024 * 1024  # 400 MB warning threshold
STORAGE_LIMIT_BYTES = 500 * 1024 * 1024  # 500 MB Cloudflare D1 Free plan per-database limit


@router.get("/lookups/vehicles")
async def lookup_vehicles(
    request: Request,
    q: str = Query(default=""),
    _: str = Depends(require_auth),
) -> dict[str, list[str]]:
    db = get_db(request)
    search = q.strip()
    if search:
        rows = await fetch_all(
            db,
            """
            SELECT DISTINCT vehicle_no
            FROM vehicle_entries
            WHERE vehicle_no LIKE ?
            ORDER BY vehicle_no ASC
            LIMIT 25
            """,
            (f"%{search}%",),
        )
    else:
        rows = await fetch_all(
            db,
            """
            SELECT DISTINCT vehicle_no
            FROM vehicle_entries
            ORDER BY vehicle_no ASC
            LIMIT 25
            """,
        )
    return {"vehicles": [str(r["vehicle_no"]) for r in rows if r.get("vehicle_no")]}


@router.get("/lookups/parties")
async def lookup_parties(
    request: Request,
    _: str = Depends(require_auth),
) -> dict[str, list[str]]:
    db = get_db(request)
    rows = await fetch_all(
        db,
        """
        SELECT DISTINCT party_name
        FROM vehicle_entries
        WHERE party_name IS NOT NULL AND TRIM(party_name) != ''
        ORDER BY party_name ASC
        LIMIT 200
        """,
    )
    return {"parties": [str(r["party_name"]) for r in rows if r.get("party_name")]}


@router.get("/settings")
async def get_settings(
    request: Request,
    _: str = Depends(require_auth),
) -> dict[str, Any]:
    db = get_db(request)
    label_row = await fetch_one(
        db,
        "SELECT value FROM app_settings WHERE key = 'party_label'",
    )
    counter_row = await fetch_one(
        db,
        "SELECT next_serial FROM serial_counter WHERE id = 1",
    )
    max_row = await fetch_one(
        db,
        "SELECT MAX(serial_no) AS max_serial FROM vehicle_entries",
    )
    max_serial = (
        int(max_row["max_serial"])
        if max_row and max_row.get("max_serial") is not None
        else 0
    )
    next_serial = int(counter_row["next_serial"]) if counter_row else max(1, max_serial + 1)

    return {
        "party_label": str(label_row["value"]) if label_row else "Party Name",
        "next_serial": next_serial,
        "max_used_serial": max_serial,
        "today_ist": today_kolkata_iso(),
    }


@router.put("/settings")
async def update_settings(
    payload: SettingsUpdatePayload,
    request: Request,
    _: str = Depends(require_auth),
) -> dict[str, Any]:
    db = get_db(request)
    now_iso = utc_now_iso()

    if payload.party_label is not None:
        label = payload.party_label.strip()
        if not label:
            raise HTTPException(status_code=422, detail="Party label cannot be empty.")
        if len(label) > 60:
            raise HTTPException(
                status_code=422, detail="Party label must be 60 characters or fewer."
            )
        await execute(
            db,
            """
            INSERT INTO app_settings (key, value, updated_at)
            VALUES ('party_label', ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
            """,
            (label, now_iso),
        )

    if payload.next_serial is not None:
        if payload.next_serial < 1:
            raise HTTPException(
                status_code=422, detail="Starting serial number must be at least 1."
            )
        max_row = await fetch_one(
            db,
            "SELECT MAX(serial_no) AS max_serial FROM vehicle_entries",
        )
        max_serial = (
            int(max_row["max_serial"])
            if max_row and max_row.get("max_serial") is not None
            else 0
        )
        counter_row = await fetch_one(
            db,
            "SELECT next_serial FROM serial_counter WHERE id = 1",
        )
        current_next = int(counter_row["next_serial"]) if counter_row else 1
        min_allowed = max(max_serial + 1, current_next)
        if payload.next_serial < min_allowed:
            raise HTTPException(
                status_code=422,
                detail=(
                    f"Next serial number must be at least {min_allowed} so existing or "
                    "deleted serial numbers are never reused."
                ),
            )
        await execute(
            db,
            """
            INSERT INTO serial_counter (id, next_serial)
            VALUES (1, ?)
            ON CONFLICT(id) DO UPDATE SET next_serial = excluded.next_serial
            """,
            (payload.next_serial,),
        )

    return await get_settings(request, _)


@router.get("/settings/storage")
async def get_storage_usage(
    request: Request,
    _: str = Depends(require_auth),
) -> dict[str, Any]:
    """Return live D1/SQLite storage usage aggregated across all registered shards.

    Excel workbooks are generated on demand in the browser and never stored in the database.
    """
    env = request.scope.get("env")
    shards = await get_registered_shards(env)

    total_used_bytes = 0
    total_entries = 0
    shard_breakdown: list[dict[str, Any]] = []
    any_shard_warning = False

    for shard in shards:
        used_bytes, entry_count = await get_shard_storage(shard["db"])
        shard_warning = used_bytes >= STORAGE_WARNING_BYTES
        if shard_warning:
            any_shard_warning = True
        total_used_bytes += used_bytes
        total_entries += entry_count
        shard_breakdown.append(
            {
                "shard_id": str(shard["shard_id"]),
                "label": str(shard["label"]),
                "used_bytes": used_bytes,
                "used_mb": round(used_bytes / (1024 * 1024), 4),
                "limit_mb": 500,
                "warning": shard_warning,
                "entry_count": entry_count,
                "is_write_target": bool(shard.get("is_write_target")),
                "is_read_only": bool(shard.get("is_read_only")),
            }
        )

    used_mb = round(total_used_bytes / (1024 * 1024), 4)

    return {
        "used_bytes": total_used_bytes,
        "used_mb": used_mb,
        "warning_threshold_bytes": STORAGE_WARNING_BYTES,
        "warning_threshold_mb": 400,
        "limit_bytes": STORAGE_LIMIT_BYTES,
        "limit_mb": 500,
        "warning": any_shard_warning,
        "entry_count": total_entries,
        "excel_stored_in_db": False,
        "shards": shard_breakdown,
    }
