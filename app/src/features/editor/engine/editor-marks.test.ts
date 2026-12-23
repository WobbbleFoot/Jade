/**
 * EDITOR-MARKS: turning marks off, plain-text paste, cloze numbers and edges, odd tag names.
 * What needs a real clipboard, keyboard or selection is in `e2e/editor-marks.spec.ts`.
 */
import type { Editor } from "@tiptap/core";
import { AllSelection, NodeSelection, TextSelection } from "@tiptap/pm/state";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { createFieldEditor, getFieldHtml, plainTextToHtml } from "./index";

// jsdom has no layout: a paste scrolls the caret into view, which asks for rects.
beforeAll(() => {
  const empty = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] });
  Range.prototype.getClientRects = empty;
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
});

let editors: Editor[] = [];
function make(html: string, otherFields: string[] = []): Editor {
  const editor = createFieldEditor({
    html,
    otherFields: () => otherFields,
    element: document.createElement("div"),
  });
  editors.push(editor);
  return editor;
}
afterEach(() => {
  for (const e of editors) e.destroy();
  editors = [];
});

/** Selects from the start of the first `from` to the end of the first `to` after it. */
function select(editor: Editor, from: string, to = from): void {
  const { doc } = editor.state;
  let start = -1;
  let end = -1;
  doc.descendants((node, pos) => {
    if (!node.isText) return;
    const text = node.text ?? "";
    if (start < 0 && text.includes(from)) start = pos + text.indexOf(from);
    if (start >= 0 && end < 0 && text.includes(to)) end = pos + text.indexOf(to) + to.length;
  });
  if (start < 0 || end < 0) throw new Error(`text not found: ${from} … ${to}`);
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(doc, start, end)));
}

function selectAll(editor: Editor): void {
  editor.view.dispatch(editor.state.tr.setSelection(new AllSelection(editor.state.doc)));
}

/** Types at the caret the way the editor does: with the marks a typed letter would get. */
function type(editor: Editor, text: string): void {
  editor.view.dispatch(editor.state.tr.insertText(text));
}

// jsdom has no ClipboardEvent; the paste handlers only pass the event on.
const paste = (editor: Editor, text: string) =>
  editor.view.pasteText(text, new Event("paste") as ClipboardEvent);

describe("Bold, Italic and Underline turn off again", () => {
  const MARKS = [
    { name: "bold", tag: "b", other: "strong", toggle: (e: Editor) => e.commands.toggleBold() },
    { name: "italic", tag: "i", other: "em", toggle: (e: Editor) => e.commands.toggleItalic() },
    {
      name: "underline",
      tag: "u",
      other: "u",
      toggle: (e: Editor) => e.commands.toggleUnderline(),
    },
    { name: "strike", tag: "s", other: "del", toggle: (e: Editor) => e.commands.toggleStrike() },
  ];

  it.each(MARKS)("$name: twice on a selection gives the text back", ({ tag, toggle }) => {
    const editor = make("hello world");
    select(editor, "world");
    toggle(editor);
    expect(getFieldHtml(editor)).toBe(`hello <${tag}>world</${tag}>`);
    toggle(editor);
    expect(getFieldHtml(editor)).toBe("hello world");
  });

  it.each(MARKS)("$name: on, type, off, type", ({ tag, toggle }) => {
    const editor = make("");
    toggle(editor);
    type(editor, "a");
    toggle(editor);
    type(editor, "b");
    expect(getFieldHtml(editor)).toBe(`<${tag}>a</${tag}>b`);
  });

  it.each(MARKS)("$name: stored <$tag> and <$other> turn off", ({ tag, other, toggle }) => {
    for (const stored of [`<${tag}>x</${tag}>`, `<${other} class="k">x</${other}>`]) {
      const editor = make(stored);
      select(editor, "x");
      toggle(editor);
      expect(getFieldHtml(editor)).toBe("x");
    }
  });

  it("part of a bold run turns off, the rest and the other formats stay", () => {
    const editor = make('<b>one <i>two</i> three</b> <a href="https://a.example">link</a>');
    select(editor, "two");
    editor.commands.toggleBold();
    expect(getFieldHtml(editor)).toBe(
      '<b>one </b><i>two</i><b> three</b> <a href="https://a.example">link</a>',
    );
  });

  it("a half-bold selection becomes one bold run, then none", () => {
    const editor = make("<strong>a</strong>b");
    select(editor, "a", "b");
    editor.commands.toggleBold();
    expect(getFieldHtml(editor)).toBe("<b>ab</b>");
    editor.commands.toggleBold();
    expect(getFieldHtml(editor)).toBe("ab");
  });

  it("superscript and subscript still replace each other and turn off", () => {
    const editor = make("x2");
    select(editor, "2");
    editor.commands.toggleSuperscript();
    editor.commands.toggleSubscript();
    expect(getFieldHtml(editor)).toBe("x<sub>2</sub>");
    editor.commands.toggleSubscript();
    expect(getFieldHtml(editor)).toBe("x2");
  });
});

