// Standalone classic service worker snippet. Include in sw.js or deploy as
// a same-origin importScripts() dependency before enabling the share target.
(() => {
  const SHARE_PATH = "/tools/ebook-reader/share";
  const READER_PATH = "/tools/ebook-reader";
  const SHARE_TTL = 60 * 60 * 1000;

  async function stageFiles(token, files) {
    // Match the staging store opened by receiveSharedFiles in file-entry.ts.
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("vit-tools-ebook-share", 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("shares").createIndex("expiresAt", "expiresAt");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction("shares", "readwrite");
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
        const store = tx.objectStore("shares");
        const now = Date.now();
        store.add({
          expiresAt: now + SHARE_TTL,
          files: files.map((file) => ({
            blob: file.slice(0, file.size, file.type),
            name: file.name,
            lastModified: file.lastModified,
          })),
        }, token);
        const expired = store.index("expiresAt").openKeyCursor(IDBKeyRange.upperBound(now));
        expired.onsuccess = () => {
          const cursor = expired.result;
          if (cursor) {
            store.delete(cursor.primaryKey);
            cursor.continue();
          }
        };
      });
    } finally {
      db.close();
    }
  }

  function localError(status) {
    return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
  }

  async function handleShare(request) {
    if (!/^multipart\/form-data\s*;/i.test(request.headers.get("content-type") ?? "")) return localError(415);
    let form;
    try {
      form = await request.formData();
    } catch {
      return localError(400);
    }
    const files = form.getAll("files").filter((value) => value instanceof File);
    if (!files.length) return localError(400);

    try {
      const token = crypto.randomUUID();
      await stageFiles(token, files);
      const reader = new URL(READER_PATH, self.location.origin);
      reader.hash = `share=${token}`;
      return Response.redirect(reader, 303);
    } catch {
      return localError(503);
    }
  }

  self.addEventListener("fetch", (event) => {
    const { request } = event;
    if (request.method !== "POST") return;
    const url = new URL(request.url);
    if (url.origin === self.location.origin && url.pathname === SHARE_PATH) {
      event.respondWith(handleShare(request));
    }
  });
})();
