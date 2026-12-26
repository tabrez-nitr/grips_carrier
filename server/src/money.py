"""Exact integer-based rupee/paise conversion utilities.

Never uses floating-point arithmetic so decimal inputs like 1,250.75
survive save, reload, and Excel export with exact precision.
"""

from __future__ import annotations

import re
from typing import Any

# Matches non-negative rupees with optional 1 or 2 decimal places
_AMOUNT_RE = re.compile(r"^\d+(?:\.\d{1,2})?$")
# Maximum safe integer value for JS Number (9,007,199,254,740,991 paise)
_MAX_PAISE = 900_000_000_000_000


def parse_rupees_to_paise(value: Any, field_label: str = "Amount") -> int | None:
    """Parse user-entered rupees into integer paise.

    - None or blank/whitespace string -> None (SQL NULL, meaning unknown)
    - "0", "0.0", "0.00" -> 0 (explicit NIL)
    - "1,250.75" or "₹1,250.75" -> 125075
    Raises ValueError on negative values, >2 decimal places, or non-numeric input.
    """
    if value is None:
        return None

    if isinstance(value, bool):
        raise ValueError(f"{field_label} must be a valid amount.")

    if isinstance(value, int):
        if value < 0:
            raise ValueError(f"{field_label} cannot be negative.")
        paise = value * 100
        if paise > _MAX_PAISE:
            raise ValueError(f"{field_label} is too large.")
        return paise

    if isinstance(value, float):
        # Reject floats by formatting? Better to insist on string input from clients;
        # still handle gracefully without precision loss by checking exact decimal repr.
        text = f"{value:.10f}".rstrip("0").rstrip(".")
        if text == "":
            text = "0"
    else:
        text = str(value)

    cleaned = text.strip()
    if cleaned == "":
        return None

    # Remove rupee symbol, currency code prefix, and grouping commas
    cleaned = cleaned.replace("₹", "").replace(",", "").strip()
    if cleaned.upper().startswith("INR"):
        cleaned = cleaned[3:].strip()
    if cleaned.startswith("+"):
        cleaned = cleaned[1:].strip()

    if cleaned == "":
        return None

    if cleaned.startswith("-"):
        raise ValueError(f"{field_label} cannot be negative.")

    if not _AMOUNT_RE.match(cleaned):
        raise ValueError(
            f"{field_label} must be a non-negative number with up to 2 decimal places."
        )

    if "." in cleaned:
        rupees_str, frac_str = cleaned.split(".", 1)
        paise_str = frac_str.ljust(2, "0")
    else:
        rupees_str = cleaned
        paise_str = "00"

    paise = int(rupees_str) * 100 + int(paise_str)
    if paise > _MAX_PAISE:
        raise ValueError(f"{field_label} is too large.")
    return paise


def format_paise_plain(paise: int | None) -> str | None:
    """Format integer paise as a plain decimal string (no commas, no symbol).

    Examples:
        None   -> None
        0      -> "0"
        175000 -> "1750"
        125075 -> "1250.75"
        125050 -> "1250.50"
    """
    if paise is None:
        return None
    if paise < 0:
        sign = "-"
        abs_paise = -paise
    else:
        sign = ""
        abs_paise = paise

    rupees, rem = divmod(abs_paise, 100)
    if rem == 0:
        return f"{sign}{rupees}"
    return f"{sign}{rupees}.{rem:02d}"
