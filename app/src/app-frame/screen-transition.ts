/**
 * The screen change (DESIGN_SYSTEM §2.5; plan 10): one door for every route change in the main
 * window. Feature-detected `document.startViewTransition`, called on the DOM directly.
 *
 * 1. Hold: the incoming screen's code loads (`prepare`) while the old screen stays live, for at
 *    most `SCREEN_HOLD_MS`; a newer navigation in that time wins and this one never commits.
 * 2. Transition: `data-nav` on <html> gives the direction and `data-screen-kind` the incoming
 *    screen's kind (they stay until the next navigation,
 *    so the new screen's entrance keeps its direction while it runs). Both are set inside the
 *    update callback, after the old snapshot, then the swap commits (flushed synchronously). With
 *    painting paused, the callback waits for the new screen's first data (`ready`) at most
 *    `SNAPSHOT_WAIT_MS` (within what is left of the hold), then settles: the new snapshot is taken
 *    and painting resumes; slower data fills in place (A-NAV-DATA-WAIT). Outside the callback the
 *    wait goes on for what is left of the hold, then `after` (scroll, focus).
 * 3. A newer navigation skips the running transition; `cancelScreenChange` skips it only if its
 *    change hasn't committed (one that has is the screen on show, and its entrance runs on). A
 *    change that is no longer the latest doesn't commit (the browser still calls a skipped
 *    transition's update callback), and one that has committed holds back its `after`: the newer
 *    change brings its own.
 * 4. The screen on show is owed its `after` until it runs. If the newer changes never commit
 *    (`cancelScreenChange`: the screen on show was chosen again), the cancel runs it, once; a newer
 *    commit replaces the screen, and the old `after` never runs.
 *
 * Without the API, or at motion level 0, it is a plain swap: commit at once, then `after` once the
 * new screen is ready (within the hold), since the commit is not flushed synchronously there.
 *
 * Ladder levels (§2.5, `design/frame-probe.ts`): 3 full; 2 without the shared title; 1 fade only
 * (no direction or kind marks, so nothing rises or settles: the crossfade alone); 0 the plain swap.
 * An animated change is timed (`measure`) from its swap until the transition ends: the wait with
 * painting paused before it is the designed data wait (A-NAV-DATA-WAIT), not a dropped frame.
 * Under Reduce Motion nothing is timed.
 *
 * Shared title (§2.5 "Shared element"): a navigation started inside `withSharedTitle` marks the
 * activated deck name `data-shared-title` (theme.css names it `deck-title`) for the old snapshot,
 * and the new screen's `#deck-title` for the new one: one pair at most, cleared when the change
 * ends or is skipped, and when the next change starts. None below level 3, under Reduce Motion,
 * or when the new screen's code missed the hold.
 */

import { flushSync } from "react-dom";

/**
 * The hold (ms): the longest the old screen stays while the new one's code loads, and the longest
 * `after` (scroll, focus) waits for the new screen's first data, counted from the change's start.
 * Inside it, the transition waits for that data at most `SNAPSHOT_WAIT_MS` with painting paused.
 */
export const SCREEN_HOLD_MS = 150;

/**
 * The longest the transition's update callback (painting paused) waits for the new screen's first
 * data (ms, about 3 frames; A-NAV-DATA-WAIT). Slower data fills in place, with no re-animation.
 */
export const SNAPSHOT_WAIT_MS = 50;

export type ScreenDirection = "forward" | "back";

export interface ScreenChange {
  direction: ScreenDirection;
  /** How the incoming screen enters (theme.css): a title screen rises its parts, a tool screen settles. */
  kind?: "title" | "tool" | undefined;
  /** Runs just before the transition starts, while reading the old screen's layout is free. */
  leave?: (() => void) | undefined;
  /** Swaps the screen (a state update; inside a transition it is flushed synchronously). */
  commit: () => void;
  /** Loads the incoming screen's code; the old screen waits for it, within the hold. */
  prepare?: (() => Promise<unknown>) | undefined;
  /**
   * Starts the wait for the new screen's first data, just before the commit (the screen may report
   * as it mounts). Waited for inside the transition at most `SNAPSHOT_WAIT_MS`, and for `after`
   * within the whole hold; `ended` aborts once that whole wait is over, ready or out of time, so the
   * waiter can be dropped.
   */
  ready?: ((ended: AbortSignal) => Promise<unknown>) | undefined;
  /** After the swap (and readiness): restore scroll, move focus. */
  after?: (() => void) | undefined;
  /** The device's motion level (0 = instant swap). Default 3. */
  level?: (() => number) | undefined;
  /**
   * Starts timing the frames once the swap is in (an animated change only); the returned stop
   * runs when the transition ends, with `ran` false when a newer navigation came first. Returns
   * nothing while there is no probe.
   */
  measure?: (() => ((ran: boolean) => void) | undefined) | undefined;
}

interface ViewTransitionLike {
  skipTransition: () => void;
  finished: Promise<unknown>;
}
type StartViewTransition = (update: () => Promise<void> | void) => ViewTransitionLike;

/** The last transition started, and whether its change has committed (its screen is on show). */
interface Running {
  transition: ViewTransitionLike | null;
  committed: boolean;
}
let running: Running | null = null;
let generation = 0;

/** The deck name being activated, while its navigation starts (`withSharedTitle`). */
let titleFrom: Element | null = null;
/** The elements marked for the shared title: one pair at most. */
let titled: Element[] = [];
const TITLE = "data-shared-title";
function untitle(): void {
  for (const el of titled) el.removeAttribute(TITLE);
  titled = [];
}
function title(el: Element): void {
  el.setAttribute(TITLE, "");
  titled.push(el);
}

/**
 * The name shows whole inside its screen's scroller, which sits below the toolbar and beside the
 * sidebar: a name partly scrolled out of it would glide in full over them (1 px for rounding).
 */
function shownWhole(el: Element): boolean {
  const port = el.closest("[data-screen-scroller]")?.getBoundingClientRect();
  if (port === undefined) return false;
  const name = el.getBoundingClientRect();
  return (
    name.top >= port.top - 1 &&
    name.bottom <= port.bottom + 1 &&
    name.left >= port.left - 1 &&
    name.right <= port.right + 1
  );
}

/**
 * Runs `open` (a navigation to the deck page) with `from`, the deck name the user activated, as
 * the start of the shared title. Only a change that starts inside `open` sees it.
 */
export function withSharedTitle(from: Element | null | undefined, open: () => void): void {
  titleFrom = from ?? null;
  try {
    open();
  } finally {
    titleFrom = null;
  }
}

/** A committed change's `after`, owed to its screen while that screen is on show. */
interface Owed {
  after: (() => void) | undefined;
}
/** What the screen on show is still owed: set at each commit, cleared once its `after` runs. */
let owed: Owed | null = null;

/**
 * Runs `entry`'s `after` if it is still the one owed; never twice. One of two guards for the same
 * rule (SCREEN-HOLD-OWED-TEST): each call site also checks `latest()`, and either guard alone
 * keeps a stale or second `after` from running. Removing one leaves every test green; removing
 * both on a path turns `screen-transition.test.ts` red. Keep both: a new call site may skip one.
 */
function settle(entry: Owed | null): void {
  if (entry === null || owed !== entry) return;
  owed = null;
  entry.after?.();
}

/** Waits for `work` (settled either way) at most `ms`; the timer goes once the work settles. */
function within(work: Promise<unknown>, ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const out = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  const settled = work.then(
    () => undefined,
    () => undefined,
  );
  return Promise.race([settled, out]).finally(() => {
    clearTimeout(timer);
  });
}

function startApi(): StartViewTransition | null {
  const doc = document as Document & { startViewTransition?: StartViewTransition };
  return typeof doc.startViewTransition === "function"
    ? doc.startViewTransition.bind(document)
    : null;
}

/**
 * Cancels the change in progress, if any: one still in the hold never commits, and a transition
 * not yet swapped is skipped. For a navigation that needs no screen change (the screen on show was
 * chosen again). The screen on show stays: a transition that already swapped it in goes on (its
 * entrance runs), and the `after` its change still owes it (held back for the cancelled change)
 * runs now, once; its own wait, if still going, then runs nothing.
 */
export function cancelScreenChange(): void {
  generation += 1;
  if (running && !running.committed) running.transition?.skipTransition();
  settle(owed);
}

/**
 * Commits the swap, then waits for the new screen within `left()` ms, or at most `first` ms of it
 * when given: `rest` then waits on for what is left of `left()` (null when there is nothing to wait
 * for). The wait is dropped once it all ends, or at once when the commit throws. Returns what the
 * new screen is owed, and `rest`.
 */
async function swap(
  change: ScreenChange,
  commit: () => void,
  left: () => number,
  first?: number,
): Promise<{ entry: Owed; rest: Promise<void> | null }> {
  const wait = new AbortController();
  try {
    const ready = change.ready?.(wait.signal);
    commit();
    // The new screen is on show: the old one's `after`, if it never ran, is void.
    const entry: Owed = { after: change.after };
    owed = entry;
    if (ready) await within(ready, first === undefined ? left() : Math.min(first, left()));
    const rest = ready && first !== undefined ? within(ready, left()) : null;
    if (rest) {
      void rest.then(() => {
        wait.abort();
      });
    } else {
      wait.abort();
    }
    return { entry, rest };
  } catch (error) {
    wait.abort();
    throw error;
  }
}

export async function changeScreen(change: ScreenChange): Promise<void> {
  const start = startApi();
  const level = change.level?.() ?? 3;
  const from = titleFrom;
  titleFrom = null;
  const mine = ++generation;
  const latest = () => mine === generation;
  if (start === null || level <= 0) {
    running?.transition?.skipTransition();
    untitle();
    // An instant swap has no entrance: marks left from an earlier change must not rise it.
    document.documentElement.removeAttribute("data-nav");
    document.documentElement.removeAttribute("data-screen-kind");
    // The commit is a state update React has not flushed yet: `after` (scroll, focus) waits for
    // the new screen, within the hold, so it acts on the new DOM. A newer navigation wins.
    const { entry } = await swap(change, change.commit, () => SCREEN_HOLD_MS);
    if (latest()) settle(entry);
    return;
  }
  const began = performance.now();
  let prepared = change.prepare === undefined;
  if (change.prepare)
    await within(
      change.prepare().then(() => {
        prepared = true;
      }),
      SCREEN_HOLD_MS,
    );
  // A newer navigation started while this one waited: it wins.
  if (!latest()) return;
  // A new change ends the running transition, committed or not, and its pair (before this old snapshot).
  running?.transition?.skipTransition();
  untitle();
  const root = document.documentElement;
  const glide =
    from !== null &&
    from.isConnected &&
    prepared &&
    shownWhole(from) &&
    level >= 3 &&
    !root.classList.contains("reduce-motion");
  if (glide) title(from);
  change.leave?.();
  const run: Running = { transition: null, committed: false };
  let stopTiming: ((ran: boolean) => void) | undefined;
  const transition = start(async () => {
    // Skipped before its update ran (a newer navigation in the same frame): it changes nothing.
    if (!latest()) return;
    // The marks change only now, after the old snapshot: set before `start`, a forward change to
    // a title screen would restart the OLD screen's `data-enter` rises from opacity 0 and capture
    // it blank. The pseudo-elements' animations are resolved after this callback, so they see them.
    // Fade only (level 1): no marks, so nothing rises or settles.
    if (level > 1) root.setAttribute("data-nav", change.direction);
    else root.removeAttribute("data-nav");
    if (change.kind && level > 1) root.setAttribute("data-screen-kind", change.kind);
    else root.removeAttribute("data-screen-kind");
    // The new snapshot is taken when this callback settles: the swap must be in the DOM first.
    // Painting is paused until then, so the wait for data here is short (`SNAPSHOT_WAIT_MS`).
    const { entry, rest } = await swap(
      change,
      () => {
        flushSync(change.commit);
        run.committed = true;
      },
      () => SCREEN_HOLD_MS - (performance.now() - began),
      SNAPSHOT_WAIT_MS,
    );
    // The old name is in the old snapshot; the deck page's title, if it is in, is its pair. A newer
    // change has already cleared this one's marks and may have set its own: leave them.
    if (glide && latest()) {
      untitle();
      const to = document.getElementById("deck-title");
      if (to) title(to);
    }
    // The swap is in and painting resumes: the transition's frames are timed from here. Not under
    // Reduce Motion: its crossfade is the promised minimum, never the ladder's to remove.
    if (latest() && !root.classList.contains("reduce-motion")) stopTiming = change.measure?.();
    // `after` waits for the new screen within the whole hold, outside the callback.
    const done = () => {
      if (latest()) settle(entry);
    };
    if (rest)
      // Outside the callback nothing awaits it: an error in `after` is reported, not left unhandled.
      void rest.then(done).catch((error: unknown) => {
        console.error("frame: the screen change's scroll and focus failed", error);
      });
    else done();
  });
  // Set after `start`: the update may already have run (and committed) inside it.
  run.transition = transition;
  running = run;
  // `data-nav` and `data-screen-kind` stay until the next navigation sets them: the new screen's `data-enter` parts rise
  // under it (theme.css), and removing it here would cut a rise still running.
  void transition.finished
    .catch(() => undefined)
    .then(() => {
      stopTiming?.(latest());
      if (running !== run) return;
      running = null;
      untitle();
    });
}
