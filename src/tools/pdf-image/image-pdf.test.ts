import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { PDFDocument, PDFArray, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { buildImagePdf, compressImage } from "./image-pdf";

// A valid 1×1 PNG; page geometry is independent of pixel content.
const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN1cAAAAASUVORK5CYII="), c => c.charCodeAt(0));

describe("image PDF preparation", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("preserves originals without canvas and rotates each PDF page", async () => {
    const bytes = await buildImagePdf([
      { type: "image/png", bytes: png.buffer, rotation: 90 },
      { type: "image/png", bytes: png.buffer, rotation: 0 },
    ], "original", "off");
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(2);
    expect(pdf.getPage(0).getRotation().angle).toBe(90);
    expect(pdf.getPage(1).getRotation().angle).toBe(0);
  });
  it("compresses to bounded JPEG, fills transparency and releases the bitmap", async () => {
    const bitmap = { width: 4000, height: 2000, close: vi.fn() };
    const fillRect = vi.fn();
    const drawImage = vi.fn();
    const convertToBlob = vi.fn().mockResolvedValue(new Blob(["jpeg"], { type: "image/jpeg" }));
    const canvas = vi.fn(function () { return { getContext: () => ({ fillRect, drawImage, fillStyle: "" }), convertToBlob }; });
    vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue(bitmap));
    vi.stubGlobal("OffscreenCanvas", canvas);
    const result = await compressImage(png.buffer, "image/png", "balanced");
    expect(canvas).toHaveBeenCalledWith(2400, 1200);
    expect(fillRect).toHaveBeenCalledWith(0, 0, 2400, 1200);
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 2400, 1200);
    expect(convertToBlob).toHaveBeenCalledWith({ type: "image/jpeg", quality: 0.8 });
    expect(result.width).toBe(4000);
    expect(result.height).toBe(2000);
    expect(bitmap.close).toHaveBeenCalled();
  });
  it("stops before processing a cancelled conversion", async () => {
    await expect(buildImagePdf([{ type: "image/png", bytes: png.buffer, rotation: 0 }], "a4", "off", undefined, () => true)).rejects.toThrow(/cancelled/i);
  });
});


describe("JPEG camera orientation", () => {
  it.each([
    [2, "-1 0 0 1 3 0 cm"],
    [3, "-1 0 0 -1 3 2 cm"],
    [4, "1 0 0 -1 0 2 cm"],
    [5, "0 -1 -1 0 2 3 cm"],
    [6, "0 -1 1 0 0 3 cm"],
    [7, "0 1 1 0 0 0 cm"],
    [8, "0 1 -1 0 2 0 cm"],
  ])("preserves camera orientation %i without recompression", async (orientation, matrix) => {
    const fixture = readFileSync("src/tools/pdf-image/fixtures/oriented.jpg");
    const bytes = Uint8Array.from(fixture).buffer;
    // This fixture has one big-endian EXIF orientation SHORT at byte 48.
    new DataView(bytes).setUint16(48, orientation as number);
    const output = await buildImagePdf([{ bytes, type: "image/jpeg", rotation: 0 }], "original", "off");
    const pdf = await PDFDocument.load(output);
    const page = pdf.getPage(0);
    expect(page.getSize()).toEqual((orientation as number) >= 5 ? { width: 2, height: 3 } : { width: 3, height: 2 });
    const contents = page.node.Contents() as PDFArray;
    const stream = pdf.context.lookup(contents.get(0)) as PDFRawStream;
    const operations = new TextDecoder().decode(decodePDFRawStream(stream).decode());
    expect(operations).toContain(matrix);
  });
});


it("exports portrait and landscape A4 page dimensions regardless of rotation", async () => {
  for (const orientation of ["portrait", "landscape"] as const) {
    const bytes = await buildImagePdf([0, 90, 180, 270].map(rotation => ({type:"image/png",bytes:png.buffer,rotation})), "a4", "off", undefined, undefined, orientation);
    const pdf = await PDFDocument.load(bytes);
    for (const page of pdf.getPages()) {
      const quarter = page.getRotation().angle % 180 !== 0;
      const size = page.getSize();
      const width = quarter ? size.height : size.width;
      const height = quarter ? size.width : size.height;
      expect(width).toBeCloseTo(orientation === "portrait" ? 595.28 : 841.89);
      expect(height).toBeCloseTo(orientation === "portrait" ? 841.89 : 595.28);
    }
  }
});
