import { readBackupLibrary, restoreBackupLibrary } from "./backup-library";
import {
  BackupError, type BackupIndex, type BackupOptions, type BackupReply, type BackupRequest,
  type BackupRestoreResult, type BackupStreamOptions, type BackupSummary,
} from "./backup-types";
import type { Library } from "./library";

export { BackupError } from "./backup-types";
export type { BackupOptions, BackupRestoreResult, BackupStreamOptions, BackupSummary } from "./backup-types";

async function runBackupWorker<Result>(request: BackupRequest, signal?: AbortSignal): Promise<Result> {
  signal?.throwIfAborted();
  const worker = new Worker(new URL("./backup.worker.ts", import.meta.url), { type: "module" });
  let abort: () => void = () => {};
  try {
    return await new Promise<Result>((resolve, reject) => {
      abort = () => reject(signal?.reason);
      signal?.addEventListener("abort", abort, { once: true });
      worker.onmessage = ({ data }: MessageEvent<BackupReply>) => {
        if ("error" in data) reject(new BackupError(data.error));
        else resolve(data.result as Result);
      };
      worker.onerror = worker.onmessageerror = () => reject(new BackupError("backup-worker-failed"));
      worker.postMessage(request, request.type === "export" && request.destination ? [request.destination] : []);
    });
  } finally {
    signal?.removeEventListener("abort", abort);
    worker.terminate();
  }
}

export function exportBackup(library: Library, options: BackupStreamOptions): Promise<void>;
export function exportBackup(library: Library, options?: BackupOptions): Promise<Blob>;
export async function exportBackup(
  library: Library, { destination, signal }: BackupOptions & Partial<BackupStreamOptions> = {},
): Promise<Blob | void> {
  if (!destination) {
    const snapshot = await readBackupLibrary(library, signal);
    return runBackupWorker<Blob>({ type: "export", snapshot }, signal);
  }

  // Relay to keep the caller's sink on its original thread and abort it if the worker stops.
  const controller = new AbortController();
  const operation = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const relay = new TransformStream<Uint8Array>();
  const output = relay.readable.pipeTo(destination, { signal: operation });
  void output.catch((error) => controller.abort(error));
  try {
    const snapshot = await readBackupLibrary(library, operation);
    await Promise.all([
      runBackupWorker<undefined>({ type: "export", snapshot, destination: relay.writable }, operation),
      output,
    ]);
  } catch (error) {
    controller.abort(error);
    await output.catch(() => {});
    throw error;
  }
}

/** Verify all entries and return counts for a restore confirmation screen. */
export function validateBackup(archive: Blob, { signal, acceptedFormats }: BackupOptions = {}): Promise<BackupSummary> {
  return runBackupWorker<BackupSummary>({ type: "validate", archive, acceptedFormats }, signal);
}

/** Validate again before atomically adding missing books to the library. */
export async function restoreBackup(library: Library, archive: Blob, { signal, acceptedFormats }: BackupOptions = {}): Promise<BackupRestoreResult> {
  const snapshot = await runBackupWorker<BackupIndex>({ type: "restore", archive, acceptedFormats }, signal);
  return restoreBackupLibrary(library, archive, snapshot, signal);
}
