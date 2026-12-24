/**
 * Digits (A-I18N-DIGITS): the app shows Western digits whatever the system's region is, and
 * accepts Arabic-Indic, Persian and Bengali digits wherever a number is typed.
 *
 * Shown: every `Intl.NumberFormat`, `Intl.DateTimeFormat`, `Intl.RelativeTimeFormat` and
 * `toLocaleString` call takes `formatLocale()` (or `wordLocale()`); `numbers.test.ts` fails on a
 * bare one. Typed: `westernDigits()` on the text, before it is parsed or stored.
 */
import { currentLocale } from ".";
import { isPseudoLocale, SOURCE_LOCALE } from "./locales";

const WESTERN = "en-u-nu-latn";

/** `tag` with Western digits; a tag Intl rejects is English. */
function withWesternDigits(tag: string): string {
  try {
    return new Intl.Locale(tag, { numberingSystem: "latn" }).toString();
  } catch {
    return WESTERN;
  }
}

/** Same language and script (`zh-TW` is `zh-Hant`, so it does not match `zh-Hans`). */
function sameLanguage(a: string, b: string): boolean {
  try {
    const [x, y] = [new Intl.Locale(a).maximize(), new Intl.Locale(b).maximize()];
    return x.language === y.language && x.script === y.script;
  } catch {
    return false;
  }
}

/**
 * The BCP 47 tag the formatters use. Left-to-right users see no change (I18N-LANGS a4, review
 * round 2):
 * - A development pseudo-locale (`en-XA`, `ar-XB`) formats as English, so a baseline never
 *   depends on Arabic ICU data.
 * - While the English source is the app language (no translation catalogue is active: none ships
 *   yet), the system's own locale decides, exactly as before the app had a language setting, so
 *   a de-DE or en-GB machine keeps "30. Nov." and "1.234,5".
 * - When a translated language is active it decides the language, and the system's tag still wins
 *   when it is the same language (a de-CH machine keeps its separators in the German app).
 * The only thing added to the system's tag is Western digits (A-I18N-DIGITS).
 */
function formatTag(app: string, system: string): string {
  if (isPseudoLocale(app)) return WESTERN;
  const systemWins = system !== "" && (app === SOURCE_LOCALE || sameLanguage(app, system));
  return withWesternDigits(systemWins ? system : app);
}

/**
 * Kept per app language. The system half is the locale `Intl` resolves with no argument: ICU's
 * default, which follows the system's region (macOS Region, Linux LC_*), not `navigator.language`
 * (the UI-language preference). Resolving it costs ~60 µs and it cannot change while the app runs.
 */
let kept: { app: string; tag: string } | undefined;

/** Test hook: forgets the system locale. */
export function resetFormatLocale(): void {
  kept = undefined;
}

/**
 * The locale for every number and date the app shows: the system's region with Western digits.
 * A caller's own `locale` prop is passed through it, so it gets Western digits too.
 */
export function formatLocale(locale?: string): string {
  if (locale !== undefined) return withWesternDigits(locale);
  const app = currentLocale();
  if (kept?.app !== app) {
    kept = { app, tag: formatTag(app, new Intl.DateTimeFormat().resolvedOptions().locale) };
  }
  return kept.tag;
}

/** For a format made of words ("3 days ago"): the app's language, with Western digits. */
export function wordLocale(): string {
  const app = currentLocale();
  return formatTag(app, app);
}

/** `westernDigits`, with the Arabic decimal sign as the decimal point: for "1.5"-style numbers. */
export const westernNumber = (text: string): string => westernDigits(text).replaceAll("٫", ".");

/** Arabic-Indic, Persian (also Urdu) and Bengali digits as 0-9; everything else is unchanged. */
export function westernDigits(text: string): string {
  return text.replace(/[٠-٩۰-۹০-৯]/g, (digit) => {
    const code = digit.charCodeAt(0);
    // U+0660 and U+06F0 start at a multiple of 16; Bengali starts at U+09E6.
    return String(code >= 0x09e6 ? code - 0x09e6 : code % 16);
  });
}
