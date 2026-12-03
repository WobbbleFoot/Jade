/**
 * What the field editor shows in the app window (SEC-S03, ADR-0006). Field HTML is shown as
 * elements from fixed lists with presentational attributes only; everything else stays in the
 * document model and is written back unchanged.
 */
import type { Editor } from "@tiptap/core";
import { DOMParser as ModelParser, DOMSerializer } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import { afterEach, describe, expect, it } from "vitest";
import {
  CARRIER,
  ELSEWHERE,
  MIXED_CASE_FIELD,
  ORDINARY_FIELDS,
  WHOLE_WINDOW,
  element,
  untrustedFields,
} from "./__fixtures__/display-corpus";
import fixture from "./__fixtures__/round-trip-snippets.json";
import { encodeCarrier } from "./display";
import { cleanPastedHtml, createFieldEditor, getFieldHtml, serializeFieldDoc } from "./index";

/** Names of the document's own functions, as a field might use them for ids or names. */
const MEMBERS = ["createElement", "getElementById", "querySelector"] as const;
const UNTRUSTED = untrustedFields(MEMBERS);

/** Attributes that may appear in the editor's DOM, with the values a field cannot choose. */
const SHOWN: ReadonlySet<string> = new Set([
  "style",
  "title",
  "alt",
  "src",
  "width",
  "height",
  "dir",
  "lang",
  "type",
  "start",
  "value",
  "color",
  "face",
  "size",
  CARRIER,
  "data-implicit",
  "data-filename",
  "data-latex",
  "data-display",
  "data-tag",
  "data-jade-sound",
  "data-jade-mathjax",
  "data-jade-raw",
]);
const SHOWN_STYLES: ReadonlySet<string> = new Set([
  "color",
  "background-color",
  "font-weight",
  "font-style",
  "text-decoration",
  "text-decoration-line",
  "font-size",
  "font-family",
  "text-align",
]);
const CHIP = "[data-jade-sound], [data-jade-mathjax], [data-jade-raw]";

/** An embedded picture big enough that its bookkeeping is longer than a paste may bring. */
const BIG_PICTURE = `<img src="data:image/png;base64,${"A".repeat(6_400_000)}">`;
/** Attribute names the HTML parser produces from stored fields (a leading `=`, Unicode spaces). */
const PARSER_MADE_NAMES = ["=x", "a b", "a　b"] as const;

/** Every attribute in the editor's DOM that a field could have chosen and that is not allowed. */
function notAllowed(root: Element): string[] {
  const out: string[] = [];
  for (const el of Array.from(root.querySelectorAll("*"))) {
    // ProseMirror's own layout helpers (separator images, trailing breaks).
    if ((el.getAttribute("class") ?? "").startsWith("ProseMirror-")) continue;
    for (const { name, value } of Array.from(el.attributes)) {
      const at = `${el.localName}[${name}=${value}]`;
      if (name === "contenteditable" && value === "false" && el.matches(CHIP)) continue;
      if (name === "draggable" && value === "true" && el.localName === "img") continue;
      if (name === "role" && value === "link" && el.localName === "a") continue;
      if (!SHOWN.has(name)) out.push(at);
      if (name === "style") {
        for (const decl of value.split(";").filter((d) => d.trim() !== "")) {
          const prop = decl.slice(0, decl.indexOf(":")).trim();
          if (!SHOWN_STYLES.has(prop) || /url\(|!important|vw|vh/i.test(decl)) out.push(at);
        }
      }
      if (
        name === "src" &&
        !value.startsWith("data:image/") &&
        /^([a-z][a-z0-9+.-]*:|\/)/i.test(value)
      ) {
        out.push(at);
      }
    }
  }
  return out;
}

let editors: Editor[] = [];
let hosts: HTMLElement[] = [];
function make(html: string, mediaUrl?: (name: string) => string): Editor {
  const host = document.createElement("div");
  document.body.append(host);
  hosts.push(host);
  const editor = createFieldEditor({ html, element: host, ...(mediaUrl ? { mediaUrl } : {}) });
  editors.push(editor);
  return editor;
}
afterEach(() => {
  for (const e of editors) e.destroy();
  for (const h of hosts) h.remove();
  editors = [];
  hosts = [];
});

/** Shows the field, then reads the shown DOM back through the schema's own parse rules. */
function showAndReadBack(editor: Editor): string {
  const shown = document.createElement("div");
  shown.append(DOMSerializer.fromSchema(editor.schema).serializeFragment(editor.state.doc.content));
  const doc = ModelParser.fromSchema(editor.schema).parse(shown, { preserveWhitespace: true });
  return serializeFieldDoc(doc);
}

/** The HTML a copy out of the editor puts on the clipboard (its first block's content). */
function copyOut(editor: Editor): string {
  const content = editor.state.doc.firstChild?.content;
  if (!content) throw new Error("empty field");
  const copied = document.createElement("div");
  copied.append(DOMSerializer.fromSchema(editor.schema).serializeFragment(content));
  return copied.innerHTML;
}

/** Images a field shows (not ProseMirror's separators). */
const images = (editor: Editor) =>
  Array.from(editor.view.dom.querySelectorAll("img:not(.ProseMirror-separator)"));

describe("the editor shows only presentational attributes from a field", () => {
  it.each(UNTRUSTED.map((c) => [c.name, c.html]))("%s", (_name, html) => {
    const editor = make(html);
    expect(notAllowed(editor.view.dom)).toEqual([]);
  });

  it("whatever the case of the attribute names", () => {
    const editor = make(MIXED_CASE_FIELD);
    expect(notAllowed(editor.view.dom)).toEqual([]);
  });

  it.each(ORDINARY_FIELDS.map((html) => [html]))("ordinary field %j", (html) => {
    const editor = make(html);
    expect(notAllowed(editor.view.dom)).toEqual([]);
  });

  it("leaves the document's own functions in place", () => {
    for (const { html } of UNTRUSTED) make(html);
    for (const member of MEMBERS) expect(typeof Reflect.get(document, member)).toBe("function");
  });
});

describe("links in a field are visible but never followed", () => {
  it("shows a link as a link, with its target as a tooltip", () => {
    const editor = make(element("a", { href: ELSEWHERE, target: "_blank" }, "Open"));
    const link = editor.view.dom.querySelector("a");
    expect(link?.textContent).toBe("Open");
    expect(link?.getAttribute("title")).toBe(ELSEWHERE);
    expect(link?.hasAttribute("href")).toBe(false);
  });

  it("a link is announced as a link, with its target as its description", () => {
    const editor = make(element("a", { href: ELSEWHERE }, "Open"));
    const link = editor.view.dom.querySelector("a");
    expect(link?.getAttribute("role")).toBe("link");
    expect(link?.getAttribute("title")).toBe(ELSEWHERE);
  });

  it("a click or a middle click on a link does nothing", () => {
    const editor = make(UNTRUSTED[0]?.html ?? "");
    const link = editor.view.dom.querySelector("a");
    if (!link) throw new Error("no link shown");
    for (const [type, button] of [
      ["click", 0],
      ["auxclick", 1],
    ] as const) {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button });
      link.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }
  });
});

describe("pictures and text styles", () => {
  it("shows media files through the media URL and embedded pictures as they are", () => {
    const editor = make(
      `${element("b", {}, "x")}<img src="a b.png"><img src="data:image/png;base64,iVBORw0KGgo=">`,
      (name) => `media://host/${encodeURIComponent(name)}`,
    );
    const [media, embedded] = images(editor);
    expect(media?.getAttribute("src")).toBe("media://host/a%20b.png");
    expect(embedded?.getAttribute("src")).toBe("data:image/png;base64,iVBORw0KGgo=");
  });

  it("shows pictures from anywhere else by their description only", () => {
    const editor = make(UNTRUSTED.find((c) => c.name === "images from other places")?.html ?? "");
    const shown = images(editor).map((img) => img.getAttribute("src"));
    expect(shown).toEqual([null, null, null, "a.png"]);
  });

  it("keeps colour, size, weight and font of styled text", () => {
    const editor = make(ORDINARY_FIELDS.slice(0, 5).join(""));
    const html = editor.view.dom.innerHTML;
    expect(html).toContain("color: rgb(255, 0, 0);");
    expect(html).toContain("font-size: 24px;");
    expect(html).toContain('color="#008000"');
    expect(html).toContain('face="Arial"');
    expect(html).toContain("text-align: center;");
    const serif = Array.from(editor.view.dom.querySelectorAll("span")).at(-1);
    expect(serif?.style.fontFamily).toMatch(/Times New Roman"?, serif$/);
  });

  it("shows a font name only when its quotes are closed, and the styles after it either way", () => {
    const open = element("span", { style: 'font-family: "Arial; color: red;' }, "a");
    const closed = element("span", { style: "font-family: 'Arial', serif; color: red;" }, "b");
    const editor = make(open + closed);
    const styles = Array.from(editor.view.dom.querySelectorAll("span")).map((s) => [
      s.style.fontFamily,
      s.style.color,
    ]);
    expect(styles).toEqual([
      ["", "red"],
      ["Arial, serif", "red"],
    ]);
    expect(getFieldHtml(editor)).toBe(open + closed);
  });

  it("shows very large text at a bounded size, and stores it unchanged", () => {
    const huge = element("span", { style: "font-size: 300px;" }, "huge");
    const editor = make(huge);
    expect(editor.view.dom.querySelector("span")?.getAttribute("style")).toBe("font-size: 72px;");
    expect(getFieldHtml(editor)).toBe(huge);
  });
});

describe("showing a field never changes what is stored", () => {
  const all = [...UNTRUSTED.map((c) => c.html), ...ORDINARY_FIELDS, ...fixture.snippets];

  it.each(all.map((html) => [html]))("opening and saving keeps %j byte-identical", (html) => {
    expect(getFieldHtml(make(html))).toBe(html);
  });

  it.each(all.map((html) => [html]))("reading the shown field back keeps %j", (html) => {
    expect(showAndReadBack(make(html))).toBe(html);
  });

  it("reading back a field with a very large embedded picture keeps it byte-identical", () => {
    expect(showAndReadBack(make(BIG_PICTURE))).toBe(BIG_PICTURE);
  });

  it.each(PARSER_MADE_NAMES.map((name) => [JSON.stringify(name), name]))(
    "reading back keeps every attribute when one is named %s",
    (_label, name) => {
      const html = element("span", { [name]: "1", class: "hint", style: "color: red;" }, "t");
      expect(showAndReadBack(make(html))).toBe(html);
    },
  );

  it("an element whose bookkeeping can't be read is never saved with what the editor shows", () => {
    const editor = make(`${element("span", { style: "color: red;" }, "t")}<img src="a.png">`);
    const shown = document.createElement("div");
    shown.append(
      DOMSerializer.fromSchema(editor.schema).serializeFragment(editor.state.doc.content),
    );
    for (const el of Array.from(shown.querySelectorAll(`[${CARRIER}]`))) {
      el.setAttribute(CARRIER, "not-a-carrier");
    }
    const doc = ModelParser.fromSchema(editor.schema).parse(shown, { preserveWhitespace: true });
    const html = serializeFieldDoc(doc);
    expect(html).not.toContain(CARRIER);
    expect(html).not.toMatch(/draggable|alt=|style=/);
  });

  it("editing one part leaves the rest of the field as it was", () => {
    const rest = UNTRUSTED.map((c) => c.html).join("") + ORDINARY_FIELDS.join("");
    const editor = make(`${rest}<br>plain words`);
    const end = editor.state.doc.content.size - 1;
    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, end - 5, end)),
    );
    editor.commands.toggleBold();
    expect(getFieldHtml(editor)).toBe(`${rest}<br>plain <b>words</b>`);
  });
});

describe("paste", () => {
  it("copying a link from one field to another keeps its target", () => {
    const from = make(element("a", { href: "https://example.com/x" }, "x"));
    const text = from.state.doc.firstChild?.content;
    if (!text) throw new Error("empty field");
    const copied = document.createElement("div");
    copied.append(DOMSerializer.fromSchema(from.schema).serializeFragment(text));
    expect(cleanPastedHtml(copied.innerHTML)).toBe('<a href="https://example.com/x">x</a>');
  });

  it("copying a link keeps its target whatever other attributes the link holds", () => {
    for (const name of PARSER_MADE_NAMES) {
      const from = make(element("a", { href: "https://example.com/x", [name]: "1" }, "x"));
      expect(cleanPastedHtml(copyOut(from))).toBe('<a href="https://example.com/x">x</a>');
    }
  });

  it("copying pictures between fields never adds a description they did not have", () => {
    const small = '<img src="data:image/png;base64,iVBORw0KGgo=">';
    const pasted = cleanPastedHtml(copyOut(make(small + BIG_PICTURE)));
    expect(pasted.startsWith(small)).toBe(true);
    expect(pasted).not.toContain("alt=");
  });

  it("a pasted colour is kept only when the editor can show it", () => {
    const pasted =
      element("span", { style: "color: var(--accent);" }, "a") +
      element("span", { style: "color: rgb(0, 128, 0); background-color: env(x);" }, "b");
    expect(cleanPastedHtml(pasted)).toBe(
      `a${element("span", { style: "color: rgb(0, 128, 0);" }, "b")}`,
    );
  });

  it("a pasted fragment gains nothing from a bookkeeping attribute it brings along", () => {
    // Each element brings a carrier of its own type (a link's href comes only from a link's).
    const carried = (htmlAttrs: [string, string][], type = "span") => ({
      [CARRIER]: encodeCarrier(type, { htmlAttrs }),
    });
    const pasted =
      element(
        "span",
        carried([
          ["style", WHOLE_WINDOW],
          ["class", "x"],
          ["tabindex", "0"],
        ]),
        "t",
      ) +
      element(
        "a",
        carried(
          [
            ["href", ELSEWHERE],
            ["target", "_blank"],
            ["id", "x"],
          ],
          "link",
        ),
        "a",
      ) +
      element("i", carried([["style", "color: red;"]]), "i");
    expect(cleanPastedHtml(pasted)).toBe(`t<a href="${ELSEWHERE}">a</a><i>i</i>`);
  });
});
