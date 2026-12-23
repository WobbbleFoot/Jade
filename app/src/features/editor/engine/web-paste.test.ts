/**
 * EDITOR-PASTE (audit 45, 46): code blocks and tables pasted from a web page or a spreadsheet, run
 * through the editor's own paste (not only the cleaner), because the loss happened in both.
 */
import type { Editor } from "@tiptap/core";
import { undo } from "@tiptap/pm/history";
import { TextSelection } from "@tiptap/pm/state";
import { afterEach, describe, expect, it } from "vitest";
import { createFieldEditor, getFieldHtml } from "./index";

let editors: Editor[] = [];
afterEach(() => {
  for (const e of editors) e.destroy();
  editors = [];
});

function pasteInto(clipboard: string, into = "", at?: number): Editor {
  const editor = createFieldEditor({ html: into, element: document.createElement("div") });
  editors.push(editor);
  if (at !== undefined) {
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at)));
  }
  editor.view.pasteHTML(clipboard, new Event("paste") as ClipboardEvent);
  return editor;
}
const pasted = (...args: Parameters<typeof pasteInto>): string => getFieldHtml(pasteInto(...args));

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
    [
      "a table row per line, with line numbers",
      "<pre><code><table><tr><td>1</td><td>if x:</td></tr><tr><td>2</td><td>    return 1</td></tr>" +
        "<tr><td>3</td><td></td></tr><tr><td>4</td><td><span>y\n</span></td></tr></table></code></pre>",
      "<pre><code>if x:\n    return 1\n\ny\n</code></pre>",
    ],
    [
      "line numbers written by the page's styles",
      '<pre><table><tr><td data-n="1"></td><td>a:</td></tr><tr><td data-n="2"></td><td>  b</td></tr></table></pre>',
      "<pre>a:\n  b\n</pre>",
    ],
    [
      "a table of words",
      "<pre><table><tr><td>Paris</td><td>3</td></tr><tr><td>Rome</td><td>2</td></tr></table></pre>",
      "<pre>Paris\t3\nRome\t2\n</pre>",
    ],
    [
      "a table of numbers that don't count lines",
      "<pre><table><tr><td>7</td><td>x</td></tr><tr><td>7</td><td>y</td></tr></table></pre>",
      "<pre>7\tx\n7\ty\n</pre>",
    ],
  ])("%s", (_name, html, stored) => {
    expect(pasted(html)).toBe(stored);
  });

  it("between two words it stays a block of its own", () => {
    expect(pasted(`<pre>${CODE}</pre>`, "ab", 2)).toBe(`a<pre>${CODE}</pre>b`);
  });

  it("inside a code block it joins the block, line ends included", () => {
    expect(pasted("<pre>x\n y\n</pre>", "<pre>a\nb</pre>", 3)).toBe("<pre>a\nx\n y\nb</pre>");
  });

  it("neighbouring pieces of inline code stay apart", () => {
    expect(pasted("<p>Press <code>Ctrl</code><code>C</code></p>")).toBe(
      "Press <code>Ctrl</code><code>C</code>",
    );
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

describe("a paste right before a line or a table", () => {
  const TABLE = cells(["1", "2"]);
  const CLIPS: [string, string, string][] = [
    ["a table", TABLE, `${TABLE}z`],
    ["a code block", "<pre>x\ny</pre>", "<pre>x\nyz</pre>"],
  ];
  const NEXT: [string, string][] = [
    ["a line", "<hr>"],
    ["a table", cells(["old", "one"])],
  ];

  describe.each(CLIPS)("%s", (_name, clip, typed) => {
    it.each(NEXT)(`before %s and text: no line break, typing follows the paste`, (_n, next) => {
      const editor = pasteInto(clip, `a${next}b`, 2);
      expect(getFieldHtml(editor)).toBe(`a${clip}${next}b`);
      editor.view.dispatch(editor.state.tr.insertText("z"));
      expect(getFieldHtml(editor)).toBe(`a${typed}${next}b`);
    });
  });

  it("one undo takes the paste and its empty line back", () => {
    const editor = pasteInto(TABLE, "a<hr>b", 2);
    undo(editor.state, editor.view.dispatch);
    expect(getFieldHtml(editor)).toBe("a<hr>b");
    expect(editor.state.doc.childCount).toBe(3);
  });

  it("text pasted there stays before the line", () => {
    const editor = pasteInto("<b>x</b>", "a<hr>b", 2);
    editor.view.dispatch(editor.state.tr.insertText("z"));
    expect(getFieldHtml(editor)).toBe("a<b>xz</b><hr>b");
  });
});
