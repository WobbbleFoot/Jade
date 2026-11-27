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
  /** Removes the sandbox frame (the reviewer unmounted). */
  dispose(): void;
}

/**
 * Loads the script once (config `cardStateCustomizer`), creates the sandbox only when a script is
 * set, and runs it per card. A failed load means "no script".
 */
export function scriptCustomizer(
  load: () => Promise<string>,
  deckName: string,
  makeSandbox: () => ScriptSandbox = () => createIframeSandbox(),
): ScriptCustomizer {
  let sandbox: ScriptSandbox | null = null;
  let scheduler: Promise<CustomScheduler | null> | null = null;
  let disposed = false;
  return {
    async customize(queued) {
      scheduler ??= load().then(
        (script) => {
          if (disposed || script.trim() === "") return null;
          sandbox = makeSandbox();
          return new CustomScheduler(script, sandbox);
        },
        () => null,
      );
      const s = await scheduler;
      return s && !disposed ? s.customize(queued, deckName) : null;
    },
    dispose() {
      disposed = true;
      sandbox?.reset();
    },
  };
}
