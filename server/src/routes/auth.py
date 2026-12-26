"""Health check and single-owner authentication routes."""

from __future__ import annotations

import hmac
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response

from ..auth import (
    clear_session_cookie,
    create_session,
    delete_session,
    extract_session_token,
    get_env_value,
    is_auth_configured,
    require_auth,
    set_session_cookie,
    verify_password,
)
from ..dates import today_kolkata_iso
from ..db import get_db
from ..schemas import LoginRequest

router = APIRouter(prefix="/api", tags=["auth"])


@router.get("/health")
async def health_check() -> dict[str, str]:
    return {"status": "ok", "today_ist": today_kolkata_iso()}


@router.post("/auth/login")
async def login(payload: LoginRequest, request: Request, response: Response) -> dict[str, Any]:
    env = request.scope.get("env")
    if not is_auth_configured(env):
        raise HTTPException(
            status_code=503,
            detail="Owner credentials are not configured on the server.",
        )

    expected_username = get_env_value(env, "OWNER_USERNAME") or ""
    username_ok = hmac.compare_digest(payload.username.strip(), expected_username)
    password_ok = verify_password(payload.password, env)

    if not (username_ok and password_ok):
        raise HTTPException(status_code=401, detail="Invalid username or password.")

    db = get_db(request)
    token, expires_at = await create_session(db, expected_username, env)
    set_session_cookie(response, request, token, env)

    return {
        "authenticated": True,
        "username": expected_username,
        "expires_at": expires_at,
    }


@router.post("/auth/logout")
async def logout(request: Request, response: Response) -> dict[str, bool]:
    db = get_db(request)
    token = extract_session_token(request)
    await delete_session(db, token)
    clear_session_cookie(response)
    return {"ok": True}


@router.get("/auth/me")
async def get_me(username: str = Depends(require_auth)) -> dict[str, Any]:
    return {
        "authenticated": True,
        "username": username,
        "today_ist": today_kolkata_iso(),
    }
