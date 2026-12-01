import { useEffect, useState } from "react";
import type { Library } from "./library";

export const readingStatsKey = (id: string) => `reading-time:${id}`;

export function readingDay(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

type ReadingTime = Record<string, number>;

export function splitReadingTime(start: number, end: number): ReadingTime {
  const days: ReadingTime = {};
  for (let from = start; from < end;) {
    const day = new Date(from);
    const key = readingDay(day);
    day.setHours(24, 0, 0, 0);
    const to = Math.min(end, day.getTime());
    days[key] = to - from;
    from = to;
  }
  return days;
}

function mergeDays(base: ReadingTime, additions: ReadingTime) {
  const result = { ...base };
  for (const [day, time] of Object.entries(additions)) result[day] = (result[day] ?? 0) + time;
  return result;
}

export function useReadingStats(id: string, library: Library | null, active: boolean) {
  const [days, setDays] = useState<ReadingTime>({});
  useEffect(() => {
    if (!active) return;
    let current = true;
    const key = readingStatsKey(id);
    let since = document.hidden ? undefined : Date.now();
    if (library) void library.db.get("settings", key).then((value) => {
      if (current && value) setDays(value as ReadingTime);
    }).catch(() => {});
    const tick = () => {
      const now = Date.now();
      const start = since;
      since = document.hidden ? undefined : now;
      if (start === undefined || now <= start) return;
      const additions = splitReadingTime(start, now);
      if (current) setDays((previous) => mergeDays(previous, additions));
      if (library) void (async () => {
        const tx = library.db.transaction(["books", "settings"], "readwrite");
        const store = tx.objectStore("settings");
        if (await tx.objectStore("books").getKey(id)) {
          const stored = (await store.get(key) ?? {}) as ReadingTime;
          await store.put(mergeDays(stored, additions), key);
        }
        await tx.done;
      })().catch(() => {});
    };
    const pageHide = () => { tick(); since = undefined; };
    const timer = setInterval(tick, 15_000);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("pagehide", pageHide);
    window.addEventListener("pageshow", tick);
    return () => {
      current = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("pagehide", pageHide);
      window.removeEventListener("pageshow", tick);
      tick();
    };
  }, [active, id, library]);
  return days;
}
