import { extractText } from 'unpdf';
import type { ParsedInvoiceTax } from './types';

function parseAmount(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/,/g, '').trim();
  const num = Number.parseFloat(cleaned);
  return Number.isFinite(num) ? Math.round(num * 100) / 100 : null;
}

function extractTaxLine(text: string, taxPattern: string): number {
  // Matches e.g.:
  // "IGST (Inter State) 5.0% 5193.50 (REVERSE CHARGE)"
  // "SGST@ 2.50% 3099.60 (REVERSE CHARGE)"
  // "CGST @ 2.5% : 1234.00"
  const regex = new RegExp(
    `${taxPattern}\\s*(?:\\([^)]*\\))?\\s*@?\\s*\\d+(?:\\.\\d+)?\\s*%?\\s*[:\\-]?\\s*([\\d,]+(?:\\.\\d+)?)`,
    'i'
  );
  const match = text.match(regex);
  if (!match) return 0;
  return parseAmount(match[1]) ?? 0;
}

/**
 * Pure text parser for Grips Carrier TCPDF bill invoices.
 * Separated from PDF binary decoding so it can be unit-tested directly.
 */
export function parseInvoiceText(
  rawText: string,
  fileName: string,
  fileId?: string
): ParsedInvoiceTax {
  const text = rawText.replace(/\r\n/g, '\n').replace(/\u00a0/g, ' ');

  const invoiceMatch = text.match(
    /BILL\s+INVOICE\s+NO\.?\s*[:\-]\s*([A-Z0-9\/\-_]+)/i
  );
  if (!invoiceMatch) {
    return {
      fileId,
      fileName,
      invoiceNo: '',
      totalTripAmount: null,
      invoiceValue: null,
      cgst: 0,
      sgst: 0,
      ugst: 0,
      igst: 0,
      totalTaxFromPdf: null,
      error: 'Could not find BILL INVOICE NO. in PDF text',
    };
  }

  const invoiceNo = invoiceMatch[1].trim().toUpperCase();
  const dateMatch = text.match(/\bDate\s*[:\-]\s*(\d{2}\/\d{2}\/\d{4})/i);
  const partyMatch = text.match(/BILLED\s+TO\s*[:\-]\s*([^\n]+)/i);
  const tripMatch = text.match(
    /TOTAL\s+TRIP\s+AMOUNT\s*[:\-]?\s*([\d,]+(?:\.\d+)?)/i
  );
  const valueMatch = text.match(
    /INVOICE\s+VALUE\s*[:\-]?\s*([\d,]+(?:\.\d+)?)/i
  );
  const totalTaxMatch = text.match(
    /GST\s+PAYABLE\s+ON\s+REVERSE\s+CHARGE[^:]*:\s*([\d,]+(?:\.\d+)?)/i
  );

  const cgst = extractTaxLine(text, 'CGST');
  const sgst = extractTaxLine(text, 'SGST');
  const ugst = extractTaxLine(text, 'U(?:T)?GST');
  const igst = extractTaxLine(text, 'IGST');

  return {
    fileId,
    fileName,
    invoiceNo,
    invoiceDate: dateMatch?.[1]?.trim(),
    partyName: partyMatch?.[1]?.trim(),
    totalTripAmount: parseAmount(tripMatch?.[1]),
    invoiceValue: parseAmount(valueMatch?.[1]),
    cgst,
    sgst,
    ugst,
    igst,
    totalTaxFromPdf: parseAmount(totalTaxMatch?.[1]),
  };
}

/**
 * Extracts text from a PDF buffer using unpdf and parses GST/invoice fields.
 */
export async function parsePdfBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fileName: string,
  fileId?: string
): Promise<ParsedInvoiceTax> {
  try {
    const data = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const { text } = await extractText(data, { mergePages: true });
    return parseInvoiceText(text, fileName, fileId);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to parse PDF';
    return {
      fileId,
      fileName,
      invoiceNo: '',
      totalTripAmount: null,
      invoiceValue: null,
      cgst: 0,
      sgst: 0,
      ugst: 0,
      igst: 0,
      totalTaxFromPdf: null,
      error: message,
    };
  }
}
