// @vitest-environment node
import "fake-indexeddb/auto";
import { BlobWriter, TextReader, ZipWriter } from "@zip.js/zip.js";
import { describe, expect, it, vi } from "vitest";
import { decodeBackup, encodeBackup } from "./backup-archive";
import { readBackupLibrary, restoreBackupLibrary } from "./backup-library";
import type { BackupBook } from "./backup-types";
import { hashBook } from "./ingest";
import { openLibrary, type Annotation } from "./library";

const file = new Blob(["Truyện Kiều"], { type: "text/plain" });
const id = await hashBook(file);
const cover = new Blob([Uint8Array.from(atob(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X+6YAAAAASUVORK5CYII=",
), (character) => character.charCodeAt(0))], { type: "image/png" });
const book = {
  id, title: "../Truyện Kiều", author: "Nguyễn Du", language: "vi", format: "txt" as const,
  sizeBytes: file.size, addedAt: 1, lastOpenedAt: 2, progress: 0.45, location: "offset:4", tags: ["thơ", "Read later"],
} satisfies BackupBook;
const annotation: Annotation = {
  id: "highlight-1", bookId: id, type: "highlight", location: "offset:4",
  text: "Kiều", note: "Ghi chú", color: "blue", createdAt: 2, updatedAt: 3,
};
const snapshot = { books: [{ book, file, cover }], annotations: [annotation] };

describe("ebook backup", () => {
  it("round-trips books, covers, reading progress, and annotations through the library", async () => {
    const library = await openLibrary();
    try {
      await library.save(book, file, cover);
      await library.db.put("annotations", annotation);
      const zip = await encodeBackup(await readBackupLibrary(library));
      await library.delete(id);
      expect(await library.list()).toEqual([]);

      const restored = await decodeBackup(zip);
      expect(await restoreBackupLibrary(library, zip, restored)).toEqual({ imported: 1, skipped: 0 });
      const stored = (await library.get(id))!;
      expect(stored).toEqual({ ...book, opfsPath: `idb-chunks:${id}`, coverBlobKey: `cover:${id}` });
      expect(await (await library.file(stored))?.text()).toBe("Truyện Kiều");
      const storedCover = (await library.cover(stored.coverBlobKey!))!;
      expect(await storedCover.arrayBuffer()).toEqual(await cover.arrayBuffer());
      expect((await decodeBackup(await encodeBackup(await readBackupLibrary(library)))).books[0].cover?.type).toBe("image/png");
      expect(await library.db.getAll("annotations")).toEqual([annotation]);

      await library.update(id, { progress: 0.9 });
      expect(await restoreBackupLibrary(library, zip, restored)).toEqual({ imported: 0, skipped: 1 });
      expect((await library.get(id))?.progress).toBe(0.9);
    } finally {
      await library.delete(id);
      library.db.close();
    }
  });

  it("rolls back new books when an unrelated annotation already owns an ID", async () => {
    const library = await openLibrary();
    const existing = { ...annotation, bookId: "existing-book" };
    try {
      await library.db.put("annotations", existing);
      const zip = await encodeBackup(snapshot);
      const restored = await decodeBackup(zip);
      await expect(restoreBackupLibrary(library, zip, restored)).rejects.toMatchObject({ code: "annotation-conflict" });
      expect(await library.get(id)).toBeUndefined();
      expect(await library.db.get("files", id)).toBeUndefined();
      expect(await library.db.get("files", `cover:${id}`)).toBeUndefined();
      expect(await library.db.getAllKeys("fileChunks")).toEqual([]);
      expect(await library.db.getAll("annotations")).toEqual([existing]);
    } finally {
      await library.db.delete("annotations", existing.id);
      library.db.close();
    }
  });

  it("writes bounded chunks and restores their original order", async () => {
    const library = await openLibrary();
    const first = new Uint8Array(4 * 1024 * 1024).fill(65);
    const large = new Blob([first, "end"]);
    const largeId = await hashBook(large);
    try {
      const zip = await encodeBackup({
        books: [{ book: { ...book, id: largeId, sizeBytes: large.size }, file: large }],
        annotations: [],
      });
      await restoreBackupLibrary(library, zip, await decodeBackup(zip));
      expect(await library.db.getAllKeys("fileChunks")).toEqual([[largeId, 0], [largeId, first.length]]);
      const stored = (await library.get(largeId))!;
      expect(await hashBook((await library.file(stored))!)).toBe(largeId);
    } finally {
      await library.delete(largeId);
      library.db.close();
    }
  });

  it("aborts restore even while an archive slice is pending", async () => {
    const library = await openLibrary();
    const controller = new AbortController();
    const zip = await encodeBackup(snapshot);
    const index = await decodeBackup(zip);
    const pendingRead = vi.spyOn(zip, "slice").mockImplementation(() => {
      queueMicrotask(() => controller.abort());
      return { arrayBuffer: () => new Promise<ArrayBuffer>(() => {}) } as Blob;
    });
    try {
      await expect(restoreBackupLibrary(library, zip, index, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
      expect(pendingRead).toHaveBeenCalled();
      expect(await library.list()).toEqual([]);
      expect(await library.db.getAllKeys("fileChunks")).toEqual([]);
      expect(await library.db.getAll("annotations")).toEqual([]);
    } finally {
      pendingRead.mockRestore();
      await library.delete(id);
      library.db.close();
    }
  });

  it("rejects non-allowlisted formats during archive validation", async () => {
    const zip = await encodeBackup(snapshot);
    await expect(decodeBackup(zip, undefined, ["epub"])).rejects.toMatchObject({ code: "unsupported-backup-format" });
    await expect(decodeBackup(zip)).resolves.toMatchObject({ books: [{ book }] });
  });

  it("rejects a forged cover with an allowlisted MIME type", async () => {
    const disguisedCover = new Blob(["<svg/>"], { type: "image/png" });
    await expect(encodeBackup({ ...snapshot, books: [{ book, file, cover: disguisedCover }] }))
      .rejects.toMatchObject({ code: "invalid-backup" });
  });

  it("rejects invalid local filenames, duplicate central filenames, and corrupted cover data", async () => {
    const original = await encodeBackup(snapshot);
    const content = new Uint8Array(await original.arrayBuffer());
    const ascii = (value: string) => new TextEncoder().encode(value);
    const replaceAt = (haystack: Uint8Array, find: Uint8Array, replacement: Uint8Array, from = 0) => {
      const index = haystack.findIndex((byte, index) =>
        index >= from && byte === find[0] && find.every((value, offset) => haystack[index + offset] === value));
      expect(index).toBeGreaterThanOrEqual(0);
      haystack.set(replacement, index);
      return index;
    };
    const mismatched = content.slice();
    replaceAt(mismatched, ascii("manifest.json"), ascii("Manifest.json"));
    await expect(decodeBackup(new Blob([mismatched]))).rejects.toMatchObject({ code: "invalid-backup" });

    const withExtra = new Uint8Array(await (await archive(book, "Truyện Kiều", "Manifest.json")).arrayBuffer());
    const local = replaceAt(withExtra, ascii("Manifest.json"), ascii("manifest.json"));
    replaceAt(withExtra, ascii("Manifest.json"), ascii("manifest.json"), local + 1);
    await expect(decodeBackup(new Blob([withExtra]))).rejects.toMatchObject({ code: "invalid-backup" });

    const corrupt = content.slice();
    const png = new Uint8Array(await cover.arrayBuffer());
    const changed = png.slice();
    changed[changed.length - 1] ^= 1;
    replaceAt(corrupt, png, changed);
    await expect(decodeBackup(new Blob([corrupt]))).rejects.toMatchObject({ code: "invalid-backup" });
  });

  it("rejects non-stored ZIP entries before extracting them", async () => {
    const writer = new ZipWriter(new BlobWriter(), { useWebWorkers: false });
    await writer.add("manifest.json", new TextReader(JSON.stringify({ version: 1, books: [], annotations: [] })), { level: 6 });
    await expect(decodeBackup(await writer.close())).rejects.toMatchObject({ code: "invalid-backup" });
  });

  it("streams ZIP output into a caller-owned sink", async () => {
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let closed = false;
    const destination = new WritableStream<Uint8Array>({
      write(chunk) { chunks.push(new Uint8Array(chunk)); },
      close() { closed = true; },
    });
    await encodeBackup(snapshot, { destination });
    expect(closed).toBe(true);
    expect((await decodeBackup(new Blob(chunks))).books[0].book).toEqual(book);
  });

  it("honors cancellation before allocating or reading archive data", async () => {
    const signal = AbortSignal.abort();
    await expect(encodeBackup(snapshot, { signal })).rejects.toMatchObject({ name: "AbortError" });
    await expect(decodeBackup(new Blob(), signal)).rejects.toMatchObject({ name: "AbortError" });
  });

  it.each([
    ["wrong hash", "Truyện KiềU", {}],
    ["wrong size", "", {}],
    ["wrong schema", "Truyện Kiều", { progress: "0.45" }],
    ["unknown format", "Truyện Kiều", { format: "html" }],
    ["mismatched file type", "Truyện Kiều", { format: "pdf" }],
    ["storage path in metadata", "Truyện Kiều", { opfsPath: "../elsewhere" }],
    ["invalid ID", "Truyện Kiều", { id: "../elsewhere" }],
    ["invalid tags", "Truyện Kiều", { tags: ["poetry", 42] }],
  ])("rejects %s", async (_label, contents, override) => {
    const zip = await archive({ ...book, ...override }, contents);
    await expect(decodeBackup(zip)).rejects.toMatchObject({ code: "invalid-backup" });
  });

  it.each(["../escape", "books\\book", "books/unknown", "Manifest.json"])(
    "rejects unsafe or unexpected entry %s",
    async (path) => {
      const zip = await archive(book, "Truyện Kiều", path);
      await expect(decodeBackup(zip)).rejects.toMatchObject({ code: "invalid-backup" });
    },
  );

  it("rejects active cover types and dangling annotations", async () => {
    const writer = new ZipWriter(new BlobWriter(), { level: 0, useWebWorkers: false });
    await writer.add("manifest.json", new TextReader(JSON.stringify({
      version: 1, books: [{ ...book, cover: { type: "image/svg+xml", sizeBytes: 6 } }], annotations: [],
    })));
    await writer.add(`books/${id}`, new TextReader("Truyện Kiều"));
    await writer.add(`covers/${id}`, new TextReader("<svg/>"));
    await expect(decodeBackup(await writer.close())).rejects.toMatchObject({ code: "invalid-backup" });
    await expect(encodeBackup({ books: [], annotations: [annotation] })).rejects.toMatchObject({ code: "invalid-backup" });
  });
});

async function archive(metadata: unknown, contents: string, extra?: string) {
  const writer = new ZipWriter(new BlobWriter(), { level: 0, useWebWorkers: false });
  await writer.add("manifest.json", new TextReader(JSON.stringify({ version: 1, books: [metadata], annotations: [] })));
  await writer.add(`books/${id}`, new TextReader(contents));
  // A directory or unrelated file, even when all required entries are present.
  if (extra) await writer.add(extra, new TextReader("extra"));
  return writer.close();
}
