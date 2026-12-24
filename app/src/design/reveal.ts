/**
 * The below-the-fold reveal's mark (DESIGN_SYSTEM §2.5 "Scroll"; CSS in theme.css): a ref
 * callback that gives a tile `data-reveal` only when it is first drawn wholly below its screen's
 * fold. A tile in view, or cut by the fold, is never marked: it shows its static look from its
 * first frame, and is never read half-faded at rest.
 *
 *   <Tile ref={revealBelowFold}>…</Tile>
 *
 * Decided once, when the element is attached (before its first paint): a later scroll, resize or
 * data refresh never adds the mark. Module-level, so React keeps the same callback and never calls
 * it again on a re-render.
 *
 * The reveal runs once (AW-MOTION-c m5). One IntersectionObserver per screen scroller drops the
 * mark when the reveal is done (`REVEAL_DONE_AT`, theme.css `entry 40%`): the animation's end frame
 * is the static look, so no pixel changes, the tile never replays on a later entry, and it carries
 * no animation (nor its layer) after. A scroll restore or a resize can leave a marked tile across
 * the fold at rest, half-faded: `settleReveals` unmarks those at once (on scroll-memory's
 * `SCROLL_RESTORED` event after a restore; a ResizeObserver on the scroller). Without the observers, the mark stays (the view
 * timeline alone, as before).
 */

import { SCROLL_RESTORED } from "../app-frame/scroll-memory";

/** The y offset that `translate` and `transform` give an element (px; 0 for none). */
function drawnOffsetY(style: CSSStyleDeclaration): number {
  let y = 0;
  // Computed `translate`: "none", "Xpx" or "Xpx Ypx[ Zpx]".
  const translate = style.getPropertyValue("translate").split(" ");
  if (translate.length >= 2) y += Number.parseFloat(translate[1] ?? "0") || 0;
  // Computed `transform`: "none", "matrix(a, b, c, d, e, f)" or "matrix3d(… 16 values)".
  const matrix = /^matrix(3d)?\(([^)]*)\)$/.exec(style.getPropertyValue("transform"));
  if (matrix) {
    const values = (matrix[2] ?? "").split(",");
    y += Number.parseFloat(values[matrix[1] ? 13 : 5] ?? "0") || 0;
  }
  return y;
}

/**
 * Whether `el`, at its place in the layout, starts wholly below its screen scroller's fold. The
 * moves drawn on it and its ancestors (the entrance's rise on the list) are taken out, so a tile
 * peeking into view is not pushed below the fold by the rise. False outside a screen scroller
 * (the gallery) and when the scroller is not laid out.
 */
export function startsBelowFold(el: Element): boolean {
  const scroller = el.closest("[data-screen-scroller]");
  if (!scroller) return false;
  const frame = scroller.getBoundingClientRect();
  if (frame.height <= 0) return false;
  return placedTop(el, scroller) >= frame.bottom;
}

/** `el`'s top in the viewport at its place in the layout (the drawn moves taken out). */
function placedTop(el: Element, scroller: Element): number {
  let drawn = 0;
  for (let node: Element | null = el; node && node !== scroller; node = node.parentElement) {
    drawn += drawnOffsetY(getComputedStyle(node));
  }
  return el.getBoundingClientRect().top - drawn;
}

/**
 * Ref callback: marks a chart's tile that is first drawn wholly below the fold. Its bars don't grow
 * (theme.css): nobody would see it, and hundreds of them took the frames of what is in view
 * (PERF-START). The mark stays, as bars would grow when it went.
 */
export function stillBelowFold(el: Element | null): void {
  if (el && startsBelowFold(el)) el.setAttribute("data-below-fold", "");
}

/** The share of the tile (or of the screen, for a taller tile) in view when the reveal is done. */
export const REVEAL_DONE_AT = 0.4;

/** A screen scroller's watch over its marked tiles. */
interface Watch {
  scroller: Element;
  tiles: Set<Element>;
  entries: IntersectionObserver;
  sizes: ResizeObserver | null;
  restored: () => void;
}
const watches = new WeakMap<Element, Watch>();
const watchOf = new WeakMap<Element, Watch>();
/** Tiles whose reveal is done: never marked again. */
const done = new WeakSet<Element>();

function watch(scroller: Element): Watch {
  const known = watches.get(scroller);
  if (known) return known;
  const entries = new IntersectionObserver(
    (records) => {
      for (const {
        target,
        isIntersecting,
        intersectionRect,
        boundingClientRect,
        rootBounds,
      } of records) {
        // `entry 40%`: 40% of the tile in view, or of the screen when the tile is taller.
        const end = Math.min(boundingClientRect.height, rootBounds?.height ?? Infinity);
        if (isIntersecting && intersectionRect.height >= REVEAL_DONE_AT * end - 0.5) settle(target);
      }
    },
    // Several steps up to the end, so a tile taller than the screen (a lower ratio) is seen too.
    { root: scroller, threshold: [0.1, 0.2, 0.3, REVEAL_DONE_AT] },
  );
  const sizes =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(() => {
          settleReveals(scroller);
        });
  sizes?.observe(scroller);
  const restored = () => {
    settleReveals(scroller);
  };
  scroller.addEventListener(SCROLL_RESTORED, restored);
  const created: Watch = { scroller, tiles: new Set(), entries, sizes, restored };
  watches.set(scroller, created);
  return created;
}

/** Stops watching `el`; the scroller's last tile ends its watch. */
function forget(el: Element): void {
  const owner = watchOf.get(el);
  if (!owner) return;
  watchOf.delete(el);
  owner.tiles.delete(el);
  owner.entries.unobserve(el);
  if (owner.tiles.size > 0) return;
  owner.entries.disconnect();
  owner.sizes?.disconnect();
  owner.scroller.removeEventListener(SCROLL_RESTORED, owner.restored);
  watches.delete(owner.scroller);
}

/** The reveal is done: drop the mark (its end frame is the static look) for good. */
function settle(el: Element): void {
  done.add(el);
  el.removeAttribute("data-reveal");
  forget(el);
}

/**
 * Unmarks every marked tile of `scroller` that shows now (any part inside its box), so a jump (a
 * scroll restore, a resize) never leaves one at rest half-faded. A tile wholly out keeps its mark.
 */
export function settleReveals(scroller: Element): void {
  const owner = watches.get(scroller);
  if (!owner) return;
  const frame = scroller.getBoundingClientRect();
  for (const tile of [...owner.tiles]) {
    const top = placedTop(tile, scroller);
    if (top < frame.bottom && top + tile.getBoundingClientRect().height > frame.top) settle(tile);
  }
}

/**
 * Ref callback: marks the element for the reveal when it is drawn wholly below the fold, and
 * watches it until the reveal is done. Returns the cleanup React 19 runs on detach.
 */
export function revealBelowFold(el: Element | null): (() => void) | undefined {
  if (!el || done.has(el) || watchOf.has(el) || !startsBelowFold(el)) return undefined;
  el.setAttribute("data-reveal", "");
  const scroller = el.closest("[data-screen-scroller]");
  if (!scroller || typeof IntersectionObserver === "undefined") return undefined;
  const owner = watch(scroller);
  owner.tiles.add(el);
  watchOf.set(el, owner);
  owner.entries.observe(el);
  return () => {
    forget(el);
  };
}
