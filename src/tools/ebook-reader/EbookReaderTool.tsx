import { useEffect, useRef, useState } from "react";
import { ToolWorkspace } from "../../components/tool/ToolWorkspace";
import type { ToolComponentProps } from "../../registry/types";
import { copy } from "./copy";
import { openEpub, type OpenEpub } from "./epub-reader";
import EpubView from "./EpubView";
import { EpubBackupPanel } from "./epub-backup-panel";
import { receiveSharedFiles, registerFileLaunchConsumer } from "./file-entry";
import { openLibrary, type Book, type Library } from "./library";
import "./ebook-reader.css";

type Sort = "last" | "added" | "byTitle" | "author";
type Session = { book: Book; source: OpenEpub; temporary: boolean };
const normalize = (value: string, locale: string) => value.normalize("NFC").toLocaleLowerCase(locale);
const routeBook = () => {
  const match = /^#book=([a-f\d]{64})$/.exec(location.hash);
  return match?.[1];
};

function Cover({ library, book }: { library: Library | null; book: Book }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!library || !book.coverBlobKey) return;
    let current = true;
    let objectUrl = "";
    void library.cover(book.coverBlobKey).then((blob) => {
      if (!blob || !current) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    }).catch(() => {});
    return () => {
      current = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [book.coverBlobKey, library]);
  return <div className="ebook-cover" aria-hidden="true">{url ? <img src={url} alt="" /> : <span>{book.title}</span>}</div>;
}

export default function EbookReaderTool({ locale }: ToolComponentProps) {
  const t = copy[locale];
  const [libraryReady, setLibraryReady] = useState(false);
  const [library, setLibrary] = useState<Library | null>(null);
  const [books, setBooks] = useState<Book[]>([]);
  const [session, setSession] = useState<Session | null>(null);
  const [requested, requestBook] = useState(routeBook);
  const [temporary, setTemporary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ code: keyof typeof t; name?: string }>();
  const [persisted, setPersisted] = useState(true);
  const [estimate, setEstimate] = useState<number>();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("last");
  const [grid, setGrid] = useState(true);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const importing = useRef<AbortController | null>(null);
  const [incoming, setIncoming] = useState<File[][]>([]);
  const receiving = useRef(false);
  const bytes = new Intl.NumberFormat(locale, { style: "unit", unit: "megabyte", maximumFractionDigits: 2 });
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  const compare = new Intl.Collator(locale, { sensitivity: "base", numeric: true });

  function refresh(db: Library) {
    void db.list().then(setBooks).catch(() => setError({ code: "storageError" }));
    void navigator.storage?.estimate?.().then((result) => setEstimate(result.usage)).catch(() => {});
  }

  useEffect(() => {
    let gone = false;
    let db: Library | undefined;
    void openLibrary().then((result) => {
      db = result;
      if (gone) result.db.close();
      else {
        setLibrary(result);
        refresh(result);
        void navigator.storage?.persisted?.().then(setPersisted).catch(() => {});
      }
    }).catch(() => { if (!gone) setError({ code: "storageError" }); }).finally(() => { if (!gone) setLibraryReady(true); });
    const changed = () => {
      const id = routeBook();
      requestBook(id);
      setSession((current) => current?.book.id === id ? current : null);
      setBusy(false);
    };
    window.addEventListener("hashchange", changed);
    return () => {
      gone = true;
      importing.current?.abort();
      window.removeEventListener("hashchange", changed);
      // Let the child flush its current position before closing the connection.
      queueMicrotask(() => db?.db.close());
    };
  }, []);

  useEffect(() => () => session?.source.close(), [session]);

  useEffect(() => {
    if (!requested || !library || session?.book.id === requested) return;
    const ctrl = new AbortController();
    let claimed = false;
    setBusy(true);
    setError(undefined);
    void (async () => {
      const book = await library.get(requested);
      const file = book && await library.file(book);
      if (ctrl.signal.aborted) return;
      if (!book || !file) {
        setError({ code: "missing" });
        return;
      }
      const source = await openEpub(file, ctrl.signal, false);
      if (ctrl.signal.aborted) source.close();
      else {
        claimed = true;
        setSession({ book, source, temporary: false });
        void library.update(book.id, { lastOpenedAt: Date.now() }).catch(() => setError({ code: "storageError" }));
      }
    })().catch(() => {
      if (!ctrl.signal.aborted) setError({ code: "corrupt" });
    }).finally(() => {
      if (!ctrl.signal.aborted) setBusy(false);
    });
    return () => {
      if (!claimed) ctrl.abort();
    };
  }, [library, requested, session?.book.id]);

  function route(id?: string) {
    const url = new URL(location.href);
    url.hash = id ? `book=${id}` : "";
    history.pushState(null, "", url);
    requestBook(id);
  }

  function back() {
    route();
    setSession(null);
    setError(undefined);
    if (library) setTimeout(() => refresh(library), 0);
  }

  async function importBooks(files: FileList | File[]) {
    if (importing.current || busy || !files.length || (!libraryReady && !temporary)) return;
    if (!temporary && !library) {
      setError({ code: "storageError" });
      return;
    }
    const ctrl = new AbortController();
    importing.current = ctrl;
    setBusy(true);
    setError(undefined);
    let opened: Session | undefined;
    let firstError: typeof error;
    try {
      const batch = Array.from(files);
      for (const [index, file] of batch.entries()) {
        if (ctrl.signal.aborted) break;
        let source: OpenEpub | undefined;
        try {
          source = await openEpub(file, ctrl.signal, !temporary);
          const now = Date.now();
          const draft = {
            id: source.hash ?? crypto.randomUUID(), title: source.title ?? file.name.replace(/\.epub$/i, ""),
            author: source.author, language: source.language, format: "epub" as const,
            sizeBytes: file.size, addedAt: now, progress: 0, lastOpenedAt: now,
          };
          let book: Book = { ...draft, opfsPath: "" };
          if (library && !temporary) {
            try {
              book = await library.save(draft, file, source.cover, ctrl.signal);
              await library.update(book.id, { lastOpenedAt: now });
            } catch {
              throw new Error("storageError");
            }
          }
          if (!opened && !ctrl.signal.aborted) {
            opened = { book, source, temporary };
            source = undefined;
          }
        } catch (cause) {
          const reason = cause instanceof Error ? cause.message : "";
          firstError ??= { code: reason === "drm" || reason === "unsupported" || reason === "storageError" ? reason : "corrupt", name: file.name };
        } finally {
          source?.close();
        }
        if (temporary && opened) {
          const remaining = batch.slice(index + 1);
          if (remaining.length) setIncoming((waiting) => [remaining, ...waiting]);
          break;
        }
      }
      if (!ctrl.signal.aborted) {
        if (opened) {
          setSession(opened);
          route(opened.temporary ? undefined : opened.book.id);
        }
        setError(firstError);
      } else opened?.source.close();
      if (library && !temporary) {
        if (opened && !books.length) {
          void (navigator.storage?.persist?.() ?? Promise.resolve(false)).then(setPersisted).catch(() => setPersisted(false));
        }
        refresh(library);
      }
    } finally {
      importing.current = null;
      setBusy(false);
    }
  }

  useEffect(() => {
    if (receiving.current) return;
    receiving.current = true;
    const receive = (files: File[]) => setIncoming((waiting) => [...waiting, files]);
    const failed = () => setError({ code: "corrupt" });
    registerFileLaunchConsumer(receive, failed);
    void receiveSharedFiles(receive).catch(failed);
  }, []);

  useEffect(() => {
    if (!libraryReady || busy || session || !incoming.length) return;
    const [batch, ...rest] = incoming;
    setIncoming(rest);
    void importBooks(batch);
  }, [libraryReady, busy, session, incoming]);

  const shown = books.filter((book) => normalize(`${book.title} ${book.author ?? ""}`, locale).includes(normalize(query.trim(), locale)))
    .sort((a, b) => {
      if (sort === "added") return b.addedAt - a.addedAt;
      if (sort === "last") return (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0);
      return compare.compare(sort === "author" ? (a.author ?? "") : a.title, sort === "author" ? (b.author ?? "") : b.title);
    });
  const errorLabel = error && [error.name, t[error.code]].filter(Boolean).join(" — ");

  if (session && (session.temporary || session.book.id === requested)) return <div className="ebook-reader">
    {errorLabel && <p role="alert">{errorLabel}</p>}
    <EpubView key={session.book.id} book={session.book} source={session.source} locale={locale} library={session.temporary ? null : library} t={t} back={back}
      save={(location, progress) => {
        if (!session.temporary && library) {
          void library.update(session.book.id, { location, progress }).catch(() => setError({ code: "storageError" }));
        }
      }} />
  </div>;

  return <ToolWorkspace title={t.title} description={t.privacy}>
    <div className="ebook-reader">
      <div className={`ebook-drop ${dragging ? "ebook-dragging" : ""}`}
        onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => { event.preventDefault(); setDragging(false); void importBooks(event.dataTransfer.files); }}>
        <input ref={input} type="file" accept=".epub,application/epub+zip" multiple hidden disabled={busy || (!libraryReady && !temporary)} aria-label={t.open}
          onChange={(event) => { void importBooks(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
        <button type="button" className="ebook-primary" disabled={busy || (!libraryReady && !temporary)} onClick={() => input.current?.click()}>{t.open}</button>
        <p>{t.drop}</p>
        <label><input type="checkbox" checked={temporary} disabled={busy}
          onChange={(event) => setTemporary(event.target.checked)} /> {t.temporary}</label>
      </div>
      {busy && <div role="status">{t.opening} {importing.current && <button type="button" onClick={() => importing.current?.abort()}>{t.cancel}</button>}</div>}
      {errorLabel && <p role="alert">{errorLabel}</p>}
      <section className="ebook-library" aria-label={t.library}>
        <h2>{t.library}</h2>
        {library && <EpubBackupPanel library={library} locale={locale} disabled={busy}
          empty={!books.length} onImport={() => refresh(library)} />}
        <div className="ebook-filters">
          <input type="search" aria-label={t.search} placeholder={t.search} value={query} onChange={(event) => setQuery(event.target.value)} />
          <label>{t.sort} <select value={sort} onChange={(event) => setSort(event.target.value as Sort)}>
            {(["last", "added", "byTitle", "author"] as const).map((choice) => <option key={choice} value={choice}>{t[choice]}</option>)}
          </select></label>
          <div role="group" aria-label={t.view}>
            <button type="button" aria-pressed={grid} onClick={() => setGrid(true)}>{t.grid}</button>
            <button type="button" aria-pressed={!grid} onClick={() => setGrid(false)}>{t.list}</button>
          </div>
        </div>
        {!shown.length && <p>{books.length ? t.noMatches : t.empty}</p>}
        <ul className={grid ? "ebook-grid" : "ebook-list"}>{shown.map((book) =>
          <li key={book.id} className="ebook-card">
            <button type="button" className="ebook-card-open" onClick={() => { setSession(null); route(book.id); }}>
              <Cover library={library} book={book} />
              <span className="ebook-card-title">{book.title}</span>
              {book.author && <span>{book.author}</span>}
              <span>{Math.round(book.progress * 100)}% · {book.lastOpenedAt ? date.format(book.lastOpenedAt) : t.unread}</span>
            </button>
            <div className="ebook-card-data">
              <span>{bytes.format(book.sizeBytes / 1_000_000)}</span>
              <button type="button" aria-label={`${t.remove} ${book.title}`} onClick={() => {
                if (!library || !window.confirm(t.confirmDelete)) return;
                void library.delete(book.id).then(() => refresh(library)).catch(() => setError({ code: "storageError" }));
              }}>{t.remove}</button>
            </div>
          </li>)}</ul>
        <p>{t.storage} · {bytes.format(books.reduce((total, book) => total + book.sizeBytes, 0) / 1_000_000)}</p>
        {estimate !== undefined && <p>{t.originStorage} · {bytes.format(estimate / 1_000_000)}</p>}
        {!!books.length && !persisted && <p>{t.persistence}</p>}
      </section>
    </div>
  </ToolWorkspace>;
}
