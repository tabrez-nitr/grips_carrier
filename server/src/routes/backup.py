"""Incremental backup API routes for local folder saving and delta download."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel

from ..auth import require_auth
from ..backup import (
    build_backup_payload,
    collect_delta_entries,
    get_backup_status,
    record_backup_run,
    set_last_backup_at,
)
from ..shards import get_primary_db

router = APIRouter(prefix="/api/backup", tags=["backup"])


class ConfirmBackupPayload(BaseModel):
    file_name: str
    entry_count: int
    since_timestamp: str | None = None
    through_timestamp: str
    destination: str = "local_folder"


@router.get("/status")
async def backup_status(
    request: Request,
    _: str = Depends(require_auth),
) -> dict[str, Any]:
    return await get_backup_status(request.scope.get("env"))


@router.get("/download-delta")
async def download_delta_backup(
    request: Request,
    mark_backed_up: bool = Query(default=False),
    full: bool = Query(default=False),
    destination: str = Query(default="manual_download"),
    _: str = Depends(require_auth),
) -> Response:
    """Return entries added or edited since the last backup (or all when full=true)."""
    env = request.scope.get("env")
    primary_db = get_primary_db(env)
    since, entries, max_updated_at = await collect_delta_entries(
        env, since_timestamp="" if full else None
    )

    file_name, payload_bytes = build_backup_payload(since, max_updated_at, entries)
    safe_dest = "local_folder" if destination == "local_folder" else "manual_download"

    if mark_backed_up and entries:
        await set_last_backup_at(primary_db, max_updated_at)
        await record_backup_run(
            primary_db,
            file_name=file_name,
            entry_count=len(entries),
            since_timestamp=since,
            through_timestamp=max_updated_at,
            destination=safe_dest,
            status="success",
        )

    return Response(
        content=payload_bytes,
        media_type="application/json",
        headers={
            "Content-Disposition": f'attachment; filename="{file_name}"',
            "X-Backup-Entry-Count": str(len(entries)),
            "X-Backup-File-Name": file_name,
            "X-Backup-Since": since,
            "X-Backup-Through": max_updated_at,
        },
    )


@router.post("/confirm")
async def confirm_backup(
    payload: ConfirmBackupPayload,
    request: Request,
    _: str = Depends(require_auth),
) -> dict[str, Any]:
    """Advance last_backup_at ONLY AFTER the browser confirms the file is written."""
    primary_db = get_primary_db(request.scope.get("env"))
    safe_dest = "local_folder" if payload.destination == "local_folder" else "manual_download"

    if payload.entry_count > 0 and payload.through_timestamp:
        await set_last_backup_at(primary_db, payload.through_timestamp)
        await record_backup_run(
            primary_db,
            file_name=payload.file_name,
            entry_count=payload.entry_count,
            since_timestamp=payload.since_timestamp or "",
            through_timestamp=payload.through_timestamp,
            destination=safe_dest,
            status="success",
        )

    return {"ok": True, "last_backup_at": payload.through_timestamp}
