"use client";

import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileText,
  FolderOpen,
  HardDrive,
  Loader2,
  Play,
  ShieldCheck,
  Upload,
  XCircle,
} from "lucide-react";
import {
  extractExcelInvoiceNumbers,
  fillExcelWithInvoices,
  reverifyExcelWorkbook,
} from "@/lib/gst/excel-processor";
import { parsePdfBuffer } from "@/lib/gst/pdf-parser";
import type {
  DriveFileItem,
  ExcelProcessSummary,
  MatchRowResult,
  ParsedInvoiceTax,
  ReverifyReport,
} from "@/lib/gst/types";

type SourceMode = "drive" | "local";
type RowFilter =
  | "all"
  | "matched"
  | "amount_mismatch"
  | "missing_pdf"
  | "missing_invoice_no";

const BATCH_SIZE = 5;

function filterByExcelInvoices<T extends { name: string }>(
  files: T[],
  excelInvoiceNos: string[]
): T[] {
  if (excelInvoiceNos.length === 0) return files;

  // Build match tokens from each Excel invoice number:
  // e.g. "GC/26-27/772" -> full string + trailing number "772"
  const tokens = excelInvoiceNos.map((inv) => {
    const upper = inv.trim().toUpperCase();
    const trailingNum = upper.match(/(\d+)$/)?.[1] ?? "";
    return {
      upper,
      trailingRegex: trailingNum
        ? new RegExp(`(?:^|\\D)0*${trailingNum}(?:\\D|$)`)
        : null,
    };
  });

  const matched = files.filter((file) => {
    const fileName = file.name.toUpperCase();
    return tokens.some(
      (t) =>
        fileName.includes(t.upper) ||
        (t.trailingRegex ? t.trailingRegex.test(fileName) : false)
    );
  });

  // Safety fallback: if filenames don't contain invoice numbers at all,
  // keep all files so we don't accidentally skip everything.
  return matched.length > 0 ? matched : files;
}

export function GstFillerApp() {
  const [excelFile, setExcelFile] = useState<File | null>(null);
  const [sourceMode, setSourceMode] = useState<SourceMode>("drive");
  const [folderInput, setFolderInput] = useState("");
  const [localPdfs, setLocalPdfs] = useState<File[]>([]);

  const [authStatus, setAuthStatus] = useState<{
    loading: boolean;
    apiKeyConfigured: boolean;
  }>({
    loading: true,
    apiKeyConfigured: false,
  });

  const [isProcessing, setIsProcessing] = useState(false);
  const [progressText, setProgressText] = useState("");
  const [progressPct, setProgressPct] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [summary, setSummary] = useState<ExcelProcessSummary | null>(null);
  const [downloadData, setDownloadData] = useState<{
    fileName: string;
    buffer: ArrayBuffer;
  } | null>(null);
  const [originalBuffer, setOriginalBuffer] = useState<ArrayBuffer | null>(null);
  const [lastParsedInvoices, setLastParsedInvoices] = useState<
    ParsedInvoiceTax[]
  >([]);
  const [isReverifying, setIsReverifying] = useState(false);
  const [reverifyReport, setReverifyReport] = useState<ReverifyReport | null>(
    null
  );
  const [rowFilter, setRowFilter] = useState<RowFilter>("all");

  useEffect(() => {
    async function fetchDriveStatus() {
      try {
        const res = await fetch("/api/gst/drive/status", {
          credentials: "include",
        });
        if (!res.ok) {
          setAuthStatus({ loading: false, apiKeyConfigured: false });
          return;
        }
        const data = (await res.json()) as { configured?: boolean };
        setAuthStatus({
          loading: false,
          apiKeyConfigured: Boolean(data.configured),
        });
      } catch {
        setAuthStatus({ loading: false, apiKeyConfigured: false });
      }
    }
    void fetchDriveStatus();
  }, []);

  function handleLocalPdfChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []).filter((f) =>
      f.name.toLowerCase().endsWith(".pdf")
    );
    setLocalPdfs(files);
  }

  async function parseDriveInBatches(
    files: DriveFileItem[]
  ): Promise<ParsedInvoiceTax[]> {
    const results: ParsedInvoiceTax[] = [];
    let completed = 0;

    for (let i = 0; i < files.length; i += BATCH_SIZE) {
      const batch = files.slice(i, i + BATCH_SIZE);
      setProgressText(
        `Downloading & parsing Drive PDFs (${completed}/${files.length})...`
      );

      const batchResults = await Promise.all(
        batch.map(async (item): Promise<ParsedInvoiceTax> => {
          try {
            const res = await fetch(
              `/api/gst/drive/file/${encodeURIComponent(item.id)}`,
              { credentials: "include" }
            );
            if (!res.ok) {
              const errData = (await res.json().catch(() => ({}))) as {
                detail?: string;
              };
              return {
                fileId: item.id,
                fileName: item.name,
                invoiceNo: "",
                totalTripAmount: null,
                invoiceValue: null,
                cgst: 0,
                sgst: 0,
                ugst: 0,
                igst: 0,
                totalTaxFromPdf: null,
                error: errData.detail ?? `Drive download failed (HTTP ${res.status})`,
              };
            }
            const buf = await res.arrayBuffer();
            return await parsePdfBuffer(buf, item.name, item.id);
          } catch (err) {
            return {
              fileId: item.id,
              fileName: item.name,
              invoiceNo: "",
              totalTripAmount: null,
              invoiceValue: null,
              cgst: 0,
              sgst: 0,
              ugst: 0,
              igst: 0,
              totalTaxFromPdf: null,
              error: err instanceof Error ? err.message : "Failed to parse PDF",
            };
          }
        })
      );

      results.push(...batchResults);
      completed += batch.length;
      const pct = Math.min(88, Math.round(12 + (completed / files.length) * 76));
      setProgressPct(pct);
    }

    return results;
  }

  async function parseLocalInBatches(
    files: File[]
  ): Promise<ParsedInvoiceTax[]> {
    const results: ParsedInvoiceTax[] = [];
    let completed = 0;

    for (let i = 0; i < files.length; i += BATCH_SIZE) {
      const batch = files.slice(i, i + BATCH_SIZE);
      setProgressText(
        `Parsing local PDFs (${completed}/${files.length})...`
      );

      const batchResults = await Promise.all(
        batch.map(async (file): Promise<ParsedInvoiceTax> => {
          try {
            const buf = await file.arrayBuffer();
            return await parsePdfBuffer(buf, file.name);
          } catch (err) {
            return {
              fileName: file.name,
              invoiceNo: "",
              totalTripAmount: null,
              invoiceValue: null,
              cgst: 0,
              sgst: 0,
              ugst: 0,
              igst: 0,
              totalTaxFromPdf: null,
              error: err instanceof Error ? err.message : "Failed to parse PDF",
            };
          }
        })
      );

      results.push(...batchResults);
      completed += batch.length;
      const pct = Math.min(88, Math.round(12 + (completed / files.length) * 76));
      setProgressPct(pct);
    }

    return results;
  }

  async function handleRun() {
    setErrorMsg(null);
    setSummary(null);
    setDownloadData(null);
    setReverifyReport(null);
    setRowFilter("all");

    if (!excelFile) {
      setErrorMsg("Please upload your Excel (.xlsx) sheet first.");
      return;
    }

    if (sourceMode === "drive") {
      if (!authStatus.apiKeyConfigured) {
        setErrorMsg(
          "Please configure GOOGLE_API_KEY in server/.dev.vars (or Worker secrets) for shared Drive links."
        );
        return;
      }
      if (!folderInput.trim()) {
        setErrorMsg("Please paste a Google Drive folder URL or ID.");
        return;
      }
    } else if (localPdfs.length === 0) {
      setErrorMsg("Please select at least one PDF file.");
      return;
    }

    setIsProcessing(true);
    setProgressPct(5);

    try {
      const excelBuf = await excelFile.arrayBuffer();
      setOriginalBuffer(excelBuf);

      let parsedInvoices: ParsedInvoiceTax[] = [];

      if (sourceMode === "drive") {
        setProgressText(
          "Reading Excel invoice list & listing Google Drive folder..."
        );

        const [excelInvoiceNos, listRes] = await Promise.all([
          extractExcelInvoiceNumbers(excelBuf),
          fetch("/api/gst/drive/list", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ folder_url: folderInput.trim() }),
          }),
        ]);

        const listData = (await listRes.json().catch(() => ({}))) as {
          files?: DriveFileItem[];
          detail?: string;
        };
        if (!listRes.ok) {
          throw new Error(listData.detail ?? "Failed to list Drive folder");
        }

        const allDriveFiles = listData.files ?? [];
        if (allDriveFiles.length === 0) {
          throw new Error("No PDF files were found in that Google Drive folder.");
        }

        const filesToDownload = filterByExcelInvoices(
          allDriveFiles,
          excelInvoiceNos
        );

        setProgressText(
          `Found ${filesToDownload.length} matching PDF(s) out of ${allDriveFiles.length} in Drive — downloading...`
        );
        setProgressPct(12);
        parsedInvoices = await parseDriveInBatches(filesToDownload);
      } else {
        setProgressText("Filtering local PDFs against Excel invoice list...");
        const excelInvoiceNos = await extractExcelInvoiceNumbers(excelBuf);
        const filesToParse = filterByExcelInvoices(localPdfs, excelInvoiceNos);

        setProgressText(
          `Found ${filesToParse.length} matching PDF(s) out of ${localPdfs.length} selected — parsing...`
        );
        setProgressPct(12);
        parsedInvoices = await parseLocalInBatches(filesToParse);
      }

      setProgressText("Matching invoices and updating Excel sheet...");
      setProgressPct(92);

      const { updatedBuffer, summary: resultSummary } =
        await fillExcelWithInvoices(excelBuf, parsedInvoices);

      const baseName = excelFile.name.replace(/\.xlsx$/i, "");
      setSummary(resultSummary);
      setLastParsedInvoices(parsedInvoices);
      setDownloadData({
        fileName: `${baseName}_GST_FILLED.xlsx`,
        buffer: updatedBuffer,
      });
      setProgressPct(100);
      setProgressText("Done!");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setIsProcessing(false);
    }
  }

  async function handleReverify() {
    if (!originalBuffer || !downloadData) return;
    setIsReverifying(true);
    setErrorMsg(null);
    try {
      const report = await reverifyExcelWorkbook(
        originalBuffer,
        downloadData.buffer,
        lastParsedInvoices
      );
      setReverifyReport(report);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Reverification failed");
    } finally {
      setIsReverifying(false);
    }
  }

  function handleDownload() {
    if (!downloadData) return;
    const blob = new Blob([downloadData.buffer], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = downloadData.fileName;
    a.click();
    URL.revokeObjectURL(url);
  }

  const filteredRows: MatchRowResult[] =
    summary?.rows.filter((r) =>
      rowFilter === "all" ? true : r.status === rowFilter
    ) ?? [];

  return (
    <div className="space-y-5">
      {/* Section Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#1D1F20]">
            GST Invoice Excel Filler
          </h1>
          <p className="text-xs text-[#6B7280] sm:text-sm">
            Extract CGST, SGST, UGST &amp; IGST from PDFs and update your
            workbook in-place
          </p>
        </div>

        {!authStatus.loading && authStatus.apiKeyConfigured && (
          <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-[#D1FAE5] bg-[#ECFDF5] px-2.5 py-1 text-[11px] font-medium text-[#065F46]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" />
            Drive Link Mode Ready
          </span>
        )}
      </div>

      {/* Step 1 & Step 2 */}
      <div className="grid gap-5 md:grid-cols-2">
        {/* Step 1: Excel Upload */}
        <section className="flex flex-col rounded-lg border border-[#E5E7EB] bg-white p-5">
          <div className="mb-3.5 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded border border-[#FED7AA] bg-[#FFF4EB] text-[11px] font-bold text-[#D96508]">
                1
              </span>
              <h2 className="text-sm font-semibold text-[#1D1F20]">
                Upload Excel Sheet (.xlsx)
              </h2>
            </div>
            <span className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
              Target Workbook
            </span>
          </div>

          <label className="flex flex-1 cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-[#D1D5DB] bg-[#FAFAFA] px-4 py-8 text-center transition hover:border-[#F6821F] hover:bg-[#FFF9F5]">
            <Upload className="mb-2 h-6 w-6 text-[#F6821F]" />
            <span className="text-sm font-medium text-[#1D1F20] break-all">
              {excelFile
                ? excelFile.name
                : "Click to select your Excel (.xlsx) file"}
            </span>
            <span className="mt-1 text-xs text-[#6B7280]">
              {excelFile
                ? `${(excelFile.size / 1024).toFixed(1)} KB — Ready`
                : "Must include INVOICE/BILL NO, CGST, SGST, IGST columns"}
            </span>
            <input
              type="file"
              accept=".xlsx"
              className="hidden"
              onChange={(e) => setExcelFile(e.target.files?.[0] ?? null)}
            />
          </label>
        </section>

        {/* Step 2: PDF Source */}
        <section className="rounded-lg border border-[#E5E7EB] bg-white p-5">
          <div className="mb-3.5 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded border border-[#BFDBFE] bg-[#EFF6FF] text-[11px] font-bold text-[#0051C3]">
                2
              </span>
              <h2 className="text-sm font-semibold text-[#1D1F20]">
                Select PDF Source
              </h2>
            </div>
            <span className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
              Invoice Input
            </span>
          </div>

          <div className="mb-4 grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setSourceMode("drive")}
              className={`flex flex-col items-center justify-center gap-2 rounded-lg border px-4 py-4 text-center transition ${
                sourceMode === "drive"
                  ? "border-[#F6821F] bg-[#FFF9F5] text-[#1D1F20] ring-1 ring-[#F6821F]"
                  : "border-[#E5E7EB] bg-[#FAFAFA] text-[#4B5563] hover:border-[#D1D5DB] hover:bg-white"
              }`}
            >
              <div
                className={`flex h-9 w-9 items-center justify-center rounded-md ${
                  sourceMode === "drive"
                    ? "bg-[#F6821F] text-white"
                    : "border border-[#E5E7EB] bg-white text-[#6B7280]"
                }`}
              >
                <HardDrive className="h-4 w-4" />
              </div>
              <div>
                <p className="text-xs font-semibold">Google Drive</p>
                <p className="text-[11px] text-[#6B7280]">
                  Paste Drive folder link
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setSourceMode("local")}
              className={`flex flex-col items-center justify-center gap-2 rounded-lg border px-4 py-4 text-center transition ${
                sourceMode === "local"
                  ? "border-[#0051C3] bg-[#F5F9FF] text-[#1D1F20] ring-1 ring-[#0051C3]"
                  : "border-[#E5E7EB] bg-[#FAFAFA] text-[#4B5563] hover:border-[#D1D5DB] hover:bg-white"
              }`}
            >
              <div
                className={`flex h-9 w-9 items-center justify-center rounded-md ${
                  sourceMode === "local"
                    ? "bg-[#0051C3] text-white"
                    : "border border-[#E5E7EB] bg-white text-[#6B7280]"
                }`}
              >
                <FolderOpen className="h-4 w-4" />
              </div>
              <div>
                <p className="text-xs font-semibold">Local PDFs</p>
                <p className="text-[11px] text-[#6B7280]">
                  Select folder or files
                </p>
              </div>
            </button>
          </div>

          {sourceMode === "drive" ? (
            <div className="space-y-3.5">
              {authStatus.loading ? (
                <p className="text-xs text-[#6B7280]">
                  Checking Google Drive status...
                </p>
              ) : authStatus.apiKeyConfigured ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-xs text-[#1E40AF]">
                  <span className="flex items-center gap-1.5 font-medium">
                    <CheckCircle2 className="h-4 w-4 text-[#0051C3]" />
                    Ready for Drive folders shared as &ldquo;Anyone with the
                    link&rdquo;
                  </span>
                </div>
              ) : (
                <div className="rounded-md border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#92400E]">
                  <p className="font-semibold">
                    Google Drive not configured yet
                  </p>
                  <p className="mt-1">
                    Add <code>GOOGLE_API_KEY</code> in{" "}
                    <code>server/.dev.vars</code> (or Worker secrets) for shared
                    Drive links.
                  </p>
                </div>
              )}

              <div>
                <label
                  htmlFor="gst-folder-url"
                  className="mb-1.5 block text-xs font-medium text-[#374151]"
                >
                  Google Drive Folder URL or Folder ID
                </label>
                <input
                  id="gst-folder-url"
                  type="text"
                  value={folderInput}
                  onChange={(e) => setFolderInput(e.target.value)}
                  placeholder="https://drive.google.com/drive/folders/1AbC..."
                  className="w-full rounded-md border border-[#D1D5DB] bg-white px-3 py-2 text-sm text-[#1D1F20] outline-none transition focus:border-[#0051C3] focus:ring-2 focus:ring-[#0051C3]/15"
                />
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[#D1D5DB] bg-[#FAFAFA] px-4 py-5 text-center">
              <FileText className="mb-2 h-6 w-6 text-[#0051C3]" />
              <span className="text-sm font-medium text-[#1D1F20]">
                {localPdfs.length > 0
                  ? `${localPdfs.length} PDF file(s) selected`
                  : "Upload a folder or select PDF invoices"}
              </span>
              <span className="mt-1 text-xs text-[#6B7280]">
                Only PDFs matching your Excel invoice numbers will be parsed
              </span>
              <div className="mt-3.5 flex flex-wrap items-center justify-center gap-2.5">
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[#0051C3] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#003E99]">
                  <FolderOpen className="h-3.5 w-3.5" />
                  Select Folder
                  <input
                    type="file"
                    multiple
                    className="hidden"
                    onChange={handleLocalPdfChange}
                    {...({
                      webkitdirectory: "",
                      directory: "",
                    } as React.InputHTMLAttributes<HTMLInputElement>)}
                  />
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[#D1D5DB] bg-white px-3.5 py-2 text-xs font-semibold text-[#374151] transition hover:bg-[#F9FAFB]">
                  <FileText className="h-3.5 w-3.5" />
                  Select PDF Files
                  <input
                    type="file"
                    accept=".pdf,application/pdf"
                    multiple
                    className="hidden"
                    onChange={handleLocalPdfChange}
                  />
                </label>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Action + Progress */}
      <div className="flex flex-col gap-3 rounded-lg border border-[#E5E7EB] bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex-1">
          {isProcessing ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-medium text-[#374151]">
                <span className="flex items-center gap-1.5">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#F6821F]" />
                  {progressText}
                </span>
                <span className="font-mono">{progressPct}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-[#F3F4F6]">
                <div
                  className="h-full bg-[#F6821F] transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          ) : (
            <p className="text-xs text-[#4B5563] sm:text-sm">
              Matches by <strong className="text-[#1D1F20]">INVOICE/BILL NO</strong> and fills{" "}
              <strong className="text-[#1D1F20]">CGST, SGST, UGST, IGST</strong> without changing any
              other data.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={isProcessing}
            onClick={handleRun}
            className="inline-flex items-center justify-center gap-2 rounded-md bg-[#F6821F] px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-[#E06D0B] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Play className="h-4 w-4" />
            {isProcessing ? "Processing..." : "Extract & Fill GST"}
          </button>

          {downloadData && (
            <>
              <button
                type="button"
                disabled={isReverifying}
                onClick={handleReverify}
                className="inline-flex items-center justify-center gap-2 rounded-md border border-[#0051C3] bg-white px-4 py-2 text-sm font-semibold text-[#0051C3] transition hover:bg-[#EFF6FF] disabled:opacity-60"
              >
                <ShieldCheck className="h-4 w-4" />
                {isReverifying ? "Verifying..." : "Reverify"}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center justify-center gap-2 rounded-md bg-[#1D1F20] px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-[#374151]"
              >
                <Download className="h-4 w-4" />
                Download Excel
              </button>
            </>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="flex items-start gap-2.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#991B1B]">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]" />
          <span>{errorMsg}</span>
        </div>
      )}

      {reverifyReport && (
        <div
          className={`rounded-lg border p-4 text-xs ${
            reverifyReport.discrepancies.length === 0 &&
            reverifyReport.nonTaxCellsUnchanged &&
            reverifyReport.totalRowUnchanged
              ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]"
              : "border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]"
          }`}
        >
          <div className="flex flex-wrap items-center gap-3 font-semibold">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4" />
              Reverification Complete: {reverifyReport.taxValuesMatched} /{" "}
              {reverifyReport.totalRowsChecked} rows verified
            </span>
            <span>
              • Non-tax cells untouched:{" "}
              {reverifyReport.nonTaxCellsUnchanged ? "Yes" : "No"}
            </span>
            <span>
              • TOTAL row untouched:{" "}
              {reverifyReport.totalRowUnchanged ? "Yes" : "No"}
            </span>
          </div>
          {reverifyReport.discrepancies.length > 0 && (
            <ul className="mt-2 list-disc space-y-0.5 pl-5">
              {reverifyReport.discrepancies.slice(0, 10).map((d, idx) => (
                <li key={idx}>
                  <strong>
                    Row {d.rowNumber} ({d.invoiceNo}):
                  </strong>{" "}
                  {d.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Summary Dashboard */}
      {summary && (
        <section className="space-y-4">
          {summary.missingSequenceNumbers.length > 0 && (
            <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-4 text-xs text-[#991B1B]">
              <p className="font-semibold">
                {summary.missingSequenceNumbers.length} invoice number(s)
                missing from the Excel sequence:
              </p>
              <p className="mt-1 font-mono font-semibold text-[#7F1D1D]">
                {summary.missingSequenceNumbers.join(", ")}
              </p>
            </div>
          )}

          {summary.missingInvoiceNoCount > 0 && (
            <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-4 text-xs text-[#991B1B]">
              <p className="font-semibold">
                {summary.missingInvoiceNoCount} Excel row(s) are missing an
                INVOICE/BILL NO:
              </p>
              <ul className="mt-1.5 list-disc space-y-0.5 pl-4">
                {summary.rows
                  .filter((r) => r.status === "missing_invoice_no")
                  .slice(0, 10)
                  .map((r) => (
                    <li key={r.rowNumber}>
                      <strong>Row {r.rowNumber}:</strong>{" "}
                      {r.partyName || "Unknown Party"} (Taxable:{" "}
                      {r.excelTaxableAmount.toLocaleString("en-IN")})
                    </li>
                  ))}
              </ul>
            </div>
          )}

          {summary.parseErrors.length > 0 && (
            <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-4 text-xs text-[#92400E]">
              <p className="font-semibold">
                {summary.parseErrors.length} PDF(s) failed to download or parse:
              </p>
              <ul className="mt-1.5 list-disc space-y-0.5 pl-4">
                {summary.parseErrors.slice(0, 5).map((e, idx) => (
                  <li key={idx}>
                    <strong>{e.fileName}:</strong> {e.error}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* 4 Stat Cards */}
          <div className="grid gap-4 sm:grid-cols-4">
            <div className="rounded-lg border border-[#E5E7EB] border-t-2 border-t-[#10B981] bg-white p-4">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-[#6B7280]">
                  Matched &amp; Filled
                </p>
                <CheckCircle2 className="h-4 w-4 text-[#10B981]" />
              </div>
              <p className="mt-2 text-2xl font-bold tabular-nums text-[#1D1F20]">
                {summary.matchedCount}
              </p>
            </div>
            <div className="rounded-lg border border-[#E5E7EB] border-t-2 border-t-[#F6821F] bg-white p-4">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-[#6B7280]">
                  Amount Mismatches
                </p>
                <AlertTriangle className="h-4 w-4 text-[#F6821F]" />
              </div>
              <p className="mt-2 text-2xl font-bold tabular-nums text-[#1D1F20]">
                {summary.amountMismatchCount}
              </p>
            </div>
            <div className="rounded-lg border border-[#E5E7EB] border-t-2 border-t-[#DC2626] bg-white p-4">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-[#6B7280]">
                  Missing PDFs
                </p>
                <XCircle className="h-4 w-4 text-[#DC2626]" />
              </div>
              <p className="mt-2 text-2xl font-bold tabular-nums text-[#1D1F20]">
                {summary.missingPdfCount}
              </p>
            </div>
            <div className="rounded-lg border border-[#E5E7EB] border-t-2 border-t-[#0051C3] bg-white p-4">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-[#6B7280]">
                  Extra PDFs (Not in Excel)
                </p>
                <FileText className="h-4 w-4 text-[#0051C3]" />
              </div>
              <p className="mt-2 text-2xl font-bold tabular-nums text-[#1D1F20]">
                {summary.extraPdfsCount}
              </p>
            </div>
          </div>

          {/* Row-by-Row Preview */}
          <div className="rounded-lg border border-[#E5E7EB] bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] px-4 py-3">
              <h3 className="text-sm font-semibold text-[#1D1F20]">
                Row-by-Row Preview ({filteredRows.length})
              </h3>
              <div className="flex flex-wrap gap-1.5 text-xs">
                {(
                  [
                    ["all", "All"],
                    ["matched", "Matched"],
                    ["amount_mismatch", "Mismatches"],
                    ["missing_pdf", "Missing PDF"],
                    ["missing_invoice_no", "Missing Inv No"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setRowFilter(key)}
                    className={`rounded-md px-2.5 py-1 font-medium transition ${
                      rowFilter === key
                        ? "bg-[#0051C3] text-white"
                        : "bg-[#F3F4F6] text-[#4B5563] hover:bg-[#E5E7EB]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="max-h-[440px] overflow-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-[#E5E7EB] bg-[#F9FAFB] text-[#4B5563]">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Row</th>
                    <th className="px-4 py-2.5 font-semibold">Invoice No</th>
                    <th className="px-4 py-2.5 font-semibold">Party</th>
                    <th className="px-4 py-2.5 text-right font-semibold">
                      Excel Taxable
                    </th>
                    <th className="px-4 py-2.5 text-right font-semibold">
                      PDF Amount
                    </th>
                    <th className="px-4 py-2.5 text-right font-semibold">
                      CGST
                    </th>
                    <th className="px-4 py-2.5 text-right font-semibold">
                      SGST
                    </th>
                    <th className="px-4 py-2.5 text-right font-semibold">
                      IGST
                    </th>
                    <th className="px-4 py-2.5 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F3F4F6]">
                  {filteredRows.map((row) => (
                    <tr key={row.rowNumber} className="hover:bg-[#F9FAFB]">
                      <td className="px-4 py-2.5 font-mono text-[#6B7280]">
                        {row.rowNumber}
                      </td>
                      <td className="px-4 py-2.5 font-medium text-[#1D1F20]">
                        {row.invoiceNo}
                      </td>
                      <td className="max-w-[200px] truncate px-4 py-2.5 text-[#4B5563]">
                        {row.partyName}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {row.excelTaxableAmount.toLocaleString("en-IN")}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {row.pdfTaxableAmount !== null
                          ? row.pdfTaxableAmount.toLocaleString("en-IN")
                          : "—"}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {row.cgst.toFixed(2)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {row.sgst.toFixed(2)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {row.igst.toFixed(2)}
                      </td>
                      <td className="px-4 py-2.5">
                        {row.status === "matched" && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 font-medium text-[#065F46]">
                            <CheckCircle2 className="h-3 w-3 text-[#10B981]" />
                            Matched
                          </span>
                        )}
                        {row.status === "amount_mismatch" && (
                          <span
                            title={row.note}
                            className="inline-flex items-center gap-1 rounded-full bg-[#FFF4EB] px-2.5 py-0.5 font-medium text-[#9A3412]"
                          >
                            <AlertTriangle className="h-3 w-3 text-[#F6821F]" />
                            Mismatch
                          </span>
                        )}
                        {row.status === "missing_pdf" && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF2F2] px-2.5 py-0.5 font-medium text-[#991B1B]">
                            <XCircle className="h-3 w-3 text-[#DC2626]" />
                            Missing PDF
                          </span>
                        )}
                        {row.status === "missing_invoice_no" && (
                          <span
                            title={row.note}
                            className="inline-flex items-center gap-1 rounded-full bg-[#FEF2F2] px-2.5 py-0.5 font-medium text-[#991B1B]"
                          >
                            <AlertTriangle className="h-3 w-3 text-[#DC2626]" />
                            Missing Inv No
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
