/**
 * Pure chart geometry (P10.06): scales and stacking on d3, plus (re-exported from `grid.ts`)
 * calendar layout, heat levels and keyboard cursor movement. No React, no DOM, so every rule here
 * is unit-tested.
 */
import { max as d3max, sum } from "d3-array";
import { scaleBand, scaleLinear, type ScaleBand, type ScaleLinear } from "d3-scale";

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

export const MARGINS: Margins = { top: 8, right: 8, bottom: 26, left: 36 };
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

/** Ticks for a y scale. Whole data is a count, so its axis never shows a fraction of a card. */
export function yTicks(y: ScaleLinear<number, number>, data: readonly ChartDatum[]): number[] {
  const ticks = y.ticks(Y_TICKS);
  return data.every((d) => d.values.every(Number.isInteger))
    ? ticks.filter(Number.isInteger)
    : ticks;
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

/* ─────────────── Keyboard cursor, calendar heatmap: d3-free, in grid.ts ─────────────── */

export * from "./grid";

/* ───────────────────────────── Donut ───────────────────────────── */

/** Share of the whole per value (0 when the total is 0). */
export function shares(values: readonly number[]): number[] {
  const total = sum(values);
  return values.map((v) => (total > 0 ? v / total : 0));
}
