import { BackupError, type BackupIndex, type BackupRange, type BackupRestoreResult, type BackupSnapshot } from "./backup-types";
import type { Library } from "./library";

export async function readBackupLibrary(library: Library, signal?: AbortSignal): Promise<BackupSnapshot> {
  signal?.throwIfAborted();
  const tx = library.db.transaction(["books", "annotations"], "readonly");
  const [books, annotations] = await Promise.all([
    tx.objectStore("books").getAll(),
    tx.objectStore("annotations").getAll(),
    tx.done,
  ]);
  const entries: BackupSnapshot["books"] = [];
  for (const stored of books) {
    signal?.throwIfAborted();
    const { coverBlobKey, opfsPath, ...book } = stored;
    const [file, cover] = await Promise.all([
      library.file(stored),
      coverBlobKey ? library.cover(coverBlobKey) : undefined,
    ]);
    if (!file || (coverBlobKey && !cover)) throw new BackupError("missing-library-file");
    entries.push({ book, file, cover });
  }
  signal?.throwIfAborted();
  return { books: entries, annotations };
}

const CHUNK_SIZE = 4 * 1024 * 1024;

/** Apply a snapshot already verified by the backup worker. */
export async function restoreBackupLibrary(library: Library, archive: Blob, snapshot: BackupIndex, signal?: AbortSignal): Promise<BackupRestoreResult> {
  signal?.throwIfAborted();
  const tx = library.db.transaction(["books", "files", "fileChunks", "annotations"], "readwrite");
  const books = tx.objectStore("books");
  const chunks = tx.objectStore("fileChunks");
  const annotations = tx.objectStore("annotations");
  const imported = new Set<string>();
  const abort = () => {
    try { tx.abort(); } catch { /* The transaction has already finished. */ }
  };

  async function writeChunks(key: string, range: BackupRange) {
    await chunks.delete(IDBKeyRange.bound([key, 0], [key, Number.MAX_SAFE_INTEGER]));
    let offset = 0;
    do {
      signal?.throwIfAborted();
      const length = Math.min(CHUNK_SIZE, range.sizeBytes - offset);
      const start = range.offset + offset;
      const chunkKey: [string, number] = [key, offset];
      let result: PromiseSettledResult<ArrayBuffer> | undefined;
      void archive.slice(start, start + length).arrayBuffer().then(
        (value) => { result = { status: "fulfilled", value }; },
        (reason) => { result = { status: "rejected", reason }; },
      );
      // Blob reads run outside IndexedDB. Resume from a request event so the
      // transaction stays active even when a slice takes more than one task.
      do {
        await chunks.getKey(chunkKey);
        signal?.throwIfAborted();
      } while (!result);
      if (result.status === "rejected") throw result.reason;
      await chunks.put(result.value, chunkKey);
      offset += length;
    } while (offset < range.sizeBytes);
  }

  async function apply() {
    for (const { book, file, cover } of snapshot.books) {
      if (await books.getKey(book.id)) continue;
      const coverBlobKey = cover ? `cover:${book.id}` : undefined;
      await writeChunks(book.id, file);
      if (cover && coverBlobKey) {
        await tx.objectStore("files").delete(coverBlobKey);
        await writeChunks(coverBlobKey, cover);
      }
      await books.add({ ...book, opfsPath: `idb-chunks:${book.id}`, coverBlobKey });
      imported.add(book.id);
    }
    for (const annotation of snapshot.annotations) {
      if (!imported.has(annotation.bookId)) continue;
      if (await annotations.getKey(annotation.id)) throw new BackupError("annotation-conflict");
      await annotations.add(annotation);
    }
  }

  signal?.addEventListener("abort", abort, { once: true });
  try {
    await Promise.all([apply(), tx.done]);
    return { imported: imported.size, skipped: snapshot.books.length - imported.size };
  } catch (error) {
    abort();
    await tx.done.catch(() => {});
    signal?.throwIfAborted();
    throw error;
  } finally {
    signal?.removeEventListener("abort", abort);
  }
}
