/**
 * The main window's navigation stack (DESIGN_SYSTEM §4): a browser-style history with Back (⌘[)
 * and Forward (⌘]). Pure functions; `NavigationProvider` holds the state.
 *
 *   navigate  pushes a route and drops the forward history (a no-op for the current route)
 *   back      moves one step back, keeping the forward history
 *   forward   moves one step forward
 */

/** Screens of the main window (modules in `screens.tsx`). About is a window, not a screen (A-Q8). */
export type ScreenId =
  "today" | "decks" | "browse" | "stats" | "insights" | "study" | "deck" | "notetypes" | "settings";

export const SCREENS: readonly ScreenId[] = [
  "today",
  "decks",
  "browse",
  "stats",
  "insights",
  "study",
  "deck",
  "notetypes",
  "settings",
];

export interface Route {
  readonly screen: ScreenId;
  /** Optional screen parameter (a deck id, a search…). */
  readonly param?: string | undefined;
}

export interface NavigationState {
  readonly stack: readonly Route[];
  readonly index: number;
  /** One key per entry, parallel to `stack` (AW-MOTION: a screen's scroll is kept per visit). */
  readonly keys: readonly number[];
  /** The next unused key. */
  readonly nextKey: number;
}

/** Oldest entries are dropped beyond this many. */
export const MAX_HISTORY = 50;

export function initialNavigation(route: Route = { screen: "today" }): NavigationState {
  return { stack: [route], index: 0, keys: [0], nextKey: 1 };
}

/** The current entry's key: the same for a visit Back or Forward returns to, new for a new visit. */
export function entryKey(state: NavigationState): number {
  return state.keys[state.index] ?? 0;
}

export function currentRoute(state: NavigationState): Route {
  // The stack is never empty and index stays within it (every transition preserves that).
  return state.stack[state.index] ?? { screen: "today" };
}

/** A route as one string: the screen's React key and its readiness id (`ScreenReady.tsx`). */
export function routeKey(route: Route): string {
  return `${route.screen}:${route.param ?? ""}`;
}

export function sameRoute(a: Route, b: Route): boolean {
  return a.screen === b.screen && a.param === b.param;
}

export function navigate(state: NavigationState, route: Route): NavigationState {
  if (sameRoute(currentRoute(state), route)) return state;
  const stack = [...state.stack.slice(0, state.index + 1), route].slice(-MAX_HISTORY);
  const keys = [...state.keys.slice(0, state.index + 1), state.nextKey].slice(-MAX_HISTORY);
  return { stack, index: stack.length - 1, keys, nextKey: state.nextKey + 1 };
}

/**
 * `route` takes the place of the entry on show, as a new entry (a new key, even for the same route:
 * a screen keyed on it starts afresh); the entries after it go.
 */
export function replace(state: NavigationState, route: Route): NavigationState {
  return {
    stack: [...state.stack.slice(0, state.index), route],
    keys: [...state.keys.slice(0, state.index), state.nextKey],
    index: state.index,
    nextKey: state.nextKey + 1,
  };
}

/**
 * Another collection is open: the history belonged to the closed one and goes. The screen on show
 * stays, as a new entry, unless it names something of that collection (a deck, a search) or is
 * Study: then it is Today.
 */
export function reopened(state: NavigationState): NavigationState {
  const { screen, param } = currentRoute(state);
  const stays = param === undefined && screen !== "study";
  return {
    stack: [{ screen: stays ? screen : "today" }],
    index: 0,
    keys: [state.nextKey],
    nextKey: state.nextKey + 1,
  };
}

export const canGoBack = (state: NavigationState) => state.index > 0;
export const canGoForward = (state: NavigationState) => state.index < state.stack.length - 1;

export function back(state: NavigationState): NavigationState {
  return canGoBack(state) ? { ...state, index: state.index - 1 } : state;
}

export function forward(state: NavigationState): NavigationState {
  return canGoForward(state) ? { ...state, index: state.index + 1 } : state;
}
