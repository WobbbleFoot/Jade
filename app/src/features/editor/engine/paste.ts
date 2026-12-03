/**
 * Paste cleaning (DESIGN_SYSTEM §5.4). Pasted HTML from web pages and word processors is
 * reduced to the basic formatting stored fields use; everything else is unwrapped or dropped.
 * Parsing is inert (`<template>`): nothing pasted ever runs or loads (ADR-0006).
 */
import { CARRIER, CARRIER_MAX_LENGTH, filterStyle, isHtmlAttrs, readCarrier } from "./display";
import {
  type HtmlAttrs,
  escapeText,
  getAttr,
  isCssColor,
  isUnsafeAttr,
  openTag,
  parseFragment,
} from "./html";

/** Elements dropped together with their content. */
const DROP_TAGS: ReadonlySet<string> = new Set([
  "script",
  "style",
  "noscript",
  "template",
  "head",
  "title",
  "meta",
  "link",
  "iframe",
  "object",
  "embed",
  "svg",
  "math",
  "button",
  "input",
  "select",
  "textarea",
  "form",
]);

/** Kept tags (after renaming) → attributes they may keep. */
const KEEP: Readonly<Record<string, readonly string[]>> = {
  b: [],
  i: [],
  u: [],
  sub: [],
  sup: [],
  br: [],
  div: [],
  ul: [],
  ol: [],
  li: [],
  a: ["href"],
  img: ["src", "alt"],
  span: ["style"],
};

const RENAME: Readonly<Record<string, string>> = {
  strong: "b",
  em: "i",
  ins: "u",
  p: "div",
  h1: "div",
  h2: "div",
  h3: "div",
  h4: "div",
  h5: "div",
  h6: "div",
  blockquote: "div",
  pre: "div",
  tr: "div",
  dt: "div",
  dd: "div",
};

const VOID: ReadonlySet<string> = new Set(["br", "img"]);

const pastedColor = (value: string): string | null => (isCssColor(value) ? value : null);

/** Style properties a paste keeps: colours only. */
const PASTED_STYLES: ReadonlyMap<string, (value: string) => string | null> = new Map([
  ["color", pastedColor],
  ["background-color", pastedColor],
]);

/**
 * The stored attributes of an element copied from a field, which travel in its carrier; none if
 * the carrier is too long or unreadable (what the editor shows, such as a picture's description
 * made from its file name, is never taken for what is stored). `null` without a carrier.
 */
function storedAttrs(el: Element): HtmlAttrs | null {
  const raw = el.getAttribute(CARRIER);
  if (raw === null) return null;
  const carried = raw.length > CARRIER_MAX_LENGTH ? undefined : readCarrier(el)?.a["htmlAttrs"];
  return isHtmlAttrs(carried) ? carried : [];
}

function cleanAttrs(el: Element, tag: string): HtmlAttrs {
  const allowed = KEEP[tag] ?? [];
  // Stored attributes from a carrier pass the same allowlist as any other paste.
  const stored = storedAttrs(el);
  const out: HtmlAttrs = [];
  for (const name of allowed) {
    const raw = stored ? getAttr(stored, name) : el.getAttribute(name);
    if (raw === null || isUnsafeAttr(name, raw)) continue;
    const value = name === "style" ? filterStyle(raw, PASTED_STYLES) : raw;
    if (value !== "") out.push([name, value]);
  }
  return out;
}

function cleanNodes(nodes: Iterable<Node>): string {
  let out = "";
  for (const node of nodes) out += cleanNode(node);
  return out;
}

function cleanNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return escapeText(node.nodeValue ?? "");
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const el = node as Element;
  const source = el.localName;
  if (DROP_TAGS.has(source)) return "";
  const tag = RENAME[source] ?? source;
  const inner = VOID.has(tag) ? "" : cleanNodes(Array.from(el.childNodes));
  if (!(tag in KEEP)) return inner;
  const attrs = cleanAttrs(el, tag);
  if (tag === "img") return attrs.some(([n]) => n === "src") ? openTag("img", attrs) : "";
  if (tag === "br") return "<br>";
  // A span without colours, or a link without a safe href, adds nothing.
  if ((tag === "span" || tag === "a") && attrs.length === 0) return inner;
  if (inner === "" && tag !== "div") return "";
  return `${openTag(tag, attrs)}${inner}</${tag}>`;
}

/** Strips pasted HTML down to basic formatting (bold, italic, lists, links, images, colours). */
export function cleanPastedHtml(html: string): string {
  // Word/Office wrap the useful part in StartFragment/EndFragment comments.
  const match = /<!--StartFragment-->([\s\S]*?)<!--EndFragment-->/.exec(html);
  return cleanNodes(Array.from(parseFragment(match?.[1] ?? html).childNodes));
}

/** Plain-paste variant: text only, with line breaks as `<br>`. */
export function plainTextToHtml(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => escapeText(line))
    .join("<br>");
}
