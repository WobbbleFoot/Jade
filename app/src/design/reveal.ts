/**
 * The below-the-fold reveal's mark (DESIGN_SYSTEM §2.5 "Scroll"; CSS in theme.css): a ref
 * callback that gives a tile `data-reveal` only when it is first drawn wholly below its screen's
 * fold. A tile in view, or cut by the fold, is never marked: it shows its static look from its
 * first frame, and is never read half-faded at rest.
 *
 *   <Tile ref={revealBelowFold}>…</Tile>
 *
 * Decided once, when the element is attached (before its first paint): a later scroll, resize or
 * data refresh never adds or removes the mark, so the reveal never replays. Module-level, so
 * React keeps the same callback and never calls it again on a re-render.
 */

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
  let drawn = 0;
  for (let node: Element | null = el; node && node !== scroller; node = node.parentElement) {
    drawn += drawnOffsetY(getComputedStyle(node));
  }
  return el.getBoundingClientRect().top - drawn >= frame.bottom;
}

/** Ref callback: marks the element for the reveal when it is drawn wholly below the fold. */
export function revealBelowFold(el: Element | null): void {
  if (el && startsBelowFold(el)) el.setAttribute("data-reveal", "");
}
