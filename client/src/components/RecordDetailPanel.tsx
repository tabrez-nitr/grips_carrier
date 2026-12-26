"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { CalendarPlus, Pencil, Trash2, X } from "lucide-react";
import { formatDisplayDate } from "@/lib/dates";
import { formatRupees } from "@/lib/money";
import type { VehicleEntry } from "@/lib/types";
import { ConfirmDialog } from "./ConfirmDialog";

interface RecordDetailPanelProps {
  entry: VehicleEntry | null;
  partyLabel: string;
  onClose: () => void;
  onDelete: (entry: VehicleEntry) => Promise<void>;
}

function DetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5 sm:py-2 border-b border-[#f0f1f3] last:border-b-0">
      <dt className="text-xs sm:text-sm text-[#525866] shrink-0">{label}</dt>
      <dd className="text-xs sm:text-sm font-medium text-[#1a1d20] text-right tabular-nums break-words min-w-0">
        {value}
      </dd>
    </div>
  );
}

function MarkerBadge({ marker }: { marker: "green" | "yellow" | null }) {
  if (!marker) return null;
  if (marker === "green") {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-[#dcfce7] text-[#166534] border border-[#86efac]">
        Green
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-[#fef9c3] text-[#854d0e] border border-[#fde047]">
      Yellow
    </span>
  );
}

export function RecordDetailPanel({
  entry,
  partyLabel,
  onClose,
  onDelete,
}: RecordDetailPanelProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [renderedEntry, setRenderedEntry] = useState<VehicleEntry | null>(entry);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (entry) {
      setRenderedEntry(entry);
      const raf = window.requestAnimationFrame(() => setVisible(true));
      return () => window.cancelAnimationFrame(raf);
    }
    setVisible(false);
    const timer = window.setTimeout(() => setRenderedEntry(null), 200);
    return () => window.clearTimeout(timer);
  }, [entry]);

  useEffect(() => {
    setDeleteError(null);
    setConfirmOpen(false);
  }, [entry?.id]);

  useEffect(() => {
    if (!entry) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !confirmOpen) {
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [entry, confirmOpen, onClose]);

  if (!renderedEntry) return null;

  const activeEntry = entry ?? renderedEntry;

  async function handleConfirmDelete() {
    setDeleting(true);
    setDeleteError(null);
    try {
      await onDelete(activeEntry);
      setConfirmOpen(false);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Failed to delete entry.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      {/* Blurred backdrop */}
      <div
        className={`fixed inset-0 z-40 bg-black/35 backdrop-blur-sm transition-opacity duration-200 ease-out lg:bg-black/20 ${
          visible ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Mobile: centered animated popup | Desktop (lg+): right-hand slide-over drawer */}
      <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 lg:p-0 lg:justify-end pointer-events-none">
        <aside
          role="dialog"
          aria-modal="true"
          aria-label={`Details for ${activeEntry.vehicle_no}`}
          className={`pointer-events-auto w-full max-w-[460px] max-h-[88vh] rounded-2xl border border-[#e5e7eb] bg-white shadow-2xl flex flex-col overflow-hidden transition-all duration-200 ease-out lg:max-w-[440px] lg:h-full lg:max-h-none lg:rounded-none lg:border-y-0 lg:border-r-0 lg:border-l ${
            visible
              ? "opacity-100 scale-100 translate-y-0 lg:translate-x-0"
              : "opacity-0 scale-95 translate-y-4 lg:scale-100 lg:translate-y-0 lg:translate-x-full"
          }`}
        >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3 sm:py-4 border-b border-[#e2e4e8] flex items-start justify-between gap-3 bg-white">
          <div className="min-w-0">
            <p className="text-[11px] sm:text-xs font-medium text-[#525866] uppercase tracking-wide tabular-nums">
              S.No #{activeEntry.serial_no}
            </p>
            <h2 className="mt-0.5 text-lg sm:text-xl font-bold text-[#1a1d20] tracking-tight break-words">
              {activeEntry.vehicle_no}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close details panel"
            className="p-2 rounded-md border border-[#e2e4e8] text-[#525866] hover:text-[#1a1d20] hover:bg-[#f7f7f8] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Action bar */}
        <div className="px-4 sm:px-5 py-3 bg-[#f7f7f8] border-b border-[#e2e4e8] flex flex-wrap items-center gap-2">
          <Link
            href={`/entries/edit/?id=${activeEntry.id}`}
            className="btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm no-underline"
          >
            <Pencil className="w-3.5 h-3.5" />
            <span>Edit</span>
          </Link>
          <Link
            href={`/entries/edit/?id=${activeEntry.id}&focus=payment_date`}
            className="btn-secondary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm no-underline"
          >
            <CalendarPlus className="w-3.5 h-3.5" />
            <span>{activeEntry.payment_date ? "Edit payment date" : "Add payment date"}</span>
          </Link>
        </div>

        {/* Scrollable details */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-5 space-y-6">
          {deleteError && (
            <div className="p-3 rounded-md border border-[#fecaca] bg-[#fef2f2] text-sm text-[#b91c1c]">
              {deleteError}
            </div>
          )}

          {/* Section 1: Vehicle details */}
          <section>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#525866] mb-2">
              Vehicle details
            </h3>
            <dl className="border border-[#e2e4e8] rounded-md px-3.5 bg-white">
              <DetailRow label="S.No" value={`#${activeEntry.serial_no}`} />
              <DetailRow label="Date" value={formatDisplayDate(activeEntry.entry_date)} />
              <DetailRow label="Vehicle No." value={activeEntry.vehicle_no} />
              <DetailRow label="L/R" value={activeEntry.lr_no ?? "—"} />
              <DetailRow label={partyLabel} value={activeEntry.party_name ?? "—"} />
              <DetailRow label="Rate" value={formatRupees(activeEntry.rate_paise)} />
            </dl>
          </section>

          {/* Section 2: Amounts */}
          <section>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#525866] mb-2">
              Amounts
            </h3>
            <dl className="border border-[#e2e4e8] rounded-md px-3.5 bg-white">
              <DetailRow label="Cash" value={formatRupees(activeEntry.cash_paise)} />
              <DetailRow label="Diesel" value={formatRupees(activeEntry.diesel_paise)} />
              <DetailRow label="TC" value={formatRupees(activeEntry.tc_paise)} />
              <DetailRow label="TDS" value={formatRupees(activeEntry.tds_paise)} />
              <DetailRow label="Extra" value={formatRupees(activeEntry.extra_paise)} />
              <DetailRow
                label="A/C (Account)"
                value={
                  <span className="inline-flex items-center gap-2 justify-end flex-wrap">
                    <MarkerBadge marker={activeEntry.account_marker} />
                    <span>{formatRupees(activeEntry.account_paise)}</span>
                  </span>
                }
              />
              <DetailRow
                label="Total Advance"
                value={
                  <span className="font-bold text-[#1a1d20]">
                    {formatRupees(activeEntry.total_advance_paise)}
                  </span>
                }
              />
            </dl>
          </section>

          {/* Section 3: Payment and remarks */}
          <section>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#525866] mb-2">
              Payment and remarks
            </h3>
            <dl className="border border-[#e2e4e8] rounded-md px-3.5 bg-white">
              <DetailRow
                label="Payment Date"
                value={
                  activeEntry.payment_date
                    ? formatDisplayDate(activeEntry.payment_date)
                    : "Not entered"
                }
              />
              <div className="py-2.5">
                <dt className="text-sm text-[#525866]">Remarks</dt>
                <dd className="mt-1 text-sm text-[#1a1d20] whitespace-pre-wrap break-words">
                  {activeEntry.remarks ?? "—"}
                </dd>
              </div>
            </dl>
          </section>

          {/* Danger zone */}
          <div className="pt-2 border-t border-[#e2e4e8]">
            <button
              type="button"
              onClick={() => setConfirmOpen(true)}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-[#b91c1c] hover:text-[#991b1b] py-1.5"
            >
              <Trash2 className="w-4 h-4" />
              <span>Delete entry</span>
            </button>
          </div>
        </div>
        </aside>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title={`Delete entry #${activeEntry.serial_no}?`}
        description={`This will permanently remove vehicle ${activeEntry.vehicle_no} dated ${formatDisplayDate(
          activeEntry.entry_date
        )}. Its serial number (#${activeEntry.serial_no}) will not be reused.`}
        confirmLabel="Delete entry"
        destructive
        busy={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmOpen(false)}
      />
    </>
  );
}
