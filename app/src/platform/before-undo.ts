/**
 * Work that must finish before a collection Undo or Redo runs (UNDO-MENU-GLOBAL). The open
 * editor is saved first, as the reference app does, so a menu Undo within an autosave's delay
 * never loses the typing or has it written back over the undone note. A screen with pending
 * writes registers its flush here (the Browser registers its editor's `saveNow`); the frame's
 * undo fallback awaits `runBeforeUndo()` first.
 *
 *   useEffect(() => registerBeforeUndo(saveNow), [saveNow]);
 */

const hooks = new Set<() => Promise<unknown>>();

/** Registers `fn` to run before every collection Undo/Redo. Returns its unregister function. */
export function registerBeforeUndo(fn: () => Promise<unknown>): () => void {
  hooks.add(fn);
  return () => {
    hooks.delete(fn);
  };
}

/** Runs every registered hook, one after another in registration order. A failure propagates. */
export async function runBeforeUndo(): Promise<void> {
  for (const fn of [...hooks]) await fn();
}
