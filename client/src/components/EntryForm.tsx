"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, CalendarCheck, CheckCircle2, IndianRupee, Plus, Save, Truck } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { paiseToInput, validateAmountInput } from "@/lib/money";
import type { EntryFormData, VehicleEntry } from "@/lib/types";
import { ConfirmDialog } from "./ConfirmDialog";
import { DatePickerInput } from "./DatePickerInput";

interface EntryFormProps {
  mode: "create" | "edit";
  partyLabel: string;
  defaultDate: string;
  nextSerialPreview?: number;
  initialEntry?: VehicleEntry;
  focusField?: string | null;
}

function makeInitialFormData(
  mode: "create" | "edit",
  defaultDate: string,
  entry?: VehicleEntry,
  nextSerialPreview?: number
): EntryFormData {
  if (mode === "edit" && entry) {
    return {
      serial_no: String(entry.serial_no),
      entry_date: entry.entry_date,
      vehicle_no: entry.vehicle_no,
      lr_no: entry.lr_no ?? "",
      party_name: entry.party_name ?? "",
      rate: paiseToInput(entry.rate_paise),
      cash: paiseToInput(entry.cash_paise),
      diesel: paiseToInput(entry.diesel_paise),
      tc: paiseToInput(entry.tc_paise),
      tds: paiseToInput(entry.tds_paise),
      extra: paiseToInput(entry.extra_paise),
      account: paiseToInput(entry.account_paise),
      account_marker: entry.account_marker ?? "",
      total_advance: paiseToInput(entry.total_advance_paise),
      payment_date: entry.payment_date ?? "",
      remarks: entry.remarks ?? "",
    };
  }
  return {
    serial_no: nextSerialPreview ? String(nextSerialPreview) : "",
    entry_date: defaultDate,
    vehicle_no: "",
    lr_no: "",
    party_name: "",
    rate: "",
    cash: "",
    diesel: "",
    tc: "",
    tds: "",
    extra: "",
    account: "",
    account_marker: "",
    total_advance: "",
    payment_date: "",
    remarks: "",
  };
}

function AmountField({
  id,
  label,
  value,
  error,
  onChange,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  error?: string;
  onChange: (value: string) => void;
  hint?: string;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-[#1a1d20] mb-1">
        {label}
      </label>
      <div className="relative">
        <span
          aria-hidden="true"
          className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-[#525866] font-medium pointer-events-none"
        >
          ₹
        </span>
        <input
          id={id}
          type="text"
          inputMode="decimal"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="0.00"
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
          className={`input-control pl-8 tabular-nums ${
            error ? "border-[#dc2626]" : ""
          }`}
        />
      </div>
      {error && (
        <p id={`${id}-error`} className="mt-1 text-xs font-medium text-[#b91c1c]">
          {error}
        </p>
      )}
      {!error && hint && (
        <p id={`${id}-hint`} className="mt-1 text-xs text-[#6b7280]">
          {hint}
        </p>
      )}
    </div>
  );
}

export function EntryForm({
  mode,
  partyLabel,
  defaultDate,
  nextSerialPreview,
  initialEntry,
  focusField,
}: EntryFormProps) {
  const router = useRouter();
  const initialSnapshot = useMemo(
    () => makeInitialFormData(mode, defaultDate, initialEntry, nextSerialPreview),
    [mode, defaultDate, initialEntry, nextSerialPreview]
  );

  const [form, setForm] = useState<EntryFormData>(initialSnapshot);
  const [baseline, setBaseline] = useState<string>(JSON.stringify(initialSnapshot));
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [vehicleSuggestions, setVehicleSuggestions] = useState<string[]>([]);
  const [partySuggestions, setPartySuggestions] = useState<string[]>([]);
  const [discardOpen, setDiscardOpen] = useState(false);
  const paymentDateRef = useRef<HTMLButtonElement>(null);
  const vehicleInputRef = useRef<HTMLInputElement>(null);

  const isDirty = JSON.stringify(form) !== baseline;

  // Focus Payment Date when navigated from "Add payment date"
  useEffect(() => {
    if (focusField === "payment_date" && paymentDateRef.current) {
      paymentDateRef.current.focus();
      paymentDateRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [focusField]);

  // Warn before browser tab close / reload when dirty
  useEffect(() => {
    if (!isDirty) return;
    function handleBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = "";
    }
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  // Load party suggestions once
  useEffect(() => {
    api
      .lookupParties()
      .then((res) => setPartySuggestions(res.parties))
      .catch(() => {});
  }, []);

  // Load vehicle autocomplete suggestions as user types
  useEffect(() => {
    const timer = window.setTimeout(() => {
      api
        .lookupVehicles(form.vehicle_no)
        .then((res) => setVehicleSuggestions(res.vehicles))
        .catch(() => {});
    }, 180);
    return () => window.clearTimeout(timer);
  }, [form.vehicle_no]);

  function setField<K extends keyof EntryFormData>(key: K, value: EntryFormData[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (fieldErrors[key]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
    if (submitError) setSubmitError(null);
    if (successMsg) setSuccessMsg(null);
  }

  function validateClient(): Record<string, string> {
    const errs: Record<string, string> = {};
    const snoRaw = form.serial_no.trim();
    if (snoRaw !== "" && (!/^\d+$/.test(snoRaw) || Number(snoRaw) < 1)) {
      errs.serial_no = "S.No must be a positive whole number.";
    }
    if (!form.entry_date) errs.entry_date = "Date is required.";
    if (!form.vehicle_no.trim()) errs.vehicle_no = "Vehicle No. is required.";

    const amountChecks: Array<[keyof EntryFormData, string]> = [
      ["rate", "Rate"],
      ["cash", "Cash"],
      ["diesel", "Diesel"],
      ["tc", "TC"],
      ["tds", "TDS"],
      ["extra", "Extra"],
      ["account", "A/C (Account)"],
      ["total_advance", "Total Advance"],
    ];

    for (const [key, label] of amountChecks) {
      const msg = validateAmountInput(form[key], label);
      if (msg) errs[key] = msg;
    }

    return errs;
  }

  async function submitEntry(saveAndNew: boolean) {
    if (saving) return;

    const clientErrors = validateClient();
    if (Object.keys(clientErrors).length > 0) {
      setFieldErrors(clientErrors);
      setSubmitError("Please fix the highlighted fields before saving.");
      return;
    }

    setSaving(true);
    setSubmitError(null);
    setFieldErrors({});
    setSuccessMsg(null);

    try {
      if (mode === "create") {
        const saved = await api.createEntry(form);
        if (saveAndNew) {
          const fresh = makeInitialFormData(
            "create",
            form.entry_date,
            undefined,
            saved.serial_no + 1
          );
          setForm(fresh);
          setBaseline(JSON.stringify(fresh));
          setSuccessMsg(
            `Saved entry #${saved.serial_no} for ${saved.vehicle_no}. Ready for next entry.`
          );
          vehicleInputRef.current?.focus();
        } else {
          setBaseline(JSON.stringify(form));
          router.push(`/?selected=${saved.id}&toast=created`);
        }
      } else if (initialEntry) {
        const updated = await api.updateEntry(initialEntry.id, form);
        setBaseline(JSON.stringify(form));
        router.push(`/?selected=${updated.id}&toast=updated`);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          router.replace("/login/");
          return;
        }
        if (err.fields) {
          setFieldErrors(err.fields);
        }
        setSubmitError(err.message);
      } else {
        setSubmitError(
          err instanceof Error ? err.message : "Failed to save entry. Please try again."
        );
      }
    } finally {
      setSaving(false);
    }
  }

  function handleCancel() {
    if (isDirty) {
      setDiscardOpen(true);
      return;
    }
    router.back();
  }

  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submitEntry(false);
        }}
        noValidate
        className="space-y-6"
      >
        {submitError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3.5 rounded-md border border-[#fecaca] bg-[#fef2f2] text-sm text-[#b91c1c]"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{submitError}</span>
          </div>
        )}

        {successMsg && (
          <div
            role="status"
            className="flex items-start gap-2.5 p-3.5 rounded-md border border-[#86efac] bg-[#dcfce7] text-sm text-[#166534]"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* Section 1: Vehicle details */}
        <section className="border border-[#e2e4e8] rounded-lg bg-white overflow-hidden">
          <div className="px-4 sm:px-5 py-3 bg-[#f7f7f8] border-b border-[#e2e4e8] flex items-center gap-2">
            <Truck className="w-4 h-4 text-[#f57c1f] shrink-0" />
            <h2 className="text-sm font-semibold text-[#1a1d20]">Vehicle details</h2>
          </div>
          <div className="p-3.5 sm:p-5 grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4">
            {/* S.No (auto-generated, editable) */}
            <div>
              <label
                htmlFor="entry-serial-no"
                className="block text-xs sm:text-sm font-medium text-[#1a1d20] mb-1"
              >
                S.No
              </label>
              <input
                id="entry-serial-no"
                type="text"
                inputMode="numeric"
                value={form.serial_no}
                onChange={(e) => setField("serial_no", e.target.value)}
                placeholder="Auto"
                aria-invalid={Boolean(fieldErrors.serial_no)}
                className={`input-control tabular-nums ${
                  fieldErrors.serial_no ? "border-[#dc2626]" : ""
                }`}
              />
              {fieldErrors.serial_no && (
                <p className="mt-1 text-xs font-medium text-[#b91c1c]">
                  {fieldErrors.serial_no}
                </p>
              )}
            </div>

            {/* Date */}
            <div>
              <label
                htmlFor="entry-date"
                className="block text-sm font-medium text-[#1a1d20] mb-1"
              >
                Date <span className="text-[#b91c1c]">*</span>
              </label>
              <DatePickerInput
                id="entry-date"
                required
                clearable={false}
                value={form.entry_date}
                onChange={(val) => setField("entry_date", val)}
                hasError={Boolean(fieldErrors.entry_date)}
              />
              {fieldErrors.entry_date && (
                <p className="mt-1 text-xs font-medium text-[#b91c1c]">
                  {fieldErrors.entry_date}
                </p>
              )}
            </div>

            {/* Vehicle No. with autocomplete */}
            <div>
              <label
                htmlFor="entry-vehicle-no"
                className="block text-sm font-medium text-[#1a1d20] mb-1"
              >
                Vehicle No. <span className="text-[#b91c1c]">*</span>
              </label>
              <input
                ref={vehicleInputRef}
                id="entry-vehicle-no"
                type="text"
                list="vehicle-suggestions"
                required
                autoComplete="off"
                value={form.vehicle_no}
                onChange={(e) => setField("vehicle_no", e.target.value)}
                placeholder="e.g. BR 23GA 9444"
                aria-invalid={Boolean(fieldErrors.vehicle_no)}
                className={`input-control ${
                  fieldErrors.vehicle_no ? "border-[#dc2626]" : ""
                }`}
              />
              <datalist id="vehicle-suggestions">
                {vehicleSuggestions.map((v) => (
                  <option key={v} value={v} />
                ))}
              </datalist>
              {fieldErrors.vehicle_no && (
                <p className="mt-1 text-xs font-medium text-[#b91c1c]">
                  {fieldErrors.vehicle_no}
                </p>
              )}
            </div>

            {/* L/R */}
            <div>
              <label
                htmlFor="entry-lr-no"
                className="block text-sm font-medium text-[#1a1d20] mb-1"
              >
                L/R
              </label>
              <input
                id="entry-lr-no"
                type="text"
                value={form.lr_no}
                onChange={(e) => setField("lr_no", e.target.value)}
                placeholder="e.g. 003462"
                className="input-control tabular-nums"
              />
              {fieldErrors.lr_no && (
                <p className="mt-1 text-xs font-medium text-[#b91c1c]">
                  {fieldErrors.lr_no}
                </p>
              )}
            </div>

            {/* Party Name */}
            <div>
              <label
                htmlFor="entry-party-name"
                className="block text-sm font-medium text-[#1a1d20] mb-1"
              >
                {partyLabel}
              </label>
              <input
                id="entry-party-name"
                type="text"
                list="party-suggestions"
                value={form.party_name}
                onChange={(e) => setField("party_name", e.target.value)}
                className="input-control"
              />
              <datalist id="party-suggestions">
                {partySuggestions.map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>
            </div>

            {/* Rate */}
            <AmountField
              id="entry-rate"
              label="Rate"
              value={form.rate}
              error={fieldErrors.rate}
              onChange={(v) => setField("rate", v)}
            />
          </div>
        </section>

        {/* Section 2: Amounts */}
        <section className="border border-[#e2e4e8] rounded-lg bg-white overflow-hidden">
          <div className="px-4 sm:px-5 py-3 bg-[#f7f7f8] border-b border-[#e2e4e8] flex items-center gap-2">
            <IndianRupee className="w-4 h-4 text-[#f57c1f] shrink-0" />
            <h2 className="text-sm font-semibold text-[#1a1d20]">Amounts</h2>
          </div>
          <div className="p-3.5 sm:p-5 grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4">
            <AmountField
              id="entry-cash"
              label="Cash"
              value={form.cash}
              error={fieldErrors.cash}
              onChange={(v) => setField("cash", v)}
            />
            <AmountField
              id="entry-diesel"
              label="Diesel"
              value={form.diesel}
              error={fieldErrors.diesel}
              onChange={(v) => setField("diesel", v)}
            />
            <AmountField
              id="entry-tc"
              label="TC"
              value={form.tc}
              error={fieldErrors.tc}
              onChange={(v) => setField("tc", v)}
            />
            <AmountField
              id="entry-tds"
              label="TDS"
              value={form.tds}
              error={fieldErrors.tds}
              onChange={(v) => setField("tds", v)}
            />
            <AmountField
              id="entry-extra"
              label="Extra"
              value={form.extra}
              error={fieldErrors.extra}
              onChange={(v) => setField("extra", v)}
            />

            {/* A/C (Account) with marker selector beside it */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
              <div className="sm:col-span-7">
                <AmountField
                  id="entry-account"
                  label="A/C (Account)"
                  value={form.account}
                  error={fieldErrors.account}
                  onChange={(v) => setField("account", v)}
                />
              </div>
              <div className="sm:col-span-5">
                <label
                  htmlFor="entry-account-marker"
                  className="block text-sm font-medium text-[#1a1d20] mb-1"
                >
                  A/C Marker
                </label>
                <select
                  id="entry-account-marker"
                  value={form.account_marker}
                  onChange={(e) =>
                    setField(
                      "account_marker",
                      e.target.value as EntryFormData["account_marker"]
                    )
                  }
                  className="input-control"
                >
                  <option value="">None</option>
                  <option value="green">Green</option>
                  <option value="yellow">Yellow</option>
                </select>
              </div>
            </div>

            <AmountField
              id="entry-total-advance"
              label="Total Advance"
              value={form.total_advance}
              error={fieldErrors.total_advance}
              onChange={(v) => setField("total_advance", v)}
            />
          </div>
        </section>

        {/* Section 3: Payment and remarks */}
        <section className="border border-[#e2e4e8] rounded-lg bg-white overflow-hidden">
          <div className="px-4 sm:px-5 py-3 bg-[#f7f7f8] border-b border-[#e2e4e8] flex items-center gap-2">
            <CalendarCheck className="w-4 h-4 text-[#f57c1f] shrink-0" />
            <h2 className="text-sm font-semibold text-[#1a1d20]">
              Payment and remarks
            </h2>
          </div>
          <div className="p-4 sm:p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="entry-payment-date"
                className="block text-sm font-medium text-[#1a1d20] mb-1"
              >
                Payment Date
              </label>
              <DatePickerInput
                ref={paymentDateRef}
                id="entry-payment-date"
                clearable
                value={form.payment_date}
                onChange={(val) => setField("payment_date", val)}
                hasError={Boolean(fieldErrors.payment_date)}
              />
              {fieldErrors.payment_date && (
                <p className="mt-1 text-xs font-medium text-[#b91c1c]">
                  {fieldErrors.payment_date}
                </p>
              )}
            </div>

            <div className="hidden md:block" aria-hidden="true" />

            <div className="md:col-span-2">
              <label
                htmlFor="entry-remarks"
                className="block text-sm font-medium text-[#1a1d20] mb-1"
              >
                Remarks
              </label>
              <textarea
                id="entry-remarks"
                rows={3}
                value={form.remarks}
                onChange={(e) => setField("remarks", e.target.value)}
                className="input-control resize-y"
              />
              {fieldErrors.remarks && (
                <p className="mt-1 text-xs font-medium text-[#b91c1c]">
                  {fieldErrors.remarks}
                </p>
              )}
            </div>
          </div>
        </section>

        {/* Actions */}
        <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 pt-2 pb-6">
          <button
            type="button"
            onClick={handleCancel}
            disabled={saving}
            className="btn-secondary px-4 py-2.5 text-sm"
          >
            Cancel
          </button>

          {mode === "create" && (
            <button
              type="button"
              onClick={() => submitEntry(true)}
              disabled={saving}
              className="btn-secondary inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-sm"
            >
              <Plus className="w-4 h-4" />
              <span>{saving ? "Saving…" : "Save & new"}</span>
            </button>
          )}

          <button
            type="submit"
            disabled={saving}
            className="btn-primary inline-flex items-center justify-center gap-1.5 px-5 py-2.5 text-sm"
          >
            <Save className="w-4 h-4" />
            <span>
              {saving
                ? "Saving…"
                : mode === "create"
                  ? "Save entry"
                  : "Save changes"}
            </span>
          </button>
        </div>
      </form>

      <ConfirmDialog
        open={discardOpen}
        title="Discard unsaved changes?"
        description="You have unsaved changes in this form. If you leave now, those changes will be lost."
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        destructive
        onConfirm={() => {
          setDiscardOpen(false);
          router.back();
        }}
        onCancel={() => setDiscardOpen(false)}
      />
    </>
  );
}
