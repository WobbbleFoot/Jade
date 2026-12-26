/**
 * The shell every chart shares (P10.06, DESIGN_SYSTEM §5.8):
 *
 *   <figure aria-labelledby=title aria-describedby=summary>
 *     title · (legend) · focusable plot (SVG + crosshair tooltip) · live region · data <table>
 *
 * - The plot is one tab stop. Arrow keys / Home / End move a cursor through the data, Escape
 *   clears it; the pointer does the same on hover. The active datum shows in a tooltip and is
 *   announced through a polite live region (the SVG itself is aria-hidden).
 * - The data table is the accessible fallback: always in the a11y tree, visually hidden unless
 *   `showTable`. On a screen its rows come with the plot, when the chart is near the view; the
 *   title and the summary are there from the start.
 * - Width follows the container (ResizeObserver); height is fixed per chart.
 */
import { observeResize } from "../primitives/resize";
import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { cx } from "../primitives/cx";
import { CHART_BG, type ChartColor } from "./palette";
import { useMirror } from "./direction";
import { moveCursor, type CursorSteps } from "./grid";
import type { ChartMessages } from "./messages";

/** Width used before the first measurement (and in jsdom, which has no ResizeObserver). */
export const DEFAULT_CHART_WIDTH = 480;
/** Plot height in CSS px unless a chart overrides it. */
export const DEFAULT_CHART_HEIGHT = 180;
/** Gap between the crosshair point and the tooltip, in CSS px. */
export const TOOLTIP_GAP = 8;

/** How far below or above the screen's view a chart is drawn: the next one is there on a scroll. */
const NEAR_VIEW = "50%";

/**
 * Container width in CSS px, following resizes, and whether to draw the chart yet (SMOOTH). The
 * width is read before the first paint, so a chart is drawn once, at its size. On a screen
 * (`[data-screen-scroller]`) it is drawn when it is in view or near it, and stays: Statistics drew
 * all its charts, 4,500 elements, in the frame its data landed, and the browser styled all of them
 * again at the next screen change.
 */
export function useChartSize(fallback = DEFAULT_CHART_WIDTH) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(fallback);
  // Nothing can be measured (a test's page): the chart is drawn at the fallback width.
  const [drawn, setDrawn] = useState(typeof ResizeObserver === "undefined");
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const w = el.clientWidth;
      if (w > 0) setWidth(w);
    };
    measure();
    const stop = observeResize([el], measure);
    const scroller = el.closest("[data-screen-scroller]");
    let near: IntersectionObserver | undefined;
    if (
      !scroller ||
      typeof IntersectionObserver === "undefined" ||
      el.getBoundingClientRect().top < scroller.getBoundingClientRect().bottom
    ) {
      setDrawn(true);
    } else {
      near = new IntersectionObserver(
        (entries, observer) => {
          if (!entries.some((entry) => entry.isIntersecting)) return;
          observer.disconnect();
          setDrawn(true);
        },
        { root: scroller, rootMargin: `${NEAR_VIEW} 0px` },
      );
      near.observe(el);
    }
    return () => {
      stop?.();
      near?.disconnect();
    };
  }, []);
  return { ref, width, drawn };
}

/**
 * The active-datum cursor: keyboard + pointer. On a time axis in right-to-left the arrows follow
 * the eye, so ArrowLeft steps to the later datum (the horizontal step is negated); Home and End
 * stay first and last in time, and a vertical step is unaffected. Any other chart keeps the
 * left-to-right keys in both directions.
 */
export function useChartCursor(count: number, steps?: CursorSteps, timeAxis?: boolean) {
  const rtl = useMirror(timeAxis);
  const [active, setActive] = useState<number | null>(null);
  const clamped = active !== null && active < count ? active : null;
  const onKeyDown = useCallback(
    (e: KeyboardEvent) => {
      const base = steps ?? { horizontal: 1, vertical: 0 };
      const next = moveCursor(
        clamped,
        e.key,
        count,
        rtl ? { ...base, horizontal: -base.horizontal } : base,
      );
      if (next === undefined) return;
      e.preventDefault();
      setActive(next);
    },
    [clamped, count, steps, rtl],
  );
  return { active: clamped, setActive, onKeyDown };
}

export interface TooltipRow {
  label: string;
  value: string;
  color?: ChartColor | undefined;
  /** Plain-language note shown under the row (e.g. "under 21 days between reviews"). */
  hint?: string | undefined;
}

export interface ChartTooltipContent {
  title: string;
  rows: TooltipRow[];
}

/** Plain-text form of a tooltip, for the live region. */
export function tooltipText(t: ChartTooltipContent): string {
  return [t.title, ...t.rows.map((r) => `${r.label}: ${r.value}`)].join(", ");
}

export interface ChartTable {
  columns: string[];
  rows: { key: string; cells: string[] }[];
}

export interface LegendItem {
  key: string;
  label: string;
  color: ChartColor;
  /** Optional trailing value ("1,204 · 32 %"). */
  detail?: string | undefined;
}

export function Legend({
  items,
  className,
}: {
  items: LegendItem[];
  className?: string | undefined;
}) {
  return (
    <ul className={cx("flex flex-wrap gap-x-4 gap-y-1 text-ui text-label-2", className)}>
      {items.map((item) => (
        <li key={item.key} className="flex items-center gap-1.5">
          <span aria-hidden className={cx("size-2 shrink-0 rounded-full", CHART_BG[item.color])} />
          <span>{item.label}</span>
          {item.detail !== undefined && (
            <span className="text-label tabular-nums">{item.detail}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

export interface ChartFrameProps {
  title: string;
  summary: string;
  table: ChartTable;
  messages: ChartMessages;
  /** Number of cursor positions. */
  count: number;
  steps?: CursorSteps | undefined;
  /**
   * The plot has a time axis, so it mirrors in right-to-left (the svg reads right to left and the
   * horizontal arrow keys follow). Default false: the plot reads left to right in both directions.
   */
  timeAxis?: boolean | undefined;
  height: number;
  /** Plot width → SVG contents, given the active index. */
  renderPlot: (width: number, active: number | null) => ReactNode;
  /** Active index → tooltip content and anchor (CSS px inside the plot). */
  tooltipFor: (
    index: number,
    width: number,
  ) => { content: ChartTooltipContent; x: number; y: number } | null;
  /** Pointer x/y inside the plot → index (null = nothing under the pointer). */
  indexAt: (x: number, y: number, width: number) => number | null;
  legend?: LegendItem[] | undefined;
  /** Click on a datum, or Enter/Space at the keyboard cursor (CCR-10). */
  onActivate?: ((index: number) => void) | undefined;
  /** Show the data table visibly (it is always available to assistive tech). */
  showTable?: boolean | undefined;
  /** Heading level of the title. Default 3 (charts sit in cards under a screen title). */
  headingLevel?: 2 | 3 | 4 | undefined;
  /**
   * `tile` (default): the title of a chart tile. `caption`: a quiet `ui` label, for a chart that
   * sits inside another tile's content (Today's hero, §5.1). Either way it is the heading.
   */
  titleStyle?: ChartTitleStyle | undefined;
  /** A small control at the end of the title's row; it wraps below a title that needs the room. */
  titleAction?: ReactNode | undefined;
  className?: string | undefined;
}

export type ChartTitleStyle = "tile" | "caption";

const CHART_TITLE: Readonly<Record<ChartTitleStyle, string>> = {
  tile: "text-tile-title font-semibold text-label",
  caption: "text-ui text-label-2",
};

export function ChartFrame({
  title,
  summary,
  table,
  messages,
  count,
  steps,
  timeAxis,
  height,
  renderPlot,
  tooltipFor,
  indexAt,
  legend,
  onActivate,
  showTable,
  headingLevel = 3,
  titleStyle = "tile",
  titleAction,
  className,
}: ChartFrameProps) {
  const id = useId();
  const { ref, width, drawn } = useChartSize();
  const mirrored = useMirror(timeAxis);
  const { active, setActive, onKeyDown } = useChartCursor(count, steps, timeAxis);
  const tip = active === null ? null : tooltipFor(active, width);
  const isolate = (text: ReactNode) => (mirrored ? <bdi>{text}</bdi> : text);
  const Heading = `h${String(headingLevel)}` as "h3";

  const heading = (
    <Heading id={`${id}-title`} className={CHART_TITLE[titleStyle]}>
      {title}
    </Heading>
  );

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setActive(indexAt(e.clientX - box.left, e.clientY - box.top, width));
  };

  // Tooltip flips to stay inside the plot near the edges.
  const align =
    tip === null
      ? ""
      : tip.x < width * 0.2
        ? "translate-x-0"
        : tip.x > width * 0.8
          ? "-translate-x-full"
          : "-translate-x-1/2";

  return (
    <figure
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-summary`}
      className={cx("flex min-w-0 flex-col gap-2", className)}
    >
      {titleAction === undefined ? (
        heading
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {heading}
          {/* Pulled in by 4 px, so the control adds no height and the title keeps its place. */}
          <div className="-my-1">{titleAction}</div>
        </div>
      )}
      <p id={`${id}-summary`} className="sr-only">
        {summary}
      </p>
      {legend && legend.length > 0 && <Legend items={legend} />}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- APG-style
          focusable chart: one tab stop, arrow keys move a cursor (announced via the live region). */}
      <div
        ref={ref}
        role="group"
        aria-roledescription={messages.roleDescription}
        aria-label={title}
        aria-describedby={`${id}-hint`}
        tabIndex={count > 0 ? 0 : -1}
        onKeyDown={(e) => {
          if (onActivate && active !== null && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            onActivate(active);
            return;
          }
          onKeyDown(e);
        }}
        onClick={(e) => {
          if (!onActivate) return;
          const box = e.currentTarget.getBoundingClientRect();
          const index = indexAt(e.clientX - box.left, e.clientY - box.top, width);
          if (index !== null) onActivate(index);
        }}
        onPointerMove={onPointerMove}
        onPointerLeave={() => {
          setActive(null);
        }}
        onBlur={() => {
          setActive(null);
        }}
        className="relative w-full rounded-xs"
        style={{ height }}
      >
        <svg
          aria-hidden
          width={width}
          height={height}
          viewBox={`0 0 ${String(width)} ${String(height)}`}
          // One source of direction (A-RTL-CHARTS): the same value that mirrors the geometry sets
          // the svg's `direction`, which is what `text-anchor` start/end follow. A chart that does
          // not mirror reads left to right even in a right-to-left document.
          style={{ direction: mirrored ? "rtl" : "ltr" }}
          className="block overflow-visible"
        >
          {drawn && renderPlot(width, active)}
        </svg>
        {tip && (
          <div
            aria-hidden
            data-testid="chart-tooltip"
            className={cx(
              "pointer-events-none absolute z-10 flex -translate-y-full animate-fade-in flex-col gap-0.5 whitespace-nowrap rounded-sm bg-elevated px-2 py-1 text-ui text-label shadow-popover",
              align,
            )}
            style={{ left: tip.x, top: Math.max(0, tip.y - TOOLTIP_GAP) }}
          >
            {/* <bdi> in a mirrored plot only: each run keeps its own order in a right-to-left page
                ("28d+", "10–20"); a left-to-right tooltip stays exactly as before a4. */}
            <span className="font-semibold">{isolate(tip.content.title)}</span>
            {tip.content.rows.map((r) => (
              <span key={r.label} className="flex flex-col">
                <span className="flex items-center gap-1.5">
                  {r.color && (
                    <span aria-hidden className={cx("size-2 rounded-full", CHART_BG[r.color])} />
                  )}
                  <span className="text-label-2">{isolate(r.label)}</span>
                  <span className="ms-auto ps-2 tabular-nums">{isolate(r.value)}</span>
                </span>
                {r.hint && <span className="text-label-3">{isolate(r.hint)}</span>}
              </span>
            ))}
          </div>
        )}
      </div>
      <p id={`${id}-hint`} className="sr-only">
        {messages.keyboardHint}
      </p>
      <div role="status" aria-live="polite" className="sr-only">
        {/* null, not "": some renderers keep an empty text node for an empty string. */}
        {tip ? tooltipText(tip.content) : null}
      </div>
      {/* sr-only on the wrapper: a table ignores height and would stretch the page. */}
      <div className={showTable ? "overflow-x-auto" : "sr-only"}>
        <table className="w-full text-ui text-label tabular-nums">
          <caption className="sr-only">{title}</caption>
          <thead>
            <tr>
              {table.columns.map((c, i) => (
                <th
                  key={c}
                  scope="col"
                  className={cx(
                    "py-1 font-semibold text-label-2",
                    i === 0 ? "text-start" : "text-end",
                  )}
                >
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(drawn ? table.rows : []).map((r) => (
              <tr key={r.key} className="border-t border-separator">
                {r.cells.map((cell, i) =>
                  i === 0 ? (
                    <th key={i} scope="row" className="py-1 text-start font-normal">
                      {cell}
                    </th>
                  ) : (
                    <td key={i} className="py-1 text-end">
                      {cell}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
