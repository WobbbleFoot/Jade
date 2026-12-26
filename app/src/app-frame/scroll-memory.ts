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
 *
 * Leaving the screen before its restore reached the offset (the rows hadn't come, or Back again
 * before the restore even ran) keeps the saved offset: the clamped position is where the content
 * stopped, not where the user was. Only a scroll is the user's: once the scroller has moved from
 * where the restore left it (the top, if the restore never placed it), the real position is saved.
 * A key or a click that doesn't scroll (Back from the page) keeps the saved offset.
 *
 * The restore may run on a screen already painted (its data came after the transition's short
 * wait; `after` waits within the hold). From the screen change's commit (the save) to the restore,
 * the page is watched: if the user took over the new screen in that time (the same input, or a
 * scroll of its scroller, which moved it from where it mounted), the restore does nothing.
 *
 * Each write of the offset dispatches `SCROLL_RESTORED` on the scroller, synchronously: the
 * below-the-fold reveal (design/reveal.ts) listens and shows a marked tile the jump left across
 * the fold in its static look at once, never half-faded at rest. An event, not an import, so the
 * reveal stays out of the startup chunk.
 */

/** Dispatched on a screen scroller right after a restore writes its offset. */
export const SCROLL_RESTORED = "jade:scroll-restored";

/** How long a restore keeps waiting for the content to reach the saved offset. */
export const RESTORE_CAP_MS = 3000;

/** A screen's own scroller (`useScrolledUnder` reads it too). */
export const SCREEN_SCROLLER = "[data-screen-scroller]";
/** Input that means the user has taken over the page's position. */
const USER_INPUT = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
/** What shows the user took over a screen before its restore: that input, or a scroll. */
const TAKE_OVER = [...USER_INPUT, "scroll"] as const;

interface Saved {
  /** The scroller's `data-screen-scroller` value. */
  name: string;
  top: number;
  /** Where the last restore of this position left a scroller (set by `follow`). */
  placed?: { scroller: HTMLElement; top: number } | undefined;
}

/** Where a scroller was when it was looked at. */
export interface ScrollSeen {
  scroller: HTMLElement;
  top: number;
}

export interface ScrollMemory {
  /**
   * At a screen change's commit: saves the page's scroller position under `entry`, ends a restore
   * still in progress, and watches the page until the next restore for the user taking over.
   * `seen` is the position `look` read just before; without it, it is read here.
   */
  save: (entry: number, page: HTMLElement | null, seen?: ScrollSeen | null) => void;
  /**
   * Reads the page's scroller position for a `save` moments later. A transition makes the whole old
   * page's layout stale, and reading it after that lays all of it out again just before it goes
   * (Statistics: over 100 ms, with painting paused).
   */
  look: (page: HTMLElement | null) => ScrollSeen | null;
  /**
   * Brings the page's scroller back to `entry`'s saved position, if it has one, unless the user
   * took over the page since the last save.
   */
  restore: (entry: number, page: HTMLElement) => void;
  /** Ends a restore still in progress, and the watch. */
  cancel: () => void;
}

const screenScroller = (page: HTMLElement) => page.querySelector<HTMLElement>(SCREEN_SCROLLER);
const nameOf = (scroller: HTMLElement) => scroller.dataset["screenScroller"] ?? "";

const look = (page: HTMLElement | null): ScrollSeen | null => {
  const scroller = page ? screenScroller(page) : null;
  return scroller && { scroller, top: scroller.scrollTop };
};

/**
 * True while `scroller` shows `position` unmoved by the user: the same scroller name, still where
 * the restore left it, or at the top if the restore hasn't placed this scroller (not run yet).
 */
function untouched(position: Saved, { scroller, top }: ScrollSeen): boolean {
  if (nameOf(scroller) !== position.name) return false;
  const left = position.placed?.scroller === scroller ? position.placed.top : 0;
  return Math.abs(top - left) < 1;
}

/**
 * Watches `page` from a commit: `taken` once the user takes over the screen coming in (input, or a
 * scroll of a screen scroller other than `left`, the one the commit saved from).
 */
function watchTakeOver(page: HTMLElement, left: HTMLElement | null) {
  const watch = { taken: false, stop };
  function seen(event: Event) {
    // Only the incoming screen's scroller counts: not the one left, nor one inside a screen.
    const { target } = event;
    if (event.type === "scroll") {
      if (target === left || !(target instanceof Element) || !target.matches(SCREEN_SCROLLER))
        return;
    }
    watch.taken = true;
    stop();
  }
  function stop() {
    for (const type of TAKE_OVER) page.removeEventListener(type, seen, { capture: true });
  }
  for (const type of TAKE_OVER) page.addEventListener(type, seen, { capture: true, passive: true });
  return watch;
}

/** Keeps the positions of the last `limit` entries saved. */
export function createScrollMemory(limit: number, capMs = RESTORE_CAP_MS): ScrollMemory {
  const saved = new Map<number, Saved>();
  let stop: (() => void) | null = null;
  let watch: ReturnType<typeof watchTakeOver> | null = null;
  const cancel = () => {
    stop?.();
    stop = null;
    watch?.stop();
    watch = null;
  };
  return {
    cancel,
    look,
    save: (entry, page, seen) => {
      cancel();
      const scroller = page ? screenScroller(page) : null;
      if (page) watch = watchTakeOver(page, scroller);
      if (!scroller) return;
      const now = seen?.scroller === scroller ? seen : { scroller, top: scroller.scrollTop };
      const previous = saved.get(entry);
      saved.delete(entry);
      // A restore the user didn't take over keeps its target (see the header).
      saved.set(
        entry,
        previous && untouched(previous, now)
          ? { name: previous.name, top: previous.top }
          : { name: nameOf(scroller), top: now.top },
      );
      // A Map iterates in insertion order: the first key is the least recently saved.
      for (const old of saved.keys()) {
        if (saved.size <= limit) break;
        saved.delete(old);
      }
    },
    restore: (entry, page) => {
      const taken = watch?.taken ?? false;
      cancel();
      const position = saved.get(entry);
      if (position && !taken) stop = follow(page, position, capMs);
    },
  };
}

/** Scrolls to `top` now, or as soon as the content allows; returns how to stop waiting. */
function follow(page: HTMLElement, position: Saved, capMs: number): (() => void) | null {
  const { name, top } = position;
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
    current.dispatchEvent(new Event(SCROLL_RESTORED));
    placed = current.scrollTop;
    position.placed = { scroller: current, top: placed };
    return Math.abs(placed - top) < 1;
  }
  if (tryOnce()) {
    sizes?.disconnect();
    return null;
  }

  const content = new MutationObserver((records) => {
    // A row added later can grow later (an image, a reflow) with no DOM change: watch its size.
    for (const record of records)
      if (record.target === scroller)
        for (const node of record.addedNodes) if (node instanceof Element) sizes?.observe(node);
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
