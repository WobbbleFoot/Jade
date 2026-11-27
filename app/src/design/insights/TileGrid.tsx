/**
 * TileGrid (P18.04, plan §8.3): the card map as ONE composite widget (`role="grid"`).
 *
 * - Roving tabindex: one tab stop; arrows move one tile, Home/End jump to the first/last tile,
 *   PageUp/PageDown move one visible page, Enter/Space (or a click) opens the tile.
 * - Virtualised by rows: tiles are chunked into rows of `columns` and the rows go through the
 *   one-dimensional `useVirtualRows` (design/primitives/virtual.ts). The column count follows
 *   the container width (ResizeObserver) and the token sizes, measured from CSS.
 * - Every tile has an accessible name "{state}, right {N}, wrong {M}" (messages.ts).
 *
 *   <TileGrid label="Card map" count={cards.length} getTile={(i) => cards[i]} onOpen={open} />
 *
 * `getTile` may return undefined for a tile whose data has not arrived (a placeholder tile).
 * The grid fills the width and needs a height: `className` replaces the default `h-96` (give it
 * an `h-*`, plus any surface classes).
 */
import { type KeyboardEvent, type RefObject, useEffect, useRef, useState } from "react";
import { cx } from "../primitives/cx";
import { useControllableState } from "../primitives/useControllableState";
import { useVirtualRows } from "../primitives/virtual";
import { InsightsTile } from "./InsightsTile";
import {
  INSIGHTS_MESSAGES,
  type InsightsMessages,
  type TileInactive,
  type TileState,
} from "./messages";
import {
  columnsFor,
  isGridKey,
  type MapTheme,
  moveIndex,
  rowCells,
  rowCountFor,
} from "./tile-logic";

export interface TileData {
  state: TileState;
  right: number;
  wrong: number;
  inactive?: TileInactive | null | undefined;
}

export interface TileGridProps {
  /** Accessible name of the grid ("Card map"), already translated. */
  label: string;
  count: number;
  /** Tile data by index; undefined renders a placeholder. */
  getTile: (index: number) => TileData | undefined;
  theme?: MapTheme | undefined;
  /** Enter, Space or click on a tile. */
  onOpen?: ((index: number) => void) | undefined;
  /** Index of the tile that owns the tab stop (controlled / uncontrolled). */
  activeIndex?: number | undefined;
  defaultActiveIndex?: number | undefined;
  onActiveIndexChange?: ((index: number) => void) | undefined;
  /** Fixed column count (tests, fixed layouts); default follows the container width. */
  columns?: number | undefined;
  messages?: Partial<InsightsMessages> | undefined;
  className?: string | undefined;
}

export const TILE_GRID_SCROLLER = "relative overflow-y-auto rounded-lg p-2";
/** Height when the caller gives none (`className` must set its own `h-*`: classes do not override). */
export const TILE_GRID_HEIGHT = "h-96";
/** Sizes used before the first measurement (and in jsdom, which has no layout). */
export const FALLBACK_TILE_PX = 24;
export const FALLBACK_GAP_PX = 4;
export const FALLBACK_WIDTH_PX = 320;
/** Rows assumed per page before the viewport is measured. */
const FALLBACK_PAGE_ROWS = 6;

interface Metrics {
  width: number;
  tile: number;
  gap: number;
}

/** Container width and the token-derived tile size and gap, in px, following resizes. */
function useGridMetrics(
  contentRef: RefObject<HTMLDivElement | null>,
  tileProbe: RefObject<HTMLSpanElement | null>,
  gapProbe: RefObject<HTMLSpanElement | null>,
): Metrics {
  const [metrics, setMetrics] = useState<Metrics>({
    width: FALLBACK_WIDTH_PX,
    tile: FALLBACK_TILE_PX,
    gap: FALLBACK_GAP_PX,
  });
  useEffect(() => {
    const element = contentRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const width = element.clientWidth;
      const tile = tileProbe.current?.offsetWidth ?? 0;
      const gap = gapProbe.current?.offsetWidth ?? 0;
      if (width <= 0 || tile <= 0) return;
      setMetrics((previous) =>
        previous.width === width && previous.tile === tile && previous.gap === gap
          ? previous
          : { width, tile, gap },
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [contentRef, tileProbe, gapProbe]);
  return metrics;
}

export function TileGrid({
  label,
  count,
  getTile,
  theme = "lastAnswer",
  onOpen,
  activeIndex,
  defaultActiveIndex = 0,
  onActiveIndexChange,
  columns: fixedColumns,
  messages,
  className,
}: TileGridProps) {
  const copy: InsightsMessages = { ...INSIGHTS_MESSAGES, ...messages };
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const tileProbe = useRef<HTMLSpanElement>(null);
  const gapProbe = useRef<HTMLSpanElement>(null);
  const pendingFocus = useRef<number | null>(null);

  const metrics = useGridMetrics(contentRef, tileProbe, gapProbe);
  const columns = Math.max(1, fixedColumns ?? columnsFor(metrics.width, metrics.tile, metrics.gap));
  const rowHeight = metrics.tile + metrics.gap;
  const rows = rowCountFor(count, columns);

  const [rawActive, setActive] = useControllableState(
    activeIndex,
    defaultActiveIndex,
    onActiveIndexChange,
  );
  const active = Math.min(Math.max(rawActive, 0), Math.max(0, count - 1));
  const activeRow = Math.floor(active / columns);

  const virtual = useVirtualRows({ count: rows, rowHeight, scrollRef, overscan: 2 });
  const activeRendered = activeRow >= virtual.range.start && activeRow < virtual.range.end;

  // Move DOM focus to a tile once it is rendered (after a keyboard move scrolled it in).
  useEffect(() => {
    const index = pendingFocus.current;
    if (index === null) return;
    const cell = contentRef.current?.querySelector<HTMLElement>(
      `[data-tile-index="${String(index)}"]`,
    );
    if (cell) {
      pendingFocus.current = null;
      cell.focus();
    }
  });

  const goTo = (index: number) => {
    setActive(index);
    pendingFocus.current = index;
    virtual.scrollToIndex(Math.floor(index / columns));
  };

  const pageRows = (): number => {
    const height = scrollRef.current?.clientHeight ?? 0;
    return height > 0 ? Math.max(1, Math.floor(height / rowHeight)) : FALLBACK_PAGE_ROWS;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (isGridKey(event.key)) {
      event.preventDefault();
      const next = moveIndex(event.key, active, { count, columns, pageRows: pageRows() });
      if (next !== active) goTo(next);
      else pendingFocus.current = active;
      return;
    }
    if ((event.key === "Enter" || event.key === " ") && count > 0) {
      event.preventDefault();
      onOpen?.(active);
    }
  };

  const rowIndexes = Array.from(
    { length: Math.max(0, virtual.range.end - virtual.range.start) },
    (_, i) => virtual.range.start + i,
  );

  return (
    <div
      ref={scrollRef}
      role="grid"
      aria-label={label}
      aria-rowcount={rows}
      aria-colcount={columns}
      // When the active tile is scrolled out of the rendered rows, the grid itself takes the tab
      // stop and hands focus to that tile (scrolling it back in).
      tabIndex={activeRendered || count === 0 ? -1 : 0}
      onFocus={(event) => {
        if (event.target === event.currentTarget && count > 0) goTo(active);
      }}
      onKeyDown={onKeyDown}
      className={cx(TILE_GRID_SCROLLER, className ?? TILE_GRID_HEIGHT)}
    >
      <div
        ref={contentRef}
        role="rowgroup"
        className="relative"
        style={{ height: virtual.totalHeight }}
      >
        <span
          ref={tileProbe}
          aria-hidden="true"
          className="pointer-events-none invisible absolute h-0 w-(--insights-tile-size)"
        />
        <span
          ref={gapProbe}
          aria-hidden="true"
          className="pointer-events-none invisible absolute h-0 w-(--insights-tile-gap)"
        />
        <div role="presentation" className="absolute inset-x-0" style={{ top: virtual.offset }}>
          {rowIndexes.map((row) => {
            const cells = rowCells(row, columns, count);
            return (
              <div
                key={row}
                role="row"
                aria-rowindex={row + 1}
                className="flex gap-(--insights-tile-gap)"
                style={{ height: rowHeight }}
              >
                {Array.from({ length: cells.end - cells.start }, (_, i) => {
                  const index = cells.start + i;
                  const tile = getTile(index);
                  return (
                    <InsightsTile
                      key={index}
                      state={tile?.state ?? "unseen"}
                      right={tile?.right ?? 0}
                      wrong={tile?.wrong ?? 0}
                      inactive={tile?.inactive}
                      theme={theme}
                      messages={copy}
                      name={tile ? undefined : copy.loading}
                      aria-colindex={i + 1}
                      aria-busy={tile ? undefined : true}
                      data-tile-index={index}
                      tabIndex={index === active ? 0 : -1}
                      onClick={() => {
                        setActive(index);
                        onOpen?.(index);
                      }}
                    />
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
