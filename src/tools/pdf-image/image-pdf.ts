import { concatTransformationMatrix, degrees, PDFDocument, popGraphicsState, pushGraphicsState } from "pdf-lib";
import { imagePdfGeometry, type ImageCompression, type ImagePageOrientation, type ImagePdfLayout } from "./pdf-image";

export type PdfImageSource = { type: string; bytes: ArrayBuffer; rotation: number };

// Read only the bounded TIFF orientation entry; malformed metadata falls back to raw pixels.
function jpegOrientation(bytes: ArrayBuffer): number {
  const view = new DataView(bytes);
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return 1;
  for (let offset = 2; offset + 4 <= view.byteLength;) {
    const marker = view.getUint16(offset);
    if (marker === 0xffda || marker === 0xffd9) break;
    const length = view.getUint16(offset + 2);
    const end = offset + 2 + length;
    if (length < 2 || end > view.byteLength) break;
    if (marker === 0xffe1 && length >= 16 &&
        view.getUint32(offset + 4) === 0x45786966 && view.getUint16(offset + 8) === 0) {
      const tiff = offset + 10;
      const order = view.getUint16(tiff);
      if (order !== 0x4949 && order !== 0x4d4d) return 1;
      const little = order === 0x4949;
      if (view.getUint16(tiff + 2, little) !== 42) return 1;
      const directory = tiff + view.getUint32(tiff + 4, little);
      if (directory < tiff + 8 || directory + 2 > end) return 1;
      const count = view.getUint16(directory, little);
      for (let index = 0; index < count; index += 1) {
        const entry = directory + 2 + index * 12;
        if (entry + 12 > end) return 1;
        if (view.getUint16(entry, little) === 0x0112 &&
            view.getUint16(entry + 2, little) === 3 &&
            view.getUint32(entry + 4, little) === 1) {
          const value = view.getUint16(entry + 8, little);
          return value >= 1 && value <= 8 ? value : 1;
        }
      }
    }
    offset = end;
  }
  return 1;
}

function orientationMatrix(orientation: number, width: number, height: number): [number, number, number, number, number, number] {
  switch (orientation) {
    case 2: return [-1, 0, 0, 1, width, 0];
    case 3: return [-1, 0, 0, -1, width, height];
    case 4: return [1, 0, 0, -1, 0, height];
    case 5: return [0, -1, -1, 0, height, width];
    case 6: return [0, -1, 1, 0, 0, width];
    case 7: return [0, 1, 1, 0, 0, 0];
    case 8: return [0, 1, -1, 0, height, 0];
    default: return [1, 0, 0, 1, 0, 0];
  }
}

export async function compressImage(bytes: ArrayBuffer, type: string, compression: Exclude<ImageCompression, "off">) {
  const bitmap = await createImageBitmap(new Blob([bytes], { type }));
  try {
    if (bitmap.width * bitmap.height > 50_000_000) {
      throw new Error("An image exceeds the 50 megapixel compression limit.");
    }
    const maxEdge = compression === "balanced" ? 2400 : 1600;
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas rendering is unavailable.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await canvas.convertToBlob({
      type: "image/jpeg", quality: compression === "balanced" ? 0.8 : 0.6,
    });
    return { bytes: await blob.arrayBuffer(), width: bitmap.width, height: bitmap.height };
  } finally {
    bitmap.close();
  }
}

export async function buildImagePdf(
  files: PdfImageSource[],
  layout: ImagePdfLayout,
  compression: ImageCompression,
  progress?: (completed: number, total: number) => void,
  isCancelled: () => boolean = () => false,
  pageOrientation: ImagePageOrientation = "portrait",
) {
  const document = await PDFDocument.create();
  for (let index = 0; index < files.length; index += 1) {
    if (isCancelled()) throw new DOMException("Cancelled", "AbortError");
    const file = files[index];
    const compressed = compression === "off" ? null : await compressImage(file.bytes, file.type, compression);
    if (isCancelled()) throw new DOMException("Cancelled", "AbortError");
    const image = compressed
      ? await document.embedJpg(compressed.bytes)
      : file.type === "image/png" ? await document.embedPng(file.bytes) : await document.embedJpg(file.bytes);
    const orientation = !compressed && file.type === "image/jpeg" ? jpegOrientation(file.bytes) : 1;
    const original = compressed ?? (orientation >= 5
      ? { width: image.height, height: image.width } : image.scale(1));
    const rotation = ((file.rotation % 360) + 360) % 360;
    const geometry = imagePdfGeometry(original.width, original.height, rotation, layout, pageOrientation);
    const pageSize: [number, number] = [geometry.rawWidth, geometry.rawHeight];
    const page = document.addPage(pageSize);
    page.setRotation(degrees(rotation));
    const { scale, imageWidth: width, imageHeight: height } = geometry;
    const x = (pageSize[0] - width) / 2;
    const y = (pageSize[1] - height) / 2;
    if (orientation === 1) {
      page.drawImage(image, { x, y, width, height });
    } else {
      const [a, b, c, d, e, f] = orientationMatrix(orientation, image.width, image.height);
      page.pushOperators(pushGraphicsState(), concatTransformationMatrix(
        a * scale, b * scale, c * scale, d * scale, x + e * scale, y + f * scale,
      ));
      page.drawImage(image, { x: 0, y: 0, width: image.width, height: image.height });
      page.pushOperators(popGraphicsState());
    }
    progress?.(index + 1, files.length);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  if (isCancelled()) throw new DOMException("Cancelled", "AbortError");
  return document.save();
}
