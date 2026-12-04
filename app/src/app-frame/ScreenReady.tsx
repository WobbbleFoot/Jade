/**
 * Screen readiness (AW-MOTION, DESIGN_SYSTEM §2.5 "Hold, then swap"). The screen change takes
 * its new snapshot once the incoming screen has its first data, waiting at most `SNAPSHOT_WAIT_MS`
 * (`screen-transition.ts`; slower data fills in place), and runs its `after` (scroll, focus) once
 * the data is in, within what is left of the hold.
 *
 * - The frame calls `expectScreenReady(id, ended)` just before the swap, for the screen that will
 *   show (`id` = `routeKey` of the shown route: Today for an Insights visit while it is off).
 *   `changeScreen` aborts `ended` once it stops waiting (ready, out of time, or a commit that
 *   threw), and the wait is dropped: a screen that never reports keeps no waiter.
 * - `Screen` wraps each screen in `ScreenReadyScope`. A screen that loads its own data calls
 *   `useScreenReady(loaded)`; any other screen counts as ready once mounted (`ReadyOnMount`).
 * - Only the expected screen's report counts: the leaving screen finishing its own load doesn't.
 */
import { type ReactNode, createContext, useContext, useEffect } from "react";

const waiters = new Map<string, Set<() => void>>();
const ScopeContext = createContext<string | null>(null);

/**
 * Resolves when the screen with this id reports ready (any earlier wait for it resolves too).
 * Once `ended` aborts (the screen change stopped waiting, ready or out of time) the wait is
 * dropped: a screen that never reports doesn't keep it.
 */
export function expectScreenReady(id: string, ended?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (ended?.aborted) return;
    const waiting = waiters.get(id) ?? new Set();
    waiters.set(id, waiting.add(resolve));
    ended?.addEventListener(
      "abort",
      () => {
        waiting.delete(resolve);
        if (waiting.size === 0 && waiters.get(id) === waiting) waiters.delete(id);
      },
      { once: true },
    );
  });
}

function report(id: string) {
  const waiting = waiters.get(id);
  if (!waiting) return;
  waiters.delete(id);
  for (const resolve of waiting) resolve();
}

export function ScreenReadyScope({ id, children }: { id: string; children: ReactNode }) {
  return <ScopeContext value={id}>{children}</ScopeContext>;
}

/** Reports the current screen ready once `ready` is true (its first data is in, or failed). */
export function useScreenReady(ready: boolean): void {
  const id = useContext(ScopeContext);
  useEffect(() => {
    if (ready && id !== null) report(id);
  }, [ready, id]);
}

/** For screens that don't report their own readiness: ready once mounted. */
export function ReadyOnMount() {
  useScreenReady(true);
  return null;
}
