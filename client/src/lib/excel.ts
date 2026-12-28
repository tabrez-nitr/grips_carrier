import ExcelJS from "exceljs";
import { formatDisplayDate, formatFilenameDate, isoToUtcDate } from "./dates";
import { paiseToExcelNumber } from "./money";
import type { VehicleEntry } from "./types";

const COLUMN_DEFS: Array<{
  header: string;
  width: number;
  align: "left" | "right" | "center";
}> = [
  { header: "S.No", width: 8, align: "center" },
  { header: "Date", width: 13, align: "center" },
  { header: "Vehicle No.", width: 18, align: "left" },
  { header: "Rate", width: 12, align: "right" },
  { header: "L/R", width: 13, align: "center" },
  { header: "Cash", width: 13, align: "right" },
  { header: "Diesel", width: 13, align: "right" },
  { header: "TC", width: 11, align: "right" },
  { header: "TDS", width: 11, align: "right" },
  { header: "Extra", width: 11, align: "right" },
  { header: "A/C (Account)", width: 15, align: "right" },
  { header: "Total Advance", width: 16, align: "right" },
  { header: "Advance Pay Date", width: 17, align: "center" },
];

const DATA_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: "thin", color: { argb: "FFE5E7EB" } },
  left: { style: "thin", color: { argb: "FFE5E7EB" } },
  bottom: { style: "thin", color: { argb: "FFE5E7EB" } },
  right: { style: "thin", color: { argb: "FFE5E7EB" } },
};

const HEADER_FILL: ExcelJS.Fill = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFF3F4F6" },
};

const ZEBRA_FILL: ExcelJS.Fill = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFF8FAFC" },
};

const TOTAL_ADV_FILL: ExcelJS.Fill = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFF3F4F6" },
};

function sanitizeLiteralText(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  return String(value);
}

function buildRangeLabel(fromDate: string, toDate: string): string {
  if (fromDate && toDate) {
    return `${formatDisplayDate(fromDate)} to ${formatDisplayDate(toDate)}`;
  }
  if (!fromDate && toDate) {
    return `Up to ${formatDisplayDate(toDate)}`;
  }
  if (fromDate && !toDate) {
    return `From ${formatDisplayDate(fromDate)}`;
  }
  return "All Entries";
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
 * Generate a styled, print-ready .xlsx workbook in the browser with ExcelJS.
 * - Centered Grips Carrier title banner & date range
 * - Dark slate header row with frozen panes and AutoFilter
 * - Alternating zebra rows, bold Vehicle No., subtly highlighted Total Advance
 * - Real Excel dates and numeric amounts (no formulas)
 * - Literal text preserved (including leading zeros in L/R)
 * - Blanks remain blank, explicit zeros remain numeric 0
 */
export async function generateTransportExcel(
  entries: VehicleEntry[],
  fromDate: string,
  toDate: string
): Promise<{ blob: Blob; filename: string }> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Grips Carrier";
  workbook.created = new Date();

  const lastColIndex = COLUMN_DEFS.length; // 13 (M)
  const sheet = workbook.addWorksheet("Transport Register", {
    views: [{ state: "frozen", ySplit: 4, showGridLines: true }],
    pageSetup: {
      orientation: "landscape",
      paperSize: 9, // A4
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: "1:4",
      margins: {
        left: 0.3,
        right: 0.3,
        top: 0.4,
        bottom: 0.4,
        header: 0.2,
        footer: 0.2,
      },
    },
  });

  // Set column widths explicitly without adding an automatic header row at row 1
  sheet.columns = COLUMN_DEFS.map((col) => ({
    width: col.width,
  }));

  // Row 1: Centered Brand Title
  sheet.mergeCells(1, 1, 1, lastColIndex);
  const titleCell = sheet.getCell(1, 1);
  titleCell.value = "Grips Carrier";
  titleCell.font = { name: "Calibri", size: 16, bold: true, color: { argb: "FF111827" } };
  titleCell.alignment = { vertical: "middle", horizontal: "center" };
  sheet.getRow(1).height = 28;

  // Row 2: Centered Date Range with thin orange bottom accent rule
  sheet.mergeCells(2, 1, 2, lastColIndex);
  const subtitleCell = sheet.getCell(2, 1);
  subtitleCell.value = buildRangeLabel(fromDate, toDate);
  subtitleCell.font = { name: "Calibri", size: 10, color: { argb: "FF4B5563" } };
  subtitleCell.alignment = { vertical: "middle", horizontal: "center" };
  sheet.getRow(2).height = 18;
  for (let c = 1; c <= lastColIndex; c++) {
    sheet.getCell(2, c).border = {
      bottom: { style: "thin", color: { argb: "FFD1D5DB" } },
    };
  }

  // Row 3: Compact visual spacer
  sheet.getRow(3).height = 8;

  // Row 4: Styled Table Header
  const headerRow = sheet.getRow(4);
  headerRow.height = 26;
  COLUMN_DEFS.forEach((col, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = col.header;
    cell.font = { name: "Calibri", bold: true, color: { argb: "FF111827" }, size: 10 };
    cell.fill = HEADER_FILL;
    cell.border = {
      top: { style: "thin", color: { argb: "FFD1D5DB" } },
      left: { style: "thin", color: { argb: "FFE5E7EB" } },
      bottom: { style: "medium", color: { argb: "FF9CA3AF" } },
      right: { style: "thin", color: { argb: "FFE5E7EB" } },
    };
    cell.alignment = { vertical: "middle", horizontal: col.align };
  });

  // Data rows starting at Row 5
  entries.forEach((entry, rowIdx) => {
    const isEven = rowIdx % 2 === 1;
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
      entry.payment_date ? isoToUtcDate(entry.payment_date) : null,
    ]);

    row.height = 21;

    for (let colIdx = 1; colIdx <= lastColIndex; colIdx++) {
      const colDef = COLUMN_DEFS[colIdx - 1];
      const cell = row.getCell(colIdx);
      cell.border = DATA_BORDER;
      cell.font = { name: "Calibri", color: { argb: "FF1F2937" }, size: 10 };
      cell.alignment = { vertical: "middle", horizontal: colDef.align };

      if (isEven) {
        cell.fill = ZEBRA_FILL;
      }

      if (colIdx === 1) {
        cell.numFmt = "0";
        cell.font = { name: "Calibri", color: { argb: "FF4B5563" }, size: 10 };
      } else if (colIdx === 2 || colIdx === 13) {
        if (cell.value instanceof Date) {
          cell.numFmt = "dd/mm/yyyy";
          if (colIdx === 13) {
            cell.font = {
              name: "Calibri",
              color: { argb: "FF047857" },
              size: 10,
              bold: true,
            };
          }
        }
      } else if (colIdx === 3 || colIdx === 5) {
        if (cell.value !== null && cell.value !== undefined) {
          cell.value = { richText: [{ text: String(cell.value) }] };
          cell.numFmt = "@";
        }
        if (colIdx === 3) {
          cell.font = {
            name: "Calibri",
            color: { argb: "FF111827" },
            size: 10,
            bold: true,
          };
        }
      } else {
        if (typeof cell.value === "number") {
          const isInteger = Number.isInteger(cell.value);
          cell.numFmt = isInteger ? "#,##0" : "#,##0.00";
        }
        if (colIdx === 12) {
          cell.fill = TOTAL_ADV_FILL;
          cell.font = {
            name: "Calibri",
            color: { argb: "FF111827" },
            size: 10,
            bold: true,
          };
        }
      }
    }
  });

  // Subtle print footer
  sheet.headerFooter.oddFooter = "&LGrips Carrier&RPage &P of &N";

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
