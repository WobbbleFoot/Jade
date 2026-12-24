/**
 * What was typed and isn't saved when another collection opens (a profile switch, a restore). Every
 * screen starts again on the new one, so it is gone; the window says so, and goes on saying it: the
 * user may be looking at another window.
 */
import { toast } from "../design/primitives/toast-store";
import type { AppError } from "../ipc/bindings";
import { hasUnsaved } from "../platform/leave";
import { STRINGS } from "./strings";
import { refusedFor } from "./undo-refusal";

/**
 * The shell refused the command: another collection opened while it waited (`docs/contracts/ipc.md`).
 * The screen is about to start again. What core has under the same id now isn't what it shows, and
 * the next command would be accepted by the new collection: nothing is retried, and no further step
 * is sent.
 */
export function isForAnotherCollection(error: Partial<AppError> | undefined): boolean {
  return refusedFor(error, "anotherCollection");
}

export function showNotSaved(): void {
  toast.show({
    id: "edits-lost",
    title: STRINGS.notSaved.title,
    description: STRINGS.notSaved.body,
    kind: "error",
    duration: Infinity,
  });
}

/** Another collection is open: the screens on show are about to go. */
export function tellOfLostEdits(): void {
  if (hasUnsaved()) showNotSaved();
}
