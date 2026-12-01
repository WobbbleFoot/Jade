/**
 * Sparkline (P18.04): a tiny trend line for a KPI card (plan §8.3). Decorative axes are left
 * out; the accessible name carries the facts, so a screen reader hears the summary instead of a
 * picture.
 *
 *   <Sparkline label={t("retention.trend", { from: 88, to: 92 })} values={retentionDaily} timeAxis />
 *
 * `baseline="min"` (default) stretches the series over the height so a trend between 88 % and
 * 92 % is visible; `"zero"` anchors at 0 for counts and time (the charts kit's `yScale`).
 * Token colours only (`ChartColor`); static, so Reduce Motion needs nothing from it.
 */
import { extent } from "d3-array";
import { scaleLinear } from "d3-scale";
import { curveMonotoneX, line as d3line } from "d3-shape";
import { mirrorX, useMirror } from "../charts/direction";
import { CHART_FILL, CHART_STROKE, type ChartColor } from "../charts/palette";
import { type ChartDatum, type Margins, yScale } from "../charts/scales";
import { cx } from "../primitives/cx";

/** Default size in CSS px (viewBox units; the SVG scales with its box via `className`). */
export const SPARKLINE_WIDTH = 120;
export const SPARKLINE_HEIGHT = 32;
/** Room so the stroke and the end dot are not clipped. */
const PAD = 3;
const MARGINS: Margins = { top: PAD, right: PAD, bottom: PAD, left: PAD };
const DOT_RADIUS = 2.5;

export interface SparklineProps {
  /** One value per day (or step), oldest first. Non-finite values are treated as 0. */
  values: readonly number[];
  /** Accessible name (already translated), e.g. "True retention, last 7 days: 88 % to 92 %". */
  label: string;
  color?: ChartColor | undefined;
  baseline?: "min" | "zero" | undefined;
  /**
   * The values run over time (the usual KPI trend): in right-to-left languages the newest point is
   * leftmost (A-RTL-CHARTS). Default false: a sparkline over anything else reads the same in both
   * directions.
   */
  timeAxis?: boolean | undefined;
  width?: number | undefined;
  height?: number | undefined;
  className?: string | undefined;
}

/** Plot points (x, y in viewBox units) for a series; pure, exported for tests. */
export function sparkPoints(
  values: readonly number[],
  width: number,
  height: number,
  baseline: "min" | "zero" = "min",
  rtl = false,
): [number, number][] {
  const clean = values.map((v) => (Number.isFinite(v) ? v : 0));
  if (clean.length === 0) return [];
  const x = scaleLinear()
    .domain([0, Math.max(1, clean.length - 1)])
    .range([MARGINS.left, width - MARGINS.right]);
  let y: (v: number) => number;
  if (baseline === "zero") {
    const data: ChartDatum[] = clean.map((v, i) => ({
      key: String(i),
      label: String(i),
      values: [v],
    }));
    y = yScale(data, false, height, MARGINS);
  } else {
    const [lo = 0, hi = 0] = extent(clean);
    const flat = hi === lo;
    y = scaleLinear()
      .domain(flat ? [lo - 1, hi + 1] : [lo, hi])
      .range([height - MARGINS.bottom, MARGINS.top]);
  }
  // Time runs the way the eye does (A-RTL-CHARTS): right to left, the newest point is leftmost.
  return clean.map((v, i) => [mirrorX(x(clean.length === 1 ? 0 : i), width, rtl), y(v)]);
}

export function Sparkline({
  values,
  label,
  color = "chart-1",
  baseline = "min",
  timeAxis,
  width = SPARKLINE_WIDTH,
  height = SPARKLINE_HEIGHT,
  className,
}: SparklineProps) {
  const points = sparkPoints(values, width, height, baseline, useMirror(timeAxis));
  const path = d3line().curve(curveMonotoneX)(points) ?? "";
  const last = points.at(-1);
  return (
    <svg
      role="img"
      aria-label={label}
      width={width}
      height={height}
      viewBox={`0 0 ${String(width)} ${String(height)}`}
      className={cx("block max-w-full overflow-visible", className)}
    >
      {points.length > 1 ? (
        <path
          d={path}
          fill="none"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={CHART_STROKE[color]}
        />
      ) : null}
      {last ? (
        <circle cx={last[0]} cy={last[1]} r={DOT_RADIUS} className={CHART_FILL[color]} />
      ) : null}
    </svg>
  );
}
