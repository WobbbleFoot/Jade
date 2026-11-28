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

let locale = "en";
let overrides: Readonly<Record<string, string>> = {};
const registry: Record<string, string> = {};

/** Switches the active locale. `messages` is a partial catalogue; missing keys fall back to English. */
export function setLocale(code: string, messages: Readonly<Record<string, string>> = {}): void {
  locale = code;
  overrides = messages;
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
  const message = overrides[key] ?? registry[key];
  return message === undefined ? key : format(message, params, locale);
}
