/**
 * The page frame Today and the Decks page share (DESIGN_SYSTEM §2.3 Layout): the screen owns its
 * scroller (no fill of its own: the window paints the page colour and the tint behind every
 * screen, §2.1), and one column at most `--width-page` wide, sections 48 px apart.
 */
export const SCREEN = "flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-y-auto";
export const COLUMN = "mx-auto flex w-full max-w-page flex-col gap-12 px-8 py-8";
