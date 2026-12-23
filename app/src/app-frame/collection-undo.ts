/**
 * The frame's collection Undo / Redo (UNDO-MENU-GLOBAL), loaded on first use by
 * `undo-fallback.ts`. Pending editor saves land first (`runBeforeUndo`), then the core undoes the
 * last change, this window's stale queries refresh (other windows refresh from `op_changes`) and a
 * toast names what was undone in the menu's words, in Study's sentence ("Undid {what}").
 */
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "../design/primitives/Toast";
import { STUDY_STRINGS } from "../features/study/strings";
import { ERROR_KINDS, errorSentence } from "../i18n/errors";
import { t as browserT } from "../i18n/ns/browser";
import { type AppError, type AppErrorKind, commands } from "../ipc/bindings";
import { applyChanges } from "../ipc/queries";
import { runBeforeUndo } from "../platform/before-undo";
import { isRefusedOp, refuseOpFor, showAnswerRefused } from "./undo-refusal";
import { opLabel } from "./undo-label";

const TOAST_ID = "collection-undo";

let queue: Promise<void> = Promise.resolve();

export interface UndoPlace {
  /** A window other than main: an answer is left to Study's own Undo (r1.2). */
  secondary: boolean;
}

/** Undoes or redoes the last collection change. Presses run one after another, never at once. */
export function runCollectionUndo(
  which: "undo" | "redo",
  client: QueryClient | undefined,
  place: UndoPlace = { secondary: false },
): Promise<void> {
  const next = queue.then(() => once(which, client, place));
  queue = next.catch(() => undefined);
  return next;
}

function isAppError(error: unknown): error is AppError {
  return (
    typeof error === "object" &&
    error !== null &&
    ERROR_KINDS.includes((error as { kind?: unknown }).kind as AppErrorKind)
  );
}

/** Says why nothing was undone, or nothing at all when there is nothing to say. */
function failed(which: "undo" | "redo", error: unknown): void {
  // Not an AppError (the backend went away mid-call) or no collection open (the profile
  // screen, NotFound): nothing useful to tell.
  if (!isAppError(error) || error.kind === "NotFound") return;
  // An empty stack is InvalidInput. Nothing to redo stays quiet: Redo is never greyed out
  // (the menu only drops the op name), and there is no "Nothing to redo" string.
  if (error.kind === "InvalidInput") {
    if (which === "undo") toast.show({ id: TOAST_ID, title: STUDY_STRINGS.actions.nothingToUndo });
    return;
  }
  toast.show({ id: TOAST_ID, title: errorSentence(error.kind), kind: "error" });
}

/** A refused answer (only ever asked for by a secondary window) says where to undo it. */
function refusedOrFailed(which: "undo" | "redo", error: unknown, secondary: boolean): void {
  if (secondary && isRefusedOp(error)) {
    showAnswerRefused(TOAST_ID);
    return;
  }
  failed(which, error);
}

async function once(
  which: "undo" | "redo",
  client: QueryClient | undefined,
  { secondary }: UndoPlace,
): Promise<void> {
  // A failed save (the Browser's editor throws) undoes nothing: the typing would be lost or the
  // undone note written over. The Browser's own "nothing was changed" sentence says so.
  try {
    await runBeforeUndo();
  } catch {
    toast.show({ id: TOAST_ID, title: browserT("browser.actions.failed"), kind: "error" });
    return;
  }
  // Read after the save: it may have added the change that is now on top.
  const status = await commands.collectionUndoStatus().catch((error: unknown) => ({
    status: "error" as const,
    error,
  }));
  if (status.status === "error") {
    failed(which, status.error);
    return;
  }
  const top = which === "undo" ? status.data.undo : status.data.redo;
  if (top === null) {
    failed(which, { kind: "InvalidInput", message: `nothing to ${which}` });
    return;
  }
  // Study in the main window keeps its own answer history and doesn't resync it from the
  // collection: an answer is undone (or redone) there, not from another window. The core checks
  // that against the top entry inside the same call as the undo (`refuseOp`), so an answer
  // written between the status read above and this call is refused too (R2).
  const refuseOp = refuseOpFor(secondary);
  let result: Awaited<ReturnType<typeof commands.collectionUndo>>;
  try {
    result = await (which === "undo"
      ? commands.collectionUndo(refuseOp, null)
      : commands.collectionRedo(refuseOp));
  } catch (error) {
    refusedOrFailed(which, error, secondary);
    return;
  }
  if (result.status === "error") {
    refusedOrFailed(which, result.error, secondary);
    return;
  }
  const out = result.data;
  if (client) await applyChanges(client, out.changes);
  // The op named as the menu named it ("Undid Answer Card" after "Undo Answer Card").
  const label = opLabel(out.op) ?? STUDY_STRINGS.ops.default;
  toast.show({
    id: TOAST_ID,
    title:
      which === "undo" ? STUDY_STRINGS.actions.undid(label) : STUDY_STRINGS.actions.redid(label),
    kind: "success",
  });
}
