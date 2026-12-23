/**
 * The one place that decides whether a finished operation may offer Undo (UNDO-RIGHT).
 *
 * Core pushes no undo entry for an op that changed nothing (`transact` in
 * crates/core/src/undo/mod.rs), so an Undo offered for it would revert the change before it,
 * which can be a review.
 */
import { toast, type ToastOptions } from "../design/primitives/toast-store";
import type { OpOutput } from "./bindings";

/** Whether core kept an undo entry for this op. */
export function canUndo({ changes, op }: Pick<OpOutput<unknown>, "changes" | "op">): boolean {
  return op !== "skipUndo" && Object.values(changes).some(Boolean);
}

/** Shows an op's result, with an Undo action only when there is something of its own to undo. */
export function toastOp(
  out: Pick<OpOutput<unknown>, "changes" | "op">,
  title: string,
  undo: { label: string; onUndo: () => void },
  options: Omit<ToastOptions, "title" | "action"> = {},
): void {
  if (canUndo(out)) toast.undoable(title, undo, options);
  else toast.show({ ...options, title });
}
