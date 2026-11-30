import { useEffect, useRef, useState, type FormEvent } from "react";
import type { FoliateView, SearchHit } from "./epub-reader";
import type { ReaderCopy } from "./copy";

export function EpubSearch({ reader, t, jump }: {
  reader: FoliateView;
  t: ReaderCopy;
  jump: (target: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [status, setStatus] = useState<"idle" | "running" | "done" | "error">("idle");
  const run = useRef<AbortController | null>(null);
  useEffect(() => () => {
    run.current?.abort();
    try { reader.clearSearch(); } catch { /* The view was already closed. */ }
  }, [reader]);

  async function search(event: FormEvent) {
    event.preventDefault();
    const value = query.trim().normalize("NFC");
    if (!value) return;
    run.current?.abort();
    const controller = new AbortController();
    run.current = controller;
    setHits([]);
    setStatus("running");
    const matches: SearchHit[] = [];
    try {
      for await (const result of reader.search({ query: value, signal: controller.signal, limit: 100 })) {
        if (controller.signal.aborted) return;
        if (typeof result === "object" && "subitems" in result) {
          matches.push(...result.subitems.slice(0, 100 - matches.length));
          setHits([...matches]);
        }
        if (matches.length >= 100) break;
      }
      if (!controller.signal.aborted) setStatus("done");
    } catch {
      if (!controller.signal.aborted) setStatus("error");
    }
  }

  return <section className="ebook-toc" aria-label={t.bookSearch}>
    <form className="ebook-search-form" onSubmit={(event) => void search(event)}>
      <input type="search" aria-label={t.bookSearch} value={query} onChange={(event) => setQuery(event.target.value)} autoFocus />
      <button type="submit" disabled={!query.trim()}>{t.find}</button>
    </form>
    {status === "running" && <p role="status">{t.searching}</p>}
    {status === "error" && <p role="alert">{t.corrupt}</p>}
    {status === "done" && !hits.length && <p role="status">{t.noSearchResults}</p>}
    <ul>{hits.map(({ cfi, excerpt }) => <li key={cfi}>
      <button type="button" onClick={() => jump(cfi)}>
        {excerpt.pre}<mark>{excerpt.match}</mark>{excerpt.post}
      </button>
    </li>)}</ul>
  </section>;
}
