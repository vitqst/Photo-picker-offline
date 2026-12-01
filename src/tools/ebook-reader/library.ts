import { openDB, type DBSchema, type IDBPDatabase } from "idb";

export type BookFormat = "epub" | "pdf" | "txt" | "mobi" | "azw3" | "fb2" | "cbz";

export interface Book {
  id: string;
  title: string;
  author?: string;
  language?: string;
  format: BookFormat;
  sizeBytes: number;
  opfsPath: string;
  coverBlobKey?: string;
  addedAt: number;
  lastOpenedAt?: number;
  progress: number;
  location?: string;
}

export interface Annotation {
  id: string;
  bookId: string;
  type: "bookmark" | "highlight";
  location: string;
  text?: string;
  color?: "yellow" | "green" | "blue" | "pink";
  note?: string;
  createdAt: number;
  updatedAt: number;
}

interface LibraryDB extends DBSchema {
  books: { key: string; value: Book };
  files: { key: string; value: Blob };
  fileChunks: { key: [string, number]; value: ArrayBuffer };
  annotations: { key: string; value: Annotation; indexes: { bookId: string } };
  settings: { key: string; value: unknown };
}

function migrateV1(db: IDBPDatabase<LibraryDB>) {
  db.createObjectStore("books", { keyPath: "id" });
  db.createObjectStore("files");
  db.createObjectStore("fileChunks");
  db.createObjectStore("annotations", { keyPath: "id" }).createIndex("bookId", "bookId");
  db.createObjectStore("settings");
}

async function directory() {
  try {
    return await (await navigator.storage?.getDirectory?.())?.getDirectoryHandle("ebook-reader", { create: true });
  } catch {
    return undefined;
  }
}

async function withBookLock<T>(id: string, action: () => Promise<T>) {
  return navigator.locks ? navigator.locks.request(`ebook-reader:${id}`, action) : action();
}

export async function openLibrary() {
  const db = await openDB<LibraryDB>("ebook-reader", 1, {
    upgrade(database, previousVersion) {
      if (previousVersion < 1) migrateV1(database);
    },
  });
  const chunkRange = (id: string) => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);
  async function writeChunks(key: string, blob: Blob, signal?: AbortSignal) {
    const chunkSize = 4 * 1024 * 1024;
    for (let offset = 0; offset < blob.size; offset += chunkSize) {
      signal?.throwIfAborted();
      const bytes = await blob.slice(offset, offset + chunkSize).arrayBuffer();
      await db.put("fileChunks", bytes, [key, offset]);
    }
  }
  async function loadChunks(key: string, type?: string) {
    const chunks = await db.getAll("fileChunks", chunkRange(key));
    return chunks.length ? new Blob(chunks, { type }) : undefined;
  }
  async function bookFile(book: Book) {
    if (book.opfsPath.startsWith("idb-chunks:")) return loadChunks(book.id);
    if (book.opfsPath.startsWith("idb:")) return db.get("files", book.id);
    try {
      const folder = await directory();
      return await (await folder?.getFileHandle(book.opfsPath))?.getFile();
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") return undefined;
      throw error;
    }
  }
  return {
    db,
    list: () => db.getAll("books"),
    cover: async (key: string) => (await db.get("files", key)) ?? loadChunks(key),
    get: (id: string) => db.get("books", id),
    save: (draft: Omit<Book, "opfsPath">, file: Blob, cover?: Blob, signal?: AbortSignal) => withBookLock(draft.id, async () => {
      const existing = await db.get("books", draft.id);
      signal?.throwIfAborted();
      if (existing && await bookFile(existing)) return existing;
      const folder = await directory();
      let opfsPath = `idb:${draft.id}`;
      if (folder) {
        try {
          const handle = await folder.getFileHandle(draft.id, { create: true });
          const writable = await handle.createWritable();
          await file.stream().pipeTo(writable, { signal });
          opfsPath = draft.id;
        } catch {
          await folder.removeEntry(draft.id).catch(() => {});
        }
      }
      const usingChunks = opfsPath.startsWith("idb:");
      const book: Book = {
        ...draft, ...(existing ?? {}),
        opfsPath: usingChunks ? `idb-chunks:${draft.id}` : opfsPath,
        coverBlobKey: cover ? `cover:${draft.id}` : undefined,
      };
      try {
        // Stage bounded chunks before publishing metadata. Reading always exposes a Blob.
        if (usingChunks) await writeChunks(draft.id, file, signal);
        if (cover && book.coverBlobKey) await writeChunks(book.coverBlobKey, cover, signal);
        signal?.throwIfAborted();
        await db.put("books", book);
        return book;
      } catch (error) {
        if (usingChunks) await db.delete("fileChunks", chunkRange(draft.id)).catch(() => {});
        if (book.coverBlobKey) await db.delete("fileChunks", chunkRange(book.coverBlobKey)).catch(() => {});
        if (opfsPath === draft.id) await folder?.removeEntry(draft.id).catch(() => {});
        throw error;
      }
    }),
    file: bookFile,
    async update(id: string, patch: Pick<Partial<Book>, "location" | "progress" | "lastOpenedAt">) {
      const tx = db.transaction("books", "readwrite");
      const book = await tx.store.get(id);
      if (book) await tx.store.put({ ...book, ...patch });
      await tx.done;
    },
    delete: (id: string) => withBookLock(id, async () => {
      const book = await db.get("books", id);
      if (!book) return;
      if (!book.opfsPath.startsWith("idb")) {
        const folder = await directory();
        if (!folder) throw new Error("storageError");
        await folder.removeEntry(book.opfsPath).catch((error) => {
          if (error.name !== "NotFoundError") throw error;
        });
      }
      const tx = db.transaction(["books", "files", "fileChunks", "annotations", "settings"], "readwrite");
      const annotations = tx.objectStore("annotations");
      const keys = await annotations.index("bookId").getAllKeys(id);
      await Promise.all([
        tx.objectStore("books").delete(id),
        tx.objectStore("settings").delete(`reading-time:${id}`),
        tx.objectStore("files").delete(id),
        tx.objectStore("fileChunks").delete(chunkRange(id)),
        ...(book.coverBlobKey ? [tx.objectStore("files").delete(book.coverBlobKey), tx.objectStore("fileChunks").delete(chunkRange(book.coverBlobKey))] : []),
        ...keys.map((key) => annotations.delete(key)),
        tx.done,
      ]);
    }),
  };
}

export type Library = Awaited<ReturnType<typeof openLibrary>>;
