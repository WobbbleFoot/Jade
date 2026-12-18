/**
 * The words of Edit › Undo / Redo (UNDO-MENU-LABEL): "Undo Answer Card" while the last change is
 * an answer, plain "Undo" when there is nothing to undo or the change has no name of its own (a
 * plugin's `custom` op). Op names follow the reference source's undo labels
 * (rslib/src/ops.rs `Op::describe`).
 *
 * Loaded with the frame's headless mounts and its undo fallback, never in the startup chunk.
 */
import { t } from "../i18n/ns/ops";
import type { Op, UndoStatus } from "../ipc/bindings";
import { actionTitle } from "../platform/catalogue";
import { STRINGS } from "./strings";

/** The ops that can sit on the undo stack (`skipUndo` clears it instead). */
type StackOp = Exclude<Op, { custom: string } | "skipUndo">;

/** An op's own name ("Answer Card"), or null when it has none. `ops.json` covers every `StackOp`. */
export function opLabel(op: Op): string | null {
  if (typeof op !== "string" || op === "skipUndo") return null;
  // The template type names every `StackOp`: a variant missing from ops.json fails tsc here.
  const key: `ops.${StackOp}` = `ops.${op}`;
  return t(key);
}

export interface UndoMenuText {
  undo: string;
  redo: string;
}

/** The two menu texts for an undo status (null: unknown, e.g. no collection open). */
export function undoMenuText(status: UndoStatus | null): UndoMenuText {
  const undo = status?.undo ? opLabel(status.undo) : null;
  const redo = status?.redo ? opLabel(status.redo) : null;
  return {
    undo: undo === null ? actionTitle("undo") : STRINGS.menu.undoAction(undo),
    redo: redo === null ? actionTitle("redo") : STRINGS.menu.redoAction(redo),
  };
}
