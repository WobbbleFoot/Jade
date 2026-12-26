/**
 * EDITOR-PASTE (audit 45, 46): code blocks and tables pasted from a web page or a spreadsheet, run
 * through the editor's own paste (not only the cleaner), because the loss happened in both.
 */
import type { Editor } from "@tiptap/core";
import { undo } from "@tiptap/pm/history";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectLinear, filled } from "../../../test/linear";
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

/** `n` lines, each in a `<b>` of its own that is never closed. */
const numberedBold = (n: number): string =>
  Array.from({ length: n }, (_, i) => `<b id="${String(i)}">word ${String(i)}<p>`).join("");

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

  it.each(["<pre>    return x</pre>", "<pre><code>  x</code></pre>"])(
    "one line in an empty field, or an empty line, stays code: %s",
    (html) => {
      expect(pasted(html)).toBe(html);
      expect(pasted(html, "a<div></div>", 4)).toBe(`a${html}`);
    },
  );

  it("a form in the code goes", () => {
    expect(pasted('<pre>a\n<form>b<input name="childNodes"></form>c</pre>')).toBe(
      "<pre>a\nc</pre>",
    );
  });
});

describe("typing in text with line ends keeps them", () => {
  /** Changes the text the browser shows, as a key does, and waits until the editor has read it. */
  async function type(html: string, change: (text: string) => string): Promise<string> {
    const editor = createFieldEditor({ html, element: document.createElement("div") });
    editors.push(editor);
    document.body.append(editor.view.dom);
    const walker = document.createTreeWalker(editor.view.dom, NodeFilter.SHOW_TEXT);
    const text = walker.nextNode() as Text;
    text.data = change(text.data);
    await new Promise((resolve) => setTimeout(resolve, 50));
    editor.view.dom.remove();
    return getFieldHtml(editor);
  }

  it.each([
    ["at the end of code", `<pre>${CODE}</pre>`, (t: string) => `${t}0`, `<pre>${CODE}0</pre>`],
    [
      "in the middle of code",
      `<pre>${CODE}</pre>`,
      (t: string) => t.replace("if x", "if xy"),
      `<pre>${CODE.replace("if x", "if xy")}</pre>`,
    ],
    ["in an imported text", "one\ntwo  three", (t: string) => `${t}!`, "one\ntwo  three!"],
  ])("%s", async (_name, html, change, stored) => {
    expect(await type(html, change)).toBe(stored);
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

describe("a pasted reading stays with its word", () => {
  const RUBY = "<ruby>漢字<rt>かんじ</rt></ruby>";
  it.each([
    ["one word", `${RUBY}を読む`, `${RUBY}を読む`],
    ["two words side by side", `${RUBY}${RUBY}`, `${RUBY}${RUBY}`],
    [
      "with brackets for old browsers, classes and handlers",
      '<ruby class="w" onclick="x()">漢<rp>(</rp><rt style="color: red">かん</rt><rp>)</rp></ruby>',
      "<ruby>漢<rp>(</rp><rt>かん</rt><rp>)</rp></ruby>",
    ],
  ])("%s", (_name, html, stored) => {
    expect(pasted(html)).toBe(stored);
  });
});

describe("a long page of links keeps its formatting", () => {
  const page = (inner: string) =>
    `<p><b>Title</b></p><p>${Array.from({ length: 300 }, (_, i) => `<a href="https://e.example/${String(i)}">${inner}</a>`).join(" ")}</p>`;
  it.each([
    ["readings", "<ruby>学<rt>がく</rt></ruby>"],
    ["readings without their closing tags", "<ruby>学<rt>がく</ruby>"],
    [
      "icons",
      '<svg viewBox="0 0 1 1"><title>go</title><g><path d="M0 0"/><circle r="1"></circle></g></svg>x',
    ],
    ["other elements", "<!-- c --><my-icon></my-icon><kbd>x</kbd><picture><source></picture>"],
  ])("around %s", (_name, inner) => {
    const html = pasted(page(inner));
    expect(html).toContain("<b>Title</b>");
    expect(html.match(/<a href="https:\/\/e.example\/\d+">/g)).toHaveLength(300);
  });
});

it("a paste its cleaner fails on goes in as text", () => {
  const editor = pasteInto("");
  const spy = vi.spyOn(document, "createElement").mockImplementationOnce(() => {
    throw new Error("no template");
  });
  editor.view.pasteHTML(
    '<b onclick="x()">one</b><img src=x onerror="x()">two',
    new Event("paste") as ClipboardEvent,
  );
  spy.mockRestore();
  expect(getFieldHtml(editor)).toBe("one&nbsp; two");
});

describe("the browser never pastes by itself", () => {
  const STYLED =
    '<b data-z="1" style="position:fixed">bold</b><a href="tel:+999" class="zz">call</a>' +
    '<table data-k="1"><tr><td>1</td><td>2</td></tr></table>';

  function send(
    type: "paste" | "drop",
    html: string,
    editor = createFieldEditor({ element: document.createElement("div") }),
  ) {
    editors.push(editor);
    const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
      [type === "paste" ? "clipboardData" : "dataTransfer"]: {
        files: [],
        getData: (kind: string) =>
          kind === "text/html" ? html : kind === "text/plain" ? "plain text" : "",
      },
    });
    editor.view.dom.dispatchEvent(event);
    return { prevented: event.defaultPrevented, html: getFieldHtml(editor) };
  }

  it.each([
    ["in a code block", `<pre><form><input name="childNodes">x</form></pre>${STYLED}`],
    [
      "in text with open formatting",
      `<form><input name="matches">x</form>${numberedBold(400)}${STYLED}`,
    ],
  ])("with a form %s", (_name, clip) => {
    const { prevented, html } = send("paste", clip);
    expect(prevented).toBe(true);
    expect(html).toContain("bold");
    expect(html).not.toMatch(/data-|position|tel:|class=/);
  });

  it("an error anywhere on the way: the text goes in", () => {
    const editor = createFieldEditor({ element: document.createElement("div") });
    const failed = vi.fn((event: ErrorEvent) => {
      event.preventDefault();
    });
    window.addEventListener("error", failed);
    editor.registerPlugin(
      new Plugin({
        props: {
          transformPasted(slice, _view, plain) {
            if (!plain) throw new Error("no slice");
            return slice;
          },
        },
      }),
    );
    const result = send("paste", STYLED, editor);
    window.removeEventListener("error", failed);
    expect(result).toEqual({ prevented: true, html: "plain text" });
  });

  it("while an input method composes text: the text goes in", () => {
    const editor = createFieldEditor({ element: document.createElement("div") });
    editor.view.dom.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    expect(editor.view.composing).toBe(true);
    expect(send("paste", STYLED, editor)).toEqual({ prevented: true, html: "plain text" });
  });

  it("a drop beside the text does nothing", () => {
    const page = Object.assign(document, { elementFromPoint: () => null }); // jsdom has no layout.
    expect(send("drop", STYLED)).toEqual({ prevented: true, html: "" });
    Reflect.deleteProperty(page, "elementFromPoint");
  });

  it.each([
    ["insertFromPaste", true],
    ["insertFromDrop", true],
    ["insertText", false],
  ])("what it would put in itself is stopped: %s %s", (inputType, stopped) => {
    const editor = createFieldEditor({ element: document.createElement("div") });
    editors.push(editor);
    const event = new InputEvent("beforeinput", { inputType, bubbles: true, cancelable: true });
    editor.view.dom.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(stopped);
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

describe("a paste with formatting that is never closed (EDITOR-JOIN)", () => {
  const hostile = numberedBold;

  it("goes in as plain text, line by line, and nothing gets past the paste rules", () => {
    const html = pasted(
      `<script>evil()</script><img src="x" onerror="evil()">${hostile(400)}<a href="javascript:evil()">end</a>`,
    );
    expect(html).toContain("word 0<br>word 1<br>");
    expect(html).toContain("word 399");
    expect(html).toContain("end");
    expect(html.replaceAll("<br>", "")).not.toMatch(/<|evil/);
  });

  it("takes time in line with its length", () => {
    expectLinear((size) => hostile(Math.ceil(size / 25)), pasted, 12_000);
  });

  it("a form in it goes in as text, too", () => {
    const html = pasted(
      `${hostile(400)}<form>end<input name="matches"><input name="append"></form>`,
    );
    expect(html).toContain("word 0<br>word 1<br>");
    expect(html).toContain("end");
  });

  it("many starts of an Office fragment without an end take time in line with their number", () => {
    expectLinear((n) => filled("<!--StartFragment-->", n), pasted, 12_000);
  });

  it("a long, ordinary Word text keeps its formatting", () => {
    const line = (i: number) =>
      `<p class=MsoNormal><b style='mso-bidi-font-weight:normal'><span lang=EN-US>Term ${String(i)}<o:p></o:p></span></b><i><u>x<o:p></o:p></u></i> <b>y<o:p></o:p></b><i style='a:b'>z<o:p></o:p></i><u style='c:d'>w<o:p></o:p></u></p>`;
    const html = pasted(
      `<!--StartFragment-->${Array.from({ length: 400 }, (_, i) => line(i)).join("")}<!--EndFragment-->`,
    );
    expect(html).toContain("<b>Term 0</b>");
    expect(html).toContain("<b>Term 399</b>");
    expect(html).toContain("<i>z</i>");
  });
});

it.each(["constructor", "valueof", "tostring", "hasownproperty"])(
  "a pasted <%s>, named like something every object has, keeps its text",
  (tag) => {
    expect(pasted(`a <${tag} style="color: red">b <i>c</i></${tag}> d`)).toBe("a b <i>c</i> d");
  },
);

describe("formatting nested very deep comes in as text", () => {
  const nest = (n: number, inner: string): string =>
    '<span style="color:#ff0000">'.repeat(n) + inner + "</span>".repeat(n);

  it("keeps the lines and stays quick", () => {
    const lines = Array.from({ length: 50 }, (_, i) => `line ${String(i)}`);
    const before = performance.now();
    const html = pasted(nest(200, lines.map((line) => `<div>${line}</div>`).join("")));
    expect(performance.now() - before).toBeLessThan(2000);
    expect(html).not.toContain("<span");
    for (const line of lines) expect(html).toContain(line);
    expect(html).not.toContain("line 0line 1");
  });

  it("leaves 32 levels alone", () => {
    expect(pasted(nest(32, "word"))).toContain("color");
    expect(pasted(nest(33, "word"))).toBe("word");
  });

  it("doesn't count blocks", () => {
    expect(pasted("<div>".repeat(60) + "<b>bold</b>" + "</div>".repeat(60))).toContain(
      "<b>bold</b>",
    );
  });
});
