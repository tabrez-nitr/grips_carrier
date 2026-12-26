"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertCircle, ArrowLeft } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { EntryForm } from "@/components/EntryForm";
import { api } from "@/lib/api";
import type { AppSettings, VehicleEntry } from "@/lib/types";

function EditEntryContent() {
  const searchParams = useSearchParams();
  const idParam = searchParams.get("id");
  const focusParam = searchParams.get("focus");

  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [entry, setEntry] = useState<VehicleEntry | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!settings) return;
    const entryId = Number(idParam);
    if (!idParam || !Number.isFinite(entryId) || entryId <= 0) {
      setError("Missing or invalid entry ID.");
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    api
      .getEntry(entryId)
      .then((res) => setEntry(res))
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Failed to load entry.")
      )
      .finally(() => setLoading(false));
  }, [settings, idParam]);

  return (
    <AppShell onReady={({ settings: s }) => setSettings(s)}>
      <div className="max-w-[880px] mx-auto space-y-5">
        <div>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#0051c3] hover:text-[#003e96] no-underline mb-2"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to register</span>
          </Link>
          <h1 className="text-2xl font-bold text-[#1a1d20] tracking-tight">
            {entry ? `Edit entry #${entry.serial_no}` : "Edit vehicle entry"}
          </h1>
          <p className="mt-0.5 text-sm text-[#525866]">
            The serial number stays permanent when updating payment details or remarks.
          </p>
        </div>

        {loading && (
          <div className="border border-[#e2e4e8] rounded-lg p-8 text-center text-sm text-[#525866]">
            Loading entry…
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-4 rounded-md border border-[#fecaca] bg-[#fef2f2] text-sm text-[#b91c1c]"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {!loading && !error && settings && entry && (
          <EntryForm
            mode="edit"
            partyLabel={settings.party_label}
            defaultDate={entry.entry_date}
            initialEntry={entry}
            focusField={focusParam}
          />
        )}
      </div>
    </AppShell>
  );
}

export default function EditEntryPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-white flex items-center justify-center p-6 text-sm text-[#525866]">
          Loading entry…
        </div>
      }
    >
      <EditEntryContent />
    </Suspense>
  );
}
