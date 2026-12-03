/**
 * Screen readiness (AW-MOTION, DESIGN_SYSTEM §2.5 "Hold, then swap"). The screen change takes
 * its new snapshot once the incoming screen has its first data, waiting at most what is left of
 * the hold (`screen-transition.ts`), so the snapshot shows the screen, not its loading state.
 *
 * - The frame calls `expectScreenReady(id)` just before the swap (`id` = `routeKey(route)`).
 * - `Screen` wraps each screen in `ScreenReadyScope`. A screen that loads its own data calls
 *   `useScreenReady(loaded)`; any other screen counts as ready once mounted (`ReadyOnMount`).
 * - Only the expected screen's report counts: the leaving screen finishing its own load doesn't.
 */
import { type ReactNode, createContext, useContext, useEffect } from "react";

const waiters = new Map<string, (() => void)[]>();
const ScopeContext = createContext<string | null>(null);

/** Resolves when the screen with this id reports ready (any earlier wait for it resolves too). */
export function expectScreenReady(id: string): Promise<void> {
  return new Promise((resolve) => {
    waiters.set(id, [...(waiters.get(id) ?? []), resolve]);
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
