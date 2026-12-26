"""Optional Google Drive proxy routes for the GST Invoice Excel Filler.

Uses GOOGLE_API_KEY from Worker env / server/.dev.vars to list and stream PDFs
from shared ("Anyone with the link") Google Drive folders without exposing the
key to the browser. Local PDF parsing runs 100% client-side in the browser.
"""

from __future__ import annotations

import json
import re
import ssl
from typing import Any
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request as UrlRequest, urlopen

try:
    import certifi

    _SSL_CONTEXT = ssl.create_default_context(cafile=certifi.where())
except ImportError:
    _SSL_CONTEXT = ssl.create_default_context()

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel

from ..auth import get_env_value, require_auth

router = APIRouter(prefix="/api/gst/drive", tags=["gst-filler"])

_FOLDER_PATH_RE = re.compile(r"/folders/([a-zA-Z0-9_-]+)")
_FOLDER_QUERY_RE = re.compile(r"[?&]id=([a-zA-Z0-9_-]+)")
_SAFE_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{8,128}$")


class DriveListRequest(BaseModel):
    folder_url: str


def _extract_folder_id(raw: str) -> str:
    text = raw.strip()
    m = _FOLDER_PATH_RE.search(text)
    if m:
        return m.group(1)
    m = _FOLDER_QUERY_RE.search(text)
    if m:
        return m.group(1)
    return text


def _get_api_key(request: Request) -> str | None:
    env = request.scope.get("env")
    return get_env_value(env, "GOOGLE_API_KEY")


@router.get("/status")
async def drive_status(
    request: Request,
    _: str = Depends(require_auth),
) -> dict[str, bool]:
    return {"configured": bool(_get_api_key(request))}


@router.post("/list")
async def list_drive_pdfs(
    payload: DriveListRequest,
    request: Request,
    _: str = Depends(require_auth),
) -> dict[str, Any]:
    api_key = _get_api_key(request)
    if not api_key:
        raise HTTPException(
            status_code=503,
            detail="GOOGLE_API_KEY is not configured on the server. Use Local PDFs or add GOOGLE_API_KEY to server/.dev.vars.",
        )

    folder_id = _extract_folder_id(payload.folder_url)
    if not _SAFE_ID_RE.match(folder_id):
        raise HTTPException(
            status_code=400,
            detail="Invalid Google Drive folder URL or folder ID.",
        )

    files: list[dict[str, Any]] = []
    page_token: str | None = None

    while True:
        params: dict[str, str] = {
            "q": f"'{folder_id}' in parents and mimeType='application/pdf' and trashed=false",
            "fields": "nextPageToken, files(id, name, size, modifiedTime)",
            "pageSize": "1000",
            "supportsAllDrives": "true",
            "includeItemsFromAllDrives": "true",
            "key": api_key,
        }
        if page_token:
            params["pageToken"] = page_token

        url = f"https://www.googleapis.com/drive/v3/files?{urlencode(params)}"
        try:
            with urlopen(
                UrlRequest(url, headers={"Accept": "application/json"}),
                timeout=15,
                context=_SSL_CONTEXT,
            ) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        except HTTPError as exc:
            body = exc.read().decode("utf-8", errors="ignore")[:200]
            raise HTTPException(
                status_code=502,
                detail=f"Google Drive API error (HTTP {exc.code}): {body}",
            ) from exc
        except Exception as exc:
            raise HTTPException(
                status_code=502,
                detail=f"Failed to contact Google Drive: {exc}",
            ) from exc

        for f in data.get("files") or []:
            if f.get("id") and f.get("name"):
                files.append(
                    {
                        "id": f["id"],
                        "name": f["name"],
                        "size": f.get("size"),
                        "modifiedTime": f.get("modifiedTime"),
                    }
                )

        page_token = data.get("nextPageToken")
        if not page_token:
            break

    return {"folder_id": folder_id, "files": files, "total": len(files)}


@router.get("/file/{file_id}")
async def download_drive_pdf(
    file_id: str,
    request: Request,
    _: str = Depends(require_auth),
) -> Response:
    api_key = _get_api_key(request)
    if not api_key:
        raise HTTPException(
            status_code=503,
            detail="GOOGLE_API_KEY is not configured on the server.",
        )

    if not _SAFE_ID_RE.match(file_id):
        raise HTTPException(status_code=400, detail="Invalid Google Drive file ID.")

    params = urlencode({"alt": "media", "supportsAllDrives": "true", "key": api_key})
    url = f"https://www.googleapis.com/drive/v3/files/{file_id}?{params}"

    try:
        with urlopen(UrlRequest(url), timeout=20, context=_SSL_CONTEXT) as resp:
            content = resp.read()
    except HTTPError as exc:
        body = exc.read().decode("utf-8", errors="ignore")[:200]
        raise HTTPException(
            status_code=502,
            detail=f"Failed to download Drive PDF (HTTP {exc.code}): {body}",
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Failed to download Drive PDF: {exc}",
        ) from exc

    return Response(content=content, media_type="application/pdf")
