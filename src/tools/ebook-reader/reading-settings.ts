import serifLatin from "@fontsource/literata/files/literata-latin-400-normal.woff2?url&no-inline";
import serifLatinExtended from "@fontsource/literata/files/literata-latin-ext-400-normal.woff2?url&no-inline";
import serifVietnamese from "@fontsource/literata/files/literata-vietnamese-400-normal.woff2?url&no-inline";
import serifRanges from "@fontsource/literata/unicode.json";
import latin from "@fontsource/be-vietnam-pro/files/be-vietnam-pro-latin-400-normal.woff2?url&no-inline";
import latinExtended from "@fontsource/be-vietnam-pro/files/be-vietnam-pro-latin-ext-400-normal.woff2?url&no-inline";
import vietnamese from "@fontsource/be-vietnam-pro/files/be-vietnam-pro-vietnamese-400-normal.woff2?url&no-inline";
import unicodeRanges from "@fontsource/be-vietnam-pro/unicode.json";

export const READING_SETTINGS_KEY = "global";
export const READER_THEMES = ["system", "light", "sepia", "dark", "black"] as const;
export const READER_FONTS = ["be-vietnam-pro", "serif", "system"] as const;
export const READER_FLOWS = ["paginated", "scrolled"] as const;

export interface Settings {
  theme: (typeof READER_THEMES)[number];
  fontFamily: (typeof READER_FONTS)[number];
  fontSize: number;
  lineHeight: number;
  margin: number;
  justify: boolean;
  overridePublisherStyles: boolean;
  flow: (typeof READER_FLOWS)[number];
  keepAwake: boolean;
}

export const DEFAULT_READING_SETTINGS: Readonly<Settings> = Object.freeze({
  theme: "system",
  fontFamily: "serif",
  fontSize: 18,
  lineHeight: 1.65,
  margin: 16,
  justify: false,
  overridePublisherStyles: false,
  flow: "paginated",
  keepAwake: true,
});

export const READING_SETTING_LIMITS = {
  fontSize: { min: 12, max: 40, step: 1 },
  lineHeight: { min: 1.2, max: 2.4, step: 0.05 },
  margin: { min: 0, max: 64, step: 1 },
} as const;

function choice<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return options.find((option) => option === value) ?? fallback;
}

function bounded(value: unknown, key: keyof typeof READING_SETTING_LIMITS): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_READING_SETTINGS[key];
  const { min, max, step } = READING_SETTING_LIMITS[key];
  const clamped = Math.max(min, Math.min(max, value));
  return Number((Math.round(clamped / step) * step).toFixed(2));
}

export function normalizeReadingSettings(value: unknown): Settings {
  const input = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const defaults = DEFAULT_READING_SETTINGS;
  return {
    theme: choice(input.theme, READER_THEMES, defaults.theme),
    fontFamily: choice(input.fontFamily, READER_FONTS, defaults.fontFamily),
    fontSize: bounded(input.fontSize, "fontSize"),
    lineHeight: bounded(input.lineHeight, "lineHeight"),
    margin: bounded(input.margin, "margin"),
    justify: typeof input.justify === "boolean" ? input.justify : defaults.justify,
    overridePublisherStyles: typeof input.overridePublisherStyles === "boolean" ? input.overridePublisherStyles : defaults.overridePublisherStyles,
    flow: choice(input.flow, READER_FLOWS, defaults.flow),
    keepAwake: typeof input.keepAwake === "boolean" ? input.keepAwake : defaults.keepAwake,
  };
}

export interface ReaderPalette {
  background: string;
  foreground: string;
  link: string;
  colorScheme: "light" | "dark";
}

const palettes: Record<Exclude<Settings["theme"], "system">, Readonly<ReaderPalette>> = {
  light: { background: "#fffdfa", foreground: "#25221f", link: "#15568a", colorScheme: "light" },
  sepia: { background: "#f4e8cc", foreground: "#3f3021", link: "#70431c", colorScheme: "light" },
  dark: { background: "#202125", foreground: "#e8e5e0", link: "#a7d0ff", colorScheme: "dark" },
  black: { background: "#000000", foreground: "#e8e5e0", link: "#a7d0ff", colorScheme: "dark" },
};

export function resolveReaderPalette(theme: Settings["theme"], prefersDark = false): Readonly<ReaderPalette> {
  return palettes[theme === "system" ? (prefersDark ? "dark" : "light") : theme];
}

const bundledFonts = {
  "be-vietnam-pro": { name: '"Vit Reader Be Vietnam Pro"', urls: [latin, latinExtended, vietnamese], ranges: unicodeRanges },
  serif: { name: '"Vit Reader Literata"', urls: [serifLatin, serifLatinExtended, serifVietnamese], ranges: serifRanges },
};
type BundledFont = keyof typeof bundledFonts;

const fontStacks: Record<Settings["fontFamily"], string> = {
  "be-vietnam-pro": `${bundledFonts["be-vietnam-pro"].name}, system-ui, sans-serif`,
  serif: `${bundledFonts.serif.name}, Georgia, serif`,
  system: "system-ui, sans-serif",
};
const subsets = ["latin", "latin-ext", "vietnamese"] as const;

export interface ReaderFont {
  readonly family: BundledFont;
  readonly urls: readonly string[];
  dispose(): void;
}

/** Load app assets in the parent document so the chapter CSP only needs font-src blob:. */
export async function loadReaderFont(signal?: AbortSignal, family: BundledFont = "be-vietnam-pro"): Promise<ReaderFont> {
  const blobs = await Promise.all(bundledFonts[family].urls.map(async (url) => {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error("Could not load the reader font");
    return response.blob();
  }));
  signal?.throwIfAborted();

  const urls: string[] = [];
  const dispose = () => {
    for (const url of urls.splice(0)) URL.revokeObjectURL(url);
  };
  try {
    for (const blob of blobs) urls.push(URL.createObjectURL(blob));
    return { family, urls, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

function fontFaces(font?: ReaderFont): string {
  if (!font || font.urls.length !== subsets.length) return "";
  const { name, ranges } = bundledFonts[font.family];
  return subsets.map((subset, index) => {
    const url = font.urls[index];
    if (!/^blob:[a-z\d+.:/_-]+$/i.test(url)) return "";
    return `@font-face {
      font-family: ${name};
      font-style: normal;
      font-weight: 400;
      font-display: swap;
      src: url("${url}") format("woff2");
      unicode-range: ${ranges[subset]};
    }`;
  }).join("\n");
}

function hexColor(color: string, fallback: string): string {
  return /^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(color) ? color : fallback;
}

export function generateReaderStyles(settings: Settings, palette: ReaderPalette, font?: ReaderFont): string {
  const { theme, fontFamily, fontSize, lineHeight, margin, justify, overridePublisherStyles } = normalizeReadingSettings(settings);
  const colorScheme = palette.colorScheme === "dark" ? "dark" : "light";
  const fallback = resolveReaderPalette(theme, colorScheme === "dark");
  const background = hexColor(palette.background, fallback.background);
  const foreground = hexColor(palette.foreground, fallback.foreground);
  const link = hexColor(palette.link, fallback.link);
  const family = fontStacks[fontFamily];
  const priority = overridePublisherStyles ? " !important" : "";
  const alignment = justify ? "justify" : "start";

  return `
    ${font?.family === fontFamily ? fontFaces(font) : ""}
    :root {
      color-scheme: ${colorScheme};
      font-size: ${fontSize}px${priority};
    }
    :root, body {
      background-color: ${background} !important;
      color: ${foreground} !important;
      ${overridePublisherStyles ? "background-image: none !important;" : ""}
    }
    body {
      box-sizing: border-box;
      padding-inline: min(${margin}px, 10vw) !important;
      font-family: ${family}${priority};
      font-size: ${fontSize}px${priority};
      line-height: ${lineHeight}${priority};
    }
    a:any-link { color: ${link}${priority}; }
    ${justify || overridePublisherStyles ? `
      body :is(p, li, dd, blockquote) { text-align: ${alignment}${priority}; }
    ` : ""}
    ${overridePublisherStyles ? `
      body :not(svg, svg *) {
        background-color: transparent !important;
        background-image: none !important;
      }
      body :not(svg, svg *, a:any-link, a:any-link *) { color: inherit !important; }
      body a:any-link, body a:any-link * { color: ${link} !important; }
      body a:any-link { text-decoration: underline !important; }
      body :not(svg, svg *, pre, pre *, code, code *, kbd, samp) {
        font-family: inherit !important;
        line-height: inherit !important;
      }
      body :is(article, aside, blockquote, dd, div, dl, dt, footer, header, li, main, ol, p, section, span, td, th, ul) {
        font-size: inherit !important;
      }
    ` : ""}
  `;
}
