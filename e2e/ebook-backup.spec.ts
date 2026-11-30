import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";

let server: ViteDevServer;
let origin: string;
test.beforeAll(async () => {
  // Serve source modules so the test can exercise the backup API and EPUB reader on one origin.
  server = await createServer({ server: { host: "127.0.0.1", port: 0, hmr: false } });
  await server.listen();
  origin = new URL(server.resolvedUrls!.local[0]).origin;
});
test.afterAll(async () => { await server?.close(); });

test("restores an EPUB with its cover and tags, and opens it through the private reader", async ({ page, context }) => {
  const unexpectedRequests: string[] = [];
  context.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin !== origin || url.pathname.startsWith("/ebook-untrusted-") || request.method() !== "GET") {
      unexpectedRequests.push(request.url());
    }
  });
  await page.addInitScript(() => {
    localStorage.setItem("vit.locale", '"en"');
    Object.defineProperty(navigator.storage, "getDirectory", { value: undefined });
  });
  await page.goto(origin);
  const fixture = Array.from(await readFile("fixtures/ebook-reader/untrusted-content.epub"));
  const restored = await page.evaluate(async ({ root, fixture }) => {
    const { openLibrary } = await import(`${root}/library.ts`) as typeof import("../src/tools/ebook-reader/library");
    const { hashBook } = await import(`${root}/ingest.ts`) as typeof import("../src/tools/ebook-reader/ingest");
    const { exportBackup, validateBackup, restoreBackup } = await import(`${root}/backup.ts`) as typeof import("../src/tools/ebook-reader/backup");
    const library = await openLibrary();
    const options = { acceptedFormats: ["epub"] } as const;
    const signal = AbortSignal.timeout(10_000);
    try {
      const file = new Blob([new Uint8Array(fixture)], { type: "application/epub+zip" });
      const id = await hashBook(file);
      const cover = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X+6YAAAAASUVORK5CYII="), (char) => char.charCodeAt(0));
      const draft = { id, title: "Truyện Kiều", format: "epub" as const, sizeBytes: file.size, addedAt: 0, progress: 0, tags: ["thơ", "Read later"] };
      const epub = await library.save(draft, file, new Blob([cover], { type: "image/png" }));
      const annotation = { id: "bookmark", bookId: id, type: "bookmark" as const, location: "epubcfi(/6/2)", createdAt: 1, updatedAt: 1 };
      await library.db.put("annotations", annotation);
      const zip = await exportBackup(library, { signal });

      const text = new Blob(["text"]);
      const txt = await hashBook(text);
      await library.save({ id: txt, title: "Text", format: "txt", sizeBytes: text.size, addedAt: 0, progress: 0 }, text);
      const mixed = await exportBackup(library, { signal });
      await library.delete(txt);
      await library.delete(epub.id);

      const rejections = await Promise.all([
        validateBackup(mixed, { ...options, signal }).catch((error: { code: string }) => error.code),
        restoreBackup(library, mixed, { ...options, signal }).catch((error: { code: string }) => error.code),
      ]);
      const afterRejected = {
        books: await library.list(),
        chunks: await library.db.getAllKeys("fileChunks"),
      };
      const conflicting = { ...annotation, bookId: "existing-book" };
      await library.db.put("annotations", conflicting);
      const conflict = await restoreBackup(library, zip, { ...options, signal }).catch((error: { code: string }) => error.code);
      const afterConflict = {
        books: await library.list(),
        chunks: await library.db.getAllKeys("fileChunks"),
        owner: (await library.db.get("annotations", annotation.id))?.bookId,
      };
      await library.db.delete("annotations", annotation.id);

      const summary = await validateBackup(zip, { ...options, signal });
      const result = await restoreBackup(library, zip, { ...options, signal });
      const stored = (await library.get(epub.id))! as typeof draft & typeof epub;
      const storedCover = (await library.cover(stored.coverBlobKey!))!;
      return {
        rejections, afterRejected, conflict, afterConflict, summary, result, tags: stored.tags, path: stored.opfsPath,
        hash: await hashBook((await library.file(stored))!), id: epub.id,
        coverMatches: new Uint8Array(await storedCover.arrayBuffer()).every((byte, index) => byte === cover[index])
          && storedCover.size === cover.length,
        legacyKeys: await library.db.getAllKeys("files"),
      };
    } finally {
      library.db.close();
    }
  }, { root: "/src/tools/ebook-reader", fixture });

  expect(restored).toEqual({
    rejections: ["unsupported-backup-format", "unsupported-backup-format"],
    afterRejected: { books: [], chunks: [] },
    conflict: "annotation-conflict",
    afterConflict: { books: [], chunks: [], owner: "existing-book" },
    summary: { books: 1, annotations: 1, covers: 1 },
    result: { imported: 1, skipped: 0 },
    tags: ["thơ", "Read later"],
    path: `idb-chunks:${restored.id}`,
    id: restored.id,
    hash: restored.id,
    coverMatches: true,
    legacyKeys: [],
  });
  await page.goto(`${origin}/tools/ebook-reader`);
  await expect(page.locator(".ebook-cover img")).toHaveJSProperty("naturalWidth", 1);
  await page.getByRole("button", { name: /^Truyện Kiều/ }).click();
  const chapter = page.frameLocator("iframe[title='Book chapter']");
  await expect(chapter.getByText("Trăm năm", { exact: false })).toBeVisible();
  await chapter.getByText("Test", { exact: true }).click();
  await expect(page.locator("body")).not.toHaveAttribute("data-ebook-script");
  expect(unexpectedRequests).toEqual([]);
});

test("downloads and restores a ZIP through the library backup controls", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("vit.locale", '"en"');
    Object.defineProperty(window, "showSaveFilePicker", { value: undefined });
  });
  await page.goto("/tools/ebook-reader");
  const input = page.locator('input[type="file"][multiple]');
  await expect(input).toBeEnabled();
  await input.setInputFiles("fixtures/ebook-reader/truyen-kieu.epub");
  await page.getByRole("button", { name: "Back to library" }).click();
  const panel = page.getByRole("region", { name: "Library backup" });
  const pendingDownload = page.waitForEvent("download");
  await panel.getByRole("button", { name: "Export backup" }).click();
  const download = await pendingDownload;
  const payload = await readFile(await download.path());

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: /^Delete Truyện Kiều/ }).click();
  await expect(page.getByText("Your library is empty.")).toBeVisible();
  await panel.getByLabel("Backup ZIP").setInputFiles({
    name: download.suggestedFilename(), mimeType: "application/zip", buffer: payload,
  });
  await expect(panel.getByRole("status")).toHaveText("1 imported, 0 already in your library.");
  await expect(page.getByRole("button", { name: /^Truyện Kiều/ })).toBeVisible();
});
