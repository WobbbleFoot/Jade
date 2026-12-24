/**
 * Which rows of a long tree are drawn (PERF-START): those in view and a few around them. 500 decks
 * with their buttons and menus took over a second to draw, and as long to lay out.
 *
 * For lists whose rows all have the height `--row-list`; the caller fills the rest with spacers of
 * that height, so the scroll bar, a restored scroll position and the rows' places are right from
 * the first frame.
 */
import { type RefObject, useLayoutEffect, useState } from "react";
import { flushSync } from "react-dom";

/** A tree with at most this many rows is drawn whole. */
export const WINDOW_FROM = 100;
/** Drawn before anything was measured; a taller window gets the rest before it is painted. */
export const FIRST_ROWS = 24;
/** Drawn beyond each edge, so an arrow key or a short scroll finds its row there. */
const AROUND = 8;
/** A new range is drawn once fewer than this many rows are left beyond an edge. */
const SPARE = 4;

export interface RowRange {
  /** The first row drawn. */
  start: number;
  /** The first one after them that isn't. */
  end: number;
}

const FIRST: RowRange = { start: 0, end: FIRST_ROWS };

function scrollerOf(tree: Element): Element {
  for (let el = tree.parentElement; el; el = el.parentElement)
    if (/auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
  return document.documentElement;
}

/** The range to draw now: `current` while it still covers the view. */
export function nextRange(
  current: RowRange,
  count: number,
  view: { top: number; bottom: number; rowHeight: number },
): RowRange {
  // No layout (a test's page): nothing can be measured, so nothing is left out.
  if (view.rowHeight <= 0)
    return current.start === 0 && current.end >= count ? current : { start: 0, end: count };
  const clamp = (row: number) => Math.min(count, Math.max(0, row));
  const first = Math.floor(view.top / view.rowHeight);
  const last = Math.ceil(view.bottom / view.rowHeight);
  if (clamp(first - SPARE) >= current.start && clamp(last + SPARE) <= current.end) return current;
  return { start: clamp(first - AROUND), end: clamp(last + AROUND) };
}

/** The rows of `tree` to draw, or null for all of them (`on` false). */
export function useRowWindow(
  tree: RefObject<HTMLElement | null>,
  count: number,
  on: boolean,
): RowRange | null {
  const [range, setRange] = useState(FIRST);
  useLayoutEffect(() => {
    const el = tree.current;
    if (!on || !el) return;
    const scroller = scrollerOf(el);
    const measure = () => {
      const port = scroller.getBoundingClientRect();
      const { top } = el.getBoundingClientRect();
      const rowHeight =
        el.querySelector<HTMLElement>('[role="treeitem"]')?.getBoundingClientRect().height ?? 0;
      setRange((current) =>
        nextRange(current, count, { top: port.top - top, bottom: port.bottom - top, rowHeight }),
      );
    };
    measure();
    // Scroll events come right before the frame is drawn: the rows must be in that frame.
    const onScroll = () => {
      flushSync(measure);
    };
    const target = scroller === document.documentElement ? window : scroller;
    target.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      target.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", measure);
    };
  }, [tree, count, on]);
  return on ? range : null;
}
