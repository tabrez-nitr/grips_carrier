"use client";

import React, { useEffect, useState } from "react";
import { AlertCircle, Download, FileText, X } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import {
  addDaysISO,
  formatDisplayDate,
  getMonthStartISO,
  getPrevMonthRange,
} from "@/lib/dates";
import { generateTransportExcel, triggerBlobDownload } from "@/lib/excel";
import { generateTransportPdf } from "@/lib/pdf";
import type { EntryFilters, VehicleEntry } from "@/lib/types";
import { DatePickerInput } from "./DatePickerInput";

interface ExportExcelModalProps {
  open: boolean;
  filters: EntryFilters;
  todayIso: string;
  partyLabel: string;
  onClose: () => void;
  onSuccess: (message: string) => void;
  onUnauthorized: () => void;
}

export function ExportExcelModal({
  open,
  filters,
  todayIso,
  partyLabel,
  onClose,
  onSuccess,
  onUnauthorized,
}: ExportExcelModalProps) {
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("asc");
  const [applySearchFilters, setApplySearchFilters] = useState(true);
  const [matchingEntries, setMatchingEntries] = useState<VehicleEntry[] | null>(null);
  const [loadingCount, setLoadingCount] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasSearchOrParty = Boolean(filters.q.trim() || filters.party.trim());

  const dateError =
    fromDate && toDate && fromDate > toDate
      ? "From Date cannot be after To Date."
      : null;

  // Initialize modal dates from current filters whenever opened
  useEffect(() => {
    if (!open) return;
    setFromDate(filters.from_date || "");
    setToDate(filters.to_date || todayIso);
    setSortOrder("asc");
    setApplySearchFilters(true);
    setError(null);
  }, [open, filters.from_date, filters.to_date, todayIso]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !downloading) {
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, downloading, onClose]);

  // Live preview count for the selected date range
  useEffect(() => {
    if (!open) return;
    if (dateError) {
      setMatchingEntries(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoadingCount(true);
      setError(null);
      try {
        const res = await api.exportEntries({
          from_date: fromDate,
          to_date: toDate,
          q: applySearchFilters ? filters.q : "",
          party: applySearchFilters ? filters.party : "",
          sort_by: "date",
          sort_dir: sortOrder,
        });
        if (!cancelled) {
          setMatchingEntries(res.items);
        }
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) {
          onUnauthorized();
          return;
        }
        setError(err instanceof Error ? err.message : "Failed to load matching records.");
        setMatchingEntries(null);
      } finally {
        if (!cancelled) setLoadingCount(false);
      }
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    open,
    fromDate,
    toDate,
    applySearchFilters,
    filters.q,
    filters.party,
    sortOrder,
    dateError,
    onUnauthorized,
  ]);

  if (!open) return null;

  function applyPreset(
    preset: "upToToday" | "last7" | "thisMonth" | "lastMonth" | "all"
  ) {
    setError(null);
    if (preset === "upToToday") {
      setFromDate("");
      setToDate(todayIso);
    } else if (preset === "last7") {
      setFromDate(addDaysISO(todayIso, -6));
      setToDate(todayIso);
    } else if (preset === "thisMonth") {
      setFromDate(getMonthStartISO(todayIso));
      setToDate(todayIso);
    } else if (preset === "lastMonth") {
      const range = getPrevMonthRange(todayIso);
      setFromDate(range.from);
      setToDate(range.to);
    } else if (preset === "all") {
      setFromDate("");
      setToDate("");
    }
  }

  async function handleDownload(format: "xlsx" | "pdf") {
    if (dateError || downloading) return;
    setDownloading(true);
    setError(null);

    try {
      let items = matchingEntries;
      if (!items) {
        const res = await api.exportEntries({
          from_date: fromDate,
          to_date: toDate,
          q: applySearchFilters ? filters.q : "",
          party: applySearchFilters ? filters.party : "",
          sort_by: "date",
          sort_dir: sortOrder,
        });
        items = res.items;
      }

      if (items.length === 0) {
        setError("No records match the selected date range.");
        return;
      }

      if (format === "pdf") {
        const { filename } = generateTransportPdf(items, fromDate, toDate);
        onSuccess(
          `Downloaded ${filename} (${items.length} ${items.length === 1 ? "record" : "records"}).`
        );
      } else {
        const { blob, filename } = await generateTransportExcel(items, fromDate, toDate);
        triggerBlobDownload(blob, filename);
        onSuccess(
          `Downloaded ${filename} (${items.length} ${items.length === 1 ? "record" : "records"}).`
        );
      }
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(
        err instanceof Error
          ? err.message
          : `Failed to generate ${format === "pdf" ? "PDF" : "Excel"} file.`
      );
    } finally {
      setDownloading(false);
    }
  }

  const count = matchingEntries?.length ?? 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
    >
      <div className="bg-white border border-[#e2e4e8] rounded-lg shadow-xl max-w-lg w-full overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#e2e4e8] flex items-center justify-between gap-3">
          <div>
            <h2 id="export-modal-title" className="text-base font-semibold text-[#1a1d20]">
              Export Register (Excel / PDF)
            </h2>
            <p className="text-xs text-[#525866] mt-0.5">
              Choose the entry date range to include in the workbook.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={downloading}
            aria-label="Close export dialog"
            className="p-1.5 rounded-md border border-[#e2e4e8] text-[#525866] hover:text-[#1a1d20] hover:bg-[#f7f7f8]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {/* Quick presets */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => applyPreset("upToToday")}
              className="btn-secondary px-2.5 py-1 text-xs"
            >
              Up to today
            </button>
            <button
              type="button"
              onClick={() => applyPreset("last7")}
              className="btn-secondary px-2.5 py-1 text-xs"
            >
              Last 7 days
            </button>
            <button
              type="button"
              onClick={() => applyPreset("thisMonth")}
              className="btn-secondary px-2.5 py-1 text-xs"
            >
              This month
            </button>
            <button
              type="button"
              onClick={() => applyPreset("lastMonth")}
              className="btn-secondary px-2.5 py-1 text-xs"
            >
              Last month
            </button>
            <button
              type="button"
              onClick={() => applyPreset("all")}
              className="btn-secondary px-2.5 py-1 text-xs"
            >
              All dates
            </button>
          </div>

          {/* Date inputs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="export-from-date"
                className="block text-sm font-medium text-[#1a1d20] mb-1"
              >
                From Date <span className="text-xs font-normal text-[#6b7280]">(optional)</span>
              </label>
              <DatePickerInput
                id="export-from-date"
                value={fromDate}
                max={toDate || undefined}
                onChange={setFromDate}
              />
              <p className="mt-1 text-xs text-[#6b7280]">
                Leave blank to include all earlier entries.
              </p>
            </div>

            <div>
              <label
                htmlFor="export-to-date"
                className="block text-sm font-medium text-[#1a1d20] mb-1"
              >
                Up to Date
              </label>
              <DatePickerInput
                id="export-to-date"
                value={toDate}
                min={fromDate || undefined}
                onChange={setToDate}
              />
              <p className="mt-1 text-xs text-[#6b7280]">
                Includes entries dated on or before this date.
              </p>
            </div>
          </div>

          {/* Sort order in Excel */}
          <div>
            <label
              htmlFor="export-sort-order"
              className="block text-sm font-medium text-[#1a1d20] mb-1"
            >
              Row order in Excel
            </label>
            <select
              id="export-sort-order"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value as "asc" | "desc")}
              className="input-control text-sm"
            >
              <option value="asc">Date &amp; S.No ascending (oldest first, 1 → N)</option>
              <option value="desc">Date &amp; S.No descending (newest first)</option>
            </select>
          </div>

          {/* Optional search/party filter toggle */}
          {hasSearchOrParty && (
            <label className="flex items-start gap-2.5 text-sm text-[#1a1d20] cursor-pointer select-none pt-1">
              <input
                type="checkbox"
                checked={applySearchFilters}
                onChange={(e) => setApplySearchFilters(e.target.checked)}
                className="mt-0.5 rounded border-[#c9cdd4]"
              />
              <span>
                Also apply active filters
                {filters.q.trim() ? ` (search: "${filters.q.trim()}")` : ""}
                {filters.party.trim() ? ` (${partyLabel}: "${filters.party.trim()}")` : ""}
              </span>
            </label>
          )}

          {/* Error */}
          {(dateError || error) && (
            <div
              role="alert"
              className="flex items-start gap-2 p-3 rounded-md border border-[#fecaca] bg-[#fef2f2] text-sm text-[#b91c1c]"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{dateError || error}</span>
            </div>
          )}

          {/* Summary */}
          {!dateError && (
            <div className="rounded-md bg-[#f7f7f8] border border-[#e2e4e8] px-3.5 py-2.5 text-sm text-[#525866] flex items-center justify-between gap-2">
              <span>
                {fromDate && toDate
                  ? `${formatDisplayDate(fromDate)} to ${formatDisplayDate(toDate)}`
                  : !fromDate && toDate
                    ? `All entries up to ${formatDisplayDate(toDate)}`
                    : fromDate && !toDate
                      ? `From ${formatDisplayDate(fromDate)} onwards`
                      : "All saved entries"}
              </span>
              <span className="font-semibold text-[#1a1d20] tabular-nums whitespace-nowrap">
                {loadingCount
                  ? "Counting…"
                  : `${count} ${count === 1 ? "record" : "records"}`}
              </span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-[#f7f7f8] border-t border-[#e2e4e8] flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            disabled={downloading}
            className="btn-secondary px-4 py-2 text-sm"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleDownload("pdf")}
            disabled={downloading || loadingCount || Boolean(dateError) || count === 0}
            className="btn-secondary inline-flex items-center gap-1.5 px-4 py-2 text-sm"
          >
            <FileText className="w-4 h-4 text-[#dc2626]" />
            <span>{downloading ? "Generating…" : "Download PDF"}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleDownload("xlsx")}
            disabled={downloading || loadingCount || Boolean(dateError) || count === 0}
            className="btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-sm"
          >
            <Download className="w-4 h-4" />
            <span>{downloading ? "Generating…" : "Download Excel"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
