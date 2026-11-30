/**
 * Chart wording and number formatting (P10.06). English defaults until i18n lands (P15.05),
 * which passes translated messages through the charts' `messages` prop; keep the keys stable.
 * Series and axis labels are always the caller's (already translated).
 *
 * The `summarize*` functions are pure: they reduce chart data to the facts a screen-reader
 * summary needs (`aria-describedby` on every chart).
 */
import { currentLocale } from "../../i18n";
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
  formatPercent: (ratio: number) => string;
  formatDate: (d: Date) => string;
  seriesSummary: (title: string, s: SeriesSummary) => string;
  sliceSummary: (title: string, s: SliceSummary) => string;
  heatmapSummary: (title: string, s: HeatmapSummary) => string;
}

/**
 * The one private helper (taken by I18N-LANGS a3, whose shared `fmt` replaces it): Intl formatters
 * for the active locale with Western digits in every language (A-I18N-DIGITS). Cached per locale
 * so a language switch is picked up without a reload.
 */
const formatters = new Map<
  string,
  { number: Intl.NumberFormat; percent: Intl.NumberFormat; date: Intl.DateTimeFormat }
>();
function intl() {
  const code = currentLocale();
  let f = formatters.get(code);
  if (!f) {
    const make = (tag: string) => ({
      number: new Intl.NumberFormat(tag, { maximumFractionDigits: 1 }),
      percent: new Intl.NumberFormat(tag, { style: "percent", maximumFractionDigits: 1 }),
      date: new Intl.DateTimeFormat(tag, {
        weekday: "short",
        year: "numeric",
        month: "short",
        day: "numeric",
      }),
    });
    try {
      f = make(`${code}-u-nu-latn`);
    } catch {
      f = make("en-u-nu-latn"); // a tag Intl rejects (a development pseudo-locale)
    }
    formatters.set(code, f);
  }
  return f;
}
const NUMBER = { format: (n: number) => intl().number.format(n) };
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
