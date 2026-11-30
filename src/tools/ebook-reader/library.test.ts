// @vitest-environment node
import "fake-indexeddb/auto";
import { expect, it } from "vitest";
import { openLibrary } from "./library";

it("migrates v1 and persists fallback files, progress and deletion", async () => {
  const library = await openLibrary();
  expect(Array.from(library.db.objectStoreNames)).toEqual(["annotations", "books", "fileChunks", "files", "settings"]);
  const file = new Blob(["original"]);
  const book = { id: "id", title: "Kiều", format: "epub" as const, sizeBytes: file.size, addedAt: 1, progress: 0 };
  await library.save(book, file);
  await library.save(book, file);
  await library.update(book.id, { location: "epubcfi(/6/2!/4/2:1)", progress: 0.4 });
  expect(await library.list()).toMatchObject([{ id: "id", location: "epubcfi(/6/2!/4/2:1)", progress: 0.4 }]);
  expect(await (await library.file((await library.list())[0]!))?.text()).toBe("original");
  await library.delete(book.id);
  expect(await library.list()).toEqual([]);
  expect(await library.db.get("files", "id")).toBeUndefined();
  library.db.close();
});
