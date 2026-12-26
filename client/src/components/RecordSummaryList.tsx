"use client";

import React from "react";
import { ChevronRight } from "lucide-react";
import { formatDisplayDate } from "@/lib/dates";
import { formatRupees } from "@/lib/money";
import type { VehicleEntry } from "@/lib/types";

interface RecordSummaryListProps {
  entries: VehicleEntry[];
  partyLabel: string;
  selectedId?: number | null;
  onSelect: (entry: VehicleEntry) => void;
  emptyTitle?: string;
  emptyDescription?: string;
}

export function RecordSummaryList({
  entries,
  partyLabel,
  selectedId,
  onSelect,
  emptyTitle = "No entries found",
  emptyDescription = "Try adjusting your filters or add a new vehicle entry.",
}: RecordSummaryListProps) {
  if (entries.length === 0) {
    return (
      <div className="border border-[#e2e4e8] bg-[#f7f7f8] rounded-lg px-6 py-12 text-center">
        <p className="text-[15px] font-medium text-[#1a1d20]">{emptyTitle}</p>
        <p className="mt-1 text-sm text-[#525866]">{emptyDescription}</p>
      </div>
    );
  }

  return (
    <ul
      role="list"
      aria-label="Vehicle register entries"
      className="divide-y divide-[#e2e4e8] border-t border-b border-[#e2e4e8] bg-white"
    >
      {entries.map((entry) => {
        const isSelected = selectedId === entry.id;
        return (
          <li key={entry.id}>
            <div
              onClick={() => onSelect(entry)}
              className={`group flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-4 px-3 sm:px-4 py-2.5 sm:py-3.5 transition-colors cursor-pointer ${
                isSelected
                  ? "bg-[#fff4ea] border-l-2 border-l-[#f6821f]"
                  : "hover:bg-[#f7f7f8]"
              }`}
            >
              {/* Left block: Vehicle No. bold, grouped S.No / Date / L/R, optional party */}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="text-[14px] sm:text-[16px] font-bold text-[#1a1d20] tracking-tight break-words">
                    {entry.vehicle_no}
                  </span>
                  {entry.party_name && (
                    <span className="inline-flex items-center px-1.5 sm:px-2 py-0.5 rounded bg-[#f3f4f6] text-[11px] sm:text-xs font-medium text-[#374151]">
                      <span className="sr-only">{partyLabel}: </span>
                      {entry.party_name}
                    </span>
                  )}
                </div>

                <div className="mt-0.5 sm:mt-1 flex flex-wrap items-center gap-x-2 sm:gap-x-3 gap-y-0.5 text-[11px] sm:text-[13px] text-[#525866] tabular-nums">
                  <span>S.No #{entry.serial_no}</span>
                  <span aria-hidden="true" className="text-[#c9cdd4]">
                    •
                  </span>
                  <span>{formatDisplayDate(entry.entry_date)}</span>
                  {entry.lr_no && (
                    <>
                      <span aria-hidden="true" className="text-[#c9cdd4]">
                        •
                      </span>
                      <span>L/R {entry.lr_no}</span>
                    </>
                  )}
                  {entry.payment_date && (
                    <>
                      <span aria-hidden="true" className="text-[#c9cdd4]">
                        •
                      </span>
                      <span className="text-[#166534]">
                        Paid {formatDisplayDate(entry.payment_date)}
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* Right block: Total Advance + accessible View details action */}
              <div className="flex items-center justify-between sm:justify-end gap-3 sm:gap-4 shrink-0 pt-1.5 sm:pt-0 border-t border-[#f0f1f3] sm:border-t-0">
                <div className="text-left sm:text-right">
                  <p className="text-[10px] sm:text-[11px] uppercase tracking-wide text-[#6b7280] font-medium">
                    Total Advance
                  </p>
                  <p className="text-[13px] sm:text-[15px] font-semibold text-[#1a1d20] tabular-nums">
                    {formatRupees(entry.total_advance_paise, "Not entered")}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelect(entry);
                  }}
                  aria-label={`View details for ${entry.vehicle_no}, serial number ${entry.serial_no}`}
                  className="inline-flex items-center gap-0.5 sm:gap-1 text-xs sm:text-sm font-medium text-[#0051c3] hover:text-[#003e96] whitespace-nowrap py-1 px-1.5 rounded hover:bg-[#eff6ff]"
                >
                  <span>View details</span>
                  <ChevronRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </button>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
