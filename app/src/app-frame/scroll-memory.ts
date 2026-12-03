/**
 * Scroll memory for screen changes (DESIGN_SYSTEM §2.5 "Screen change", Scroll): Back and Forward
 * bring a screen back to where it was left, kept per history entry.
 *
 * A screen's own scroller carries `data-screen-scroller`; the value names it when the screen has
 * one per tab (Settings, Notetypes) and is empty when it has one. A position is saved with that
 * name and restored only into a scroller of the same name, so a tab never gets another tab's
 * offset (a screen comes Back on its first tab).
 *
 * The screen is ready before all its content is (data still loading), so the saved offset may not
 * be reachable yet. The restore keeps trying as the page's content changes or the scroller
 * resizes, and stops once the offset is reached, once the user takes over (wheel, touch, a key or
 * a pointer press in the page, or a scroll this code didn't cause), on the next save or restore
 * (the next screen change), or after `RESTORE_CAP_MS`.
 */

/** How long a restore keeps waiting for the content to reach the saved offset. */
export const RESTORE_CAP_MS = 3000;

const SCROLLER = "[data-screen-scroller]";
/** Input that means the user has taken over the page's position. */
const USER_INPUT = ["wheel", "touchstart", "keydown", "pointerdown"] as const;

interface Saved {
  /** The scroller's `data-screen-scroller` value. */
  name: string;
  top: number;
}

export interface ScrollMemory {
  /** Saves the page's scroller position under `entry`; ends a restore still in progress. */
  save: (entry: number, page: HTMLElement | null) => void;
  /** Brings the page's scroller back to `entry`'s saved position, if it has one. */
  restore: (entry: number, page: HTMLElement) => void;
  /** Ends a restore still in progress. */
  cancel: () => void;
}

const screenScroller = (page: HTMLElement) => page.querySelector<HTMLElement>(SCROLLER);
const nameOf = (scroller: HTMLElement) => scroller.dataset["screenScroller"] ?? "";

/** Keeps the positions of the last `limit` entries saved. */
export function createScrollMemory(limit: number, capMs = RESTORE_CAP_MS): ScrollMemory {
  const saved = new Map<number, Saved>();
  let stop: (() => void) | null = null;
  const cancel = () => {
    stop?.();
    stop = null;
  };
  return {
    cancel,
    save: (entry, page) => {
      cancel();
      const scroller = page ? screenScroller(page) : null;
      if (!scroller) return;
      saved.delete(entry);
      saved.set(entry, { name: nameOf(scroller), top: scroller.scrollTop });
      // A Map iterates in insertion order: the first key is the least recently saved.
      for (const old of saved.keys()) {
        if (saved.size <= limit) break;
        saved.delete(old);
      }
    },
    restore: (entry, page) => {
      cancel();
      const position = saved.get(entry);
      if (position) stop = follow(page, position, capMs);
    },
  };
}

/** Scrolls to `top` now, or as soon as the content allows; returns how to stop waiting. */
function follow(page: HTMLElement, { name, top }: Saved, capMs: number): (() => void) | null {
  let scroller: HTMLElement | null = null;
  /** Where this code last left the scroller: a scroll elsewhere is the user's. */
  let placed: number | null = null;
  let finished = false;
  const sizes =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(() => {
          attempt();
        });

  /** True once the scroller is at the saved offset. */
  function tryOnce(): boolean {
    const current = screenScroller(page);
    if (!current || nameOf(current) !== name) return false;
    if (current !== scroller) {
      scroller = current;
      sizes?.disconnect();
      sizes?.observe(current);
      for (const child of current.children) sizes?.observe(child);
    }
    // The browser clamps the offset to what the content allows: short content lands short.
    current.scrollTop = top;
    placed = current.scrollTop;
    return Math.abs(placed - top) < 1;
  }
  if (tryOnce()) {
    sizes?.disconnect();
    return null;
  }

  const content = new MutationObserver(() => {
    attempt();
  });
  const onScroll = (event: Event) => {
    if (event.target !== scroller || !scroller || placed === null) return;
    if (Math.abs(scroller.scrollTop - placed) >= 1) done();
  };
  const timer = setTimeout(done, capMs);
  function done() {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    content.disconnect();
    sizes?.disconnect();
    page.removeEventListener("scroll", onScroll, { capture: true });
    for (const type of USER_INPUT) page.removeEventListener(type, done, { capture: true });
  }
  function attempt() {
    if (!finished && tryOnce()) done();
  }
  content.observe(page, { childList: true, subtree: true, characterData: true });
  page.addEventListener("scroll", onScroll, { capture: true, passive: true });
  for (const type of USER_INPUT)
    page.addEventListener(type, done, { capture: true, passive: true });
  return done;
}
