"""Date and timestamp helpers using ISO calendar dates and UTC audit times."""

from __future__ import annotations

import datetime as dt
import re

_ISO_DATE_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")
_IST_OFFSET = dt.timedelta(hours=5, minutes=30)


def validate_iso_date(value: str | None, field_label: str = "Date") -> str | None:
    """Validate an ISO YYYY-MM-DD calendar date string."""
    if value is None:
        return None
    text = str(value).strip()
    if text == "":
        return None
    match = _ISO_DATE_RE.match(text)
    if not match:
        raise ValueError(f"{field_label} must use YYYY-MM-DD format.")
    year, month, day = int(match.group(1)), int(match.group(2)), int(match.group(3))
    try:
        dt.date(year, month, day)
    except ValueError as exc:
        raise ValueError(f"{field_label} is not a valid calendar date.") from exc
    return text


def utc_now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 format."""
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def today_kolkata_iso() -> str:
    """Return today's calendar date in Asia/Kolkata (UTC+05:30)."""
    ist_now = dt.datetime.now(dt.timezone.utc) + _IST_OFFSET
    return ist_now.date().isoformat()
