/**
 * Bulk-action plumbing (P11.10): selection → card/note ids (via core search), and `useBulkOp`,
 * which runs a mutating command and shows an undo toast.
 *
 * `useBulkOp` mirrors P09.02b's `useMutationOp(run, { undoToast })` (not on main yet): when it
 * merges, swap the body for `useMutationOp` — the call sites stay the same.
 */
import { useState } from "react";
import { refuseOpFor, showUndoRefused } from "../../app-frame/undo-refusal";
import { currentWindowKind } from "../../platform";
import { toast } from "../../design/primitives/toast-store";
import {
  type AppError,
  type BrowserMode,
  type CardId,
  commands,
  type NoteId,
  type OpOutput,
} from "../../ipc/bindings";
import { toastOp } from "../../ipc/undo-offer";
import type { Result } from "../maintenance/api";
import { isOutOfDate } from "../notetypes/outOfDate";
import { ACTIONS } from "./actions-strings";
import type { Stale } from "./pages";

export type BulkApi = Pick<
  typeof commands,
  | "searchCards"
  | "searchNotes"
  | "browserCardIdsOfNotes"
  | "collectionUndo"
  | "decksTree"
  | "browserSetDeck"
  | "browserAddTags"
  | "browserRemoveTags"
  | "browserClearTags"
  | "browserToggleMark"
  | "browserFindAndReplace"
  | "browserFindReplaceTag"
  | "schedulerSetFlag"
  | "schedulerBuryOrSuspend"
  | "schedulerUnsuspend"
  | "schedulerForget"
  | "schedulerSetDueDate"
  | "schedulerReposition"
  | "notesRemove"
  | "notesGet"
  | "notetypesNames"
  | "notetypesGet"
  | "notetypesChange"
  | "notetypesChangeDefaults"
  | "notesFindDuplicates"
>;

export const defaultBulkApi: BulkApi = commands;

/**
 * The selection as card ids or note ids. Core converts between them, so React never needs to
 * know which cards belong to which note. Notes become cards in the given (table) order, each
 * note's cards by id, as the reference's `card_ids_of_notes` (rslib storage/card/mod.rs): notes-mode
 * Reposition and Forget keep the table order (REPOSITION-NOTES-ORDER). A `nid:` search would
 * return database order.
 */
export async function selectionIds(
  api: BulkApi,
  mode: BrowserMode,
  ids: readonly number[],
  want: "cards" | "notes",
): Promise<Result<number[]>> {
  if (ids.length === 0) return { status: "ok", data: [] };
  if (want === mode) return { status: "ok", data: [...ids] };
  return want === "notes"
    ? api.searchNotes(`cid:${ids.join(",")}`, "none")
    : api.browserCardIdsOfNotes([...ids]);
}

/** Light format check of a set-due-date string; core does the real parsing. */
export function validDueDays(text: string): boolean {
  return /^\s*\d+(\s*-\s*\d+)?\s*!?\s*$/.test(text);
}

/** Parses "tag1 tag2" input into a normalised space-separated list (no empties). */
export function tagList(text: string): string {
  return text
    .split(/\s+/)
    .filter((t) => t !== "")
    .join(" ");
}

type OpResult = Promise<
  { status: "ok"; data: OpOutput<unknown> } | { status: "error"; error: AppError } | Stale
>;

/**
 * Runs one bulk op: busy flag, error state, undo toast (`toastOp`), then `onDone` so the
 * Browser can re-run its search. Returns true on success. An op that finds its rows gone answers
 * `stale` and changes nothing.
 */
export function useBulkOp(api: BulkApi, onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppError | null>(null);

  const run = async (op: () => OpResult, title: (count: number) => string) => {
    setBusy(true);
    setError(null);
    let r: Awaited<OpResult>;
    try {
      r = await op();
    } catch (e) {
      r = { status: "error", error: { kind: "Internal", message: String(e) } };
    }
    setBusy(false);
    if (r.status === "stale") {
      toast.show({ title: ACTIONS.stale, kind: "error" });
      return false;
    }
    if (r.status === "error") {
      setError(r.error);
      const title = isOutOfDate(r.error) ? ACTIONS.outOfDate : ACTIONS.failed;
      toast.show({ title, kind: "error" });
      return false;
    }
    const output = r.data.output;
    const count = typeof output === "number" ? output : 0;
    toastOp(r.data, title(count), {
      label: ACTIONS.undo,
      onUndo: (step) => {
        void api.collectionUndo(refuseOpFor(currentWindowKind() !== "main"), step).then((r) => {
          if (r.status === "error") showUndoRefused(r.error);
          onDone();
        });
      },
    });
    onDone();
    return true;
  };

  const clearError = () => {
    setError(null);
  };
  return { busy, error, run, clearError };
}

export type BulkRunner = ReturnType<typeof useBulkOp>;
export type { CardId, NoteId };
