/** P14.02b: the study session's hook into the custom scheduling script. */
import type { QueuedCard } from "../../../ipc/bindings";
import {
  CustomScheduler,
  type CustomizedStates,
  createIframeSandbox,
  type ScriptSandbox,
} from "./runner";

export interface ScriptCustomizer {
  /**
   * Resolves `null` when no script is set or it threw or returned bad output (keep the core's
   * states; safe to cache: the same states fail the same way). Rejects when the run timed out or
   * was cut short (a warning was logged), or a script read that may still apply new text is past
   * the load timeout and hasn't answered yet (warned once per read): the core's states apply and
   * the caller must not keep that fallback.
   */
  customize(queued: QueuedCard): Promise<CustomizedStates | null>;
  /**
   * CUSTOM-SCRIPT-LIVE: re-reads the script. Resolves `true` when the text changed and the new
   * script is now the one that runs; `false` when it is unchanged, the read failed (the current
   * script stays), a newer refresh already applied its text, the customizer was disposed, or the
   * read had timed out on a card and `onLateApply` was called for it instead.
   */
  refresh(): Promise<boolean>;
  /** Removes the sandbox frame (the reviewer unmounted). */
  dispose(): void;
}

/** How long `customize` waits for a script read (STUDY-BACKSTOP-FOLLOW Q3). */
export const LOAD_TIMEOUT_MS = 5000;

/**
 * Loads the script (config `cardStateCustomizer`) on first use or on `refresh()`, creates the
 * sandbox only when a script is set, and runs it per card. A failed first load means "no script";
 * a failed refresh keeps the script already loaded.
 */
export function scriptCustomizer(
  load: () => Promise<string>,
  deckName: string,
  makeSandbox: () => ScriptSandbox = () => createIframeSandbox(),
  {
    loadTimeoutMs = LOAD_TIMEOUT_MS,
    warn = (m) => {
      console.warn(m);
    },
    onLateApply,
  }: {
    loadTimeoutMs?: number;
    warn?: (message: string) => void;
    /**
     * A read that timed out and so rejected a `customize` applied changed text later: the cards
     * that ran without it should run again (the study screen calls `session.recustomize()`).
     */
    onLateApply?: () => void;
  } = {},
): ScriptCustomizer {
  /** The text that runs now; `null` until a load has succeeded. */
  let text: string | null = null;
  let sandbox: ScriptSandbox | null = null;
  let scheduler: CustomScheduler | null = null;
  /**
   * Loads not settled yet, by `seq`. `customize` waits for those newer than the applied one
   * (CUSTOM-SCRIPT-RECONCILE: an older load can still apply new text after a newer one failed);
   * an older one can never apply, so it is not waited for. A load stays here until it settles,
   * also past its timeout (`timedOut`), so no card is cached from a load that may still apply new
   * text (r1 Must 2). `rejected`: a customize was rejected because of it.
   */
  const pending = new Map<
    number,
    { capped: Promise<unknown>; timedOut: boolean; rejected: boolean }
  >();
  let seq = 0;
  /** The `seq` of the load whose text runs now. */
  let applied = 0;
  let disposed = false;

  const swap = (next: string): boolean => {
    if (next === text) return false;
    text = next;
    sandbox?.reset();
    sandbox = null;
    scheduler = null;
    if (next.trim() !== "") {
      sandbox = makeSandbox();
      scheduler = new CustomScheduler(next, sandbox);
    }
    return true;
  };

  const reload = (): Promise<boolean> => {
    seq += 1;
    const mine = seq;
    const entry = {
      capped: Promise.resolve() as Promise<unknown>,
      timedOut: false,
      rejected: false,
    };
    const done = load().then(
      // Newest wins: an older answer arriving late never replaces a newer script, but it still
      // applies while the newer load is pending (that one may fail and must not lose the text).
      (next) => {
        if (disposed || mine < applied) return false;
        applied = mine;
        const changed = swap(next);
        // Cards ran without this text because it came late: they run again, once (so the
        // caller of `refresh` is told false and doesn't re-run them too).
        if (changed && entry.rejected && onLateApply) {
          onLateApply();
          return false;
        }
        return changed;
      },
      () => false,
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    entry.capped = Promise.race([
      done,
      new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          entry.timedOut = true;
          // Only a read that can still apply is worth a warning.
          if (!disposed && mine > applied)
            warn(
              `Custom scheduling script read timed out (load timeout, ${String(loadTimeoutMs)} ms); cards use the original states until it answers.`,
            );
          resolve();
        }, loadTimeoutMs);
      }),
    ]).finally(() => {
      clearTimeout(timer);
    });
    pending.set(mine, entry);
    void done.finally(() => pending.delete(mine));
    return done;
  };

  return {
    async customize(queued) {
      if (seq === 0 && !disposed) void reload();
      // Loads may start or apply while we wait: the wait list is rebuilt after every wake-up, and
      // the card runs once no load that could still apply is pending.
      for (;;) {
        if (disposed) return null;
        const waiting = [...pending].filter(([s]) => s > applied).map(([, e]) => e);
        if (waiting.length === 0) break;
        const late = waiting.filter((e) => e.timedOut);
        if (late.length > 0) {
          // The late text still applies when it arrives (then `onLateApply`); until then this
          // card keeps the core's states, not cached, and retries on its next showing.
          for (const e of late) e.rejected = true;
          throw new Error("script load timeout");
        }
        await Promise.race(waiting.map((e) => e.capped));
      }
      if (!scheduler) return null; // includes a dispose during the wait (it clears `scheduler`)
      return scheduler.attempt(queued, deckName);
    },
    refresh: () => (disposed ? Promise.resolve(false) : reload()),
    dispose() {
      disposed = true;
      sandbox?.reset();
      sandbox = null;
      scheduler = null;
    },
  };
}
