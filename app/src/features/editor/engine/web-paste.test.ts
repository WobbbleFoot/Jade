/**
 * EDITOR-PASTE (audit 45, 46): code blocks and tables pasted from a web page or a spreadsheet, run
 * through the editor's own paste (not only the cleaner), because the loss happened in both.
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

function pasted(clipboard: string, into = "", at?: number): string {
  const editor = createFieldEditor({ html: into, element: document.createElement("div") });
  editors.push(editor);
  if (at !== undefined) {
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at)));
  }
  editor.view.pasteHTML(clipboard, new Event("paste") as ClipboardEvent);
  return getFieldHtml(editor);
}

const CODE = "def f(x):\n    if x:\n        return 1";
const cells = (...rows: string[][]): string =>
  `<table><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>`;

describe("a pasted code block keeps its lines and indentation", () => {
  it.each([
    ["pre and code", `<pre><code>${CODE}\n</code></pre>`, `<pre><code>${CODE}\n</code></pre>`],
    ["pre alone", `<pre class="x">${CODE}</pre>`, `<pre>${CODE}</pre>`],
    [
      "highlighted words",
      `<div class="highlight"><pre><span class="k">def</span> f(x):\n    <span>pass</span></pre></div>`,
      "<pre>def f(x):\n    pass</pre>",
    ],
    [
      "a block per line",
      "<pre><code><div>a:</div><div>  b</div><div><br></div><div>c</div></code></pre>",
      "<pre><code>a:\n  b\n\nc\n</code></pre>",
    ],
    ["a line break per line", "<pre>a:<br>  b</pre>", "<pre>a:\n  b</pre>"],
    [
      "scripts inside",
      `<pre>a\n<script>x()</script><b onclick="x()">b</b></pre>`,
      "<pre>a\n<b>b</b></pre>",
    ],
  ])("%s", (_name, html, stored) => {
    expect(pasted(html)).toBe(stored);
  });

  it("between two words it stays a block of its own", () => {
    expect(pasted(`<pre>${CODE}</pre>`, "ab", 2)).toBe(`a<pre>${CODE}</pre>b`);
  });

  it("one line of code joins the sentence", () => {
    expect(pasted("<pre>x = 1</pre>", "ab", 2)).toBe("ax = 1b");
  });
});

describe("a pasted table keeps its cells apart", () => {
  const CITIES = cells(["Paris", "France"], ["Rome", "Italy"]);

  it.each([
    ["from a web page", CITIES, CITIES],
    [
      "with styles, handlers and spans",
      '<table class="x" onclick="y()" style="color: red"><tr><th colspan="2" onclick="y()">Head</th></tr>' +
        '<tr><td rowspan="x">a</td><td><b>b</b></td></tr></table>',
      '<table><tbody><tr><th colspan="2">Head</th></tr><tr><td>a</td><td><b>b</b></td></tr></tbody></table>',
    ],
    [
      "from a spreadsheet, whose fragment starts inside the table",
      "<html><body><table border=0>\r\n<!--StartFragment-->\r\n <col width=64><col width=64>\r\n" +
        " <tr height=20>\r\n  <td class=xl65>Paris</td>\r\n  <td>France</td>\r\n </tr>\r\n" +
        " <tr>\r\n  <td>Rome</td>\r\n  <td>Italy</td>\r\n </tr>\r\n<!--EndFragment-->\r\n</table></body></html>",
      CITIES,
    ],
    ["an empty cell stays", cells(["a", ""], ["", "b"]), cells(["a", ""], ["", "b"])],
    [
      "scripts and script links in a cell",
      cells(["<script>x()</script>a", '<a href="javascript:x()">b</a>']),
      cells(["a", "b"]),
    ],
    ["inside a wrapper", `<div class="wrap">\n${CITIES}\n</div>`, CITIES],
    ["one column pastes as lines", cells(["a"], ["b"]), "a<div>b</div>"],
    ["one cell pastes as text", cells(["a"]), "a"],
  ])("%s", (_name, html, stored) => {
    expect(pasted(html)).toBe(stored);
  });

  it("the editor shows the cells apart", () => {
    const editor = createFieldEditor({ html: CITIES, element: document.createElement("div") });
    editors.push(editor);
    expect(editor.view.dom.querySelector("[data-jade-raw]")?.textContent).toBe(
      "Paris | France\nRome | Italy",
    );
  });
});
