/**
 * Cloze commands (ANALYSIS §12; DESIGN_SYSTEM §5.4). Cloze markers stay plain text in the
 * document, exactly as collections store them: `{{c1::answer}}` or `{{c1::answer::hint}}`.
 *
 * Numbering matches the reference editor (ANALYSIS §12): the highest `cN` across *all* fields of the note, plus one
 * for "new number" (⌘⇧C), or unchanged for "same number" (⌥⌘⇧C); never below 1.
 */
import { Extension } from "@tiptap/core";
import { Mark, type Node as PMNode, type ResolvedPos } from "@tiptap/pm/model";
import { Selection } from "@tiptap/pm/state";
import { tagOfItem } from "./schema";
import { serializeFieldDoc } from "./serialize";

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

/** A run of text with no element around it: the only block a marker can join unseen. */
const isBareRun = (node: PMNode | null): boolean =>
  node?.type.name === "paragraph" && tagOfItem(node) === null;

/**
 * Where a marker for the selection edge `$pos` goes. Inside text: right there. Between blocks
 * (select all, or a selected table): in the bare text run beside it, so that no line break comes
 * between marker and content; else `$pos` itself, and the marker becomes a run of its own.
 * `inner` and `outer` are the blocks on the selected and the other side of the edge.
 */
function markerPos($pos: ResolvedPos, side: "open" | "close"): number {
  if ($pos.parent.inlineContent) return $pos.pos;
  const [inner, outer] =
    side === "open" ? [$pos.nodeAfter, $pos.nodeBefore] : [$pos.nodeBefore, $pos.nodeAfter];
  const inward = side === "open" ? 1 : -1;
  if (isBareRun(inner)) return $pos.pos + inward;
  return isBareRun(outer) ? $pos.pos - inward : $pos.pos;
}

/** The two marker positions for a selection, as the reference editor's cloze button puts them. */
function clozeRange({ $from, $to }: Selection): { from: number; to: number } {
  const only = $from.nodeAfter;
  // One whole text block: the markers go inside it.
  if (!$from.parent.inlineContent && only?.isTextblock && only === $to.nodeBefore) {
    return trimBreak($from.doc, $from.pos + 1, $to.pos - 1);
  }
  return trimBreak($from.doc, markerPos($from, "open"), markerPos($to, "close"));
}

/** Leaves the line break that ends a text block (it shows nothing) out of the cloze. */
function trimBreak(doc: PMNode, from: number, to: number): { from: number; to: number } {
  const $to = doc.resolve(to);
  const trailing = to > from && $to.nodeBefore?.type.name === "hardBreak" && $to.nodeAfter === null;
  return { from, to: trailing ? to - 1 : to };
}

/**
 * The marks both markers get: those that cover the whole cloze, so that no formatting starts
 * outside it and ends inside, or the other way round. None when it runs over several blocks.
 */
function clozeMarks(doc: PMNode, from: number, to: number): readonly Mark[] {
  const $from = doc.resolve(from);
  if (from === to) return $from.marks();
  if (!$from.parent.inlineContent || !$from.sameParent(doc.resolve(to))) return Mark.none;
  const inside: PMNode[] = [];
  doc.nodesBetween(from, to, (node) => {
    if (node.isInline) inside.push(node);
  });
  const covers = (mark: Mark) => inside.every((node) => mark.isInSet(node.marks));
  return inside[0]?.marks.filter(covers) ?? Mark.none;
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
          if (!dispatch) return true;
          // The stored HTML, not the visible text: formulas and tables hold clozes too.
          const own = serializeFieldDoc(state.doc);
          const n = nextClozeNumber([own, ...this.options.otherFields()], options?.same === true);
          const { from, to } = clozeRange(state.selection);
          const open = `{{c${String(n)}::`;
          const marks = clozeMarks(state.doc, from, to);
          const before = tr.mapping.maps.length;
          // Closing marker first so `from` stays valid.
          tr.insert(to, state.schema.text("}}", marks));
          tr.insert(from, state.schema.text(open, marks));
          // Caret: inside an empty cloze, else after the closing braces.
          const caret = from === to ? from + open.length : tr.mapping.slice(before).map(to);
          tr.setSelection(Selection.near(tr.doc.resolve(caret), -1));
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
