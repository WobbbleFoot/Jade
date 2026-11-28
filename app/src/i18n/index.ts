/**
 * Message lookup (P15.05a). English is the source catalogue (`locales/en.json`, flat key to ICU
 * message, Weblate-compatible). Other locales are partial JSON files of the same shape and fall
 * back to English per key. Components keep using their feature `STRINGS` objects, which resolve
 * through `t()`, so existing keys stay stable.
 */
import en from "./locales/en.json";
import { format, type Params } from "./format";
import { resolveLocale, storedLocale } from "./locales";

export type MessageKey = keyof typeof en;

let locale = "en";
let overrides: Readonly<Record<string, string>> = {};

/** Switches the active locale. `messages` is a partial catalogue; missing keys fall back to English. */
export function setLocale(code: string, messages: Readonly<Record<string, string>> = {}): void {
  locale = code;
  overrides = messages;
}

export const currentLocale = (): string => locale;

export function t(key: MessageKey, params: Params = {}): string {
  return format(overrides[key] ?? en[key], params, locale);
}

// The stored locale applies on first import, before any feature `STRINGS` module evaluates (they
// all import `t` from here), so nothing renders in English first. See `locales.ts`.
{
  const initial = resolveLocale(storedLocale());
  setLocale(initial.code, initial.messages);
  if (typeof document !== "undefined") document.documentElement.lang = initial.code;
}
