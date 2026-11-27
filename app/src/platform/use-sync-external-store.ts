/**
 * `use-sync-external-store/shim` and `/shim/with-selector` for the Preact trial (SIZE-2).
 *
 * That package ships CommonJS only and calls `require("react")`, which reaches past the bundler's
 * aliases in unit tests, so Base UI's stores would run on React while everything else runs on
 * Preact. This module is aliased in for both entry points (vite.config.ts), in the build and in
 * tests alike. `useSyncExternalStore` is the renderer's own; `useSyncExternalStoreWithSelector`
 * is ported unchanged from use-sync-external-store 1.7.0 (MIT, © Meta Platforms, Inc.).
 */
/* eslint-disable react-hooks/refs, react-hooks/immutability -- ported as written: the instance box and
   the memo variables are written during render, as upstream does */
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";

export { useSyncExternalStore };

export function useSyncExternalStoreWithSelector<Snapshot, Selection>(
  subscribe: (onStoreChange: () => void) => () => void,
  getSnapshot: () => Snapshot,
  getServerSnapshot: undefined | null | (() => Snapshot),
  selector: (snapshot: Snapshot) => Selection,
  isEqual?: (a: Selection, b: Selection) => boolean,
): Selection {
  "use no memo";
  const instRef = useRef<{ hasValue: boolean; value: Selection | null } | null>(null);
  instRef.current ??= { hasValue: false, value: null };
  const inst = instRef.current;

  const [getSelection, getServerSelection] = useMemo(() => {
    // Track the memoized state in local variables: it is reset when any input changes.
    let hasMemo = false;
    let memoizedSnapshot: Snapshot;
    let memoizedSelection: Selection;
    const memoizedSelector = (nextSnapshot: Snapshot): Selection => {
      if (!hasMemo) {
        // The first time the hook is called there is no memoized result.
        hasMemo = true;
        memoizedSnapshot = nextSnapshot;
        const nextSelection = selector(nextSnapshot);
        if (isEqual !== undefined && inst.hasValue) {
          // Even without a memoized selection, a previous render may have one to reuse.
          const currentSelection = inst.value as Selection;
          if (isEqual(currentSelection, nextSelection)) {
            memoizedSelection = currentSelection;
            return currentSelection;
          }
        }
        memoizedSelection = nextSelection;
        return nextSelection;
      }
      const prevSnapshot = memoizedSnapshot;
      const prevSelection = memoizedSelection;
      if (Object.is(prevSnapshot, nextSnapshot)) return prevSelection;
      // The snapshot changed: compute a new selection, but keep the old one if it is equal.
      const nextSelection = selector(nextSnapshot);
      if (isEqual?.(prevSelection, nextSelection)) {
        memoizedSnapshot = nextSnapshot;
        return prevSelection;
      }
      memoizedSnapshot = nextSnapshot;
      memoizedSelection = nextSelection;
      return nextSelection;
    };
    const server = getServerSnapshot ?? null;
    return [
      () => memoizedSelector(getSnapshot()),
      server === null ? undefined : () => memoizedSelector(server()),
    ] as const;
  }, [getSnapshot, getServerSnapshot, selector, isEqual, inst]);

  const value = useSyncExternalStore(subscribe, getSelection, getServerSelection);
  useEffect(() => {
    inst.hasValue = true;
    inst.value = value;
  }, [value, inst]);
  return value;
}
