"""Vehicle register entry CRUD, filtering, pagination, and export routes."""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from auth import require_auth
from dates import utc_now_iso, validate_iso_date
from db import allocate_serial_no, execute, fetch_all, fetch_one, get_db
from schemas import EntryPayload, serialize_entry, validate_entry_payload
from shards import get_registered_shards, get_write_shard

router = APIRouter(prefix="/api/entries", tags=["entries"])

# Allowlisted sort columns mapped to actual SQL column names (never interpolate user input)
SORT_COLUMN_MAP: dict[str, str] = {
    "date": "entry_date",
    "entry_date": "entry_date",
    "serial_no": "serial_no",
    "vehicle_no": "vehicle_no",
    "lr_no": "lr_no",
    "party_name": "party_name",
    "total_advance": "total_advance_paise",
    "payment_date": "payment_date",
    "created_at": "created_at",
}


def _build_filter_clause(
    q: str | None,
    from_date: str | None,
    to_date: str | None,
    party: str | None,
) -> tuple[str, list[Any]]:
    conditions: list[str] = []
    params: list[Any] = []

    validated_from = None
    validated_to = None
    if from_date:
        try:
            validated_from = validate_iso_date(from_date, "From Date")
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    if to_date:
        try:
            validated_to = validate_iso_date(to_date, "To Date")
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    if validated_from and validated_to and validated_from > validated_to:
        raise HTTPException(status_code=400, detail="From Date cannot be after To Date.")

    if validated_from:
        conditions.append("entry_date >= ?")
        params.append(validated_from)
    if validated_to:
        conditions.append("entry_date <= ?")
        params.append(validated_to)

    search = (q or "").strip()
    if search:
        like_term = f"%{search}%"
        conditions.append("(vehicle_no LIKE ? OR COALESCE(lr_no, '') LIKE ?)")
        params.extend([like_term, like_term])

    party_filter = (party or "").strip()
    if party_filter:
        conditions.append("party_name = ?")
        params.append(party_filter)

    where_sql = f"WHERE {' AND '.join(conditions)}" if conditions else ""
    return where_sql, params


def _build_order_by(sort_by: str, sort_dir: str) -> str:
    col = SORT_COLUMN_MAP.get(sort_by.strip().lower(), "entry_date")
    direction = "ASC" if sort_dir.strip().lower() == "asc" else "DESC"
    if col == "entry_date":
        return f"ORDER BY entry_date {direction}, serial_no {direction}, id {direction}"
    return f"ORDER BY {col} {direction}, id {direction}"


@router.get("")
async def list_entries(
    request: Request,
    q: str | None = Query(default=None),
    from_date: str | None = Query(default=None),
    to_date: str | None = Query(default=None),
    party: str | None = Query(default=None),
    sort_by: str = Query(default="date"),
    sort_dir: Literal["asc", "desc"] = Query(default="desc"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    _: str = Depends(require_auth),
) -> dict[str, Any]:
    shards = await get_registered_shards(request.scope.get("env"))
    where_sql, params = _build_filter_clause(q, from_date, to_date, party)
    order_sql = _build_order_by(sort_by, sort_dir)

    if len(shards) == 1:
        db = shards[0]["db"]
        count_row = await fetch_one(
            db,
            f"SELECT COUNT(*) AS total FROM vehicle_entries {where_sql}",
            params,
        )
        total = int(count_row["total"]) if count_row else 0
        total_pages = max(1, (total + page_size - 1) // page_size) if total > 0 else 1
        offset = (page - 1) * page_size

        rows = await fetch_all(
            db,
            f"""
            SELECT *
            FROM vehicle_entries
            {where_sql}
            {order_sql}
            LIMIT ? OFFSET ?
            """,
            [*params, page_size, offset],
        )
        return {
            "items": [serialize_entry(row) for row in rows],
            "total": total,
            "page": page,
            "page_size": page_size,
            "total_pages": total_pages,
        }

    # Multi-shard fan-out: query each shard and merge in Python using the same sort order
    combined: list[dict[str, Any]] = []
    for shard in shards:
        shard_rows = await fetch_all(
            shard["db"],
            f"SELECT * FROM vehicle_entries {where_sql} {order_sql}",
            params,
        )
        combined.extend(shard_rows)

    sort_col = SORT_COLUMN_MAP.get(sort_by.strip().lower(), "entry_date")
    reverse = sort_dir.strip().lower() != "asc"
    combined.sort(
        key=lambda r: (
            r.get(sort_col) is not None,
            str(r.get(sort_col) or "") if sort_col != "serial_no" and sort_col != "total_advance_paise" else int(r.get(sort_col) or 0),
            int(r.get("serial_no") or 0),
            int(r.get("id") or 0),
        ),
        reverse=reverse,
    )

    total = len(combined)
    total_pages = max(1, (total + page_size - 1) // page_size) if total > 0 else 1
    offset = (page - 1) * page_size
    page_rows = combined[offset : offset + page_size]

    return {
        "items": [serialize_entry(row) for row in page_rows],
        "total": total,
        "page": page,
        "page_size": page_size,
        "total_pages": total_pages,
    }


@router.get("/export")
async def export_entries(
    request: Request,
    q: str | None = Query(default=None),
    from_date: str | None = Query(default=None),
    to_date: str | None = Query(default=None),
    party: str | None = Query(default=None),
    sort_by: str = Query(default="date"),
    sort_dir: Literal["asc", "desc"] = Query(default="desc"),
    _: str = Depends(require_auth),
) -> dict[str, Any]:
    """Return every matching saved row across all shards for ExcelJS export."""
    shards = await get_registered_shards(request.scope.get("env"))
    where_sql, params = _build_filter_clause(q, from_date, to_date, party)
    order_sql = _build_order_by(sort_by, sort_dir)

    if len(shards) == 1:
        rows = await fetch_all(
            shards[0]["db"],
            f"SELECT * FROM vehicle_entries {where_sql} {order_sql}",
            params,
        )
    else:
        rows = []
        for shard in shards:
            shard_rows = await fetch_all(
                shard["db"],
                f"SELECT * FROM vehicle_entries {where_sql} {order_sql}",
                params,
            )
            rows.extend(shard_rows)
        sort_col = SORT_COLUMN_MAP.get(sort_by.strip().lower(), "entry_date")
        reverse = sort_dir.strip().lower() != "asc"
        rows.sort(
            key=lambda r: (
                r.get(sort_col) is not None,
                str(r.get(sort_col) or "") if sort_col != "serial_no" and sort_col != "total_advance_paise" else int(r.get(sort_col) or 0),
                int(r.get("serial_no") or 0),
                int(r.get("id") or 0),
            ),
            reverse=reverse,
        )

    return {
        "items": [serialize_entry(row) for row in rows],
        "total": len(rows),
    }


@router.get("/{entry_id}")
async def get_entry(
    entry_id: int,
    request: Request,
    _: str = Depends(require_auth),
) -> dict[str, Any]:
    db = get_db(request)
    row = await fetch_one(
        db,
        "SELECT * FROM vehicle_entries WHERE id = ?",
        (entry_id,),
    )
    if not row:
        raise HTTPException(status_code=404, detail="Entry not found.")
    return serialize_entry(row)


@router.post("", status_code=201)
async def create_entry(
    payload: EntryPayload,
    request: Request,
    _: str = Depends(require_auth),
) -> dict[str, Any]:
    primary_db = get_db(request)
    write_shard = await get_write_shard(request.scope.get("env"))
    target_db = write_shard["db"]
    target_shard_id = str(write_shard["shard_id"])
    data = validate_entry_payload(payload)
    now_iso = utc_now_iso()

    # Use custom serial_no if provided, otherwise auto-allocate from primary DB
    if data["serial_no"] is not None:
        serial_no = int(data["serial_no"])
        dup = await fetch_one(
            target_db,
            "SELECT id FROM vehicle_entries WHERE serial_no = ?",
            (serial_no,),
        )
        if dup:
            raise HTTPException(
                status_code=409,
                detail={
                    "message": f"S.No #{serial_no} is already in use.",
                    "fields": {"serial_no": f"S.No #{serial_no} is already used by another entry."},
                },
            )
        await execute(
            primary_db,
            """
            UPDATE serial_counter
            SET next_serial = CASE WHEN next_serial <= ? THEN ? ELSE next_serial END
            WHERE id = 1
            """,
            (serial_no, serial_no + 1),
        )
    else:
        serial_no = await allocate_serial_no(primary_db)

    row = await fetch_one(
        target_db,
        """
        INSERT INTO vehicle_entries (
            serial_no, shard_id, entry_date, vehicle_no, lr_no, party_name,
            rate_paise, cash_paise, diesel_paise, tc_paise, tds_paise,
            extra_paise, account_paise, account_marker, total_advance_paise,
            payment_date, remarks, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        RETURNING *
        """,
        (
            serial_no,
            target_shard_id,
            data["entry_date"],
            data["vehicle_no"],
            data["lr_no"],
            data["party_name"],
            data["rate_paise"],
            data["cash_paise"],
            data["diesel_paise"],
            data["tc_paise"],
            data["tds_paise"],
            data["extra_paise"],
            data["account_paise"],
            data["account_marker"],
            data["total_advance_paise"],
            data["payment_date"],
            data["remarks"],
            now_iso,
            now_iso,
        ),
    )
    if not row:
        raise HTTPException(status_code=500, detail="Failed to save entry.")
    return serialize_entry(row)


@router.put("/{entry_id}")
async def update_entry(
    entry_id: int,
    payload: EntryPayload,
    request: Request,
    _: str = Depends(require_auth),
) -> dict[str, Any]:
    db = get_db(request)
    existing = await fetch_one(
        db,
        "SELECT id, serial_no FROM vehicle_entries WHERE id = ?",
        (entry_id,),
    )
    if not existing:
        raise HTTPException(status_code=404, detail="Entry not found.")

    data = validate_entry_payload(payload)
    now_iso = utc_now_iso()

    new_serial_no = int(existing["serial_no"])
    if data["serial_no"] is not None and int(data["serial_no"]) != new_serial_no:
        candidate = int(data["serial_no"])
        dup = await fetch_one(
            db,
            "SELECT id FROM vehicle_entries WHERE serial_no = ? AND id != ?",
            (candidate, entry_id),
        )
        if dup:
            raise HTTPException(
                status_code=409,
                detail={
                    "message": f"S.No #{candidate} is already in use.",
                    "fields": {"serial_no": f"S.No #{candidate} is already used by another entry."},
                },
            )
        new_serial_no = candidate
        await execute(
            db,
            """
            UPDATE serial_counter
            SET next_serial = CASE WHEN next_serial <= ? THEN ? ELSE next_serial END
            WHERE id = 1
            """,
            (new_serial_no, new_serial_no + 1),
        )

    row = await fetch_one(
        db,
        """
        UPDATE vehicle_entries
        SET serial_no = ?,
            entry_date = ?,
            vehicle_no = ?,
            lr_no = ?,
            party_name = ?,
            rate_paise = ?,
            cash_paise = ?,
            diesel_paise = ?,
            tc_paise = ?,
            tds_paise = ?,
            extra_paise = ?,
            account_paise = ?,
            account_marker = ?,
            total_advance_paise = ?,
            payment_date = ?,
            remarks = ?,
            updated_at = ?
        WHERE id = ?
        RETURNING *
        """,
        (
            new_serial_no,
            data["entry_date"],
            data["vehicle_no"],
            data["lr_no"],
            data["party_name"],
            data["rate_paise"],
            data["cash_paise"],
            data["diesel_paise"],
            data["tc_paise"],
            data["tds_paise"],
            data["extra_paise"],
            data["account_paise"],
            data["account_marker"],
            data["total_advance_paise"],
            data["payment_date"],
            data["remarks"],
            now_iso,
            entry_id,
        ),
    )
    if not row:
        raise HTTPException(status_code=500, detail="Failed to update entry.")
    return serialize_entry(row)


@router.delete("/{entry_id}")
async def delete_entry(
    entry_id: int,
    request: Request,
    _: str = Depends(require_auth),
) -> dict[str, Any]:
    db = get_db(request)
    row = await fetch_one(
        db,
        "SELECT id, serial_no FROM vehicle_entries WHERE id = ?",
        (entry_id,),
    )
    if not row:
        raise HTTPException(status_code=404, detail="Entry not found.")

    await execute(db, "DELETE FROM vehicle_entries WHERE id = ?", (entry_id,))
    return {"deleted": True, "id": entry_id, "serial_no": int(row["serial_no"])}
