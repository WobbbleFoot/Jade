/**
 * Which locales exist and how a stored choice becomes a catalogue (P15.05b).
 *
 * The chosen locale is mirrored to `localStorage` (the Settings value `ui.language` lives in the
 * collection, which loads after the first render) and read here, synchronously, when `index.ts`
 * is first imported, so no screen ever renders in English first. A change takes effect the next
 * time the app starts (the Language control says so): the feature `STRINGS` modules call `t()`
 * once at import, so a live switch would need every module re-evaluated.
 *
 * Translations mirror the English layout: `locales/<code>/<feature>.json`, flat, partial (one
 * Weblate component per file). They are bundled (eager glob) so the locale is known before first
 * render; there are none yet. When they exist, load them per feature like the English ones.
 * `en-XA` and `ar-XB` are generated at lookup from the registered English messages (so it covers every
 * feature as it loads) and exists only in dev builds and tests.
 */

export const SOURCE_LOCALE = "en";
export const PSEUDO_LOCALE = "en-XA";
/** Generated right-to-left development locale (P15.05c): English text, right-to-left direction. */
export const BIDI_PSEUDO_LOCALE = "ar-XB";
const PSEUDO_LOCALES: readonly string[] = [PSEUDO_LOCALE, BIDI_PSEUDO_LOCALE];
/** Languages written right to left (primary subtag). The one place that decides direction. */
const RTL_LANGUAGES: readonly string[] = [
  "ar",
  "he",
  "fa",
  "ur",
  "ps",
  "sd",
  "ug",
  "yi",
  "dv",
  "ckb",
  "ku-arab",
];

export type Direction = "ltr" | "rtl";

/** Reading direction of a locale code (`ar`, `he-IL`, `ar-XB` are right to left). */
export function directionOf(code: string): Direction {
  const lower = code.toLowerCase();
  const primary = lower.split("-")[0] ?? lower;
  return RTL_LANGUAGES.includes(primary) || RTL_LANGUAGES.includes(lower) ? "rtl" : "ltr";
}

export const isPseudoLocale = (code: string): boolean => PSEUDO_LOCALES.includes(code);
export const LOCALE_STORAGE_KEY = "athena.locale.v1";

/** True in `vite dev` and in tests, false in a production build (the flag is replaced at build time). */
export const DEV_BUILD = import.meta.env.DEV || import.meta.env.MODE === "test";

const bundled = import.meta.glob<Record<string, string>>(
  ["./locales/*/*.json", "!./locales/en/*.json"],
  {
    eager: true,
    import: "default",
  },
);
const translations: Record<string, Record<string, string>> = {};
for (const [path, messages] of Object.entries(bundled)) {
  const code = /locales\/([^/]+)\/[^/]+\.json$/.exec(path)?.[1];
  if (code && code !== SOURCE_LOCALE) translations[code] = { ...translations[code], ...messages };
}

/** The locales the Language list offers. */
export function availableLocales(dev: boolean = DEV_BUILD): string[] {
  return [SOURCE_LOCALE, ...Object.keys(translations).sort(), ...(dev ? PSEUDO_LOCALES : [])];
}

/** The catalogue for `code`; an unknown code (or a pseudo-locale outside a dev build) is English. */
export function resolveLocale(
  code: string | null,
  dev: boolean = DEV_BUILD,
  extra: Readonly<Record<string, Record<string, string>>> = translations,
): { code: string; messages: Record<string, string>; pseudo: boolean } {
  if (code !== null && dev && isPseudoLocale(code)) return { code, messages: {}, pseudo: true };
  const messages = code === null ? undefined : extra[code];
  return code !== null && messages
    ? { code, messages, pseudo: false }
    : { code: SOURCE_LOCALE, messages: {}, pseudo: false };
}

export function storedLocale(): string | null {
  try {
    return localStorage.getItem(LOCALE_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Remembers the chosen locale for the next start. */
export function rememberLocale(code: string): void {
  try {
    if (storedLocale() !== code) localStorage.setItem(LOCALE_STORAGE_KEY, code);
  } catch {
    // No storage (private mode): the next start is English; nothing to recover.
  }
}
