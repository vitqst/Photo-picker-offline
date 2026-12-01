import type { Annotation, Book, BookFormat } from "./library";

export type BackupBook = Omit<Book, "opfsPath" | "coverBlobKey"> & { tags?: string[] };
export type BackupSnapshot = {
  books: { book: BackupBook; file: Blob; cover?: Blob }[];
  annotations: Annotation[];
};

export type BackupRange = { offset: number; sizeBytes: number; type: string };
export type BackupIndex = {
  books: { book: BackupBook; file: BackupRange; cover?: BackupRange }[];
  annotations: Annotation[];
};

export function backupBlob(archive: Blob, range: BackupRange) {
  return archive.slice(range.offset, range.offset + range.sizeBytes, range.type);
}

export type BackupSummary = { books: number; annotations: number; covers: number };
export type BackupRestoreResult = { imported: number; skipped: number };
export type BackupOptions = {
  signal?: AbortSignal;
  /** Restricts validation and restore to these formats. Omit to allow every supported format. */
  acceptedFormats?: readonly BookFormat[];
};
export type BackupStreamOptions = BackupOptions & { destination: WritableStream<Uint8Array> };

type BackupErrorCode = "invalid-backup" | "unsupported-backup-version" | "backup-too-large"
  | "unsupported-backup-format" | "missing-library-file" | "annotation-conflict" | "backup-worker-failed";

export class BackupError extends Error {
  constructor(readonly code: BackupErrorCode, options?: ErrorOptions) {
    super(code, options);
    this.name = "BackupError";
  }
}

export type BackupRequest =
  | { type: "export"; snapshot: BackupSnapshot; destination?: WritableStream<Uint8Array> }
  | { type: "restore" | "validate"; archive: Blob; acceptedFormats?: readonly BookFormat[] };

export type BackupReply =
  | { result: Blob | BackupIndex | BackupSummary | undefined }
  | { error: BackupErrorCode };
