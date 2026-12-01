import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { useId, useRef } from "react";
import type { Locale } from "../../registry/types";
import { READER_FLOWS, READER_FONTS, READER_THEMES, READING_SETTING_LIMITS, type Settings } from "./reading-settings";
import "./reading-settings.css";

const copy = {
  en: {
    title: "Reading settings",
    close: "Close",
    theme: "Theme",
    fontFamily: "Font",
    fontSize: "Font size",
    lineHeight: "Line spacing",
    margin: "Side margin",
    flow: "Reading layout",
    justify: "Justify text",
    overridePublisherStyles: "Override publisher styles",
    keepAwake: "Keep the screen awake",
    themes: { system: "System", light: "Light", sepia: "Sepia", dark: "Dark", black: "Black" },
    fonts: { "be-vietnam-pro": "Be Vietnam Pro", serif: "Literata", system: "System sans-serif" },
    flows: { paginated: "Pages", scrolled: "Continuous scroll" },
  },
  vi: {
    title: "Cài đặt đọc sách",
    close: "Đóng",
    theme: "Giao diện",
    fontFamily: "Phông chữ",
    fontSize: "Cỡ chữ",
    lineHeight: "Giãn dòng",
    margin: "Lề hai bên",
    flow: "Bố cục đọc",
    justify: "Căn đều hai lề",
    overridePublisherStyles: "Ghi đè định dạng của nhà xuất bản",
    keepAwake: "Giữ màn hình luôn sáng",
    themes: { system: "Theo hệ thống", light: "Sáng", sepia: "Nâu nhạt", dark: "Tối", black: "Đen" },
    fonts: { "be-vietnam-pro": "Be Vietnam Pro", serif: "Literata", system: "Chữ không chân của hệ thống" },
    flows: { paginated: "Lật trang", scrolled: "Cuộn liên tục" },
  },
} as const;

export const readingSettingsLabels = {
  en: copy.en.title,
  vi: copy.vi.title,
} as const;

interface ReadingSettingsPanelProps {
  locale: Locale;
  open: boolean;
  settings: Settings;
  onChange(patch: Partial<Settings>): void;
  onClose(): void;
}

export function ReadingSettingsPanel({ locale, open, settings, onChange, onClose }: ReadingSettingsPanelProps) {
  const text = copy[locale];
  const closeButton = useRef<HTMLButtonElement>(null);
  const id = useId();
  const number = new Intl.NumberFormat(locale);

  return (
    <Dialog className="reading-settings" lang={locale} open={open} onClose={onClose} initialFocus={closeButton}>
      <DialogBackdrop className="reading-settings-backdrop" />
      <div className="reading-settings-position">
        <DialogPanel className="reading-settings-panel">
          <header className="reading-settings-header">
            <DialogTitle as="h2">{text.title}</DialogTitle>
            <button type="button" ref={closeButton} onClick={onClose}>{text.close}</button>
          </header>
          <div className="reading-settings-controls">
            <label>
              {text.theme}
              <select value={settings.theme} onChange={(event) => onChange({ theme: event.currentTarget.value as Settings["theme"] })}>
                {READER_THEMES.map((theme) => <option key={theme} value={theme}>{text.themes[theme]}</option>)}
              </select>
            </label>
            <label>
              {text.fontFamily}
              <select value={settings.fontFamily} onChange={(event) => onChange({ fontFamily: event.currentTarget.value as Settings["fontFamily"] })}>
                {READER_FONTS.map((font) => <option key={font} value={font}>{text.fonts[font]}</option>)}
              </select>
            </label>
            {(["fontSize", "lineHeight", "margin"] as const).map((key) => {
              const rangeId = `${id}-${key}`;
              const value = `${number.format(settings[key])}${key === "lineHeight" ? "×" : " px"}`;
              return (
                <div className="reading-settings-range" key={key}>
                  <label htmlFor={rangeId}>{text[key]}</label>
                  <span aria-hidden="true">{value}</span>
                  <input id={rangeId} type="range" {...READING_SETTING_LIMITS[key]} value={settings[key]}
                    aria-valuetext={value} onChange={(event) => onChange({ [key]: event.currentTarget.valueAsNumber })} />
                </div>
              );
            })}
            <label>
              {text.flow}
              <select value={settings.flow} onChange={(event) => onChange({ flow: event.currentTarget.value as Settings["flow"] })}>
                {READER_FLOWS.map((flow) => <option key={flow} value={flow}>{text.flows[flow]}</option>)}
              </select>
            </label>
            {(["justify", "overridePublisherStyles", "keepAwake"] as const).map((key) => (
              <label className="reading-settings-toggle" key={key}>
                <input type="checkbox" checked={settings[key]} onChange={(event) => onChange({ [key]: event.currentTarget.checked })} />
                {text[key]}
              </label>
            ))}
          </div>
        </DialogPanel>
      </div>
    </Dialog>
  );
}
