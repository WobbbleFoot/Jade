/**
 * Message lookup (P15.05a, split by feature in I18N-SPLIT). English is the source catalogue: one
 * flat JSON file per feature under `locales/en/` (key to ICU message, Weblate-compatible, one
 * component per file). A feature imports its messages through `ns/<name>.ts`, whose import
 * registers the file here, so the messages travel in the feature's own (lazy) chunk instead of
 * the startup bundle. Other locales are partial JSON files of the same shape and fall back to
 * English per key. Components keep using their feature `STRINGS` objects, which resolve through
 * `t()`, so existing keys stay stable.
 */
import { APP_NAME } from "../config/brand";
import { format, type Params } from "./format";
import { BIDI_PSEUDO_LOCALE, directionOf, resolveLocale, storedLocale } from "./locales";
import { bidiMessage, pseudoMessage } from "./pseudo";

let locale = "en";
let overrides: Readonly<Record<string, string>> = {};
/** A pseudo-locale (`en-XA`, `ar-XB`): English messages transformed at lookup (dev builds and tests only). */
let pseudo = false;
const pseudoCache = new Map<string, string>();
const registry: Record<string, string> = {};

/** Switches the active locale. `messages` is a partial catalogue; missing keys fall back to English. */
export function setLocale(
  code: string,
  messages: Readonly<Record<string, string>> = {},
  pseudoLocale = false,
): void {
  locale = code;
  pseudoCache.clear();
  overrides = messages;
  // The literal flag test lets a production build drop the pseudo-locale code entirely.
  pseudo = pseudoLocale && (import.meta.env.DEV || import.meta.env.MODE === "test");
}

export const currentLocale = (): string => locale;

/** Adds a feature's English messages. Called by the `ns/*` modules, once per file. */
export function registerMessages(messages: Readonly<Record<string, string>>): void {
  Object.assign(registry, messages);
}

/**
 * Looks a message up and formats it. A key that no registered file has (a typo, or a namespace
 * whose module was never imported) shows as the key itself, so it is visible and never throws.
 *
 * `{appName}` is always available (A-NAME-JADE): the product name comes from `APP_NAME`, never
 * from a literal in a catalogue. This default is permanent; an explicit `appName` param wins.
 */
export function translate(key: string, params: Params = {}): string {
  let message = overrides[key] ?? registry[key];
  if (message === undefined) return key;
  if (pseudo && (import.meta.env.DEV || import.meta.env.MODE === "test")) {
    const english = message;
    message =
      pseudoCache.get(english) ??
      (locale === BIDI_PSEUDO_LOCALE ? bidiMessage : pseudoMessage)(english);
    pseudoCache.set(english, message);
  }
  // A pseudo-locale formats numbers and dates like English: readable digits, no region data.
  return format(message, { appName: APP_NAME, ...params }, pseudo ? "en" : locale);
}

/** Sets `lang` and `dir` on the document from the locale code: the one place direction is decided. */
export function applyDocumentLocale(code: string): void {
  if (typeof document === "undefined") return;
  document.documentElement.lang = code;
  document.documentElement.dir = directionOf(code);
}

// The stored locale applies on first import, before any feature `STRINGS` module evaluates (they
// all import `t` from here), so nothing renders in English first. See `locales.ts`.
{
  const initial = resolveLocale(storedLocale());
  setLocale(initial.code, initial.messages, initial.pseudo);
  applyDocumentLocale(initial.code);
}
