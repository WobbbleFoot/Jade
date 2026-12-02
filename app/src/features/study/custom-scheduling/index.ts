/** P14.02b: the study session's hook into the custom scheduling script. */
import type { QueuedCard } from "../../../ipc/bindings";
import {
  CustomScheduler,
  type CustomizedStates,
  createIframeSandbox,
  type ScriptSandbox,
} from "./runner";

export interface ScriptCustomizer {
  customize(queued: QueuedCard): Promise<CustomizedStates | null>;
  /**
   * CUSTOM-SCRIPT-LIVE: re-reads the script. Resolves `true` when the text changed and the new
   * script is now the one that runs; `false` when it is unchanged, the read failed (the current
   * script stays), a newer refresh superseded this one, or the customizer was disposed.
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
      // Newest wins: an older answer arriving late never replaces a newer script.
      (next) => !disposed && mine === seq && swap(next),
      () => false,
    );
    return latest;
  };

  return {
    async customize(queued) {
      await (latest ?? reload());
      return scheduler && !disposed ? scheduler.customize(queued, deckName) : null;
    },
    refresh: reload,
    dispose() {
      disposed = true;
      sandbox?.reset();
      sandbox = null;
      scheduler = null;
    },
  };
}
