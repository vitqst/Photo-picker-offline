import { hashBook, inspectArchive } from "./ingest";

let archive: Awaited<ReturnType<typeof inspectArchive>> | undefined;
self.onmessage = async ({ data }: MessageEvent<{ id: number; file?: Blob; path?: string; hash?: boolean }>) => {
  try {
    let result;
    if (data.file) {
      archive = await inspectArchive(data.file);
      result = {
        entries: Array.from(archive.entries, ([path, entry]) => [path, entry.size]),
        hash: data.hash ? await hashBook(data.file) : undefined,
      };
    } else if (data.path !== undefined) {
      result = await archive?.entries.get(data.path)?.read();
    }
    self.postMessage({ id: data.id, result });
  } catch (error) {
    self.postMessage({ id: data.id, error: error instanceof Error ? error.message : "corrupt" });
  }
};
