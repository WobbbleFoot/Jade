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
   * Resolves `null` when no script is set (keep the core's states; safe to cache). Rejects when
   * the script failed (timeout, throw, reset, bad output; a warning was logged): the core's states
   * apply and the caller must not keep that fallback.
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

/**
 * Loads the script (config `cardStateCustomizer`) on first use or on `refresh()`, creates the
 * sandbox only when a script is set, and runs it per card. A failed first load means "no script";
 * a failed refresh keeps the script already loaded.
 */
export function scriptCustomizer(
  load: () => Promise<string>,
  deckName: string,
  makeSandbox: () => ScriptSandbox = () => createIframeSandbox(),
): ScriptCustomizer {
  /** The text that runs now; `null` until a load has succeeded. */
  let text: string | null = null;
  let sandbox: ScriptSandbox | null = null;
  let scheduler: CustomScheduler | null = null;
  /** The newest load in flight (or done); `customize` waits for it. */
  let latest: Promise<boolean> | null = null;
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
    latest = load().then(
      // Newest wins: an older answer arriving late never replaces a newer script, but it still
      // applies while the newer load is pending (that one may fail and must not lose the text).
      (next) => {
        if (disposed || mine < applied) return false;
        applied = mine;
        return swap(next);
      },
      () => false,
    );
    return latest;
  };

  return {
    async customize(queued) {
      // A newer load may start while we wait: run with the script of the newest one.
      let awaited: Promise<boolean>;
      do {
        awaited = latest ?? reload();
        await awaited;
      } while (awaited !== latest);
      if (!scheduler || disposed) return null;
      const result = await scheduler.customize(queued, deckName);
      // `scheduler` only exists for a non-empty script, so `null` here means the run failed.
      if (!result) throw new Error("custom scheduling script failed");
      return result;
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
