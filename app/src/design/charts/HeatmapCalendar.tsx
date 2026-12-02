/**
 * Calendar heatmap (P10.06): one square per day for the last `weeks` weeks, columns = weeks,
 * rows = weekdays. Arrow keys move by day (up/down) and week (left/right). In right-to-left the
 * oldest week is the rightmost column and ArrowLeft goes forward in time (A-RTL-CHARTS).
 *
 *   <HeatmapCalendar title={t("stats.calendar")} days={dayCounts} today={today} />
 *
 * `today` is injected (no clock reads in components); `days[].day` is relative to it (≤ 0).
 */
import { cx } from "../primitives/cx";
import { ChartFrame, type ChartTitleStyle, DEFAULT_CHART_WIDTH } from "./ChartFrame";
import { mirrorX, useMirror } from "./direction";
import { chartMessages, summarizeHeatmap, type ChartMessages } from "./messages";
import { HEAT_BG, HEAT_FILL } from "./palette";
import { calendarCells, heatLevel, type CalendarCell } from "./grid";

/** Gap between day squares, in CSS px. */
const CELL_GAP = 2;
/** Squares never shrink below this or grow beyond the max (CSS px). */
const CELL_MIN = 6;
const CELL_MAX = 14;
const CELL_RADIUS = 2;
const STEPS = { horizontal: 7, vertical: 1 };

export interface HeatmapCalendarProps {
  title: string;
  /** Counts per day offset (0 = today, negative = past). */
  days: readonly { day: number; count: number }[];
  /** The local date of day 0. */
  today: Date;
  /** Weeks shown, ending with the current week. Default 53. */
  weeks?: number | undefined;
  /** 0 = Sunday, 1 = Monday. Default 0. */
  weekStart?: number | undefined;
  /** What a count is ("reviews"), used in tooltips; default no unit. */
  unit?: string | undefined;
  /** Legend end labels ("Less" / "More"); the legend is hidden without them. */
  scaleLabels?: [string, string] | undefined;
  formatValue?: ((n: number) => string) | undefined;
  summary?: string | undefined;
  messages?: Partial<ChartMessages> | undefined;
  showTable?: boolean | undefined;
  headingLevel?: 2 | 3 | 4 | undefined;
  /** `caption` for a map inside another tile (Today's hero); see `ChartFrame`. */
  titleStyle?: ChartTitleStyle | undefined;
  className?: string | undefined;
}

/** Square size that fits `weeks` columns into `width`. */
export function cellSize(width: number, weeks: number): number {
  const fit = Math.floor(width / Math.max(1, weeks)) - CELL_GAP;
  return Math.min(CELL_MAX, Math.max(CELL_MIN, fit));
}

export function HeatmapCalendar({
  title,
  days,
  today,
  weeks = 53,
  weekStart = 0,
  unit,
  scaleLabels,
  formatValue,
  summary,
  messages: messagesProp,
  showTable,
  headingLevel,
  titleStyle,
  className,
}: HeatmapCalendarProps) {
  const rtl = useMirror(true); // a calendar is always a time axis
  const messages = chartMessages(messagesProp);
  const format = formatValue ?? messages.formatNumber;
  const cells = calendarCells(days, today, weeks, weekStart);
  const busiest = Math.max(0, ...cells.map((c) => c.count));
  const label = (c: CalendarCell) => messages.formatDate(c.date);
  const size = (width: number) => cellSize(width, weeks);
  const height = 7 * (CELL_MAX + CELL_GAP);
  const active = cells.filter((c) => c.count > 0);

  return (
    <div className={cx("flex min-w-0 flex-col gap-2", className)}>
      <ChartFrame
        title={title}
        summary={
          summary ??
          messages.heatmapSummary(
            title,
            summarizeHeatmap(cells.map((c) => ({ count: c.count, label: label(c) }))),
          )
        }
        table={{
          columns: [messages.category, unit ?? messages.total],
          // Only days with activity: 371 empty rows help nobody.
          rows: active.map((c) => ({ key: String(c.day), cells: [label(c), format(c.count)] })),
        }}
        messages={messages}
        count={cells.length}
        steps={STEPS}
        timeAxis
        height={height}
        headingLevel={headingLevel}
        titleStyle={titleStyle}
        showTable={showTable}
        indexAt={(px, py, width) => {
          const s = size(width) + CELL_GAP;
          const col = Math.floor(mirrorX(px, width, rtl) / s);
          const row = Math.floor(py / s);
          const i = cells.findIndex((c) => c.col === col && c.row === row);
          return i < 0 ? null : i;
        }}
        tooltipFor={(i, width) => {
          const c = cells[i];
          if (!c) return null;
          const s = size(width) + CELL_GAP;
          return {
            content: {
              title: label(c),
              rows: [{ label: unit ?? messages.total, value: format(c.count) }],
            },
            x: mirrorX(c.col * s + s / 2, width, rtl),
            y: c.row * s,
          };
        }}
        renderPlot={(width, activeIndex) => {
          const s = size(width);
          return (
            <g className="motion-safe:animate-fade-in motion-reduce:animate-fade-in">
              {cells.map((c, i) => (
                <rect
                  key={c.day}
                  data-testid="heat-cell"
                  data-level={heatLevel(c.count, busiest)}
                  x={rtl ? width - c.col * (s + CELL_GAP) - s : c.col * (s + CELL_GAP)}
                  y={c.row * (s + CELL_GAP)}
                  width={s}
                  height={s}
                  rx={CELL_RADIUS}
                  className={cx(
                    HEAT_FILL[heatLevel(c.count, busiest)],
                    i === activeIndex && "stroke-chart-crosshair stroke-2",
                  )}
                />
              ))}
            </g>
          );
        }}
      />
      {scaleLabels && (
        <div aria-hidden className="flex items-center gap-1 self-end text-fine text-label-2">
          <span className="pe-1">{scaleLabels[0]}</span>
          {HEAT_BG.map((bg) => (
            <span key={bg} className={cx("size-2.5 rounded-xs", bg)} />
          ))}
          <span className="ps-1">{scaleLabels[1]}</span>
        </div>
      )}
    </div>
  );
}

/** Plot width a full year needs at the largest square size (for layouts that want it). */
export const HEATMAP_FULL_WIDTH = Math.max(DEFAULT_CHART_WIDTH, 53 * (CELL_MAX + CELL_GAP));
