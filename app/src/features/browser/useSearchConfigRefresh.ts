/**
 * WIRE-IGNORE-ACCENTS: re-runs the Browser's search when a config value its results depend on
 * changes (today one, `ignoreAccentsInSearch`, read by core's search). A config op invalidates
 * every ["config", …] query (`ipc/invalidation.ts`), here or, through `op_changes`, in another
 * window. This hook keeps those settings' queries alive and calls back only when a value differs
 * from the one it last saw, so a config write the search doesn't read never re-searches, and the
 * re-search itself (no config op) can never loop.
 */
import { QueryClientContext, QueryObserver } from "@tanstack/react-query";
import { useContext, useEffect, useRef } from "react";
import type { BoolKey } from "../../ipc/bindings";
import { call, queryKey } from "../../ipc/queries";

/** The config bools that change which cards a search finds. */
const SEARCH_KEYS: readonly BoolKey[] = ["ignoreAccentsInSearch"];

/** Calls `onChange` once per changed value while mounted. No query client (tests, the gallery): nothing. */
export function useSearchConfigRefresh(onChange: () => void): void {
  const client = useContext(QueryClientContext);
  const callback = useRef(onChange);
  useEffect(() => {
    callback.current = onChange;
  });
  useEffect(() => {
    if (!client) return;
    const stops = SEARCH_KEYS.map((key) => {
      const k = queryKey("configGetBool", [key]);
      const observer = new QueryObserver(client, {
        queryKey: k,
        queryFn: () => call("configGetBool", key),
      });
      // The search that just started read the current value: a cached value counts as the
      // baseline only if nothing has marked it stale; otherwise the mount's refetch is.
      const cached = client.getQueryState(k);
      let seen = cached && !cached.isInvalidated ? cached.data : undefined;
      return observer.subscribe((result) => {
        if (result.data === undefined || result.data === seen) return;
        const first = seen === undefined;
        seen = result.data;
        if (!first) callback.current();
      });
    });
    return () => {
      for (const stop of stops) stop();
    };
  }, [client]);
}
