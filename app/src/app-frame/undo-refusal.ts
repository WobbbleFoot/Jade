/**
 * A secondary window never undoes an answer (UNDO-MENU r2): it passes `refuseOp: "answerCard"` and
 * core answers a refusal with a `Conflict` carrying `details.reason = "refusedOp"`. Only that
 * marker means "refused"; any other `Conflict` is an ordinary failure.
 *
 * A toast's Undo passes the number of its own entry as `onlyStep` (UNDO-STEP); when something newer
 * was done, core refuses in the same way with `"notLatest"`.
 */
import { toast } from "../design/primitives/toast-store";
import type { AppError } from "../ipc/bindings";
import { STRINGS } from "./strings";

/** The `refuseOp` of a window's undo calls: an answer is left to the main window's Study. */
export function refuseOpFor(secondary: boolean): "answerCard" | null {
  return secondary ? "answerCard" : null;
}

/** Whether `error` is a `Conflict` with `details.reason = reason`. */
export function refusedFor(
  error: unknown,
  reason: "refusedOp" | "notLatest" | "anotherCollection",
): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { kind, details } = error as Partial<AppError>;
  return (
    kind === "Conflict" &&
    typeof details === "object" &&
    details !== null &&
    (details as { reason?: unknown }).reason === reason
  );
}

/** Whether core refused the undo/redo because the entry was the one asked to be refused. */
export function isRefusedOp(error: unknown): boolean {
  return refusedFor(error, "refusedOp");
}

/** The one toast a refusal shows. */
export function showAnswerRefused(id?: string): void {
  toast.show({ ...(id ? { id } : {}), title: STRINGS.undo.answerFromMain });
}

/** Says why core refused a toast's Undo. False (and no toast) when `error` is another failure. */
export function showUndoRefused(error: unknown, id?: string): boolean {
  if (isRefusedOp(error)) showAnswerRefused(id);
  else if (refusedFor(error, "notLatest"))
    toast.show({ ...(id ? { id } : {}), title: STRINGS.undo.notLatest });
  else return false;
  return true;
}
