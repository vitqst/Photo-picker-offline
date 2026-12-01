import { useEffect, useRef, useState } from "react";
import { epubSentences, speechLanguage, svgNamespace, type EpubSentence } from "./epub-speech-text";
import { Overlayer } from "./vendor/overlayer.js";

interface Contents {
  index?: number;
  doc: Document | null;
  overlayer?: Pick<Overlayer, "add" | "remove">;
}

interface SpineSection { linear?: string }

/** The EPUB-only subset of the vendored foliate-view. */
export interface EpubSpeechView extends EventTarget {
  book: { sections: readonly SpineSection[] };
  lastLocation?: { range?: Range | null } | null;
  getContents(): Contents[];
  renderer: {
    scrollToAnchor?(range: Range, select?: boolean): Promise<unknown>;
    index?: number;
    getSpreadOf?(section: SpineSection): { index: number; side: string } | undefined;
  };
  goTo(index: number): Promise<unknown>;
}

export type EpubSpeechStatus = "unavailable" | "no-local-voice" | "idle" | "speaking" | "paused" | "finished" | "error";

interface Playback {
  start(): void;
  pause(): void;
  resume(): void;
  stop(): void;
}

export interface EpubSpeech extends Playback {
  status: EpubSpeechStatus;
  rate: number;
  setRate(rate: number): void;
}

type ActiveContents = Contents & { index: number; doc: Document };

function activeContents(view: EpubSpeechView, target?: number): ActiveContents | undefined {
  const { renderer } = view;
  const contents = view.getContents();
  let index = renderer.index ?? contents[0]?.index;
  if (index == null || index < 0) return;
  // Fixed-layout frames have no indices. Selecting the other side of the current
  // spread can also leave the renderer's index pointing at the previous side.
  let spread = renderer.getSpreadOf?.(view.book.sections[index]);
  if (target != null && target !== index) {
    const requested = renderer.getSpreadOf?.(view.book.sections[target]);
    if (!requested || requested.index !== spread?.index) return;
    index = target;
    spread = requested;
  }
  const side = spread?.side;
  const active = contents.find((content) => content.index === index)
    ?? contents[side === "right" ? contents.length - 1 : 0];
  if (active?.doc) return { ...active, index, doc: active.doc };
}

function chooseVoice(synthesis: SpeechSynthesis, language?: string) {
  const local = synthesis.getVoices().filter((voice) => voice.localService === true);
  const tag = language?.toLowerCase();
  const base = tag?.split("-")[0];
  const preferred = base === "vi" ? "vi-vn" : tag;
  return local.find((voice) => voice.lang.toLowerCase() === preferred)
    ?? local.find((voice) => voice.lang.toLowerCase() === tag)
    ?? local.find((voice) => voice.lang.toLowerCase().split("-")[0] === base)
    ?? local.find((voice) => voice.default)
    ?? local[0];
}

function documentLanguage(doc: Document) {
  return speechLanguage(doc.documentElement.getAttribute("lang") ||
    doc.documentElement.getAttributeNS("http://www.w3.org/XML/1998/namespace", "lang") || undefined);
}

const highlightName = "vit-epub-speech";
const overlayKey = "foliate-search:" + highlightName;

function highlight(content: ActiveContents, range: Range): () => void {
  const win = content.doc.defaultView as (Window & typeof globalThis) | null;
  const svgText = range.startContainer.parentElement?.namespaceURI === svgNamespace;
  if (!svgText && win?.CSS?.highlights && typeof win.Highlight === "function") {
    const style = content.doc.createElementNS("http://www.w3.org/1999/xhtml", "style");
    style.textContent = `::highlight(${highlightName}) { background-color: rgba(249, 168, 37, .48); }`;
    content.doc.head?.append(style);
    win.CSS.highlights.set(highlightName, new win.Highlight(range));
    return () => {
      win.CSS.highlights.delete(highlightName);
      style.remove();
    };
  }

  const fallback = !content.overlayer && typeof range.getClientRects === "function" ? new Overlayer() : undefined;
  const overlay = content.overlayer ?? fallback;
  if (!overlay) return () => {};
  const element = fallback?.element;
  if (element) content.doc.body.append(element);
  overlay.add(overlayKey, range, Overlayer.highlight, { color: "#f9a825" });
  return () => {
    overlay.remove(overlayKey);
    element?.remove();
  };
}

function* fromVisible(sentences: Iterable<EpubSentence>, visible?: Range | null) {
  const start = visible?.cloneRange();
  start?.collapse(true);
  for (const sentence of sentences) {
    if (start && sentence.range.compareBoundaryPoints(Range.END_TO_END, start) <= 0) continue;
    yield sentence;
  }
}

function chunkEnd(text: string, offset: number) {
  const limit = 240;
  if (text.length - offset <= limit) return text.length;
  const candidate = text.slice(offset, offset + limit);
  const lastSpace = candidate.search(/\s\S*$/u);
  if (lastSpace >= limit / 2) return offset + lastSpace;
  const trailingHighSurrogate = /[\uD800-\uDBFF]$/u.test(candidate);
  return offset + limit - Number(trailingHighSurrogate);
}

interface Run {
  content: ActiveContents;
  sentences: Generator<EpubSentence>;
  sentence?: EpubSentence;
  utterance?: SpeechSynthesisUtterance;
  offset: number;
  paused: boolean;
  clearHighlight?: () => void;
}

function makeRun(content: ActiveContents, language?: string, visible?: Range | null): Run {
  const anchor = visible?.startContainer.ownerDocument === content.doc ? visible : null;
  return {
    content,
    sentences: fromVisible(epubSentences(content.doc, language ?? documentLanguage(content.doc)), anchor),
    offset: 0,
    paused: false,
  };
}

function playback(
  view: EpubSpeechView,
  synthesis: SpeechSynthesis,
  language: string | undefined,
  rate: () => number,
  setStatus: (status: EpubSpeechStatus) => void,
) {
  let run: Run | undefined;
  let navigating = false;
  let revealing = 0;
  let enginePaused = false;
  const events = new AbortController();

  function finish(status: EpubSpeechStatus, cancel = true) {
    const previous = run;
    run = undefined;
    previous?.clearHighlight?.();
    if (previous?.utterance && cancel) synthesis.cancel();
    releasePause();
    setStatus(status);
  }

  function releasePause() {
    if (!enginePaused) return;
    enginePaused = false;
    synthesis.resume();
  }

  function reveal(current: Run, offset: number) {
    const anchor = current.sentence!.anchorAt(offset);
    const visible = view.lastLocation?.range;
    if (visible?.startContainer.ownerDocument === current.content.doc &&
        visible.comparePoint(anchor.startContainer, anchor.startOffset) === 0 &&
        visible.compareBoundaryPoints(Range.END_TO_END, anchor) >= 0) return;
    if (!view.renderer.scrollToAnchor) return;
    revealing++;
    void view.renderer.scrollToAnchor(anchor, false)
      .catch(() => { if (run === current) finish("error"); })
      .finally(() => { revealing--; });
  }

  async function advance(current: Run) {
    try {
      while (run === current && !current.paused) {
        let sentence = current.sentence;
        if (!sentence) {
          const nextSentence = current.sentences.next();
          if (nextSentence.done) {
            current.clearHighlight?.();
            current.clearHighlight = undefined;
            const next = view.book.sections.findIndex((section, index) =>
              index > current.content.index && section && section.linear !== "no");
            if (next === -1) {
              finish("finished");
              return;
            }
            navigating = true;
            try {
              await view.goTo(next);
            } finally {
              navigating = false;
            }
            if (run !== current) return;
            const content = activeContents(view, next);
            if (content?.index !== next || content.doc === current.content.doc) {
              finish("error");
              return;
            }
            current.content = content;
            current.sentences = makeRun(content, language).sentences;
            continue;
          }
          sentence = nextSentence.value;
          current.sentence = sentence;
          current.offset = 0;
          current.clearHighlight?.();
          current.clearHighlight = highlight(current.content, sentence.range);
        }

        const selected = chooseVoice(synthesis, language ?? documentLanguage(current.content.doc));
        if (!selected) {
          finish("no-local-voice");
          return;
        }

        const { text } = sentence;
        const { offset } = current;
        const end = chunkEnd(text, offset);
        const utterance = new SpeechSynthesisUtterance(text.slice(offset, end));
        utterance.voice = selected;
        utterance.lang = selected.lang;
        utterance.rate = rate();
        const isCurrent = () => run === current && current.utterance === utterance;
        utterance.onend = () => {
          if (!isCurrent()) return;
          current.utterance = undefined;
          current.offset = end;
          while (/\s/u.test(text.charAt(current.offset))) current.offset++;
          if (current.offset >= text.length) current.sentence = undefined;
          void advance(current);
        };
        utterance.onerror = () => {
          if (isCurrent()) finish("error", false);
        };
        utterance.onboundary = ({ charIndex }) => {
          if (isCurrent() && !current.paused && charIndex > 0 && charIndex < end - offset) {
            try {
              reveal(current, offset + charIndex);
            } catch {
              finish("error");
            }
          }
        };
        reveal(current, offset);
        current.utterance = utterance;
        synthesis.speak(utterance);
        return;
      }
    } catch {
      if (run === current) finish("error");
    }
  }

  function checkVoices() {
    if (!chooseVoice(synthesis, language)) finish("no-local-voice");
    else if (!run) setStatus("idle");
  }

  synthesis.addEventListener("voiceschanged", checkVoices, { signal: events.signal });
  view.addEventListener("relocate", (event) => {
    if (!run) return;
    const reason = (event as CustomEvent<{ reason?: string }>).detail?.reason;
    if (reason === "page" || reason === "snap" || (!navigating && !revealing &&
      (reason === "scroll" || reason === "navigation" || activeContents(view)?.index !== run.content.index))) {
      finish("idle");
    }
  }, { signal: events.signal });
  view.addEventListener("book-error", () => { if (run) finish("error"); }, { signal: events.signal });
  window.addEventListener("pagehide", () => { if (run) finish("idle"); }, { signal: events.signal });
  checkVoices();

  return {
    start() {
      if (run || navigating) return;
      const content = activeContents(view);
      if (!content) {
        finish("error");
        return;
      }
      run = makeRun(content, language, view.lastLocation?.range);
      setStatus("speaking");
      void advance(run);
    },
    pause() {
      if (!run || run.paused) return;
      run.paused = true;
      if (run.utterance) {
        enginePaused = true;
        synthesis.pause();
      }
      setStatus("paused");
    },
    resume() {
      if (!run?.paused) return;
      run.paused = false;
      setStatus("speaking");
      releasePause();
      if (!run.utterance && !navigating) void advance(run);
    },
    stop() {
      if (run) finish("idle");
    },
    dispose() {
      events.abort();
      finish("idle");
    },
  };
}

/** Pass the initialized Foliate element while its EPUB is open. */
export function useEpubSpeech(view: EpubSpeechView | null, bookLanguage?: string): EpubSpeech {
  const [status, setStatus] = useState<EpubSpeechStatus>("unavailable");
  const [rate, setRateState] = useState(1);
  const speed = useRef(1);
  const controls = useRef<Playback | null>(null);
  const language = speechLanguage(bookLanguage);

  useEffect(() => {
    if (!view || !window.speechSynthesis || typeof window.SpeechSynthesisUtterance !== "function") {
      setStatus("unavailable");
      return;
    }
    const player = playback(view, window.speechSynthesis, language, () => speed.current, setStatus);
    controls.current = player;
    return () => {
      controls.current = null;
      player.dispose();
    };
  }, [view, language]);

  return {
    status,
    rate,
    setRate(value) {
      if (!Number.isFinite(value)) return;
      speed.current = Math.max(0.5, Math.min(2, value));
      setRateState(speed.current);
    },
    start: () => controls.current?.start(),
    pause: () => controls.current?.pause(),
    resume: () => controls.current?.resume(),
    stop: () => controls.current?.stop(),
  };
}
