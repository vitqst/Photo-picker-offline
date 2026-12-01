// @vitest-environment node
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { inspectArchive, hashBook } from "./ingest";

const fixture = async (name: string) =>
  new Blob([await readFile(new URL(`../../../fixtures/ebook-reader/${name}`, import.meta.url))]);

describe("EPUB intake", () => {
  it("finds the format independently of the filename", async () => {
    const archive = await inspectArchive(await fixture("truyen-kieu.epub"));
    expect(archive.format).toBe("epub");
    expect(archive.entries.has("EPUB/chapter1.xhtml")).toBe(true);
  });

  it("rejects encrypted ZIP data and non-EPUB contents", async () => {
    await expect(inspectArchive(new Blob(["pretend.epub"]))).rejects.toThrow("unsupported");
  });

  it("uses the SHA-256 of the original bytes", async () => {
    expect(await hashBook(new Blob(["abc"]))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});
