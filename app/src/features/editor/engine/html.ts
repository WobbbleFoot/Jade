/**
 * Low-level HTML helpers shared by the field parser, serializer and paste cleaner.
 *
 * Serialization mirrors the browser's `innerHTML` algorithm (HTML §13.3), because the reference editor stores
 * whatever its contenteditable produced: emitting the same escapes keeps round-trips exact.
 */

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

/** Parses an HTML fragment inertly (no scripts run, no resources load). */
export function parseFragment(html: string): DocumentFragment {
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content;
}

export function tagOf(node: Node): string | null {
  return node.nodeType === Node.ELEMENT_NODE ? (node as Element).localName : null;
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

/**
 * Event handlers, `srcdoc` and script URLs: never kept by a paste or a new link. (What the
 * editor shows in the app window is an allowlist instead, see `display.ts`.)
 */
export function isUnsafeAttr(name: string, value: string): boolean {
  const lower = name.toLowerCase();
  if (lower.startsWith("on") || lower === "srcdoc") return true;
  if (lower === "href" || lower === "src" || lower === "xlink:href" || lower === "action") {
    return /^\s*(javascript|vbscript):/i.test(value);
  }
  return false;
}
