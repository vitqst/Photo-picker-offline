import "fake-indexeddb/auto";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { captureEpubSelection, useEpubAnnotations } from "./epub-annotations";
import { EpubAnnotationsPanel } from "./epub-annotations-ui";
import type { FoliateView } from "./epub-reader";
import { openLibrary } from "./library";
import { Overlayer } from "./vendor/overlayer.js";

const passage = { text: "Trăm năm", location: "epubcfi(/6/2!/4/2,/1:0,/1:8)" };
const marker = "epubcfi(/6/4!/4/2:0)";
const book = { id: "epub-1", title: "Truyện Kiều", format: "epub" as const };
const temporary = { book, temporary: true, readCurrentCfi: () => marker };

it("anchors a chapter selection with Foliate getCFI", () => {
  const line = document.createElement("p");
  line.textContent = passage.text;
  document.body.append(line);
  const range = document.createRange();
  range.selectNodeContents(line);
  const selection = document.getSelection()!;
  selection.addRange(range);
  const getCFI = vi.fn(() => passage.location);
  const view = Object.assign(document.createElement("div"), { getCFI }) as unknown as FoliateView;
  try {
    expect(captureEpubSelection(view, 4, document)).toEqual(passage);
    expect(getCFI).toHaveBeenCalledWith(4, range);
    selection.removeAllRanges();
    expect(captureEpubSelection(view, 4, document)).toBeUndefined();
  } finally {
    selection.removeAllRanges();
    line.remove();
  }
});

it("restores notes and bookmarks for the current library EPUB", async () => {
  const library = await openLibrary();
  const options = { ...temporary, temporary: false, library };
  await library.db.put("books", { ...book, addedAt: 1, progress: 0, sizeBytes: 1, opfsPath: "idb:epub-1" });
  const first = renderHook(() => useEpubAnnotations(options));
  try {
    await waitFor(() => expect(first.result.current.ready).toBe(true));
    await act(async () => {
      await first.result.current.addHighlight(passage, "green");
      await first.result.current.addBookmark();
      await first.result.current.addBookmark();
    });
    const highlight = first.result.current.items.find((item) => item.type === "highlight")!;
    await act(() => first.result.current.saveNote(highlight.id, "  Opening lines  "));
    first.unmount();

    const restored = renderHook(() => useEpubAnnotations(options));
    await waitFor(() => expect(restored.result.current.items).toHaveLength(2));
    expect(restored.result.current.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ ...passage, color: "green", note: "Opening lines" }),
      expect.objectContaining({ type: "bookmark", location: marker }),
    ]));
    await act(() => restored.result.current.remove(highlight.id));
    expect(await library.db.get("annotations", highlight.id)).toBeUndefined();
    restored.unmount();
  } finally {
    await library.delete(book.id);
    library.db.close();
  }
});

it("keeps temporary annotations in memory and resets across book sessions", async () => {
  const library = await openLibrary();
  const get = vi.spyOn(library.db, "getAllFromIndex");
  const transaction = vi.spyOn(library.db, "transaction");
  const { result, rerender } = renderHook((options) => useEpubAnnotations(options), {
    initialProps: { ...temporary, library },
  });
  try {
    await act(async () => {
      await result.current.addHighlight(passage, "blue");
      await result.current.addBookmark();
    });
    expect(result.current.items).toHaveLength(2);
    rerender({ ...temporary, library, book: { ...book, id: "another" } });
    expect(result.current.items).toEqual([]);
    expect(get).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  } finally {
    library.db.close();
  }
});

it("replays highlights on a recreated overlay and removes them through Foliate", async () => {
  const element = document.createElement("div");
  const drawn = new Map<string, Element>();
  const addAnnotation = async (annotation: { value: string }, remove?: boolean) => {
    await Promise.resolve();
    if (remove) drawn.delete(annotation.value);
    else element.dispatchEvent(new CustomEvent("draw-annotation", { detail: {
      annotation,
      draw: (drawHighlight: (rects: DOMRect[], options: { color: string }) => Element, options: { color: string }) =>
        drawn.set(annotation.value, drawHighlight([new DOMRect(2, 3, 4, 5)], options)),
    } }));
  };
  const view = Object.assign(element, { addAnnotation }) as unknown as FoliateView;
  const { result } = renderHook(() => useEpubAnnotations(temporary));
  const detach = result.current.attachView(view);
  await act(async () => {
    await result.current.addHighlight(passage, "pink");
    await result.current.addBookmark();
  });
  await waitFor(() => expect(drawn.get(passage.location)).toHaveAttribute("fill", "#f276b7"));
  expect(drawn.has(marker)).toBe(false);
  drawn.clear();
  fireEvent(element, new CustomEvent("create-overlay", { detail: { index: 0 } }));
  await waitFor(() => expect(drawn.has(passage.location)).toBe(true));
  await act(() => result.current.remove(result.current.items.find((item) => item.type === "highlight")!.id));
  await waitFor(() => expect(drawn.has(passage.location)).toBe(false));
  detach();
  await act(() => result.current.addHighlight(passage, "pink"));
  expect(drawn.size).toBe(0);
});

it("supplies Foliate overlays for fixed-layout chapter documents", async () => {
  const element = document.createElement("div");
  const renderer = document.createElement("div");
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const doc = frame.contentDocument!;
  const getContents = (): { doc: Document; index?: number; overlayer?: Overlayer }[] => [{ doc }];
  const fixedRenderer = Object.assign(renderer, { getContents });
  const addAnnotation = async (annotation: { value: string }, remove?: boolean) => {
    await Promise.resolve();
    const chapter = fixedRenderer.getContents().find((item) => item.index === 0);
    const overlay = chapter?.overlayer;
    if (!overlay) return;
    overlay.remove(annotation.value);
    if (remove) return;
    const range = doc.createRange();
    Object.defineProperty(range, "getClientRects", { value: () => [new DOMRect(2, 3, 4, 5)] });
    element.dispatchEvent(new CustomEvent("draw-annotation", { detail: {
      annotation,
      draw: (paint: typeof Overlayer.highlight, options: { color: string }) =>
        overlay.add(annotation.value, range, paint, options),
    } }));
  };
  // Foliate normally forwards the renderer's create-overlayer event through its view.
  renderer.addEventListener("create-overlayer", (event) => {
    const { index, attach } = (event as CustomEvent).detail;
    element.dispatchEvent(new CustomEvent("create-overlay", { detail: { index } }));
    attach(new Overlayer());
  });
  const view = Object.assign(element, { renderer: fixedRenderer, addAnnotation, isFixedLayout: true }) as unknown as FoliateView;
  const { result } = renderHook(() => useEpubAnnotations(temporary));
  const detach = result.current.attachView(view);
  try {
    await act(() => result.current.addHighlight(passage, "green"));
    fireEvent(element, new CustomEvent("load", { detail: { doc, index: 0 } }));
    await waitFor(() => expect(doc.querySelector("svg g")?.getAttribute("fill")).toBe("#44c86a"));
    detach();
    expect(doc.querySelector("svg")).toBeNull();
    expect(fixedRenderer.getContents).toBe(getContents);
  } finally {
    detach();
    frame.remove();
  }
});

it("uses a selected passage and the live bookmark CFI in the Vietnamese panel", async () => {
  let cfi = passage.location;
  function Panel({ selected }: { selected?: typeof passage }) {
    const annotations = useEpubAnnotations({ ...temporary, readCurrentCfi: () => cfi });
    return <EpubAnnotationsPanel locale="vi" annotations={annotations} selected={selected} />;
  }
  const { rerender } = render(<Panel />);
  expect(screen.getByRole("button", { name: "Tô sáng màu xanh dương" })).toBeDisabled();
  rerender(<Panel selected={passage} />);
  expect(screen.getAllByRole("button", { name: /^Tô sáng màu/ })).toHaveLength(4);
  fireEvent.click(screen.getByRole("button", { name: "Tô sáng màu xanh dương" }));
  await screen.findByText(passage.text);
  const note = screen.getByRole("textbox", { name: /Ghi chú/ });
  fireEvent.change(note, { target: { value: "Ghi nhớ" } });
  fireEvent.click(screen.getByRole("button", { name: "Lưu ghi chú" }));
  cfi = marker;
  fireEvent.click(screen.getByRole("button", { name: "Đánh dấu vị trí" }));
  await screen.findByText("Dấu trang");
  expect(note).toHaveValue("Ghi nhớ");
});

it("exports literal Markdown text with notes, colors, and locations", async () => {
  const { result } = renderHook(() => useEpubAnnotations(temporary));
  await act(async () => {
    await result.current.addHighlight({ ...passage, text: "One\n<script> **two**" }, "yellow");
    await result.current.addBookmark();
  });
  const highlight = result.current.items.find((item) => item.type === "highlight")!;
  await act(() => result.current.saveNote(highlight.id, "Read [again](https://example.com)"));
  const markdown = result.current.exportMarkdown("en");
  expect(markdown).toContain("# Truyện Kiều");
  expect(markdown).toContain("Yellow");
  expect(markdown).toContain("> One\n> \\<script\\> \\*\\*two\\*\\*");
  expect(markdown).toContain("Read \\[again\\]\\(https\\://example\\.com\\)");
  expect(markdown).toContain(marker);
});

it("hides EPUB annotations and rejects edits for an alternate format", async () => {
  function Panel() {
    const annotations = useEpubAnnotations({ ...temporary, book: { ...book, format: "mobi" } });
    return <EpubAnnotationsPanel locale="en" annotations={annotations} selected={passage} />;
  }
  render(<Panel />);
  expect(screen.queryByRole("region", { name: "Annotations" })).not.toBeInTheDocument();
  const { result } = renderHook(() => useEpubAnnotations({ ...temporary, book: { ...book, format: "mobi" } }));
  expect(await result.current.addHighlight(passage, "yellow")).toBe(false);
  expect(result.current.items).toEqual([]);
});
