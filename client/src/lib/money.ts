/**
 * Exact integer-based rupee/paise formatting helpers.
 * Never uses floating-point arithmetic to avoid rounding drift.
 */

function formatIndianInteger(digits: string): string {
  const clean = digits.replace(/^0+(?=\d)/, "") || "0";
  if (clean.length <= 3) return clean;
  const lastThree = clean.slice(-3);
  const rest = clean.slice(0, -3);
  const grouped = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${grouped},${lastThree}`;
}

/**
 * Format integer paise as Indian rupee display string, e.g.:
 *   null    -> ""
 *   0       -> "₹0"
 *   175000  -> "₹1,750"
 *   125075  -> "₹1,250.75"
 */
export function formatRupees(paise: number | null | undefined, emptyLabel = "—"): string {
  if (paise === null || paise === undefined) return emptyLabel;
  const isNeg = paise < 0;
  const abs = Math.abs(Math.trunc(paise));
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  const intPart = formatIndianInteger(String(rupees));
  const prefix = isNeg ? "-₹" : "₹";
  if (rem === 0) return `${prefix}${intPart}`;
  return `${prefix}${intPart}.${String(rem).padStart(2, "0")}`;
}

/**
 * Format integer paise as plain editable input string (no symbol or commas).
 */
export function paiseToInput(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return "";
  const isNeg = paise < 0;
  const abs = Math.abs(Math.trunc(paise));
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  const prefix = isNeg ? "-" : "";
  if (rem === 0) return `${prefix}${rupees}`;
  return `${prefix}${rupees}.${String(rem).padStart(2, "0")}`;
}

/**
 * Convert integer paise to exact ExcelJS numeric value using string decimal repr.
 * Preserves null as null and 0 as 0.
 */
export function paiseToExcelNumber(paise: number | null | undefined): number | null {
  if (paise === null || paise === undefined) return null;
  if (paise === 0) return 0;
  const plain = paiseToInput(paise);
  return Number(plain);
}

/**
 * Client-side pre-validation matching server paise parsing rules.
 */
export function validateAmountInput(raw: string, label: string): string | null {
  const cleaned = raw.replace(/₹/g, "").replace(/,/g, "").replace(/^INR/i, "").trim();
  if (cleaned === "") return null;
  if (cleaned.startsWith("-")) return `${label} cannot be negative.`;
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) {
    return `${label} must be a non-negative amount with up to 2 decimal places.`;
  }
  return null;
}
