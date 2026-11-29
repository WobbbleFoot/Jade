/**
 * Message lookup (P15.05a, split by feature in I18N-SPLIT). English is the source catalogue: one
 * flat JSON file per feature under `locales/en/` (key to ICU message, Weblate-compatible, one
 * component per file). A feature imports its messages through `ns/<name>.ts`, whose import
 * registers the file here, so the messages travel in the feature's own (lazy) chunk instead of
 * the startup bundle. Other locales are partial JSON files of the same shape and fall back to
 * English per key. Components keep using their feature `STRINGS` objects, which resolve through
 * `t()`, so existing keys stay stable.
 */
import { format, type Params } from "./format";
import { resolveLocale, storedLocale } from "./locales";
import { pseudoMessage } from "./pseudo";

let locale = "en";
let overrides: Readonly<Record<string, string>> = {};
/** The `en-XA` pseudo-locale: English messages transformed at lookup (dev builds and tests only). */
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
 */
export function translate(key: string, params: Params = {}): string {
  let message = overrides[key] ?? registry[key];
  if (message === undefined) return key;
  if (pseudo && (import.meta.env.DEV || import.meta.env.MODE === "test")) {
    const english = message;
    message = pseudoCache.get(english) ?? pseudoMessage(english);
    pseudoCache.set(english, message);
  }
  return format(message, params, locale);
}

// The stored locale applies on first import, before any feature `STRINGS` module evaluates (they
// all import `t` from here), so nothing renders in English first. See `locales.ts`.
{
  const initial = resolveLocale(storedLocale());
  setLocale(initial.code, initial.messages, initial.pseudo);
  if (typeof document !== "undefined") document.documentElement.lang = initial.code;
}
