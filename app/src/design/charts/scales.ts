/**
 * Pure chart geometry (P10.06): scales, stacking, calendar layout, heat levels and keyboard
 * cursor movement. No React, no DOM, so every rule here is unit-tested.
 */
import { max as d3max, sum } from "d3-array";
import { scaleBand, scaleLinear, type ScaleBand, type ScaleLinear } from "d3-scale";
import type { HeatLevel } from "./palette";

/** One x position: a bar group, a line vertex. `values[i]` belongs to `series[i]`. */
export interface ChartDatum {
  key: string;
  label: string;
  values: readonly number[];
}

/** Plot margins in CSS px: room for y tick labels on the left and x labels below. */
export interface Margins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export const MARGINS: Margins = { top: 8, right: 8, bottom: 22, left: 36 };
/** Roughly how many y ticks to aim for (d3 picks round numbers near it). */
export const Y_TICKS = 4;

/** Sum of each datum's values. */
export function totals(data: readonly ChartDatum[]): number[] {
  return data.map((d) => sum(d.values));
}

/** Largest value a chart must fit: the stack total when stacked, else the largest single value. */
export function domainMax(data: readonly ChartDatum[], stacked: boolean): number {
  const m = stacked ? d3max(totals(data)) : d3max(data, (d) => d3max(d.values));
  return m ?? 0;
}

/** y scale from 0 to a nice maximum (at least 1 so an empty chart still has an axis). */
export function yScale(
  data: readonly ChartDatum[],
  stacked: boolean,
  height: number,
  margins: Margins = MARGINS,
): ScaleLinear<number, number> {
  return scaleLinear()
    .domain([0, Math.max(1, domainMax(data, stacked))])
    .nice(Y_TICKS)
    .range([height - margins.bottom, margins.top]);
}

/** Band x scale over the data keys. `padding` 0 gives touching histogram bars. */
export function xBand(
  data: readonly ChartDatum[],
  width: number,
  padding: number,
  margins: Margins = MARGINS,
): ScaleBand<string> {
  return scaleBand()
    .domain(data.map((d) => d.key))
    .range([margins.left, Math.max(margins.left, width - margins.right)])
    .paddingInner(padding)
    .paddingOuter(padding / 2);
}

/** Centre of each band (line vertices, crosshair). */
export function bandCentre(x: ScaleBand<string>, key: string): number {
  return (x(key) ?? 0) + x.bandwidth() / 2;
}

/** Stacked extents: `result[datum][series] = [y0, y1]`, bottom series first. */
export function stackValues(data: readonly ChartDatum[]): [number, number][][] {
  return data.map((d) => {
    let acc = 0;
    return d.values.map((v) => {
      const from = acc;
      acc += Math.max(0, v);
      return [from, acc];
    });
  });
}

/** Index of the band under a pointer x (nearest band; null when there is no data). */
export function indexAtX(x: ScaleBand<string>, px: number): number | null {
  const keys = x.domain();
  if (keys.length === 0) return null;
  const step = x.step();
  const start = x(keys[0] ?? "") ?? 0;
  const raw = Math.floor((px - start + (step - x.bandwidth()) / 2) / step);
  return Math.min(keys.length - 1, Math.max(0, raw));
}

/** Short x labels: show every nth so labels never collide (`minGap` px between label starts). */
export function labelStride(count: number, width: number, minGap: number): number {
  if (count <= 0) return 1;
  const per = width / count;
  return Math.max(1, Math.ceil(minGap / Math.max(per, 1)));
}

/* ───────────────────────────── Keyboard cursor ───────────────────────────── */

/** How arrow keys move the cursor. `vertical` 0 = up/down do nothing. */
export interface CursorSteps {
  horizontal: number;
  vertical: number;
}

/**
 * Next cursor position for a key, or `undefined` when the key is not ours (so the event is left
 * alone). `null` = cursor cleared (Escape). From no cursor, any movement key lands on the first
 * (or, for End/ArrowLeft, last) item.
 */
export function moveCursor(
  current: number | null,
  key: string,
  count: number,
  steps: CursorSteps = { horizontal: 1, vertical: 0 },
): number | null | undefined {
  if (key === "Escape") return current === null ? undefined : null;
  if (count <= 0) return undefined;
  const last = count - 1;
  const deltas: Record<string, number> = {
    ArrowRight: steps.horizontal,
    ArrowLeft: -steps.horizontal,
    ArrowDown: steps.vertical,
    ArrowUp: -steps.vertical,
  };
  if (key === "Home") return 0;
  if (key === "End") return last;
  const delta = deltas[key];
  if (delta === undefined || delta === 0) return undefined;
  if (current === null) return delta < 0 ? last : 0;
  return Math.min(last, Math.max(0, current + delta));
}

/* ───────────────────────────── Calendar heatmap ───────────────────────────── */

export interface CalendarCell {
  /** Days relative to today (0 = today, negative = past). */
  day: number;
  date: Date;
  count: number;
  /** Week column (0 = oldest). */
  col: number;
  /** Weekday row (0 = first day of the week). */
  row: number;
}

/** Local date `offset` days from `today` (calendar arithmetic, safe across DST). */
export function addDays(today: Date, offset: number): Date {
  return new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
}

/**
 * Cells for the last `weeks` weeks ending today, oldest first, so a cell's index moves by 1 per
 * day and by 7 per week. Days after today are not drawn. `counts` keys are day offsets (≤ 0).
 * `weekStart` 0 = Sunday, 1 = Monday.
 */
export function calendarCells(
  counts: readonly { day: number; count: number }[],
  today: Date,
  weeks: number,
  weekStart: number,
): CalendarCell[] {
  const byDay = new Map<number, number>();
  for (const c of counts) byDay.set(c.day, (byDay.get(c.day) ?? 0) + c.count);
  const todayRow = (today.getDay() - weekStart + 7) % 7;
  const first = -((weeks - 1) * 7 + todayRow);
  const cells: CalendarCell[] = [];
  for (let day = first; day <= 0; day++) {
    const fromStart = day - first;
    cells.push({
      day,
      date: addDays(today, day),
      count: byDay.get(day) ?? 0,
      col: Math.floor(fromStart / 7),
      row: fromStart % 7,
    });
  }
  return cells;
}

/** Heat step for a count against the busiest day: 0 only when nothing happened. */
export function heatLevel(count: number, busiest: number): HeatLevel {
  if (count <= 0 || busiest <= 0) return 0;
  const level = Math.ceil((Math.min(count, busiest) / busiest) * 4);
  return Math.min(4, Math.max(1, level)) as HeatLevel;
}

/* ───────────────────────────── Donut ───────────────────────────── */

/** Share of the whole per value (0 when the total is 0). */
export function shares(values: readonly number[]): number[] {
  const total = sum(values);
  return values.map((v) => (total > 0 ? v / total : 0));
}
