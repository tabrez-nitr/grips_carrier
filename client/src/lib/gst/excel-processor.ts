import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import type {
  ExcelProcessSummary,
  MatchRowResult,
  ParsedInvoiceTax,
  ReverifyReport,
} from './types';

interface ColumnMap {
  headerRow: number;
  invoiceNoCol: number;
  partyCol: number;
  taxableCol: number;
  cgstCol: number;
  sgstCol: number;
  ugstCol: number;
  igstCol: number;
}

function colNumberToLetters(col: number): string {
  let letters = '';
  let n = col;
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function cellToString(val: ExcelJS.CellValue): string {
  if (val == null) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === 'object') {
    if ('result' in val && val.result != null) return String(val.result).trim();
    if ('text' in val && typeof val.text === 'string') return val.text.trim();
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((r) => r.text).join('').trim();
    }
  }
  return '';
}

function cellToNumber(val: ExcelJS.CellValue): number {
  if (typeof val === 'number') return val;
  if (val && typeof val === 'object' && 'result' in val) {
    const res = Number(val.result);
    return Number.isFinite(res) ? res : 0;
  }
  const str = cellToString(val).replace(/,/g, '');
  const parsed = Number.parseFloat(str);
  return Number.isFinite(parsed) ? parsed : 0;
}

function detectColumns(worksheet: ExcelJS.Worksheet): ColumnMap {
  const maxScan = Math.min(15, worksheet.rowCount);
  for (let r = 1; r <= maxScan; r++) {
    const row = worksheet.getRow(r);
    const headers: Record<string, number> = {};

    row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      const text = cellToString(cell.value).toUpperCase().replace(/\s+/g, ' ');
      headers[text] = colNumber;
    });

    const invoiceNoCol =
      headers['INVOICE/BILL NO'] ??
      headers['INVOICE NO'] ??
      headers['BILL INVOICE NO'] ??
      headers['BILL NO'];

    const cgstCol = headers['CGST'];
    const sgstCol = headers['SGST'];
    const igstCol = headers['IGST'];

    if (invoiceNoCol && cgstCol && sgstCol && igstCol) {
      return {
        headerRow: r,
        invoiceNoCol,
        partyCol: headers['PARTY/COMPANY NAME'] ?? headers['PARTY NAME'] ?? 3,
        taxableCol: headers['TAXABLE AMOUNT'] ?? headers['TAXABLE VALUE'] ?? 8,
        cgstCol,
        sgstCol,
        ugstCol: headers['UGST'] ?? headers['UTGST'] ?? sgstCol + 1,
        igstCol,
      };
    }
  }

  throw new Error(
    'Could not find header row with INVOICE/BILL NO, CGST, SGST, and IGST columns.'
  );
}

/**
 * Patches numeric cell values directly in the original worksheet XML
 * so that all original fonts, styles, colors, and merged cells remain 100% untouched.
 */
function patchWorksheetXmlCells(
  xml: string,
  updates: Array<{ ref: string; row: number; value: number }>
): string {
  let result = xml;

  for (const { ref, row, value } of updates) {
    // Match either self-closing <c r="I4" .../> or full <c r="I4" ...>...</c>
    const cellRegex = new RegExp(
      `<c\\b([^>]*\\br="${ref}"[^>]*)(?:\\/>|>([\\s\\S]*?)<\\/c>)`
    );

    if (cellRegex.test(result)) {
      result = result.replace(cellRegex, (_full, rawAttrs: string) => {
        // Ensure numeric cell type (strip t="s" / t="str" / t="inlineStr" if any)
        const attrs = rawAttrs.replace(/\s+t="[^"]*"/g, '');
        return `<c${attrs}><v>${value}</v></c>`;
      });
    } else {
      // Cell didn't exist in XML yet: insert inside <row r="row" ...>...</row>
      const rowRegex = new RegExp(`(<row\\b[^>]*\\br="${row}"[^>]*>)([\\s\\S]*?)(<\\/row>)`);
      result = result.replace(
        rowRegex,
        (_full, openTag: string, inner: string, closeTag: string) =>
          `${openTag}${inner}<c r="${ref}"><v>${value}</v></c>${closeTag}`
      );
    }
  }

  return result;
}

async function resolveFirstSheetPath(zip: JSZip): Promise<string> {
  const candidates = Object.keys(zip.files)
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
    .sort();
  if (candidates.length === 0) {
    throw new Error('Could not find worksheet XML inside Excel archive.');
  }
  return candidates[0];
}

/**
 * Finds gaps in sequential invoice numbers in Excel
 * (e.g. GC/26-27/724 followed by GC/26-27/726 -> reports GC/26-27/725).
 */
function findMissingSequenceInvoices(invoiceNos: string[]): string[] {
  const byPrefix = new Map<string, Set<number>>();

  for (const inv of invoiceNos) {
    const match = inv.trim().toUpperCase().match(/^(.*?)(\d+)$/);
    if (!match) continue;
    const prefix = match[1];
    const num = Number.parseInt(match[2], 10);
    if (!Number.isFinite(num)) continue;

    if (!byPrefix.has(prefix)) byPrefix.set(prefix, new Set());
    byPrefix.get(prefix)!.add(num);
  }

  const missing: string[] = [];
  for (const [prefix, nums] of byPrefix.entries()) {
    if (nums.size < 2) continue;
    const sorted = Array.from(nums).sort((a, b) => a - b);
    const min = sorted[0];
    const max = sorted[sorted.length - 1];
    // Guard against accidental huge gaps from typos
    if (max - min > 1000) continue;

    for (let n = min + 1; n < max; n++) {
      if (!nums.has(n)) {
        missing.push(`${prefix}${n}`);
      }
    }
  }

  return missing;
}

function toArrayBuffer(input: ArrayBuffer | Uint8Array): ArrayBuffer {
  if (input instanceof ArrayBuffer) return input;
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);
  return copy.buffer;
}

/**
 * Extracts the list of normalized INVOICE/BILL NO values from an uploaded Excel file
 * so the client can filter Drive PDFs before downloading them.
 */
export async function extractExcelInvoiceNumbers(
  excelBuffer: ArrayBuffer | Uint8Array
): Promise<string[]> {
  const workbook = new ExcelJS.Workbook();
  const ab = toArrayBuffer(excelBuffer);
  await workbook.xlsx.load(ab);

  const worksheet = workbook.worksheets[0];
  if (!worksheet) return [];

  const cols = detectColumns(worksheet);
  const invoiceNos: string[] = [];

  for (let r = cols.headerRow + 1; r <= worksheet.rowCount; r++) {
    const row = worksheet.getRow(r);
    const firstCellText = cellToString(row.getCell(1).value).toUpperCase();
    const invoiceNo = cellToString(row.getCell(cols.invoiceNoCol).value)
      .trim()
      .toUpperCase();

    if (firstCellText === 'TOTAL' || invoiceNo === 'TOTAL') continue;
    if (invoiceNo) invoiceNos.push(invoiceNo);
  }

  return invoiceNos;
}

/**
 * Matches parsed PDF tax records against an uploaded Excel workbook,
 * patches CGST/SGST/UGST/IGST and TOTAL row values directly in the original XML
 * (preserving 100% of original fonts, fills, borders, and merged cells).
 */
export async function fillExcelWithInvoices(
  excelBuffer: ArrayBuffer | Uint8Array,
  invoices: ParsedInvoiceTax[]
): Promise<{
  updatedBuffer: ArrayBuffer;
  summary: ExcelProcessSummary;
}> {
  const workbook = new ExcelJS.Workbook();
  const ab = toArrayBuffer(excelBuffer);
  await workbook.xlsx.load(ab);

  const worksheet = workbook.worksheets[0];
  if (!worksheet) {
    throw new Error('The uploaded Excel file has no worksheets.');
  }

  const cols = detectColumns(worksheet);

  // Index valid PDFs by normalized invoice number
  const invoiceMap = new Map<string, ParsedInvoiceTax>();
  const parseErrors: Array<{ fileName: string; error: string }> = [];

  for (const inv of invoices) {
    if (inv.error || !inv.invoiceNo) {
      parseErrors.push({
        fileName: inv.fileName,
        error: inv.error ?? 'Missing invoice number',
      });
      continue;
    }
    invoiceMap.set(inv.invoiceNo.trim().toUpperCase(), inv);
  }

  const usedInvoiceNos = new Set<string>();
  const excelInvoiceNos: string[] = [];
  const rows: MatchRowResult[] = [];
  const cellUpdates: Array<{ ref: string; row: number; value: number }> = [];

  let matchedCount = 0;
  let amountMismatchCount = 0;
  let missingPdfCount = 0;
  let missingInvoiceNoCount = 0;

  const cgstLetter = colNumberToLetters(cols.cgstCol);
  const sgstLetter = colNumberToLetters(cols.sgstCol);
  const ugstLetter = colNumberToLetters(cols.ugstCol);
  const igstLetter = colNumberToLetters(cols.igstCol);

  for (let r = cols.headerRow + 1; r <= worksheet.rowCount; r++) {
    const row = worksheet.getRow(r);
    const firstCellText = cellToString(row.getCell(1).value).toUpperCase();
    const invoiceNo = cellToString(row.getCell(cols.invoiceNoCol).value)
      .trim()
      .toUpperCase();

    if (firstCellText === 'TOTAL' || invoiceNo === 'TOTAL') {
      continue;
    }

    const partyName = cellToString(row.getCell(cols.partyCol).value);
    const excelTaxableAmount = cellToNumber(row.getCell(cols.taxableCol).value);

    if (!invoiceNo) {
      // Skip completely blank spacer rows (e.g. empty row above TOTAL),
      // but report data rows that are missing their INVOICE/BILL NO.
      const hasRowData =
        Boolean(firstCellText) || Boolean(partyName) || excelTaxableAmount > 0;
      if (hasRowData) {
        missingInvoiceNoCount++;
        rows.push({
          rowNumber: r,
          invoiceNo: '(Missing)',
          partyName,
          excelTaxableAmount,
          pdfTaxableAmount: null,
          cgst: cellToNumber(row.getCell(cols.cgstCol).value),
          sgst: cellToNumber(row.getCell(cols.sgstCol).value),
          ugst: cellToNumber(row.getCell(cols.ugstCol).value),
          igst: cellToNumber(row.getCell(cols.igstCol).value),
          status: 'missing_invoice_no',
          note: 'Invoice/Bill No is blank in Excel',
        });
      }
      continue;
    }

    const matchedPdf = invoiceMap.get(invoiceNo);

    if (!matchedPdf) {
      excelInvoiceNos.push(invoiceNo);
      missingPdfCount++;
      rows.push({
        rowNumber: r,
        invoiceNo,
        partyName,
        excelTaxableAmount,
        pdfTaxableAmount: null,
        cgst: cellToNumber(row.getCell(cols.cgstCol).value),
        sgst: cellToNumber(row.getCell(cols.sgstCol).value),
        ugst: cellToNumber(row.getCell(cols.ugstCol).value),
        igst: cellToNumber(row.getCell(cols.igstCol).value),
        status: 'missing_pdf',
        note: 'No matching PDF found',
      });
      continue;
    }

    usedInvoiceNos.add(invoiceNo);
    excelInvoiceNos.push(invoiceNo);

    cellUpdates.push(
      { ref: `${cgstLetter}${r}`, row: r, value: matchedPdf.cgst },
      { ref: `${sgstLetter}${r}`, row: r, value: matchedPdf.sgst },
      { ref: `${ugstLetter}${r}`, row: r, value: matchedPdf.ugst },
      { ref: `${igstLetter}${r}`, row: r, value: matchedPdf.igst }
    );

    const pdfAmount = matchedPdf.totalTripAmount ?? matchedPdf.invoiceValue;
    const isMismatch =
      pdfAmount !== null && Math.abs(pdfAmount - excelTaxableAmount) > 1;

    if (isMismatch) {
      amountMismatchCount++;
      rows.push({
        rowNumber: r,
        invoiceNo,
        partyName,
        excelTaxableAmount,
        pdfTaxableAmount: pdfAmount,
        cgst: matchedPdf.cgst,
        sgst: matchedPdf.sgst,
        ugst: matchedPdf.ugst,
        igst: matchedPdf.igst,
        status: 'amount_mismatch',
        fileName: matchedPdf.fileName,
        note: `Excel taxable (${excelTaxableAmount}) != PDF amount (${pdfAmount})`,
      });
    } else {
      matchedCount++;
      rows.push({
        rowNumber: r,
        invoiceNo,
        partyName,
        excelTaxableAmount,
        pdfTaxableAmount: pdfAmount,
        cgst: matchedPdf.cgst,
        sgst: matchedPdf.sgst,
        ugst: matchedPdf.ugst,
        igst: matchedPdf.igst,
        status: 'matched',
        fileName: matchedPdf.fileName,
      });
    }
  }

  // Collect PDFs that did not match any row in Excel
  const extraPdfs: ParsedInvoiceTax[] = [];
  for (const [invNo, pdf] of invoiceMap.entries()) {
    if (!usedInvoiceNos.has(invNo)) {
      extraPdfs.push(pdf);
    }
  }

  // Patch the original .xlsx zip directly so styles/fonts/merges are untouched
  const zip = await JSZip.loadAsync(ab);
  const sheetPath = await resolveFirstSheetPath(zip);
  const originalSheetXml = await zip.file(sheetPath)!.async('string');
  const patchedSheetXml = patchWorksheetXmlCells(originalSheetXml, cellUpdates);
  zip.file(sheetPath, patchedSheetXml);

  const updatedBuffer = await zip.generateAsync({
    type: 'arraybuffer',
    compression: 'DEFLATE',
  });

  const missingSequenceNumbers = findMissingSequenceInvoices(excelInvoiceNos);

  return {
    updatedBuffer,
    summary: {
      totalRows: rows.length,
      matchedCount,
      amountMismatchCount,
      missingPdfCount,
      missingInvoiceNoCount,
      missingSequenceNumbers,
      extraPdfsCount: extraPdfs.length,
      rows,
      extraPdfs,
      parseErrors,
    },
  };
}

/**
 * Re-reads the generated Excel buffer and compares it against both
 * the original Excel buffer and the parsed PDF invoices to verify:
 * 1) CGST/SGST/UGST/IGST values match the PDFs
 * 2) No other cells or the TOTAL row were altered
 */
export async function reverifyExcelWorkbook(
  originalBuffer: ArrayBuffer | Uint8Array,
  updatedBuffer: ArrayBuffer | Uint8Array,
  invoices: ParsedInvoiceTax[]
): Promise<ReverifyReport> {
  const origWb = new ExcelJS.Workbook();
  const updWb = new ExcelJS.Workbook();

  await origWb.xlsx.load(toArrayBuffer(originalBuffer));
  await updWb.xlsx.load(toArrayBuffer(updatedBuffer));

  const origWs = origWb.worksheets[0];
  const updWs = updWb.worksheets[0];
  if (!origWs || !updWs) {
    throw new Error('Missing worksheet during reverification.');
  }

  const cols = detectColumns(origWs);
  const taxCols = new Set([
    cols.cgstCol,
    cols.sgstCol,
    cols.ugstCol,
    cols.igstCol,
  ]);

  const invoiceMap = new Map<string, ParsedInvoiceTax>();
  for (const inv of invoices) {
    if (!inv.error && inv.invoiceNo) {
      invoiceMap.set(inv.invoiceNo.trim().toUpperCase(), inv);
    }
  }

  let totalRowsChecked = 0;
  let taxValuesMatched = 0;
  let nonTaxCellsUnchanged = true;
  let totalRowUnchanged = true;
  const discrepancies: ReverifyReport['discrepancies'] = [];

  for (let r = cols.headerRow + 1; r <= origWs.rowCount; r++) {
    const origRow = origWs.getRow(r);
    const updRow = updWs.getRow(r);

    const firstCell = cellToString(origRow.getCell(1).value).toUpperCase();
    const invoiceNo = cellToString(origRow.getCell(cols.invoiceNoCol).value)
      .trim()
      .toUpperCase();

    if (firstCell === 'TOTAL' || invoiceNo === 'TOTAL') {
      for (const c of taxCols) {
        if (
          cellToNumber(origRow.getCell(c).value) !==
          cellToNumber(updRow.getCell(c).value)
        ) {
          totalRowUnchanged = false;
        }
      }
      continue;
    }

    if (!invoiceNo) {
      const partyName = cellToString(origRow.getCell(cols.partyCol).value);
      const excelTaxable = cellToNumber(origRow.getCell(cols.taxableCol).value);
      const hasRowData =
        Boolean(firstCell) || Boolean(partyName) || excelTaxable > 0;
      if (hasRowData) {
        totalRowsChecked++;
        discrepancies.push({
          rowNumber: r,
          invoiceNo: '(Missing)',
          reason: 'Invoice/Bill No is blank in Excel',
        });
      }
      continue;
    }
    totalRowsChecked++;

    // Verify all non-tax columns are identical
    const maxCol = Math.max(origRow.cellCount, updRow.cellCount);
    for (let c = 1; c <= maxCol; c++) {
      if (taxCols.has(c)) continue;
      if (
        cellToString(origRow.getCell(c).value) !==
        cellToString(updRow.getCell(c).value)
      ) {
        nonTaxCellsUnchanged = false;
        discrepancies.push({
          rowNumber: r,
          invoiceNo,
          reason: `Non-tax column ${c} changed unexpectedly`,
        });
      }
    }

    const pdf = invoiceMap.get(invoiceNo);
    if (!pdf) {
      discrepancies.push({
        rowNumber: r,
        invoiceNo,
        reason: 'No PDF found for this row',
      });
      continue;
    }

    const cgst = cellToNumber(updRow.getCell(cols.cgstCol).value);
    const sgst = cellToNumber(updRow.getCell(cols.sgstCol).value);
    const ugst = cellToNumber(updRow.getCell(cols.ugstCol).value);
    const igst = cellToNumber(updRow.getCell(cols.igstCol).value);

    const taxesMatchPdf =
      Math.abs(cgst - pdf.cgst) < 0.01 &&
      Math.abs(sgst - pdf.sgst) < 0.01 &&
      Math.abs(ugst - pdf.ugst) < 0.01 &&
      Math.abs(igst - pdf.igst) < 0.01;

    if (!taxesMatchPdf) {
      discrepancies.push({
        rowNumber: r,
        invoiceNo,
        reason: 'Excel tax values do not match PDF values',
      });
      continue;
    }

    const excelTaxable = cellToNumber(origRow.getCell(cols.taxableCol).value);
    const pdfAmount = pdf.totalTripAmount ?? pdf.invoiceValue;
    if (pdfAmount !== null && Math.abs(pdfAmount - excelTaxable) > 1) {
      discrepancies.push({
        rowNumber: r,
        invoiceNo,
        reason: `Taxable amount mismatch (Excel: ${excelTaxable}, PDF: ${pdfAmount})`,
      });
      continue;
    }

    taxValuesMatched++;
  }

  return {
    totalRowsChecked,
    taxValuesMatched,
    nonTaxCellsUnchanged,
    totalRowUnchanged,
    discrepancies,
  };
}
