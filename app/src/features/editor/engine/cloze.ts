/**
 * Cloze commands (ANALYSIS §12; DESIGN_SYSTEM §5.4). Cloze markers stay plain text in the
 * document, exactly as collections store them: `{{c1::answer}}` or `{{c1::answer::hint}}`.
 *
 * Numbering matches the reference editor (ANALYSIS §12): the highest `cN` across *all* fields of the note, plus one
 * for "new number" (⌘⇧C), or unchanged for "same number" (⌥⌘⇧C); never below 1.
 */
import { Extension } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    fieldCloze: {
      /** Wraps the selection in `{{cN::…}}`, N = highest + 1 (or `same` → highest). */
      wrapCloze: (options?: { same?: boolean }) => ReturnType;
    };
  }
}

const CLOZE_NUMBER_RE = /\{\{c(\d+)::/g;

/** The highest cloze number used in the given texts (0 when there is none). */
export function highestCloze(texts: readonly string[]): number {
  let highest = 0;
  for (const text of texts) {
    for (const match of text.matchAll(CLOZE_NUMBER_RE)) {
      const n = Number(match[1]);
      if (Number.isSafeInteger(n) && n > highest) highest = n;
    }
  }
  return highest;
}

/** The number the next cloze gets (reference: `getCurrentHighestCloze`). */
export function nextClozeNumber(texts: readonly string[], same: boolean): number {
  const highest = highestCloze(texts);
  return Math.max(1, same ? highest : highest + 1);
}

export interface FieldClozeOptions {
  /** HTML of the note's *other* fields, so numbering spans the whole note. */
  otherFields: () => readonly string[];
}

export const FieldCloze = Extension.create<FieldClozeOptions>({
  name: "fieldCloze",

  addOptions: () => ({ otherFields: () => [] }),

  addCommands() {
    return {
      wrapCloze:
        (options) =>
        ({ state, tr, dispatch }) => {
          const own = state.doc.textBetween(0, state.doc.content.size, "\n", "\n");
          const n = nextClozeNumber([own, ...this.options.otherFields()], options?.same === true);
          if (!dispatch) return true;
          const { from, to } = state.selection;
          const open = `{{c${String(n)}::`;
          const marksAt = (pos: number) => state.doc.resolve(pos).marks();
          // Closing marker first so `from` stays valid.
          tr.insert(to, state.schema.text("}}", marksAt(to)));
          tr.insert(from, state.schema.text(open, marksAt(from)));
          // Caret: inside an empty cloze, else after the closing braces.
          const caret = from === to ? from + open.length : to + open.length + 2;
          tr.setSelection(TextSelection.create(tr.doc, caret));
          return true;
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      "Mod-Shift-c": () => this.editor.commands.wrapCloze(),
      "Mod-Alt-Shift-c": () => this.editor.commands.wrapCloze({ same: true }),
    };
  },
});
