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
  isScriptAttr,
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

/** The carrier type whose attributes a kept tag takes (a link's or a picture's, never a span's). */
const CARRIER_TYPE: Readonly<Record<string, string>> = { a: "link", img: "image" };

/**
 * Limits of the carrier ledger (`app/src-tauri/src/shell/carriers.rs`): carriers per call and
 * characters per carrier. A paste with more undecided carriers, or a longer one, takes the strict
 * rules without asking. `carrier-check.test.ts` checks they match the Rust ones.
 */
export const LEDGER_BATCH = 64;
export const LEDGER_CARRIER_MAX = 64 * 1024;

/** One run of the cleaner: the carriers the ledger vouched for, and those it still has to. */
interface Cleaning {
  readonly trusted: ReadonlySet<string>;
  readonly undecided: Set<string>;
}

/**
 * The stored attributes of an element copied from a field, which travel in its carrier, and that
 * carrier; no attributes if the carrier is too long, unreadable or of another type (what the
 * editor shows, such as a picture's description made from its file name, is never taken for what
 * is stored). `null` without a carrier.
 */
function storedAttrs(
  el: Element,
  tag: string,
): { attrs: HtmlAttrs; carrier: string | null } | null {
  const raw = el.getAttribute(CARRIER);
  if (raw === null) return null;
  const attrs =
    raw.length > CARRIER_MAX_LENGTH ? null : readCarrier(el, CARRIER_TYPE[tag])?.a["htmlAttrs"];
  return isHtmlAttrs(attrs) ? { attrs, carrier: raw } : { attrs: [], carrier: null };
}

/**
 * Whether a pasted attribute value is kept. http, https, mailto, relative URLs and embedded
 * pictures always are; a script URL never is. Any other scheme (a stored tel:, ftp: or file: link)
 * only from a carrier the ledger says a field editor of this run of the app copied: a deck
 * exported to another app hands such links to the OS when clicked, so a web page must not be able
 * to plant one. A carrier not yet asked about is noted in `undecided`.
 */
function keepsValue(
  tag: string,
  name: string,
  value: string,
  carrier: string | null,
  run: Cleaning,
): boolean {
  if (!isUnsafeAttr(tag, name, value)) return true;
  if (carrier === null || isScriptAttr(tag, name, value)) return false;
  if (run.trusted.has(carrier)) return true;
  if (carrier.length <= LEDGER_CARRIER_MAX) run.undecided.add(carrier);
  return false;
}

function cleanAttrs(el: Element, tag: string, run: Cleaning): HtmlAttrs {
  const allowed = KEEP[tag] ?? [];
  const stored = storedAttrs(el, tag);
  const out: HtmlAttrs = [];
  for (const name of allowed) {
    const raw = stored ? getAttr(stored.attrs, name) : el.getAttribute(name);
    if (raw === null || !keepsValue(tag, name, raw, stored?.carrier ?? null, run)) continue;
    const value = name === "style" ? filterStyle(raw, PASTED_STYLES) : raw;
    if (value !== "") out.push([name, value]);
  }
  return out;
}

function cleanNodes(nodes: Iterable<Node>, run: Cleaning): string {
  let out = "";
  for (const node of nodes) out += cleanNode(node, run);
  return out;
}

/** Output tags that start or end a line: no word runs on across them. */
const EDGE_TAGS: ReadonlySet<string> = new Set(["div", "ul", "ol", "li", "br"]);

const outputTag = (el: Element): string => RENAME[el.localName] ?? el.localName;

/** The description of a picture whose source a paste refuses; `null` if it keeps the picture. */
function refusedAlt(el: Element, run: Cleaning): string | null {
  const attrs = cleanAttrs(el, "img", run);
  return getAttr(attrs, "src") === null ? (getAttr(attrs, "alt") ?? "") : null;
}

type Side = "previousSibling" | "nextSibling";

/** The next node on `side` in document order, climbing out of inline parents; null at an edge. */
function step(node: Node, side: Side): Node | null {
  let n = node;
  for (;;) {
    const sibling = n[side];
    if (sibling) return sibling;
    const parent = n.parentNode;
    if (parent?.nodeType !== Node.ELEMENT_NODE || EDGE_TAGS.has(outputTag(parent as Element))) {
      return null;
    }
    n = parent;
  }
}

/**
 * What the paste puts right beside `start` on `side`: the nearest text, as the cleaner will write
 * it, or nothing at a line's edge (a block, a line break, a kept picture). Comments and dropped
 * elements are skipped, empty inline elements passed over, and a refused picture next to it reads
 * as its description (`picture`).
 */
function beside(start: Node, side: Side, run: Cleaning): { text: string; picture: boolean } {
  const edge = { text: "", picture: false };
  let n = step(start, side);
  while (n) {
    if (n.nodeType === Node.TEXT_NODE && n.nodeValue) return { text: n.nodeValue, picture: false };
    if (n.nodeType !== Node.ELEMENT_NODE || DROP_TAGS.has((n as Element).localName)) {
      n = step(n, side);
      continue;
    }
    const el = n as Element;
    const tag = outputTag(el);
    if (EDGE_TAGS.has(tag)) return edge;
    if (tag === "img") {
      const alt = refusedAlt(el, run);
      if (alt === null) return edge;
      if (alt !== "") return { text: alt, picture: true };
      n = step(n, side);
      continue;
    }
    n = (side === "previousSibling" ? el.lastChild : el.firstChild) ?? step(n, side);
  }
  return edge;
}

/**
 * A refused picture's description, with a space between it and a word right next to it. Of two
 * refused pictures side by side, the second one adds the space. A picture without a description
 * adds nothing and looks at nothing, so every walk ends at the nearest described picture and the
 * work grows with the number of pictures, not its square.
 */
function description(el: Element, alt: string, run: Cleaning): string {
  if (alt === "") return "";
  const before = beside(el, "previousSibling", run);
  const after = beside(el, "nextSibling", run);
  const lead = /\S$/.test(before.text) && /^\S/.test(alt) ? " " : "";
  const trail = !after.picture && /^\S/.test(after.text) && /\S$/.test(alt) ? " " : "";
  return escapeText(lead + alt + trail);
}

function cleanNode(node: Node, run: Cleaning): string {
  if (node.nodeType === Node.TEXT_NODE) return escapeText(node.nodeValue ?? "");
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const el = node as Element;
  const source = el.localName;
  if (DROP_TAGS.has(source)) return "";
  const tag = RENAME[source] ?? source;
  const inner = VOID.has(tag) ? "" : cleanNodes(Array.from(el.childNodes), run);
  if (!(tag in KEEP)) return inner;
  const attrs = cleanAttrs(el, tag, run);
  // A picture whose source is refused (a word processor's temporary file, a blob) keeps its
  // description as text.
  if (tag === "img") {
    return getAttr(attrs, "src") === null
      ? description(el, getAttr(attrs, "alt") ?? "", run)
      : openTag("img", attrs);
  }
  if (tag === "br") return "<br>";
  // A span without colours, or a link without a safe href, adds nothing.
  if ((tag === "span" || tag === "a") && attrs.length === 0) return inner;
  if (inner === "" && tag !== "div") return "";
  return `${openTag(tag, attrs)}${inner}</${tag}>`;
}

export interface CleanedPaste {
  /** The cleaned HTML, every carrier not in `trusted` held to the strict rules. */
  html: string;
  /**
   * Carriers whose stored target only the ledger can allow (none if there are more than
   * `LEDGER_BATCH`: then the paste stays strict).
   */
  undecided: readonly string[];
}

const NO_CARRIERS: ReadonlySet<string> = new Set();

/**
 * Strips pasted HTML down to basic formatting (bold, italic, lists, links, images, colours).
 * `trusted` holds the carriers the ledger vouched for (see `carrier-check.ts`).
 */
export function cleanPasted(
  html: string,
  trusted: ReadonlySet<string> = NO_CARRIERS,
): CleanedPaste {
  // Word/Office wrap the useful part in StartFragment/EndFragment comments.
  const match = /<!--StartFragment-->([\s\S]*?)<!--EndFragment-->/.exec(html);
  const run: Cleaning = { trusted, undecided: new Set() };
  const out = cleanNodes(Array.from(parseFragment(match?.[1] ?? html).childNodes), run);
  return { html: out, undecided: run.undecided.size <= LEDGER_BATCH ? [...run.undecided] : [] };
}

/** `cleanPasted` under the strict rules: no carrier's target beyond http, https and mailto. */
export function cleanPastedHtml(html: string): string {
  return cleanPasted(html).html;
}

/**
 * Plain-paste variant: text only, written as the reference editor writes it (`processText` in
 * ts/routes/editor/rich-text-input/data-transfer.ts): one `<br>` per line break, a tab as four
 * spaces, and of several spaces in a row all but the last as `&nbsp;`.
 */
export function plainTextToHtml(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) =>
      escapeText(
        line
          .replace(/\t/g, "    ")
          .replace(/ {2,}/g, (run) => `${"\u00a0".repeat(run.length - 1)} `),
      ),
    )
    .join("<br>");
}
