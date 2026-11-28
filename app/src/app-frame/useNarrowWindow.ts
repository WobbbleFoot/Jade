import { useSyncExternalStore } from "react";

/** Below this window width (CSS px) the sidebar folds away so the content gets the room. */
export const NARROW_WINDOW_PX = 700;
const QUERY = `(max-width: ${String(NARROW_WINDOW_PX - 1)}px)`;

function subscribe(onChange: () => void): () => void {
  // jsdom and old engines have no matchMedia: never narrow.
  if (typeof window.matchMedia !== "function") return () => undefined;
  const query = window.matchMedia(QUERY);
  query.addEventListener("change", onChange);
  return () => {
    query.removeEventListener("change", onChange);
  };
}

const snapshot = () => typeof window.matchMedia === "function" && window.matchMedia(QUERY).matches;

/** True while the window is narrower than `NARROW_WINDOW_PX`. */
export function useNarrowWindow(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
