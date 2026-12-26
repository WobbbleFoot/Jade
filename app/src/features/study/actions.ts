/**
 * Reviewer actions (P11.05, DESIGN_SYSTEM §5.3): bury, suspend, flag, mark, delete, undo/redo.
 * Each one is a single backend command (the core does the work, records undo and reports what
 * changed); the reviewer then shows a toast, with Undo where it applies, and reloads its queue if
 * the card left it (a flag or a mark leaves the card and its side on screen).
 * No scheduling here.
 */
import type { CardId, Flag, MenuAction, NoteId, Op } from "../../ipc/bindings";
import { commands } from "../../ipc/bindings";
import { actionShortcut, MENU_ACTIONS } from "../../platform/catalogue";
import { matchesShortcut } from "../../platform/shortcuts";
import type { Platform } from "../../design/theme";
import { STUDY_STRINGS } from "./strings";

export type ReviewerActionsApi = Pick<
  typeof commands,
  | "schedulerBuryOrSuspend"
  | "schedulerBuryNotes"
  | "schedulerSetFlag"
  | "browserAddTags"
  | "browserRemoveTags"
  | "notesGet"
  | "notesCardIds"
  | "notesRemove"
  | "collectionUndo"
  | "collectionRedo"
>;

export const ipcReviewerActions: ReviewerActionsApi = commands;

/** Flag colours by `cards.flags` low bits (0 = none). */
export const FLAGS: readonly Flag[] = [
  "none",
  "red",
  "orange",
  "green",
  "blue",
  "pink",
  "turquoise",
  "purple",
];

export const FLAG_ACTIONS: Readonly<Partial<Record<MenuAction, Flag>>> = {
  flagRed: "red",
  flagOrange: "orange",
  flagGreen: "green",
  flagBlue: "blue",
  flagPink: "pink",
  flagTurquoise: "turquoise",
  flagPurple: "purple",
};

/** The card's flag from `cards.flags`. */
export function flagOf(flags: number): Flag {
  return FLAGS[flags & 0b111] ?? "none";
}

/** Choosing the card's current flag again clears it (the reference behaviour). */
export function nextFlag(current: Flag, chosen: Flag): Flag {
  return current === chosen ? "none" : chosen;
}

/** Reviewer-only aliases on top of the catalogue: Z = Undo, F5 = Replay (§5.3). */
const ALIASES: Readonly<Record<string, MenuAction>> = { z: "undo", Z: "undo", F5: "replayAudio" };

export interface ActionKey {
  key: string;
  /** The physical key (`KeyboardEvent.code`): digits and non-Latin layouts are matched by it. */
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/**
 * The menu action for a key pressed in the reviewer (window or card frame). `aliasesOnly` is for
 * window keys, which the app's keyboard layer already maps through the catalogue.
 */
export function reviewerActionForKey(
  e: ActionKey,
  platform: Platform,
  aliasesOnly = false,
): MenuAction | null {
  if (!e.ctrlKey && !e.metaKey && !e.altKey) {
    const alias = ALIASES[e.key];
    if (alias && (e.key !== "Z" || e.shiftKey)) return alias;
  }
  if (aliasesOnly) return null;
  const event = { ...e, code: e.code ?? "" };
  for (const action of MENU_ACTIONS) {
    const shortcut = actionShortcut(action, platform);
    if (shortcut && matchesShortcut(shortcut, event, platform)) return action;
  }
  return null;
}

/**
 * Actions card JavaScript may never trigger by forging a `key` message (A-P11.04). Show Answer and
 * the four answers are here too: Space and 1-4 reach the session only through the reviewer's own
 * key path (which rate-limits frame grades), never through a bus action.
 */
const FRAME_FORBIDDEN: readonly MenuAction[] = [
  "undo",
  "redo",
  "deleteNote",
  "showAnswer",
  "answerAgain",
  "answerHard",
  "answerGood",
  "answerEasy",
];

/**
 * The Ctrl/Meta/Alt chords the frame may send: the seven flags, which can be undone, and Browse and
 * Find, which change nothing. No native menu takes these from a focused card (KEYS-GUARD).
 */
const FRAME_CHORDS: ReadonlySet<MenuAction> = new Set<MenuAction>([
  ...(Object.keys(FLAG_ACTIONS) as MenuAction[]),
  "openBrowse",
  "find",
]);

/**
 * The menu action for a key that arrived from the card frame. Treated as if card JS could forge
 * these (ADR-0006), so: never undo, redo or delete, which reach beyond the card on screen, and no
 * Ctrl/Meta/Alt chord (those belong to the app's own keyboard layer) but `FRAME_CHORDS`.
 */
export function frameActionForKey(e: ActionKey, platform: Platform): MenuAction | null {
  const action = reviewerActionForKey(e, platform);
  if (action === null) return null;
  if (e.ctrlKey || e.metaKey || e.altKey) return FRAME_CHORDS.has(action) ? action : null;
  return FRAME_FORBIDDEN.includes(action) ? null : action;
}

export interface ActionTarget {
  cardId: CardId;
  noteId: NoteId;
  flags: number;
}

export interface ActionOutcome {
  /** Toast text. */
  message: string;
  /** The card left the queue or the queue changed: the reviewer reloads from its head. */
  reload: boolean;
  /** The card's new `cards.flags`, when a flag was set (the card stays on screen). */
  flags?: number;
  /** The action's own undo entry, for the toast's Undo; null offers none. */
  undoStep: number | null;
}

type Res<T> = { status: "ok"; data: T } | { status: "error"; error: { message: string } };

async function ok<T>(r: Promise<Res<T>>): Promise<T> {
  const res = await r;
  if (res.status === "error") throw new Error(res.error.message, { cause: res.error });
  return res.data;
}

/**
 * Undoing or redoing these leaves the queue alone, as doing them does (the reference's
 * `requires_study_queue_rebuild`, rslib/src/ops.rs): only the card on show is read again.
 */
const KEEPS_QUEUE: ReadonlySet<Op> = new Set<Op>([
  "setFlag",
  "addTags",
  "removeTagsFromNotes",
  "toggleMark",
]);

/** The tag that marks a note (the reference's MARKED_TAG). */
const MARKED_TAG = "marked";

/** Undo toast wording for an op ("Undid Bury"). */
function opLabel(op: Op): string {
  const labels: Readonly<Partial<Record<string, string>>> = STUDY_STRINGS.ops;
  return typeof op === "string"
    ? (labels[op] ?? STUDY_STRINGS.ops.default)
    : STUDY_STRINGS.ops.default;
}

/**
 * Runs a card/note action. Throws on backend errors (the caller shows an error toast). `saved`
 * runs once the change is written: a saved change ends the collection's redo chain.
 */
export async function runCardAction(
  api: ReviewerActionsApi,
  action: MenuAction,
  target: ActionTarget,
  saved: () => void = () => undefined,
): Promise<ActionOutcome | null> {
  const s = STUDY_STRINGS.actions;
  const write = async <T>(r: Promise<Res<T>>): Promise<T> => {
    const data = await ok(r);
    saved();
    return data;
  };
  const flag = FLAG_ACTIONS[action];
  if (flag) {
    const next = nextFlag(flagOf(target.flags), flag);
    const done = await write(api.schedulerSetFlag([target.cardId], next));
    return {
      message: next === "none" ? s.flagCleared : s.flagged(STUDY_STRINGS.flags[next]),
      reload: false,
      flags: (target.flags & ~0b111) | FLAGS.indexOf(next),
      undoStep: done.undoStep,
    };
  }
  switch (action) {
    case "buryCard": {
      const done = await write(api.schedulerBuryOrSuspend([target.cardId], "buryUser"));
      return { message: s.buriedCard, reload: true, undoStep: done.undoStep };
    }
    case "buryNote": {
      const done = await write(api.schedulerBuryNotes([target.noteId]));
      return { message: s.buriedNote, reload: true, undoStep: done.undoStep };
    }
    case "suspendCard": {
      const done = await write(api.schedulerBuryOrSuspend([target.cardId], "suspend"));
      return { message: s.suspendedCard, reload: true, undoStep: done.undoStep };
    }
    case "suspendNote": {
      const ids = await ok(api.notesCardIds(target.noteId));
      const done = await write(api.schedulerBuryOrSuspend(ids, "suspend"));
      return { message: s.suspendedNote, reload: true, undoStep: done.undoStep };
    }
    case "toggleMark": {
      // Like the reference reviewer (reviewer.py:1106-1121): read has_tag, then add or remove the
      // tag. Reading first means a failed read writes nothing, and the toast names what happened.
      const note = await ok(api.notesGet(target.noteId));
      const wasMarked = note?.tags.some((t) => t.toLowerCase() === MARKED_TAG) ?? false;
      const done = await write(
        wasMarked
          ? api.browserRemoveTags([target.noteId], MARKED_TAG)
          : api.browserAddTags([target.noteId], MARKED_TAG),
      );
      return { message: wasMarked ? s.unmarked : s.marked, reload: false, undoStep: done.undoStep };
    }
    case "deleteNote": {
      const done = await write(api.notesRemove([target.noteId]));
      return { message: s.deletedNote, reload: true, undoStep: done.undoStep };
    }
    default:
      return null;
  }
}

/** Undo or redo the last collection change; `onlyStep` undoes that entry or nothing. */
export async function runUndo(
  api: ReviewerActionsApi,
  which: "undo" | "redo",
  onlyStep: number | null = null,
): Promise<ActionOutcome & { answer: boolean; flag: boolean }> {
  const out = await ok(
    which === "undo" ? api.collectionUndo(null, onlyStep) : api.collectionRedo(null),
  );
  const label = opLabel(out.op);
  return {
    message:
      which === "undo" ? STUDY_STRINGS.actions.undid(label) : STUDY_STRINGS.actions.redid(label),
    reload: !KEEPS_QUEUE.has(out.op),
    undoStep: null,
    /** The change undone or redone was an answer (the session bar counts it again or not). */
    answer: out.op === "answerCard",
    flag: out.op === "setFlag",
  };
}
