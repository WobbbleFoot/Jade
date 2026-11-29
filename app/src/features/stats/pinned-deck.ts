/**
 * The deck a route pins Statistics to (Insights' "Detailed charts"). No imports: the app frame
 * reads it at startup, so it must not pull in the Statistics screen's strings.
 */

/** The search for "the current deck"; a pinned deck (passed in by the route) replaces it. */
export const CURRENT_DECK = "deck:current";

/** A route parameter that is a `deck:"Name"` search, or null for anything else. */
export function pinnedDeck(param: string | undefined): string | null {
  return param !== undefined && /^deck:"(?:[^"\\]|\\.)+"$/.test(param) ? param : null;
}

/** The deck name inside a pinned `deck:"Name"` search, with its escapes undone. */
export function pinnedDeckName(search: string): string {
  return search.slice(6, -1).replace(/\\(.)/g, "$1");
}
