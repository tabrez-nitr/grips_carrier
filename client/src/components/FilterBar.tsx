"use client";

import React, { useState } from "react";
import { Download, Filter, RotateCcw, Search } from "lucide-react";
import { addDaysISO, getMonthStartISO, getPrevMonthRange } from "@/lib/dates";
import type { EntryFilters } from "@/lib/types";
import { DatePickerInput } from "./DatePickerInput";

interface FilterBarProps {
  filters: EntryFilters;
  partyLabel: string;
  parties: string[];
  todayIso: string;
  showPresets?: boolean;
  onChange: (patch: Partial<EntryFilters>) => void;
  onClear: () => void;
  onDownload: () => void;
  downloading?: boolean;
  exportDisabled?: boolean;
  dateError?: string | null;
}

export function FilterBar({
  filters,
  partyLabel,
  parties,
  todayIso,
  showPresets = false,
  onChange,
  onClear,
  onDownload,
  downloading = false,
  exportDisabled = false,
  dateError = null,
}: FilterBarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);

  const activeFilterCount =
    (filters.q.trim() ? 1 : 0) +
    (filters.from_date ? 1 : 0) +
    (filters.to_date ? 1 : 0) +
    (filters.party ? 1 : 0);

  function applyPreset(preset: "today" | "last7" | "thisMonth" | "lastMonth") {
    if (preset === "today") {
      onChange({ from_date: todayIso, to_date: todayIso, page: 1 });
    } else if (preset === "last7") {
      onChange({ from_date: addDaysISO(todayIso, -6), to_date: todayIso, page: 1 });
    } else if (preset === "thisMonth") {
      onChange({ from_date: getMonthStartISO(todayIso), to_date: todayIso, page: 1 });
    } else if (preset === "lastMonth") {
      const range = getPrevMonthRange(todayIso);
      onChange({ from_date: range.from, to_date: range.to, page: 1 });
    }
  }

  return (
    <section
      aria-label="Search and filters"
      className="bg-[#f7f7f8] border border-[#e2e4e8] rounded-lg p-3 sm:p-4"
    >
      {/* Mobile toggle row */}
      <div className="flex sm:hidden items-center gap-2">
        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-expanded={mobileOpen}
          className="btn-secondary flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 text-sm"
        >
          <Filter className="w-4 h-4" />
          <span>
            Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
          </span>
        </button>

        <button
          type="button"
          onClick={onDownload}
          disabled={downloading || exportDisabled}
          className="btn-secondary inline-flex items-center justify-center gap-1.5 px-3 py-2 text-sm whitespace-nowrap"
        >
          <Download className="w-4 h-4" />
          <span>{downloading ? "Exporting…" : "Export"}</span>
        </button>
      </div>

      {/* Filter fields: always visible on sm+, collapsible on phones */}
      <div className={`${mobileOpen ? "block mt-3" : "hidden"} sm:block`}>
        {showPresets && (
          <div className="flex flex-wrap items-center gap-2 mb-3 pb-3 border-b border-[#e2e4e8]">
            <span className="text-xs font-medium text-[#525866] mr-1">
              Quick dates:
            </span>
            <button
              type="button"
              onClick={() => applyPreset("today")}
              className="btn-secondary px-2.5 py-1 text-xs"
            >
              Today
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
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
          {/* Search */}
          <div className="lg:col-span-3">
            <label
              htmlFor="filter-search"
              className="block text-xs font-medium text-[#525866] mb-1"
            >
              Search vehicle no. or L/R
            </label>
            <div className="relative">
              <Search
                aria-hidden="true"
                className="w-4 h-4 text-[#6b7280] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              />
              <input
                id="filter-search"
                type="search"
                value={filters.q}
                onChange={(e) => onChange({ q: e.target.value, page: 1 })}
                placeholder="e.g. TEST001 or 003462"
                className="input-control pl-9 text-sm"
              />
            </div>
          </div>

          {/* From Date */}
          <div className={`${mobileMoreOpen ? "block" : "hidden"} sm:block lg:col-span-3`}>
            <label
              htmlFor="filter-from-date"
              className="block text-xs font-medium text-[#525866] mb-1"
            >
              From Date
            </label>
            <DatePickerInput
              id="filter-from-date"
              value={filters.from_date}
              max={filters.to_date || undefined}
              onChange={(val) => onChange({ from_date: val, page: 1 })}
              className="text-sm"
            />
          </div>

          {/* To Date */}
          <div className={`${mobileMoreOpen ? "block" : "hidden"} sm:block lg:col-span-3`}>
            <label
              htmlFor="filter-to-date"
              className="block text-xs font-medium text-[#525866] mb-1"
            >
              Up to Date
            </label>
            <DatePickerInput
              id="filter-to-date"
              value={filters.to_date}
              min={filters.from_date || undefined}
              onChange={(val) => onChange({ to_date: val, page: 1 })}
              className="text-sm"
            />
          </div>

          {/* Party filter */}
          <div className={`${mobileMoreOpen ? "block" : "hidden"} sm:block lg:col-span-2`}>
            <label
              htmlFor="filter-party"
              className="block text-xs font-medium text-[#525866] mb-1"
            >
              {partyLabel}
            </label>
            <select
              id="filter-party"
              value={filters.party}
              onChange={(e) => onChange({ party: e.target.value, page: 1 })}
              className="input-control text-sm"
            >
              <option value="">All</option>
              {parties.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>

          {/* Actions: More toggle on mobile, Clear on desktop */}
          <div className="lg:col-span-1 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileMoreOpen((prev) => !prev)}
              aria-expanded={mobileMoreOpen}
              className="btn-secondary sm:hidden inline-flex items-center justify-center gap-1.5 px-3 py-2 text-sm flex-1 whitespace-nowrap"
            >
              <span>{mobileMoreOpen ? "Less" : "More"}</span>
            </button>
            <button
              type="button"
              onClick={onClear}
              className={`${mobileMoreOpen ? "inline-flex" : "hidden"} sm:inline-flex btn-secondary items-center justify-center gap-1.5 px-3 py-2 text-sm flex-1 whitespace-nowrap`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          </div>
        </div>

        {/* Bottom row: Clear filters label + Download Excel on sm+ */}
        <div className="mt-3 pt-3 border-t border-[#e2e4e8] hidden sm:flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center gap-2">
              <label
                htmlFor="filter-sort"
                className="text-xs font-medium text-[#525866] whitespace-nowrap"
              >
                Sort by
              </label>
              <select
                id="filter-sort"
                value={`${filters.sort_by}:${filters.sort_dir}`}
                onChange={(e) => {
                  const [sort_by, sort_dir] = e.target.value.split(":") as [
                    EntryFilters["sort_by"],
                    EntryFilters["sort_dir"],
                  ];
                  onChange({ sort_by, sort_dir, page: 1 });
                }}
                className="input-control py-1.5 px-2.5 text-xs w-auto"
              >
                <option value="date:desc">Date (newest first)</option>
                <option value="date:asc">Date (oldest first)</option>
                <option value="serial_no:desc">S.No (high to low)</option>
                <option value="serial_no:asc">S.No (low to high)</option>
                <option value="vehicle_no:asc">Vehicle No. (A–Z)</option>
                <option value="total_advance:desc">Total Advance (high to low)</option>
                <option value="payment_date:desc">Payment Date (newest first)</option>
              </select>
            </div>
          </div>

          <button
            type="button"
            onClick={onDownload}
            disabled={downloading || exportDisabled}
            className="btn-secondary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>{downloading ? "Preparing…" : "Export (Excel / PDF)"}</span>
          </button>
        </div>

        {/* Mobile sort select */}
        <div className={`${mobileMoreOpen ? "block" : "hidden"} mt-3 sm:hidden`}>
          <label
            htmlFor="filter-sort-mobile"
            className="block text-xs font-medium text-[#525866] mb-1"
          >
            Sort by
          </label>
          <select
            id="filter-sort-mobile"
            value={`${filters.sort_by}:${filters.sort_dir}`}
            onChange={(e) => {
              const [sort_by, sort_dir] = e.target.value.split(":") as [
                EntryFilters["sort_by"],
                EntryFilters["sort_dir"],
              ];
              onChange({ sort_by, sort_dir, page: 1 });
            }}
            className="input-control text-sm"
          >
            <option value="date:desc">Date (newest first)</option>
            <option value="date:asc">Date (oldest first)</option>
            <option value="serial_no:desc">S.No (high to low)</option>
            <option value="serial_no:asc">S.No (low to high)</option>
            <option value="vehicle_no:asc">Vehicle No. (A–Z)</option>
            <option value="total_advance:desc">Total Advance (high to low)</option>
            <option value="payment_date:desc">Payment Date (newest first)</option>
          </select>
        </div>

        {dateError && (
          <p role="alert" className="mt-2.5 text-sm font-medium text-[#b91c1c]">
            {dateError}
          </p>
        )}
      </div>
    </section>
  );
}
