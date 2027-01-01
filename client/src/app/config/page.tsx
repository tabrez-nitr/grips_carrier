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
  X,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { api } from "@/lib/api";
import {
  type BackupIntervalMinutes,
  clearBackupFolderHandle,
  ensureWritePermission,
  isFolderPickerSupported,
  loadBackupFolderHandle,
  loadBackupIntervalMinutes,
  markAutoBackupRan,
  pickBackupFolder,
  queryFolderPermission,
  saveBackupIntervalMinutes,
  writeFileToFolder,
} from "@/lib/backup-folder";
import type { BackupStatus, StorageUsage } from "@/lib/types";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export default function ConfigPage() {
  const [ready, setReady] = useState(false);
  const [storage, setStorage] = useState<StorageUsage | null>(null);
  const [loadingStorage, setLoadingStorage] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [backupStatus, setBackupStatus] = useState<BackupStatus | null>(null);
  const [folderHandle, setFolderHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [folderPermission, setFolderPermission] = useState<PermissionState | null>(null);
  const [folderSupported, setFolderSupported] = useState(false);
  const [backupInterval, setBackupInterval] = useState<BackupIntervalMinutes>(0);
  const [runningBackup, setRunningBackup] = useState(false);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);

  async function refreshStorage() {
    setLoadingStorage(true);
    setStorageError(null);
    try {
      const usage = await api.getStorageUsage();
      setStorage(usage);
    } catch (err) {
      setStorageError(
        err instanceof Error ? err.message : "Could not load storage usage."
      );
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
    void loadBackupFolderHandle().then(async (h) => {
      if (h) {
        setFolderHandle(h);
        try {
          setFolderPermission(await queryFolderPermission(h));
        } catch {
          setFolderPermission(null);
        }
      }
    });

    function onBackupCompleted() {
      void refreshBackupStatus();
    }
    window.addEventListener("tr-backup-completed", onBackupCompleted);
    return () => window.removeEventListener("tr-backup-completed", onBackupCompleted);
  }, []);

  function handleReady() {
    setReady(true);
    void refreshStorage();
    void refreshBackupStatus();
  }

  async function saveBackupToFolder(interactive: boolean, full = false) {
    if (runningBackup || !folderHandle) return;
    setRunningBackup(true);
    setBackupError(null);
    setBackupMsg(null);
    try {
      const granted = await ensureWritePermission(folderHandle, interactive);
      setFolderPermission(granted ? "granted" : "prompt");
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
      markAutoBackupRan();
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
      setFolderPermission("granted");
      window.dispatchEvent(new Event("tr-backup-settings-changed"));
      setBackupMsg(`Backup folder connected: "${handle.name}".`);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      setBackupError(
        err instanceof Error ? err.message : "Could not access the selected folder."
      );
    }
  }

  async function handleGrantPermission() {
    if (!folderHandle) return;
    setBackupError(null);
    setBackupMsg(null);
    try {
      const granted = await ensureWritePermission(folderHandle, true);
      setFolderPermission(granted ? "granted" : "denied");
      if (granted) {
        window.dispatchEvent(new Event("tr-backup-settings-changed"));
        setBackupMsg(`Write permission restored for "${folderHandle.name}". Auto-backup is active.`);
      } else {
        setBackupError("Folder write permission was denied.");
      }
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : "Could not request folder permission.");
    }
  }

  async function handleDisconnectFolder() {
    await clearBackupFolderHandle();
    setFolderHandle(null);
    setFolderPermission(null);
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

  return (
    <AppShell onReady={handleReady}>
      <div className="max-w-[720px] mx-auto space-y-6">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#111827] tracking-tight">Config</h1>
        </div>

        {ready && (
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

                {storageError ? (
                  <p className="text-sm text-[#b91c1c]">{storageError}</p>
                ) : storage ? (
                  <>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div>
                        <span className="text-xl sm:text-2xl font-bold text-[#111827] tabular-nums">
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
                  <p className="text-sm text-[#6b7280]">Loading…</p>
                )}
              </div>
            </section>

            {/* Incremental local folder backup */}
            <section className="border border-[#e5e7eb] rounded-lg bg-white overflow-hidden">
              <div className="px-4 sm:px-5 py-3 bg-[#f7f7f8] border-b border-[#e5e7eb] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FolderSync className="w-4 h-4 text-[#f57c1f] shrink-0" />
                  <h2 className="text-sm font-semibold text-[#111827]">
                    Folder backup
                  </h2>
                </div>
                <span className="text-xs font-medium text-[#4b5563] tabular-nums">
                  {backupStatus
                    ? backupStatus.pending_count === 0
                      ? "Up to date"
                      : `${backupStatus.pending_count} pending`
                    : "…"}
                </span>
              </div>

              <div className="p-4 sm:p-5 space-y-4">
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

                {folderHandle && folderPermission !== null && folderPermission !== "granted" && (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-md border border-[#fde68a] bg-[#fffbeb] text-xs text-[#92400e]"
                  >
                    <span>
                      Browser reset write access for <strong>{folderHandle.name}</strong>. Grant
                      access so automatic backups can resume.
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleGrantPermission()}
                      className="btn-secondary px-2.5 py-1 text-xs font-semibold"
                    >
                      Grant access
                    </button>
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
          </>
        )}
      </div>
    </AppShell>
  );
}
