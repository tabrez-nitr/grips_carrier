export interface ParsedInvoiceTax {
  fileId?: string;
  fileName: string;
  invoiceNo: string;
  invoiceDate?: string;
  partyName?: string;
  totalTripAmount: number | null;
  invoiceValue: number | null;
  cgst: number;
  sgst: number;
  ugst: number;
  igst: number;
  totalTaxFromPdf: number | null;
  error?: string;
}

export interface MatchRowResult {
  rowNumber: number;
  invoiceNo: string;
  partyName: string;
  excelTaxableAmount: number;
  pdfTaxableAmount: number | null;
  cgst: number;
  sgst: number;
  ugst: number;
  igst: number;
  status: 'matched' | 'amount_mismatch' | 'missing_pdf' | 'missing_invoice_no';
  fileName?: string;
  note?: string;
}

export interface ExcelProcessSummary {
  totalRows: number;
  matchedCount: number;
  amountMismatchCount: number;
  missingPdfCount: number;
  missingInvoiceNoCount: number;
  missingSequenceNumbers: string[];
  extraPdfsCount: number;
  rows: MatchRowResult[];
  extraPdfs: ParsedInvoiceTax[];
  parseErrors: Array<{ fileName: string; error: string }>;
}

export interface DriveFileItem {
  id: string;
  name: string;
  size?: string;
  modifiedTime?: string;
}

export interface ReverifyReport {
  totalRowsChecked: number;
  taxValuesMatched: number;
  nonTaxCellsUnchanged: boolean;
  totalRowUnchanged: boolean;
  discrepancies: Array<{
    rowNumber: number;
    invoiceNo: string;
    reason: string;
  }>;
}
