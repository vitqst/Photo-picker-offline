// @vitest-environment node
import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";

const origin = "https://vit.tools";
const readerPath = "/tools/ebook-reader";
const sharePath = "/tools/ebook-reader/share";
const manifest = JSON.parse(readFileSync("public/manifest.webmanifest", "utf8"));

function workerFetch(factory = indexedDB) {
  let listener: (event: { request: Request; respondWith: (response: Promise<Response>) => void }) => void;
  runInNewContext(readFileSync("src/tools/ebook-reader/file-entry-sw.js", "utf8"), {
    self: {
      location: { origin },
      addEventListener: (_type: string, handle: typeof listener) => { listener = handle; },
    },
    indexedDB: factory, IDBKeyRange, crypto, URL, File, Response,
    fetch: () => { throw new Error("Share POST must stay in the worker"); },
  });
  return (request: Request) => {
    let response: Promise<Response> | undefined;
    listener({ request, respondWith: (value) => { response = value; } });
    return response;
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function shareRequest(files: File[]) {
  const form = new FormData();
  form.append("files", "ignored");
  for (const file of files) form.append("files", file);
  return new Request(origin + sharePath, { method: "POST", body: form });
}

it("associates EPUB with the desktop and Android actions", () => {
  const extensions = [".epub"];
  expect(manifest.file_handlers[0].action).toBe(readerPath);
  expect(Object.values(manifest.file_handlers[0].accept).flat().sort()).toEqual(extensions);
  expect(manifest.share_target).toMatchObject({
    action: sharePath, method: "POST", enctype: "multipart/form-data",
    params: { files: [{ name: "files", accept: expect.arrayContaining([...extensions, "application/epub+zip"]) }] },
  });
});

it("serializes desktop launch batches and delivers readable files in handle order", async () => {
  const { registerFileLaunchConsumer } = await import("./file-entry");
  const first = new File(["a"], "a.epub");
  const second = new File(["b"], "b.pdf");
  const third = new File(["c"], "c.txt");
  const slow = deferred<File>();
  const finished = deferred<void>();
  const receive = vi.fn(async (files: File[]) => {
    if (files[0] === third) finished.resolve();
  });
  const report = vi.fn();
  const queue = { setConsumer: vi.fn<(consumer: (params: { files: { getFile(): Promise<File> }[] }) => void) => void>() };

  registerFileLaunchConsumer(receive, report, queue);
  const consume = queue.setConsumer.mock.calls[0][0];
  consume({ files: [] });
  consume({ files: [
    { getFile: () => slow.promise },
    { getFile: async () => { throw new Error("unreadable"); } },
    { getFile: async () => second },
  ] });
  consume({ files: [{ getFile: async () => third }] });
  await Promise.resolve();
  expect(receive).not.toHaveBeenCalled();
  slow.resolve(first);
  await finished.promise;
  expect(receive.mock.calls).toEqual([[[first, second]], [[third]]]);
  expect(report).toHaveBeenCalledWith(new Error("unreadable"));
});

it("does nothing when desktop launch handling is unavailable", async () => {
  const { registerFileLaunchConsumer } = await import("./file-entry");
  const receive = vi.fn();
  expect(registerFileLaunchConsumer(receive)).toBe(false);
  expect(receive).not.toHaveBeenCalled();
});

it("redirects an Android multipart share and claims that batch exactly once", async () => {
  const { receiveSharedFiles } = await import("./file-entry");
  const intercept = workerFetch();
  const first = await intercept(shareRequest([
    new File(["one"], "Kiều.epub", { type: "application/epub+zip" }),
    new File(["two"], "notes.txt", { type: "text/plain" }),
  ]));
  const second = await intercept(shareRequest([new File(["three"], "third.pdf")]));
  expect(first?.status).toBe(303);
  expect(second?.status).toBe(303);
  const redirect = new URL(first!.headers.get("location")!);
  expect(redirect.origin + redirect.pathname).toBe(origin + readerPath);
  expect(redirect.search).toBe("");
  expect(redirect.hash).toMatch(/^#share=[a-f0-9-]{36}$/);
  const receive = vi.fn((_files: File[]) => {});
  expect(await Promise.all([receiveSharedFiles(receive, redirect.hash), receiveSharedFiles(receive, redirect.hash)])).toEqual([true, false]);
  expect(receive).toHaveBeenCalledTimes(1);
  const files = receive.mock.calls[0][0];
  expect(files.map(({ name, type }) => [name, type])).toEqual([
    ["Kiều.epub", "application/epub+zip"], ["notes.txt", "text/plain"],
  ]);
  expect(await Promise.all(files.map((file) => file.text()))).toEqual(["one", "two"]);
  expect(await receiveSharedFiles(receive, new URL(second!.headers.get("location")!).hash)).toBe(true);
  expect(await receive.mock.calls[1][0][0].text()).toBe("three");
});

it("only intercepts same-origin share POSTs and handles invalid payloads locally", async () => {
  const intercept = workerFetch();
  expect(intercept(new Request(origin + sharePath))).toBeUndefined();
  expect(intercept(new Request(origin + "/elsewhere", { method: "POST" }))).toBeUndefined();
  expect(intercept(new Request("https://elsewhere.test" + sharePath, { method: "POST" }))).toBeUndefined();
  const malformed = new Request(origin + sharePath, {
    method: "POST", headers: { "content-type": "multipart/form-data; boundary=bad" }, body: "bad",
  });
  expect((await intercept(malformed))?.status).toBe(400);
  expect((await intercept(shareRequest([])))?.status).toBe(400);
  const brokenStorage = new Proxy(indexedDB, {
    get: () => () => { throw new Error("Storage blocked"); },
  });
  expect((await workerFetch(brokenStorage)(shareRequest([new File(["book"], "book.epub")])))?.status).toBe(503);
});

it("ignores unrelated fragments without opening the share database", async () => {
  const { receiveSharedFiles } = await import("./file-entry");
  const open = vi.spyOn(indexedDB, "open");
  try {
    expect(await receiveSharedFiles(vi.fn(), "#book=local")).toBe(false);
    expect(open).not.toHaveBeenCalled();
  } finally {
    open.mockRestore();
  }
});
