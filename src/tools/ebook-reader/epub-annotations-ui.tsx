import { useId, useState, type CSSProperties } from "react";
import {
  epubAnnotationColors, epubAnnotationCopy, type EpubAnnotationColor, type EpubAnnotationsLocale,
} from "./epub-annotations-copy";
import type { EpubAnnotations, EpubSelectedPassage } from "./epub-annotations";
import type { Annotation } from "./library";
import "./epub-annotations.css";

const colors = Object.keys(epubAnnotationColors) as EpubAnnotationColor[];

function swatch(color: EpubAnnotationColor) {
  return { "--epub-highlight-color": epubAnnotationColors[color] } as CSSProperties;
}

function AnnotationItem({ item, annotations, locale, onNavigate }: {
  item: Annotation;
  annotations: EpubAnnotations;
  locale: EpubAnnotationsLocale;
  onNavigate?: (location: string) => void;
}) {
  const t = epubAnnotationCopy[locale];
  const heading = useId();
  const noteId = useId();
  const [note, setNote] = useState(item.note ?? "");
  const [saving, setSaving] = useState(false);
  const color = item.color ?? "yellow";
  return <li aria-labelledby={heading}>
    <p id={heading} style={item.type === "highlight" ? swatch(color) : undefined}
      className={item.type === "highlight" ? "ebook-epub-annotation-swatch" : undefined}>
      {item.type === "highlight" ? `${t.highlightItem} (${t.names[color]})` : t.bookmarkItem}
    </p>
    {item.text && <blockquote>{item.text}</blockquote>}
    {onNavigate && <button type="button" onClick={() => onNavigate(item.location)}>{t.jump}</button>}
    <form onSubmit={async (event) => {
      event.preventDefault();
      setSaving(true);
      try {
        await annotations.saveNote(item.id, note);
      } finally {
        setSaving(false);
      }
    }}>
      <label htmlFor={noteId} id={`${noteId}-label`}>{t.note}</label>
      <textarea id={noteId} rows={2} value={note} aria-labelledby={`${noteId}-label ${heading}`}
        onChange={(event) => setNote(event.target.value)} />
      <div className="ebook-epub-annotation-actions">
        <button type="submit" disabled={saving || note.trim() === (item.note ?? "")}>{t.save}</button>
        <button type="button" onClick={() => void annotations.remove(item.id)}>{t.remove}</button>
      </div>
    </form>
  </li>;
}

function downloadMarkdown(annotations: EpubAnnotations, locale: EpubAnnotationsLocale) {
  const url = URL.createObjectURL(new Blob([annotations.exportMarkdown(locale)], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  const name = annotations.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim().slice(0, 120);
  link.download = `${name || epubAnnotationCopy[locale].label}.md`;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function EpubAnnotationsPanel({ locale, annotations, selected, onNavigate, onHighlightSaved }: {
  locale: EpubAnnotationsLocale;
  annotations: EpubAnnotations;
  selected?: EpubSelectedPassage | null;
  onNavigate?: (location: string) => void;
  onHighlightSaved?: (selected: EpubSelectedPassage) => void;
}) {
  const t = epubAnnotationCopy[locale];
  if (!annotations.enabled) return null;
  return <section className="ebook-epub-annotations" aria-label={t.label}>
    <div className="ebook-epub-annotation-actions">
      <button type="button" disabled={!annotations.ready} onClick={() => void annotations.addBookmark()}>{t.bookmark}</button>
      <button type="button" disabled={!annotations.items.length} onClick={() => downloadMarkdown(annotations, locale)}>{t.export}</button>
    </div>
    <div className="ebook-epub-annotation-actions">
      {colors.map((color) => <button key={color} type="button" className="ebook-epub-annotation-swatch"
        style={swatch(color)} aria-label={t.actions[color]} disabled={!annotations.ready || !selected?.text.trim()}
        onMouseDown={(event) => { if (event.button === 0) event.preventDefault(); }}
        onClick={async () => {
          if (selected && await annotations.addHighlight(selected, color)) onHighlightSaved?.(selected);
        }}>{t.names[color]}</button>)}
    </div>
    {annotations.error && <p role="alert">{t.error}</p>}
    {annotations.error && !annotations.ready && <button type="button" onClick={() => void annotations.retry()}>{t.retry}</button>}
    {!annotations.error && !annotations.ready && <p role="status">{t.loading}</p>}
    {annotations.ready && !annotations.items.length && <p>{t.empty}</p>}
    {annotations.items.length > 0 && <ul className="ebook-epub-annotation-list">
      {annotations.items.map((item) => <AnnotationItem key={item.id} item={item} annotations={annotations}
        locale={locale} onNavigate={onNavigate} />)}
    </ul>}
  </section>;
}
