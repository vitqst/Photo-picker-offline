import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { FoliateView } from "./epub-reader";
import {
  epubAnnotationColors, epubAnnotationCopy, type EpubAnnotationColor, type EpubAnnotationsLocale,
} from "./epub-annotations-copy";
import type { Annotation, Book, Library } from "./library";
import { Overlayer } from "./vendor/overlayer.js";

export interface EpubSelectedPassage { text: string; location: string }

interface EpubAnnotationsOptions {
  book: Pick<Book, "id" | "title" | "format">;
  library?: Library | null;
  temporary: boolean;
  readCurrentCfi: () => string | null | undefined;
}

type FoliateHighlight = { value: string; color: EpubAnnotationColor };
type OverlayChapter = { doc: Document | null; index?: number; overlayer?: Overlayer };
type AnnotationView = FoliateView & {
  isFixedLayout?: boolean;
  renderer: FoliateView["renderer"] & { getContents(): OverlayChapter[] };
  addAnnotation(annotation: FoliateHighlight, remove?: boolean): Promise<unknown>;
  getCFI(index: number, range: Range): string;
};
type DrawDetail = {
  annotation: unknown;
  draw(renderer: typeof Overlayer.highlight, options: { color: string }): void;
};

function isCfi(value: string | null | undefined): value is string {
  return typeof value === "string" && /^epubcfi\(\/[^\r\n]+\)$/.test(value);
}

export function captureEpubSelection(view: FoliateView, index: number, doc: Document): EpubSelectedPassage | undefined {
  const selection = doc.getSelection();
  const text = selection?.toString().trim();
  if (!selection?.rangeCount || selection.isCollapsed || !text) return;
  try {
    const location = (view as AnnotationView).getCFI(index, selection.getRangeAt(0));
    if (isCfi(location)) return { text, location };
  } catch {
    // The chapter can be unloaded while a selectionchange event is pending.
  }
}

interface Snapshot {
  items: readonly Annotation[];
  ready: boolean;
  error: boolean;
}

type Change = { put: Annotation } | { remove: string };
type Edit = (items: readonly Annotation[]) => Change | undefined;

function attachFixedLayoutOverlays(view: AnnotationView) {
  const renderer = view.renderer;
  const getContents = renderer.getContents;
  const originalDescriptor = Object.getOwnPropertyDescriptor(renderer, "getContents");
  const chapters = new WeakMap<Document, OverlayChapter>();
  renderer.getContents = () => getContents.call(renderer).map((chapter) =>
    (chapter.doc && chapters.get(chapter.doc)) ?? chapter);

  function load(event: Event) {
    const { doc, index } = (event as CustomEvent<{ doc: Document; index: number }>).detail;
    // FixedLayout emits indexed chapter loads but omits the paginator's overlay event.
    renderer.dispatchEvent(new CustomEvent("create-overlayer", { detail: {
      doc, index,
      attach(overlayer: Overlayer) {
        doc.documentElement.append(overlayer.element);
        chapters.set(doc, { doc, index, overlayer });
      },
    } }));
  }

  view.addEventListener("load", load);
  return () => {
    view.removeEventListener("load", load);
    for (const { overlayer } of renderer.getContents()) overlayer?.element.remove();
    if (originalDescriptor) {
      Object.defineProperty(renderer, "getContents", originalDescriptor);
    } else {
      Reflect.deleteProperty(renderer, "getContents");
    }
  };
}

function bindOverlay(view: AnnotationView, items: readonly Annotation[]) {
  let highlights = new Map<string, FoliateHighlight>();
  const pending = new WeakSet<object>();

  const draw = (event: Event) => {
    const { annotation, draw } = (event as CustomEvent<DrawDetail>).detail;
    if (typeof annotation !== "object" || !annotation || !pending.has(annotation)) return;
    const { value } = annotation as FoliateHighlight;
    const current = highlights.get(value);
    if (current) draw(Overlayer.highlight, { color: epubAnnotationColors[current.color] });
  };

  function add(annotation: FoliateHighlight) {
    pending.add(annotation);
    void view.addAnnotation(annotation).catch(() => {
      // A stale CFI may no longer resolve, but the saved excerpt and note remain accessible.
    });
  }

  const replay = () => highlights.forEach(add);
  view.addEventListener("draw-annotation", draw);
  view.addEventListener("create-overlay", replay);
  function sync(next: readonly Annotation[]) {
    const previous = highlights;
    highlights = new Map(next.flatMap((item) => item.type === "highlight"
      ? [[item.location, { value: item.location, color: item.color ?? "yellow" }] as const]
      : []));
    previous.forEach((annotation, value) => {
      if (!highlights.has(value)) void view.addAnnotation(annotation, true).catch(() => {});
    });
    highlights.forEach((annotation, value) => {
      if (previous.get(value)?.color !== annotation.color) add(annotation);
    });
  }
  const detachFixedLayout = view.isFixedLayout ? attachFixedLayoutOverlays(view) : undefined;
  sync(items);
  return {
    sync,
    dispose() {
      view.removeEventListener("draw-annotation", draw);
      view.removeEventListener("create-overlay", replay);
      if (detachFixedLayout) detachFixedLayout();
      else sync([]);
    },
  };
}

const byCreation = (a: Annotation, b: Annotation) => a.createdAt - b.createdAt || a.id.localeCompare(b.id);

function createSession(bookId: string, enabled: boolean, temporary: boolean, db?: Library["db"]) {
  let snapshot: Snapshot = { items: [], ready: enabled && temporary, error: false };
  let overlay: ReturnType<typeof bindOverlay> | undefined;
  let queue = Promise.resolve();
  const listeners = new Set<() => void>();
  const set = (value: Snapshot) => {
    const changed = snapshot.items !== value.items;
    snapshot = value;
    if (changed) overlay?.sync(value.items);
    listeners.forEach((listener) => listener());
  };
  const enqueue = (action: () => Promise<boolean>) => {
    const task = queue.then(action).catch(() => {
      set({ ...snapshot, error: true });
      return false;
    });
    queue = task.then(() => {});
    return task;
  };

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => snapshot,
    load: () => enqueue(async () => {
      if (!enabled || snapshot.ready || !db) return false;
      const items = await db.getAllFromIndex("annotations", "bookId", bookId);
      set({ items: items.filter((item) => isCfi(item.location)).sort(byCreation), ready: true, error: false });
      return true;
    }),
    edit: (edit: Edit) => enqueue(async () => {
      if (!snapshot.ready) return false;
      let items = snapshot.items;
      let change: Change | undefined;
      if (db) {
        const tx = db.transaction(["books", "annotations"], "readwrite");
        try {
          const storedBook = await tx.objectStore("books").get(bookId);
          if (storedBook?.format !== "epub") throw new Error("Missing library EPUB");
          const store = tx.objectStore("annotations");
          items = (await store.index("bookId").getAll(bookId)).filter((item) => isCfi(item.location));
          change = edit(items);
          if (change) {
            if ("put" in change) await store.put(change.put);
            else await store.delete(change.remove);
          }
        } finally {
          await tx.done;
        }
      } else {
        change = edit(items);
      }
      const next = change && ("put" in change
        ? [...items.filter((item) => item.id !== change.put.id), change.put]
        : items.filter((item) => item.id !== change.remove));
      set({ items: (next ?? [...items]).sort(byCreation), ready: true, error: false });
      return !!change;
    }),
    attachView(view: FoliateView) {
      if (!enabled) return () => {};
      overlay?.dispose();
      const attached = bindOverlay(view as AnnotationView, snapshot.items);
      overlay = attached;
      return () => {
        if (overlay !== attached) return;
        attached.dispose();
        overlay = undefined;
      };
    },
  };
}

function literalMarkdown(text: string) {
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/\r\n?/g, "\n").replace(/[\\`*_{}\[\]()#+.!|~<>:&-]/g, "\\$&");
}

function markdown(title: string, items: readonly Annotation[], locale: EpubAnnotationsLocale) {
  const t = epubAnnotationCopy[locale];
  const blocks = [`# ${literalMarkdown(title.replace(/\s+/g, " ").trim()) || t.label}`, `## ${t.label}`];
  for (const item of items) {
    const heading = item.type === "bookmark" ? t.bookmarkItem : `${t.highlightItem} (${t.names[item.color ?? "yellow"]})`;
    blocks.push(`### ${heading}`);
    if (item.text) blocks.push(literalMarkdown(item.text).split("\n").map((line) => `> ${line}`).join("\n"));
    if (item.note) blocks.push(`${t.note}\n\n${literalMarkdown(item.note).split("\n").map((line) => `> ${line}`).join("\n")}`);
    let fenceLength = 1;
    for (const [run] of item.location.matchAll(/`+/g)) fenceLength = Math.max(fenceLength, run.length + 1);
    const codeFence = "`".repeat(fenceLength);
    blocks.push(`${t.location} ${codeFence} ${item.location} ${codeFence}`);
  }
  return `${blocks.join("\n\n")}\n`;
}

export function useEpubAnnotations({ book, library, temporary, readCurrentCfi }: EpubAnnotationsOptions) {
  const enabled = book.format === "epub";
  const db = temporary || !enabled ? undefined : library?.db;
  const session = useMemo(() => createSession(book.id, enabled, temporary, db), [book.id, enabled, temporary, db]);
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);

  useEffect(() => { void session.load(); }, [session]);

  function add(type: Annotation["type"], location: string | null | undefined, text?: string, color?: EpubAnnotationColor) {
    if (!isCfi(location)) return Promise.resolve(false);
    return session.edit((items) => {
      const existing = items.find((item) => item.type === type && item.location === location);
      if (existing && (type === "bookmark" || (existing.color === color && existing.text === text))) return;
      const now = Date.now();
      return { put: {
        ...existing, id: existing?.id ?? crypto.randomUUID(), bookId: book.id, type, location, text, color,
        createdAt: existing?.createdAt ?? now, updatedAt: now,
      } };
    });
  }

  return {
    ...snapshot, enabled, title: book.title, attachView: session.attachView, retry: session.load,
    addBookmark: () => add("bookmark", readCurrentCfi()),
    addHighlight(selected: EpubSelectedPassage, color: EpubAnnotationColor) {
      const text = selected.text.trim();
      return text ? add("highlight", selected.location, text, color) : Promise.resolve(false);
    },
    saveNote(id: string, note: string) {
      return session.edit((items) => {
        const item = items.find((candidate) => candidate.id === id);
        if (item) return { put: { ...item, note: note.trim() || undefined, updatedAt: Date.now() } };
      });
    },
    remove(id: string) {
      return session.edit((items) => items.some((item) => item.id === id) ? { remove: id } : undefined);
    },
    exportMarkdown: (locale: EpubAnnotationsLocale) => markdown(book.title, snapshot.items, locale),
  };
}

export type EpubAnnotations = ReturnType<typeof useEpubAnnotations>;
