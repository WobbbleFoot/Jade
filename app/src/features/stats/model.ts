/**
 * Pure helpers for the Statistics screen (P11.14). Every aggregate comes from `stats_graphs`
 * (GraphsData); these only pick ranges, build short axis labels and searches.
 */
import type { DayCount, GraphsData, TodayStats } from "../../ipc/bindings";
import { CURRENT_DECK } from "./pinned-deck";
import { STRINGS } from "./strings";

export type StatsRange = "month" | "year" | "all";
export type StatsScope = "collection" | "deck";

/** `days` for `stats_graphs`: 0 = all history. */
export const RANGE_DAYS: Readonly<Record<StatsRange, number>> = { month: 30, year: 365, all: 0 };

/** The search for a scope (the current deck, like the reference app's default). */
export function scopeSearch(scope: StatsScope, deckSearch = CURRENT_DECK): string {
  return scope === "deck" ? deckSearch : "";
}

/**
 * The furthest day a chart reaches: 100 years, the longest interval a preset allows. A due day or
 * an id can hold any number, and the charts make one entry per day, so what lies beyond is counted
 * at the edge instead (`foldFar`).
 */
export const MAX_DAYS = 36_500;

const within = (d: { day: number }) => Math.abs(d.day) <= MAX_DAYS;

/** `days` with everything beyond `MAX_DAYS` on that side added to `edge`, the last day shown there. */
export function foldFar<T extends { day: number }>(days: readonly T[], edge: number): readonly T[] {
  const far = days.filter((d) => isFar(d, edge));
  if (far.length === 0) return days;
  const at = days.find((d) => d.day === edge);
  const sum: Record<string, number> = { ...at };
  for (const d of far) for (const [k, v] of Object.entries(d)) sum[k] = (sum[k] ?? 0) + v;
  const folded = { ...sum, day: edge } as unknown as T;
  return [...days.filter((d) => !isFar(d, edge) && d !== at), folded];
}

const isFar = (d: { day: number }, edge: number) => !within(d) && d.day > 0 === edge > 0;

/** Something lies beyond the days a chart can show, on the side of `edge`. */
export function hasFar(days: readonly { day: number }[], edge: number): boolean {
  return days.some((d) => isFar(d, edge));
}

/**
 * The days shown for past-looking graphs: `[from, 0]`. "All" spans back to the oldest day the
 * backend reported (at least a month).
 */
export function pastSpan(range: StatsRange, days: readonly { day: number }[]): number {
  if (range !== "all") return RANGE_DAYS[range];
  const oldest = days.filter(within).reduce((min, d) => Math.min(min, d.day), 0);
  return Math.max(30, 1 - oldest);
}

/**
 * The first day of the Reviews graph, like the reference app (ts/routes/graphs/reviews.ts:97-110):
 * a month shows 31 days (−30..0), a year 365 (−364..0); "all" starts at the oldest review day
 * (`min(reviewCount.keys())`), never later than −30. Pass the review days only.
 */
export function reviewsFirstDay(range: StatsRange, reviews: readonly { day: number }[]): number {
  if (range === "month") return -30;
  if (range === "year") return -364;
  return reviews.filter(within).reduce((min, r) => Math.min(min, r.day), -30);
}

/**
 * The True Retention rows the selected range cuts short: the backend reads the revlog from
 * `days + 1` days back (graphs.rs true_retention), all of it for "all". A month (31 days read)
 * cuts Last year and All time; a year (366 days read) only All time.
 */
export function retentionCutRows(range: StatsRange): readonly ("year" | "allTime")[] {
  if (range === "month") return ["year", "allTime"];
  if (range === "year") return ["allTime"];
  return [];
}

/** The days shown for Future Due: `[0, to]`. */
export function futureSpan(range: StatsRange, days: readonly { day: number }[]): number {
  if (range !== "all") return RANGE_DAYS[range];
  const last = days.filter(within).reduce((max, d) => Math.max(max, d.day), 0);
  return Math.max(30, last + 1);
}

/** Overdue cards (days before today) counted under today: the note below Coming up says so. */
export function overdueAsToday(days: readonly DayCount[]): DayCount[] {
  return days.map((d) => (d.day < 0 ? { ...d, day: 0 } : d));
}

/** Short day labels so axes never collide: "Today", "+3d", "−12d". */
export function dayLabel(day: number): string {
  if (day === 0) return STRINGS.axis.today;
  return day > 0 ? STRINGS.axis.dayAhead(day) : STRINGS.axis.dayAgo(-day);
}

/** Compact span for histogram buckets: "5d", "1.5mo", "2y". */
export function spanLabel(days: number): string {
  if (days < 30) return STRINGS.axis.days(Math.round(days));
  if (days < 365) return STRINGS.axis.months(Math.round((days / 30) * 10) / 10);
  return STRINGS.axis.years(Math.round((days / 365) * 10) / 10);
}

/** At most this many bars per day-based chart; longer spans are grouped into bins. */
export const MAX_BARS = 60;

/**
 * Groups consecutive days into equal bins (summing each series) so long periods stay legible
 * and axis labels never collide. A bin is labelled by its first day. Display grouping of the
 * backend's per-day counts, like the reference app's year/all views.
 */
export function binDays(
  data: readonly { key: string; label: string; values: readonly number[] }[],
  maxBars: number = MAX_BARS,
): { key: string; label: string; values: number[] }[] {
  const size = Math.max(1, Math.ceil(data.length / maxBars));
  const out: { key: string; label: string; values: number[] }[] = [];
  for (let i = 0; i < data.length; i += size) {
    const group = data.slice(i, i + size);
    const first = group[0];
    if (!first) continue;
    const values = first.values.map((_, s) => group.reduce((n, d) => n + (d.values[s] ?? 0), 0));
    out.push({ key: first.key, label: first.label, values });
  }
  return out;
}

/** Browser search for cards due on a future day (click-through from Future Due). */
export function dueSearch(day: number, scope: StatsScope, deckSearch = CURRENT_DECK): string {
  const due = day <= 0 ? "prop:due<=0" : `prop:due=${String(day)}`;
  return scope === "deck" ? `${deckSearch} ${due}` : due;
}

/** No reviews and no cards: the screen shows its empty state. */
export function isEmpty(g: GraphsData): boolean {
  const cards = Object.values(g.cardCounts).reduce((n, v) => n + v, 0);
  return cards === 0 && g.reviews.length === 0;
}

export interface TodaySummary {
  studied: number;
  minutes: number;
  again: number;
  /** Share of answers that were not Again; null with no answers. */
  correct: number | null;
  matureCorrect: number | null;
}

/** Display ratios of the backend's today counters (no scheduling). */
export function todaySummary(t: TodayStats): TodaySummary {
  return {
    studied: t.answerCount,
    minutes: Math.round(t.answerMillis / 60_000),
    again: Math.max(0, t.answerCount - t.correctCount),
    correct: t.answerCount > 0 ? t.correctCount / t.answerCount : null,
    matureCorrect: t.matureCount > 0 ? t.matureCorrect / t.matureCount : null,
  };
}
