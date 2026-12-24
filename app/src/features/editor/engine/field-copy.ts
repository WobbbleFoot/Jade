/**
 * A copy out of a field that a web paste would damage (tables, lines, media tags, unusual
 * formatting: `needsFieldCopy`) also puts its whole ProseMirror slice on the clipboard, in one
 * attribute, and tells the carrier ledger about it. A paste restores that slice only if the ledger
 * says a field editor of this run of the app copied exactly it (`carrier-check.ts`), so a web page
 * can neither write one nor change one, and only if it still reads like the rest of the clipboard,
 * so text another program edited is never replaced by what was copied before the edit.
 * Script URLs, handlers and scripts stay out even then, as in every paste.
 */
import {
  DOMSerializer,
  Fragment,
  type Mark as PMMark,
  type Node as PMNode,
  type Schema,
  Slice,
} from "@tiptap/pm/model";
import { CARRIER_MAX_LENGTH, decodeJson, encodeJson, isHtmlAttrs } from "./display";
import { isScriptAttr, parseFragment, plainTextOf, reopensTooMuch } from "./html";
import { parseFieldBlocks } from "./parse";
import { LEDGER_CARRIER_MAX, pasteKeeps, plainTextToHtml } from "./paste";
import { htmlAttrsOf, stringAttr, tagOfItem } from "./schema";

/** The clipboard attribute holding the copy: `id:base64`. */
export const FIELD_COPY = "data-jade-copy";

const TAGS: Readonly<Record<string, string>> = {
  bulletList: "ul",
  orderedList: "ol",
  listItem: "li",
  hardBreak: "br",
  image: "img",
};

const element = (mark: PMMark): PMMark => mark.type.create({ ...mark.attrs, depth: 0, run: 0 });

/** Whether a web paste could merge `mark` with an identical element beside or around it. */
function hasTwin(mark: PMMark, marks: readonly PMMark[]): boolean {
  return (
    mark.attrs["run"] !== 0 ||
    marks.some((other) => other !== mark && element(other).eq(element(mark)))
  );
}

/** Whether `slice` holds anything the web paste rules would drop or change. */
export function needsFieldCopy(slice: Slice): boolean {
  let found = false;
  slice.content.descendants((node) => {
    if (found) return false;
    const { name } = node.type;
    const tag = TAGS[name] ?? tagOfItem(node);
    const implicit = name === "paragraph" && tag === null;
    found =
      tag === "pre" || // One line of code would join the text it is pasted into.
      name === "container" || // A pasted `<div>` is a line of text: it holds no other blocks.
      (!node.isText && !implicit && !pasteKeeps(tag ?? name, htmlAttrsOf(node))) ||
      node.marks.some(
        (mark) =>
          !pasteKeeps(tagOfItem(mark) ?? "", htmlAttrsOf(mark)) || hasTwin(mark, node.marks),
      );
    return !found;
  });
  return found;
}

function plainRaws(content: Fragment): Fragment {
  const nodes: PMNode[] = [];
  content.forEach((node) => {
    const html = node.type.name === "rawBlock" ? stringAttr(node, "html") : "";
    if (!reopensTooMuch(html)) nodes.push(node.isLeaf ? node : node.copy(plainRaws(node.content)));
    else {
      const blocks = parseFieldBlocks(plainTextToHtml(plainTextOf(html)));
      nodes.push(...blocks.map((block) => node.type.schema.nodeFromJSON(block)));
    }
  });
  return Fragment.from(nodes);
}

/**
 * `slice` with the whole text in place of a field that opened as one raw block, because no parser
 * could look through it in time: that block shows only the first 200 characters of its HTML.
 */
export function withPlainRaws(slice: Slice): Slice {
  const content = plainRaws(slice.content);
  return content.eq(slice.content) ? slice : new Slice(content, slice.openStart, slice.openEnd);
}

/** What an inline node that isn't text reads as. */
function leafText(node: PMNode): string {
  switch (node.type.name) {
    case "hardBreak":
      return "\n";
    case "sound":
      return `[sound:${stringAttr(node, "filename")}]`;
    case "mathjax": {
      const latex = stringAttr(node, "latex");
      return node.attrs["display"] === true ? `\\[${latex}\\]` : `\\(${latex}\\)`;
    }
    case "rawInline":
      return plainTextOf(stringAttr(node, "html"));
    default:
      return "";
  }
}

/** The plain text of a copy: a line for each block, a table with tabs between its cells. */
export function copyText(slice: Slice): string {
  const lines: string[] = [];
  let padded = false; // The last line ends with a break, which shows only if text follows in it.
  slice.content.descendants((node) => {
    if (node.isBlock && !node.isTextblock && !node.isLeaf) return true;
    if (padded) lines.push((lines.pop() ?? "").slice(0, -1));
    padded = node.lastChild?.type.name === "hardBreak";
    if (node.isTextblock) lines.push(node.textBetween(0, node.content.size, "", leafText));
    else if (node.isInline) lines.push(node.text ?? leafText(node));
    else lines.push(plainTextOf(stringAttr(node, "html")));
    return false;
  });
  return lines.join("\n");
}

/**
 * The attribute value for `slice`, or `null` if it is too long to be pasted back. The id is new for
 * each copy: it ties the ledger's entries of one copy together (`copyPieces`).
 */
export function encodeFieldCopy(slice: Slice): string | null {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  const value = `${id}:${encodeJson(slice.toJSON())}`;
  return value.length > CARRIER_MAX_LENGTH ? null : value;
}

/** Room for the id, the count and the index in one ledger entry. */
const PIECE = LEDGER_CARRIER_MAX - 128;

/**
 * The ledger entries of a copy: an entry has a length limit, so a long copy takes several. Each
 * names the copy's id, how many there are and which one it is, so if all are known, together they
 * are exactly one remembered copy: never a mix of two, or a part of one.
 */
export function copyPieces(value: string): string[] {
  const id = value.slice(0, 32);
  const count = Math.ceil(value.length / PIECE);
  return Array.from(
    { length: count },
    (_, i) => `copy:${id}:${String(count)}:${String(i)}:${value.slice(i * PIECE, (i + 1) * PIECE)}`,
  );
}

/** Removes scripts, handlers and script URLs from `within`; how many it found. */
function removeScripts(within: DocumentFragment): number {
  let found = 0;
  for (const el of Array.from(within.querySelectorAll("*"))) {
    if (el.localName === "script") {
      el.remove();
      found += 1;
      continue;
    }
    // The prototype's own function: forms answer some DOM calls in their own way.
    for (const name of Element.prototype.getAttributeNames.call(el)) {
      if (!isScriptAttr(el.localName, name, el.getAttribute(name) ?? "")) continue;
      el.removeAttribute(name);
      found += 1;
    }
    if (el instanceof HTMLTemplateElement) found += removeScripts(el.content);
  }
  return found;
}

/** Raw field HTML without scripts, handlers and script URLs; the same string if it had none. */
function safeHtml(html: string): string {
  // Can't be looked through in time: `readFieldCopy` gives the copy up, and the web rules apply.
  if (reopensTooMuch(html)) throw new Error("too much unfinished formatting");
  const root = parseFragment(html);
  if (removeScripts(root) === 0) return html;
  const box = document.createElement("template");
  box.content.append(root);
  return box.innerHTML;
}

/** The slice's JSON with every stored attribute and raw HTML made safe. */
function safeJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(safeJson);
  if (typeof value !== "object" || value === null) return value;
  const item = value as Record<string, unknown>;
  const out: Record<string, unknown> = { ...item };
  for (const key of ["content", "marks"]) if (key in item) out[key] = safeJson(item[key]);
  const attrs = item["attrs"];
  if (typeof attrs === "object" && attrs !== null) {
    const { htmlAttrs, html, tag } = attrs as Record<string, unknown>;
    const name = TAGS[String(item["type"])] ?? (typeof tag === "string" ? tag : "");
    out["attrs"] = {
      ...attrs,
      ...(isHtmlAttrs(htmlAttrs)
        ? { htmlAttrs: htmlAttrs.filter(([key, v]) => !isScriptAttr(name, key, v)) }
        : {}),
      ...(typeof html === "string" ? { html: safeHtml(html) } : {}),
    };
  }
  return out;
}

const letters = (text: string | null): string => (text ?? "").replace(/\s+/g, "");

/**
 * The slice in `value`, which the ledger vouched for. `null` if it can't be read, or if it doesn't
 * read like `text`, the text of the clipboard it came with.
 */
export function readFieldCopy(schema: Schema, value: string, text: string): Slice | null {
  try {
    const json = decodeJson(value.slice(value.indexOf(":") + 1));
    const original = Slice.fromJSON(schema, json);
    const shown = DOMSerializer.fromSchema(schema).serializeFragment(original.content);
    if (letters(shown.textContent) !== letters(text)) return null;
    return Slice.fromJSON(schema, safeJson(json));
  } catch {
    return null;
  }
}
