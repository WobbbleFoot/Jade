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
  parseFragment,
  tagOf,
} from "./html";
import { MARK_FOR_TAG } from "./schema";

type JsonMark = NonNullable<JSONContent["marks"]>[number];

/** `\(…\)`, `\[…\]` (MathJax) and `[sound:…]` tokens inside a text node. */
const TOKEN_RE = /\\\(([\s\S]*?)\\\)|\\\[([\s\S]*?)\\\]|\[sound:([^\]]+?)\]/g;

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
  for (const match of text.matchAll(TOKEN_RE)) {
    const index = match.index;
    if (index > last) out.push(withMarks({ type: "text", text: text.slice(last, index) }, marks));
    const [, inline, display, sound] = match;
    if (sound !== undefined) {
      out.push(withMarks({ type: "sound", attrs: { filename: sound } }, marks));
    } else {
      const latex = inline ?? display ?? "";
      out.push(
        withMarks({ type: "mathjax", attrs: { latex, display: inline === undefined } }, marks),
      );
    }
    last = index + match[0].length;
  }
  if (last < text.length) out.push(withMarks({ type: "text", text: text.slice(last) }, marks));
  return out;
}

/**
 * `depth` = source nesting depth, used by the serializer to break nesting ties. `run` tells the
 * element from an identical one that ends right before it (`before`, the last inline node so far):
 * 0, or 1 next to a 0. Without it `<kbd>Ctrl</kbd><kbd>C</kbd>` would be one mark over `CtrlC`.
 */
function markFor(el: Element, depth: number, before: JSONContent | undefined): JsonMark | null {
  const type = MARK_FOR_TAG[el.localName];
  if (type === undefined) return null;
  const mark = { type, attrs: { tag: el.localName, htmlAttrs: attrsOf(el), depth, run: 0 } };
  const twin = before?.marks?.find((m) => m.attrs?.["depth"] === depth && sameMark(m, mark));
  if (twin?.attrs?.["run"] === 0) mark.attrs.run = 1;
  return mark;
}

function sameMark(a: JsonMark, b: JsonMark): boolean {
  const key = (m: JsonMark) => JSON.stringify([m.attrs?.["tag"], m.attrs?.["htmlAttrs"]]);
  return a.type === b.type && key(a) === key(b);
}

/** Converts inline DOM nodes (no block elements among them) to inline JSON nodes, added to `out`. */
function parseInline(
  nodes: readonly Node[],
  marks: JsonMark[],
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
    const mark = markFor(el, marks.length, out.at(-1));
    // Empty or block-holding formatting elements can't be marks: keep them verbatim.
    if (mark === null || el.childNodes.length === 0 || hasBlockDescendant(el)) {
      out.push(rawInline(el.outerHTML, marks));
      continue;
    }
    const inner = marks.some((m) => sameMark(m, mark)) ? marks : [...marks, mark];
    parseInline(Array.from(el.childNodes), inner, out);
  }
  return out;
}

function implicitParagraph(content: JSONContent[]): JSONContent {
  return { type: "paragraph", attrs: { tag: null }, content };
}

function rawBlock(el: Element): JSONContent {
  return { type: "rawBlock", attrs: { html: el.outerHTML } };
}

function setAttr(node: JSONContent, name: string, value: unknown): void {
  node.attrs = { ...node.attrs, [name]: value };
}

/**
 * Converts a sequence of mixed inline/block DOM nodes to block JSON nodes: inline runs become
 * implicit paragraphs; whitespace-only runs next to blocks become `wsBefore`/`wsAfter`.
 */
function parseBlocks(nodes: readonly Node[]): JSONContent[] {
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
      out.push(implicitParagraph(parseInline(run, [])));
    }
    run = [];
  };

  for (const node of nodes) {
    if (!isBlockElement(node)) {
      run.push(node);
      continue;
    }
    flush();
    const block = parseBlock(node as Element);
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

function parseList(el: Element): JSONContent {
  const items: JSONContent[] = [];
  let pendingWs = "";
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === TEXT_NODE && isWhitespace(child.nodeValue ?? "")) {
      pendingWs += child.nodeValue ?? "";
      continue;
    }
    if (tagOf(child) !== "li") return rawBlock(el);
    const li = child as Element;
    const content = parseBlocks(Array.from(li.childNodes));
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

function parseBlock(el: Element): JSONContent {
  const tag = el.localName;
  if (tag === "ul" || tag === "ol") return parseList(el);
  const children = Array.from(el.childNodes);
  const attrs = { tag, htmlAttrs: attrsOf(el) };
  if (TEXTBLOCK_TAGS.has(tag) && !children.some(isBlockElement)) {
    return { type: "paragraph", attrs, content: parseInline(children, []) };
  }
  if (CONTAINER_TAGS.has(tag)) return { type: "container", attrs, content: parseBlocks(children) };
  return rawBlock(el);
}

/** Parses field HTML into a `doc` JSON tree for the field schema. */
export function parseFieldHtml(html: string): JSONContent {
  return { type: "doc", content: parseBlocks(Array.from(parseFragment(html).childNodes)) };
}

/**
 * Parses field HTML into block content, for inserting into an existing document (paste).
 * Same mapping as {@link parseFieldHtml}.
 */
export function parseFieldBlocks(html: string): JSONContent[] {
  return parseBlocks(Array.from(parseFragment(html).childNodes));
}
