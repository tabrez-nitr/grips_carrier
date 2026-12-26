"""Private single-owner authentication and D1 session management."""

from __future__ import annotations

import datetime as dt
import hashlib
import hmac
import secrets
from typing import Any

from fastapi import HTTPException, Request, Response

from .dates import utc_now_iso
from .db import execute, fetch_one

SESSION_COOKIE_NAME = "tr_session"
DEFAULT_SESSION_TTL_HOURS = 720  # 30 days


def get_env_value(env: Any, key: str, default: str | None = None) -> str | None:
    """Safely read a secret/var binding from Cloudflare Worker env object."""
    if env is None:
        return default
    if isinstance(env, dict):
        val = env.get(key)
    else:
        val = getattr(env, key, None)
    if val is None:
        return default
    text = str(val).strip()
    return text if text != "" else default


def hash_token(token: str) -> str:
    """Return SHA-256 hex digest of a session token."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def verify_password(password: str, env: Any) -> bool:
    """Verify owner password against OWNER_PASSWORD_HASH or OWNER_PASSWORD.

    Supported formats for OWNER_PASSWORD_HASH:
      - sha256$<salt>$<hex_digest>
      - pbkdf2_sha256$<iterations>$<salt>$<hex_digest>
    Fallback:
      - OWNER_PASSWORD (compared in constant time via hmac.compare_digest)
    """
    password_hash = get_env_value(env, "OWNER_PASSWORD_HASH")
    if password_hash:
        parts = password_hash.split("$")
        if len(parts) == 3 and parts[0] == "sha256":
            _, salt, expected_hex = parts
            actual_hex = hashlib.sha256(f"{salt}:{password}".encode("utf-8")).hexdigest()
            return hmac.compare_digest(actual_hex, expected_hex)
        if len(parts) == 4 and parts[0] == "pbkdf2_sha256":
            _, iters_str, salt, expected_hex = parts
            try:
                iterations = int(iters_str)
            except ValueError:
                return False
            derived = hashlib.pbkdf2_hmac(
                "sha256",
                password.encode("utf-8"),
                salt.encode("utf-8"),
                iterations,
            ).hex()
            return hmac.compare_digest(derived, expected_hex)
        return False

    plain_password = get_env_value(env, "OWNER_PASSWORD")
    if plain_password is None:
        return False
    return hmac.compare_digest(password, plain_password)


def is_auth_configured(env: Any) -> bool:
    """Return True if owner username and password secret are configured."""
    username = get_env_value(env, "OWNER_USERNAME")
    has_pw = bool(
        get_env_value(env, "OWNER_PASSWORD_HASH") or get_env_value(env, "OWNER_PASSWORD")
    )
    return bool(username and has_pw)


def get_session_ttl_hours(env: Any) -> int:
    raw = get_env_value(env, "SESSION_TTL_HOURS")
    if not raw:
        return DEFAULT_SESSION_TTL_HOURS
    try:
        hours = int(raw)
        return max(1, min(hours, 24 * 90))
    except ValueError:
        return DEFAULT_SESSION_TTL_HOURS


def extract_session_token(request: Request) -> str | None:
    """Read session token from HttpOnly cookie."""
    cookie_token = request.cookies.get(SESSION_COOKIE_NAME)
    if cookie_token and cookie_token.strip():
        return cookie_token.strip()
    return None


async def create_session(db: Any, username: str, env: Any) -> tuple[str, str]:
    """Create a persistent D1 session and return (raw_token, expires_at_iso)."""
    now = dt.datetime.now(dt.timezone.utc)
    ttl_hours = get_session_ttl_hours(env)
    expires_at = (now + dt.timedelta(hours=ttl_hours)).strftime("%Y-%m-%dT%H:%M:%SZ")
    created_at = now.strftime("%Y-%m-%dT%H:%M:%SZ")

    raw_token = secrets.token_urlsafe(32)
    token_digest = hash_token(raw_token)

    await execute(
        db,
        """
        INSERT INTO auth_sessions (token_hash, username, created_at, expires_at)
        VALUES (?, ?, ?, ?)
        """,
        (token_digest, username, created_at, expires_at),
    )

    # Best-effort cleanup of expired sessions
    await execute(
        db,
        "DELETE FROM auth_sessions WHERE expires_at <= ?",
        (created_at,),
    )

    return raw_token, expires_at


async def delete_session(db: Any, raw_token: str | None) -> None:
    if not raw_token:
        return
    await execute(
        db,
        "DELETE FROM auth_sessions WHERE token_hash = ?",
        (hash_token(raw_token),),
    )


def set_session_cookie(response: Response, request: Request, token: str, env: Any) -> None:
    max_age = get_session_ttl_hours(env) * 3600
    expires_at = dt.datetime.now(dt.timezone.utc) + dt.timedelta(seconds=max_age)
    forwarded_proto = request.headers.get("x-forwarded-proto", "")
    is_secure = request.url.scheme == "https" or forwarded_proto.lower() == "https"
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        max_age=max_age,
        expires=expires_at,
        httponly=True,
        samesite="lax",
        secure=is_secure,
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        path="/",
        httponly=True,
        samesite="lax",
    )


async def require_auth(request: Request) -> str:
    """FastAPI dependency: verify valid session cookie and return username."""
    env = request.scope.get("env")
    db = getattr(env, "DB", None) if env is not None else None
    if db is None:
        raise HTTPException(status_code=500, detail="Database binding DB is not configured.")

    token = extract_session_token(request)
    if not token:
        raise HTTPException(status_code=401, detail="Authentication required.")

    now_iso = utc_now_iso()
    row = await fetch_one(
        db,
        """
        SELECT username, expires_at
        FROM auth_sessions
        WHERE token_hash = ?
        """,
        (hash_token(token),),
    )
    if not row:
        raise HTTPException(status_code=401, detail="Session expired or invalid.")

    if str(row.get("expires_at", "")) <= now_iso:
        await delete_session(db, token)
        raise HTTPException(status_code=401, detail="Session expired. Please sign in again.")

    return str(row["username"])
