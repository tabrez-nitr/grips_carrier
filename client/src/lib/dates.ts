/**
 * Calendar date helpers (DD/MM/YYYY display, ISO YYYY-MM-DD storage, Asia/Kolkata today).
 */

export function todayKolkataISO(): string {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(now); // YYYY-MM-DD
}

export function formatDisplayDate(iso: string | null | undefined, emptyLabel = "—"): string {
  if (!iso) return emptyLabel;
  const parts = iso.split("-");
  if (parts.length !== 3) return iso;
  const [y, m, d] = parts;
  return `${d}/${m}/${y}`;
}

export function formatFilenameDate(iso: string): string {
  const parts = iso.split("-");
  if (parts.length !== 3) return iso;
  const [y, m, d] = parts;
  return `${d}-${m}-${y}`;
}

export function isoToUtcDate(iso: string): Date | null {
  const parts = iso.split("-");
  if (parts.length !== 3) return null;
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  if (!y || !m || !d) return null;
  return new Date(Date.UTC(y, m - 1, d));
}

export function addDaysISO(iso: string, deltaDays: number): string {
  const date = isoToUtcDate(iso);
  if (!date) return iso;
  date.setUTCDate(date.getUTCDate() + deltaDays);
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getMonthStartISO(iso: string): string {
  const parts = iso.split("-");
  if (parts.length !== 3) return iso;
  return `${parts[0]}-${parts[1]}-01`;
}

export function getPrevMonthRange(todayIso: string): { from: string; to: string } {
  const date = isoToUtcDate(todayIso) ?? new Date();
  const firstOfThisMonth = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  const lastOfPrevMonth = new Date(firstOfThisMonth.getTime() - 86400000);
  const firstOfPrevMonth = new Date(
    Date.UTC(lastOfPrevMonth.getUTCFullYear(), lastOfPrevMonth.getUTCMonth(), 1)
  );
  const fmt = (d: Date) =>
    `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(
      d.getUTCDate()
    ).padStart(2, "0")}`;
  return { from: fmt(firstOfPrevMonth), to: fmt(lastOfPrevMonth) };
}
