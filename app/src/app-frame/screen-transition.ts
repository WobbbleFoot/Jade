/**
 * The screen change (DESIGN_SYSTEM §2.5; plan 10): one door for every route change in the main
 * window. Feature-detected `document.startViewTransition`, called on the DOM directly.
 *
 * 1. Hold: the incoming screen's code loads (`prepare`) while the old screen stays live, for at
 *    most `SCREEN_HOLD_MS`; a newer navigation in that time wins and this one never commits.
 * 2. Transition: `data-nav` on <html> gives the direction and `data-screen-kind` the incoming
 *    screen's kind (they stay until the next navigation,
 *    so the new screen's entrance keeps its direction while it runs). Both are set inside the
 *    update callback, after the old snapshot, then the swap commits (flushed synchronously), then waits for the new screen's first data
 *    (`ready`) for what is left of the hold, then `after` (scroll, focus).
 * 3. A newer navigation (or `cancelScreenChange`) skips the running transition. A change that is
 *    no longer the latest does nothing more: it doesn't commit (the browser still calls a skipped
 *    transition's update callback) and runs no `after`.
 *
 * Without the API, or at motion level 0, it is a plain swap: commit at once, then `after` once the
 * new screen is ready (within the hold), since the commit is not flushed synchronously there.
 */

import { flushSync } from "react-dom";

/** The longest the old screen stays while the new one gets its code and first data (ms). */
export const SCREEN_HOLD_MS = 150;

export type ScreenDirection = "forward" | "back";

export interface ScreenChange {
  direction: ScreenDirection;
  /** How the incoming screen enters (theme.css): a title screen rises its parts, a tool screen settles. */
  kind?: "title" | "tool" | undefined;
  /** Swaps the screen (a state update; inside a transition it is flushed synchronously). */
  commit: () => void;
  /** Loads the incoming screen's code; the old screen waits for it, within the hold. */
  prepare?: (() => Promise<unknown>) | undefined;
  /**
   * Starts the wait for the new screen's first data, just before the commit (the screen may report
   * as it mounts). Waited for inside the transition, within the hold; `ended` aborts once the wait
   * is over, ready or out of time, so the waiter can be dropped.
   */
  ready?: ((ended: AbortSignal) => Promise<unknown>) | undefined;
  /** After the swap (and readiness): restore scroll, move focus. */
  after?: (() => void) | undefined;
  /** The device's motion level (0 = instant swap). Default 3. */
  level?: (() => number) | undefined;
}

interface ViewTransitionLike {
  skipTransition: () => void;
  finished: Promise<unknown>;
}
type StartViewTransition = (update: () => Promise<void> | void) => ViewTransitionLike;

let running: ViewTransitionLike | null = null;
let generation = 0;

const within = (work: Promise<unknown>, ms: number) =>
  ms <= 0
    ? Promise.resolve()
    : Promise.race([
        work.then(
          () => undefined,
          () => undefined,
        ),
        new Promise<void>((resolve) => {
          setTimeout(resolve, ms);
        }),
      ]);

function startApi(): StartViewTransition | null {
  const doc = document as Document & { startViewTransition?: StartViewTransition };
  return typeof doc.startViewTransition === "function"
    ? doc.startViewTransition.bind(document)
    : null;
}

/**
 * Cancels the change in progress, if any: one still in the hold never commits, a running
 * transition is skipped, and no `after` runs. For a navigation that needs no screen change (the
 * screen on show was chosen again).
 */
export function cancelScreenChange(): void {
  generation += 1;
  running?.skipTransition();
}

/** Commits the swap, then waits for the new screen within `left()` ms; the wait is then dropped. */
async function swap(change: ScreenChange, commit: () => void, left: () => number): Promise<void> {
  const wait = new AbortController();
  const ready = change.ready?.(wait.signal);
  commit();
  if (ready) await within(ready, left());
  wait.abort();
}

export async function changeScreen(change: ScreenChange): Promise<void> {
  const start = startApi();
  const level = change.level?.() ?? 3;
  const mine = ++generation;
  const latest = () => mine === generation;
  if (start === null || level <= 0) {
    running?.skipTransition();
    // An instant swap has no entrance: marks left from an earlier change must not rise it.
    document.documentElement.removeAttribute("data-nav");
    document.documentElement.removeAttribute("data-screen-kind");
    // The commit is a state update React has not flushed yet: `after` (scroll, focus) waits for
    // the new screen, within the hold, so it acts on the new DOM. A newer navigation wins.
    await swap(change, change.commit, () => SCREEN_HOLD_MS);
    if (latest()) change.after?.();
    return;
  }
  const began = performance.now();
  if (change.prepare) await within(change.prepare(), SCREEN_HOLD_MS);
  // A newer navigation started while this one waited: it wins.
  if (!latest()) return;
  running?.skipTransition();
  const transition = start(async () => {
    // Skipped before its update ran (a newer navigation in the same frame): it changes nothing.
    if (!latest()) return;
    // The marks change only now, after the old snapshot: set before `start`, a forward change to
    // a title screen would restart the OLD screen's `data-enter` rises from opacity 0 and capture
    // it blank. The pseudo-elements' animations are resolved after this callback, so they see them.
    const root = document.documentElement;
    root.setAttribute("data-nav", change.direction);
    if (change.kind) root.setAttribute("data-screen-kind", change.kind);
    else root.removeAttribute("data-screen-kind");
    // The new snapshot is taken when this callback settles: the swap must be in the DOM first.
    await swap(
      change,
      () => {
        flushSync(change.commit);
      },
      () => SCREEN_HOLD_MS - (performance.now() - began),
    );
    if (latest()) change.after?.();
  });
  running = transition;
  // `data-nav` and `data-screen-kind` stay until the next navigation sets them: the new screen's `data-enter` parts rise
  // under it (theme.css), and removing it here would cut a rise still running.
  void transition.finished
    .catch(() => undefined)
    .then(() => {
      if (running === transition) running = null;
    });
}
