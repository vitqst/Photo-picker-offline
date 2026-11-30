import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { BlobReader, BlobWriter, ZipReader, ZipWriter, type FileEntry } from "@zip.js/zip.js";
import {
  backupBlob, BackupError, type BackupBook, type BackupIndex, type BackupOptions,
  type BackupRange, type BackupSnapshot, type BackupStreamOptions,
} from "./backup-types";
import type { Annotation, BookFormat } from "./library";

const MiB = 1024 * 1024;
const MAX_TIMESTAMP = 8_640_000_000_000_000;
const MAX_MANIFEST = 8 * MiB;
const MAX_BOOK = 512 * MiB;
const MAX_COVER = 16 * MiB;
const MAX_CONTENT = 1024 * MiB;
const MAX_ZIP_READ = 4 * MiB;
const MAX_BOOKS = 5000;
const MAX_ANNOTATIONS = 100_000;
const BOOK_ID = /^[a-f0-9]{64}$/;
const ENTRY_PATH = /^(?:books|covers)\/[a-f0-9]{64}$/;
const MANIFEST_PATH = "manifest.json";
const BOOK_MIME: Record<BookFormat, string> = {
  epub: "application/epub+zip", pdf: "application/pdf", txt: "text/plain",
  mobi: "application/x-mobipocket-ebook", azw3: "application/vnd.amazon.ebook",
  fb2: "application/x-fictionbook+xml", cbz: "application/vnd.comicbook+zip",
};
const COVER_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"];
const utf8 = new TextDecoder("utf-8", { fatal: true });

type CoverInfo = { type: string; sizeBytes: number };
type Manifest = { version: 1; books: (BackupBook & { cover?: CoverInfo })[]; annotations: Annotation[] };

function invalid(): never {
  throw new BackupError("invalid-backup");
}

function record(value: unknown, fields: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  const allowed = fields.split(" ");
  if (Object.keys(value).some((key) => !allowed.includes(key))) invalid();
  return value as Record<string, unknown>;
}

function text(value: unknown, optional = false): value is string {
  return (optional && value === undefined) || (typeof value === "string" && !value.includes("\0"));
}

function integer(value: unknown, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= max;
}

function validateManifest(value: unknown): Manifest {
  const manifest = record(value, "version books annotations");
  if (!integer(manifest.version)) invalid();
  if (manifest.version !== 1) throw new BackupError("unsupported-backup-version");
  if (!Array.isArray(manifest.books) || !Array.isArray(manifest.annotations)) invalid();
  if (manifest.books.length > MAX_BOOKS || manifest.annotations.length > MAX_ANNOTATIONS) {
    throw new BackupError("backup-too-large");
  }

  const bookIds = new Set<string>();
  let bytes = 0;
  for (const rawBook of manifest.books) {
    const book = record(rawBook, "id title author language format sizeBytes addedAt lastOpenedAt progress location tags cover");
    if (typeof book.id !== "string" || !BOOK_ID.test(book.id) || bookIds.has(book.id)
      || !text(book.title) || !text(book.author, true) || !text(book.language, true) || !text(book.location, true)
      || typeof book.format !== "string" || !Object.hasOwn(BOOK_MIME, book.format)
      || !integer(book.sizeBytes, MAX_BOOK) || !integer(book.addedAt, MAX_TIMESTAMP)
      || (book.lastOpenedAt !== undefined && !integer(book.lastOpenedAt, MAX_TIMESTAMP))
      || typeof book.progress !== "number" || !Number.isFinite(book.progress) || book.progress < 0 || book.progress > 1) invalid();
    if (book.tags !== undefined && (!Array.isArray(book.tags) || !book.tags.every((tag) => text(tag)))) invalid();
    bookIds.add(book.id);
    bytes += book.sizeBytes;

    if (book.cover !== undefined) {
      const cover = record(book.cover, "type sizeBytes");
      if (typeof cover.type !== "string" || !COVER_TYPES.includes(cover.type)
        || !integer(cover.sizeBytes, MAX_COVER) || cover.sizeBytes === 0) invalid();
      bytes += cover.sizeBytes;
    }
    if (bytes > MAX_CONTENT) throw new BackupError("backup-too-large");
  }

  const annotationIds = new Set<string>();
  for (const rawAnnotation of manifest.annotations) {
    const annotation = record(rawAnnotation, "id bookId type location text color note createdAt updatedAt");
    if (!text(annotation.id) || !annotation.id || annotationIds.has(annotation.id)
      || typeof annotation.bookId !== "string" || !bookIds.has(annotation.bookId)
      || (annotation.type !== "bookmark" && annotation.type !== "highlight")
      || !text(annotation.location) || !text(annotation.text, true) || !text(annotation.note, true)
      || (annotation.color !== undefined && !["yellow", "green", "blue", "pink"].some((color) => color === annotation.color))
      || !integer(annotation.createdAt, MAX_TIMESTAMP) || !integer(annotation.updatedAt, MAX_TIMESTAMP)) invalid();
    annotationIds.add(annotation.id);
  }

  return value as Manifest;
}

function ascii(bytes: Uint8Array, offset: number, length: number) {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

async function validateBookType(file: Blob, format: BookFormat) {
  // Text formats and the contents of container formats are interpreted by the normal reader.
  const prefix = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  switch (format) {
    case "epub":
    case "cbz":
      if (ascii(prefix, 0, 4) !== "PK\x03\x04") invalid();
      break;
    case "pdf":
      if (!ascii(prefix, 0, prefix.length).includes("%PDF-")) invalid();
      break;
    case "mobi":
    case "azw3":
      if (ascii(prefix, 60, 8) !== "BOOKMOBI") invalid();
      break;
  }
}

function matchesCoverType(prefix: Uint8Array, type: string) {
  const start = ascii(prefix, 0, 8);
  switch (type) {
    case "image/png": return start === "\x89PNG\r\n\x1a\n";
    case "image/jpeg": return ascii(prefix, 0, 3) === "\xff\xd8\xff";
    case "image/gif": return ["GIF87a", "GIF89a"].includes(ascii(prefix, 0, 6));
    case "image/webp": return start.startsWith("RIFF") && ascii(prefix, 8, 4) === "WEBP";
    case "image/avif": {
      if (prefix.length < 16 || ascii(prefix, 4, 4) !== "ftyp") return false;
      const end = Math.min(prefix.length, new DataView(prefix.buffer).getUint32(0));
      const brands = [ascii(prefix, 8, 4)];
      for (let offset = 16; offset + 4 <= end; offset += 4) brands.push(ascii(prefix, offset, 4));
      return brands.includes("avif") || brands.includes("avis");
    }
    default: return false;
  }
}

async function coverInfo(cover: Blob, inferType = false): Promise<CoverInfo> {
  const prefix = new Uint8Array(await cover.slice(0, 1024).arrayBuffer());
  // Library.cover() reconstructs chunk-backed covers without a MIME type.
  const type = cover.type || (inferType ? COVER_TYPES.find((candidate) => matchesCoverType(prefix, candidate)) : undefined);
  if (!type || !matchesCoverType(prefix, type)) invalid();
  return { type, sizeBytes: cover.size };
}

async function verifyBook(file: Blob, book: BackupBook, signal?: AbortSignal) {
  if (file.size !== book.sizeBytes) invalid();
  await validateBookType(file, book.format);
  const hash = sha256.create();
  await file.stream().pipeTo(new WritableStream<Uint8Array>({
    write(chunk) { hash.update(chunk); },
  }), { signal });
  if (bytesToHex(hash.digest()) !== book.id) invalid();
}

export function encodeBackup(snapshot: BackupSnapshot, options: BackupStreamOptions): Promise<undefined>;
export function encodeBackup(snapshot: BackupSnapshot, options?: BackupOptions): Promise<Blob>;
export async function encodeBackup(
  snapshot: BackupSnapshot, { destination, signal }: BackupOptions & Partial<BackupStreamOptions> = {},
) {
  try {
    signal?.throwIfAborted();
    if (snapshot.books.length > MAX_BOOKS || snapshot.annotations.length > MAX_ANNOTATIONS) {
      throw new BackupError("backup-too-large");
    }
    const books: Manifest["books"] = [];
    for (const { book, cover } of snapshot.books) {
      signal?.throwIfAborted();
      books.push({ ...book, cover: cover && await coverInfo(cover, true) });
    }
    const manifest = validateManifest({ version: 1, books, annotations: snapshot.annotations });
    const json = new Blob([JSON.stringify(manifest)], { type: "application/json" });
    if (json.size > MAX_MANIFEST) throw new BackupError("backup-too-large");

    for (const { book, file } of snapshot.books) {
      signal?.throwIfAborted();
      await verifyBook(file, book, signal);
    }

    // Store entries so restore can CRC-check the bytes and retain Blob slices without inflating them.
    const zip = new ZipWriter<Blob | undefined>(destination ?? new BlobWriter("application/zip"), {
      level: 0, useWebWorkers: false,
    });
    await zip.add(MANIFEST_PATH, new BlobReader(json), { signal });
    for (const { book, file, cover } of snapshot.books) {
      await zip.add(`books/${book.id}`, new BlobReader(file), { signal });
      if (cover) await zip.add(`covers/${book.id}`, new BlobReader(cover), { signal });
    }
    signal?.throwIfAborted();
    const result = await zip.close();
    return destination ? undefined : result;
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  }
}

// zip.js loads the central directory in one read. Bound that allocation independently of the archive size.
class BackupReader extends BlobReader {
  override readUint8Array(offset: number, length: number) {
    if (!integer(length, MAX_ZIP_READ)) throw new BackupError("backup-too-large");
    return super.readUint8Array(offset, length);
  }
}

async function checkedRange(entry: FileEntry, type: string, signal?: AbortSignal, id?: string): Promise<BackupRange> {
  const hash = id && sha256.create();
  let bytes = 0;
  await entry.getData(new WritableStream<Uint8Array>({
    write(chunk) {
      bytes += chunk.length;
      if (bytes > entry.uncompressedSize) invalid();
      if (hash) hash.update(chunk);
    },
  }), { checkCrc32: true, checkOverlappingEntry: true, signal });
  const offset = entry.localDirectory?.dataOffset;
  if (offset === undefined || bytes !== entry.uncompressedSize
    || (hash && bytesToHex(hash.digest()) !== id)) invalid();
  return { offset, sizeBytes: bytes, type };
}

export async function decodeBackup(
  archive: Blob, signal?: AbortSignal, acceptedFormats?: readonly BookFormat[],
): Promise<BackupIndex> {
  signal?.throwIfAborted();
  if (archive.size > MAX_CONTENT + MAX_MANIFEST + MAX_ZIP_READ) throw new BackupError("backup-too-large");
  const zip = new ZipReader(new BackupReader(archive), {
    strictness: "strict", useWebWorkers: false,
  });
  try {
    const entries = new Map<string, FileEntry>();
    let bytes = 0;
    for await (const entry of zip.getEntriesGenerator()) {
      signal?.throwIfAborted();
      const name = entry.filename;
      if (entries.size >= MAX_BOOKS * 2 + 1 || entry.directory || entry.symlink || entry.encrypted
        || entry.compressionMethod !== 0 || entry.compressedSize !== entry.uncompressedSize
        || entries.has(name) || (name !== MANIFEST_PATH && !ENTRY_PATH.test(name))
        || entry.rawFilename.length !== name.length || entry.rawFilename.some((byte, index) => byte !== name.charCodeAt(index))) invalid();
      const max = name === MANIFEST_PATH ? MAX_MANIFEST : name.startsWith("books/") ? MAX_BOOK : MAX_COVER;
      if (!integer(entry.uncompressedSize, max)) throw new BackupError("backup-too-large");
      bytes += entry.uncompressedSize;
      if (bytes > MAX_CONTENT + MAX_MANIFEST) throw new BackupError("backup-too-large");
      entries.set(name, entry);
    }

    function take(name: string, size?: number) {
      const entry = entries.get(name);
      if (!entry || (size !== undefined && entry.uncompressedSize !== size)) invalid();
      entries.delete(name);
      return entry;
    }

    const json = backupBlob(archive, await checkedRange(take(MANIFEST_PATH), "application/json", signal));
    const manifest = validateManifest(JSON.parse(utf8.decode(await json.arrayBuffer())));
    if (acceptedFormats && manifest.books.some(({ format }) => !acceptedFormats.includes(format))) {
      throw new BackupError("unsupported-backup-format");
    }
    const files = manifest.books.map(({ cover, ...book }) => ({
      book,
      fileEntry: take(`books/${book.id}`, book.sizeBytes),
      coverEntry: cover && take(`covers/${book.id}`, cover.sizeBytes),
      cover,
    }));
    if (entries.size) invalid();

    const books: BackupIndex["books"] = [];
    for (const { book, fileEntry, coverEntry, cover } of files) {
      const file = await checkedRange(fileEntry, BOOK_MIME[book.format], signal, book.id);
      await validateBookType(backupBlob(archive, file), book.format);
      const image = coverEntry && cover && await checkedRange(coverEntry, cover.type, signal);
      if (image) await coverInfo(backupBlob(archive, image));
      books.push({ book, file, cover: image });
    }
    signal?.throwIfAborted();
    return { books, annotations: manifest.annotations };
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof BackupError) throw error;
    throw new BackupError("invalid-backup", { cause: error });
  } finally {
    await zip.close();
  }
}
