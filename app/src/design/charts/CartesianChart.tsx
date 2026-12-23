/**
 * Bar, stacked bar, histogram and line/area charts (P10.06) on a band x axis.
 *
 *   <BarChart title={t("stats.reviews")} data={reviewData(…)} series={REVIEW_SERIES} />
 *   <Histogram title={t("stats.intervals")} data={histogramData(…)} />
 *   <LineChart title={t("stats.retention")} data={…} series={[…]} area />
 *
 * `data[i].values[j]` belongs to `series[j]`. Bars stack bottom-up in series order. Bars grow
 * from the baseline (transform, motion-safe only); under Reduce Motion they fade in.
 */
import { area as d3area, curveMonotoneX, line as d3line } from "d3-shape";
import { sum } from "d3-array";
import type { ReactNode } from "react";
import { cx } from "../primitives/cx";
import type { SeriesDef } from "./adapters";
import { bidiText, isolate, mirrorX, useMirror } from "./direction";
import {
  ChartFrame,
  DEFAULT_CHART_HEIGHT,
  type ChartTable,
  type ChartTooltipContent,
} from "./ChartFrame";
import { chartMessages, summarizeSeries, type ChartMessages } from "./messages";
import { categorical, CHART_FILL, CHART_STROKE } from "./palette";
import {
  bandCentre,
  indexAtX,
  labelStride,
  MARGINS,
  stackValues,
  xBand,
  yScale,
  yTicks,
  type ChartDatum,
} from "./scales";

/** Minimum CSS px between x labels before some are skipped. */
const X_LABEL_GAP = 48;
/** Gap between the baseline and the top of the x labels (clears the y axis "0", P11.14). */
const X_LABEL_PAD = 10;
/** Gap between a y tick label and the plot. */
const TICK_PAD = 6;
/** An axis that reaches this many uses short tick labels: full ones run out of the tile. */
const COMPACT_FROM = 10_000;
/** Padding between bars (fraction of the step). */
const BAR_PADDING = 0.2;
/** Radius of the line chart's highlighted points. */
const POINT_RADIUS = 3.5;

export const BAR_MARK =
  "motion-safe:chart-grow motion-reduce:animate-fade-in transition-opacity spring-snappy";

export interface CartesianChartProps {
  /** Visible title and accessible name (already translated). */
  title: string;
  data: readonly ChartDatum[];
  /** One entry per value index. Default: a single series named `title`. */
  series?: readonly SeriesDef[] | undefined;
  /** Header of the table's first column (the x quantity, e.g. "Day"). */
  xLabel?: string | undefined;
  /**
   * Value formatter for ticks, tooltip and table. Default `messages.formatNumber`, with
   * `messages.formatCompact` on the ticks of an axis that reaches 10,000.
   */
  formatValue?: ((n: number) => string) | undefined;
  /** Replaces the generated screen-reader summary. */
  summary?: string | undefined;
  messages?: Partial<ChartMessages> | undefined;
  height?: number | undefined;
  /** Legend above the plot. Default: shown when there is more than one series. */
  showLegend?: boolean | undefined;
  showTable?: boolean | undefined;
  headingLevel?: 2 | 3 | 4 | undefined;
  /** A small control on the title's row (see ChartFrame). */
  titleAction?: ReactNode | undefined;
  /** Bar or point click, or Enter/Space at the keyboard cursor, with the datum index (CCR-10). */
  onActivate?: ((index: number) => void) | undefined;
  /**
   * The x axis is time (review history, forecast, cards added per day): in right-to-left languages
   * the chart mirrors so time runs right to left, and the arrow keys follow (A-RTL-CHARTS).
   * Default false: histograms, hour and button charts and curves over a setting read the same in
   * both directions.
   */
  timeAxis?: boolean | undefined;
  className?: string | undefined;
}

type Kind = "bar" | "histogram" | "line" | "area";

function resolveSeries(series: readonly SeriesDef[] | undefined, title: string): SeriesDef[] {
  return series ? [...series] : [{ key: "value", label: title, color: categorical(0) }];
}

/** Data table rows: label, each series, and a total when stacked. */
export function seriesTable(
  data: readonly ChartDatum[],
  series: readonly SeriesDef[],
  firstColumn: string,
  totalLabel: string,
  format: (n: number) => string,
  withTotal: boolean,
): ChartTable {
  return {
    columns: [firstColumn, ...series.map((s) => s.label), ...(withTotal ? [totalLabel] : [])],
    rows: data.map((d) => ({
      key: d.key,
      cells: [
        d.label,
        ...series.map((_, j) => format(d.values[j] ?? 0)),
        ...(withTotal ? [format(sum(d.values))] : []),
      ],
    })),
  };
}

function CartesianChart({
  kind,
  title,
  data,
  series: seriesProp,
  xLabel,
  formatValue,
  summary,
  messages: messagesProp,
  height = DEFAULT_CHART_HEIGHT,
  showLegend,
  showTable,
  headingLevel,
  titleAction,
  onActivate,
  timeAxis,
  className,
}: CartesianChartProps & { kind: Kind }) {
  const rtl = useMirror(timeAxis);
  const messages = chartMessages(messagesProp);
  const format = formatValue ?? messages.formatNumber;
  const series = resolveSeries(seriesProp, title);
  const stacked = kind === "bar" || kind === "histogram";
  const multi = series.length > 1;
  const padding = kind === "histogram" ? 0.04 : kind === "bar" ? BAR_PADDING : 0;

  const tooltipContent = (d: ChartDatum): ChartTooltipContent => ({
    title: d.label,
    rows: [
      ...series.map((s, j) => ({
        label: s.label,
        value: format(d.values[j] ?? 0),
        color: s.color,
        hint: s.hint,
      })),
      ...(stacked && multi ? [{ label: messages.total, value: format(sum(d.values)) }] : []),
    ],
  });

  return (
    <ChartFrame
      title={title}
      summary={summary ?? messages.seriesSummary(title, summarizeSeries(data))}
      table={seriesTable(
        data,
        series,
        xLabel ?? messages.category,
        messages.total,
        format,
        stacked && multi,
      )}
      messages={messages}
      count={data.length}
      height={height}
      headingLevel={headingLevel}
      titleAction={titleAction}
      showTable={showTable}
      className={className}
      legend={(showLegend ?? multi) ? series : undefined}
      onActivate={onActivate}
      timeAxis={timeAxis}
      indexAt={(px, _py, width) => indexAtX(xBand(data, width, padding), mirrorX(px, width, rtl))}
      tooltipFor={(i, width) => {
        const d = data[i];
        if (!d) return null;
        const x = xBand(data, width, padding);
        const y = yScale(data, stacked, height);
        const top = stacked ? sum(d.values) : Math.max(0, ...d.values);
        return {
          content: tooltipContent(d),
          x: mirrorX(bandCentre(x, d.key), width, rtl),
          y: y(top),
        };
      }}
      renderPlot={(width, active) => {
        const x = xBand(data, width, padding);
        const y = yScale(data, stacked, height);
        const tickLabel =
          formatValue === undefined && (y.domain()[1] ?? 0) >= COMPACT_FROM
            ? messages.formatCompact
            : format;
        const stride = labelStride(data.length, width - MARGINS.left - MARGINS.right, X_LABEL_GAP);
        const baseline = y(0);
        // Geometry is laid out left to right, then mirrored: the identity left to right.
        const mx = (v: number) => mirrorX(v, width, rtl);
        /** Left edge of a rect `w` wide that starts at `left` when laid out left to right. */
        const ml = (left: number, w: number) => (rtl ? width - left - w : left);
        return (
          <>
            {/* Gridlines and y ticks */}
            <g className="text-fine tabular-nums">
              {yTicks(y, data).map((t) => (
                <g key={t}>
                  {t > 0 && (
                    <line
                      x1={mx(MARGINS.left)}
                      x2={mx(width - MARGINS.right)}
                      y1={y(t)}
                      y2={y(t)}
                      className="stroke-chart-grid"
                    />
                  )}
                  <text
                    x={mx(MARGINS.left - TICK_PAD)}
                    y={y(t)}
                    dy="0.32em"
                    textAnchor="end"
                    className="fill-chart-label"
                    {...bidiText(rtl)}
                  >
                    {isolate(tickLabel(t), rtl)}
                  </text>
                </g>
              ))}
            </g>
            {/* Active band highlight (bars) or crosshair (lines) */}
            {active !== null &&
              data[active] &&
              (stacked ? (
                <rect
                  x={ml((x(data[active].key) ?? 0) - (x.step() * padding) / 2, x.step())}
                  width={x.step()}
                  y={MARGINS.top}
                  height={baseline - MARGINS.top}
                  className="fill-fill-3"
                />
              ) : (
                <line
                  x1={mx(bandCentre(x, data[active].key))}
                  x2={mx(bandCentre(x, data[active].key))}
                  y1={MARGINS.top}
                  y2={baseline}
                  className="stroke-chart-crosshair"
                />
              ))}
            {stacked ? (
              <Bars data={data} series={series} x={x} y={y} ml={ml} active={active} />
            ) : (
              <Lines
                data={data}
                series={series}
                x={x}
                y={y}
                mx={mx}
                active={active}
                area={kind === "area"}
              />
            )}
            {/* Baseline and x labels */}
            <line
              x1={mx(MARGINS.left)}
              x2={mx(width - MARGINS.right)}
              y1={baseline}
              y2={baseline}
              className="stroke-chart-axis"
            />
            <g className="text-fine">
              {data.map((d, i) =>
                i % stride === 0 ? (
                  <text
                    key={d.key}
                    x={mx(bandCentre(x, d.key))}
                    y={height - MARGINS.bottom + X_LABEL_PAD}
                    dy="0.71em"
                    textAnchor="middle"
                    className="fill-chart-label"
                    {...bidiText(rtl)}
                  >
                    {isolate(d.label, rtl)}
                  </text>
                ) : null,
              )}
            </g>
          </>
        );
      }}
    />
  );
}

interface MarksProps {
  data: readonly ChartDatum[];
  series: readonly SeriesDef[];
  x: ReturnType<typeof xBand>;
  y: ReturnType<typeof yScale>;
  active: number | null;
}

/** Bars place rects, so they take the rect helper only. */
interface BarsProps extends MarksProps {
  /** Left edge of a rect (left, width) laid out left to right, mirrored. */
  ml: (left: number, width: number) => number;
}

/** Lines place points, so they take the point helper only. */
interface LinesProps extends MarksProps {
  /** Mirrors an x laid out left to right (identity in left-to-right). */
  mx: (x: number) => number;
  area: boolean;
}

function Bars({ data, series, x, y, ml, active }: BarsProps) {
  const stacks = stackValues(data);
  return (
    <g>
      {data.map((d, i) => (
        <g
          key={d.key}
          data-testid="chart-bar"
          className={cx(
            "transition-opacity spring-snappy",
            active !== null && active !== i && "opacity-60",
          )}
        >
          {series.map((s, j) => {
            const [y0, y1] = stacks[i]?.[j] ?? [0, 0];
            if (y1 <= y0) return null;
            return (
              <rect
                key={s.key}
                x={ml(x(d.key) ?? 0, Math.max(1, x.bandwidth()))}
                width={Math.max(1, x.bandwidth())}
                y={y(y1)}
                height={Math.max(0, y(y0) - y(y1))}
                className={cx(CHART_FILL[s.color], BAR_MARK)}
              />
            );
          })}
        </g>
      ))}
    </g>
  );
}

function Lines({ data, series, x, y, mx, active, area }: LinesProps) {
  return (
    <g className="motion-safe:animate-fade-in motion-reduce:animate-fade-in">
      {series.map((s, j) => {
        const value = (d: ChartDatum) => y(d.values[j] ?? 0);
        const centre = (d: ChartDatum) => mx(bandCentre(x, d.key));
        const path = d3line<ChartDatum>().x(centre).y(value).curve(curveMonotoneX)(data) ?? "";
        const fill = area
          ? (d3area<ChartDatum>().x(centre).y0(y(0)).y1(value).curve(curveMonotoneX)(data) ?? "")
          : "";
        const activeDatum = active === null ? undefined : data[active];
        return (
          <g key={s.key} data-testid="chart-line">
            {area && <path d={fill} className={cx(CHART_FILL[s.color], "opacity-20")} />}
            <path d={path} fill="none" className={cx(CHART_STROKE[s.color], "stroke-2")} />
            {activeDatum && (
              <circle
                cx={centre(activeDatum)}
                cy={value(activeDatum)}
                r={POINT_RADIUS}
                className={cx(CHART_FILL[s.color], "stroke-grouped-row stroke-2")}
              />
            )}
          </g>
        );
      })}
    </g>
  );
}

/** Bars; stacked bottom-up when there are several series. */
export function BarChart(props: CartesianChartProps) {
  return <CartesianChart kind="bar" {...props} />;
}

/** Touching bars over ordered buckets (feed it `histogramData`). */
export function Histogram(props: CartesianChartProps) {
  return <CartesianChart kind="histogram" {...props} />;
}

/** Lines through each series (optionally filled to the baseline) with a hover crosshair. */
export function LineChart({
  area,
  ...props
}: CartesianChartProps & { area?: boolean | undefined }) {
  return <CartesianChart kind={area ? "area" : "line"} {...props} />;
}
