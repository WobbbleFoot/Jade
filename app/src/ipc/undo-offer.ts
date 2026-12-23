/**
 * The one place that decides whether a finished operation may offer Undo (UNDO-RIGHT).
 *
 * Core numbers every undo entry and names the op's own in `undoStep`: null when it left none (it
 * changed nothing), so there is nothing of its own to undo. `onUndo` gets the number and passes it
 * as `onlyStep`; core then refuses when a newer change is on top, which can be a review.
 */
import { toast, type ToastOptions } from "../design/primitives/toast-store";
import type { OpOutput } from "./bindings";

/** Shows an op's result, with an Undo action only when there is something of its own to undo. */
export function toastOp(
  { undoStep }: Pick<OpOutput<unknown>, "undoStep">,
  title: string,
  { label, onUndo }: { label: string; onUndo: (step: number) => void },
  options: Omit<ToastOptions, "title" | "action"> = {},
): void {
  if (undoStep === null) toast.show({ ...options, title });
  else
    toast.undoable(
      title,
      {
        label,
        onUndo: () => {
          onUndo(undoStep);
        },
      },
      options,
    );
}
