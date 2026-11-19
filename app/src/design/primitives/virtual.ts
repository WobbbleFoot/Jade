/**
 * Fixed-row-height windowing (DESIGN_SYSTEM §5.5: 200k rows at 60 fps). This is the
 * virtualisation seam: `useVirtualRows` exposes the essentials of TanStack Virtual (visible range,
 * total size, scrollToIndex), so it can be swapped for it later without touching callers.
 */
import { type RefObject, useEffect, useState } from "react";

export interface VirtualRange {
  /** First rendered index (inclusive). */
  start: number;
  /** Last rendered index (exclusive). */
  end: number;
}

/** Rows rendered above and below the viewport. */
export const DEFAULT_OVERSCAN = 8;
/** Viewport assumed while the scroller has no layout yet (first paint, jsdom). */
export const FALLBACK_VIEWPORT_ROWS = 20;

export function visibleRange(
  scrollTop: number,
  viewportHeight: number,
  rowHeight: number,
  count: number,
  overscan: number = DEFAULT_OVERSCAN,
): VirtualRange {
  if (count <= 0 || rowHeight <= 0) return { start: 0, end: 0 };
  const height = viewportHeight > 0 ? viewportHeight : rowHeight * FALLBACK_VIEWPORT_ROWS;
  const top = Math.max(0, scrollTop);
  const first = Math.floor(top / rowHeight);
  const last = Math.ceil((top + height) / rowHeight);
  return {
    start: Math.max(0, Math.min(count, first - overscan)),
    end: Math.min(count, last + overscan),
  };
}

/**
 * The scrollTop that brings row `index` fully into view, or null when it already is. `inset` is
 * the height a sticky header covers at the top of the scroller.
 */
export function scrollTopFor(
  index: number,
  rowHeight: number,
  scrollTop: number,
  viewportHeight: number,
  inset = 0,
): number | null {
  const top = index * rowHeight;
  const bottom = top + rowHeight;
  if (top < scrollTop) return top;
  const visible = viewportHeight - inset;
  if (visible > 0 && bottom > scrollTop + visible) return bottom - visible;
  return null;
}

export interface VirtualRowsOptions {
  count: number;
  rowHeight: number;
  scrollRef: RefObject<HTMLElement | null>;
  overscan?: number | undefined;
  /** Height of a sticky header inside the scroller (not part of the visible rows area). */
  inset?: number | undefined;
}

export interface VirtualRows {
  range: VirtualRange;
  totalHeight: number;
  /** Offset of the first rendered row from the top of the rows area. */
  offset: number;
  scrollToIndex: (index: number) => void;
}

export function useVirtualRows({
  count,
  rowHeight,
  scrollRef,
  overscan = DEFAULT_OVERSCAN,
  inset = 0,
}: VirtualRowsOptions): VirtualRows {
  const [viewport, setViewport] = useState({ scrollTop: 0, height: 0 });

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const update = () => {
      const scrollTop = element.scrollTop;
      const height = element.clientHeight;
      setViewport((previous) =>
        previous.scrollTop === scrollTop && previous.height === height
          ? previous
          : { scrollTop, height },
      );
    };
    element.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(element);
    return () => {
      element.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, [scrollRef]);

  const range = visibleRange(
    viewport.scrollTop,
    viewport.height - inset,
    rowHeight,
    count,
    overscan,
  );
  return {
    range,
    totalHeight: count * rowHeight,
    offset: range.start * rowHeight,
    scrollToIndex: (index) => {
      const element = scrollRef.current;
      if (!element) return;
      const target = scrollTopFor(index, rowHeight, element.scrollTop, element.clientHeight, inset);
      if (target !== null) element.scrollTop = target;
    },
  };
}
