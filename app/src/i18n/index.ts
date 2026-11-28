/**
 * Message lookup (P15.05a). English is the source catalogue (`locales/en.json`, flat key to ICU
 * message, Weblate-compatible). Other locales are partial JSON files of the same shape and fall
 * back to English per key. Components keep using their feature `STRINGS` objects, which resolve
 * through `t()`, so existing keys stay stable.
 */
import en from "./locales/en.json";
import { format, type Params } from "./format";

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
