import { decodeBackup, encodeBackup } from "./backup-archive";
import { BackupError, type BackupReply, type BackupRequest } from "./backup-types";

self.onmessage = async ({ data }: MessageEvent<BackupRequest>) => {
  let reply: BackupReply;
  try {
    if (data.type === "export") {
      reply = { result: data.destination
        ? await encodeBackup(data.snapshot, { destination: data.destination })
        : await encodeBackup(data.snapshot) };
    } else {
      const snapshot = await decodeBackup(data.archive, undefined, data.acceptedFormats);
      reply = { result: data.type === "restore" ? snapshot : {
        books: snapshot.books.length,
        annotations: snapshot.annotations.length,
        covers: snapshot.books.filter(({ cover }) => cover !== undefined).length,
      } };
    }
  } catch (error) {
    reply = { error: error instanceof BackupError ? error.code : "backup-worker-failed" };
  }
  self.postMessage(reply);
};
