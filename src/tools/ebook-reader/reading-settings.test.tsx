import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openLibrary, type Library } from "./library";
import {
  DEFAULT_READING_SETTINGS, generateReaderStyles, loadReaderFont, normalizeReadingSettings,
  READING_SETTINGS_KEY, resolveReaderPalette,
} from "./reading-settings";
import { useReadingSettings, useScreenWakeLock } from "./reading-settings-hooks";
import { ReadingSettingsPanel } from "./reading-settings-panel";

let library: Library | undefined;
afterEach(() => {
  cleanup();
  library?.db.close();
  library = undefined;
  vi.unstubAllGlobals();
});

describe("reader styles", () => {
  it("bounds bad values and defaults missing or malformed fields", () => {
    expect(normalizeReadingSettings({
      theme: "sepia", fontFamily: "invalid", fontSize: 10000, lineHeight: NaN, margin: -10,
      justify: "true", keepAwake: false,
    })).toEqual({
      ...DEFAULT_READING_SETTINGS, theme: "sepia", fontSize: 40, margin: 0, keepAwake: false,
    });
  });

  it("uses the active palette and explicit reader typography with publisher overrides", () => {
    const css = generateReaderStyles({
      ...DEFAULT_READING_SETTINGS, fontSize: 24, lineHeight: 2, margin: 30, justify: true,
      overridePublisherStyles: true, fontFamily: "be-vietnam-pro", theme: "dark",
    }, { background: "#222222", foreground: "#dddddd", link: "#aaccff", colorScheme: "dark" });
    expect(css).toContain("background-color: #222222");
    expect(css).toContain("color: #dddddd");
    expect(css).toContain("font-size: 24px !important");
    expect(css).toContain("line-height: 2 !important");
    expect(css).toContain("padding-inline: min(30px, 10vw)");
    expect(css).toContain("text-align: justify !important");
    expect(css).toContain('"Vit Reader Be Vietnam Pro"');
    expect(resolveReaderPalette("system", true)).toEqual(resolveReaderPalette("dark"));
  });

  it("allows publisher typography and rejects malformed palette colors", () => {
    const css = generateReaderStyles(DEFAULT_READING_SETTINGS, {
      background: "#fff; } @import url(https://example.com);", foreground: "#111",
      link: "#123", colorScheme: "light",
    });
    expect(css).toContain("font-size: 18px;");
    expect(css).not.toContain("font-size: 18px !important");
    expect(css).not.toContain("@import");
    expect(css).not.toContain("@font-face");
  });

  it("defines the bundled Latin and Vietnamese fonts using disposable blob URLs", async () => {
    const fetchAsset = vi.fn(async () => ({ ok: true, blob: async () => new Blob(["font"]) }));
    vi.stubGlobal("fetch", fetchAsset);
    const revokeObjectURL = vi.fn();
    let id = 0;
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL = () => `blob:https://vit.tools/test-${++id}`;
      static revokeObjectURL = revokeObjectURL;
    });
    const font = await loadReaderFont();
    const css = generateReaderStyles(
      { ...DEFAULT_READING_SETTINGS, fontFamily: "be-vietnam-pro" },
      resolveReaderPalette("light"),
      font,
    );

    expect(fetchAsset.mock.calls.flat()).toEqual(expect.arrayContaining([
      expect.stringMatching(/be-vietnam-pro-latin-400-normal\.woff2/),
      expect.stringMatching(/be-vietnam-pro-vietnamese-400-normal\.woff2/),
    ]));
    expect(css).toMatch(/@font-face\s*\{[^}]*url\("blob:/);
    expect(css).toContain("U+1EA0-1EF9");
    expect(css).not.toContain(".woff2");
    const urls = [...css.matchAll(/url\("(blob:[^"]+)"\)/g)].map((match) => [match[1]]);
    font.dispose();
    expect(revokeObjectURL.mock.calls).toEqual(urls);
  });
});

describe("library settings", () => {
  it("hydrates persisted fields, saves partial changes and restores them after remount", async () => {
    library = await openLibrary();
    await library.db.put("settings", { theme: "sepia", fontSize: 22 }, READING_SETTINGS_KEY);
    const first = renderHook(() => useReadingSettings(library, { active: false }));
    await waitFor(() => expect(first.result.current.settings).toMatchObject({ theme: "sepia", fontSize: 22, keepAwake: true }));
    act(() => { first.result.current.updateSettings({ flow: "scrolled" }); });
    await waitFor(async () => expect(await library!.db.get("settings", READING_SETTINGS_KEY))
      .toMatchObject({ theme: "sepia", fontSize: 22, flow: "scrolled" }));
    first.unmount();

    const second = renderHook(() => useReadingSettings(library, { active: false }));
    await waitFor(() => expect(second.result.current.settings.flow).toBe("scrolled"));
  });

  it("merges an immediate edit with persisted fields during hydration", async () => {
    library = await openLibrary();
    await library.db.put("settings", { theme: "dark", fontSize: 21 }, READING_SETTINGS_KEY);
    const { result } = renderHook(() => useReadingSettings(library, { active: false }));
    act(() => { result.current.updateSettings({ lineHeight: 2 }); });
    await waitFor(() => expect(result.current.settings).toMatchObject({ theme: "dark", fontSize: 21, lineHeight: 2 }));
    await waitFor(async () => expect(await library!.db.get("settings", READING_SETTINGS_KEY))
      .toMatchObject({ theme: "dark", fontSize: 21, lineHeight: 2 }));
  });

  it("keeps temporary changes in memory and reloads library preferences when persistence resumes", async () => {
    library = await openLibrary();
    await library.db.put("settings", { theme: "light" }, READING_SETTINGS_KEY);
    const { result, rerender } = renderHook(
      ({ persist }) => useReadingSettings(library, { persist, active: false }),
      { initialProps: { persist: false } },
    );
    expect(result.current.settings.theme).toBe("system");
    act(() => { result.current.updateSettings({ theme: "black" }); });
    expect(result.current.settings.theme).toBe("black");
    expect(await library.db.get("settings", READING_SETTINGS_KEY)).toEqual({ theme: "light" });

    rerender({ persist: true });
    await waitFor(() => expect(result.current.settings.theme).toBe("light"));
  });
});

describe("screen wake lock", () => {
  function mockVisibility() {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    return (state: DocumentVisibilityState) => {
      visibility.mockReturnValue(state);
      document.dispatchEvent(new Event("visibilitychange"));
    };
  }

  it("releases when hidden, requests again on return and releases when disabled", async () => {
    const setVisibility = mockVisibility();
    const first = { release: vi.fn(async () => {}), released: false };
    const second = { release: vi.fn(async () => {}), released: false };
    const request = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    vi.spyOn(window, "navigator", "get").mockReturnValue({ wakeLock: { request } } as unknown as Navigator);
    const { rerender } = renderHook(({ enabled }) => useScreenWakeLock(enabled), { initialProps: { enabled: true } });
    await waitFor(() => expect(request).toHaveBeenCalledWith("screen"));
    await act(async () => setVisibility("hidden"));
    expect(first.release).toHaveBeenCalledOnce();
    await act(async () => setVisibility("visible"));
    expect(request).toHaveBeenCalledTimes(2);
    rerender({ enabled: false });
    expect(second.release).toHaveBeenCalledOnce();
  });

  it("releases a pending request that completes after the reader unmounts", async () => {
    mockVisibility();
    const sentinel = { release: vi.fn(async () => {}), released: false };
    let finish!: (value: typeof sentinel) => void;
    const request = () => new Promise<typeof sentinel>((resolve) => { finish = resolve; });
    vi.spyOn(window, "navigator", "get").mockReturnValue({ wakeLock: { request } } as unknown as Navigator);
    const { unmount } = renderHook(() => useScreenWakeLock(true));
    unmount();
    await act(async () => finish(sentinel));
    expect(sentinel.release).toHaveBeenCalledOnce();
  });
});

it("exposes localized settings controls and emits typed patches", () => {
  const onChange = vi.fn();
  const onClose = vi.fn();
  render(<ReadingSettingsPanel open locale="vi" settings={DEFAULT_READING_SETTINGS}
    onChange={onChange} onClose={onClose} />);
  expect(screen.getByRole("dialog", { name: "Cài đặt đọc sách" })).toBeInTheDocument();
  fireEvent.change(screen.getByRole("combobox", { name: "Giao diện" }), { target: { value: "sepia" } });
  expect(onChange).toHaveBeenLastCalledWith({ theme: "sepia" });
  fireEvent.change(screen.getByRole("slider", { name: "Cỡ chữ" }), { target: { value: "24" } });
  expect(onChange).toHaveBeenLastCalledWith({ fontSize: 24 });
  const keepAwake = screen.getByRole("checkbox", { name: "Giữ màn hình luôn sáng" });
  expect(keepAwake).toBeChecked();
  fireEvent.click(keepAwake);
  expect(onChange).toHaveBeenLastCalledWith({ keepAwake: false });
  fireEvent.click(screen.getByRole("button", { name: "Đóng" }));
  expect(onClose).toHaveBeenCalledOnce();
});
