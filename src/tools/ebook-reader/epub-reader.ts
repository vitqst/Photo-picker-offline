import { EPUB } from "./vendor/epub.js";
import "./vendor/view.js";
import { checkEpubEncryption, sanitizeChapter } from "./security";

export interface TocItem { label: string; href: string; subitems?: TocItem[] }
export interface Relocation { reason?: string; time?: { section: number }; cfi: string; fraction: number; tocItem?: TocItem; section?: { current: number; total: number } }
export interface SearchHit { cfi: string; excerpt: { pre: string; match: string; post: string } }
export type FoliateView = HTMLElement & {
  open(book: unknown): Promise<void>;
  init(options: { lastLocation?: string; showTextStart: boolean }): Promise<void>;
  prev(): Promise<void>;
  next(): Promise<void>;
  goLeft(): Promise<void>;
  goRight(): Promise<void>;
  goTo(target: string | number): Promise<void>;
  goToFraction(fraction: number): Promise<void>;
  renderer: HTMLElement & { setStyles?(styles: string): void; snapshotLocation?(): void };
  close(): void;
  search(options: { query: string; signal: AbortSignal; limit: number }): AsyncIterable<string | { subitems: SearchHit[] } | { progress: number }>;
  clearSearch(): void;
  getCFI(index: number, range?: Range): string;
  getContents(): { doc: Document; index: number }[];
  select(target: string): Promise<void>;
  deselect(): void;
  addAnnotation(annotation: { value: string; color?: string }, remove?: boolean): Promise<unknown>;
};

type WorkerResponse = { id: number; result?: unknown; error?: string };

function localArchive(signal: AbortSignal) {
  const worker = new Worker(new URL("./ingest.worker.ts", import.meta.url), { type: "module" });
  let id = 0;
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  const close = () => {
    worker.terminate();
    for (const request of pending.values()) request.reject(new DOMException("Cancelled", "AbortError"));
    pending.clear();
    signal.removeEventListener("abort", close);
  };
  signal.addEventListener("abort", close, { once: true });
  worker.onerror = () => {
    for (const request of pending.values()) request.reject(new Error("corrupt"));
    close();
  };
  worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
    const request = pending.get(data.id);
    pending.delete(data.id);
    if (data.error) request?.reject(new Error(data.error));
    else request?.resolve(data.result);
  };
  return {
    close,
    async request<T>(data: { file?: Blob; path?: string; hash?: boolean }) {
      signal.throwIfAborted();
      return new Promise<unknown>((resolve, reject) => {
        pending.set(++id, { resolve, reject });
        worker.postMessage({ id, ...data });
      }) as Promise<T>;
    },
  };
}

function localized(value: unknown): string | undefined {
  if (typeof value === "string") return value.trim() || undefined;
  if (value && typeof value === "object") return Object.values(value).find((item) => typeof item === "string");
}

const usableTypes = new Set([
  "application/xhtml+xml", "text/html", "text/css", "image/svg+xml",
  "image/png", "image/jpeg", "image/gif", "image/webp", "image/avif",
  "font/woff", "font/woff2", "font/ttf", "font/otf", "application/vnd.ms-opentype",
  "application/font-woff",
]);

export async function openEpub(file: Blob, signal: AbortSignal, hash: boolean) {
  const archive = localArchive(signal);
  let epub: InstanceType<typeof EPUB> | undefined;
  try {
    const index = await archive.request<{ entries: [string, number][]; hash?: string }>({ file, hash });
    const sizes = new Map(index.entries);
    const loadBlob = (path: string) => sizes.has(path)
      ? archive.request<Blob>({ path })
      : Promise.resolve(undefined);
    const read = async (path: string) => (await loadBlob(path))?.text();
    if (sizes.has("META-INF/rights.xml") || sizes.has("META-INF/sinf.xml")) throw new Error("drm");
    checkEpubEncryption(await read("META-INF/encryption.xml"));
    const types = new Map<string, string>();
    const svgSpine = new Set<string>();
    const loadText = async (path: string) => {
      const text = await read(path);
      if (text === undefined) return undefined;
      if (["application/xhtml+xml", "text/html", "image/svg+xml"].includes(types.get(path) ?? "")) {
        const mediaType = types.get(path);
        const mode = svgSpine.has(path) ? "svg-spine"
          : mediaType === "text/html" ? "legacy-html" : mediaType === "image/svg+xml" ? "svg-asset" : undefined;
        return new XMLSerializer().serializeToString(sanitizeChapter(text, mode));
      }
      return text;
    };
    epub = await new EPUB({ loadBlob, loadText, getSize: (path: string) => sizes.get(path) ?? 0, sha1: undefined }).init();
    if (!epub.resources || !epub.sections) throw new Error("corrupt");
    for (const item of epub.resources.manifest) {
      if (types.has(item.href)) throw new Error("corrupt");
      types.set(item.href, item.mediaType);
    }
    for (const section of epub.sections) {
      if (!section || !["application/xhtml+xml", "text/html", "image/svg+xml"].includes(types.get(section.id) ?? "")) {
        throw new Error("corrupt");
      }
    }
    const spineIds = new Set(epub.sections.map((section) => section?.id));
    for (const item of epub.resources.manifest) {
      if (!spineIds.has(item.href)) continue;
      if (item.mediaType === "image/svg+xml") svgSpine.add(item.href);
      if (["image/svg+xml", "text/html"].includes(item.mediaType)) item.mediaType = "application/xhtml+xml";
    }
    const first = epub.sections.find((section) => section && section.linear !== "no" && section.size > 0);
    if (!first) throw new Error("corrupt");
    await first.createDocument();
    epub.transformTarget.addEventListener("load", (event: Event) => {
      const { detail } = event as CustomEvent<{ allow: boolean; type: string }>;
      detail.allow = usableTypes.has(detail.type);
    });
    const coverType = epub.resources.cover?.mediaType;
    const cover = hash && ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"].includes(coverType)
      ? await epub.getCover()
      : undefined;
    const metadata = epub.metadata as { title?: unknown; language?: unknown; author?: { name?: unknown } | string | ({ name?: unknown } | string)[] } | undefined;
    const authorList = metadata?.author;
    const authors = (Array.isArray(authorList) ? authorList : [authorList])
      .map((author) => localized(typeof author === "object" ? author?.name : author)).filter(Boolean);
    return {
      book: epub,
      toc: (epub.toc ?? []) as TocItem[],
      hash: index.hash,
      title: localized(metadata?.title),
      author: authors.join(", ") || undefined,
      language: localized(Array.isArray(metadata?.language) ? metadata.language[0] : metadata?.language),
      cover: cover ?? undefined,
      close() {
        epub?.destroy();
        archive.close();
      },
    };
  } catch (error) {
    epub?.destroy();
    archive.close();
    throw error;
  }
}

export type OpenEpub = Awaited<ReturnType<typeof openEpub>>;
