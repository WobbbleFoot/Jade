/**
 * Chart colours (DESIGN_SYSTEM §3, §5.8). Series pick a token role, never a raw hue: the
 * categorical palette `chart-1…8` or a stats role (`chart-new`, `chart-again`…). Every role is
 * ≥ 3:1 on the card surfaces in every scheme (tokens.test.ts).
 *
 * Tailwind only generates classes it can see, so the class names are spelled out in full here.
 */
export type ChartColor =
  | "chart-1"
  | "chart-2"
  | "chart-3"
  | "chart-4"
  | "chart-5"
  | "chart-6"
  | "chart-7"
  | "chart-8"
  | "chart-new"
  | "chart-learn"
  | "chart-relearn"
  | "chart-young"
  | "chart-mature"
  | "chart-filtered"
  | "chart-suspended"
  | "chart-buried"
  | "chart-again"
  | "chart-hard"
  | "chart-good"
  | "chart-easy";

/** The categorical palette, in the order series without a role should take it. */
export const CATEGORICAL: readonly ChartColor[] = [
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
  "chart-6",
  "chart-7",
  "chart-8",
];

/** The nth categorical colour (wraps after 8). */
export function categorical(index: number): ChartColor {
  const n = CATEGORICAL.length;
  return CATEGORICAL[((index % n) + n) % n] ?? "chart-1";
}

/** SVG fill per colour. */
export const CHART_FILL: Record<ChartColor, string> = {
  "chart-1": "fill-chart-1",
  "chart-2": "fill-chart-2",
  "chart-3": "fill-chart-3",
  "chart-4": "fill-chart-4",
  "chart-5": "fill-chart-5",
  "chart-6": "fill-chart-6",
  "chart-7": "fill-chart-7",
  "chart-8": "fill-chart-8",
  "chart-new": "fill-chart-new",
  "chart-learn": "fill-chart-learn",
  "chart-relearn": "fill-chart-relearn",
  "chart-young": "fill-chart-young",
  "chart-mature": "fill-chart-mature",
  "chart-filtered": "fill-chart-filtered",
  "chart-suspended": "fill-chart-suspended",
  "chart-buried": "fill-chart-buried",
  "chart-again": "fill-chart-again",
  "chart-hard": "fill-chart-hard",
  "chart-good": "fill-chart-good",
  "chart-easy": "fill-chart-easy",
};

/** SVG stroke per colour (lines). */
export const CHART_STROKE: Record<ChartColor, string> = {
  "chart-1": "stroke-chart-1",
  "chart-2": "stroke-chart-2",
  "chart-3": "stroke-chart-3",
  "chart-4": "stroke-chart-4",
  "chart-5": "stroke-chart-5",
  "chart-6": "stroke-chart-6",
  "chart-7": "stroke-chart-7",
  "chart-8": "stroke-chart-8",
  "chart-new": "stroke-chart-new",
  "chart-learn": "stroke-chart-learn",
  "chart-relearn": "stroke-chart-relearn",
  "chart-young": "stroke-chart-young",
  "chart-mature": "stroke-chart-mature",
  "chart-filtered": "stroke-chart-filtered",
  "chart-suspended": "stroke-chart-suspended",
  "chart-buried": "stroke-chart-buried",
  "chart-again": "stroke-chart-again",
  "chart-hard": "stroke-chart-hard",
  "chart-good": "stroke-chart-good",
  "chart-easy": "stroke-chart-easy",
};

/** HTML background per colour (legend and tooltip swatches). */
export const CHART_BG: Record<ChartColor, string> = {
  "chart-1": "bg-chart-1",
  "chart-2": "bg-chart-2",
  "chart-3": "bg-chart-3",
  "chart-4": "bg-chart-4",
  "chart-5": "bg-chart-5",
  "chart-6": "bg-chart-6",
  "chart-7": "bg-chart-7",
  "chart-8": "bg-chart-8",
  "chart-new": "bg-chart-new",
  "chart-learn": "bg-chart-learn",
  "chart-relearn": "bg-chart-relearn",
  "chart-young": "bg-chart-young",
  "chart-mature": "bg-chart-mature",
  "chart-filtered": "bg-chart-filtered",
  "chart-suspended": "bg-chart-suspended",
  "chart-buried": "bg-chart-buried",
  "chart-again": "bg-chart-again",
  "chart-hard": "bg-chart-hard",
  "chart-good": "bg-chart-good",
  "chart-easy": "bg-chart-easy",
};

/** Heatmap steps: 0 = no activity, 4 = busiest. */
export const HEAT_FILL = [
  "fill-chart-heat-0",
  "fill-chart-heat-1",
  "fill-chart-heat-2",
  "fill-chart-heat-3",
  "fill-chart-heat-4",
] as const;
export const HEAT_BG = [
  "bg-chart-heat-0",
  "bg-chart-heat-1",
  "bg-chart-heat-2",
  "bg-chart-heat-3",
  "bg-chart-heat-4",
] as const;
export type HeatLevel = 0 | 1 | 2 | 3 | 4;
