/**
 * EDITOR-PASTE (audit 44): HTML the editor does not model (tables, lines, media tags, comments) and
 * formatting a web paste drops survive a cut or copy out of a field and a paste back, in any window
 * of this run of the app. The copy is vouched for by the carrier ledger (Rust), so nothing a web
 * page puts on the clipboard can pass for one.
 */
import type { Editor } from "@tiptap/core";
import { AllSelection, TextSelection } from "@tiptap/pm/state";
import { afterEach, describe, expect, it } from "vitest";
import type { CarrierLedger } from "./carrier-check";
import { createFieldEditor, getFieldHtml } from "./index";
import { LEDGER_BATCH, LEDGER_CARRIER_MAX } from "./paste";

/** Rust's ledger in memory, with its limits (`shell/carriers.rs`). */
function memoryLedger(): CarrierLedger & { tags: Set<string>; asked: number } {
  const tags = new Set<string>();
  const ledger = {
    tags,
    asked: 0,
    remember: (carriers: readonly string[]) => {
      if (carriers.length <= LEDGER_BATCH)
        for (const c of carriers) if (c.length <= LEDGER_CARRIER_MAX) tags.add(c);
      return Promise.resolve();
    },
    known: (carriers: readonly string[]) => {
      ledger.asked += 1;
      return Promise.resolve(carriers.map((c) => carriers.length <= LEDGER_BATCH && tags.has(c)));
    },
  };
  return ledger;
}

let editors: Editor[] = [];
function make(html: string, carrierLedger: CarrierLedger): Editor {
  const editor = createFieldEditor({
    html,
    element: document.createElement("div"),
    carrierLedger,
  });
  editors.push(editor);
  return editor;
}
afterEach(() => {
  for (const e of editors) e.destroy();
  editors = [];
});

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const pasteEvent = (): ClipboardEvent => new Event("paste") as ClipboardEvent;

/** Ctrl+A, then what Ctrl+C puts on the clipboard. */
function copyAll(editor: Editor): string {
  editor.view.dispatch(editor.state.tr.setSelection(new AllSelection(editor.state.doc)));
  return editor.view.serializeForClipboard(editor.state.selection.content()).dom.innerHTML;
}

async function pasteInto(html: string, clipboard: string, ledger: CarrierLedger): Promise<Editor> {
  const to = make(html, ledger);
  to.view.pasteHTML(clipboard, pasteEvent());
  await settle();
  return to;
}

/** `html` cut from one field and pasted into an empty one. */
async function moved(html: string): Promise<string> {
  const ledger = memoryLedger();
  return getFieldHtml(await pasteInto("", copyAll(make(html, ledger)), ledger));
}

const TABLE = "<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>";

describe("a field's content moved to another field is unchanged", () => {
  it.each([
    ["a table", TABLE],
    [
      "a table with a long cell",
      `<table><tbody><tr><td>${"word ".repeat(80)}</td></tr></tbody></table>`,
    ],
    ["a line", "<hr>"],
    ["a line between texts", "one<hr>two"],
    ["a video", '<video src="v.mp4" controls=""></video>'],
    ["a video in a sentence", 'see <video src="v.mp4"></video> here'],
    ["a code block", "<pre>a\n  b</pre>"],
    ["formatting a web paste drops", "<s>x</s> <code>y</code><h1>T</h1>"],
    ["a font colour", '<font color="#0000ff">blue</font>'],
    ["a picture's size and class", '<img src="a.png" style="width: 120px;" class="w">'],
    ["a comment", "text<!-- a comment -->more"],
    ["a styled block", '<div style="text-align: center;">c</div>'],
    ["neighbouring keys", "<kbd>Ctrl</kbd><kbd>C</kbd>"],
    ["a one-line code block", "<pre>x = 1</pre>"],
    ["neighbouring inline code", "<code>Ctrl</code><code>C</code>"],
    ["neighbouring links", '<a href="x">a</a><a href="x">b</a>'],
    ["neighbouring superscripts", "x<sup>2</sup><sup>3</sup>"],
    ["a superscript in a superscript", "x<sup><sup>2</sup></sup>"],
    ["a formula on two lines", "\\(a\n  b\\)"],
    ["blocks in a block", "x<div><div>a</div><div>b</div></div>"],
    [
      "58 coloured words with a reading",
      '<font color="#ff0000"><ruby>漢<rt>かん</rt></ruby></font>'.repeat(58),
    ],
    [
      // The field opens: identical elements count three times at most. In the copy each differs.
      "the same colour ten times over, in many lines",
      `<div>${'<font color="#ff0000">'.repeat(10)}x${"</font>".repeat(10)}</div>`.repeat(200),
    ],
    [
      "a table larger than one ledger entry",
      `<table><tbody><tr><td>${"é".repeat(120_000)}</td></tr></tbody></table>`,
    ],
  ])("%s", async (_name, html) => {
    expect(await moved(html)).toBe(html);
  });

  it("a part of a sentence lands in the middle of another one", async () => {
    const ledger = memoryLedger();
    const from = make("x <s>old</s> y", ledger);
    from.view.dispatch(from.state.tr.setSelection(TextSelection.create(from.state.doc, 3, 6)));
    const clip = from.view.serializeForClipboard(from.state.selection.content()).dom.innerHTML;
    const to = make("ab", ledger);
    to.view.dispatch(to.state.tr.setSelection(TextSelection.create(to.state.doc, 2)));
    to.view.pasteHTML(clip, pasteEvent());
    await settle();
    expect(getFieldHtml(to)).toBe("a<s>old</s>b");
  });

  it("text before a table joins the line it is pasted into", async () => {
    const ledger = memoryLedger();
    const clip = copyAll(make(`one${TABLE}`, ledger));
    const to = make("ab", ledger);
    to.view.dispatch(to.state.tr.setSelection(TextSelection.create(to.state.doc, 2)));
    to.view.pasteHTML(clip, pasteEvent());
    await settle();
    expect(getFieldHtml(to)).toBe(`aone${TABLE}b`);
  });

  it("typing after a pasted table keeps the table", async () => {
    const ledger = memoryLedger();
    const to = await pasteInto("", copyAll(make(TABLE, ledger)), ledger);
    expect(to.state.selection).toBeInstanceOf(TextSelection);
    to.view.dispatch(to.state.tr.insertText("z"));
    expect(getFieldHtml(to)).toBe(`${TABLE}z`);
  });
});

describe("text keeps its spaces and line ends, whatever the ledger answers", () => {
  const down = (): CarrierLedger => ({
    ...memoryLedger(),
    known: () => Promise.reject(new Error("IPC down")),
  });

  it.each([
    ["two ", "one two three"],
    [" world", "hello worldthree"],
    ["a  b", "a  bthree"],
    ["a\nb", "a\nbthree"],
    ["<code>a  b</code>", "<code>a  b</code>three"],
    ["<b>a </b> b ", "<b>a </b> b three"],
    ["a<br> b", "a<br> bthree"],
  ])("%j", async (html, stored) => {
    for (const ledger of [memoryLedger(), down()]) {
      const before = stored.slice(0, stored.indexOf(html));
      const to = make(`${before}three`, ledger);
      const at = before.length + 1;
      to.view.dispatch(to.state.tr.setSelection(TextSelection.create(to.state.doc, at)));
      to.view.pasteHTML(copyAll(make(html, ledger)), pasteEvent());
      await settle();
      expect(getFieldHtml(to)).toBe(stored);
    }
  });

  it("a line cut with its line break lands as a line of its own", async () => {
    for (const ledger of [memoryLedger(), down()]) {
      const editor = make("one<br>two<br>three", ledger);
      const select = (from: number, to: number) => {
        const { tr, doc } = editor.state;
        editor.view.dispatch(tr.setSelection(TextSelection.create(doc, from, to)));
      };
      select(1, 5);
      const clip = editor.view.serializeForClipboard(editor.state.selection.content()).dom
        .innerHTML;
      editor.view.dispatch(editor.state.tr.deleteSelection());
      select(5, 5);
      editor.view.pasteHTML(clip, pasteEvent());
      await settle();
      expect(getFieldHtml(editor)).toBe("two<br>one<br>three");
    }
  });

  it("an empty line stays", async () => {
    expect(await moved("a<div><br></div><div>b</div>")).toBe("a<div><br></div><div>b</div>");
  });

  it("a word cut out of a sentence takes its space along", async () => {
    const ledger = memoryLedger();
    const from = make("one two three", ledger);
    from.view.dispatch(from.state.tr.setSelection(TextSelection.create(from.state.doc, 5, 9)));
    const clip = from.view.serializeForClipboard(from.state.selection.content()).dom.innerHTML;
    expect(getFieldHtml(await pasteInto("", clip, ledger))).toMatch(/^(<div>)?two (<\/div>)?$/);
  });
});

it("a word of a code block stays a word in an empty field", async () => {
  const ledger = memoryLedger();
  const from = make("<pre>let x = 1</pre>", ledger);
  from.view.dispatch(from.state.tr.setSelection(TextSelection.create(from.state.doc, 5, 6)));
  const clip = from.view.serializeForClipboard(from.state.selection.content()).dom.innerHTML;
  expect(getFieldHtml(await pasteInto("", clip, ledger))).toBe("x");
});

describe("a field no parser can open in time (one raw block)", () => {
  const words = Array.from({ length: 400 }, (_, i) => `word ${String(i)}`);
  const html = words.map((word, i) => `<b id="${String(i)}">${word}<p>`).join("");

  it.each([true, false])("moves as its whole text (the ledger answers: %s)", async (answers) => {
    const ledger = memoryLedger();
    if (!answers) ledger.known = () => Promise.reject(new Error("IPC down"));
    const from = make(html, ledger);
    expect(getFieldHtml(from)).toBe(html);
    expect(getFieldHtml(await pasteInto("", copyAll(from), ledger))).toBe(words.join("<br>"));
  });

  it("has its whole text on the clipboard's plain side, too", () => {
    const from = make(html, memoryLedger());
    from.view.dispatch(from.state.tr.setSelection(new AllSelection(from.state.doc)));
    const { text } = from.view.serializeForClipboard(from.state.selection.content());
    expect(text).toBe(words.join("\n"));
  });
});

describe("the plain text of a copy", () => {
  it.each([
    ["a line break", "Paris<br>France", "Paris\nFrance"],
    ["blocks and an empty line", "a<div><br></div><div>b</div>", "a\n\nb"],
    ["blocks in a block, and a list", "<div><div>a</div>b</div><ul><li>c</li></ul>", "a\nb\nc"],
    ["formulas", "area \\(\\pi r^2\\) \\[x\\]", "area \\(\\pi r^2\\) \\[x\\]"],
    ["a sound", "say [sound:a.mp3]", "say [sound:a.mp3]"],
    [
      "a table, its empty cells too",
      "x<table>\n<tbody>\n<tr><td></td>\n<td>b</td></tr>\n\n<tr><td><div>c</div><div>d</div></td><td></td></tr></tbody></table>y",
      "x\n\tb\nc d\t\ny",
    ],
    ["a line between texts", "a<hr>b", "a\n\nb"],
    ["a comment and a code block", "a<!-- c --><pre>x\n  y</pre>", "a\nx\n  y"],
  ])("%s", (_name, html, wanted) => {
    const editor = make(html, memoryLedger());
    editor.view.dispatch(editor.state.tr.setSelection(new AllSelection(editor.state.doc)));
    const { text } = editor.view.serializeForClipboard(editor.state.selection.content());
    expect(text).toBe(wanted);
  });

  it("brings lines, formulas and sounds back when it is pasted as plain text", () => {
    const html = "Paris<br>France \\(x\\) [sound:a.mp3]";
    const editor = make(html, memoryLedger());
    editor.view.dispatch(editor.state.tr.setSelection(new AllSelection(editor.state.doc)));
    const { text } = editor.view.serializeForClipboard(editor.state.selection.content());
    const to = make("", memoryLedger());
    to.view.pasteText(text, pasteEvent());
    expect(getFieldHtml(to)).toBe(html);
  });
});

describe("a line moved within a code block", () => {
  async function moveLine(ledger: CarrierLedger): Promise<string> {
    const editor = make("<pre>a\nb\nc\nd\n</pre>", ledger);
    const select = (from: number, to: number) => {
      const { tr, doc } = editor.state;
      editor.view.dispatch(tr.setSelection(TextSelection.create(doc, from, to)));
    };
    select(3, 5);
    const clip = editor.view.serializeForClipboard(editor.state.selection.content()).dom.innerHTML;
    editor.view.dispatch(editor.state.tr.deleteSelection());
    select(5, 5);
    editor.view.pasteHTML(clip, pasteEvent());
    await settle();
    return getFieldHtml(editor);
  }

  it("leaves one block", async () => {
    expect(await moveLine(memoryLedger())).toBe("<pre>a\nc\nb\nd\n</pre>");
  });

  it("leaves one block when the ledger cannot answer", async () => {
    const ledger = memoryLedger();
    ledger.known = () => Promise.reject(new Error("IPC down"));
    expect(await moveLine(ledger)).toBe("<pre>a\nc\nb\nd\n</pre>");
  });
});

it("a line moved to before another line and text adds no line break", async () => {
  const ledger = memoryLedger();
  const clip = copyAll(make("<hr>", ledger));
  const to = make("a<hr>b", ledger);
  to.view.dispatch(to.state.tr.setSelection(TextSelection.create(to.state.doc, 2)));
  to.view.pasteHTML(clip, pasteEvent());
  await settle();
  expect(getFieldHtml(to)).toBe("a<hr><hr>b");
  to.view.dispatch(to.state.tr.insertText("z"));
  expect(getFieldHtml(to)).toBe("a<hr>z<hr>b");
});

describe("a copy or cut the browser sends to the page, not to the field (a field with only a table)", () => {
  function send(type: "copy" | "cut", focused: boolean) {
    const editor = make(TABLE, memoryLedger());
    document.body.append(editor.view.dom);
    if (focused) editor.view.dom.focus();
    editor.view.dispatch(editor.state.tr.setSelection(new AllSelection(editor.state.doc)));
    document.getSelection()?.removeAllRanges();
    const data = new Map<string, string>();
    const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
      clipboardData: {
        clearData: () => {
          data.clear();
        },
        setData: (kind: string, value: string) => data.set(kind, value),
      },
    });
    document.body.dispatchEvent(event);
    const html = getFieldHtml(editor);
    editor.view.dom.remove();
    return { html, prevented: event.defaultPrevented, copied: data.get("text/html") ?? "" };
  }

  it("copies the field", () => {
    const { html, prevented, copied } = send("copy", true);
    expect([html, prevented]).toEqual([TABLE, true]);
    expect(copied).toContain("data-jade-copy");
  });

  it("cuts the field", () => {
    const { html, copied } = send("cut", true);
    expect(html).toBe("");
    expect(copied).toContain("data-jade-copy");
  });

  it("leaves a field without the focus alone", () => {
    expect(send("cut", false)).toEqual({ html: TABLE, prevented: false, copied: "" });
  });
});

describe("what a moved copy may not bring", () => {
  it("handlers, script URLs and scripts stay out", async () => {
    expect(
      await moved(
        '<table onclick="x()"><tbody><tr><td><a href="javascript:x()">a</a></td></tr></tbody></table>' +
          '<div onclick="x()" class="k">b</div><video src="v.mp4" onerror="x()"></video>' +
          "<table><tbody><tr><td>c<script>x()</script></td></tr></tbody></table>",
      ),
    ).toBe(
      "<table><tbody><tr><td><a>a</a></td></tr></tbody></table>" +
        '<div class="k">b</div><video src="v.mp4"></video>' +
        "<table><tbody><tr><td>c</td></tr></tbody></table>",
    );
  });
});

it("a handler on a form stays out", async () => {
  const html =
    '<table><tbody><tr><td><form onsubmit="x()"><input name="attributes"></form></td></tr></tbody></table>';
  expect(await moved(html)).toBe(html.replace(' onsubmit="x()"', ""));
});

describe("only the exact copy of this run of the app counts as one", () => {
  const STRIKE = '<s class="k">x</s>';

  it("a copy from before a restart pastes under the web rules", async () => {
    const clip = copyAll(make(STRIKE, memoryLedger()));
    expect(getFieldHtml(await pasteInto("", clip, memoryLedger()))).toBe("x");
  });

  it("a ledger that cannot answer: the web rules, and the text still lands", async () => {
    const ledger = memoryLedger();
    const clip = copyAll(make(STRIKE, ledger));
    ledger.known = () => Promise.reject(new Error("IPC down"));
    expect(getFieldHtml(await pasteInto("", clip, ledger))).toBe("x");
  });

  it("a copy changed by one character is refused", async () => {
    const ledger = memoryLedger();
    const clip = copyAll(make(STRIKE, ledger));
    const token = /data-jade-copy="([^"]+)"/.exec(clip)?.[1] ?? "";
    expect(token).not.toBe("");
    const last = token.slice(-6, -5) === "A" ? "B" : "A";
    const forged = clip.replace(token, `${token.slice(0, -6)}${last}${token.slice(-5)}`);
    expect(getFieldHtml(await pasteInto("", forged, ledger))).toBe("x");
  });

  it("a copy whose text another program changed pastes what is on the clipboard", async () => {
    const ledger = memoryLedger();
    const clip = copyAll(make('<s class="k">old</s>', ledger)).replace(">old<", ">new<");
    expect(getFieldHtml(await pasteInto("", clip, ledger))).toBe("new");
  });

  it("pieces of two long copies never make a third", async () => {
    const ledger = memoryLedger();
    const long = (c: string) => `<s class="${c.repeat(100_000)}">x</s>`;
    const token = (clip: string) => /data-jade-copy="([^"]+)"/.exec(clip)?.[1] ?? "";
    const clip = copyAll(make(long("a"), ledger));
    const a = token(clip);
    const b = token(copyAll(make(long("b"), ledger)));
    expect(a.length).toBe(b.length);
    const mixed = a.slice(0, LEDGER_CARRIER_MAX) + b.slice(LEDGER_CARRIER_MAX);
    expect(getFieldHtml(await pasteInto("", clip.replace(a, mixed), ledger))).toBe("x");
  });

  it("a copy the web rules keep whole asks nothing and goes in at once", () => {
    const ledger = memoryLedger();
    const clip = copyAll(make('<b>a</b> <a href="https://e.example/">b</a><br>c', ledger));
    const to = make("", ledger);
    to.view.pasteHTML(clip, pasteEvent());
    expect(getFieldHtml(to)).toContain('<b>a</b> <a href="https://e.example/">b</a><br>c');
    expect([ledger.tags.size, ledger.asked]).toEqual([0, 0]);
  });
});
