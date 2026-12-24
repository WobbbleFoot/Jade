/**
 * What was typed and isn't saved when another collection opens (a profile switch, a restore). Every
 * screen starts again on the new one, so it is gone; the window says so, and goes on saying it: the
 * user may be looking at another window.
 */
import { toast } from "../design/primitives/toast-store";
import { hasUnsaved } from "../platform/leave";
import { STRINGS } from "./strings";

export { isForAnotherCollection } from "../ipc/invoke";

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
