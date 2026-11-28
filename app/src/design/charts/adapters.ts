/**
 * GraphsData (ipc/bindings.ts) → chart data (P10.06). Pure; labels are passed in already
 * translated. The stats screen (P12) picks ranges and wording; these only reshape.
 */
import type {
  ButtonCounts,
  CardCounts,
  DayCount,
  HistogramBucket,
  HourStat,
  RetentionCell,
  ReviewDay,
  TrueRetentionTable,
} from "../../ipc/bindings";
import type { ChartColor } from "./palette";
import type { ChartDatum } from "./scales";

export interface SeriesDef {
  key: string;
  label: string;
  color: ChartColor;
  /** Tooltip note under this series (see TooltipRow.hint). */
  hint?: string | undefined;
}

/** One value per day from `from` to `to` inclusive; missing days are 0. */
export function dayCountData(
  counts: readonly DayCount[],
  from: number,
  to: number,
  label: (day: number) => string,
): ChartDatum[] {
  const byDay = new Map<number, number>();
  for (const c of counts) byDay.set(c.day, (byDay.get(c.day) ?? 0) + c.count);
  const out: ChartDatum[] = [];
  for (let day = from; day <= to; day++)
    out.push({ key: String(day), label: label(day), values: [byDay.get(day) ?? 0] });
  return out;
}

/** Review kinds, bottom of the stack first. */
export const REVIEW_KINDS = ["learn", "relearn", "young", "mature", "filtered"] as const;
export type ReviewKind = (typeof REVIEW_KINDS)[number];
export const REVIEW_COLORS: Record<ReviewKind, ChartColor> = {
  learn: "chart-learn",
  relearn: "chart-relearn",
  young: "chart-young",
  mature: "chart-mature",
  filtered: "chart-filtered",
};

/** Stacked reviews per day (`metric` "time" = minutes), densified from `from` to `to`. */
export function reviewData(
  days: readonly ReviewDay[],
  from: number,
  to: number,
  label: (day: number) => string,
  metric: "count" | "time" = "count",
): ChartDatum[] {
  const byDay = new Map(days.map((d) => [d.day, d]));
  const out: ChartDatum[] = [];
  for (let day = from; day <= to; day++) {
    const d = byDay.get(day);
    const values = REVIEW_KINDS.map((k) => {
      if (!d) return 0;
      return metric === "count" ? d[k] : d[`${k}Millis`] / 60_000;
    });
    out.push({ key: String(day), label: label(day), values });
  }
  return out;
}

/** Histogram buckets, in order; `label` names a bucket by its lower bound (null = open-ended). */
export function histogramData(
  buckets: readonly HistogramBucket[],
  label: (start: number | null, index: number) => string,
): ChartDatum[] {
  return buckets.map((b, i) => ({
    key: String(i),
    label: label(b.start, i),
    values: [b.count],
  }));
}

/** Hourly breakdown: per hour 0–23, `[correct, incorrect]` (missing hours are 0). */
export function hourData(
  hours: readonly HourStat[],
  label: (hour: number) => string,
): ChartDatum[] {
  const byHour = new Map(hours.map((h) => [h.hour, h]));
  return Array.from({ length: 24 }, (_, hour) => {
    const h = byHour.get(hour);
    const correct = h?.correct ?? 0;
    return {
      key: String(hour),
      label: label(hour),
      values: [correct, Math.max(0, (h?.total ?? 0) - correct)],
    };
  });
}

export const BUTTON_KINDS = ["learning", "young", "mature"] as const;
export const BUTTON_COLORS: readonly ChartColor[] = [
  "chart-again",
  "chart-hard",
  "chart-good",
  "chart-easy",
];

/** Answer buttons: one stacked bar per card kind, values `[again, hard, good, easy]`. */
export function buttonData(
  buttons: ButtonCounts,
  label: (kind: (typeof BUTTON_KINDS)[number]) => string,
): ChartDatum[] {
  return BUTTON_KINDS.map((k) => ({ key: k, label: label(k), values: [...buttons[k]] }));
}

export const CARD_COUNT_KINDS = [
  "new",
  "learn",
  "relearn",
  "young",
  "mature",
  "suspended",
  "buried",
] as const;
export type CardCountKind = (typeof CARD_COUNT_KINDS)[number];

export interface Slice {
  key: string;
  label: string;
  value: number;
  color: ChartColor;
  /** Tooltip note under the slice (see TooltipRow.hint). */
  hint?: string | undefined;
}

/** Card counts as donut slices, in the order above. */
export function cardCountSlices(
  counts: CardCounts,
  label: (kind: CardCountKind) => string,
): Slice[] {
  return CARD_COUNT_KINDS.map((k) => ({
    key: k,
    label: label(k),
    value: counts[k],
    color: `chart-${k}` as ChartColor,
  }));
}

/* ───────────────────────────── True retention ───────────────────────────── */

export const RETENTION_PERIODS = [
  "today",
  "yesterday",
  "week",
  "month",
  "year",
  "allTime",
] as const;
export type RetentionPeriod = (typeof RETENTION_PERIODS)[number];

export interface RetentionStat {
  passed: number;
  failed: number;
  /** passed / (passed + failed); null with no reviews. */
  rate: number | null;
}

export interface RetentionRow {
  period: RetentionPeriod;
  young: RetentionStat;
  mature: RetentionStat;
  total: RetentionStat;
}

export function retentionStat(cell: RetentionCell): RetentionStat {
  const n = cell.passed + cell.failed;
  return { passed: cell.passed, failed: cell.failed, rate: n > 0 ? cell.passed / n : null };
}

/** One row per period with young, mature and combined retention. */
export function retentionRows(table: TrueRetentionTable): RetentionRow[] {
  return RETENTION_PERIODS.map((period) => {
    const { young, mature } = table[period];
    return {
      period,
      young: retentionStat(young),
      mature: retentionStat(mature),
      total: retentionStat({
        passed: young.passed + mature.passed,
        failed: young.failed + mature.failed,
      }),
    };
  });
}
