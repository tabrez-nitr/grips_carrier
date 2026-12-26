"""Acceptance tests for Transport Register FastAPI backend.

Runs against the real SQL schema from migrations/0001_initial.sql via an
async D1-compatible SQLite adapter, verifying:
- Unauthorized access is rejected on all private routes
- Saving an entry with deliberately mismatched Total Advance preserves it
- Leading zeros in L/R survive save and reload
- Blank values remain SQL NULL while explicit zeros remain 0
- Updating Payment Date, TDS=0, A/C green marker, and remarks keeps S.No unchanged
- Exact paise arithmetic: ₹1,250.75 survives save/reload with zero float loss
- Entry-date filtering includes endpoints and excludes other dates
- Reversed date ranges are rejected
- Empty results and multi-page pagination work with stable sorting
- Failed validation/saves return clear errors without corrupting data
- Two simultaneous creates receive distinct serial numbers
- Deleted serial numbers are never reused
"""

from __future__ import annotations

import asyncio
from pathlib import Path
import sqlite3
import sys
from types import SimpleNamespace
from typing import Any

import httpx
import pytest

SRC_DIR = Path(__file__).resolve().parent.parent / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from main import app  # noqa: E402

MIGRATIONS_DIR = Path(__file__).resolve().parent.parent / "migrations"


class FakeD1Statement:
    def __init__(self, conn: sqlite3.Connection, sql: str, params: tuple[Any, ...] = ()):
        self._conn = conn
        self._sql = sql
        self._params = params

    def bind(self, *params: Any) -> "FakeD1Statement":
        return FakeD1Statement(self._conn, self._sql, params)

    async def first(self) -> dict[str, Any] | None:
        cur = self._conn.execute(self._sql, self._params)
        row = cur.fetchone()
        self._conn.commit()
        if row is None:
            return None
        return dict(row)

    async def all(self) -> dict[str, Any]:
        cur = self._conn.execute(self._sql, self._params)
        rows = cur.fetchall()
        self._conn.commit()
        return {"results": [dict(r) for r in rows]}

    async def run(self) -> dict[str, Any]:
        cur = self._conn.execute(self._sql, self._params)
        self._conn.commit()
        return {"changes": cur.rowcount, "last_row_id": cur.lastrowid}


class FakeD1Database:
    def __init__(self, db_path: str = ":memory:"):
        self.conn = sqlite3.connect(db_path, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        for migration_file in sorted(MIGRATIONS_DIR.glob("*.sql")):
            self.conn.executescript(migration_file.read_text(encoding="utf-8"))
        self.conn.commit()

    def prepare(self, sql: str) -> FakeD1Statement:
        return FakeD1Statement(self.conn, sql)


class ScopeInjectingMiddleware:
    def __init__(self, asgi_app: Any, env: Any):
        self.asgi_app = asgi_app
        self.env = env

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        if scope["type"] == "http":
            scope = dict(scope)
            scope["env"] = self.env
        await self.asgi_app(scope, receive, send)


def _make_client(tmp_path: Path | None = None) -> tuple[httpx.AsyncClient, FakeD1Database]:
    db_file = str(tmp_path / "test.sqlite") if tmp_path else ":memory:"
    db = FakeD1Database(db_file)
    env = SimpleNamespace(
        DB=db,
        OWNER_USERNAME="owner",
        OWNER_PASSWORD="test-secret-password",
    )
    wrapped = ScopeInjectingMiddleware(app, env)
    transport = httpx.ASGITransport(app=wrapped)
    client = httpx.AsyncClient(transport=transport, base_url="http://testserver")
    return client, db


async def _login(client: httpx.AsyncClient) -> None:
    res = await client.post(
        "/api/auth/login",
        json={"username": "owner", "password": "test-secret-password"},
    )
    assert res.status_code == 200, res.text
    assert res.json()["authenticated"] is True


def test_unauthorized_access_blocked():
    async def run() -> None:
        client, _ = _make_client()
        async with client:
            for path in [
                "/api/auth/me",
                "/api/entries",
                "/api/entries/export",
                "/api/settings",
                "/api/lookups/vehicles",
                "/api/lookups/parties",
            ]:
                res = await client.get(path)
                assert res.status_code == 401, f"Expected 401 for {path}, got {res.status_code}"

            create_res = await client.post(
                "/api/entries",
                json={"entry_date": "2026-12-23", "vehicle_no": "TEST001"},
            )
            assert create_res.status_code == 401

            bad_login = await client.post(
                "/api/auth/login",
                json={"username": "owner", "password": "wrong-password"},
            )
            assert bad_login.status_code == 401

    asyncio.run(run())


def test_acceptance_workflow_and_exact_paise():
    async def run() -> None:
        client, db = _make_client()
        async with client:
            await _login(client)

            # Create primary acceptance test entry
            res = await client.post(
                "/api/entries",
                json={
                    "entry_date": "2026-12-23",
                    "vehicle_no": "TEST001",
                    "lr_no": "003462",
                    "rate": "1750",
                    "cash": "7000",
                    "diesel": "18000",
                    "tc": "1800",
                    "tds": "",
                    "extra": "",
                    "account": "14620",
                    "total_advance": "42000",
                    "payment_date": "",
                },
            )
            assert res.status_code == 201, res.text
            created = res.json()
            entry_id = created["id"]
            original_sno = created["serial_no"]

            assert created["lr_no"] == "003462"
            assert created["rate_paise"] == 175000
            assert created["cash_paise"] == 700000
            assert created["diesel_paise"] == 1800000
            assert created["tc_paise"] == 180000
            assert created["account_paise"] == 1462000
            assert created["total_advance_paise"] == 4200000
            assert created["total_advance"] == "42000"
            # Blank remains NULL
            assert created["tds_paise"] is None
            assert created["extra_paise"] is None
            assert created["payment_date"] is None

            # Verify raw SQLite storage
            raw = db.conn.execute(
                "SELECT tds_paise, extra_paise, total_advance_paise FROM vehicle_entries WHERE id = ?",
                (entry_id,),
            ).fetchone()
            assert raw["tds_paise"] is None
            assert raw["extra_paise"] is None
            assert raw["total_advance_paise"] == 4200000

            # Reload and update Payment Date, TDS=0, green marker, remarks
            reload_res = await client.get(f"/api/entries/{entry_id}")
            assert reload_res.status_code == 200
            loaded = reload_res.json()
            assert loaded["serial_no"] == original_sno

            upd_res = await client.put(
                f"/api/entries/{entry_id}",
                json={
                    "entry_date": loaded["entry_date"],
                    "vehicle_no": loaded["vehicle_no"],
                    "lr_no": loaded["lr_no"],
                    "party_name": "Acme Logistics",
                    "rate": loaded["rate"],
                    "cash": loaded["cash"],
                    "diesel": loaded["diesel"],
                    "tc": loaded["tc"],
                    "tds": "0",
                    "extra": "",
                    "account": loaded["account"],
                    "account_marker": "green",
                    "total_advance": loaded["total_advance"],
                    "payment_date": "2026-12-24",
                    "remarks": "=SUM(A1:A2) paid via bank",
                },
            )
            assert upd_res.status_code == 200, upd_res.text
            updated = upd_res.json()
            assert updated["serial_no"] == original_sno
            assert updated["tds_paise"] == 0
            assert updated["tds"] == "0"
            assert updated["extra_paise"] is None
            assert updated["account_marker"] == "green"
            assert updated["payment_date"] == "2026-12-24"
            assert updated["total_advance"] == "42000"
            assert updated["remarks"] == "=SUM(A1:A2) paid via bank"

            # Export 2026-12-23 through 2026-12-23 -> includes entry once
            exp_23 = await client.get(
                "/api/entries/export",
                params={"from_date": "2026-12-23", "to_date": "2026-12-23"},
            )
            assert exp_23.status_code == 200
            items_23 = exp_23.json()["items"]
            assert len(items_23) == 1
            assert items_23[0]["lr_no"] == "003462"
            assert items_23[0]["payment_date"] == "2026-12-24"
            assert items_23[0]["total_advance"] == "42000"
            assert items_23[0]["account_marker"] == "green"
            assert items_23[0]["tds_paise"] == 0
            assert items_23[0]["extra_paise"] is None

            # Entry-date export for 2026-12-24 alone -> must exclude that row
            exp_24 = await client.get(
                "/api/entries/export",
                params={"from_date": "2026-12-24", "to_date": "2026-12-24"},
            )
            assert exp_24.status_code == 200
            assert exp_24.json()["total"] == 0
            assert exp_24.json()["items"] == []

            # Reversed date range rejected
            rev = await client.get(
                "/api/entries/export",
                params={"from_date": "2026-12-25", "to_date": "2026-12-20"},
            )
            assert rev.status_code == 400

            # Exact paise: ₹1,250.75
            paise_res = await client.post(
                "/api/entries",
                json={
                    "entry_date": "2026-12-25",
                    "vehicle_no": "TEST002",
                    "rate": "₹1,250.75",
                    "account": "0.00",
                    "account_marker": "yellow",
                    "total_advance": "1,250.75",
                },
            )
            assert paise_res.status_code == 201, paise_res.text
            p_entry = paise_res.json()
            assert p_entry["rate_paise"] == 125075
            assert p_entry["rate"] == "1250.75"
            assert p_entry["account_paise"] == 0
            assert p_entry["account"] == "0"
            assert p_entry["account_marker"] == "yellow"
            assert p_entry["total_advance_paise"] == 125075

            # Failed save validation check
            bad_res = await client.post(
                "/api/entries",
                json={
                    "entry_date": "2026-12-25",
                    "vehicle_no": "",
                    "rate": "10.123",
                },
            )
            assert bad_res.status_code == 422
            fields = bad_res.json()["detail"]["fields"]
            assert "vehicle_no" in fields
            assert "rate" in fields

    asyncio.run(run())


def test_concurrent_serial_allocation_and_no_reuse():
    async def run() -> None:
        client, _ = _make_client()
        async with client:
            await _login(client)

            r1, r2 = await asyncio.gather(
                client.post(
                    "/api/entries",
                    json={"entry_date": "2026-12-26", "vehicle_no": "SIM001"},
                ),
                client.post(
                    "/api/entries",
                    json={"entry_date": "2026-12-26", "vehicle_no": "SIM002"},
                ),
            )
            assert r1.status_code == 201
            assert r2.status_code == 201
            sno1 = r1.json()["serial_no"]
            sno2 = r2.json()["serial_no"]
            assert sno1 != sno2

            # Delete higher serial entry and verify next create does not reuse it
            high = r1.json() if sno1 > sno2 else r2.json()
            del_res = await client.delete(f"/api/entries/{high['id']}")
            assert del_res.status_code == 200

            r3 = await client.post(
                "/api/entries",
                json={"entry_date": "2026-12-26", "vehicle_no": "SIM003"},
            )
            assert r3.status_code == 201
            assert r3.json()["serial_no"] > high["serial_no"]

    asyncio.run(run())


def test_pagination_and_settings():
    async def run() -> None:
        client, _ = _make_client()
        async with client:
            await _login(client)

            # Set starting serial to 500
            s_res = await client.put(
                "/api/settings",
                json={"party_label": "Broker / Party", "next_serial": 500},
            )
            assert s_res.status_code == 200
            assert s_res.json()["party_label"] == "Broker / Party"
            assert s_res.json()["next_serial"] == 500

            for i in range(5):
                r = await client.post(
                    "/api/entries",
                    json={
                        "entry_date": f"2026-12-{10 + i:02d}",
                        "vehicle_no": f"VEH{i:03d}",
                        "lr_no": f"000{i}",
                    },
                )
                assert r.status_code == 201
                assert r.json()["serial_no"] == 500 + i

            page1 = await client.get(
                "/api/entries",
                params={"page": 1, "page_size": 2, "sort_by": "date", "sort_dir": "desc"},
            )
            page2 = await client.get(
                "/api/entries",
                params={"page": 2, "page_size": 2, "sort_by": "date", "sort_dir": "desc"},
            )
            assert page1.status_code == 200
            assert page1.json()["total"] == 5
            assert page1.json()["total_pages"] == 3
            assert len(page1.json()["items"]) == 2
            assert page1.json()["items"][0]["vehicle_no"] == "VEH004"
            assert page2.json()["items"][0]["vehicle_no"] == "VEH002"

            # Export returns all 5 rows beyond page 1
            exp_all = await client.get(
                "/api/entries/export",
                params={"sort_by": "date", "sort_dir": "desc"},
            )
            assert exp_all.json()["total"] == 5
            assert len(exp_all.json()["items"]) == 5

            # Storage consumption endpoint reports live SQLite usage & 400 MB warning threshold
            storage_res = await client.get("/api/settings/storage")
            assert storage_res.status_code == 200
            storage = storage_res.json()
            assert storage["used_bytes"] > 0
            assert storage["warning_threshold_mb"] == 400
            assert storage["warning"] is False
            assert storage["entry_count"] == 5
            assert storage["excel_stored_in_db"] is False
            assert storage["limit_mb"] == 500
            assert len(storage["shards"]) == 1
            assert storage["shards"][0]["shard_id"] == "DB"
            assert storage["shards"][0]["is_write_target"] is True

            # Incremental delta backup includes only new/edited rows after last backup
            bs1 = await client.get("/api/backup/status")
            assert bs1.status_code == 200
            assert bs1.json()["pending_count"] == 5

            delta1 = await client.get("/api/backup/download-delta", params={"mark_backed_up": "true"})
            assert delta1.status_code == 200
            assert delta1.headers["X-Backup-Entry-Count"] == "5"
            assert len(delta1.json()["entries"]) == 5

            bs2 = await client.get("/api/backup/status")
            assert bs2.status_code == 200
            assert bs2.json()["pending_count"] == 0

    asyncio.run(run())
