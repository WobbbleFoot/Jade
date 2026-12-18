/**
 * BROWSE-EDIT R2/R4: every op the Browser runs (bulk actions, Find and Replace, Change Note Type,
 * the undo toast's Undo) first waits for the inspector's `saveNow()`, as the reference editor
 * does before an op (ts/routes/editor/NoteEditor.svelte:439-452), so the op works on the note as
 * edited and the reload after it has nothing stale to write back.
 */
import { saveOpenEditors } from "../editor/useAutosave";

/** Commands that only read: they run as they are. Any other command is an op and saves first. */
const READS: ReadonlySet<string> = new Set([
  "searchCards",
  "searchNotes",
  "decksTree",
  "notesGet",
  "notetypesNames",
  "notetypesGet",
  "notesFindDuplicates",
]);

/** Whether an inspector edit landed since the Browser's last op (read by the toast's Undo). */
export class EditedSinceOp {
  private edited = false;
  get value(): boolean {
    return this.edited;
  }
  /** An edit landed. */
  mark(): void {
    this.edited = true;
  }
  /** An op (or its undo) ran. */
  clear(): void {
    this.edited = false;
  }
}

/**
 * `api` whose ops wait for the open editor's save. An op does not run while that save failed
 * (the editor shows why and keeps the edit). The toast's Undo is skipped when an edit landed
 * since the op (`editedSinceOp`, or the save it just waited for): undoing would revert the edit
 * under the op's name, and Edit › Undo undoes the newest change with its own label.
 */
export function saveFirst<A extends object>(api: A, editedSinceOp: EditedSinceOp): A {
  return new Proxy(api, {
    get(target, name, receiver) {
      const value: unknown = Reflect.get(target, name, receiver);
      if (typeof name !== "string" || typeof value !== "function" || READS.has(name)) return value;
      return async (...args: unknown[]) => {
        const saved = await saveOpenEditors();
        if (name === "collectionUndo" && (saved === "saved" || editedSinceOp.value))
          return { status: "ok", data: null };
        if (saved === "failed")
          return { status: "error", error: { kind: "Conflict", message: "unsaved edit" } };
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}
