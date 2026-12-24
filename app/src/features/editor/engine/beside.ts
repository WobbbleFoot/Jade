/**
 * A table or a line (`<hr>`) is one selectable block, and what is put in replaces a selection. A
 * field that starts or ends with one has it selected as soon as the caret goes there, so whatever
 * goes in by itself (a file, a recording, a formula) asks here for a place beside it first.
 */
import type { Editor } from "@tiptap/core";
import { NodeSelection, Selection, TextSelection, type Transaction } from "@tiptap/pm/state";

/** Whether `selection` is a whole table, a line or another block. */
export const isBlockSelected = (selection: Selection): boolean =>
  selection instanceof NodeSelection && selection.node.isBlock;

/**
 * Puts the caret right after the block that ends at `end`: in the text there, else in an empty line,
 * which stores nothing.
 */
export function caretAfter(tr: Transaction, end: number): Transaction {
  if (!tr.doc.resolve(end).nodeAfter?.isTextblock) {
    const line = tr.doc.type.schema.nodes["paragraph"]?.create();
    if (!line) return tr;
    tr.insert(end, line);
  }
  return tr.setSelection(TextSelection.create(tr.doc, end + 1));
}

/**
 * Moves the caret off a selected table or line, to right after it. The empty line it may need is
 * no edit: it is not reported, and no undo leads back to before it, with the block selected.
 */
export function leaveBlock(editor: Editor): void {
  const { selection, tr } = editor.state;
  if (!isBlockSelected(selection)) return;
  caretAfter(tr, selection.to).setMeta("addToHistory", false).setMeta("preventUpdate", true);
  editor.view.dispatch(tr);
}

/** Puts the caret after everything in the field, without taking the focus. */
export function caretToEnd(editor: Editor): void {
  const { doc, tr } = editor.state;
  editor.view.dispatch(tr.setSelection(Selection.atEnd(doc)));
  leaveBlock(editor);
}

/** Focuses the field with the caret after everything in it. */
export function focusEnd(editor: Editor): void {
  editor.commands.focus("end");
  leaveBlock(editor);
}
