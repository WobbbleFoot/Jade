/**
 * Low-level HTML helpers shared by the field parser, serializer and paste cleaner.
 *
 * Serialization mirrors the browser's `innerHTML` algorithm (HTML §13.3), because the reference editor stores
 * whatever its contenteditable produced: emitting the same escapes keeps round-trips exact.
 */

import { LINK_SCHEMES } from "../../../card-frame/protocol";

/** Ordered attribute list (`[name, value]`), so attribute order survives a round-trip. */
export type HtmlAttrs = [string, string][];

/** Elements that start a block (they break an inline run in the parser). */
export const BLOCK_TAGS: ReadonlySet<string> = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "caption",
  "center",
  "col",
  "colgroup",
  "dd",
  "details",
  "dialog",
  "dir",
  "div",
  "dl",
  "dt",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hgroup",
  "hr",
  "li",
  "main",
  "menu",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "summary",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "ul",
]);

/** Block elements that may hold only inline content and become an editable text block. */
export const TEXTBLOCK_TAGS: ReadonlySet<string> = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "center",
  "dd",
  "div",
  "dt",
  "figcaption",
  "footer",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "main",
  "nav",
  "p",
  "pre",
  "section",
]);

/** Block elements that may hold other blocks and become an editable container. */
export const CONTAINER_TAGS: ReadonlySet<string> = new Set([
  "article",
  "aside",
  "blockquote",
  "center",
  "div",
  "footer",
  "header",
  "main",
  "nav",
  "section",
]);

/** Void elements: no end tag, no content. */
export const VOID_TAGS: ReadonlySet<string> = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

const TEXT_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  " ": "&nbsp;",
};
const ATTR_ESCAPES: Record<string, string> = { "&": "&amp;", '"': "&quot;", " ": "&nbsp;" };

/** Escapes text content the way `innerHTML` does. */
export function escapeText(text: string): string {
  return text.replace(/[&<>\u00a0]/g, (c) => TEXT_ESCAPES[c] ?? c);
}

/**
 * Escapes an attribute value the way `innerHTML` historically does (`&`, `"`, NBSP). Newer
 * engines also escape `<`/`>` in attributes; existing collection data was written without that.
 */
export function escapeAttr(value: string): string {
  return value.replace(/[&"\u00a0]/g, (c) => ATTR_ESCAPES[c] ?? c);
}

export function openTag(tag: string, attrs: HtmlAttrs): string {
  let out = `<${tag}`;
  for (const [name, value] of attrs) out += ` ${name}="${escapeAttr(value)}"`;
  return `${out}>`;
}

export function closeTag(tag: string): string {
  return `</${tag}>`;
}

export function attrsOf(el: Element): HtmlAttrs {
  return Array.from(el.attributes, (a): [string, string] => [a.name, a.value]);
}

export function getAttr(attrs: HtmlAttrs, name: string): string | null {
  for (const [key, value] of attrs) if (key === name) return value;
  return null;
}

/** Returns a copy of `attrs` with `name` set (in place if present, else appended). */
export function setAttr(attrs: HtmlAttrs, name: string, value: string): HtmlAttrs {
  const out = attrs.map(([key, v]): [string, string] => [key, key === name ? value : v]);
  if (!attrs.some(([key]) => key === name)) out.push([name, value]);
  return out;
}

/**
 * Parses an HTML fragment inertly (no scripts run, no resources load). Ask `reopensTooMuch` first
 * for stored text.
 */
export function parseFragment(html: string): DocumentFragment {
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content;
}

/** The HTML formatting elements: the parser opens unclosed ones again in every later block. */
const FORMATTING_TAGS: ReadonlySet<string> = new Set(
  "a b big code em font i nobr s small strike strong tt u".split(" "),
);
const words = (text: string): ReadonlySet<string> => new Set(text.split(" "));
/** Blocks whose own closing tag always closes them, with everything still open inside. */
const CLOSED_BLOCKS = words(
  "address article aside blockquote button center dd details dialog dir div dl dt fieldset " +
    "figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup li listing main menu nav ol p " +
    "pre search section summary ul",
);
/** An icon's name and description: with nothing but text in them they close like a block. */
const ICON_TEXT = words("desc title");
/**
 * Elements a `</b>` can't close a `<b>` across (a scope of their own, or content that is only
 * text), and those that change how the parser reads what follows.
 */
const BARRIERS = words(
  "annotation-xml applet body caption col colgroup foreignobject frameset head html iframe " +
    "marquee math mi mn mo ms mtext noembed noframes noscript object plaintext script select " +
    "style table tbody td template textarea tfoot th thead tr xmp",
);

/**
 * Every "<", with the tag it starts, if any: "/", name, attributes and the ">" when next. Or with a
 * comment that has no tag in it (Word's `<![if …]>` is one, too).
 */
const TAG =
  /<(?:!--[^<>]*-->|!\[(?:end)?if[^<>]*>|(\/?)([a-z][^\t\n\f\r /<>]*)(?=[\t\n\f\r />])([^<>]*)(>?))?/gi;
/** As the parser does it. `toLowerCase` also turns the Kelvin sign into a k: `</strike>` or not? */
const asciiLower = (name: string) => name.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
/** Attributes with every quote closed, so the ">" after them does end the tag. */
const CLOSED_ATTRS =
  /^(?:[\t\n\f\r ]+[^\t\n\f\r "'=/]+(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"[^"]*"|'[^']*'|[^\t\n\f\r "'=`]+))?)*[\t\n\f\r ]*\/?$/;
/** The parser keeps at most three open formatting elements with the same tag and attributes. */
const SAME_OPEN = 3;

/**
 * How many tags `html` has, and the most formatting elements that can be open at once in it. Read
 * from the text in linear time, before any parser sees it. `open` may be too high, never too low:
 * a closing tag counts only when it surely closes its element. That is so when every formatting
 * element and block opened since is closed again, in order, and none of `BARRIERS` came between.
 * Any other element (a span, a ruby, an icon's shapes, Word's `<o:p>`, one no browser knows) keeps
 * nothing from being closed, whether it is closed itself or not. A parse makes about `tags * open`
 * elements at most.
 */
export function formattingLoad(html: string): { tags: number; open: number } {
  const counts = new Map<string, number>();
  let tags = 0;
  let now = 0;
  let open = 0;
  /** The formatting elements and blocks around this point, as far back as that is sure. */
  let around: { name: string; key: string }[] = [];
  const add = (key: string) => {
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    if (count <= SAME_OPEN) now += 1;
    open = Math.max(open, now);
  };
  for (const [all, slash, tag, attrs = "", end] of html.matchAll(TAG)) {
    tags += 1;
    if (all.startsWith("<!")) continue;
    const name = asciiLower(tag ?? "");
    const sure = end === ">" && CLOSED_ATTRS.test(attrs);
    const formats = FORMATTING_TAGS.has(name);
    const key = sure ? `${name}${attrs}` : `${name} ${String(tags)}`;
    if (formats && slash !== "/") add(key);
    const last = around.at(-1);
    const closesLast = slash === "/" && last?.name === name;
    if (!sure || BARRIERS.has(name) || (last && ICON_TEXT.has(last.name) && !closesLast)) {
      around = [];
    } else if (formats || CLOSED_BLOCKS.has(name) || ICON_TEXT.has(name)) {
      if (slash !== "/") around.push({ name, key });
      else if (!closesLast) around = [];
      else {
        around.pop();
        const count = counts.get(last.key) ?? 0;
        if (count > 0) counts.set(last.key, count - 1);
        if (count > 0 && count <= SAME_OPEN) now -= 1;
      }
    }
  }
  return { tags, open };
}

/** Up to here a parse is linear in the text, however many blocks there are. */
const FEW_OPEN = 8;
const REOPEN_LIMIT = 20_000;

/**
 * True if parsing `html` could make far more elements than it has tags: formatting that is never
 * closed is opened again in each later block, so a short imported or pasted text can take minutes.
 */
export function reopensTooMuch(html: string): boolean {
  const { tags, open } = formattingLoad(html);
  return open > FEW_OPEN && tags * open > REOPEN_LIMIT;
}

const RENAMED = new RegExp(
  `<(/?)(?=(?:${[...FORMATTING_TAGS, "form"].join("|")})[\\t\\n\\f\\r />])`,
  "gi",
);

/**
 * Parses `html` that `reopensTooMuch`, with its formatting tags renamed, so none is opened again.
 * Forms are renamed too: they answer some DOM calls in their own way.
 */
export function parseUnformatted(html: string): DocumentFragment {
  return parseFragment(html.replace(RENAMED, "<$1x-"));
}

/** The text of `html` with its line ends; a table row is one line, with a tab between its cells. */
export function plainTextOf(html: string): string {
  const root = parseUnformatted(html);
  for (const el of root.querySelectorAll("style, script, title, template")) el.remove();
  for (const el of root.querySelectorAll("*")) {
    if (el.localName === "br") el.replaceWith("\n");
    else if (isBlockElement(el)) {
      el.prepend("\n");
      el.append("\n");
    }
  }
  let last: Element | null = null;
  for (const row of root.querySelectorAll("tr")) {
    if (last?.contains(row)) continue; // Of a table in a cell.
    last = row;
    const cells = Array.from(row.cells, (cell) => cell.textContent.replace(/\s+/g, " ").trim());
    row.textContent = `\n${cells.join("\t")}\n`;
  }
  return `\n${root.textContent}\n`.replace(/\n(?:[ \t]*\n)+/g, "\n").slice(1, -1);
}

/** An element's own HTML and text, read past a form's fields: `form.outerHTML` can be one. */
export const outerHtmlOf = (el: Element): string => Reflect.get(Element.prototype, "outerHTML", el);
export const textOf = (node: Node): string =>
  Reflect.get(Node.prototype, "textContent", node) ?? "";

export function tagOf(node: Node): string | null {
  return node instanceof Element ? Reflect.get(Element.prototype, "localName", node) : null;
}

export function isBlockElement(node: Node): boolean {
  const tag = tagOf(node);
  return tag !== null && BLOCK_TAGS.has(tag);
}

export function isWhitespace(text: string): boolean {
  return /^[ \t\n\r\f]*$/.test(text);
}

const COLOR_RE = /^(#[0-9a-f]{3,8}|(rgb|rgba|hsl|hsla)\([\d\s.,%/]+\)|[a-z]{3,30})$/i;

/**
 * True if `value` is a plain CSS colour (no `;`, `url()` or other injection). The one colour
 * check: the colour commands, what the editor shows and what a paste keeps all use it.
 */
export function isCssColor(value: string): boolean {
  return COLOR_RE.test(value.trim());
}

const URL_ATTRS: ReadonlySet<string> = new Set([
  "href",
  "src",
  "xlink:href",
  "action",
  "formaction",
]);
/** Base for relative URLs (file names, `#anchor`): they resolve to http and are kept. */
const RELATIVE_BASE = "http://relative.invalid/";
const DATA_IMAGE_SRC = /^data:image\//i;
// eslint-disable-next-line no-control-regex -- leading C0 controls are stripped like spaces
const SCRIPT_SCHEME = /^[\x00-\x20]*(javascript|vbscript|data):/i;

/**
 * How an attribute's value is judged: `safe` (not a URL attribute, a scheme the card frame opens
 * (`LINK_SCHEMES`: http:, https:, mailto:), a relative URL, or an embedded `data:image/` on the
 * `src` of an `img` only: on `iframe`, `embed`, `object` or any other tag it is a `script` URL),
 * `script` (an event handler, `srcdoc`, javascript:, vbscript:, any other data: URL) or `other`
 * (any other scheme: tel:, ftp:, file:…, or a URL that does not parse). The URL is read the way a
 * browser reads it (WHATWG parsing drops tabs and newlines anywhere and control characters at the
 * ends), so `java\tscript:` is a script URL here too. `tag` is the element's lower-case name;
 * values are decoded attribute values.
 */
function judgeAttr(tag: string, name: string, value: string): "safe" | "script" | "other" {
  const lower = name.toLowerCase();
  if (lower.startsWith("on") || lower === "srcdoc") return "script";
  if (!URL_ATTRS.has(lower)) return "safe";
  let url: URL;
  try {
    url = new URL(value, RELATIVE_BASE);
  } catch {
    // These schemes have opaque paths, which always parse; checked anyway, read the same way.
    return SCRIPT_SCHEME.test(value.replace(/[\t\n\r]/g, "")) ? "script" : "other";
  }
  if (LINK_SCHEMES.includes(url.protocol)) return "safe";
  if (url.protocol === "data:") {
    return tag === "img" && lower === "src" && DATA_IMAGE_SRC.test(url.href) ? "safe" : "script";
  }
  return url.protocol === "javascript:" || url.protocol === "vbscript:" ? "script" : "other";
}

/**
 * Anything but a `safe` value (see `judgeAttr`): never kept by a paste from outside the editor, a
 * new link or the link tooltip (as in the card frame). Stored field HTML never passes through
 * here. (What the editor shows in the app window is an allowlist instead, see `display.ts`.)
 */
export function isUnsafeAttr(tag: string, name: string, value: string): boolean {
  return judgeAttr(tag, name, value) !== "safe";
}

/**
 * A `script` value (see `judgeAttr`): the one check on stored attributes the carrier ledger says
 * were copied out of a field in this run of the app (`carrier-check.ts`), so a stored tel:, ftp:
 * or file: link, or one that does not parse, keeps its target when it is moved.
 */
export function isScriptAttr(tag: string, name: string, value: string): boolean {
  return judgeAttr(tag, name, value) === "script";
}
