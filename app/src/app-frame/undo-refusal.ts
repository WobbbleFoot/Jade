/**
 * A secondary window never undoes an answer (UNDO-MENU r2): it passes `refuseOp: "answerCard"` and
 * core answers a refusal with a `Conflict` carrying `details.reason = "refusedOp"`. Only that
 * marker means "refused"; any other `Conflict` is an ordinary failure.
 */
import { toast } from "../design/primitives/toast-store";
import type { AppError } from "../ipc/bindings";
import { STRINGS } from "./strings";

/** The `refuseOp` of a window's undo calls: an answer is left to the main window's Study. */
export function refuseOpFor(secondary: boolean): "answerCard" | null {
  return secondary ? "answerCard" : null;
}

/** Whether core refused the undo/redo because the entry was the one asked to be refused. */
export function isRefusedOp(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { kind, details } = error as Partial<AppError>;
  return (
    kind === "Conflict" &&
    typeof details === "object" &&
    details !== null &&
    (details as { reason?: unknown }).reason === "refusedOp"
  );
}

/** The one toast a refusal shows. */
export function showAnswerRefused(id?: string): void {
  toast.show({ ...(id ? { id } : {}), title: STRINGS.undo.answerFromMain });
}
