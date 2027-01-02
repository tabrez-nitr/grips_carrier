"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, CheckCircle2, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { ExportExcelModal } from "@/components/ExportExcelModal";
import { FilterBar } from "@/components/FilterBar";
import { RecordDetailPanel } from "@/components/RecordDetailPanel";
import { RecordSummaryList } from "@/components/RecordSummaryList";
import { api, ApiError } from "@/lib/api";
import { todayKolkataISO } from "@/lib/dates";
import type { AppSettings, EntryFilters, VehicleEntry } from "@/lib/types";

const DEFAULT_FILTERS: EntryFilters = {
  q: "",
  from_date: "",
  to_date: "",
  party: "",
  sort_by: "date",
  sort_dir: "desc",
  page: 1,
  page_size: 20,
};

const STORAGE_KEY = "tr_register_filters_v1";

function loadSavedFilters(): EntryFilters {
  if (typeof window === "undefined") return DEFAULT_FILTERS;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_FILTERS;
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_FILTERS, ...parsed };
  } catch {
    return DEFAULT_FILTERS;
  }
}

function RegisterContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [filters, setFilters] = useState<EntryFilters>(DEFAULT_FILTERS);
  const [filtersLoaded, setFiltersLoaded] = useState(false);

  const [entries, setEntries] = useState<VehicleEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [parties, setParties] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [selectedEntry, setSelectedEntry] = useState<VehicleEntry | null>(null);
  const [exportOpen, setExportOpen] = useState(false);

  const dateError =
    filters.from_date && filters.to_date && filters.from_date > filters.to_date
      ? "From Date cannot be after To Date."
      : null;

  // Restore saved filters once on mount
  useEffect(() => {
    setFilters(loadSavedFilters());
    setFiltersLoaded(true);
  }, []);

  // Persist filters across navigation
  useEffect(() => {
    if (!filtersLoaded) return;
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(filters));
    } catch {
      // ignore storage errors
    }
  }, [filters, filtersLoaded]);

  // Handle toast + selected query param when returning from create/edit
  useEffect(() => {
    if (!settings) return;
    const toastParam = searchParams.get("toast");
    if (toastParam === "created") {
      setToast("New vehicle entry saved.");
    } else if (toastParam === "updated") {
      setToast("Entry changes saved.");
    }

    const selectedParam = searchParams.get("selected");
    if (selectedParam) {
      const id = Number(selectedParam);
      if (Number.isFinite(id) && id > 0) {
        api
          .getEntry(id)
          .then((entry) => setSelectedEntry(entry))
          .catch(() => {});
      }
    }
  }, [searchParams, settings]);

  const fetchList = useCallback(async (activeFilters: EntryFilters) => {
    if (
      activeFilters.from_date &&
      activeFilters.to_date &&
      activeFilters.from_date > activeFilters.to_date
    ) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await api.listEntries(activeFilters);
      setEntries(res.items);
      setTotal(res.total);
      setTotalPages(res.total_pages);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        router.replace("/login/");
        return;
      }
      setError(err instanceof Error ? err.message : "Failed to load entries.");
    } finally {
      setLoading(false);
    }
  }, [router]);

  const fetchParties = useCallback(async () => {
    try {
      const res = await api.lookupParties();
      setParties(res.parties);
    } catch {
      // non-fatal
    }
  }, []);

  useEffect(() => {
    if (!settings || !filtersLoaded) return;
    if (!filters.q.trim()) {
      void fetchList(filters);
      return;
    }
    const timer = window.setTimeout(() => {
      void fetchList(filters);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [settings, filters, filtersLoaded, fetchList]);

  useEffect(() => {
    if (!settings) return;
    fetchParties();
  }, [settings, fetchParties]);

  // Refresh Register automatically after reconnecting to the primary node
  useEffect(() => {
    if (!settings || !filtersLoaded) return;
    function onMirrorSynced() {
      void fetchList(filters);
    }
    window.addEventListener("tr-mirror-synced", onMirrorSynced);
    return () => window.removeEventListener("tr-mirror-synced", onMirrorSynced);
  }, [settings, filters, filtersLoaded, fetchList]);

  function handleFilterChange(patch: Partial<EntryFilters>) {
    setFilters((prev) => ({ ...prev, ...patch }));
  }

  function handleClearFilters() {
    setFilters(DEFAULT_FILTERS);
    setToast(null);
  }

  async function handleDelete(entry: VehicleEntry) {
    await api.deleteEntry(entry.id);
    setSelectedEntry(null);
    setToast(`Deleted entry ${entry.serial_no} (${entry.vehicle_no}).`);
    fetchList(filters);
    fetchParties();
  }

  function handleDownloadExcel() {
    setError(null);
    setExportOpen(true);
  }

  const partyLabel = settings?.party_label ?? "Party Name";
  const todayIso = settings?.today_ist ?? todayKolkataISO();

  return (
    <AppShell onReady={({ settings: s }) => setSettings(s)}>
      <div className="space-y-4 sm:space-y-5">
        {/* Heading row */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-[#1a1d20] tracking-tight">
              Vehicle register
            </h1>
          </div>

          <Link
            href="/entries/new/"
            className="btn-primary inline-flex items-center justify-center gap-1.5 px-3.5 sm:px-4 py-2 sm:py-2.5 text-xs sm:text-sm no-underline whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" strokeWidth={2.5} />
            <span>New entry</span>
          </Link>
        </div>

        {/* Toast banner */}
        {toast && (
          <div
            role="status"
            className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-md border border-[#86efac] bg-[#dcfce7] text-sm text-[#166534]"
          >
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{toast}</span>
            </span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-xs font-medium underline hover:no-underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Filter bar */}
        <FilterBar
          filters={filters}
          partyLabel={partyLabel}
          parties={parties}
          todayIso={todayIso}
          onChange={handleFilterChange}
          onClear={handleClearFilters}
          onDownload={handleDownloadExcel}
          exportDisabled={loading}
          dateError={dateError}
        />

        {/* Error banner */}
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3.5 rounded-md border border-[#fecaca] bg-[#fef2f2] text-sm text-[#b91c1c]"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* Record summary list */}
        {loading ? (
          <div className="border-t border-b border-[#e2e4e8] divide-y divide-[#e2e4e8]">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="px-4 py-4 animate-pulse flex justify-between gap-4">
                <div className="space-y-2 flex-1">
                  <div className="h-4 w-36 bg-[#e5e7eb] rounded" />
                  <div className="h-3 w-56 bg-[#f3f4f6] rounded" />
                </div>
                <div className="h-8 w-24 bg-[#f3f4f6] rounded" />
              </div>
            ))}
          </div>
        ) : (
          <RecordSummaryList
            entries={entries}
            partyLabel={partyLabel}
            selectedId={selectedEntry?.id ?? null}
            onSelect={(entry) => setSelectedEntry(entry)}
          />
        )}

        {/* Pagination */}
        {!loading && total > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
            <p className="text-xs text-[#525866] tabular-nums">
              Showing page {filters.page} of {totalPages} ({total} total)
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleFilterChange({ page: Math.max(1, filters.page - 1) })}
                disabled={filters.page <= 1}
                className="btn-secondary inline-flex items-center gap-1 px-3 py-1.5 text-sm"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Previous</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  handleFilterChange({ page: Math.min(totalPages, filters.page + 1) })
                }
                disabled={filters.page >= totalPages}
                className="btn-secondary inline-flex items-center gap-1 px-3 py-1.5 text-sm"
              >
                <span>Next</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Record details panel */}
      <RecordDetailPanel
        entry={selectedEntry}
        partyLabel={partyLabel}
        onClose={() => setSelectedEntry(null)}
        onDelete={handleDelete}
      />

      {/* Date-range Excel export modal */}
      <ExportExcelModal
        open={exportOpen}
        filters={filters}
        todayIso={todayIso}
        partyLabel={partyLabel}
        onClose={() => setExportOpen(false)}
        onSuccess={(msg) => setToast(msg)}
        onUnauthorized={() => router.replace("/login/")}
      />
    </AppShell>
  );
}

export default function RegisterPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#f8fafc] flex flex-col items-center justify-center gap-3 p-6 text-sm text-[#4b5563]">
          <img
            src="/logo.png?v=5"
            alt="Grips Carrier"
            className="w-20 h-20 rounded-2xl object-cover shadow-sm"
          />
          <div className="h-5 w-5 rounded-full border-2 border-[#e5e7eb] border-t-[#f57c1f] animate-spin" />
          <span>Loading Grips Carrier…</span>
        </div>
      }
    >
      <RegisterContent />
    </Suspense>
  );
}
