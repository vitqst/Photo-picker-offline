import { useEffect, useRef, useState } from "react";

import { ToolActions, ToolPanel, ToolWorkspace } from "../../components/tool/ToolWorkspace";
import type { ToolComponentProps } from "../../registry/types";
import {
  imagePdfGeometry,
  type ImagePageOrientation,
  type ImageCompression,
  type ImagePdfLayout,
  type PdfImageMode,
  validateImageFiles,
  validatePdfImageFile,
} from "./pdf-image";

const copy = {
  en: {
    title: "PDF ↔ image",
    description: "Render PDF pages as PNG or combine images into a PDF locally.",
    settings: "Conversion",
    pdfToImage: "PDF to PNG",
    imageToPdf: "Images to PDF",
    pdfFile: "PDF file",
    images: "Images",
    range: "Page range",
    rangeHint: "Examples: 1-3, 5, last. Up to 50 pages.",
    scale: "Render scale",
    preview: "Page preview and order",
    orientation: "Page orientation",
    portrait: "Portrait",
    landscape: "Landscape",
    moveUp: (name: string) => `Move ${name} up`,
    moveDown: (name: string) => `Move ${name} down`,
    up: "Move up",
    down: "Move down",
    orderHint: "Pages are exported in the order shown. Use the arrows to change their order.",
    moved: (name: string, page: number) => `${name} moved to page ${page}.`,
    rotate: (name: string) => `Rotate ${name} clockwise`,
    compression: "Image compression",
    off: "Off — original quality",
    balanced: "Balanced",
    small: "Smaller file",
    compressionHint: "Compression reduces resolution and converts images to JPEG. Transparent areas become white. File size savings vary by image.",
    layout: "PDF page layout",
    original: "Original image size",
    a4: "A4 contain",
    convert: "Convert",
    cancel: "Cancel processing",
    reset: "Reset",
    privacy: "Selected files do not leave your browser.",
    processing: "Converting…",
    progress: (done: number, total: number) => `${done} of ${total} complete`,
    ready: "Conversion is ready.",
    download: (name: string) => `Download ${name}`,
    result: "Result",
    empty: "Converted output will appear here.",
    failed: "Could not convert the selected files.",
  },
  vi: {
    title: "PDF ↔ ảnh",
    description: "Kết xuất trang PDF thành PNG hoặc ghép ảnh thành PDF cục bộ.",
    settings: "Chuyển đổi",
    pdfToImage: "PDF sang PNG",
    imageToPdf: "Ảnh sang PDF",
    pdfFile: "Tệp PDF",
    images: "Các ảnh",
    range: "Phạm vi trang",
    rangeHint: "Ví dụ: 1-3, 5, last. Tối đa 50 trang.",
    scale: "Tỷ lệ kết xuất",
    preview: "Xem trước và sắp xếp trang",
    orientation: "Hướng trang",
    portrait: "Dọc",
    landscape: "Ngang",
    moveUp: (name: string) => `Di chuyển ${name} lên`,
    moveDown: (name: string) => `Di chuyển ${name} xuống`,
    up: "Lên",
    down: "Xuống",
    orderHint: "Các trang được xuất theo thứ tự hiển thị. Dùng các mũi tên để đổi thứ tự.",
    moved: (name: string, page: number) => `Đã chuyển ${name} đến trang ${page}.`,
    rotate: (name: string) => `Xoay ${name} theo chiều kim đồng hồ`,
    compression: "Nén ảnh",
    off: "Tắt — chất lượng gốc",
    balanced: "Cân bằng",
    small: "Tệp nhỏ hơn",
    compressionHint: "Nén giảm độ phân giải và chuyển ảnh sang JPEG. Vùng trong suốt sẽ thành màu trắng. Mức giảm dung lượng tùy thuộc vào ảnh.",
    layout: "Bố cục trang PDF",
    original: "Kích thước ảnh gốc",
    a4: "Vừa trong A4",
    convert: "Chuyển đổi",
    cancel: "Hủy xử lý",
    reset: "Đặt lại",
    privacy: "Tệp đã chọn không rời khỏi trình duyệt.",
    processing: "Đang chuyển đổi…",
    progress: (done: number, total: number) => `Đã xong ${done} trên ${total}`,
    ready: "Kết quả chuyển đổi đã sẵn sàng.",
    download: (name: string) => `Tải ${name}`,
    result: "Kết quả",
    empty: "Kết quả chuyển đổi sẽ hiện ở đây.",
    failed: "Không thể chuyển đổi các tệp đã chọn.",
  },
} as const;

type Response =
  | { type: "progress"; id: number; completed: number; total: number }
  | { type: "result"; id: number; bytes: ArrayBuffer; name: string; mimeType: string }
  | { type: "cancelled"; id: number }
  | { type: "error"; id: number; message: string };

export default function PdfImageTool({ locale }: ToolComponentProps) {
  const t = copy[locale];
  const [mode, setMode] = useState<PdfImageMode>("pdf-to-image");
  const [files, setFiles] = useState<File[]>([]);
  const [order, setOrder] = useState<number[]>([]);
  const [dimensions, setDimensions] = useState<Record<number, { width: number; height: number }>>({});
  const [orientation, setOrientation] = useState<ImagePageOrientation>("portrait");
  const [rotations, setRotations] = useState<number[]>([]);
  const [compression, setCompression] = useState<ImageCompression>("off");
  const [previews, setPreviews] = useState<string[]>([]);
  const [range, setRange] = useState("");
  const [scale, setScale] = useState(1.5);
  const [layout, setLayout] = useState<ImagePdfLayout>("a4");
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState({ url: "", name: "" });
  const workerRef = useRef<Worker | null>(null);
  const urlRef = useRef("");
  const operationRef = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const urls = mode === "image-to-pdf"
      ? files.map((file) => URL.createObjectURL(file)) : [];
    setPreviews(urls);
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, [files, mode]);

  const revoke = () => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = "";
    setResult({ url: "", name: "" });
  };
  const terminate = () => {
    workerRef.current?.terminate();
    workerRef.current = null;
  };
  useEffect(() => () => {
    operationRef.current += 1;
    terminate();
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
  }, []);

  const reset = (nextMode: PdfImageMode = "pdf-to-image") => {
    operationRef.current += 1;
    terminate();
    revoke();
    setMode(nextMode);
    setFiles([]);
    setRotations([]);
    setOrder([]);
    setDimensions({});
    setOrientation("portrait");
    setCompression("off");
    if (inputRef.current) inputRef.current.value = "";
    setRange("");
    setScale(1.5);
    setLayout("a4");
    setRunning(false);
    setStatus("");
    setError("");
  };

  const convert = async () => {
    setError("");
    try {
      if (mode === "pdf-to-image") validatePdfImageFile(files[0]);
      else validateImageFiles(files);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return;
    }
    revoke();
    terminate();
    const id = operationRef.current + 1;
    operationRef.current = id;
    setRunning(true);
    setStatus(t.processing);
    try {
      const entries = await Promise.all(
        (mode === "image-to-pdf" ? order : files.map((_, index) => index)).map(async (index) => ({
          rotation: rotations[index] ?? 0,
          name: files[index].name,
          type: files[index].type,
          bytes: await files[index].arrayBuffer(),
        })),
      );
      if (operationRef.current !== id) return;
      const worker = new Worker(new URL("./pdf-image.worker.ts", import.meta.url), {
        type: "module",
      });
      workerRef.current = worker;
      worker.onmessage = (event: MessageEvent<Response>) => {
        const response = event.data;
        if (response.id !== id || operationRef.current !== id) return;
        if (response.type === "progress") {
          setStatus(t.progress(response.completed, response.total));
          return;
        }
        terminate();
        setRunning(false);
        if (response.type === "result") {
          const url = URL.createObjectURL(
            new Blob([response.bytes], { type: response.mimeType }),
          );
          urlRef.current = url;
          setResult({ url, name: response.name });
          setStatus(t.ready);
        } else if (response.type === "cancelled") {
          setStatus("");
        } else {
          setStatus("");
          setError(response.message || t.failed);
        }
      };
      worker.onerror = () => {
        if (operationRef.current !== id) return;
        terminate();
        setRunning(false);
        setStatus("");
        setError(t.failed);
      };
      worker.postMessage(
        { type: "convert", id, mode, files: entries, range, scale, layout, compression, orientation },
        entries.map((entry) => entry.bytes),
      );
    } catch (cause) {
      if (operationRef.current !== id) return;
      terminate();
      setRunning(false);
      setStatus("");
      setError(cause instanceof Error ? cause.message : t.failed);
    }
  };

  return (
    <ToolWorkspace title={t.title} description={t.description}>
      <div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-[420px_1fr]">
        <ToolPanel title={t.settings}>
          <fieldset disabled={running} className="flex gap-4">
            <legend className="sr-only">{t.settings}</legend>
            {(["pdf-to-image", "image-to-pdf"] as const).map((value) => (
              <label key={value} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="conversion-mode"
                  checked={mode === value}
                  onChange={() => reset(value)}
                />
                {value === "pdf-to-image" ? t.pdfToImage : t.imageToPdf}
              </label>
            ))}
          </fieldset>
          <label className="mt-4 block text-xs font-semibold text-[var(--vt-text-2)]">
            {mode === "pdf-to-image" ? t.pdfFile : t.images}
            <input
              aria-label={mode === "pdf-to-image" ? t.pdfFile : t.images}
              ref={inputRef}
              disabled={running}
              type="file"
              accept={mode === "pdf-to-image" ? ".pdf,application/pdf" : "image/png,image/jpeg"}
              multiple={mode === "image-to-pdf"}
              onChange={(event) => {
                const selected = Array.from(event.target.files ?? []);
                try {
                  if (mode === "image-to-pdf" && selected.length) validateImageFiles(selected);
                } catch (cause) {
                  setError(cause instanceof Error ? cause.message : t.failed);
                  event.target.value = "";
                  return;
                }
                setFiles(selected);
                setOrder(selected.map((_, index) => index));
                setDimensions({});
                setRotations(selected.map(() => 0));
                setStatus("");
                setError("");
                revoke();
              }}
              className="mt-1.5 block w-full text-sm file:mr-3 file:rounded-lg file:border file:border-[var(--vt-border-2)] file:px-3 file:py-2 file:text-xs"
            />
          </label>
          {mode === "pdf-to-image" ? (
            <>
              <label className="mt-4 block text-xs font-semibold text-[var(--vt-text-2)]">
                {t.range}
                <input aria-label={t.range} value={range} onChange={(event) => setRange(event.target.value)} className="mt-1.5 w-full rounded-lg border border-[var(--vt-border)] bg-[var(--vt-bg-0)] px-3 py-2 text-sm" />
                <span className="mt-1 block font-normal text-[var(--vt-text-3)]">{t.rangeHint}</span>
              </label>
              <label className="mt-4 block text-xs font-semibold text-[var(--vt-text-2)]">
                {t.scale}
                <select aria-label={t.scale} value={scale} onChange={(event) => setScale(Number(event.target.value))} className="mt-1.5 w-full rounded-lg border border-[var(--vt-border)] bg-[var(--vt-bg-0)] px-3 py-2 text-sm">
                  <option value={1}>1×</option><option value={1.5}>1.5×</option><option value={2}>2×</option>
                </select>
              </label>
            </>
          ) : (
            <>
            <label className="mt-4 block text-xs font-semibold text-[var(--vt-text-2)]">
              {t.layout}
              <select disabled={running} aria-label={t.layout} value={layout} onChange={(event) => { setLayout(event.target.value as ImagePdfLayout); revoke(); setStatus(""); }} className="mt-1.5 w-full rounded-lg border border-[var(--vt-border)] bg-[var(--vt-bg-0)] px-3 py-2 text-sm">
                <option value="a4">{t.a4}</option><option value="original">{t.original}</option>
              </select>
            </label>
            {layout === "a4" ? (
              <label className="mt-4 block text-xs font-semibold text-[var(--vt-text-2)]">
                {t.orientation}
                <select disabled={running} aria-label={t.orientation} value={orientation} onChange={(event) => { setOrientation(event.target.value as ImagePageOrientation); revoke(); setStatus(""); }} className="mt-1.5 w-full rounded-lg border border-[var(--vt-border)] bg-[var(--vt-bg-0)] px-3 py-2 text-sm">
                  <option value="portrait">{t.portrait}</option>
                  <option value="landscape">{t.landscape}</option>
                </select>
              </label>
            ) : null}
            <label className="mt-4 block text-xs font-semibold text-[var(--vt-text-2)]">
              {t.compression}
              <select disabled={running} aria-label={t.compression} value={compression} onChange={(event) => { setCompression(event.target.value as ImageCompression); revoke(); setStatus(""); }} className="mt-1.5 w-full rounded-lg border border-[var(--vt-border)] bg-[var(--vt-bg-0)] px-3 py-2 text-sm">
                <option value="off">{t.off}</option>
                <option value="balanced">{t.balanced}</option>
                <option value="small">{t.small}</option>
              </select>
              <span className="mt-2 block font-normal leading-5 text-[var(--vt-text-3)]">{t.compressionHint}</span>
            </label>
            </>
          )}
          <p className="mt-4 text-xs text-[var(--vt-text-3)]">{t.privacy}</p>
          {error ? <p role="alert" className="mt-3 rounded-lg border border-[var(--vt-red)]/40 p-3 text-xs text-[var(--vt-red)]">{error}</p> : null}
          <ToolActions>
            <button type="button" onClick={() => void convert()} disabled={running} className="rounded-lg bg-[var(--vt-accent)] px-3 py-2 text-xs font-bold text-white disabled:opacity-50">{t.convert}</button>
            <button type="button" onClick={() => { operationRef.current += 1; terminate(); setRunning(false); setStatus(""); }} disabled={!running} className="rounded-lg border border-[var(--vt-border-2)] px-3 py-2 text-xs font-semibold disabled:opacity-50">{t.cancel}</button>
            <button type="button" onClick={() => reset()} className="rounded-lg border border-[var(--vt-border-2)] px-3 py-2 text-xs font-semibold">{t.reset}</button>
          </ToolActions>
        </ToolPanel>
        <div className="min-w-0 space-y-4">
        {mode === "image-to-pdf" && files.length > 0 ? (
          <ToolPanel title={t.preview}>
            <p className="mb-4 text-xs leading-5 text-[var(--vt-text-3)]">{t.orderHint}</p>
            <ol className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {order.map((index, position) => {
                const file = files[index];
                const size = dimensions[index] ?? { width: 1, height: 1 };
                const geometry = imagePdfGeometry(size.width, size.height, rotations[index] ?? 0, layout, orientation);
                const previewWidth = Math.min(240 * geometry.pageWidth / geometry.pageHeight, 360);
                return (
                <li key={index} className="min-w-0">
                  <div className="flex min-h-64 items-center justify-center rounded-lg bg-[var(--vt-bg-0)] p-2">
                    <div className="relative overflow-hidden border border-[var(--vt-border)] bg-white shadow-sm" style={{ aspectRatio: `${geometry.pageWidth} / ${geometry.pageHeight}`, width: `min(100%, ${previewWidth}px)` }}>
                      <img src={previews[index]} alt={file.name} onLoad={(event) => {
                        const image = event.currentTarget;
                        setDimensions((values) => ({ ...values, [index]: { width: image.naturalWidth, height: image.naturalHeight } }));
                      }} className="absolute left-1/2 top-1/2 max-w-none object-contain" style={{
                        width: `${100 * geometry.imageWidth / geometry.pageWidth}%`,
                        height: `${100 * geometry.imageHeight / geometry.pageHeight}%`,
                        translate: "-50% -50%",
                        transform: `rotate(${rotations[index] ?? 0}deg)`,
                      }} />
                    </div>
                  </div>
                  <p className="mt-2 break-all text-xs text-[var(--vt-text-2)]">{position + 1}. {file.name}</p>
                  <ToolActions>
                  <button type="button" disabled={running} aria-label={t.rotate(file.name)} onClick={() => {
                    setRotations((values) => values.map((value, position) => position === index ? (value + 90) % 360 : value));
                    revoke(); setStatus("");
                  }} className="mt-2 rounded-lg border border-[var(--vt-border-2)] px-3 py-2 text-xs disabled:opacity-50">↻ 90°</button>
                  {([-1, 1] as const).map((direction) => (
                    <button key={direction} type="button" disabled={running || position + direction < 0 || position + direction >= order.length}
                      aria-label={direction === -1 ? t.moveUp(file.name) : t.moveDown(file.name)}
                      onClick={() => {
                        const next = [...order];
                        [next[position], next[position + direction]] = [next[position + direction], next[position]];
                        setOrder(next); revoke(); setStatus(t.moved(file.name, position + direction + 1));
                      }} className="disabled:opacity-50">
                      {direction === -1 ? `↑ ${t.up}` : `↓ ${t.down}`}
                    </button>
                  ))}
                  </ToolActions>
                </li>
              ); })}
            </ol>
          </ToolPanel>
        ) : null}
        <ToolPanel title={t.result}>
          {status ? <p role="status" aria-live="polite" className="text-sm">{status}</p> : <p className="text-sm text-[var(--vt-text-3)]">{t.empty}</p>}
          {result.url ? <a href={result.url} download={result.name} className="mt-4 inline-flex rounded-lg bg-[var(--vt-accent)] px-3 py-2 text-xs font-bold text-white">{t.download(result.name)}</a> : null}
        </ToolPanel>
        </div>
      </div>
    </ToolWorkspace>
  );
}

