/**
 * Window breakpoints that script needs as well as the stylesheet (DESIGN_SYSTEM §2, §4).
 *
 * Below `NARROW_WINDOW_PX` the main window's sidebar folds away so the content gets the room. The
 * stylesheet folds it (`fold:` / `max-fold:`, from `--breakpoint-fold` in tokens.css) in the same
 * layout as the resize; script follows one change event later for the peek and ARIA
 * (`useNarrowWindow`). breakpoints.test.ts keeps the two equal.
 */
export const NARROW_WINDOW_PX = 700;

/** The range Tailwind's `max-fold:` writes, so script and stylesheet agree at every width. */
export const NARROW_QUERY = `(width < ${String(NARROW_WINDOW_PX)}px)`;
