/** Without strings, so Browse can use it and not load the note types manager's (NOTETYPE-SAFE). */
import type { AppError } from "../../ipc/bindings";

/**
 * A note type changed after the refused copy or mapping was loaded (core `update_notetype`,
 * `change_notetype`).
 */
export function isOutOfDate(error: AppError): boolean {
  const details = error.details ?? null;
  return (
    error.kind === "Conflict" &&
    typeof details === "object" &&
    details !== null &&
    !Array.isArray(details) &&
    details["code"] === "notetypeChanged"
  );
}
