import type { Editor } from "@tiptap/core";
import { undo } from "@tiptap/pm/history";
import { TextSelection } from "@tiptap/pm/state";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectLinear, filled, samples } from "../../../test/linear";
import fixture from "./__fixtures__/round-trip-snippets.json";
import {
  addMediaFile,
  cleanPastedHtml,
  createFieldEditor,
  getFieldHtml,
  highestCloze,
  insertMediaFile,
  nextClozeNumber,
  pasteHtml,
  pastePlainText,
  plainTextToHtml,
  setFieldHtml,
  type MediaApi,
} from "./index";
import { formattingLoad, parseFragment, reopensTooMuch } from "./html";
import { parseFieldHtml } from "./parse";

const ROUND_TRIP_SNIPPETS: readonly string[] = fixture.snippets;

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

/** Selects the first occurrence of `text` (within one text node). */
function select(editor: Editor, text: string): void {
  const hits: number[] = [];
  editor.state.doc.descendants((node, pos) => {
    const i = node.isText ? (node.text ?? "").indexOf(text) : -1;
    if (i >= 0) hits.push(pos + i);
  });
  const from = hits[0];
  if (from === undefined) throw new Error(`text not found: ${text}`);
  const to = from + text.length;
  editor.view.dispatch(
    editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from, to)),
  );
}

describe("HTML round-trip", () => {
  it("has 50 snippets", () => {
    expect(ROUND_TRIP_SNIPPETS.length).toBe(50);
  });

  it.each(ROUND_TRIP_SNIPPETS.map((s) => [s]))("round-trips %j", (html) => {
    expect(getFieldHtml(make(html))).toBe(html);
  });

  it("models sound, MathJax and images as atoms; clozes stay text", () => {
    const doc = make('{{c1::a}} [sound:a.mp3] \\(x\\) <img src="a.png">').getJSON();
    const types = JSON.stringify(doc);
    expect(types).toContain('"type":"sound"');
    expect(types).toContain('"type":"mathjax"');
    expect(types).toContain('"type":"image"');
    expect(types).toContain("{{c1::a}}");
  });

  it("never renders event handlers or script URLs into the editor DOM", () => {
    const editor = make('<img src="a.png" onerror="alert(1)"><a href="javascript:alert(1)">x</a>');
    const dom = editor.view.dom.innerHTML;
    expect(dom).not.toContain("onerror");
    expect(dom).not.toContain("javascript:");
    // ...but the stored field HTML is preserved byte-for-byte.
    expect(getFieldHtml(editor)).toBe(
      '<img src="a.png" onerror="alert(1)"><a href="javascript:alert(1)">x</a>',
    );
  });

  it("renders unknown blocks as inert placeholders, not live HTML", () => {
    const editor = make('<iframe src="https://evil.example"></iframe><script>alert(1)</script>');
    expect(editor.view.dom.querySelector("iframe, script")).toBeNull();
    expect(getFieldHtml(editor)).toBe(
      '<iframe src="https://evil.example"></iframe><script>alert(1)</script>',
    );
  });

  it("gives images without alt text their filename in the editor only", () => {
    const editor = make('<img src="media/dog.jpg"><img src="b.png" alt="a bee">');
    // ProseMirror adds decorative separator images (alt="") after trailing inline atoms.
    const imgs = editor.view.dom.querySelectorAll("img:not(.ProseMirror-separator)");
    expect(imgs[0]?.getAttribute("alt")).toBe("dog.jpg");
    expect(imgs[1]?.getAttribute("alt")).toBe("a bee");
    expect(getFieldHtml(editor)).toBe('<img src="media/dog.jpg"><img src="b.png" alt="a bee">');
  });

  it("setFieldHtml replaces content", () => {
    const editor = make("a");
    setFieldHtml(editor, "<b>b</b>");
    expect(getFieldHtml(editor)).toBe("<b>b</b>");
  });
});

describe("formatting commands produce Anki HTML", () => {
  it("bold / italic / underline / sub / sup", () => {
    const editor = make("hello world");
    select(editor, "world");
    editor.commands.toggleBold();
    expect(getFieldHtml(editor)).toBe("hello <b>world</b>");
    editor.commands.toggleItalic();
    editor.commands.toggleUnderline();
    expect(getFieldHtml(editor)).toBe("hello <b><i><u>world</u></i></b>");
    editor.commands.toggleSuperscript();
    editor.commands.toggleSubscript();
    expect(getFieldHtml(editor)).toContain("<sub>");
    expect(getFieldHtml(editor)).not.toContain("<sup>");
  });

  it("colour and highlight as styled spans; rejects CSS injection", () => {
    const editor = make("text");
    select(editor, "text");
    expect(editor.commands.setTextColor("#ff0000")).toBe(true);
    expect(getFieldHtml(editor)).toBe('<span style="color: #ff0000;">text</span>');
    editor.commands.setTextColor("blue");
    expect(getFieldHtml(editor)).toBe('<span style="color: blue;">text</span>');
    expect(editor.commands.setHighlight("red; background: url(x)")).toBe(false);
    editor.commands.unsetTextColor();
    expect(getFieldHtml(editor)).toBe("text");
  });

  it("links reject script URLs", () => {
    const editor = make("go");
    select(editor, "go");
    expect(editor.commands.setLink("javascript:alert(1)")).toBe(false);
    editor.commands.setLink("https://a.example");
    expect(getFieldHtml(editor)).toBe('<a href="https://a.example">go</a>');
  });

  it("clear formatting and lists", () => {
    const editor = make("<b>x</b>");
    select(editor, "x");
    editor.commands.clearFormatting();
    expect(getFieldHtml(editor)).toBe("x");
    editor.commands.toggleBulletList();
    expect(getFieldHtml(editor)).toBe("<ul><li>x</li></ul>");
  });

  it("line break inserts <br>", () => {
    const editor = make("ab");
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 2)));
    editor.commands.insertLineBreak();
    expect(getFieldHtml(editor)).toBe("a<br>b");
  });

  it("undo restores the original HTML", () => {
    const editor = make("undo me");
    select(editor, "me");
    editor.commands.toggleBold();
    expect(getFieldHtml(editor)).toBe("undo <b>me</b>");
    expect(undo(editor.state, editor.view.dispatch)).toBe(true);
    expect(getFieldHtml(editor)).toBe("undo me");
  });
});

describe("cloze numbering", () => {
  it("highest / next numbers", () => {
    expect(highestCloze(["no cloze"])).toBe(0);
    expect(highestCloze(["{{c1::a}} {{c3::b}}", "{{c12::c}}"])).toBe(12);
    expect(nextClozeNumber([], false)).toBe(1);
    expect(nextClozeNumber([], true)).toBe(1);
    expect(nextClozeNumber(["{{c2::a}}"], false)).toBe(3);
    expect(nextClozeNumber(["{{c2::a}}"], true)).toBe(2);
  });

  it("wraps the selection with a new number", () => {
    const editor = make("Paris is in France");
    select(editor, "Paris");
    editor.commands.wrapCloze();
    expect(getFieldHtml(editor)).toBe("{{c1::Paris}} is in France");
    select(editor, "France");
    editor.commands.wrapCloze();
    expect(getFieldHtml(editor)).toBe("{{c1::Paris}} is in {{c2::France}}");
  });

  it("same number reuses the highest", () => {
    const editor = make("{{c2::a}} b");
    select(editor, "b");
    editor.commands.wrapCloze({ same: true });
    expect(getFieldHtml(editor)).toBe("{{c2::a}} {{c2::b}}");
  });

  it("counts clozes in the note's other fields", () => {
    const editor = make("x", ["{{c4::other}}"]);
    select(editor, "x");
    editor.commands.wrapCloze();
    expect(getFieldHtml(editor)).toBe("{{c5::x}}");
  });

  it("empty selection inserts an empty cloze with the caret inside", () => {
    const editor = make("");
    editor.commands.wrapCloze();
    expect(getFieldHtml(editor)).toBe("{{c1::}}");
    editor.commands.insertContent("typed");
    expect(getFieldHtml(editor)).toBe("{{c1::typed}}");
  });

  it("keeps formatting inside the cloze", () => {
    const editor = make("<b>bold</b>");
    select(editor, "bold");
    editor.commands.wrapCloze();
    expect(getFieldHtml(editor)).toBe("<b>{{c1::bold}}</b>");
  });
});

describe("paste cleaning", () => {
  const cases: [string, string, string][] = [
    [
      "keeps basic formatting",
      "<b>a</b> <i>b</i> <u>c</u> <sub>d</sub><sup>e</sup>",
      "<b>a</b> <i>b</i> <u>c</u> <sub>d</sub><sup>e</sup>",
    ],
    ["renames strong/em/p", "<p><strong>a</strong> <em>b</em></p>", "<div><b>a</b> <i>b</i></div>"],
    ["drops scripts and styles", "<style>b{}</style><script>x()</script>ok", "ok"],
    [
      "drops event handlers",
      '<b onclick="x()">a</b><img src="i.png" onerror="y()">',
      '<b>a</b><img src="i.png">',
    ],
    ["drops javascript links", '<a href="javascript:x()">a</a>', "a"],
    [
      "keeps safe links",
      '<a href="https://e.com" class="c">a</a>',
      '<a href="https://e.com">a</a>',
    ],
    ["unwraps unknown elements", "<article><section>text</section></article>", "text"],
    [
      "keeps only colours from styles",
      '<span style="font-family: Arial; color: red; font-size: 30px">r</span>',
      '<span style="color: red;">r</span>',
    ],
    ["unwraps style-less spans", '<span class="x" style="font-size: 2em">t</span>', "t"],
    ["keeps lists", "<ul><li>a</li><li>b</li></ul>", "<ul><li>a</li><li>b</li></ul>"],
    [
      "Word fragments",
      "<html><body><!--StartFragment--><b>w</b><!--EndFragment--></body></html>",
      "<b>w</b>",
    ],
    ["drops comments and meta", '<meta charset="utf-8"><!-- c -->x', "x"],
    ["drops iframes", '<iframe src="https://e.com"></iframe>y', "y"],
    ["escapes text", "a &lt; b", "a &lt; b"],
  ];
  it.each(cases)("%s", (_name, input, expected) => {
    expect(cleanPastedHtml(input)).toBe(expected);
  });

  it("plain text paste escapes and maps newlines to <br>", () => {
    expect(plainTextToHtml("a < b\r\nc\nd")).toBe("a &lt; b<br>c<br>d");
  });

  it("pasteHtml inserts cleaned HTML inline", () => {
    const editor = make("x");
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 2)));
    pasteHtml(editor, '<b style="font-size:9px">y</b>');
    expect(getFieldHtml(editor)).toBe("x<b>y</b>");
  });

  it("pastePlainText drops formatting", () => {
    const editor = make("");
    pastePlainText(editor, "one\ntwo");
    expect(getFieldHtml(editor)).toBe("one<br>two");
  });
});

describe("media insertion", () => {
  it("adds images and sounds through media_add_file and inserts the stored name", async () => {
    const mediaAddFile = vi.fn<MediaApi["mediaAddFile"]>((name) =>
      Promise.resolve({ status: "ok", data: `stored-${name}` }),
    );
    const api: MediaApi = { mediaAddFile };
    const editor = make("");
    const img = await insertMediaFile(editor, "cat.png", new Uint8Array([1, 2]), api);
    expect(img.status).toBe("ok");
    expect(mediaAddFile).toHaveBeenCalledWith("cat.png", [1, 2]);
    await insertMediaFile(editor, "a.mp3", new Uint8Array([3]), api);
    expect(getFieldHtml(editor)).toBe('<img src="stored-cat.png">[sound:stored-a.mp3]');
  });

  it("rejects unsupported types without calling IPC", async () => {
    const mediaAddFile = vi.fn<MediaApi["mediaAddFile"]>();
    const result = await addMediaFile("doc.exe", new Uint8Array(), { mediaAddFile });
    expect(result.status).toBe("error");
    expect(mediaAddFile).not.toHaveBeenCalled();
  });

  it("propagates IPC errors and leaves the field unchanged", async () => {
    const api: MediaApi = {
      mediaAddFile: () =>
        Promise.resolve({ status: "error", error: { kind: "Io", message: "disk full" } }),
    };
    const editor = make("keep");
    const result = await insertMediaFile(editor, "a.png", new Uint8Array(), api);
    expect(result.status).toBe("error");
    expect(getFieldHtml(editor)).toBe("keep");
  });
});

/** Units numbered from 0, so no two of their tags are the same, up to about `n` characters. */
function numbered(unit: (i: string) => string) {
  return (n: number) => {
    let html = "";
    for (let i = 0; html.length < n; i += 1) html += unit(String(i));
    return html;
  };
}
/** What the browser makes of `html`, in elements. */
const elementsOf = (html: string) => parseFragment(html).querySelectorAll("*").length;

describe("long imported fields (DESC-CAP)", () => {
  // Each unclosed one is opened again in every later paragraph, so the page would not come back.
  it.each([
    ["on its own", (i: string) => `<b id=${i}><p>`],
    ["with a bracket in a value", (i: string) => `<b id=">${i}"><p>`],
    ["closed only in a comment", (i: string) => `<b id=${i}><!-- </b> --><p>`],
    ["closed only in a value", (i: string) => `<b id=${i}><p title="</b>">`],
    ["closed only in a table cell", (i: string) => `<b id=${i}><table><td></b></table><p>`],
  ])("opens a field with formatting that is never closed in linear time (%s)", (_, unit) => {
    const html = numbered(unit)(8_000);
    const editor = make(html);
    expect(editor.view.dom.querySelectorAll("*").length).toBeLessThan(100);
    expect(editor.view.dom.textContent).toContain(html.slice(0, 100));
    expect(getFieldHtml(editor)).toBe(html);
    expectLinear(numbered(unit), (text) => getFieldHtml(make(text)), 4_000);
  });

  it("opens long but ordinary fields as before", () => {
    const fields = [
      numbered((i) => `<p>See <a href="https://a.b/${i}"><b>page</b> <i>${i}</i></a></p>`)(60_000),
      numbered((i) => `<div><font color="#${i}">word <br>${i}</font></div>`)(60_000),
      numbered((i) => `<a href="${i}"><div>card ${i}</div></a>`)(60_000),
      numbered((i) => `<b>word<b> ${i}<p>`)(20_000),
      `<img src="data:image/png;base64,${"A".repeat(200_000)}"><b>word</b>`,
    ];
    for (const html of fields) expect(reopensTooMuch(html), html.slice(0, 80)).toBe(false);
  });

  /** 100 times `<b>` with its own id around `inner`, then many lines: is it refused? */
  const around = (inner: string, close = "") =>
    Array.from({ length: 100 }, (_, i) => `<div><b k=${String(i)}>${inner}</b>${close}</div>`).join(
      "",
    ) + "<div>a</div>".repeat(1_000);

  it.each([
    [
      "a tag with a colon closed late",
      `${"<x:y>".repeat(10_000)}${numbered((i) => `<b k=${i}>`)(1_600)}${"</x:y>a".repeat(10_000)}`,
    ],
    [
      "a tag with a colon in a tag",
      `<p>${numbered((i) => `<b k=${i}></<x:y>b>`)(2_400)}${"<p>a".repeat(10_000)}`,
    ],
    [
      "a closing tag with a letter that only looks like its own",
      `<p>${numbered((i) => `<strike k=${i}></stri\u212Ae>`)(3_000)}${"<p>a".repeat(10_000)}`,
    ],
    ["eight blocks", around("<div>".repeat(8), "</div>".repeat(8))],
    ["a table", around("<table>", "</table>")],
    ["an object", around("<object>", "</object>")],
    ["a template", around("<template>", "</template>")],
    ["a page in an icon", around("<svg><foreignObject>", "</foreignObject></svg>")],
    ["an icon's name", around("<svg><desc>", "</desc></svg>")],
    ["an odd element in an icon's name", around("<svg><title><x></title></svg>")],
    ["a text box", around("<textarea>", "</textarea>")],
    ["a comment", around("<!--", "-->")],
  ])("refuses formatting the browser keeps open past its closing tag: %s", (_, html) => {
    expect(reopensTooMuch(html)).toBe(true);
  });

  it.each([
    ["blocks", around("<div><p>x</p></div>".repeat(8))],
    ["Word's own tags", around('x<o:p></o:p><st1:place w:st="on">y</st1:place>')],
    ["Word's conditions", around("<![if !supportLists]><span>1.</span><![endif]>x")],
    ["a reading, its closing tag left out", around("<ruby>漢<rt>かん</ruby>")],
    ["an icon", around('<svg><title>t</title><g><path d="M0"/></g></svg>')],
    ["an open element of no meaning", around("<my-icon><kbd>")],
  ])("accepts closed formatting around %s", (_, html) => {
    expect(reopensTooMuch(html)).toBe(false);
    expect(elementsOf(html)).toBeLessThan(5_000);
  });

  it("counts at least what the browser makes of odd formatting", () => {
    const pieces = ["<p>", "</p>", "<div>", "</div>", "<li>", "</li>", "<h1>", "</h1>", "</b>"];
    pieces.push("<b>", "<i>", "</i>", "</a>", "<table>", "<td>", "</td>", "</table>", "x", "<br>");
    pieces.push("<!--", "-->", '"', "'", ">", "<b x", '<p t="', "<svg>", "</svg>", "<b/>");
    pieces.push("<textarea>", "</textarea>", "<object>", "</object>", "<!-- </b> -->", "<span>");
    pieces.push("<a href=1>", "<b id=1>", "<b id=2>", "<b id='3'>", '<b id="4>">', "<i id=5 >");
    pieces.push(
      "<svg><title>",
      "</title>",
      "<foreignObject>",
      "</foreignObject>",
      "<x:y>",
      "</x:y>",
    );
    pieces.push(
      "<ruby>",
      "</ruby>",
      "<rt>",
      "<button>",
      "</button>",
      "<form>",
      "</form>",
      "<!--a-->",
    );
    pieces.push("<![if x]>", "<title>", "<x>", "</<x:y>b>", "<select>", "</select>", "<path/>");
    let highest = 0;
    for (const start of samples(pieces, 3_000, 20)) {
      // The same start with many paragraphs after it shows how much of it is opened each time.
      const html = `${start}${"<p>x".repeat(40)}`;
      const { tags, open } = formattingLoad(html);
      const elements = elementsOf(html);
      highest = Math.max(highest, elements);
      expect(elements, html).toBeLessThanOrEqual(tags * (open + 2));
      expect(elementsOf(`${html}<p>x`) - elements, html).toBeLessThanOrEqual(open + 1);
    }
    expect(highest).toBeGreaterThan(150);
  });

  it.each([["\\("], ["\\["], ["[sound:"], ["\\[sound:"]])(
    "reads repeated %s in linear time",
    (open) => {
      expectLinear((n) => filled(open, n), parseFieldHtml, 12_000);
    },
  );

  it("finds the same formulas and sounds as the simple pattern did", () => {
    const simple = /\\\(([\s\S]*?)\\\)|\\\[([\s\S]*?)\\\]|\[sound:([^\]]+?)\]/g;
    const pieces = ["\\(", "\\)", "\\[", "\\]", "[sound:", "]", "\\", "(", "a", "\n"];
    for (const text of samples(pieces, 5_000, 12)) {
      const found = (parseFieldHtml(text).content ?? [])
        .flatMap((block) => block.content ?? [])
        .filter((node) => node.type !== "text")
        .map((node) => node.attrs);
      const wanted = [...text.matchAll(simple)].map(([, inline, display, filename]) =>
        filename !== undefined
          ? { filename }
          : { latex: inline ?? display, display: inline === undefined },
      );
      expect(found, text).toEqual(wanted);
    }
  });

  it("replaces the colour of a span with a wide gap in its style in linear time", () => {
    const wide = (n: number) => `<span style="color:${" ".repeat(n)};x:y">word</span>`;
    const recolour = (html: string) => {
      const editor = make(html);
      editor.commands.selectAll();
      editor.commands.setTextColor("red");
      return getFieldHtml(editor);
    };
    expect(recolour('<span style=" color : blue ; ">word</span>')).toBe(
      '<span style="color: red;">word</span>',
    );
    expect(recolour(wide(2))).toContain('style="color:  ;x:y"');
    expectLinear(wide, recolour, 12_000);
  });
});
