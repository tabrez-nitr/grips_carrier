import ExcelJS from "exceljs";
import { formatFilenameDate, isoToUtcDate } from "./dates";
import { paiseToExcelNumber } from "./money";
import type { VehicleEntry } from "./types";

const COLUMN_DEFS: Array<{
  header: string;
  width: number;
}> = [
  { header: "S.No", width: 8 },
  { header: "Date", width: 13 },
  { header: "Vehicle No.", width: 16 },
  { header: "Rate", width: 12 },
  { header: "L/R", width: 13 },
  { header: "Cash", width: 13 },
  { header: "Diesel", width: 13 },
  { header: "TC", width: 11 },
  { header: "TDS", width: 11 },
  { header: "Extra", width: 11 },
  { header: "A/C (Account)", width: 15 },
  { header: "Total Advance", width: 15 },
  { header: "Party Name", width: 18 },
  { header: "Payment Date", width: 14 },
  { header: "Remarks", width: 28 },
];

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: "thin", color: { argb: "FFD1D5DB" } },
  left: { style: "thin", color: { argb: "FFD1D5DB" } },
  bottom: { style: "thin", color: { argb: "FFD1D5DB" } },
  right: { style: "thin", color: { argb: "FFD1D5DB" } },
};

const HEADER_FILL: ExcelJS.Fill = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFF3F4F6" },
};

const MARKER_FILLS: Record<"green" | "yellow", ExcelJS.Fill> = {
  green: {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFC6EFCE" },
  },
  yellow: {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFFFEB9C" },
  },
};

function sanitizeLiteralText(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  return String(value);
}

export function buildExportFilename(
  entries: VehicleEntry[],
  fromDate: string,
  toDate: string
): string {
  let start = fromDate;
  let end = toDate;

  if (!start || !end) {
    const dates = entries.map((e) => e.entry_date).filter(Boolean).sort();
    if (!start && dates.length > 0) start = dates[0];
    if (!end && dates.length > 0) end = dates[dates.length - 1];
  }

  if (!start && end) start = end;
  if (!end && start) end = start;
  if (!start && !end) {
    return "Transport_Register_All_Entries.xlsx";
  }

  return `Transport_Register_${formatFilenameDate(start)}_to_${formatFilenameDate(end)}.xlsx`;
}

/**
 * Generate a real .xlsx workbook in the browser with ExcelJS.
 * - Exact column order matching the transport register specification
 * - Real Excel dates and numeric amounts (no formulas)
 * - Literal text preserved (including values starting with '=' and leading zeros)
 * - Blanks remain blank, explicit zeros remain numeric 0
 * - Green / yellow marker applied as cell fill on A/C (Account) cell
 */
export async function generateTransportExcel(
  entries: VehicleEntry[],
  fromDate: string,
  toDate: string
): Promise<{ blob: Blob; filename: string }> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Transport Register";
  workbook.created = new Date();

  const sheet = workbook.addWorksheet("Transport Register", {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  // Define columns with exact headers and readable widths
  sheet.columns = COLUMN_DEFS.map((col) => ({
    header: col.header,
    width: col.width,
  }));

  // Style header row
  const headerRow = sheet.getRow(1);
  headerRow.height = 24;
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FF1A1D20" }, size: 10 };
    cell.fill = HEADER_FILL;
    cell.border = {
      top: { style: "thin", color: { argb: "FF9CA3AF" } },
      left: { style: "thin", color: { argb: "FFD1D5DB" } },
      bottom: { style: "medium", color: { argb: "FF6B7280" } },
      right: { style: "thin", color: { argb: "FFD1D5DB" } },
    };
    cell.alignment = { vertical: "middle", horizontal: "left", wrapText: false };
  });

  // Add data rows (one row per record, in the exact displayed sort order)
  for (const entry of entries) {
    const row = sheet.addRow([
      entry.serial_no,
      isoToUtcDate(entry.entry_date),
      sanitizeLiteralText(entry.vehicle_no),
      paiseToExcelNumber(entry.rate_paise),
      sanitizeLiteralText(entry.lr_no),
      paiseToExcelNumber(entry.cash_paise),
      paiseToExcelNumber(entry.diesel_paise),
      paiseToExcelNumber(entry.tc_paise),
      paiseToExcelNumber(entry.tds_paise),
      paiseToExcelNumber(entry.extra_paise),
      paiseToExcelNumber(entry.account_paise),
      paiseToExcelNumber(entry.total_advance_paise),
      sanitizeLiteralText(entry.party_name),
      entry.payment_date ? isoToUtcDate(entry.payment_date) : null,
      sanitizeLiteralText(entry.remarks),
    ]);

    row.height = 20;

    for (let colIdx = 1; colIdx <= 15; colIdx++) {
      const cell = row.getCell(colIdx);
      cell.border = THIN_BORDER;
      cell.font = { color: { argb: "FF1A1D20" }, size: 10 };
      cell.alignment = { vertical: "middle", horizontal: "left" };

      if (colIdx === 1) {
        // S.No integer
        cell.numFmt = "0";
        cell.alignment = { vertical: "middle", horizontal: "right" };
      } else if (colIdx === 2 || colIdx === 14) {
        // Real Excel date cells
        if (cell.value instanceof Date) {
          cell.numFmt = "dd/mm/yyyy";
        }
      } else if (colIdx === 3 || colIdx === 5 || colIdx === 13 || colIdx === 15) {
        // Force literal text storage (prevents leading zero stripping & formula interpretation)
        if (cell.value !== null && cell.value !== undefined) {
          const textValue = String(cell.value);
          cell.value = { richText: [{ text: textValue }] };
          cell.numFmt = "@";
        }
        if (colIdx === 15) {
          cell.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
        }
      } else {
        // Numeric monetary columns: Rate, Cash, Diesel, TC, TDS, Extra, A/C, Total Advance
        cell.alignment = { vertical: "middle", horizontal: "right" };
        if (typeof cell.value === "number") {
          const isInteger = Number.isInteger(cell.value);
          cell.numFmt = isInteger ? "#,##0" : "#,##0.00";
        }
      }
    }

    // Apply green/yellow marker fill independently of the A/C amount value
    if (entry.account_marker === "green" || entry.account_marker === "yellow") {
      const acCell = row.getCell(11);
      acCell.fill = MARKER_FILLS[entry.account_marker];
    }
  }

  // Enable AutoFilter on the header row across all 15 columns
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: Math.max(1, entries.length + 1), column: 15 },
  };

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const filename = buildExportFilename(entries, fromDate, toDate);
  return { blob, filename };
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
