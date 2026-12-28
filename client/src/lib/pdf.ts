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
  "Adv Pay Date",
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
 * Generate a styled, print-ready landscape A4 PDF of the Vehicle Register.
 * - Centered Grips Carrier heading with date range below it
 * - Thin orange brand stripe at top, dark slate table header, zebra rows
 * - Bold Vehicle No., softly tinted Total Adv, green Adv Pay Date
 * - Runs 100% in the browser; never stored on the server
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
  const pageHeight = doc.internal.pageSize.getHeight();
  const centerX = pageWidth / 2;

  const rangeLabel =
    fromDate && toDate
      ? `${formatDisplayDate(fromDate)} to ${formatDisplayDate(toDate)}`
      : !fromDate && toDate
        ? `Up to ${formatDisplayDate(toDate)}`
        : fromDate && !toDate
          ? `From ${formatDisplayDate(fromDate)}`
          : "All Entries";

  const drawHeader = () => {
    // Thin Grips Carrier orange accent bar at the very top
    doc.setFillColor(245, 124, 31);
    doc.rect(0, 0, pageWidth, 2, "F");

    // Centered Title
    doc.setFont("helvetica", "bold");
    doc.setFontSize(17);
    doc.setTextColor(17, 24, 39);
    doc.text("Grips Carrier", centerX, 12.5, { align: "center" });

    // Centered Date Range
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(75, 85, 99);
    doc.text(rangeLabel, centerX, 18.2, { align: "center" });

    // Clean divider rule
    doc.setDrawColor(229, 231, 235);
    doc.setLineWidth(0.3);
    doc.line(10, 21.5, pageWidth - 10, 21.5);
  };

  drawHeader();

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
    e.payment_date ? formatDisplayDate(e.payment_date, "") : "",
  ]);

  autoTable(doc, {
    startY: 25,
    head: [HEADERS],
    body,
    theme: "grid",
    margin: { top: 25, left: 10, right: 10, bottom: 14 },
    styles: {
      font: "helvetica",
      fontSize: 7.8,
      cellPadding: { top: 2.2, right: 2, bottom: 2.2, left: 2 },
      textColor: [31, 41, 55],
      lineColor: [229, 231, 235],
      lineWidth: 0.15,
      valign: "middle",
    },
    headStyles: {
      fillColor: [243, 244, 246],
      textColor: [17, 24, 39],
      fontStyle: "bold",
      fontSize: 7.8,
      cellPadding: { top: 2.8, right: 2, bottom: 2.8, left: 2 },
      lineColor: [209, 213, 219],
      lineWidth: 0.2,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { halign: "center", cellWidth: 14, textColor: [75, 85, 99] }, // S.No
      1: { halign: "center", cellWidth: 21 }, // Date
      2: { halign: "left", cellWidth: 32, fontStyle: "bold", textColor: [17, 24, 39] }, // Vehicle No.
      3: { halign: "right", cellWidth: 18 }, // Rate
      4: { halign: "center", cellWidth: 20 }, // L/R
      5: { halign: "right", cellWidth: 20 }, // Cash
      6: { halign: "right", cellWidth: 21 }, // Diesel
      7: { halign: "right", cellWidth: 17 }, // TC
      8: { halign: "right", cellWidth: 17 }, // TDS
      9: { halign: "right", cellWidth: 17 }, // Extra
      10: { halign: "right", cellWidth: 23 }, // A/C
      11: {
        halign: "right",
        cellWidth: 28,
        fontStyle: "bold",
        textColor: [17, 24, 39],
        fillColor: [255, 247, 237],
      }, // Total Adv
      12: { halign: "center", cellWidth: "auto" }, // Adv Pay Date
    },
    didParseCell(data) {
      if (data.section === "head") {
        const colIdx = data.column.index;
        if (colIdx === 0 || colIdx === 1 || colIdx === 4 || colIdx === 12) {
          data.cell.styles.halign = "center";
        } else if (colIdx === 2) {
          data.cell.styles.halign = "left";
        } else {
          data.cell.styles.halign = "right";
        }
      }
      if (data.section === "body" && data.column.index === 12 && data.cell.raw) {
        data.cell.styles.textColor = [4, 120, 87];
        data.cell.styles.fontStyle = "bold";
      }
    },
    didDrawPage() {
      drawHeader();

      // Subtle footer divider & labels
      doc.setDrawColor(229, 231, 235);
      doc.setLineWidth(0.25);
      doc.line(10, pageHeight - 10, pageWidth - 10, pageHeight - 10);

      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(107, 114, 128);
      doc.text("Grips Carrier", 10, pageHeight - 5.5);
      doc.text(
        `Page ${doc.getCurrentPageInfo().pageNumber} of ${doc.getNumberOfPages()}`,
        pageWidth - 10,
        pageHeight - 5.5,
        { align: "right" }
      );
    },
  });

  const filename = buildPdfFilename(entries, fromDate, toDate);
  doc.save(filename);
  return { filename };
}
