/**
 * Chart wording and number formatting (P10.06). English defaults until i18n lands (P15.05),
 * which passes translated messages through the charts' `messages` prop; keep the keys stable.
 * Series and axis labels are always the caller's (already translated).
 *
 * The `summarize*` functions are pure: they reduce chart data to the facts a screen-reader
 * summary needs (`aria-describedby` on every chart).
 */
// `design/` reads the i18n module for `currentLocale()` and the locale constants only (accepted,
// I18N-LANGS a4 review rounds 1 and 2).
import { currentLocale } from "../../i18n";
import { isPseudoLocale, SOURCE_LOCALE } from "../../i18n/locales";
import type { ChartDatum } from "./scales";

export interface SeriesSummary {
  /** Number of x positions. */
  points: number;
  total: number;
  /** Busiest position (largest stack total); null when all are 0. */
  peak: { label: string; value: number } | null;
}

export interface SliceSummary {
  total: number;
  parts: { label: string; value: number; share: number }[];
}

export interface HeatmapSummary {
  days: number;
  activeDays: number;
  total: number;
  peak: { label: string; value: number } | null;
}

export interface ChartMessages {
  /** `aria-roledescription` of the focusable plot. */
  roleDescription: string;
  /** Hint read with the plot ("Use arrow keys…"). */
  keyboardHint: string;
  total: string;
  /** Header of the first data-table column when the caller gives none. */
  category: string;
  noData: string;
  notAvailable: string;
  formatNumber: (n: number) => string;
  /** Short form for the ticks of an axis of large numbers ("10K", "1.5M"). */
  formatCompact: (n: number) => string;
  formatPercent: (ratio: number) => string;
  formatDate: (d: Date) => string;
  seriesSummary: (title: string, s: SeriesSummary) => string;
  sliceSummary: (title: string, s: SliceSummary) => string;
  heatmapSummary: (title: string, s: HeatmapSummary) => string;
}

/**
 * The locale `Intl` resolves with no argument: ICU's default, which follows the system's region
 * (macOS Region, Linux LC_*), not `navigator.language` (the UI-language preference). This is what
 * every formatter here used before the app had a language. Resolved once: it costs ~60 µs and
 * cannot change while the app runs.
 */
let resolvedSystem: string | undefined;
function systemLocale(): string {
  resolvedSystem ??= new Intl.DateTimeFormat().resolvedOptions().locale;
  return resolvedSystem;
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
 * The BCP 47 tag the formatters use. Left-to-right users see no change (review round 2):
 * - A development pseudo-locale (`en-XA`, `ar-XB`) formats as English, so a baseline never
 *   depends on Arabic ICU data.
 * - While the English source is the app language (no translation catalogue is active: none ships
 *   yet), the system's own locale decides, exactly as before the app had a language setting, so
 *   a de-DE or en-GB machine keeps "30. Nov." and "1.234,5".
 * - When a translated language is active it decides the language, and the system's tag still wins
 *   when it is the same language (a de-CH machine keeps its separators in the German app).
 * The only thing added to the system's tag is Western digits (A-I18N-DIGITS).
 */
export function formatTag(app: string, system: string): string {
  if (isPseudoLocale(app)) return "en-u-nu-latn";
  const base =
    app === SOURCE_LOCALE
      ? system || app
      : system !== "" && sameLanguage(app, system)
        ? system
        : app;
  try {
    return new Intl.Locale(base, { numberingSystem: "latn" }).toString();
  } catch {
    return "en-u-nu-latn"; // a tag Intl rejects
  }
}

/**
 * The one private helper (taken by I18N-LANGS a3, whose shared `fmt` replaces it): Intl formatters
 * for `formatTag`. Cached per (app language, system language) so a language switch is picked up
 * without a reload.
 */
const formatters = new Map<
  string,
  {
    tag: string;
    number: Intl.NumberFormat;
    /** Made on first use: most charts never need it. */
    compact?: Intl.NumberFormat;
    percent: Intl.NumberFormat;
    date: Intl.DateTimeFormat;
  }
>();
/** Test hook: forgets the cached formatters and the resolved system locale. */
export function resetFormatCache(): void {
  formatters.clear();
  resolvedSystem = undefined;
}
function intl() {
  const app = currentLocale();
  const system = systemLocale();
  const key = `${app}|${system}`;
  let f = formatters.get(key);
  if (!f) {
    const tag = formatTag(app, system);
    f = {
      tag,
      number: new Intl.NumberFormat(tag, { maximumFractionDigits: 1 }),
      percent: new Intl.NumberFormat(tag, { style: "percent", maximumFractionDigits: 1 }),
      date: new Intl.DateTimeFormat(tag, {
        weekday: "short",
        year: "numeric",
        month: "short",
        day: "numeric",
      }),
    };
    formatters.set(key, f);
  }
  return f;
}
const NUMBER = { format: (n: number) => intl().number.format(n) };
const COMPACT = {
  format: (n: number) => {
    const f = intl();
    f.compact ??= new Intl.NumberFormat(f.tag, { notation: "compact" });
    return f.compact.format(n);
  },
};
const PERCENT = { format: (n: number) => intl().percent.format(n) };
const DATE = { format: (d: Date) => intl().date.format(d) };

export const DEFAULT_CHART_MESSAGES: ChartMessages = {
  roleDescription: "chart",
  keyboardHint: "Use the arrow keys to read each value.",
  total: "Total",
  category: "Category",
  noData: "No data",
  notAvailable: "—",
  formatNumber: (n) => NUMBER.format(n),
  formatCompact: (n) => COMPACT.format(n),
  formatPercent: (r) => PERCENT.format(r),
  formatDate: (d) => DATE.format(d),
  seriesSummary: (title, s) =>
    s.peak === null
      ? `${title}: no data.`
      : `${title}: ${NUMBER.format(s.total)} in total across ${String(s.points)} points. ` +
        `Highest: ${s.peak.label}, ${NUMBER.format(s.peak.value)}.`,
  sliceSummary: (title, s) =>
    s.total === 0
      ? `${title}: no data.`
      : `${title}: ${NUMBER.format(s.total)} in total. ` +
        s.parts
          .filter((p) => p.value > 0)
          .map((p) => `${p.label} ${NUMBER.format(p.value)} (${PERCENT.format(p.share)})`)
          .join(", ") +
        ".",
  heatmapSummary: (title, s) =>
    s.peak === null
      ? `${title}: no activity in ${String(s.days)} days.`
      : `${title}: ${NUMBER.format(s.total)} in total, active on ${String(s.activeDays)} ` +
        `of ${String(s.days)} days. Busiest: ${s.peak.label}, ${NUMBER.format(s.peak.value)}.`,
};

/** Defaults with the caller's overrides on top. */
export function chartMessages(overrides?: Partial<ChartMessages>): ChartMessages {
  return overrides ? { ...DEFAULT_CHART_MESSAGES, ...overrides } : DEFAULT_CHART_MESSAGES;
}

/** Total and busiest point of a (possibly stacked) series chart. Ties keep the first. */
export function summarizeSeries(data: readonly ChartDatum[]): SeriesSummary {
  let peak: SeriesSummary["peak"] = null;
  let total = 0;
  for (const d of data) {
    const t = d.values.reduce((a, v) => a + v, 0);
    total += t;
    if (t > 0 && (peak === null || t > peak.value)) peak = { label: d.label, value: t };
  }
  return { points: data.length, total, peak };
}

/** Total and each part's share, in the given order. */
export function summarizeSlices(slices: readonly { label: string; value: number }[]): SliceSummary {
  const total = slices.reduce((a, s) => a + s.value, 0);
  return {
    total,
    parts: slices.map((s) => ({
      label: s.label,
      value: s.value,
      share: total > 0 ? s.value / total : 0,
    })),
  };
}

/** Days, active days, total and busiest day of a calendar. */
export function summarizeHeatmap(
  cells: readonly { count: number; label: string }[],
): HeatmapSummary {
  let peak: HeatmapSummary["peak"] = null;
  let total = 0;
  let activeDays = 0;
  for (const c of cells) {
    total += c.count;
    if (c.count > 0) activeDays++;
    if (c.count > 0 && (peak === null || c.count > peak.value))
      peak = { label: c.label, value: c.count };
  }
  return { days: cells.length, activeDays, total, peak };
}
