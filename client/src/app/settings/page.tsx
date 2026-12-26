"use client";

import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FolderOpen,
  FolderSync,
  RefreshCw,
  Save,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { AppShell, updateCachedSettings } from "@/components/AppShell";
import { api } from "@/lib/api";
import {
  type BackupIntervalMinutes,
  clearBackupFolderHandle,
  ensureWritePermission,
  isFolderPickerSupported,
  loadBackupFolderHandle,
  loadBackupIntervalMinutes,
  pickBackupFolder,
  saveBackupIntervalMinutes,
  writeFileToFolder,
} from "@/lib/backup-folder";
import type { AppSettings, BackupStatus, StorageUsage } from "@/lib/types";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export default function SettingsPage() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [storage, setStorage] = useState<StorageUsage | null>(null);
  const [loadingStorage, setLoadingStorage] = useState(false);
  const [backupStatus, setBackupStatus] = useState<BackupStatus | null>(null);
  const [folderHandle, setFolderHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [folderSupported, setFolderSupported] = useState(false);
  const [backupInterval, setBackupInterval] = useState<BackupIntervalMinutes>(0);
  const [runningBackup, setRunningBackup] = useState(false);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [partyLabel, setPartyLabel] = useState("Party Name");
  const [nextSerial, setNextSerial] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function refreshStorage() {
    setLoadingStorage(true);
    try {
      const usage = await api.getStorageUsage();
      setStorage(usage);
    } catch {
      // non-fatal; leave previous reading visible
    } finally {
      setLoadingStorage(false);
    }
  }

  async function refreshBackupStatus() {
    try {
      const bs = await api.getBackupStatus();
      setBackupStatus(bs);
    } catch {
      // non-fatal
    }
  }

  useEffect(() => {
    setFolderSupported(isFolderPickerSupported());
    setBackupInterval(loadBackupIntervalMinutes());
    void loadBackupFolderHandle().then((h) => {
      if (h) setFolderHandle(h);
    });
  }, []);

  async function saveBackupToFolder(interactive: boolean, full = false) {
    if (runningBackup || !folderHandle) return;
    setRunningBackup(true);
    setBackupError(null);
    setBackupMsg(null);
    try {
      const granted = await ensureWritePermission(folderHandle, interactive);
      if (!granted) {
        if (interactive) {
          setBackupError("Folder write permission was denied. Please grant access again.");
        }
        return;
      }

      // Phase 1: fetch without marking backed up on the server
      const query = full ? "?mark_backed_up=false&full=true" : "?mark_backed_up=false";
      const res = await fetch(`/api/backup/download-delta${query}`, {
        credentials: "include",
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || "Failed to collect backup data.");
      }

      const count = Number(res.headers.get("X-Backup-Entry-Count") ?? "0");
      if (count === 0) {
        setBackupMsg(
          full
            ? "No entries exist in the database yet to back up."
            : "Already up to date — no new or edited entries since last backup. Use Full backup to write all rows now."
        );
        return;
      }

      const fileName =
        res.headers.get("X-Backup-File-Name") ||
        `grips_carrier_backup_${Date.now()}_${count}rows.json`;
      const sinceTimestamp = res.headers.get("X-Backup-Since") || "";
      const throughTimestamp = res.headers.get("X-Backup-Through") || "";
      const blob = await res.blob();

      // Phase 2: write and verify the file on disk BEFORE confirming to server
      const writtenBytes = await writeFileToFolder(folderHandle, fileName, blob);

      // Phase 3: confirm backup completion to advance last_backup_at
      const confirmRes = await fetch("/api/backup/confirm", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          file_name: fileName,
          entry_count: count,
          since_timestamp: sinceTimestamp,
          through_timestamp: throughTimestamp,
          destination: "local_folder",
        }),
      });
      if (!confirmRes.ok) {
        throw new Error(
          `File "${fileName}" was written (${writtenBytes} bytes), but server failed to update backup history.`
        );
      }

      setBackupMsg(
        `Saved ${count} ${count === 1 ? "entry" : "entries"} (${writtenBytes} bytes) to "${folderHandle.name}/${fileName}".`
      );
      await refreshBackupStatus();
    } catch (err) {
      setBackupError(
        err instanceof Error ? err.message : "Failed to save backup to folder."
      );
    } finally {
      setRunningBackup(false);
    }
  }

  async function handleChooseFolder() {
    setBackupError(null);
    setBackupMsg(null);
    try {
      const handle = await pickBackupFolder();
      setFolderHandle(handle);
      window.dispatchEvent(new Event("tr-backup-settings-changed"));
      setBackupMsg(`Backup folder connected: "${handle.name}".`);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      setBackupError(
        err instanceof Error ? err.message : "Could not access the selected folder."
      );
    }
  }

  async function handleDisconnectFolder() {
    await clearBackupFolderHandle();
    setFolderHandle(null);
    window.dispatchEvent(new Event("tr-backup-settings-changed"));
    setBackupMsg(null);
    setBackupError(null);
  }

  function handleIntervalChange(next: BackupIntervalMinutes) {
    setBackupInterval(next);
    saveBackupIntervalMinutes(next);
  }

  async function handleDownloadDelta() {
    setBackupError(null);
    setBackupMsg(null);
    try {
      const res = await fetch("/api/backup/download-delta?mark_backed_up=true", {
        credentials: "include",
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || "Failed to download delta backup.");
      }
      const count = res.headers.get("X-Backup-Entry-Count") ?? "0";
      const cd = res.headers.get("Content-Disposition") ?? "";
      const nameMatch = cd.match(/filename="([^"]+)"/);
      const fileName = nameMatch ? nameMatch[1] : "grips_carrier_backup.json";
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
      setBackupMsg(`Downloaded ${fileName} (${count} new/edited entries).`);
      await refreshBackupStatus();
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : "Failed to download backup.");
    }
  }

  function handleReady(ctx: { settings: AppSettings }) {
    setSettings(ctx.settings);
    setPartyLabel(ctx.settings.party_label);
    setNextSerial(String(ctx.settings.next_serial));
    void refreshStorage();
    void refreshBackupStatus();
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;

    const trimmedLabel = partyLabel.trim();
    if (!trimmedLabel) {
      setError("Party label cannot be empty.");
      return;
    }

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
        party_label: trimmedLabel,
        next_serial: parsedSerial,
      });
      setSettings(updated);
      updateCachedSettings(updated);
      setPartyLabel(updated.party_label);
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
          <h1 className="text-2xl font-bold text-[#1a1d20] tracking-tight">Settings</h1>
          <p className="mt-0.5 text-sm text-[#525866]">
            Customize field labels and continue your existing paper register serial numbering.
          </p>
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
          <>
            {/* Storage consumption */}
            <section className="border border-[#e5e7eb] rounded-lg bg-white overflow-hidden">
              <div className="px-4 sm:px-5 py-3 bg-[#f7f7f8] border-b border-[#e5e7eb] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Database className="w-4 h-4 text-[#f57c1f] shrink-0" />
                  <h2 className="text-sm font-semibold text-[#111827]">
                    Storage consumption
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => void refreshStorage()}
                  disabled={loadingStorage}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2563eb] hover:text-[#1d4ed8] disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingStorage ? "animate-spin" : ""}`} />
                  <span>Refresh</span>
                </button>
              </div>

              <div className="p-4 sm:p-5 space-y-3.5">
                {storage?.warning && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 p-3.5 rounded-md border border-[#fde68a] bg-[#fffbeb] text-sm text-[#92400e]"
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#d97706]" />
                    <span>
                      <strong>Storage warning:</strong> Database usage has reached{" "}
                      <span className="tabular-nums font-semibold">
                        {formatBytes(storage.used_bytes)}
                      </span>{" "}
                      (warning threshold: {storage.warning_threshold_mb} MB). Consider exporting
                      a backup or archiving older records.
                    </span>
                  </div>
                )}

                {storage ? (
                  <>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div>
                        <span className="text-2xl font-bold text-[#111827] tabular-nums">
                          {formatBytes(storage.used_bytes)}
                        </span>
                        <span className="ml-2 text-xs text-[#6b7280] tabular-nums">
                          of {storage.limit_mb} MB ({storage.warning_threshold_mb} MB warning)
                        </span>
                      </div>
                      <span className="text-xs font-medium text-[#4b5563] tabular-nums">
                        {storage.entry_count.toLocaleString("en-IN")}{" "}
                        {storage.entry_count === 1 ? "entry" : "entries"} saved
                      </span>
                    </div>

                    <div className="h-2.5 w-full rounded-full bg-[#f3f4f6] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          storage.warning ? "bg-[#dc2626]" : "bg-[#f57c1f]"
                        }`}
                        style={{
                          width: `${Math.min(
                            100,
                            Math.max(
                              storage.used_bytes > 0 ? 1 : 0,
                              (storage.used_bytes / storage.limit_bytes) * 100
                            )
                          )}%`,
                        }}
                      />
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-[#6b7280]">Loading storage usage…</p>
                )}

                <p className="text-xs text-[#6b7280]">
                  Excel files (`.xlsx`) are generated on demand in your browser and are never stored
                  in the database.
                </p>
              </div>
            </section>

            {/* Incremental local folder backup */}
            <section className="border border-[#e5e7eb] rounded-lg bg-white overflow-hidden">
              <div className="px-4 sm:px-5 py-3 bg-[#f7f7f8] border-b border-[#e5e7eb] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FolderSync className="w-4 h-4 text-[#f57c1f] shrink-0" />
                  <h2 className="text-sm font-semibold text-[#111827]">
                    Periodic folder backup
                  </h2>
                </div>
                <span className="text-xs font-medium text-[#4b5563] tabular-nums">
                  {backupStatus
                    ? backupStatus.pending_count === 0
                      ? "All changes backed up"
                      : `${backupStatus.pending_count} pending`
                    : "Checking…"}
                </span>
              </div>

              <div className="p-4 sm:p-5 space-y-4">
                <p className="text-xs text-[#4b5563]">
                  Grant access to any folder on your computer. Only entries{" "}
                  <strong>added or edited</strong> since the last backup are saved as JSON files
                  inside that folder.
                </p>

                {backupError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 p-3 rounded-md border border-[#fecaca] bg-[#fef2f2] text-xs text-[#b91c1c]"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{backupError}</span>
                  </div>
                )}

                {backupMsg && (
                  <div
                    role="status"
                    className="flex items-start gap-2 p-3 rounded-md border border-[#86efac] bg-[#dcfce7] text-xs text-[#166534]"
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{backupMsg}</span>
                  </div>
                )}

                {/* Folder selection + schedule */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <p className="text-xs font-medium text-[#111827] mb-1.5">Backup folder</p>
                    {folderHandle ? (
                      <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[#e5e7eb] bg-[#f8fafc] text-xs">
                        <span className="flex items-center gap-2 font-medium text-[#111827] truncate">
                          <FolderOpen className="w-4 h-4 text-[#f57c1f] shrink-0" />
                          <span className="truncate">{folderHandle.name}</span>
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleChooseFolder()}
                            className="text-[#2563eb] hover:text-[#1d4ed8] font-medium"
                          >
                            Change
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDisconnectFolder()}
                            aria-label="Disconnect backup folder"
                            className="p-0.5 text-[#6b7280] hover:text-[#b91c1c]"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ) : folderSupported ? (
                      <button
                        type="button"
                        onClick={() => void handleChooseFolder()}
                        className="btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs"
                      >
                        <FolderOpen className="w-3.5 h-3.5 text-[#f57c1f]" />
                        <span>Choose backup folder</span>
                      </button>
                    ) : (
                      <p className="text-xs text-[#6b7280]">
                        Direct folder access requires Chrome, Edge, or Arc. Use Download delta JSON
                        below on this browser.
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="backup-interval"
                      className="block text-xs font-medium text-[#111827] mb-1.5"
                    >
                      Auto-backup schedule
                    </label>
                    <select
                      id="backup-interval"
                      value={backupInterval}
                      onChange={(e) =>
                        handleIntervalChange(Number(e.target.value) as BackupIntervalMinutes)
                      }
                      className="input-control text-xs py-2"
                    >
                      <option value={0}>Manual only</option>
                      <option value={5}>Every 5 minutes</option>
                      <option value={15}>Every 15 minutes</option>
                      <option value={60}>Every 1 hour</option>
                      <option value={1440}>Daily (every 24 hours)</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <p className="text-xs text-[#6b7280] tabular-nums">
                    Last backup:{" "}
                    <span className="font-medium text-[#111827]">
                      {backupStatus?.last_backup_at
                        ? new Date(backupStatus.last_backup_at).toLocaleString("en-IN")
                        : "Never"}
                    </span>
                  </p>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleDownloadDelta()}
                      className="btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download delta JSON</span>
                    </button>
                    {folderSupported && (
                      <>
                        <button
                          type="button"
                          onClick={() => void saveBackupToFolder(true, true)}
                          disabled={runningBackup || !folderHandle}
                          className="btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs"
                        >
                          <FolderSync className="w-3.5 h-3.5" />
                          <span>Full backup</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void saveBackupToFolder(true, false)}
                          disabled={runningBackup || !folderHandle}
                          className="btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs"
                        >
                          <FolderSync className="w-3.5 h-3.5" />
                          <span>{runningBackup ? "Saving…" : "Save backup now"}</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {backupStatus && backupStatus.history.length > 0 && (
                  <div className="pt-3 border-t border-[#e5e7eb]">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-[#6b7280] mb-2">
                      Recent backups
                    </p>
                    <ul className="divide-y divide-[#f0f1f3] text-xs">
                      {backupStatus.history.slice(0, 5).map((item) => (
                        <li key={item.id} className="py-1.5 flex items-center justify-between gap-3">
                          <span className="truncate text-[#111827]">{item.file_name}</span>
                          <span className="shrink-0 tabular-nums text-[#6b7280]">
                            {item.entry_count} rows •{" "}
                            <span
                              className={
                                item.status === "success"
                                  ? "text-[#166534] font-medium"
                                  : "text-[#b91c1c] font-medium"
                              }
                            >
                              {item.status}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </section>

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
                    htmlFor="settings-party-label"
                    className="block text-sm font-medium text-[#1a1d20] mb-1"
                  >
                    Optional party field label
                  </label>
                  <input
                    id="settings-party-label"
                    type="text"
                    maxLength={60}
                    value={partyLabel}
                    onChange={(e) => {
                      setPartyLabel(e.target.value);
                      setSuccess(null);
                    }}
                    className="input-control max-w-md"
                  />
                  <p className="mt-1 text-xs text-[#6b7280]">
                    Shown in the entry form, register filters, and record details (e.g.
                    &ldquo;Party Name&rdquo;, &ldquo;Broker&rdquo;, or &ldquo;Client&rdquo;).
                  </p>
                </div>

                <div className="pt-4 border-t border-[#e2e4e8]">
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
                  <p className="mt-1 text-xs text-[#6b7280]">
                    Current highest used S.No:{" "}
                    <span className="font-medium text-[#1a1d20] tabular-nums">
                      {settings.max_used_serial === 0 ? "None yet" : `#${settings.max_used_serial}`}
                    </span>
                    . You can increase this number to continue an existing paper register.
                    Existing or deleted serial numbers are never reused.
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
          </>
        )}
      </div>
    </AppShell>
  );
}
