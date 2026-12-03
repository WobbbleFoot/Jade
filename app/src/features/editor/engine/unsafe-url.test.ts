/**
 * SEC-UNSAFE-ATTR: a URL is judged the way a browser reads it (WHATWG URL parsing strips tabs and
 * newlines anywhere and control characters at the ends), so a script URL in any spelling is
 * refused by a paste, a new link and the link tooltip. Only http:, https: and mailto: links are
 * kept (as in the card frame), plus embedded pictures on `img src`. Stored field HTML is never
 * filtered: a note that already has a tel:/ftp:/file: link keeps it.
 */
import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CarrierLedger } from "./carrier-check";
import { CARRIER, encodeCarrier } from "./display";
import { isScriptAttr, isUnsafeAttr } from "./html";
import { cleanPastedHtml, createFieldEditor, getFieldHtml } from "./index";

// Spies that keep the real behaviour: the cost tests count how often a value is judged.
vi.mock(import("./html"), { spy: true });

/** This run of the app's carrier ledger (Rust's, in memory), shared by every editor here. */
const tags = new Set<string>();
const ledger: CarrierLedger = {
  remember: (carriers) => {
    for (const c of carriers) tags.add(c);
    return Promise.resolve();
  },
  known: (carriers) => Promise.resolve(carriers.map((c) => tags.has(c))),
};
// Each test starts a new run of the app: nothing copied yet.
beforeEach(() => {
  tags.clear();
});

/** Lets the ledger's answer arrive (it is a promise, as an IPC reply is). */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

let editors: Editor[] = [];
function make(html: string): Editor {
  const editor = createFieldEditor({
    html,
    otherFields: () => [],
    element: document.createElement("div"),
    carrierLedger: ledger,
  });
  editors.push(editor);
  return editor;
}
afterEach(() => {
  for (const e of editors) e.destroy();
  editors = [];
});

function selectAll(editor: Editor): void {
  const { doc } = editor.state;
  editor.view.dispatch(
    editor.state.tr.setSelection(TextSelection.create(doc, 1, doc.content.size - 1)),
  );
}

/** Script and other refused URLs, as decoded attribute values. */
const REFUSED: [string, string][] = [
  ["tab inside the scheme", "java\tscript:alert(1)"],
  ["newline inside the scheme", "java\nscript:alert(1)"],
  ["carriage return inside the scheme", "java\rscript:alert(1)"],
  ["leading control character", "\u0001javascript:alert(1)"],
  ["mixed case", "JaVaScRiPt:alert(1)"],
  ["leading space", " javascript:alert(1)"],
  ["vbscript", "vbscript:msgbox(1)"],
  ["data HTML", "data:text/html,<script>alert(1)</script>"],
  ["data image on a link", "data:image/png;base64,AAAA"],
  ["tel", "tel:+15551234"],
  ["ftp", "ftp://e.example/f"],
  ["file", "file:///etc/passwd"],
];

/** Kept URLs. */
const KEPT: string[] = [
  "https://e.example/a?b=c",
  "http://e.example/",
  "mailto:a@e.example",
  "page.html",
  "#anchor",
];

const attr = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

describe("pasted links keep only http, https and mailto URLs", () => {
  it.each(REFUSED)("drops a link: %s", (_name, href) => {
    expect(cleanPastedHtml(`<a href="${attr(href)}">a</a>`)).toBe("a");
  });

  it("drops a script URL typed with a character reference", () => {
    expect(cleanPastedHtml('<a href="&#x6A;avascript:alert(1)">a</a>')).toBe("a");
    expect(cleanPastedHtml('<a href="java&#9;script:alert(1)">a</a>')).toBe("a");
  });

  it.each(KEPT.map((u) => [u]))("keeps %s", (href) => {
    expect(cleanPastedHtml(`<a href="${attr(href)}">a</a>`)).toBe(`<a href="${attr(href)}">a</a>`);
  });
});

describe("pasted pictures", () => {
  // A picture left without a source is not pasted; its description, if any, is kept as text.
  it.each([
    [
      "a word processor's temporary file",
      "file:///C:/Users/a/AppData/Local/Temp/msohtmlclip1/01/clip_image001.png",
    ],
    ["a page's blob", "blob:https://e.example/0b5e"],
  ])("keeps the description of a picture from %s as text", (_name, src) => {
    expect(cleanPastedHtml(`<img src="${src}" alt="Cell &amp; <nucleus>">`)).toBe(
      "Cell &amp; &lt;nucleus&gt;",
    );
    expect(cleanPastedHtml(`a<img src="${src}">b`)).toBe("ab");
  });

  it("drops an HTML data URL on a picture", () => {
    expect(cleanPastedHtml('<img src="data:text/html,<script>alert(1)</script>">')).toBe("");
  });

  it("drops a script URL on a picture", () => {
    expect(cleanPastedHtml('<img src="java&#9;script:alert(1)">')).toBe("");
  });

  it.each([
    ["dog.jpg"],
    ["my photo.png"],
    ["data:image/png;base64,AAAA"],
    ["https://e.example/p.png"],
  ])("keeps %s", (src) => {
    expect(cleanPastedHtml(`<img src="${src}">`)).toBe(`<img src="${src}">`);
  });
});

describe("an embedded picture is a safe source on a picture only", () => {
  const SVG = "data:image/svg+xml,<svg onload=alert(1)>";

  it.each([["iframe"], ["embed"], ["object"], ["video"], ["source"]])(
    "refuses a data:image/ source on %s",
    (tag) => {
      expect(isUnsafeAttr(tag, "src", SVG)).toBe(true);
      expect(isScriptAttr(tag, "src", SVG)).toBe(true);
    },
  );

  it("keeps a data:image/ source on img", () => {
    expect(isUnsafeAttr("img", "src", SVG)).toBe(false);
    expect(isScriptAttr("img", "src", "data:image/png;base64,AAAA")).toBe(false);
  });
});

describe("a new link takes only http, https and mailto URLs", () => {
  it.each(REFUSED)("refuses %s", (_name, href) => {
    const editor = make("go");
    selectAll(editor);
    expect(editor.commands.setLink(href)).toBe(false);
    expect(getFieldHtml(editor)).toBe("go");
  });

  it("takes a typed character reference as text: a relative link, never a script URL", () => {
    // The reference is not decoded, so the URL is relative (kept) and its `&` is stored escaped.
    const editor = make("go");
    selectAll(editor);
    expect(editor.commands.setLink("&#x6A;avascript:alert(1)")).toBe(true);
    expect(getFieldHtml(editor)).toBe('<a href="&amp;#x6A;avascript:alert(1)">go</a>');
  });

  it.each(KEPT.map((u) => [u]))("accepts %s", (href) => {
    const editor = make("go");
    selectAll(editor);
    expect(editor.commands.setLink(href)).toBe(true);
    expect(getFieldHtml(editor)).toBe(`<a href="${attr(href)}">go</a>`);
  });
});

describe("the link tooltip never shows a script URL", () => {
  it.each([
    ["tab", "java&#9;script:alert(1)"],
    ["newline", "java&#10;script:alert(1)"],
    ["leading control", "&#1;javascript:alert(1)"],
  ])("no tooltip for a script URL split by a %s", (_name, href) => {
    const editor = make(`<a href="${href}">x</a>`);
    const link = editor.view.dom.querySelector("a");
    expect(link?.hasAttribute("title")).toBe(false);
    expect(editor.view.dom.innerHTML).not.toMatch(/script:/);
  });
});

/** What a cut or copy of the selection puts on the clipboard, as HTML. */
function copySelection(editor: Editor): string {
  return editor.view.serializeForClipboard(editor.state.selection.content()).dom.innerHTML;
}

/** jsdom has no `ClipboardEvent`; ProseMirror only needs an event to hand to paste handlers. */
const pasteEvent = (): ClipboardEvent => new Event("paste") as ClipboardEvent;

/** jsdom has no `DataTransfer`; a drop only reads it when there is no dragged slice. */
class DataTransferStub {
  getData(): string {
    return "";
  }
}

function select(editor: Editor, from: number, to: number): void {
  editor.view.dispatch(
    editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from, to)),
  );
}

/** Script URLs a forged bookkeeping attribute might carry. */
const SCRIPT_URLS: string[] = [
  "java\tscript:alert(1)",
  "javascript:alert(1)",
  " JavaScript:alert(1)",
  "\u0001javascript:alert(1)",
  "vbscript:msgbox(1)",
  "data:text/html,<script>alert(1)</script>",
  "data:image/svg+xml,<svg onload=alert(1)>",
  "http://[",
];

describe("a stored link moved or copied between fields keeps its target", () => {
  const STORED = ["tel:+15551234", "ftp://e.example/f", "file:///tmp/x"];

  it.each(STORED.map((h) => [h]))(
    "cut and paste of a stored %s link within a field",
    async (href) => {
      const editor = make(`<a href="${href}">call</a>, then more`);
      select(editor, 1, 5);
      const html = copySelection(editor);
      editor.commands.deleteSelection();
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      expect(editor.view.pasteHTML(html, pasteEvent())).toBe(true);
      await settle();
      expect(getFieldHtml(editor)).toBe(`, then more<a href="${href}">call</a>`);
    },
  );

  it.each(STORED.map((h) => [h]))("copy of a stored %s link into another field", async (href) => {
    const from = make(`<a href="${href}">call</a> me`);
    select(from, 1, 5);
    const to = make("");
    expect(to.view.pasteHTML(copySelection(from), pasteEvent())).toBe(true);
    await settle();
    expect(getFieldHtml(to)).toBe(`<a href="${href}">call</a>`);
  });

  it.each(SCRIPT_URLS.filter((h) => h !== "http://[").map((h) => [h]))(
    "a bookkeeping attribute of this session still cannot bring the script URL %j",
    (href) => {
      const carrier = encodeCarrier("link", { htmlAttrs: [["href", href]] });
      expect(cleanPastedHtml(`<a ${CARRIER}="${carrier}">a</a>`)).toBe("a");
    },
  );

  // Decision (r2): a stored link the URL parser cannot read is not a script URL, so moving it
  // within the session keeps it. From anywhere else it is refused (see the forged cases).
  it("cut and paste of a stored link the URL parser cannot read keeps its target", async () => {
    const editor = make('<a href="https://exa mple.com">call</a>, then more');
    select(editor, 1, 5);
    const html = copySelection(editor);
    editor.commands.deleteSelection();
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    expect(editor.view.pasteHTML(html, pasteEvent())).toBe(true);
    await settle();
    expect(getFieldHtml(editor)).toBe(', then more<a href="https://exa mple.com">call</a>');
    expect(cleanPastedHtml('<a href="https://exa mple.com">a</a>')).toBe("a");
  });

  // Guard, not a regression test: ProseMirror moves its own slice on an in-field drag and never
  // re-reads HTML, so this passed before the fix too. It pins that a drag keeps the target.
  it("dragging a stored tel: link within the field keeps its target", () => {
    const editor = make('<a href="tel:+15551234">call</a>, then more');
    select(editor, 1, 5);
    const { view } = editor;
    view.dragging = { slice: editor.state.selection.content(), move: true };
    // jsdom has no layout: drop at the end of the text.
    const end = editor.state.doc.content.size - 1;
    view.posAtCoords = () => ({ pos: end, inside: -1 });
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: new DataTransferStub() });
    view.dom.dispatchEvent(drop);
    expect(getFieldHtml(editor)).toBe(', then more<a href="tel:+15551234">call</a>');
  });

  it("the same links pasted from outside the editor lose their target", () => {
    for (const href of STORED) {
      expect(cleanPastedHtml(`<a href="${href}">a</a>`)).toBe("a");
    }
  });
});

/**
 * A bookkeeping attribute as a web page can make one: the right shape, but without this app
 * load's nonce (none, or a guess).
 */
function forge(n: string, a: Record<string, unknown>, s?: string): string {
  return btoa(JSON.stringify(s === undefined ? { n, a } : { n, a, s }));
}

describe("a bookkeeping attribute from outside this session is held to the paste allowlist", () => {
  // Harmless in the editor, but an exported deck hands non-web links to the OS when clicked.
  const OS_LINKS = [
    "file:///C:/Windows/System32/calc.exe",
    "ms-msdt:/id PCWDiagnostic",
    "search-ms:query=x&crumb=location:\\\\host\\share",
    "smb://host/share",
    "x-custom-app://run",
    "tel:+15551234",
  ];
  const FORGERIES: [string, string | undefined][] = [
    ["no nonce", undefined],
    ["a guessed nonce", "00000000000000000000000000000000"],
  ];

  describe.each(FORGERIES)("forged with %s", (_name, nonce) => {
    it.each([...OS_LINKS, ...SCRIPT_URLS].map((h) => [h]))("refuses the href %j", (href) => {
      const forged = forge("link", { htmlAttrs: [["href", href]] }, nonce);
      expect(cleanPastedHtml(`<a ${CARRIER}="${forged}">a</a>`)).toBe("a");
    });

    it("refuses a file: picture source and keeps its description", () => {
      const forged = forge(
        "image",
        {
          htmlAttrs: [
            ["src", OS_LINKS[0]],
            ["alt", "x"],
          ],
        },
        nonce,
      );
      expect(cleanPastedHtml(`<img src="dog.jpg" ${CARRIER}="${forged}">`)).toBe("x");
    });

    it("keeps an https link it carries", () => {
      const forged = forge("link", { htmlAttrs: [["href", "https://e.example/"]] }, nonce);
      expect(cleanPastedHtml(`<a ${CARRIER}="${forged}">a</a>`)).toBe(
        '<a href="https://e.example/">a</a>',
      );
    });
  });

  it("a link copied before the app was restarted keeps only a web target", async () => {
    const from = make('<a href="tel:+15551234">call</a> <a href="https://e.example/">web</a>');
    selectAll(from);
    const copied = copySelection(from);
    // A restart: the engine is loaded again, with a ledger that knows nothing (a new process).
    vi.resetModules();
    const restarted = await import("./index");
    expect(restarted.cleanPastedHtml(copied)).toBe(
      '<div>call <a href="https://e.example/">web</a></div>',
    );
    const to = restarted.createFieldEditor({
      element: document.createElement("div"),
      carrierLedger: {
        remember: () => Promise.resolve(),
        known: (c) => Promise.resolve(c.map(() => false)),
      },
    });
    editors.push(to);
    to.view.pasteHTML(copied, pasteEvent());
    await settle();
    expect(getFieldHtml(to)).toBe('call <a href="https://e.example/">web</a>');
  });
});

describe("a bookkeeping attribute supplies a target only to its own kind of element", () => {
  it("a span's attributes give a link no href", () => {
    const carrier = encodeCarrier("span", { htmlAttrs: [["href", "https://e.example/"]] });
    expect(cleanPastedHtml(`<a href="https://e.example/" ${CARRIER}="${carrier}">a</a>`)).toBe("a");
  });

  it("a span's attributes give a picture no source", () => {
    const carrier = encodeCarrier("span", { htmlAttrs: [["src", "dog.jpg"]] });
    expect(cleanPastedHtml(`<img src="dog.jpg" ${CARRIER}="${carrier}">`)).toBe("");
  });
});

describe("the description of a refused picture is spaced from the words around it", () => {
  const img = '<img src="blob:https://e.example/0b5e" alt="Cell">';
  it.each([
    ["between words", `a${img}b`, "a Cell b"],
    ["with spaces already there", `a ${img} b`, "a Cell b"],
    ["at the start", `${img}b`, "Cell b"],
    ["at the end", `a${img}`, "a Cell"],
    ["after a bold word", `<b>a</b>${img}`, "<b>a</b> Cell"],
    ["alone", img, "Cell"],
    ["after a comment", `a <!--x-->${img}`, "a Cell"],
    ["after a dropped script", `a <script>x</script>${img}`, "a Cell"],
    ["after a block", `<div>a</div>${img}`, "<div>a</div>Cell"],
    ["at the start of a block", `<p>${img}b</p>`, "<div>Cell b</div>"],
    ["before a block", `${img}<p>b</p>`, "Cell<div>b</div>"],
    ["after a line break", `a<br>${img}`, "a<br>Cell"],
    ["past an empty span", `a<span></span>${img}<span></span>b`, "a Cell b"],
    ["inside a bold word", `<b>a${img}</b>b`, "<b>a Cell </b>b"],
    ["two side by side", `${img}<img src="blob:x" alt="Nucleus">`, "Cell Nucleus"],
    ["two around a word", `${img}and<img src="blob:x" alt="Nucleus">`, "Cell and Nucleus"],
    [
      "past one without a description",
      `${img}<img src="blob:x"><img src="blob:x" alt="N">`,
      "Cell N",
    ],
  ])("%s", (_name, html, expected) => {
    expect(cleanPastedHtml(html)).toBe(expected);
  });

  /**
   * Runs `paste` and counts the attribute values judged (each call of `isUnsafeAttr` or
   * `isScriptAttr`, the only callers of `judgeAttr`) and the URLs parsed (`new URL`). Both are
   * counted so the bound still holds whatever the judgement parses URLs with.
   */
  function judgedDuring(paste: () => void): { judged: number; parsed: number } {
    const judgeCalls = () =>
      vi.mocked(isUnsafeAttr).mock.calls.length + vi.mocked(isScriptAttr).mock.calls.length;
    const Real = globalThis.URL;
    let parsed = 0;
    globalThis.URL = class extends Real {
      constructor(url: string | URL, base?: string | URL) {
        super(url, base);
        parsed += 1;
      }
    };
    const before = judgeCalls();
    try {
      paste();
    } finally {
      globalThis.URL = Real;
    }
    return { judged: judgeCalls() - before, parsed };
  }

  // A hostile paste of many refused pictures with no description must not freeze the window: the
  // work grows with the number of pictures, not with its square.
  it("many refused pictures without a description are judged a bounded number of times each", () => {
    const n = 600;
    let out = "";
    const { judged, parsed } = judgedDuring(() => {
      out = cleanPastedHtml('<img src="blob:x">'.repeat(n));
    });
    expect(out).toBe("");
    expect(judged).toBeGreaterThanOrEqual(n);
    expect(judged).toBeLessThanOrEqual(3 * n);
    expect(parsed).toBeLessThanOrEqual(3 * n);
  });

  it("described pictures among many without a description are judged a bounded number of times each", () => {
    const group = `<img src="blob:x" alt="w">${'<img src="blob:x">'.repeat(29)}`;
    const groups = 20;
    let out = "";
    const { judged, parsed } = judgedDuring(() => {
      out = cleanPastedHtml(group.repeat(groups));
    });
    expect(out).toBe(Array.from({ length: groups }, () => "w").join(" "));
    expect(judged).toBeGreaterThanOrEqual(30 * groups);
    expect(judged).toBeLessThanOrEqual(4 * 30 * groups);
    expect(parsed).toBeLessThanOrEqual(4 * 30 * groups);
  });
});

describe("stored links are never filtered", () => {
  it.each([["tel:+15551234"], ["ftp://e.example/f"], ["file:///tmp/x"], ["javascript:alert(1)"]])(
    "a stored %s link survives an edit elsewhere in the field",
    (href) => {
      const html = `<a href="${href}">call</a> more`;
      const editor = make(html);
      editor.commands.insertContentAt(editor.state.doc.content.size - 1, " text");
      expect(getFieldHtml(editor)).toBe(`<a href="${href}">call</a> more text`);
    },
  );
});
