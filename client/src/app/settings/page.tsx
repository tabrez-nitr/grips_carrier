"use client";

import React, { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Save,
  SlidersHorizontal,
} from "lucide-react";
import { AppShell, updateCachedSettings } from "@/components/AppShell";
import { api } from "@/lib/api";
import type { AppSettings } from "@/lib/types";

export default function SettingsPage() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [nextSerial, setNextSerial] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  function handleReady(ctx: { settings: AppSettings }) {
    setSettings(ctx.settings);
    setNextSerial(String(ctx.settings.next_serial));
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;

    const parsedSerial = Number(nextSerial);
    if (!Number.isInteger(parsedSerial) || parsedSerial < 1) {
      setError("Starting serial number must be a positive whole number.");
      return;
    }

    setSaving(true);
    setError(null);
    setSuccess(null);

    try {
      const updated = await api.updateSettings({
        next_serial: parsedSerial,
      });
      setSettings(updated);
      updateCachedSettings(updated);
      setNextSerial(String(updated.next_serial));
      setSuccess("Settings saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save settings.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <AppShell onReady={handleReady}>
      <div className="max-w-[720px] mx-auto space-y-6">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#111827] tracking-tight">Settings</h1>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3.5 rounded-md border border-[#fecaca] bg-[#fef2f2] text-sm text-[#b91c1c]"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {success && (
          <div
            role="status"
            className="flex items-start gap-2.5 p-3.5 rounded-md border border-[#86efac] bg-[#dcfce7] text-sm text-[#166534]"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{success}</span>
          </div>
        )}

        {settings && (
          <form onSubmit={handleSave} className="space-y-6">
            <section className="border border-[#e2e4e8] rounded-lg bg-white overflow-hidden">
              <div className="px-4 sm:px-5 py-3 bg-[#f7f7f8] border-b border-[#e2e4e8] flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-[#f57c1f] shrink-0" />
                <h2 className="text-sm font-semibold text-[#1a1d20]">
                  Register preferences
                </h2>
              </div>

              <div className="p-4 sm:p-5 space-y-5">
                <div>
                  <label
                    htmlFor="settings-next-serial"
                    className="block text-sm font-medium text-[#1a1d20] mb-1"
                  >
                    Next serial number (S.No)
                  </label>
                  <input
                    id="settings-next-serial"
                    type="number"
                    min={Math.max(settings.max_used_serial + 1, settings.next_serial)}
                    step={1}
                    value={nextSerial}
                    onChange={(e) => {
                      setNextSerial(e.target.value);
                      setSuccess(null);
                    }}
                    className="input-control max-w-[200px] tabular-nums"
                  />
                  <p className="mt-1 text-xs text-[#6b7280] tabular-nums">
                    Highest used: {settings.max_used_serial === 0 ? "None" : `${settings.max_used_serial}`}
                  </p>
                </div>
              </div>
            </section>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="btn-primary inline-flex items-center justify-center gap-1.5 px-5 py-2.5 text-sm"
              >
                <Save className="w-4 h-4" />
                <span>{saving ? "Saving…" : "Save settings"}</span>
              </button>
            </div>
          </form>
        )}

        <p className="pt-4 text-center text-xs text-[#6b7280]">
          Designed &amp; crafted by{" "}
          <span className="font-semibold text-[#111827]">Tabrez</span>
        </p>
      </div>
    </AppShell>
  );
}
