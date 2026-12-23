/**
 * Editing commands and shortcuts with Anki-compatible output (DESIGN_SYSTEM §5.4):
 * `<b>/<i>/<u>/<sub>/<sup>`, colour and highlight spans, links, lists, `<br>` on Enter.
 */
import { type CommandProps, Extension, isMarkActive } from "@tiptap/core";
import type { Mark as PMMark, MarkType } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { getAttr, isCssColor, isUnsafeAttr } from "./html";
import { htmlAttrsOf } from "./schema";

export { isCssColor };

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    fieldFormatting: {
      toggleBold: () => ReturnType;
      toggleItalic: () => ReturnType;
      toggleUnderline: () => ReturnType;
      toggleStrike: () => ReturnType;
      toggleSubscript: () => ReturnType;
      toggleSuperscript: () => ReturnType;
      /** Text colour as `<span style="color: …;">` (any CSS colour). */
      setTextColor: (color: string) => ReturnType;
      unsetTextColor: () => ReturnType;
      /** Highlight as `<span style="background-color: …;">`. */
      setHighlight: (color: string) => ReturnType;
      unsetHighlight: () => ReturnType;
      /** Links the selection (or inserts the URL as linked text). Rejects script URLs. */
      setLink: (href: string) => ReturnType;
      unsetLink: () => ReturnType;
      /** Removes all inline formatting from the selection. */
      clearFormatting: () => ReturnType;
      toggleBulletList: () => ReturnType;
      toggleOrderedList: () => ReturnType;
      /** Inserts `<br>` (the stored line break). */
      insertLineBreak: () => ReturnType;
    };
  }
}

function styleProperty(property: string) {
  const re = new RegExp(`^\\s*${property}\\s*:[^;]*(?:;\\s*)?$`, "i");
  return (mark: PMMark): boolean => {
    if (mark.type.name !== "span") return false;
    const attrs = htmlAttrsOf(mark);
    const style = getAttr(attrs, "style");
    return attrs.length === 1 && style !== null && re.test(style);
  };
}

const isColorSpan = styleProperty("color");
const isHighlightSpan = styleProperty("background-color");

/** Removes the marks matching `predicate` from the selection, then adds `add` if given. */
function replaceMarks(
  state: EditorState,
  tr: Transaction,
  predicate: (mark: PMMark) => boolean,
  add: PMMark | null,
): void {
  const { from, to, empty } = state.selection;
  if (empty) {
    const stored = state.storedMarks ?? state.selection.$from.marks();
    let marks: readonly PMMark[] = stored.filter((m) => !predicate(m));
    if (add) marks = add.addToSet(marks);
    tr.setStoredMarks(marks);
    return;
  }
  const found: PMMark[] = [];
  state.doc.nodesBetween(from, to, (node) => {
    for (const mark of node.marks) if (predicate(mark) && !mark.isInSet(found)) found.push(mark);
  });
  for (const mark of found) tr.removeMark(from, to, mark);
  if (add) tr.addMark(from, to, add);
}

function spanMark(type: MarkType, style: string): PMMark {
  return type.create({ tag: "span", htmlAttrs: [["style", style]] });
}

export const FieldFormatting = Extension.create({
  name: "fieldFormatting",
  priority: 1000,

  addCommands() {
    // On or off is decided by the mark's type alone, as the format bar shows it: `<strong>` or a
    // `<b>` with attributes is bold too (TipTap's `toggleMark` compares attributes by identity).
    const toggle =
      (name: string, tag: string) =>
      () =>
      ({ state, tr, dispatch }: Pick<CommandProps, "state" | "tr" | "dispatch">) => {
        const type = state.schema.marks[name];
        if (!type) return false;
        if (!dispatch) return true;
        const add = isMarkActive(state, type) ? null : type.create({ tag });
        replaceMarks(state, tr, (mark) => mark.type === type, add);
        return true;
      };
    return {
      toggleBold: toggle("bold", "b"),
      toggleItalic: toggle("italic", "i"),
      toggleUnderline: toggle("underline", "u"),
      toggleStrike: toggle("strike", "s"),
      toggleSubscript:
        () =>
        ({ chain }) =>
          chain().unsetMark("superscript").toggleMark("subscript", { tag: "sub" }).run(),
      toggleSuperscript:
        () =>
        ({ chain }) =>
          chain().unsetMark("subscript").toggleMark("superscript", { tag: "sup" }).run(),
      setTextColor:
        (color) =>
        ({ state, tr, dispatch }) => {
          if (!isCssColor(color)) return false;
          const type = state.schema.marks["span"];
          if (!type) return false;
          if (dispatch) replaceMarks(state, tr, isColorSpan, spanMark(type, `color: ${color};`));
          return true;
        },
      unsetTextColor:
        () =>
        ({ state, tr, dispatch }) => {
          if (dispatch) replaceMarks(state, tr, isColorSpan, null);
          return true;
        },
      setHighlight:
        (color) =>
        ({ state, tr, dispatch }) => {
          if (!isCssColor(color)) return false;
          const type = state.schema.marks["span"];
          if (!type) return false;
          const mark = spanMark(type, `background-color: ${color};`);
          if (dispatch) replaceMarks(state, tr, isHighlightSpan, mark);
          return true;
        },
      unsetHighlight:
        () =>
        ({ state, tr, dispatch }) => {
          if (dispatch) replaceMarks(state, tr, isHighlightSpan, null);
          return true;
        },
      setLink:
        (href) =>
        ({ state, tr, dispatch }) => {
          const url = href.trim();
          const type = state.schema.marks["link"];
          if (url === "" || isUnsafeAttr("a", "href", url) || !type) return false;
          if (!dispatch) return true;
          const mark = type.create({ tag: "a", htmlAttrs: [["href", url]] });
          if (state.selection.empty) {
            tr.insert(state.selection.from, state.schema.text(url, [mark]));
            return true;
          }
          replaceMarks(state, tr, (m) => m.type === type, mark);
          return true;
        },
      unsetLink:
        () =>
        ({ commands }) =>
          commands.unsetMark("link", { extendEmptyMarkRange: true }),
      clearFormatting:
        () =>
        ({ commands }) =>
          commands.unsetAllMarks(),
      toggleBulletList:
        () =>
        ({ commands }) =>
          commands.toggleList("bulletList", "listItem"),
      toggleOrderedList:
        () =>
        ({ commands }) =>
          commands.toggleList("orderedList", "listItem"),
      insertLineBreak:
        () =>
        ({ state, tr, dispatch }) => {
          const type = state.schema.nodes["hardBreak"];
          if (!type) return false;
          if (dispatch) tr.replaceSelectionWith(type.create(), true).scrollIntoView();
          return true;
        },
    };
  },

  addKeyboardShortcuts() {
    const inListItem = () => {
      const { $from } = this.editor.state.selection;
      for (let depth = $from.depth; depth > 0; depth--) {
        if ($from.node(depth).type.name === "listItem") return true;
      }
      return false;
    };
    return {
      "Mod-b": () => this.editor.commands.toggleBold(),
      "Mod-i": () => this.editor.commands.toggleItalic(),
      "Mod-u": () => this.editor.commands.toggleUnderline(),
      "Mod-=": () => this.editor.commands.toggleSubscript(),
      "Mod-Shift-=": () => this.editor.commands.toggleSuperscript(),
      "Mod-r": () => this.editor.commands.clearFormatting(),
      // Stored fields use <br> for new lines; Enter only splits list items.
      Enter: () =>
        inListItem()
          ? this.editor.commands.first(({ commands }) => [
              () => commands.splitListItem("listItem"),
              () => commands.liftListItem("listItem"),
            ])
          : this.editor.commands.insertLineBreak(),
      "Shift-Enter": () => this.editor.commands.insertLineBreak(),
      Tab: () => inListItem() && this.editor.commands.sinkListItem("listItem"),
      "Shift-Tab": () => inListItem() && this.editor.commands.liftListItem("listItem"),
    };
  },
});
