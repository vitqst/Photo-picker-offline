import { useEffect, useRef, useState } from "react";
import type { Locale } from "../../registry/types";
import type { Library } from "./library";

const copy = {
  en: {
    title: "Library backup", export: "Export backup", import: "Import backup", file: "Backup ZIP",
    working: "Processing backup…", cancel: "Cancel backup", exported: "Backup downloaded.",
    completed: (count: number, skipped: number) => `${count} imported, ${skipped} already in your library.`,
    error: "Could not process this backup. Choose an EPUB library backup ZIP.",
  },
  vi: {
    title: "Sao lưu thư viện", export: "Xuất bản sao lưu", import: "Nhập bản sao lưu", file: "Tệp ZIP sao lưu",
    working: "Đang xử lý bản sao lưu…", cancel: "Hủy sao lưu", exported: "Đã tải bản sao lưu.",
    completed: (count: number, skipped: number) => `Đã nhập ${count}, có sẵn ${skipped} trong thư viện.`,
    error: "Không thể xử lý bản sao lưu. Hãy chọn tệp ZIP sao lưu thư viện EPUB.",
  },
} as const;

export function EpubBackupPanel({ library, locale, onImport, disabled, empty }: {
  library: Library; locale: Locale; onImport: () => void; disabled: boolean; empty: boolean;
}) {
  const t = copy[locale];
  const picker = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  const [working, setWorking] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState(false);
  useEffect(() => () => active.current?.abort(), []);

  async function backup(file?: File) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setWorking(true);
    setError(false);
    setStatus("");
    const filename = `ebook-library-${new Date().toISOString().slice(0, 10)}.zip`;
    const savePicker = (window as Window & {
      showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle>;
    }).showSaveFilePicker;
    try {
      const destinationHandle = !file && savePicker ? await savePicker.call(window, { suggestedName: filename }) : undefined;
      controller.signal.throwIfAborted();
      const { exportBackup, restoreBackup } = await import("./backup");
      if (file) {
        const result = await restoreBackup(library, file, { acceptedFormats: ["epub"], signal: controller.signal });
        onImport();
        setStatus(t.completed(result.imported, result.skipped));
      } else if (destinationHandle) {
        const destination = await destinationHandle.createWritable();
        await exportBackup(library, { destination, signal: controller.signal });
        setStatus(t.exported);
      } else {
        const archive = await exportBackup(library, { signal: controller.signal });
        const url = URL.createObjectURL(archive);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        setStatus(t.exported);
      }
    } catch (cause) {
      if (!controller.signal.aborted && !(cause instanceof DOMException && cause.name === "AbortError")) setError(true);
    } finally {
      active.current = null;
      setWorking(false);
    }
  }

  return <section className="ebook-backup" aria-label={t.title}>
    <input ref={picker} type="file" hidden aria-label={t.file} accept=".zip,application/zip"
      onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) void backup(file); event.currentTarget.value = ""; }} />
    <div className="ebook-filters">
      <button type="button" disabled={disabled || working || empty} onClick={() => void backup()}>{t.export}</button>
      <button type="button" disabled={disabled || working} onClick={() => picker.current?.click()}>{t.import}</button>
      {working && <button type="button" onClick={() => active.current?.abort()}>{t.cancel}</button>}
    </div>
    {working && <p role="status">{t.working}</p>}
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{t.error}</p>}
  </section>;
}
