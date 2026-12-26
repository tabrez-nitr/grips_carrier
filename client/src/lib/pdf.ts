import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { formatDisplayDate, formatFilenameDate } from "./dates";
import { paiseToInput } from "./money";
import type { VehicleEntry } from "./types";

const HEADERS = [
  "S.No",
  "Date",
  "Vehicle No.",
  "Rate",
  "L/R",
  "Cash",
  "Diesel",
  "TC",
  "TDS",
  "Extra",
  "A/C",
  "Total Adv",
  "Party",
  "Pay Date",
  "Remarks",
];

function formatPdfAmount(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return "";
  if (paise === 0) return "0";
  const plain = paiseToInput(paise);
  const [intPart, fracPart] = plain.split(".");
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fracPart ? `${grouped}.${fracPart}` : grouped;
}

export function buildPdfFilename(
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
    return "Transport_Register_All_Entries.pdf";
  }

  return `Transport_Register_${formatFilenameDate(start)}_to_${formatFilenameDate(end)}.pdf`;
}

/**
 * Generate a clean landscape A4 PDF of the filtered Vehicle Register entries.
 * Never stores files on the server; runs entirely in the browser.
 */
export function generateTransportPdf(
  entries: VehicleEntry[],
  fromDate: string,
  toDate: string
): { filename: string } {
  const doc = new jsPDF({
    orientation: "landscape",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const centerX = pageWidth / 2;

  // Centered title & date range
  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.setTextColor(17, 24, 39);
  doc.text("Grips Carrier", centerX, 13, { align: "center" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(75, 85, 99);

  const rangeLabel =
    fromDate && toDate
      ? `${formatDisplayDate(fromDate)} to ${formatDisplayDate(toDate)}`
      : !fromDate && toDate
        ? `Up to ${formatDisplayDate(toDate)}`
        : fromDate && !toDate
          ? `From ${formatDisplayDate(fromDate)}`
          : "All Entries";

  doc.text(rangeLabel, centerX, 19, { align: "center" });

  const body = entries.map((e) => [
    String(e.serial_no),
    formatDisplayDate(e.entry_date, ""),
    e.vehicle_no,
    formatPdfAmount(e.rate_paise),
    e.lr_no ?? "",
    formatPdfAmount(e.cash_paise),
    formatPdfAmount(e.diesel_paise),
    formatPdfAmount(e.tc_paise),
    formatPdfAmount(e.tds_paise),
    formatPdfAmount(e.extra_paise),
    formatPdfAmount(e.account_paise),
    formatPdfAmount(e.total_advance_paise),
    e.party_name ?? "",
    e.payment_date ? formatDisplayDate(e.payment_date, "") : "",
    e.remarks ?? "",
  ]);

  autoTable(doc, {
    startY: 23,
    head: [HEADERS],
    body,
    theme: "grid",
    margin: { left: 10, right: 10, bottom: 14 },
    styles: {
      font: "helvetica",
      fontSize: 7.2,
      cellPadding: 1.6,
      textColor: [26, 29, 32],
      lineColor: [209, 213, 219],
      lineWidth: 0.15,
      valign: "middle",
    },
    headStyles: {
      fillColor: [243, 244, 246],
      textColor: [17, 24, 39],
      fontStyle: "bold",
      halign: "left",
      lineColor: [156, 163, 175],
      lineWidth: 0.2,
    },
    columnStyles: {
      0: { halign: "right", cellWidth: 10 }, // S.No
      1: { cellWidth: 17 }, // Date
      2: { cellWidth: 23 }, // Vehicle No.
      3: { halign: "right", cellWidth: 14 }, // Rate
      4: { cellWidth: 16 }, // L/R
      5: { halign: "right", cellWidth: 15 }, // Cash
      6: { halign: "right", cellWidth: 16 }, // Diesel
      7: { halign: "right", cellWidth: 13 }, // TC
      8: { halign: "right", cellWidth: 13 }, // TDS
      9: { halign: "right", cellWidth: 13 }, // Extra
      10: { halign: "right", cellWidth: 17 }, // A/C
      11: { halign: "right", cellWidth: 19 }, // Total Adv
      12: { cellWidth: 22 }, // Party
      13: { cellWidth: 17 }, // Pay Date
      14: { cellWidth: "auto" }, // Remarks
    },
    didParseCell(data) {
      if (data.section === "body" && data.column.index === 10) {
        const entry = entries[data.row.index];
        if (entry?.account_marker === "green") {
          data.cell.styles.fillColor = [198, 239, 206];
        } else if (entry?.account_marker === "yellow") {
          data.cell.styles.fillColor = [255, 235, 156];
        }
      }
    },
    didDrawPage() {
      const pageCount = doc.getNumberOfPages();
      const pageHeight = doc.internal.pageSize.getHeight();
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(107, 114, 128);
      doc.text(
        `Grips Carrier — Generated ${new Date().toLocaleDateString("en-IN")}`,
        10,
        pageHeight - 6
      );
      doc.text(
        `Page ${doc.getCurrentPageInfo().pageNumber} of ${pageCount}`,
        pageWidth - 10,
        pageHeight - 6,
        { align: "right" }
      );
    },
  });

  const filename = buildPdfFilename(entries, fromDate, toDate);
  doc.save(filename);
  return { filename };
}
