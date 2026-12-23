/**
 * CUSTOM-SCRIPT-LIVE: tells the study screen that the collection config changed, so it can
 * re-read the custom scheduling script while the user studies.
 *
 * A save broadcasts `op_changes {config: true}`; the IPC bridge turns that into an invalidation
 * of every ["config", …] query. This hook keeps one such query alive (a change signal, not the
 * script itself) and calls back each time it is refetched after the first time. The callback only
 * learns "config changed": the caller re-reads the script and compares the text.
 */
import { QueryClientContext, QueryObserver } from "@tanstack/react-query";
import { useContext, useEffect, useRef } from "react";

/** Private to the study screen (the script editor's own key moves in CUSTOM-SCRIPT-UI-a). */
const KEY = ["config", "cardStateCustomizer"] as const;

/**
 * STUDY-WIRE C1: the same signal for deck options. The prefix is made stale by a preset change
 * (`deckConfig`) and by a deck change (`decks`: another preset chosen for it).
 */
export const DECK_OPTIONS_KEY = ["decks", "config", "studyOptions"] as const;

/** Monotonic across mounts, so a refetch always yields new data. */
let fetches = 0;

/**
 * Calls `onChange` after each invalidation of `key` (a constant; by default the collection config)
 * while mounted. `null` (no script support) or
 * no query client (tests, the gallery) listens to nothing.
 */
export function useConfigChanged(
  onChange: (() => void) | null,
  key: readonly string[] = KEY,
): void {
  const client = useContext(QueryClientContext);
  const callback = useRef(onChange);
  useEffect(() => {
    callback.current = onChange;
  });
  const enabled = onChange !== null;
  useEffect(() => {
    if (!client || !enabled) return;
    const observer = new QueryObserver(client, {
      queryKey: key,
      queryFn: () => Promise.resolve((fetches += 1)),
      // An invalidation made while no study screen listened is not a change for this one.
      refetchOnMount: false,
    });
    // The value already cached (a previous study screen) or the first fetch is the baseline.
    let seen = observer.getCurrentResult().data;
    const unsubscribe = observer.subscribe((result) => {
      if (result.data === undefined || result.data === seen) return;
      const first = seen === undefined;
      seen = result.data;
      if (!first) callback.current?.();
    });
    return unsubscribe;
  }, [client, enabled, key]);
}
