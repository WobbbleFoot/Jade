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
   * script stays), a newer refresh already applied its text, or the customizer was disposed.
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
  }: { loadTimeoutMs?: number; warn?: (message: string) => void } = {},
): ScriptCustomizer {
  /** The text that runs now; `null` until a load has succeeded. */
  let text: string | null = null;
  let sandbox: ScriptSandbox | null = null;
  let scheduler: CustomScheduler | null = null;
  /**
   * Loads not settled yet, by `seq`, each capped at the load timeout. `customize` waits for those
   * newer than the applied one (CUSTOM-SCRIPT-RECONCILE: an older load can still apply new text
   * after a newer one failed); an older one can never apply, so it is not waited for. A load stays
   * here until it settles, also past its timeout, so no card is cached from a load that may still
   * apply new text (r1 Must 2).
   */
  const pending = new Map<number, Promise<"settled" | "timeout">>();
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
    const done = load().then(
      // Newest wins: an older answer arriving late never replaces a newer script, but it still
      // applies while the newer load is pending (that one may fail and must not lose the text).
      (next) => {
        if (disposed || mine < applied) return false;
        applied = mine;
        return swap(next);
      },
      () => false,
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const capped = Promise.race([
      done.then(() => "settled" as const),
      new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => {
          warn(
            `Custom scheduling script read timed out (load timeout, ${String(loadTimeoutMs)} ms); cards use the original states until it answers.`,
          );
          resolve("timeout");
        }, loadTimeoutMs);
      }),
    ]).finally(() => {
      clearTimeout(timer);
    });
    pending.set(mine, capped);
    void done.finally(() => pending.delete(mine));
    return done;
  };

  return {
    async customize(queued) {
      if (disposed) return null;
      if (seq === 0) void reload();
      // A new load may start while we wait: run once no load that could still apply is pending.
      for (;;) {
        const waiting = [...pending].filter(([s]) => s > applied).map(([, p]) => p);
        if (waiting.length === 0) break;
        // The late text still applies when it arrives; this card retries on its next showing.
        if ((await Promise.all(waiting)).includes("timeout"))
          throw new Error("script load timeout");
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
