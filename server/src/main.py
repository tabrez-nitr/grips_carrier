"""Grips Carrier FastAPI application for Cloudflare Python Workers."""

from __future__ import annotations

from fastapi import FastAPI

from .routes.auth import router as auth_router
from .routes.backup import router as backup_router
from .routes.entries import router as entries_router
from .routes.gst import router as gst_router
from .routes.settings import router as settings_router

app = FastAPI(title="Grips Carrier API", version="1.0.0")

app.include_router(auth_router)
app.include_router(backup_router)
app.include_router(entries_router)
app.include_router(gst_router)
app.include_router(settings_router)

# Cloudflare Python Workers ASGI entrypoint
try:
    from workers import asgi

    Default = asgi.entrypoint(app)
except ImportError:
    # Allows importing `app` directly in local pytest / uvicorn environments.
    Default = None
