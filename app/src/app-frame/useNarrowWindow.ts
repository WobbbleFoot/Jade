import { useSyncExternalStore } from "react";
import { NARROW_QUERY } from "../design/breakpoints";

function subscribe(onChange: () => void): () => void {
  // jsdom and old engines have no matchMedia: never narrow.
  if (typeof window.matchMedia !== "function") return () => undefined;
  const query = window.matchMedia(NARROW_QUERY);
  query.addEventListener("change", onChange);
  return () => {
    query.removeEventListener("change", onChange);
  };
}

const snapshot = () =>
  typeof window.matchMedia === "function" && window.matchMedia(NARROW_QUERY).matches;

/**
 * True while the window is narrower than `NARROW_WINDOW_PX` (design/breakpoints.ts). It follows the media query's change
 * event, which comes after the first layout at the new width: layout that must not wait for it
 * (the sidebar's fold) belongs to the stylesheet (`SplitView`'s `fold`).
 */
export function useNarrowWindow(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
