import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { ReaderCopy } from "./copy";
import type { FoliateView, OpenEpub, Relocation, TocItem } from "./epub-reader";
import type { Book, Library } from "./library";
import type { Locale } from "../../registry/types";
import { EpubSearch } from "./epub-search";
import { captureEpubSelection, useEpubAnnotations } from "./epub-annotations";
import { EpubAnnotationsPanel } from "./epub-annotations-ui";
import { epubAnnotationCopy } from "./epub-annotations-copy";
import { useEpubSpeech, type EpubSpeechView } from "./epub-speech";
import { EpubSpeechControls } from "./epub-speech-controls";
import { useImmersive } from "./epub-immersive";
import { useReadingStats, readingDay } from "./epub-reading-stats";
import { useReaderPalette, useReadingSettings } from "./reading-settings-hooks";
import { ReadingSettingsPanel, readingSettingsLabels } from "./reading-settings-panel";
import { generateReaderStyles, loadReaderFont, type ReaderFont } from "./reading-settings";

function Contents({ items, go }: { items: TocItem[]; go: (href: string) => void }) {
  return <ul>{items.map((item, index) => <li key={index}>
    <button type="button" onClick={() => go(item.href)}>{item.label}</button>
    {item.subitems?.length ? <Contents items={item.subitems} go={go} /> : null}
  </li>)}</ul>;
}

export default function EpubView({
  book, source, locale, library, t, back, save,
}: { book: Book; source: OpenEpub; locale: Locale; library: Library | null; t: ReaderCopy; back: () => void; save: (location: string, progress: number) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const immersiveButton = useRef<HTMLButtonElement>(null);
  const previousImmersion = useRef(false);
  const view = useRef<FoliateView | null>(null);
  const latest = useRef<Relocation | null>(null);
  const saveRef = useRef(save);
  saveRef.current = save;
  const strings = useRef(t);
  strings.current = t;
  const [position, setPosition] = useState<Relocation>();
  const [panel, setPanel] = useState<"contents" | "search" | "stats" | "annotations" | "speech">();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [font, setFont] = useState<ReaderFont>();
  const [selection, setSelection] = useState<{ text: string; location: string }>();
  const [copyStatus, setCopyStatus] = useState<"copied" | "copyError">();
  const { settings, updateSettings, storageError } = useReadingSettings(library, { persist: Boolean(library) });
  const palette = useReaderPalette(settings.theme);
  const styles = generateReaderStyles(settings, palette, font);
  const readingState = useRef({ flow: settings.flow, styles });
  readingState.current = { flow: settings.flow, styles };
  const immersion = useImmersive();
  useEffect(() => {
    if (immersion.immersive) host.current?.focus({ preventScroll: true });
    else if (previousImmersion.current) immersiveButton.current?.focus({ preventScroll: true });
    previousImmersion.current = immersion.immersive;
  }, [immersion.immersive]);
  const immersionRef = useRef(immersion);
  immersionRef.current = immersion;

  const togglePanel = (kind: typeof panel) => setPanel((current) => current === kind ? undefined : kind);
  useEffect(() => {
    if (settings.fontFamily === "system") return;
    const controller = new AbortController();
    let loaded: ReaderFont | undefined;
    void loadReaderFont(controller.signal, settings.fontFamily).then((value) => {
      if (controller.signal.aborted) value.dispose();
      else { loaded = value; setFont(value); }
    }).catch(() => {});
    return () => { controller.abort(); loaded?.dispose(); setFont(undefined); };
  }, [settings.fontFamily]);

  useEffect(() => {
    const renderer = view.current?.renderer;
    if (!renderer) return;
    renderer.setAttribute("flow", settings.flow);
    renderer.setStyles?.(styles);
  }, [settings.flow, styles]);
  const [error, setError] = useState(false);
  const [ready, setReady] = useState(false);
  const stats = useReadingStats(book.id, library, ready && !error);
  const [turning, setTurning] = useState(false);
  const reader = ready ? view.current : null;
  const { attachView, ...annotations } = useEpubAnnotations({
    book, library, temporary: !library, readCurrentCfi: () => position?.cfi ?? book.location,
  });
  const speech = useEpubSpeech(reader as (FoliateView & EpubSpeechView) | null, book.language);
  const attachOverlay = useRef(attachView);
  attachOverlay.current = attachView;
  const navigate = (action: (reader: FoliateView) => Promise<void>) => {
    if (!view.current || !ready || turning) return;
    setTurning(true);
    void action(view.current).catch(() => setError(true)).finally(() => setTurning(false));
  };

  useEffect(() => {
    const element = document.createElement("foliate-view") as FoliateView;
    let active = true;
    let detachOverlay: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const flush = () => {
      clearTimeout(timer);
      const location = latest.current;
      if (location) saveRef.current(location.cfi, location.fraction);
      latest.current = null;
    };
    const saveVisiblePosition = () => {
      element.renderer?.snapshotLocation?.();
      flush();
    };
    const keyboard = (event: KeyboardEvent) => {
      if (immersionRef.current.immersive) {
        if (event.key === "Escape" && !event.defaultPrevented) {
          immersionRef.current.exit();
          return;
        }
        immersionRef.current.reveal();
      }
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
          (event.target as Element | null)?.closest?.("a,button,input,select,textarea,[contenteditable]")) return;
      const actions: Record<string, () => Promise<void>> = {
        ArrowLeft: () => element.goLeft(),
        ArrowRight: () => element.goRight(),
        PageUp: () => element.prev(),
        PageDown: () => element.next(),
        " ": () => event.shiftKey ? element.prev() : element.next(),
      };
      const action = actions[event.key];
      if (!action || !element.renderer) return;
      event.preventDefault();
      void action().catch(() => setError(true));
    };
    const loaded = (event: Event) => {
      const { doc, index } = (event as CustomEvent<{ doc: Document; index: number }>).detail;
      setSelection(undefined);
      setCopyStatus(undefined);
      doc.defaultView?.frameElement?.setAttribute("title", strings.current.chapterFrame);
      doc.addEventListener("selectionchange", () => {
        const selected = doc.getSelection();
        const passage = selected && captureEpubSelection(element, index, doc);
        if (passage) {
          setSelection(passage);
          setCopyStatus(undefined);
        } else if (doc.hasFocus()) setSelection(undefined);
      });
      doc.addEventListener("keydown", keyboard);
      doc.addEventListener("click", (click) => {
        if (click.defaultPrevented || doc.getSelection()?.toString() ||
            (click.target as Element | null)?.closest?.("a,button")) return;
        const width = doc.defaultView?.innerWidth ?? 0;
        if (click.clientX < width * 0.2) void element.goLeft().catch(() => setError(true));
        else if (click.clientX > width * 0.8) void element.goRight().catch(() => setError(true));
        else immersionRef.current.reveal();
      });
    };
    element.addEventListener("external-link", (event) => {
      event.preventDefault();
      const { href_ } = (event as CustomEvent<{ href_: string }>).detail;
      if (/^https?:\/\//i.test(href_) && window.confirm(`${strings.current.external}\n\n${href_}`)) {
        window.open(href_, "_blank", "noopener,noreferrer");
      }
    });
    element.addEventListener("load", loaded);
    element.addEventListener("relocate", (event) => {
      if (!active) return;
      const detail = (event as CustomEvent<Relocation>).detail;
      const fraction = Number.isFinite(detail.fraction) ? Math.min(1, Math.max(0, detail.fraction)) : 0;
      const location = { ...detail, fraction };
      setPosition(location);
      latest.current = location;
      clearTimeout(timer);
      if (detail.reason === "scroll") timer = setTimeout(flush, 250);
      else flush();
    });
    element.addEventListener("book-error", () => setError(true));
    const root = host.current;
    root?.append(element);
    window.addEventListener("keydown", keyboard);
    document.addEventListener("visibilitychange", saveVisiblePosition);
    window.addEventListener("pagehide", saveVisiblePosition);
    void (async () => {
      await element.open(source.book);
      if (!active) {
        element.close();
        return;
      }
      view.current = element;
      element.renderer.setAttribute("max-column-count", "1");
      element.renderer.setAttribute("flow", readingState.current.flow);
      element.renderer.setStyles?.(readingState.current.styles);
      detachOverlay = attachOverlay.current(element);
      await element.init({ lastLocation: book.location, showTextStart: true });
      if (active) setReady(true);
    })().catch(() => { if (active) setError(true); });
    return () => {
      active = false;
      flush();
      document.removeEventListener("visibilitychange", saveVisiblePosition);
      window.removeEventListener("pagehide", saveVisiblePosition);
      window.removeEventListener("keydown", keyboard);
      element.removeEventListener("load", loaded);
      detachOverlay?.();
      if (view.current === element) {
        view.current = null;
        element.close();
      }
      element.remove();
    };
  }, [book.location, source]);

  const percent = Math.round((position?.fraction ?? book.progress) * 100);
  const chapterTime = position?.time?.section;
  const days = Object.entries(stats).sort(([left], [right]) => right.localeCompare(left));
  const css = { "--ebook-paper": palette.background, "--ebook-ink": palette.foreground } as CSSProperties;
  return <section className={`ebook-view ${immersion.immersive ? "ebook-immersive" : ""} ${immersion.chromeHidden && !panel && !settingsOpen ? "ebook-chrome-hidden" : ""}`} aria-label={t.title} style={css}>
    <header className="ebook-bar">
      <button type="button" onClick={back}>{t.back}</button>
      <h1>{book.title}</h1>
      <button type="button" onClick={() => togglePanel("contents")} aria-expanded={panel === "contents"}>{t.toc}</button>
      <button type="button" disabled={!ready} onClick={() => togglePanel("search")} aria-expanded={panel === "search"}>{t.bookSearch}</button>
      <button type="button" disabled={!ready} onMouseDown={(event) => { if (selection) event.preventDefault(); }}
        onClick={() => togglePanel("annotations")} aria-expanded={panel === "annotations"}>{epubAnnotationCopy[locale].label}</button>
      <button type="button" disabled={!ready} onClick={() => togglePanel("speech")} aria-expanded={panel === "speech"}>{t.readAloud}</button>
      <button type="button" onClick={() => setSettingsOpen(true)} aria-haspopup="dialog">{readingSettingsLabels[locale]}</button>
      <button type="button" ref={immersiveButton} onClick={immersion.toggle} aria-pressed={immersion.immersive}>{immersion.immersive ? t.exitImmersive : t.immersive}</button>
    </header>
    {panel === "contents" && <nav className="ebook-toc" aria-label={t.toc}>{source.toc.length
      ? <Contents items={source.toc} go={(href) => { navigate((reader) => reader.goTo(href)); setPanel(undefined); }} />
      : <p>{t.noToc}</p>}</nav>}
    {panel === "search" && view.current && <EpubSearch reader={view.current} t={t}
      jump={(target) => { navigate((reader) => reader.goTo(target)); setPanel(undefined); }} />}
    {panel === "annotations" && <div className="ebook-toc">
      <EpubAnnotationsPanel locale={locale} annotations={{ ...annotations, attachView }} selected={selection}
        onNavigate={(location) => { navigate((view) => view.goTo(location)); setPanel(undefined); }}
        onHighlightSaved={() => { reader?.deselect(); setSelection(undefined); }} />
    </div>}
    {panel === "speech" && <div className="ebook-toc"><EpubSpeechControls locale={locale} speech={speech} /></div>}
    {panel === "stats" && <section className="ebook-toc" aria-label={t.stats}>
      <h2>{t.stats}</h2>
      {chapterTime !== undefined && Number.isFinite(chapterTime) && <p>{t.chapterTime} · {t.minutes(Math.ceil(chapterTime))}</p>}
      {days.length ? <ul>{days.map(([day, time]) => <li key={day}>
        <time dateTime={day}>{day === readingDay(new Date()) ? new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(new Date()) : day}</time>
        {" · "}{t.minutes(Math.floor(time / 60_000))}
      </li>)}</ul> : <p>{t.noStats}</p>}
    </section>}
    <ReadingSettingsPanel locale={locale} open={settingsOpen} settings={settings} onChange={updateSettings} onClose={() => setSettingsOpen(false)} />
    {(error || storageError) && <p role="alert">{error ? t.corrupt : t.storageError}</p>}
    <div className="ebook-pages" ref={host} tabIndex={-1} onClick={immersion.reveal} />
    <footer className="ebook-bar">
      <button type="button" disabled={!ready || turning} onClick={() => navigate((reader) => reader.prev())}>{t.previous}</button>
      <input type="range" min="0" max="100" value={percent} aria-label={t.progress} disabled={!ready || turning}
        onChange={(event) => { const fraction = Number(event.target.value) / 100; navigate((reader) => reader.goToFraction(fraction)); }} />
      <output aria-label={t.progress}>{percent}%</output>
      <span>{position?.tocItem?.label}</span>
      {selection && <button type="button" onClick={() => {
        const write = navigator.clipboard?.writeText(selection.text);
        if (!write) setCopyStatus("copyError");
        else void write.then(() => setCopyStatus("copied"), () => setCopyStatus("copyError"));
      }}>{t.copySelection}</button>}
      {copyStatus && <span role="status">{t[copyStatus]}</span>}
      <button type="button" onClick={() => togglePanel("stats")} aria-expanded={panel === "stats"}>{t.stats}</button>
      <button type="button" disabled={!ready || turning} onClick={() => navigate((reader) => reader.next())}>{t.next}</button>
    </footer>
  </section>;
}
