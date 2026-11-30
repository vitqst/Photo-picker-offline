import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { EpubSpeechControls } from "./epub-speech-controls";
import { useEpubSpeech, type EpubSpeechView } from "./epub-speech";
import { epubSentences } from "./epub-speech-text";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function chapter(body: string) {
  return new DOMParser().parseFromString(
    `<html xmlns="http://www.w3.org/1999/xhtml"><body>${body}</body></html>`,
    "application/xhtml+xml",
  );
}

it("preserves inline ranges, separates blocks and line breaks, and skips hidden content", () => {
  const doc = chapter("<p>Xin <em>chào</em>! Tiếp nhé.</p><p>Thơ<br/>Dòng hai</p><p hidden=''>Secret</p>");
  const sentences = [...epubSentences(doc, "vi-VN")];
  expect(sentences.map(({ text }) => text)).toEqual(["Xin chào!", "Tiếp nhé.", "Thơ", "Dòng hai"]);
  expect(sentences[0].range.cloneContents().querySelector("em")?.textContent).toBe("chào");
  expect(sentences[1].range.toString()).toBe("Tiếp nhé.");
});

it("segments without Intl.Segmenter and accepts malformed book language metadata", () => {
  vi.stubGlobal("Intl", { ...Intl, Segmenter: undefined });
  const doc = chapter("<p>«Một…» Hai! Ba?</p>");
  expect([...epubSentences(doc, "?")].map(({ text }) => text)).toEqual(["«Một…»", "Hai!", "Ba?"]);
});

function voice(lang: string, localService: boolean, isDefault = false): SpeechSynthesisVoice {
  return { lang, localService, default: isDefault, name: lang, voiceURI: lang };
}

class Utterance {
  constructor(readonly text: string) {}
  voice?: SpeechSynthesisVoice;
  lang?: string;
  rate?: number;
  onend?: () => void;
  onerror?: () => void;
  onboundary?: (event: { charIndex: number }) => void;
}

class Speech extends EventTarget {
  voices = [voice("en-US", true, true), voice("vi", true), voice("vi-VN", false), voice("vi-VN", true)];
  utterances: Utterance[] = [];
  getVoices = () => this.voices;
  speak = (utterance: Utterance) => this.utterances.push(utterance);
  cancel = vi.fn();
  pause = vi.fn();
  resume = vi.fn();
}

function setup(bodies: string[], index = 0) {
  const syn = new Speech();
  vi.stubGlobal("speechSynthesis", syn);
  vi.stubGlobal("SpeechSynthesisUtterance", Utterance);
  const highlights = new Map<string, Range>();
  const view = new EventTarget();
  const docs = bodies.map(chapter);
  const book = { sections: docs.map(() => ({ linear: "yes" })) };
  const overlayer = {
    add: (key: string, range: Range) => highlights.set(key, range),
    remove: (key: string) => highlights.delete(key),
  };
  let visible: Range | null = null;
  const relocate = (reason: string, range: Range | null = null) => {
    visible = range;
    view.dispatchEvent(new CustomEvent("relocate", { detail: { range, reason } }));
  };
  const goTo = vi.fn(async (target: number) => {
    index = target;
    relocate("navigation");
  });
  const scrollToAnchor = vi.fn(async (range: Range) => { relocate("navigation", range); });
  const reader = Object.assign(view, {
    getContents: () => [{ index, doc: docs[index], overlayer }],
    renderer: { scrollToAnchor },
    book,
    goTo,
  }) satisfies EpubSpeechView;
  Object.defineProperty(reader, "lastLocation", { get: () => ({ range: visible }) });
  return { syn, reader, docs, highlights, relocate, scrollToAnchor };
}

it("starts at the visible sentence, prefers a local Vietnamese voice and reveals new sentences", () => {
  const { syn, reader, docs, highlights, relocate, scrollToAnchor } = setup([
    "<p>Opening. Xin chào! Hẹn gặp lại.</p>",
  ]);
  const visible = docs[0].createRange();
  visible.setStart(docs[0].body.firstElementChild!.firstChild!, 12);
  visible.collapse(true);
  relocate("page", visible);
  const { result } = renderHook(() => useEpubSpeech(reader, "vi"));
  act(() => result.current.start());
  expect(syn.utterances[0]).toMatchObject({ text: "Xin chào!", lang: "vi-VN", voice: { localService: true } });
  expect([...highlights.values()].map(String)).toEqual(["Xin chào!"]);
  act(() => result.current.setRate(1.5));
  act(() => syn.utterances[0].onend?.());
  expect(syn.utterances[1]).toMatchObject({ text: "Hẹn gặp lại.", rate: 1.5 });
  expect(scrollToAnchor.mock.calls.at(-1)?.[0].toString()).toBe("H");
  expect([...highlights.values()].map(String)).toEqual(["Hẹn gặp lại."]);
});

it("follows linear sections, skips empty chapters and clears the final highlight", async () => {
  const { syn, reader, highlights } = setup(["<p>First.</p>", "<p>Aside.</p>", "<p/>", "<p>Last.</p>"]);
  reader.book.sections[1].linear = "no";
  const { result } = renderHook(() => useEpubSpeech(reader, "en"));
  act(() => result.current.start());
  await act(async () => syn.utterances[0].onend?.());
  expect(reader.goTo.mock.calls).toEqual([[2], [3]]);
  expect(syn.utterances.map(({ text }) => text)).toEqual(["First.", "Last."]);
  act(() => syn.utterances[1].onend?.());
  expect(result.current.status).toBe("finished");
  expect(highlights.size).toBe(0);
});

it("waits for local voices and never sends a sentence to a remote voice", () => {
  const { syn, reader } = setup(["<p>Private sentence.</p>"]);
  syn.voices = [voice("vi-VN", false, true)];
  const { result } = renderHook(() => useEpubSpeech(reader, "vi"));
  act(() => result.current.start());
  expect(result.current.status).toBe("no-local-voice");
  expect(syn.utterances).toHaveLength(0);
  syn.voices.push(voice("en-US", true, true));
  act(() => syn.dispatchEvent(new Event("voiceschanged")));
  act(() => result.current.start());
  expect(syn.utterances[0]).toMatchObject({ lang: "en-US", voice: { localService: true } });
  syn.voices = [voice("vi-VN", false)];
  act(() => syn.dispatchEvent(new Event("voiceschanged")));
  expect(result.current.status).toBe("no-local-voice");
  expect(syn.cancel).toHaveBeenCalledTimes(1);
});

it("pauses and resumes, then ignores stale utterance events after manual navigation", () => {
  const { syn, reader, highlights, relocate } = setup(["<p>First. Second.</p>"]);
  const { result } = renderHook(() => useEpubSpeech(reader));
  act(() => result.current.start());
  const staleEnd = syn.utterances[0].onend;
  act(() => result.current.pause());
  expect(result.current.status).toBe("paused");
  expect(syn.pause).toHaveBeenCalledOnce();
  act(() => result.current.resume());
  expect(syn.resume).toHaveBeenCalledOnce();
  act(() => relocate("page"));
  act(() => staleEnd?.());
  expect(result.current.status).toBe("idle");
  expect(syn.utterances).toHaveLength(1);
  expect(highlights.size).toBe(0);
});

it("ignores a section load that finishes after stop", async () => {
  const { syn, reader, highlights } = setup(["<p>First.</p>", "<p>Late.</p>"]);
  let finish!: () => void;
  reader.goTo.mockImplementationOnce(() => new Promise<void>((resolve) => {
    finish = () => { void reader.goTo(1).then(resolve); };
  }));
  const { result } = renderHook(() => useEpubSpeech(reader));
  act(() => result.current.start());
  act(() => syn.utterances[0].onend?.());
  act(() => result.current.stop());
  await act(async () => finish());
  expect(result.current.status).toBe("idle");
  expect(syn.utterances).toHaveLength(1);
  expect(highlights.size).toBe(0);
});

it("keeps one sentence highlight across long utterance chunks and cancels on unmount", () => {
  const sentence = `${"word ".repeat(120)}end.`;
  const { syn, reader, highlights } = setup([`<p>${sentence}</p>`]);
  const { result, unmount } = renderHook(() => useEpubSpeech(reader));
  act(() => result.current.start());
  expect(syn.utterances[0].text.length).toBeLessThan(sentence.length);
  act(() => syn.utterances[0].onend?.());
  expect([...highlights.values()].map(String)).toEqual([sentence]);
  unmount();
  expect(syn.cancel).toHaveBeenCalledOnce();
  expect(highlights.size).toBe(0);
});

it("reports a synthesis error and lets the user restart", () => {
  const { syn, reader, highlights } = setup(["<p>First.</p>"]);
  const { result } = renderHook(() => useEpubSpeech(reader));
  act(() => result.current.start());
  act(() => syn.utterances[0].onerror?.());
  expect(result.current.status).toBe("error");
  expect(highlights.size).toBe(0);
  act(() => result.current.start());
  expect(syn.utterances).toHaveLength(2);
});

it("exposes keyboard-accessible Vietnamese playback and speed controls", () => {
  const { syn, reader } = setup(["<p>Xin chào!</p>"]);
  function Harness() {
    return <EpubSpeechControls speech={useEpubSpeech(reader, "vi")} locale="vi" />;
  }
  render(<Harness />);
  fireEvent.change(screen.getByRole("combobox", { name: "Tốc độ đọc" }), { target: { value: "1.25" } });
  fireEvent.click(screen.getByRole("button", { name: "Đọc thành tiếng" }));
  expect(syn.utterances[0].rate).toBe(1.25);
  fireEvent.click(screen.getByRole("button", { name: "Tạm dừng" }));
  fireEvent.click(screen.getByRole("button", { name: "Tiếp tục" }));
  fireEvent.click(screen.getByRole("button", { name: "Dừng đọc" }));
  expect(syn.cancel).toHaveBeenCalledOnce();
});

it("announces the absence of local voices in English", () => {
  const { syn, reader } = setup(["<p>Private.</p>"]);
  syn.voices = [];
  function Harness() {
    return <EpubSpeechControls speech={useEpubSpeech(reader)} locale="en" />;
  }
  render(<Harness />);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Read aloud" }).disabled).toBe(true);
  expect(screen.getByRole("status").textContent).toMatch(/No on-device voices/);
});

it("follows speech boundaries when a sentence crosses onto the next page", () => {
  const { syn, reader, docs, relocate, scrollToAnchor, highlights } = setup([
    "<p>A sentence across pages.</p>",
  ]);
  const firstPage = docs[0].createRange();
  const text = docs[0].body.firstElementChild!.firstChild!;
  firstPage.setStart(text, 0);
  firstPage.setEnd(text, 11);
  relocate("page", firstPage);
  const { result } = renderHook(() => useEpubSpeech(reader));
  act(() => result.current.start());
  expect(scrollToAnchor).not.toHaveBeenCalled();
  act(() => syn.utterances[0].onboundary?.({ charIndex: 11 }));
  expect(scrollToAnchor.mock.calls[0][0].toString()).toBe("a");
  expect([...highlights.values()].map(String)).toEqual(["A sentence across pages."]);
  expect(result.current.status).toBe("speaking");
});

it("reads the second fixed-layout frame even when Foliate retains the first spine index", async () => {
  const { syn, reader, docs } = setup(["<p>Left.</p>", "<p>Right.</p>"]);
  const renderer: EpubSpeechView["renderer"] = {
    index: 0,
    getSpreadOf: (section) => ({ index: 0, side: section === reader.book.sections[0] ? "left" : "right" }),
  };
  const fixed: EpubSpeechView = reader;
  fixed.renderer = renderer;
  fixed.getContents = () => docs.map((doc) => ({ doc }));
  reader.goTo.mockResolvedValueOnce(undefined);
  const { result } = renderHook(() => useEpubSpeech(fixed));
  act(() => result.current.start());
  await act(async () => syn.utterances[0].onend?.());
  expect(reader.goTo).toHaveBeenCalledWith(1);
  expect(syn.utterances.map(({ text }) => text)).toEqual(["Left.", "Right."]);
});

it("ignores callbacks from a replaced book", () => {
  const { syn, reader } = setup(["<p>Old book. More.</p>"]);
  const { result, rerender } = renderHook(({ view }: { view: EpubSpeechView | null }) => useEpubSpeech(view), {
    initialProps: { view: reader as EpubSpeechView | null },
  });
  act(() => result.current.start());
  const staleEnd = syn.utterances[0].onend;
  rerender({ view: null });
  act(() => staleEnd?.());
  expect(syn.cancel).toHaveBeenCalledTimes(1);
  expect(syn.utterances).toHaveLength(1);
  expect(result.current.status).toBe("unavailable");
});

it("releases the native pause state if a queued end event arrives during pause", () => {
  const { syn, reader } = setup(["<p>First. Second.</p>"]);
  const { result } = renderHook(() => useEpubSpeech(reader));
  act(() => result.current.start());
  act(() => result.current.pause());
  act(() => syn.utterances[0].onend?.());
  expect(syn.utterances).toHaveLength(1);
  act(() => result.current.resume());
  expect(syn.resume).toHaveBeenCalledOnce();
  expect(syn.utterances[1].text).toBe("Second.");
});

it("reads fixed-layout SVG text and skips SVG metadata and definitions", () => {
  const doc = chapter(`<svg xmlns="http://www.w3.org/2000/svg">
    <title>Metadata</title><defs><text>Hidden definition</text></defs>
    <text>Chữ <tspan>Nôm</tspan></text><text>Dòng hai</text>
  </svg>`);
  const sentences = [...epubSentences(doc, "vi")];
  expect(sentences.map(({ text }) => text)).toEqual(["Chữ Nôm", "Dòng hai"]);
  expect(sentences[0].range.toString()).toBe("Chữ Nôm");
});
