import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { BlobReader, BlobWriter, ZipReader } from "@zip.js/zip.js";

export async function hashBook(file: Blob) {
  if (file.size <= 8 * 1024 * 1024) {
    return bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())));
  }
  const hash = sha256.create();
  const reader = file.stream().getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return bytesToHex(hash.digest());
      hash.update(value);
    }
  } finally {
    reader.releaseLock();
  }
}

export async function inspectArchive(file: Blob) {
  const signature = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (signature.join(",") !== "80,75,3,4") throw new Error("unsupported");
  const zip = new ZipReader(new BlobReader(file), { useWebWorkers: false });
  const entries = new Map<string, { size: number; read: () => Promise<Blob> }>();
  for await (const entry of zip.getEntriesGenerator()) {
    if (entry.directory) continue;
    if (entry.encrypted) throw new Error("drm");
    if (entries.size >= 20_000 || entries.has(entry.filename) || entry.uncompressedSize > 64 * 1024 * 1024) throw new Error("corrupt");
    entries.set(entry.filename, {
      size: entry.uncompressedSize,
      read: () => entry.getData(new BlobWriter(), { checkSignature: true, useWebWorkers: false }),
    });
  }
  const mime = entries.get("mimetype");
  if (!mime || mime.size > 64 || await (await mime.read()).text() !== "application/epub+zip") {
    throw new Error("unsupported");
  }
  return { format: "epub" as const, entries };
}
