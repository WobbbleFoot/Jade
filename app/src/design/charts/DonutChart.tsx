/**
 * Donut with legend (P10.06), e.g. card counts. Arrow keys step through the slices; the centre
 * shows the total, or the active slice.
 *
 *   <DonutChart title={t("stats.cardCounts")} slices={cardCountSlices(counts, label)} />
 */
import { arc as d3arc, pie as d3pie, type PieArcDatum } from "d3-shape";
import { cx } from "../primitives/cx";
import type { Slice } from "./adapters";
import { ChartFrame } from "./ChartFrame";
import { BIDI_TEXT } from "./direction";
import { chartMessages, summarizeSlices, type ChartMessages } from "./messages";
import { CHART_FILL } from "./palette";
import { shares } from "./scales";

/** Diameter of the donut, in CSS px. */
export const DONUT_SIZE = 168;
/** Ring thickness as a fraction of the radius. */
const RING = 0.32;
/** Gap between slices, in radians. */
const PAD_ANGLE = 0.012;
/** How far the active slice grows outwards, in CSS px. */
const ACTIVE_GROW = 4;

export interface DonutChartProps {
  title: string;
  slices: readonly Slice[];
  /** Label under the centre total ("cards"). */
  centreLabel?: string | undefined;
  formatValue?: ((n: number) => string) | undefined;
  summary?: string | undefined;
  messages?: Partial<ChartMessages> | undefined;
  showTable?: boolean | undefined;
  headingLevel?: 2 | 3 | 4 | undefined;
  className?: string | undefined;
}

export function DonutChart({
  title,
  slices,
  centreLabel,
  formatValue,
  summary,
  messages: messagesProp,
  showTable,
  headingLevel,
  className,
}: DonutChartProps) {
  const messages = chartMessages(messagesProp);
  const format = formatValue ?? messages.formatNumber;
  const parts = shares(slices.map((s) => s.value));
  const total = slices.reduce((a, s) => a + s.value, 0);
  const arcs = d3pie<Slice>()
    .value((s) => s.value)
    .sort(null)
    .padAngle(PAD_ANGLE)([...slices]);
  const outer = (DONUT_SIZE - 2 * ACTIVE_GROW) / 2;
  const inner = outer * (1 - RING);
  const pct = (i: number) => messages.formatPercent(parts[i] ?? 0);
  const centreOf = (width: number) => ({ cx: width / 2, cy: DONUT_SIZE / 2 });

  return (
    <ChartFrame
      title={title}
      className={className}
      summary={summary ?? messages.sliceSummary(title, summarizeSlices(slices))}
      table={{
        columns: [messages.category, messages.total, "%"],
        rows: slices.map((s, i) => ({ key: s.key, cells: [s.label, format(s.value), pct(i)] })),
      }}
      legend={slices.map((s, i) => ({
        key: s.key,
        label: s.label,
        color: s.color,
        detail: `${format(s.value)} · ${pct(i)}`,
      }))}
      messages={messages}
      count={slices.length}
      steps={{ horizontal: 1, vertical: 1 }}
      height={DONUT_SIZE}
      headingLevel={headingLevel}
      showTable={showTable}
      indexAt={(px, py, width) => {
        const { cx: x0, cy: y0 } = centreOf(width);
        const dx = px - x0;
        const dy = py - y0;
        const r = Math.hypot(dx, dy);
        if (r < inner || r > outer + ACTIVE_GROW) return null;
        // d3 angles start at 12 o'clock and run clockwise.
        const angle = (Math.atan2(dx, -dy) + 2 * Math.PI) % (2 * Math.PI);
        const i = arcs.findIndex((a) => angle >= a.startAngle && angle < a.endAngle);
        return i < 0 ? null : i;
      }}
      tooltipFor={(i, width) => {
        const s = slices[i];
        const a = arcs[i];
        if (!s || !a) return null;
        const { cx: x0, cy: y0 } = centreOf(width);
        const [ax, ay] = d3arc<PieArcDatum<Slice>>()
          .innerRadius(outer)
          .outerRadius(outer)
          .centroid(a);
        return {
          content: {
            title: s.label,
            rows: [
              {
                label: messages.total,
                value: `${format(s.value)} · ${pct(i)}`,
                color: s.color,
                hint: s.hint,
              },
            ],
          },
          x: x0 + ax,
          y: y0 + ay,
        };
      }}
      renderPlot={(width, active) => {
        const { cx: x0, cy: y0 } = centreOf(width);
        const activeSlice = active === null ? undefined : slices[active];
        return (
          <g transform={`translate(${String(x0)} ${String(y0)})`}>
            <g className="motion-safe:animate-fade-in motion-reduce:animate-fade-in">
              {total === 0 ? (
                <circle
                  r={(outer + inner) / 2}
                  fill="none"
                  className="stroke-fill-3"
                  strokeWidth={outer - inner}
                />
              ) : (
                arcs.map((a, i) => {
                  const s = slices[i];
                  if (!s || s.value <= 0) return null;
                  const path = d3arc<PieArcDatum<Slice>>()
                    .innerRadius(inner)
                    .outerRadius(outer + (i === active ? ACTIVE_GROW : 0))
                    .cornerRadius(2)(a);
                  return (
                    <path
                      key={s.key}
                      data-testid="donut-slice"
                      d={path ?? ""}
                      className={cx(
                        CHART_FILL[s.color],
                        "transition-opacity spring-snappy",
                        active !== null && active !== i && "opacity-60",
                      )}
                    />
                  );
                })
              )}
            </g>
            <text
              textAnchor="middle"
              dy="0.1em"
              className="fill-label text-title-3 tabular-nums"
              {...BIDI_TEXT}
            >
              {format(activeSlice ? activeSlice.value : total)}
            </text>
            <text
              textAnchor="middle"
              dy="1.6em"
              className="fill-label-2 text-footnote"
              {...BIDI_TEXT}
            >
              {activeSlice ? activeSlice.label : (centreLabel ?? messages.total)}
            </text>
          </g>
        );
      }}
    />
  );
}
