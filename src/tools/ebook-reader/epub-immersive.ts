import { useCallback, useEffect, useRef, useState } from "react";

export function useImmersive() {
  const [immersive, setImmersive] = useState(false);
  const [chromeHidden, setChromeHidden] = useState(false);
  const ownsFullscreen = useRef(false);
  const wantsFullscreen = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const reveal = useCallback(() => {
    clearTimeout(timer.current);
    setChromeHidden(false);
    if (immersive) timer.current = setTimeout(() => setChromeHidden(true), 3_000);
  }, [immersive]);

  const exit = useCallback(() => {
    wantsFullscreen.current = false;
    setImmersive(false);
    if (ownsFullscreen.current && document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
    }
    ownsFullscreen.current = false;
  }, []);

  function toggle() {
    if (immersive) {
      exit();
      return;
    }
    wantsFullscreen.current = true;
    setImmersive(true);
    const root = document.documentElement;
    if (!document.fullscreenElement && root.requestFullscreen) {
      void root.requestFullscreen().then(async () => {
        if (wantsFullscreen.current) ownsFullscreen.current = true;
        else if (document.fullscreenElement === root) await document.exitFullscreen?.();
      }).catch(() => {});
    }
  }

  useEffect(() => {
    reveal();
    if (!immersive) return;
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) exit();
      else reveal();
    };
    const changed = () => { if (ownsFullscreen.current && !document.fullscreenElement) exit(); };
    window.addEventListener("keydown", key);
    document.addEventListener("fullscreenchange", changed);
    return () => {
      clearTimeout(timer.current);
      window.removeEventListener("keydown", key);
      document.removeEventListener("fullscreenchange", changed);
    };
  }, [exit, immersive, reveal]);

  useEffect(() => () => {
    wantsFullscreen.current = false;
    if (ownsFullscreen.current && document.fullscreenElement) void document.exitFullscreen?.().catch(() => {});
  }, []);

  return { immersive, chromeHidden, reveal, exit, toggle };
}
