/**
 * NOTETYPE-SAFE: tells the note types manager that a note type may have changed outside it (Undo in
 * this window, any op in another one). Both invalidate every ["notetypes", …] query
 * (`ipc/invalidation.ts`); this hook keeps one alive as a signal, like Study's `useConfigChanged`,
 * and the manager re-reads through its own `api`. The manager's own saves don't invalidate here.
 */
import { QueryClientContext, QueryObserver } from "@tanstack/react-query";
import { useContext, useEffect, useRef } from "react";

const KEY = ["notetypes", "manager"] as const;

/** Monotonic across mounts, so a refetch always yields new data. */
let fetches = 0;

/** Calls `onChange` after each invalidation while mounted. No query client (tests, the gallery): nothing. */
export function useNotetypesChanged(onChange: () => void): void {
  const client = useContext(QueryClientContext);
  const callback = useRef(onChange);
  useEffect(() => {
    callback.current = onChange;
  });
  useEffect(() => {
    if (!client) return;
    const observer = new QueryObserver(client, {
      queryKey: KEY,
      queryFn: () => Promise.resolve((fetches += 1)),
      // The manager has just read the note types: an older invalidation is no change for it.
      refetchOnMount: false,
    });
    let seen = observer.getCurrentResult().data;
    return observer.subscribe(({ data }) => {
      if (data === undefined || data === seen) return;
      const first = seen === undefined;
      seen = data;
      if (!first) callback.current();
    });
  }, [client]);
}
