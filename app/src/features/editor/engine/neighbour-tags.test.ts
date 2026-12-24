/**
 * EDITOR-PASTE (audit 50): editing a field leaves neighbouring identical tags apart (furigana
 * pairs, key names, pills), as the reference editor does.
 */
import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { afterEach, describe, expect, it } from "vitest";
import { createFieldEditor, getFieldHtml } from "./index";

let editors: Editor[] = [];
afterEach(() => {
  for (const e of editors) e.destroy();
  editors = [];
});
function make(html: string): Editor {
  const editor = createFieldEditor({ html, element: document.createElement("div") });
  editors.push(editor);
  return editor;
}

const FIELDS: [string][] = [
  ["<ruby><rb>漢</rb><rb>字</rb><rt>かん</rt><rt>じ</rt></ruby>"],
  ["<kbd>Ctrl</kbd><kbd>C</kbd>"],
  ["<kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>C</kbd>"],
  ['<span class="b">a</span><span class="b">b</span>'],
  ["<i><kbd>A</kbd></i><i><kbd>B</kbd></i>"],
  ["<kbd><b>A</b></kbd><kbd><b>B</b> c</kbd>"],
  ["<b>a</b><b>b</b>"],
  ['<a href="#x">a</a><a href="#x">b</a>'],
  ["<kbd><kbd>Ctrl</kbd><kbd>C</kbd></kbd>"],
  ["<kbd><kbd>Ctrl</kbd>+<kbd>C</kbd></kbd>"],
  ["<kbd><kbd>C</kbd></kbd>"],
];

describe("neighbouring identical tags stay apart", () => {
  it.each(FIELDS)("%s, after a letter typed at the end", (html) => {
    const editor = make(`${html} x`);
    editor.view.dispatch(editor.state.tr.insertText("y", editor.state.doc.content.size - 1));
    expect(getFieldHtml(editor)).toBe(`${html} xy`);
  });

  it("a letter typed inside one of them stays in it", () => {
    const editor = make("<kbd>A</kbd><kbd>B</kbd>");
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 3)));
    editor.view.dispatch(editor.state.tr.insertText("2"));
    expect(getFieldHtml(editor)).toBe("<kbd>A</kbd><kbd>B2</kbd>");
  });

  it("they stay apart when the editor reads its own display again", () => {
    const html = "<kbd>A</kbd><kbd>B</kbd>";
    const shown = make(html).view.dom.innerHTML;
    const box = document.createElement("div");
    box.innerHTML = shown;
    const runs = Array.from(box.querySelectorAll("kbd"), (el) =>
      el.getAttribute("data-jade-attrs"),
    );
    expect(new Set(runs).size).toBe(2);
  });

  it("formatting one of two bold words off leaves the other", () => {
    const editor = make("<b>a</b><b>b</b>");
    editor.commands.setTextSelection({ from: 2, to: 3 });
    editor.commands.unsetMark("bold");
    expect(getFieldHtml(editor)).toBe("<b>a</b>b");
  });

  it.each([
    [
      "the middle of three keys",
      "<kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>C</kbd>",
      "Shift",
      "<kbd>Ctrl</kbd><kbd>C</kbd>",
    ],
    [
      "the text between two keys",
      "<kbd>Ctrl</kbd>+<kbd>C</kbd>",
      "+",
      "<kbd>Ctrl</kbd><kbd>C</kbd>",
    ],
    [
      "a character with its own reading",
      "<ruby><rb>東</rb><rb>京</rb><rb>都</rb><rt>とう</rt><rt>きょう</rt><rt>と</rt></ruby>",
      "京",
      "<ruby><rb>東</rb><rb>都</rb><rt>とう</rt><rt>きょう</rt><rt>と</rt></ruby>",
    ],
    [
      "the middle of three pills",
      '<span class="p">a</span><span class="p">x</span><span class="p">b</span>',
      "x",
      '<span class="p">a</span><span class="p">b</span>',
    ],
  ])("deleting %s leaves the outer ones apart", (_name, html, text, stored) => {
    const editor = make(html);
    let at = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.text === text) at = pos;
    });
    editor.view.dispatch(editor.state.tr.delete(at, at + text.length));
    expect(getFieldHtml(editor)).toBe(stored);
  });

  it("bold on the words between two bold words makes one run, not bold in bold", () => {
    const editor = make("<b>a</b> x <b>b</b>");
    editor.commands.setTextSelection({ from: 2, to: 6 });
    editor.commands.toggleBold();
    expect(getFieldHtml(editor)).toBe("<b>a x b</b>");
  });
});
