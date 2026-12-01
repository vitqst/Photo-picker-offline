import { useEffect, useMemo, useState } from "react";
import type { Library } from "./library";
import {
  DEFAULT_READING_SETTINGS, normalizeReadingSettings, READING_SETTINGS_KEY,
  resolveReaderPalette, type Settings,
} from "./reading-settings";

interface ReadingSettingsOptions {
  /** Disable storage reads and writes for a temporary session. */
  persist?: boolean;
  /** Set false when a book is closed while the settings hook stays mounted. */
  active?: boolean;
}

export function useReadingSettings(
  library: Library | null | undefined,
  { persist = true, active = true }: ReadingSettingsOptions = {},
) {
  const db = persist ? library?.db : undefined;
  const initial = useMemo(() => ({
    settings: DEFAULT_READING_SETTINGS,
    pendingPatch: {} as Partial<Settings>,
    loading: Boolean(db),
    storageError: false,
  }), [db, persist]);
  const [stored, setStored] = useState(() => ({ initial, ...initial }));
  const session = stored.initial === initial ? stored : { initial, ...initial };
  if (session !== stored) setStored(session);

  useEffect(() => {
    if (!db) return;
    let current = true;
    void db.get("settings", READING_SETTINGS_KEY).then((saved) => {
      if (!current) return;
      setStored((previous) => previous.initial === initial ? {
        ...previous,
        settings: normalizeReadingSettings({
          ...normalizeReadingSettings(saved),
          ...previous.pendingPatch,
        }),
        pendingPatch: {},
        loading: false,
      } : previous);
    }).catch(() => {
      if (!current) return;
      setStored((previous) => previous.initial === initial ? {
        ...previous,
        pendingPatch: {},
        loading: false,
        storageError: true,
      } : previous);
    });
    return () => { current = false; };
  }, [db, initial]);

  const updateSettings = (patch: Partial<Settings>) => {
    setStored((previous) => previous.initial === initial ? {
      ...previous,
      settings: normalizeReadingSettings({ ...previous.settings, ...patch }),
      pendingPatch: previous.loading ? { ...previous.pendingPatch, ...patch } : {},
    } : previous);

    if (!db) return;
    void (async () => {
      // Patch the latest record in the same transaction to preserve unrelated edits.
      const transaction = db.transaction("settings", "readwrite");
      const write = async () => {
        const saved = normalizeReadingSettings(await transaction.store.get(READING_SETTINGS_KEY));
        await transaction.store.put(normalizeReadingSettings({ ...saved, ...patch }), READING_SETTINGS_KEY);
      };
      await Promise.all([write(), transaction.done]);
    })().catch(() => {
      setStored((previous) => previous.initial === initial ? {
        ...previous,
        storageError: true,
      } : previous);
    });
  };

  useScreenWakeLock(active && !session.loading && session.settings.keepAwake);

  return {
    settings: session.settings,
    updateSettings,
    loading: session.loading,
    storageError: session.storageError,
  };
}

export function useReaderPalette(theme: Settings["theme"]) {
  const [prefersDark, setPrefersDark] = useState(
    () => window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false,
  );
  useEffect(() => {
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!media) return;
    const update = () => setPrefersDark(media.matches);
    media.addEventListener("change", update);
    update();
    return () => media.removeEventListener("change", update);
  }, []);
  return resolveReaderPalette(theme, prefersDark);
}

export function useScreenWakeLock(enabled: boolean) {
  useEffect(() => {
    const keepAwake = navigator.wakeLock;
    if (!enabled || !keepAwake) return;
    let active = true;
    let pending = false;
    let generation = 0;
    let held: WakeLockSentinel | undefined;

    const release = () => {
      generation += 1;
      const previous = held;
      held = undefined;
      if (previous && !previous.released) void previous.release().catch(() => {});
    };

    const acquire = async () => {
      if (!active || pending || (held && !held.released) || document.visibilityState !== "visible") return;
      pending = true;
      const requestedAt = generation;
      try {
        const lock = await keepAwake.request("screen");
        if (!active || requestedAt !== generation || document.visibilityState !== "visible") {
          if (!lock.released) await lock.release();
        } else {
          held = lock;
        }
      } catch {
        // A denied request is retried on the next return to the tab.
      } finally {
        pending = false;
        if (active && requestedAt !== generation) void acquire();
      }
    };

    const visibilityChanged = () => {
      if (document.visibilityState === "visible") void acquire();
      else release();
    };

    document.addEventListener("visibilitychange", visibilityChanged);
    visibilityChanged();
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", visibilityChanged);
      release();
    };
  }, [enabled]);
}
