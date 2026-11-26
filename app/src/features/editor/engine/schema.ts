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
 *   into the app DOM (ADR-0006), and rendered attributes are filtered by `safeAttrs`.
 */
import { Mark, Node } from "@tiptap/core";
import type { Mark as PMMark, Node as PMNode } from "@tiptap/pm/model";
import { type HtmlAttrs, attrsOf, getAttr, parseFragment, safeAttrs } from "./html";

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
// Shared attribute specs.

const htmlAttrsSpec = {
  default: [] as HtmlAttrs,
  rendered: false,
  parseHTML: (el: HTMLElement): HtmlAttrs => attrsOf(el),
};

const tagSpec = (fallback: string | null) => ({
  default: fallback,
  rendered: false,
  parseHTML: (el: HTMLElement): string => el.localName,
});

const wsSpec = { default: "", rendered: false, parseHTML: (): string => "" };

const blockAttrs = (fallbackTag: string | null) => ({
  tag: tagSpec(fallbackTag),
  htmlAttrs: htmlAttrsSpec,
  wsBefore: wsSpec,
  wsAfter: wsSpec,
});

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
  addAttributes: () => blockAttrs(null),
  parseHTML: () => [{ tag: "p" }, { tag: "div" }],
  renderHTML({ node }) {
    const tag = tagOfItem(node);
    if (tag === null) return ["div", { "data-implicit": "" }, 0];
    return [tag, safeAttrs(htmlAttrsOf(node)), 0];
  },
});

/** A block element holding other blocks (`<div>` with nested `<div>`s, `<blockquote>`, …). */
export const FieldContainer = Node.create({
  name: "container",
  group: "block",
  content: "block+",
  defining: true,
  addAttributes: () => blockAttrs("div"),
  parseHTML: () => [{ tag: "blockquote" }],
  renderHTML({ node }) {
    return [tagOfItem(node) ?? "div", safeAttrs(htmlAttrsOf(node)), 0];
  },
});

export const FieldBulletList = Node.create({
  name: "bulletList",
  group: "block list",
  content: "listItem+",
  addAttributes: () => blockAttrs("ul"),
  parseHTML: () => [{ tag: "ul" }],
  renderHTML: ({ node }) => ["ul", safeAttrs(htmlAttrsOf(node)), 0],
});

export const FieldOrderedList = Node.create({
  name: "orderedList",
  group: "block list",
  content: "listItem+",
  addAttributes: () => blockAttrs("ol"),
  parseHTML: () => [{ tag: "ol" }],
  renderHTML: ({ node }) => ["ol", safeAttrs(htmlAttrsOf(node)), 0],
});

export const FieldListItem = Node.create({
  name: "listItem",
  content: "paragraph block*",
  defining: true,
  addAttributes: () => blockAttrs("li"),
  parseHTML: () => [{ tag: "li" }],
  renderHTML: ({ node }) => ["li", safeAttrs(htmlAttrsOf(node)), 0],
});

export const FieldHardBreak = Node.create({
  name: "hardBreak",
  group: "inline",
  inline: true,
  selectable: false,
  addAttributes: () => ({ htmlAttrs: htmlAttrsSpec }),
  parseHTML: () => [{ tag: "br" }],
  renderHTML: ({ node }) => ["br", safeAttrs(htmlAttrsOf(node))],
});

export interface FieldImageOptions {
  /** Maps a media filename to a URL the editor can display (e.g. `athena-media://…`). */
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
  addAttributes: () => ({ htmlAttrs: htmlAttrsSpec }),
  parseHTML: () => [{ tag: "img[src]" }],
  renderHTML({ node }) {
    const attrs = safeAttrs(htmlAttrsOf(node));
    const src = getAttr(htmlAttrsOf(node), "src") ?? "";
    // Remote and data URLs pass through; bare names are media files.
    const shown = /^[a-z][a-z0-9+.-]*:/i.test(src) ? src : this.options.mediaUrl(src);
    // Images without alt text are announced by their filename in the editor only; the stored
    // field HTML is unchanged (serialization reads `htmlAttrs`, not the rendered DOM).
    const alt = attrs["alt"] ?? src.replace(/^.*\//, "");
    return ["img", { ...attrs, alt, src: shown, draggable: "true" }];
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
  parseHTML: () => [{ tag: "span[data-athena-sound]" }],
  renderHTML({ node }) {
    const filename = stringAttr(node, "filename");
    return [
      "span",
      { "data-athena-sound": "", "data-filename": filename, contenteditable: "false" },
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
  parseHTML: () => [{ tag: "span[data-athena-mathjax]" }],
  renderHTML({ node }) {
    const latex = stringAttr(node, "latex");
    const display = node.attrs["display"] === true;
    return [
      "span",
      {
        "data-athena-mathjax": "",
        "data-latex": latex,
        ...(display ? { "data-display": "" } : {}),
        contenteditable: "false",
      },
      display ? `\\[${latex}\\]` : `\\(${latex}\\)`,
    ];
  },
});

function rawLabel(html: string): { tag: string; text: string } {
  const first = parseFragment(html).firstChild;
  const tag = first === null ? "" : first.nodeType === 8 ? "!--" : first.nodeName.toLowerCase();
  const text = (first?.nodeType === 8 ? "" : (first?.textContent ?? "")).slice(0, 200);
  return { tag, text };
}

const rawHtmlSpec = {
  html: {
    default: "",
    rendered: false,
    parseHTML: (el: HTMLElement) => el.getAttribute("data-html") ?? "",
  },
};

/** Inline HTML the editor does not model, kept verbatim. Renders as an inert chip. */
export const FieldRawInline = Node.create({
  name: "rawInline",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes: () => rawHtmlSpec,
  parseHTML: () => [{ tag: "span[data-athena-raw]" }],
  renderHTML({ node }) {
    const { tag, text } = rawLabel(stringAttr(node, "html"));
    return ["span", { "data-athena-raw": "", "data-tag": tag, contenteditable: "false" }, text];
  },
});

/** Block HTML the editor does not model (tables, `<hr>`, iframes, …), kept verbatim. */
export const FieldRawBlock = Node.create({
  name: "rawBlock",
  group: "block",
  atom: true,
  addAttributes: () => ({ ...rawHtmlSpec, wsBefore: wsSpec, wsAfter: wsSpec }),
  parseHTML: () => [{ tag: "div[data-athena-raw]" }],
  renderHTML({ node }) {
    const { tag, text } = rawLabel(stringAttr(node, "html"));
    return ["div", { "data-athena-raw": "", "data-tag": tag, contenteditable: "false" }, text];
  },
});

// ---------------------------------------------------------------------------------------------
// Marks. All marks use `excludes: ""` so nested elements of the same kind with different
// attributes (`<span style=a><span style=b>`) survive; commands remove duplicates themselves.
// Declaration order = nesting order when two marks cover exactly the same text.

function elementMark(name: string, tags: readonly string[], fallbackTag: string) {
  return Mark.create({
    name,
    excludes: "",
    addAttributes: () => ({
      tag: tagSpec(fallbackTag),
      htmlAttrs: htmlAttrsSpec,
      // Source nesting depth (0 = outermost); only breaks serializer ties, never rendered.
      depth: { default: 0, rendered: false, parseHTML: (): number => 0 },
    }),
    parseHTML: () => tags.map((tag) => ({ tag })),
    renderHTML: ({ mark }) => [tagOfItem(mark) ?? fallbackTag, safeAttrs(htmlAttrsOf(mark)), 0],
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

export const FieldLink = elementMark("link", ["a[href]"], "a");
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
];
