import { openDB, type DBSchema } from "idb";

export type ReceiveFiles = (files: File[]) => void | Promise<void>;

export interface FileLaunchQueue {
  setConsumer(consumer: (params: { files?: readonly Pick<FileSystemFileHandle, "getFile">[] }) => void): void;
}

interface SharedFilesDB extends DBSchema {
  shares: {
    key: string;
    indexes: { expiresAt: number };
    value: {
      expiresAt: number;
      files: { blob: Blob; name: string; lastModified: number }[];
    };
  };
}

/** Register once per reader document. The callback receives one batch per OS launch. */
export function registerFileLaunchConsumer(
  receiveFiles: ReceiveFiles,
  onError: (error: unknown) => void = console.error,
  launchQueue = typeof window === "undefined" ? undefined : (window as Window & { launchQueue?: FileLaunchQueue }).launchQueue,
): boolean {
  if (!launchQueue) return false;
  let pending = Promise.resolve();
  launchQueue.setConsumer(({ files }) => {
    if (!files?.length) return;
    pending = pending.then(async () => {
      const results = await Promise.allSettled(files.map(async (handle) => handle.getFile()));
      const readable: File[] = [];
      for (const result of results) {
        if (result.status === "fulfilled") readable.push(result.value);
        else onError(result.reason);
      }
      if (readable.length) await receiveFiles(readable);
    }).catch(onError);
  });
  return true;
}

/** Claim the current Android share, clear its fragment and hand the batch to the reader. */
export async function receiveSharedFiles(
  receiveFiles: ReceiveFiles,
  hash = typeof window === "undefined" ? "" : window.location.hash,
): Promise<boolean> {
  const token = /^#share=([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/.exec(hash)?.[1];
  if (!token) return false;

  // The classic service worker snippet creates and writes this staging store.
  const db = await openDB<SharedFilesDB>("vit-tools-ebook-share", 1, {
    upgrade(database) {
      database.createObjectStore("shares").createIndex("expiresAt", "expiresAt");
    },
  });
  let share: SharedFilesDB["shares"]["value"] | undefined;
  try {
    // A single read/write transaction prevents two pages from claiming the same share.
    const tx = db.transaction("shares", "readwrite");
    [share] = await Promise.all([tx.store.get(token), tx.store.delete(token), tx.done]);
  } finally {
    db.close();
  }

  if (typeof window !== "undefined" && window.location.hash === hash) {
    const { pathname, search } = window.location;
    window.history.replaceState(window.history.state, "", pathname + search);
  }
  if (!share || share.expiresAt <= Date.now()) return false;

  await receiveFiles(share.files.map(({ blob, name, lastModified }) =>
    new File([blob], name, { type: blob.type, lastModified }),
  ));
  return true;
}
