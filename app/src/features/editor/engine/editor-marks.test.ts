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

describe("plain-text paste", () => {
  it("keeps blank lines and line breaks as <br>, and indentation as &nbsp;", () => {
    const editor = make("");
    paste(editor, "one\n\ntwo\r\n  three\n\tfour");
    expect(getFieldHtml(editor)).toBe("one<br><br>two<br>&nbsp; three<br>&nbsp;&nbsp;&nbsp; four");
  });

  // Reference: processText in ts/routes/editor/rich-text-input/data-transfer.ts.
  it.each([
    ["a b", "a b"],
    ["a  b", "a&nbsp; b"],
    ["a   b", "a&nbsp;&nbsp; b"],
    [" a", " a"],
    ["a\tb", "a&nbsp;&nbsp;&nbsp; b"],
    ["a\n", "a<br>"],
    ["\na", "<br>a"],
    ["1 < 2 & 3", "1 &lt; 2 &amp; 3"],
  ])("writes %j as %j", (text, html) => {
    expect(plainTextToHtml(text)).toBe(html);
    const editor = make("");
    paste(editor, text);
    expect(getFieldHtml(editor)).toBe(html);
  });

  it("goes in at the caret, inside the block and the formatting it stands in", () => {
    const block = make('<div class="k">start end</div>');
    select(block, " ");
    paste(block, "1\n2");
    expect(getFieldHtml(block)).toBe('<div class="k">start1<br>2end</div>');

    const list = make("<ul><li>ab</li></ul>");
    select(list, "b");
    paste(list, "1\n\n2");
    expect(getFieldHtml(list)).toBe("<ul><li>a1<br><br>2</li></ul>");

    const bold = make("<b>ab</b>");
    select(bold, "b");
    paste(bold, "1\n2");
    expect(getFieldHtml(bold)).toBe("<b>a1<br>2</b>");
  });

  it("follows a format just turned off at the caret", () => {
    const editor = make("");
    editor.commands.toggleBold();
    type(editor, "a");
    editor.commands.toggleBold();
    paste(editor, "b\nc");
    expect(getFieldHtml(editor)).toBe("<b>a</b>b<br>c");
  });

  it("replaces a whole selected field", () => {
    const editor = make("old<div>text</div>");
    selectAll(editor);
    paste(editor, "a\n\nb");
    expect(getFieldHtml(editor)).toBe("a<br><br>b");
  });

  it("never reads the text as HTML", () => {
    const editor = make("");
    paste(editor, "<img src=x>\n<b>b</b>");
    expect(getFieldHtml(editor)).toBe("&lt;img src=x&gt;<br>&lt;b&gt;b&lt;/b&gt;");
    expect(editor.view.dom.querySelector("b, img[src]")).toBeNull();
  });

  it("text that is a formula or a sound becomes one, as when the field is opened again", () => {
    const editor = make("");
    paste(editor, "\\(x < 1\\)\n[sound:a.mp3]");
    const html = getFieldHtml(editor);
    expect(html).toBe("\\(x &lt; 1\\)<br>[sound:a.mp3]");
    expect(editor.getJSON()).toEqual(make(html).getJSON());
  });
});

describe("a new cloze's number", () => {
  it.each([
    ["an inline formula", "\\({{c1::x}}\\) and y", "\\({{c1::x}}\\) and {{c2::y}}"],
    ["a display formula", "\\[{{c3::x}}\\] and y", "\\[{{c3::x}}\\] and {{c4::y}}"],
    [
      "a table",
      "<table><tbody><tr><td>{{c1::x}}</td></tr></tbody></table>y",
      "<table><tbody><tr><td>{{c1::x}}</td></tr></tbody></table>{{c2::y}}",
    ],
  ])("counts a cloze inside %s", (_where, html, expected) => {
    const editor = make(html);
    select(editor, "y");
    editor.commands.wrapCloze();
    expect(getFieldHtml(editor)).toBe(expected);
  });

  it("same number too", () => {
    const editor = make("{{c1::a}} \\({{c2::x}}\\) y");
    select(editor, "y");
    editor.commands.wrapCloze({ same: true });
    expect(getFieldHtml(editor)).toBe("{{c1::a}} \\({{c2::x}}\\) {{c2::y}}");
  });
});

// What the reference's own button writes for each field in Chromium (`wrapInternal`,
// ts/lib/tslib/wrap.ts), but for a list, which it breaks up.
describe("cloze around a whole field", () => {
  const TABLE = "<table><tbody><tr><td>t</td></tr></tbody></table>";
  it.each([
    ["Paris", "{{c1::Paris}}"],
    ["<b>Paris</b>", "<b>{{c1::Paris}}</b>"],
    ["a<br>b", "{{c1::a<br>b}}"],
    ["Paris<br>", "{{c1::Paris}}<br>"],
    ['<div class="k">a</div>', '<div class="k">{{c1::a}}</div>'],
    ["", "{{c1::}}"],
    ["<div>a</div><div>b</div>", "{{c1::<div>a</div><div>b</div>}}"],
    ["a<div>b</div>", "{{c1::a<div>b</div>}}"],
    ["<div>a</div>b", "{{c1::<div>a</div>b}}"],
    ["<ul><li>a</li></ul>", "{{c1::<ul><li>a</li></ul>}}"],
    [`a${TABLE}`, `{{c1::a${TABLE}}}`],
    [TABLE, `{{c1::${TABLE}}}`],
  ])("select all in %j", (html, expected) => {
    const editor = make(html);
    selectAll(editor);
    editor.commands.wrapCloze();
    expect(getFieldHtml(editor)).toBe(expected);
    // The caret is after the closing braces, or inside an empty cloze.
    type(editor, "!");
    expect(getFieldHtml(editor)).toBe(
      html === "" ? "{{c1::!}}" : expected.replace(/\}\}(?=(<\/b>|<br>|<\/div>)?$)/, "}}!"),
    );
  });

  // Both markers take only the formats that cover the whole cloze, so none starts or ends inside it.
  it.each([
    ["<b>a</b> b", "{{c1::<b>a</b> b}}"],
    ["a <b>b</b>", "{{c1::a <b>b</b>}}"],
    ["<b>a</b><div>b</div>", "{{c1::<b>a</b><div>b</div>}}"],
    ["<b>a</b><div><b>b</b></div>", "{{c1::<b>a</b><div><b>b</b></div>}}"],
    [
      '<span style="color: red;">Paris</span> is',
      '{{c1::<span style="color: red;">Paris</span> is}}',
    ],
    ['<a href="https://a.example">a</a> b', '{{c1::<a href="https://a.example">a</a> b}}'],
    ["<b>a</b> <b>b</b>", "{{c1::<b>a</b> <b>b</b>}}"],
    ["<b><i>a</i> b</b>", "<b>{{c1::<i>a</i> b}}</b>"],
    ["<i><b>a</b></i><b> b</b>", "{{c1::<i><b>a</b></i><b> b</b>}}"],
    ["<b>a</b> b<br>", "{{c1::<b>a</b> b}}<br>"],
  ])("select all in %j keeps the formatting whole", (html, expected) => {
    const editor = make(html);
    selectAll(editor);
    editor.commands.wrapCloze();
    expect(getFieldHtml(editor)).toBe(expected);
  });

  it.each([
    ["a <b>bold</b>", "bold", "bold", "a <b>{{c1::bold}}</b>"],
    ["<b>one two</b> three four", "two", "three", "<b>one </b>{{c1::<b>two</b> three}} four"],
    ["one two <b>three four</b>", "two", "three", "one {{c1::two <b>three</b>}}<b> four</b>"],
    [
      "<div><b>ab</b></div><div>cd</div>",
      "b",
      "c",
      "<div><b>a</b>{{c1::<b>b</b></div><div>c}}d</div>",
    ],
  ])("a part of %j, from %j to %j, keeps the formatting whole", (html, from, to, expected) => {
    const editor = make(html);
    select(editor, from, to);
    editor.commands.wrapCloze();
    expect(getFieldHtml(editor)).toBe(expected);
  });

  it("one selected table between two lines of text", () => {
    const editor = make(`a${TABLE}b`);
    const pos = editor.state.doc.firstChild?.nodeSize ?? 0;
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)));
    editor.commands.wrapCloze();
    expect(getFieldHtml(editor)).toBe(`a{{c1::${TABLE}}}b`);
  });
});

describe("a field with an odd tag name", () => {
  it.each([
    "<constructor>kept</constructor>",
    'a <constructor class="k">b <i>c</i></constructor> d',
    "<div>x<constructor></constructor></div>",
  ])("%s opens with its content and is written back unchanged", (html) => {
    const editor = make(html);
    expect(getFieldHtml(editor)).toBe(html);
    editor.commands.focus("end");
    type(editor, "!");
    expect(getFieldHtml(editor)).toContain("constructor");
  });
});
