/**
 * ProseMirror document → stored field HTML (the inverse of `parse.ts`).
 *
 * Output follows the browser's `innerHTML` escaping, so HTML that came from a contenteditable
 * (i.e. nearly all stored field HTML) round-trips byte-for-byte. Inline marks are re-nested by a
 * "longest span outermost" rule; exact ties fall back to the source nesting depth recorded
 * at parse time, so parsed HTML reproduces its original nesting.
 */
import type { Fragment, Mark as PMMark, Node as PMNode } from "@tiptap/pm/model";
import { closeTag, escapeText, openTag } from "./html";
import { htmlAttrsOf, stringAttr, tagOfItem } from "./schema";

function openMark(mark: PMMark): string {
  return openTag(tagOfItem(mark) ?? "span", htmlAttrsOf(mark));
}

function closeMark(mark: PMMark): string {
  return closeTag(tagOfItem(mark) ?? "span");
}

function inlineNodeHtml(node: PMNode): string {
  switch (node.type.name) {
    case "text":
      return escapeText(node.text ?? "");
    case "hardBreak":
      return openTag("br", htmlAttrsOf(node));
    case "image":
      return openTag("img", htmlAttrsOf(node));
    case "sound":
      return `[sound:${escapeText(stringAttr(node, "filename"))}]`;
    case "mathjax": {
      const latex = escapeText(stringAttr(node, "latex"));
      return node.attrs["display"] === true ? `\\[${latex}\\]` : `\\(${latex}\\)`;
    }
    case "rawInline":
      return stringAttr(node, "html");
    default:
      return escapeText(node.textContent);
  }
}

function markDepth(mark: PMMark): number {
  const depth: unknown = mark.attrs["depth"];
  return typeof depth === "number" ? depth : 0;
}

/** How many consecutive nodes, starting at `start`, carry `mark`. */
function spanLength(nodes: readonly PMNode[], start: number, mark: PMMark): number {
  let end = start;
  while (end < nodes.length && mark.isInSet(nodes[end]?.marks ?? [])) end++;
  return end - start;
}

export function serializeInline(content: Fragment): string {
  const nodes: PMNode[] = [];
  content.forEach((node) => nodes.push(node));
  const stack: PMMark[] = [];
  let out = "";
  nodes.forEach((node, index) => {
    let keep = 0;
    while (keep < stack.length && stack[keep]?.isInSet(node.marks)) keep++;
    while (stack.length > keep) {
      const mark = stack.pop();
      if (mark) out += closeMark(mark);
    }
    const toOpen = node.marks
      .filter((mark) => !mark.isInSet(stack))
      .map((mark, order) => ({ mark, order, span: spanLength(nodes, index, mark) }))
      .sort(
        (a, b) => b.span - a.span || markDepth(a.mark) - markDepth(b.mark) || a.order - b.order,
      );
    for (const { mark } of toOpen) {
      out += openMark(mark);
      stack.push(mark);
    }
    out += inlineNodeHtml(node);
  });
  while (stack.length > 0) {
    const mark = stack.pop();
    if (mark) out += closeMark(mark);
  }
  return out;
}

function isImplicit(node: PMNode | undefined): boolean {
  return node?.type.name === "paragraph" && tagOfItem(node) === null;
}

function blockHtml(node: PMNode): string {
  const name = node.type.name;
  if (name === "rawBlock") return stringAttr(node, "html");
  if (name === "paragraph") {
    const tag = tagOfItem(node);
    const inner = serializeInline(node.content);
    return tag === null ? inner : openTag(tag, htmlAttrsOf(node)) + inner + closeTag(tag);
  }
  const tag =
    name === "bulletList"
      ? "ul"
      : name === "orderedList"
        ? "ol"
        : name === "listItem"
          ? "li"
          : (tagOfItem(node) ?? "div");
  return openTag(tag, htmlAttrsOf(node)) + serializeBlocks(node.content) + closeTag(tag);
}

/**
 * Serializes block content. Two adjacent implicit runs (only produced by editing) are joined
 * with `<br>`, which is how they display in the editor.
 */
export function serializeBlocks(content: Fragment): string {
  let out = "";
  let previous: PMNode | undefined;
  content.forEach((node) => {
    out += stringAttr(node, "wsBefore");
    if (isImplicit(previous) && isImplicit(node)) out += "<br>";
    out += blockHtml(node);
    out += stringAttr(node, "wsAfter");
    previous = node;
  });
  return out;
}

/** Serializes a field document (or any block-content node) to field HTML. */
export function serializeFieldDoc(doc: PMNode): string {
  return serializeBlocks(doc.content);
}
