/**
 * Field HTML → ProseMirror JSON, without ProseMirror's lossy DOM parser.
 *
 * The browser parses the HTML inertly (`<template>`), then we map the DOM onto the schema in
 * `schema.ts`, keeping tag names, attribute order, whitespace and anything unknown (as raw
 * atoms), so `serializeFieldDoc(parse(html))` reproduces the input (see `serialize.ts`).
 */
import type { JSONContent } from "@tiptap/core";
import {
  CONTAINER_TAGS,
  TEXTBLOCK_TAGS,
  attrsOf,
  isBlockElement,
  isWhitespace,
  outerHtmlOf,
  parseFragment,
  reopensTooMuch,
  tagOf,
} from "./html";
import { MARK_FOR_TAG } from "./schema";

type JsonMark = NonNullable<JSONContent["marks"]>[number];

/** What opens and closes `\(…\)`, `\[…\]` (MathJax) and `[sound:…]` tokens inside a text node. */
const TOKEN_OPEN = /\\[([]|\[sound:/g;
const TOKEN_CLOSE: Readonly<Record<string, string>> = {
  "\\(": "\\)",
  "\\[": "\\]",
  "[sound:": "]",
};

const COMMENT_NODE = 8;
const TEXT_NODE = 3;
const ELEMENT_NODE = 1;

function withMarks(node: JSONContent, marks: JsonMark[]): JSONContent {
  return marks.length > 0 ? { ...node, marks } : node;
}

function rawInline(html: string, marks: JsonMark[]): JSONContent {
  return withMarks({ type: "rawInline", attrs: { html } }, marks);
}

function serializeComment(node: Node): string {
  return `<!--${(node as Comment).data}-->`;
}

function outerHtml(node: Node): string {
  return node.nodeType === COMMENT_NODE ? serializeComment(node) : (node as Element).outerHTML;
}

function hasBlockDescendant(el: Element): boolean {
  for (const child of Array.from(el.children)) {
    if (isBlockElement(child) || hasBlockDescendant(child)) return true;
  }
  return false;
}

function textTokens(text: string, marks: JsonMark[]): JSONContent[] {
  const out: JSONContent[] = [];
  let last = 0;
  /** Openers with no closer in the rest of the text: looking again for each would be quadratic. */
  const unclosed = new Set<string>();
  TOKEN_OPEN.lastIndex = 0;
  for (let match = TOKEN_OPEN.exec(text); match !== null; match = TOKEN_OPEN.exec(text)) {
    const [open] = match;
    const { index } = match;
    const start = index + open.length;
    const close = TOKEN_CLOSE[open] ?? "";
    const end = unclosed.has(open) ? -1 : text.indexOf(close, start);
    if (end < 0) unclosed.add(open);
    // Not a token (a sound needs a name): one may still open inside it.
    if (end < 0 || (open === "[sound:" && end === start)) {
      TOKEN_OPEN.lastIndex = index + 1;
      continue;
    }
    if (index > last) out.push(withMarks({ type: "text", text: text.slice(last, index) }, marks));
    const inner = text.slice(start, end);
    out.push(
      withMarks(
        open === "[sound:"
          ? { type: "sound", attrs: { filename: inner } }
          : { type: "mathjax", attrs: { latex: inner, display: open === "\\[" } },
        marks,
      ),
    );
    last = TOKEN_OPEN.lastIndex = end + close.length;
  }
  if (last < text.length) out.push(withMarks({ type: "text", text: text.slice(last) }, marks));
  return out;
}

/** How often each element (tag and attributes) occurred so far in the HTML being parsed. */
type Seen = Map<string, number>;

const elementKey = (m: JsonMark) => JSON.stringify([m.attrs?.["tag"], m.attrs?.["htmlAttrs"]]);

/** The tags the format bar writes. They mean the same whether two of them are one or apart. */
const FORMAT_TAGS: ReadonlySet<string> = new Set(["b", "i", "u", "s", "sub", "sup"]);

/**
 * `depth` = source nesting depth, used by the serializer to break nesting ties. `run` tells the
 * element from the identical ones in the field: the first is 0, the next 1, and so on. Without it
 * `<kbd>Ctrl</kbd><kbd>C</kbd>` would be one mark over `CtrlC`, at once or when what stands between
 * two of them is deleted. A plain `<b>` (or another format bar tag) is only told from one that ends
 * right before it (`before`, the last inline node so far): 1 next to a 0, else 0, which is what the
 * format bar gives new text, so bold set beside bold or over it stays one element.
 */
function markFor(
  el: Element,
  depth: number,
  before: JSONContent | undefined,
  seen: Seen,
): JsonMark | null {
  // Own keys only: a field may use any tag name, including one every object inherits.
  if (!Object.hasOwn(MARK_FOR_TAG, el.localName)) return null;
  const type = MARK_FOR_TAG[el.localName] ?? "";
  const mark = { type, attrs: { tag: el.localName, htmlAttrs: attrsOf(el), depth, run: 0 } };
  const key = elementKey(mark);
  if (FORMAT_TAGS.has(el.localName) && el.attributes.length === 0) {
    const twin = before?.marks?.find((m) => m.attrs?.["depth"] === depth && elementKey(m) === key);
    if (twin?.attrs?.["run"] === 0) mark.attrs.run = 1;
  } else {
    mark.attrs.run = seen.get(key) ?? 0;
    seen.set(key, mark.attrs.run + 1);
  }
  return mark;
}

/** Converts inline DOM nodes (no block elements among them) to inline JSON nodes, added to `out`. */
function parseInline(
  nodes: readonly Node[],
  marks: JsonMark[],
  seen: Seen,
  out: JSONContent[] = [],
): JSONContent[] {
  for (const node of nodes) {
    if (node.nodeType === TEXT_NODE) {
      const text = node.nodeValue ?? "";
      if (text !== "") out.push(...textTokens(text, marks));
      continue;
    }
    if (node.nodeType !== ELEMENT_NODE) {
      if (node.nodeType === COMMENT_NODE) out.push(rawInline(outerHtml(node), marks));
      continue;
    }
    const el = node as Element;
    const tag = el.localName;
    if (tag === "br") {
      out.push(withMarks({ type: "hardBreak", attrs: { htmlAttrs: attrsOf(el) } }, marks));
      continue;
    }
    if (tag === "img" && el.hasAttribute("src")) {
      out.push(withMarks({ type: "image", attrs: { htmlAttrs: attrsOf(el) } }, marks));
      continue;
    }
    const mark = markFor(el, marks.length, out.at(-1), seen);
    // Empty or block-holding formatting elements can't be marks: keep them verbatim.
    if (mark === null || el.childNodes.length === 0 || hasBlockDescendant(el)) {
      out.push(rawInline(el.outerHTML, marks));
      continue;
    }
    parseInline(Array.from(el.childNodes), [...marks, mark], seen, out);
  }
  return out;
}

function implicitParagraph(content: JSONContent[]): JSONContent {
  return { type: "paragraph", attrs: { tag: null }, content };
}

function rawBlock(el: Element): JSONContent {
  return { type: "rawBlock", attrs: { html: outerHtmlOf(el) } };
}

function setAttr(node: JSONContent, name: string, value: unknown): void {
  node.attrs = { ...node.attrs, [name]: value };
}

/**
 * Converts a sequence of mixed inline/block DOM nodes to block JSON nodes: inline runs become
 * implicit paragraphs; whitespace-only runs next to blocks become `wsBefore`/`wsAfter`.
 */
function parseBlocks(nodes: readonly Node[], seen: Seen): JSONContent[] {
  const hasBlocks = nodes.some(isBlockElement);
  const out: JSONContent[] = [];
  let run: Node[] = [];
  let pendingWs = "";

  const flush = () => {
    if (run.length === 0) return;
    const wsOnly = run.every((n) => n.nodeType === TEXT_NODE && isWhitespace(n.nodeValue ?? ""));
    if (hasBlocks && wsOnly) {
      pendingWs += run.map((n) => n.nodeValue ?? "").join("");
    } else {
      out.push(implicitParagraph(parseInline(run, [], seen)));
    }
    run = [];
  };

  for (const node of nodes) {
    if (!isBlockElement(node)) {
      run.push(node);
      continue;
    }
    flush();
    const block = parseBlock(node as Element, seen);
    if (pendingWs !== "") setAttr(block, "wsBefore", pendingWs);
    pendingWs = "";
    out.push(block);
  }
  flush();
  if (pendingWs !== "") {
    const last = out.at(-1);
    if (last) setAttr(last, "wsAfter", pendingWs);
    else out.push(implicitParagraph([{ type: "text", text: pendingWs }]));
  }
  if (out.length === 0) out.push(implicitParagraph([]));
  return out;
}

function parseList(el: Element, seen: Seen): JSONContent {
  const items: JSONContent[] = [];
  let pendingWs = "";
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === TEXT_NODE && isWhitespace(child.nodeValue ?? "")) {
      pendingWs += child.nodeValue ?? "";
      continue;
    }
    if (tagOf(child) !== "li") return rawBlock(el);
    const li = child as Element;
    const content = parseBlocks(Array.from(li.childNodes), seen);
    if (content[0]?.type !== "paragraph") content.unshift(implicitParagraph([]));
    const item: JSONContent = { type: "listItem", attrs: { htmlAttrs: attrsOf(li) }, content };
    if (pendingWs !== "") setAttr(item, "wsBefore", pendingWs);
    pendingWs = "";
    items.push(item);
  }
  const lastItem = items.at(-1);
  if (!lastItem) return rawBlock(el);
  if (pendingWs !== "") setAttr(lastItem, "wsAfter", pendingWs);
  const type = el.localName === "ul" ? "bulletList" : "orderedList";
  return { type, attrs: { htmlAttrs: attrsOf(el) }, content: items };
}

function parseBlock(el: Element, seen: Seen): JSONContent {
  const tag = tagOf(el) ?? "";
  if (tag === "ul" || tag === "ol") return parseList(el, seen);
  const children = Array.from(el.childNodes);
  const attrs = { tag, htmlAttrs: attrsOf(el) };
  if (TEXTBLOCK_TAGS.has(tag) && !children.some(isBlockElement)) {
    return { type: "paragraph", attrs, content: parseInline(children, [], seen) };
  }
  if (CONTAINER_TAGS.has(tag))
    return { type: "container", attrs, content: parseBlocks(children, seen) };
  return rawBlock(el);
}

/** Parses field HTML into a `doc` JSON tree for the field schema. */
export function parseFieldHtml(html: string): JSONContent {
  return { type: "doc", content: parseFieldBlocks(html) };
}

/**
 * Parses field HTML into block content, for inserting into an existing document (paste).
 * Same mapping as {@link parseFieldHtml}. A field no parser could open in time is one raw block:
 * it keeps its text exactly, and the HTML source view edits it.
 */
export function parseFieldBlocks(html: string): JSONContent[] {
  if (reopensTooMuch(html)) return [{ type: "rawBlock", attrs: { html } }];
  return parseBlocks(Array.from(parseFragment(html).childNodes), new Map());
}
