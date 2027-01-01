"""Pydantic request models, validation, and entry serialization."""

from __future__ import annotations

from typing import Any

from fastapi import HTTPException
from pydantic import BaseModel, Field

from dates import validate_iso_date
from money import format_paise_plain, parse_rupees_to_paise

ALLOWED_MARKERS = {"green", "yellow"}
AMOUNT_FIELDS = (
    ("rate", "rate_paise", "Rate"),
    ("cash", "cash_paise", "Cash"),
    ("diesel", "diesel_paise", "Diesel"),
    ("tc", "tc_paise", "TC"),
    ("tds", "tds_paise", "TDS"),
    ("extra", "extra_paise", "Extra"),
    ("account", "account_paise", "A/C (Account)"),
    ("total_advance", "total_advance_paise", "Total Advance"),
)


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=128)
    password: str = Field(min_length=1, max_length=256)


class EntryPayload(BaseModel):
    serial_no: str | int | None = None
    client_mutation_id: str | None = None
    entry_date: str
    vehicle_no: str
    lr_no: str | None = None
    party_name: str | None = None
    rate: str | int | float | None = None
    cash: str | int | float | None = None
    diesel: str | int | float | None = None
    tc: str | int | float | None = None
    tds: str | int | float | None = None
    extra: str | int | float | None = None
    account: str | int | float | None = None
    account_marker: str | None = None
    total_advance: str | int | float | None = None
    payment_date: str | None = None
    remarks: str | None = None


class SettingsUpdatePayload(BaseModel):
    party_label: str | None = None
    next_serial: int | None = None


def _clean_optional_text(value: str | None) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    return text if text != "" else None


def _normalize_marker(value: str | None) -> str | None:
    if value is None:
        return None
    marker = str(value).strip().lower()
    if marker == "" or marker == "none":
        return None
    if marker not in ALLOWED_MARKERS:
        raise ValueError("A/C marker must be None, green, or yellow.")
    return marker


def serialize_entry(row: dict[str, Any]) -> dict[str, Any]:
    """Serialize a D1 vehicle_entries row for API responses."""
    return {
        "id": int(row["id"]),
        "serial_no": int(row["serial_no"]),
        "shard_id": str(row.get("shard_id") or "DB"),
        "entry_date": row["entry_date"],
        "vehicle_no": row["vehicle_no"],
        "lr_no": row.get("lr_no"),
        "party_name": row.get("party_name"),
        "rate_paise": row.get("rate_paise"),
        "rate": format_paise_plain(row.get("rate_paise")),
        "cash_paise": row.get("cash_paise"),
        "cash": format_paise_plain(row.get("cash_paise")),
        "diesel_paise": row.get("diesel_paise"),
        "diesel": format_paise_plain(row.get("diesel_paise")),
        "tc_paise": row.get("tc_paise"),
        "tc": format_paise_plain(row.get("tc_paise")),
        "tds_paise": row.get("tds_paise"),
        "tds": format_paise_plain(row.get("tds_paise")),
        "extra_paise": row.get("extra_paise"),
        "extra": format_paise_plain(row.get("extra_paise")),
        "account_paise": row.get("account_paise"),
        "account": format_paise_plain(row.get("account_paise")),
        "account_marker": row.get("account_marker"),
        "total_advance_paise": row.get("total_advance_paise"),
        "total_advance": format_paise_plain(row.get("total_advance_paise")),
        "payment_date": row.get("payment_date"),
        "remarks": row.get("remarks"),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def validate_entry_payload(payload: EntryPayload) -> dict[str, Any]:
    """Validate an EntryPayload and convert rupee fields to integer paise."""
    errors: dict[str, str] = {}

    serial_no: int | None = None
    if payload.serial_no is not None:
        raw_sno = str(payload.serial_no).strip().lstrip("#")
        if raw_sno != "":
            if not raw_sno.isdigit() or int(raw_sno) < 1:
                errors["serial_no"] = "S.No must be a positive whole number."
            else:
                serial_no = int(raw_sno)

    try:
        entry_date = validate_iso_date(payload.entry_date, "Date")
        if not entry_date:
            errors["entry_date"] = "Date is required."
    except ValueError as exc:
        entry_date = None
        errors["entry_date"] = str(exc)

    vehicle_no = (payload.vehicle_no or "").strip()
    if not vehicle_no:
        errors["vehicle_no"] = "Vehicle No. is required."
    elif len(vehicle_no) > 64:
        errors["vehicle_no"] = "Vehicle No. must be 64 characters or fewer."

    lr_no = _clean_optional_text(payload.lr_no)
    if lr_no and len(lr_no) > 64:
        errors["lr_no"] = "L/R must be 64 characters or fewer."

    party_name = _clean_optional_text(payload.party_name)
    if party_name and len(party_name) > 120:
        errors["party_name"] = "Party Name must be 120 characters or fewer."

    parsed_amounts: dict[str, int | None] = {}
    for req_key, col_key, label in AMOUNT_FIELDS:
        raw_val = getattr(payload, req_key)
        try:
            parsed_amounts[col_key] = parse_rupees_to_paise(raw_val, label)
        except ValueError as exc:
            errors[req_key] = str(exc)

    try:
        account_marker = _normalize_marker(payload.account_marker)
    except ValueError as exc:
        account_marker = None
        errors["account_marker"] = str(exc)

    try:
        payment_date = validate_iso_date(payload.payment_date, "Payment Date")
    except ValueError as exc:
        payment_date = None
        errors["payment_date"] = str(exc)

    remarks = _clean_optional_text(payload.remarks)
    if remarks and len(remarks) > 2000:
        errors["remarks"] = "Remarks must be 2000 characters or fewer."

    if errors:
        raise HTTPException(
            status_code=422,
            detail={"message": "Please correct the highlighted fields.", "fields": errors},
        )

    client_mutation_id = _clean_optional_text(payload.client_mutation_id)
    if client_mutation_id and len(client_mutation_id) > 128:
        client_mutation_id = client_mutation_id[:128]

    return {
        "serial_no": serial_no,
        "client_mutation_id": client_mutation_id,
        "entry_date": entry_date,
        "vehicle_no": vehicle_no,
        "lr_no": lr_no,
        "party_name": party_name,
        "account_marker": account_marker,
        "payment_date": payment_date,
        "remarks": remarks,
        **parsed_amounts,
    }
