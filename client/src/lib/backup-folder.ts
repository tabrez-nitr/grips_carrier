/**
 * Browser File System Access API helper for periodic incremental backups
 * to a user-selected local folder (stored persistently in IndexedDB).
 */

const IDB_NAME = "grips_carrier_backup_db";
const IDB_STORE = "handles";
const HANDLE_KEY = "backup_dir";
const INTERVAL_STORAGE_KEY = "grips_carrier_backup_interval_min";

export type BackupIntervalMinutes = 0 | 5 | 15 | 60 | 1440;

export function isFolderPickerSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker ===
      "function"
  );
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveBackupFolderHandle(
  handle: FileSystemDirectoryHandle
): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).put(handle, HANDLE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadBackupFolderHandle(): Promise<FileSystemDirectoryHandle | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    const db = await openDb();
    const handle = await new Promise<FileSystemDirectoryHandle | null>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(HANDLE_KEY);
      req.onsuccess = () => resolve((req.result as FileSystemDirectoryHandle) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return handle;
  } catch {
    return null;
  }
}

export async function clearBackupFolderHandle(): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).delete(HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
}

export async function pickBackupFolder(): Promise<FileSystemDirectoryHandle> {
  const picker = (
    window as unknown as {
      showDirectoryPicker: (opts?: { mode?: "readwrite" }) => Promise<FileSystemDirectoryHandle>;
    }
  ).showDirectoryPicker;
  const handle = await picker({ mode: "readwrite" });
  await saveBackupFolderHandle(handle);
  return handle;
}

export async function ensureWritePermission(
  handle: FileSystemDirectoryHandle,
  interactive: boolean
): Promise<boolean> {
  const permHandle = handle as unknown as {
    queryPermission: (opts: { mode: "readwrite" }) => Promise<PermissionState>;
    requestPermission: (opts: { mode: "readwrite" }) => Promise<PermissionState>;
  };
  const current = await permHandle.queryPermission({ mode: "readwrite" });
  if (current === "granted") return true;
  if (!interactive) return false;
  const requested = await permHandle.requestPermission({ mode: "readwrite" });
  return requested === "granted";
}

export async function writeFileToFolder(
  handle: FileSystemDirectoryHandle,
  fileName: string,
  blob: Blob
): Promise<number> {
  const fileHandle = await handle.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(blob);
  await writable.close();
  const written = await fileHandle.getFile();
  if (written.size === 0) {
    throw new Error("Backup file was created empty. Check folder permissions and disk space.");
  }
  return written.size;
}

export function loadBackupIntervalMinutes(): BackupIntervalMinutes {
  if (typeof window === "undefined") return 0;
  const raw = Number(window.localStorage.getItem(INTERVAL_STORAGE_KEY) || "0");
  if (raw === 5 || raw === 15 || raw === 60 || raw === 1440) return raw;
  return 0;
}

export function saveBackupIntervalMinutes(minutes: BackupIntervalMinutes): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(INTERVAL_STORAGE_KEY, String(minutes));
  window.dispatchEvent(new Event("tr-backup-settings-changed"));
}

/**
 * Silently run an incremental backup to the connected local folder if write
 * permission is already granted. Never prompts interactively.
 */
export async function runSilentFolderBackup(opts?: {
  full?: boolean;
}): Promise<{
  saved: boolean;
  count: number;
  fileName?: string;
  folderName?: string;
}> {
  if (!isFolderPickerSupported()) return { saved: false, count: 0 };
  const handle = await loadBackupFolderHandle();
  if (!handle) return { saved: false, count: 0 };

  const granted = await ensureWritePermission(handle, false);
  if (!granted) return { saved: false, count: 0 };

  // Two-phase save: fetch WITHOUT marking backed up first
  const query = opts?.full ? "?mark_backed_up=false&full=true" : "?mark_backed_up=false";
  const res = await fetch(`/api/backup/download-delta${query}`, {
    credentials: "include",
  });
  if (!res.ok) return { saved: false, count: 0 };

  const count = Number(res.headers.get("X-Backup-Entry-Count") ?? "0");
  if (count === 0) return { saved: false, count: 0, folderName: handle.name };

  const fileName =
    res.headers.get("X-Backup-File-Name") ||
    `grips_carrier_backup_${Date.now()}_${count}rows.json`;
  const sinceTimestamp = res.headers.get("X-Backup-Since") || "";
  const throughTimestamp = res.headers.get("X-Backup-Through") || "";
  const blob = await res.blob();

  // Write and verify on disk BEFORE confirming to server
  await writeFileToFolder(handle, fileName, blob);

  await fetch("/api/backup/confirm", {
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

  return { saved: true, count, fileName, folderName: handle.name };
}
