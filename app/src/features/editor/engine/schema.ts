/**
 * The field-editor schema: TipTap node and mark extensions modelling stored field HTML.
 *
 * Design (DESIGN_SYSTEM §5.4, ANALYSIS §12–§15): field HTML is loose, browser-made HTML, so the
 * schema keeps everything needed to write the exact same HTML back:
 * - every element-backed node/mark stores its `tag` and ordered `htmlAttrs`;
 * - top-level inline runs live in *implicit* paragraphs (`tag: null`) that serialize to nothing;
 * - whitespace between blocks is kept in `wsBefore` / `wsAfter`;
 * - `[sound:…]` and MathJax `\(…\)` / `\[…\]` are atoms, cloze markers stay plain text;
 * - anything the editor cannot model (tables, iframes, comments, …) is a *raw* atom holding its
 *   original HTML verbatim. Raw atoms render as inert placeholders: field HTML is never injected
 *   into the app DOM (ADR-0006).
 *
 * Rendering shows element names from fixed lists and the attributes `display.ts` allows; every
 * rendered node and mark also carries its model attributes (`carrierOf`), and parsing reads them
 * back first, so a DOM re-read never replaces stored attributes with the shown ones.
 */
import { Mark, Node } from "@tiptap/core";
import type { Mark as PMMark, Node as PMNode } from "@tiptap/pm/model";
import {
  CARRIER,
  FieldLinkGuard,
  carried,
  carrierOf,
  carrierRule,
  displayAttrs,
  displayImage,
  displayLink,
  isHtmlAttrs,
} from "./display";
import {
  CONTAINER_TAGS,
  type HtmlAttrs,
  TEXTBLOCK_TAGS,
  attrsOf,
  isWhitespace,
  parseFragment,
  reopensTooMuch,
  tagOf,
  textOf,
} from "./html";

// ---------------------------------------------------------------------------------------------
// Typed attribute access (ProseMirror attrs are untyped).

export function htmlAttrsOf(item: PMNode | PMMark): HtmlAttrs {
  return (item.attrs["htmlAttrs"] ?? []) as HtmlAttrs;
}

export function tagOfItem(item: PMNode | PMMark): string | null {
  return (item.attrs["tag"] ?? null) as string | null;
}

export function stringAttr(node: PMNode, name: string): string {
  return (node.attrs[name] ?? "") as string;
}

// ---------------------------------------------------------------------------------------------
// Shared attribute specs. Each reads the carrier of its own type first (the editor's own DOM),
// then falls back to the element (pasted HTML, already cleaned).

const isString = (v: unknown): v is string => typeof v === "string";
const isTag = (v: unknown): v is string | null =>
  v === null || (typeof v === "string" && /^[a-z][a-z0-9]*$/.test(v));
const isWs = (v: unknown): v is string => typeof v === "string" && isWhitespace(v);
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

// An element with a carrier is the editor's own: what it shows is never read back as stored.
const htmlAttrsSpec = (type: string) => ({
  default: [] as HtmlAttrs,
  rendered: false,
  parseHTML: (el: HTMLElement): HtmlAttrs =>
    el.hasAttribute(CARRIER) ? (carried(el, type, "htmlAttrs", isHtmlAttrs) ?? []) : attrsOf(el),
});

// `null` (an implicit run) is returned as-is: TipTap then uses the default, which is `null` for
// paragraphs and the fallback tag for everything else.
const tagSpec = (type: string, fallback: string | null) => ({
  default: fallback,
  rendered: false,
  parseHTML: (el: HTMLElement): string | null => {
    const tag = carried(el, type, "tag", isTag);
    return tag === undefined ? el.localName : tag;
  },
});

const wsSpec = (type: string, key: string) => ({
  default: "",
  rendered: false,
  parseHTML: (el: HTMLElement): string => carried(el, type, key, isWs) ?? "",
});

const blockAttrs = (type: string, fallbackTag: string | null) => ({
  tag: tagSpec(type, fallbackTag),
  htmlAttrs: htmlAttrsSpec(type),
  wsBefore: wsSpec(type, "wsBefore"),
  wsAfter: wsSpec(type, "wsAfter"),
});

/** The rendered attributes of an element-backed node or mark: shown ones plus the carrier. */
function shown(item: PMNode | PMMark, tag: string): Record<string, string> {
  return { ...displayAttrs(tag, htmlAttrsOf(item)), ...carrierOf(item) };
}

/** `tag` if it is one of `allowed`, else `fallback`: rendered element names come from fixed lists. */
function knownTag(tag: string | null, allowed: ReadonlySet<string>, fallback: string): string {
  return tag !== null && allowed.has(tag) ? tag : fallback;
}

// ---------------------------------------------------------------------------------------------
// Nodes.

export const FieldDocument = Node.create({
  name: "doc",
  topNode: true,
  content: "block+",
});

export const FieldText = Node.create({
  name: "text",
  group: "inline",
});

/**
 * A text block. `tag: null` = implicit run (bare inline HTML, no wrapper); otherwise the
 * element it came from (`div`, `p`, `h1`, `pre`, …). Named `paragraph` so TipTap's list and
 * block commands work unchanged.
 */
export const FieldParagraph = Node.create({
  name: "paragraph",
  group: "block",
  content: "inline*",
  priority: 1000,
  addAttributes: () => blockAttrs("paragraph", null),
  // `pre` comes from a paste (its attributes are cleaned): its lines are text, not layout.
  parseHTML: () => [
    carrierRule("paragraph"),
    { tag: "p" },
    { tag: "div" },
    { tag: "pre", preserveWhitespace: "full" as const },
  ],
  renderHTML({ node }) {
    const tag = tagOfItem(node);
    if (tag === null) return ["div", { "data-implicit": "", ...carrierOf(node) }, 0];
    const shownTag = knownTag(tag, TEXTBLOCK_TAGS, "div");
    return [shownTag, shown(node, shownTag), 0];
  },
});

/** A block element holding other blocks (`<div>` with nested `<div>`s, `<blockquote>`, …). */
export const FieldContainer = Node.create({
  name: "container",
  group: "block",
  content: "block+",
  defining: true,
  addAttributes: () => blockAttrs("container", "div"),
  parseHTML: () => [carrierRule("container"), { tag: "blockquote" }],
  renderHTML({ node }) {
    const tag = knownTag(tagOfItem(node), CONTAINER_TAGS, "div");
    return [tag, shown(node, tag), 0];
  },
});

export const FieldBulletList = Node.create({
  name: "bulletList",
  group: "block list",
  content: "listItem+",
  addAttributes: () => blockAttrs("bulletList", "ul"),
  parseHTML: () => [carrierRule("bulletList"), { tag: "ul" }],
  renderHTML: ({ node }) => ["ul", shown(node, "ul"), 0],
});

export const FieldOrderedList = Node.create({
  name: "orderedList",
  group: "block list",
  content: "listItem+",
  addAttributes: () => blockAttrs("orderedList", "ol"),
  parseHTML: () => [carrierRule("orderedList"), { tag: "ol" }],
  renderHTML: ({ node }) => ["ol", shown(node, "ol"), 0],
});

export const FieldListItem = Node.create({
  name: "listItem",
  content: "paragraph block*",
  defining: true,
  addAttributes: () => blockAttrs("listItem", "li"),
  parseHTML: () => [carrierRule("listItem"), { tag: "li" }],
  renderHTML: ({ node }) => ["li", shown(node, "li"), 0],
});

export const FieldHardBreak = Node.create({
  name: "hardBreak",
  group: "inline",
  inline: true,
  selectable: false,
  addAttributes: () => ({ htmlAttrs: htmlAttrsSpec("hardBreak") }),
  parseHTML: () => [carrierRule("hardBreak"), { tag: "br" }],
  renderHTML: ({ node }) => ["br", shown(node, "br")],
});

export interface FieldImageOptions {
  /** Maps a media filename to a URL the editor can display (e.g. `jade-media://…`). */
  mediaUrl: (filename: string) => string;
}

/** `<img>`; `src` is a media filename (ANALYSIS §15) kept verbatim in `htmlAttrs`. */
export const FieldImage = Node.create<FieldImageOptions>({
  name: "image",
  group: "inline",
  inline: true,
  atom: true,
  draggable: true,
  addOptions: () => ({ mediaUrl: (filename: string) => filename }),
  addAttributes: () => ({ htmlAttrs: htmlAttrsSpec("image") }),
  parseHTML: () => [carrierRule("image"), { tag: "img[src]" }],
  renderHTML({ node }) {
    // Media files and embedded pictures show; other places show the description only. The
    // stored field HTML is unchanged (serialization reads `htmlAttrs`, not the rendered DOM).
    return [
      "img",
      { ...displayImage(htmlAttrsOf(node), this.options.mediaUrl), ...carrierOf(node) },
    ];
  },
});

/** `[sound:file.mp3]` (ANALYSIS §14–§15). */
export const FieldSound = Node.create({
  name: "sound",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes: () => ({
    filename: {
      default: "",
      rendered: false,
      parseHTML: (el: HTMLElement) => el.getAttribute("data-filename") ?? "",
    },
  }),
  parseHTML: () => [carrierRule("sound"), { tag: "span[data-jade-sound]" }],
  renderHTML({ node }) {
    const filename = stringAttr(node, "filename");
    return [
      "span",
      {
        "data-jade-sound": "",
        "data-filename": filename,
        contenteditable: "false",
        ...carrierOf(node),
      },
      `[sound:${filename}]`,
    ];
  },
});

/** MathJax: `\(…\)` inline or `\[…\]` display (ANALYSIS §14). */
export const FieldMathjax = Node.create({
  name: "mathjax",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes: () => ({
    latex: {
      default: "",
      rendered: false,
      parseHTML: (el: HTMLElement) => el.getAttribute("data-latex") ?? "",
    },
    display: {
      default: false,
      rendered: false,
      parseHTML: (el: HTMLElement) => el.hasAttribute("data-display"),
    },
  }),
  parseHTML: () => [carrierRule("mathjax"), { tag: "span[data-jade-mathjax]" }],
  renderHTML({ node }) {
    const latex = stringAttr(node, "latex");
    const display = node.attrs["display"] === true;
    return [
      "span",
      {
        "data-jade-mathjax": "",
        "data-latex": latex,
        ...(display ? { "data-display": "" } : {}),
        contenteditable: "false",
        ...carrierOf(node),
      },
      display ? `\\[${latex}\\]` : `\\(${latex}\\)`,
    ];
  },
});

/** A table's text with its cells and rows apart. */
function tableText(table: HTMLTableElement): string {
  return Array.from(table.rows, (row) =>
    Array.from(row.cells, (cell) => cell.textContent.trim()).join(" | "),
  ).join("\n");
}

function rawLabel(html: string): { tag: string; text: string } {
  if (reopensTooMuch(html)) return { tag: "", text: html.slice(0, 200) };
  const first = parseFragment(html).firstChild;
  if (first === null) return { tag: "", text: "" };
  if (first instanceof Comment) return { tag: "!--", text: "" };
  const tag = tagOf(first) ?? "#text";
  const text = first instanceof HTMLTableElement ? tableText(first) : textOf(first);
  return { tag, text: text.slice(0, 200) };
}

const rawHtmlSpec = (type: string) => ({
  html: {
    default: "",
    rendered: false,
    parseHTML: (el: HTMLElement) =>
      carried(el, type, "html", isString) ??
      (el.localName === "table" ? el.outerHTML : (el.getAttribute("data-html") ?? "")),
  },
});

/** The inert chip a raw atom shows: its tag name and up to 200 characters of its text. */
function rawChip(element: string, node: PMNode): [string, Record<string, string>, string] {
  const { tag, text } = rawLabel(stringAttr(node, "html"));
  const attrs = { "data-jade-raw": "", "data-tag": tag, contenteditable: "false" };
  return [element, { ...attrs, ...carrierOf(node) }, text];
}

/** Inline HTML the editor does not model, kept verbatim. Renders as an inert chip. */
export const FieldRawInline = Node.create({
  name: "rawInline",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes: () => rawHtmlSpec("rawInline"),
  parseHTML: () => [carrierRule("rawInline"), { tag: "span[data-jade-raw]" }],
  renderHTML({ node }) {
    return rawChip("span", node);
  },
});

/** Block HTML the editor does not model (tables, `<hr>`, iframes, …), kept verbatim. */
export const FieldRawBlock = Node.create({
  name: "rawBlock",
  group: "block",
  atom: true,
  addAttributes: () => ({
    ...rawHtmlSpec("rawBlock"),
    wsBefore: wsSpec("rawBlock", "wsBefore"),
    wsAfter: wsSpec("rawBlock", "wsAfter"),
  }),
  // A bare `table` comes from a paste, which cleaned it (`paste.ts`).
  parseHTML: () => [carrierRule("rawBlock"), { tag: "div[data-jade-raw]" }, { tag: "table" }],
  renderHTML({ node }) {
    return rawChip("div", node);
  },
});

// ---------------------------------------------------------------------------------------------
// Marks. All marks use `excludes: ""` so nested elements of the same kind with different
// attributes (`<span style=a><span style=b>`) survive; commands remove duplicates themselves.
// Declaration order = nesting order when two marks cover exactly the same text.

/** Marks of elements a paste keeps that mean something else when two of them become one. */
const PASTED_APART: ReadonlySet<string> = new Set(["code", "link", "htmlInline"]);
const pastedRuns = new WeakMap<Element, number>();

/** The `run` of a pasted element: how many identical ones stand right before it. */
function pastedRun(el: Element): number {
  const before = el.previousSibling;
  const twin = before instanceof Element && before.cloneNode().isEqualNode(el.cloneNode());
  const run = twin ? (pastedRuns.get(before) ?? 0) + 1 : 0;
  pastedRuns.set(el, run);
  return run;
}

function elementMark(name: string, tags: readonly string[], fallbackTag: string) {
  const known = new Set(tags);
  return Mark.create({
    name,
    excludes: "",
    addAttributes: () => ({
      tag: tagSpec(name, fallbackTag),
      htmlAttrs: htmlAttrsSpec(name),
      // Source nesting depth (0 = outermost); only breaks serializer ties, never rendered.
      depth: {
        default: 0,
        rendered: false,
        parseHTML: (el: HTMLElement): number => carried(el, name, "depth", isCount) ?? 0,
      },
      // Keeps the mark apart from an identical neighbour's (see `markFor` in parse.ts).
      run: {
        default: 0,
        rendered: false,
        parseHTML: (el: HTMLElement): number =>
          carried(el, name, "run", isCount) ?? (PASTED_APART.has(name) ? pastedRun(el) : 0),
      },
    }),
    // A link is only a link with a target; the carrier rule covers the editor's own links.
    parseHTML: () => [
      carrierRule(name),
      ...tags.map((tag) => ({ tag: tag === "a" ? "a[href]" : tag })),
    ],
    renderHTML: ({ mark }) => {
      const tag = knownTag(tagOfItem(mark), known, fallbackTag);
      if (tag !== "a") return [tag, shown(mark, tag), 0];
      return [tag, { ...displayLink(htmlAttrsOf(mark)), ...carrierOf(mark) }, 0];
    },
  });
}

/** Inline formatting tags that become a generic `htmlInline` mark. */
export const GENERIC_INLINE_TAGS: readonly string[] = [
  "abbr",
  "acronym",
  "bdi",
  "bdo",
  "big",
  "cite",
  "data",
  "dfn",
  "ins",
  "kbd",
  "mark",
  "nobr",
  "q",
  "rb",
  "rp",
  "rt",
  "rtc",
  "ruby",
  "samp",
  "small",
  "time",
  "tt",
  "var",
];

/** Element tag → mark name, for every inline element modelled as a mark. */
export const MARK_FOR_TAG: Readonly<Record<string, string>> = {
  a: "link",
  b: "bold",
  strong: "bold",
  i: "italic",
  em: "italic",
  u: "underline",
  s: "strike",
  strike: "strike",
  del: "strike",
  sub: "subscript",
  sup: "superscript",
  code: "code",
  span: "span",
  font: "font",
  ...Object.fromEntries(GENERIC_INLINE_TAGS.map((tag) => [tag, "htmlInline"])),
};

export const FieldLink = elementMark("link", ["a"], "a");
export const FieldBold = elementMark("bold", ["b", "strong"], "b");
export const FieldItalic = elementMark("italic", ["i", "em"], "i");
export const FieldUnderline = elementMark("underline", ["u"], "u");
export const FieldStrike = elementMark("strike", ["s", "strike", "del"], "s");
export const FieldSubscript = elementMark("subscript", ["sub"], "sub");
export const FieldSuperscript = elementMark("superscript", ["sup"], "sup");
export const FieldCode = elementMark("code", ["code"], "code");
export const FieldSpan = elementMark("span", ["span"], "span");
export const FieldFont = elementMark("font", ["font"], "font");
export const FieldHtmlInline = elementMark("htmlInline", GENERIC_INLINE_TAGS, "span");

/** Every schema extension, in rank order. */
export const fieldSchemaExtensions = [
  FieldDocument,
  FieldText,
  FieldParagraph,
  FieldContainer,
  FieldBulletList,
  FieldOrderedList,
  FieldListItem,
  FieldHardBreak,
  FieldImage,
  FieldSound,
  FieldMathjax,
  FieldRawInline,
  FieldRawBlock,
  FieldLink,
  FieldBold,
  FieldItalic,
  FieldUnderline,
  FieldStrike,
  FieldSubscript,
  FieldSuperscript,
  FieldCode,
  FieldSpan,
  FieldFont,
  FieldHtmlInline,
  FieldLinkGuard,
];
