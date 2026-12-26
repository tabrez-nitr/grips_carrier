"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { EntryForm } from "@/components/EntryForm";
import type { AppSettings } from "@/lib/types";

export default function NewEntryPage() {
  const [settings, setSettings] = useState<AppSettings | null>(null);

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
            New vehicle entry
          </h1>
          <p className="mt-0.5 text-sm text-[#525866]">
            Only Date and Vehicle No. are required. You can add payment date and remarks later.
          </p>
        </div>

        {settings && (
          <EntryForm
            mode="create"
            partyLabel={settings.party_label}
            defaultDate={settings.today_ist}
            nextSerialPreview={settings.next_serial}
          />
        )}
      </div>
    </AppShell>
  );
}
