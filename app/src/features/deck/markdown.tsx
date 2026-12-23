/**
 * Deck descriptions (P11.02). The text never reaches the DOM as HTML: Markdown is parsed into a
 * small block model and rendered as React elements (React escapes the text); legacy HTML
 * descriptions are reduced to plain text through an inert `DOMParser` document (no scripts run,
 * nothing is attached to the page). Links are shown as "text (address)", never as anchors.
 *
 * The text can come from an imported deck, so the page must open however long or odd it is: only
 * the first `DESCRIPTION_LIMIT` characters are read, and every pattern here is linear in its input
 * (`markdown.test.tsx` times them).
 */
import type { ReactNode } from "react";

export interface Inline {
  kind: "text" | "strong" | "em" | "code";
  text: string;
}
export type Block =
  | { kind: "p"; inline: Inline[] }
  | { kind: "h"; inline: Inline[] }
  | { kind: "ul"; items: Inline[][] };

/** What the deck page shows of a description, in characters; the editor keeps the whole text. */
export const DESCRIPTION_LIMIT = 50_000;

/**
 * Links `[a](u)` become "a (u)": a label up to its first "]", then an address without spaces. As
 * one pattern this is quadratic (every "[" or "](" reads on to an end that isn't there), so labels
 * are read one after the other, and an end that was looked for is not looked for twice.
 */
export function linksAsText(src: string): string {
  const label = /\[([^\]]*)(?:\]|$)/g;
  const addressEnd = /[)\s]/g;
  let out = "";
  let last = 0;
  /** An address that starts before here runs into a space or the end of the text, not a ")". */
  let openUntil = 0;
  for (let m = label.exec(src); m !== null; m = label.exec(src)) {
    const start = label.lastIndex + 1;
    if (m[1] === "" || src[start - 1] !== "(" || start < openUntil) continue;
    addressEnd.lastIndex = start;
    const end = addressEnd.exec(src)?.index ?? src.length;
    if (src[end] !== ")") openUntil = end;
    else if (end > start) {
      out += `${src.slice(last, m.index)}${m[1] ?? ""} (${src.slice(start, end)})`;
      last = label.lastIndex = end + 1;
    }
  }
  return out + src.slice(last);
}

/** `**bold**`, `*em*`, `` `code` ``; links as `linksAsText` writes them. */
export function parseInline(src: string): Inline[] {
  const text = linksAsText(src);
  const out: Inline[] = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`|\*([^*\s][^*]*)\*/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push({ kind: "text", text: text.slice(last, m.index) });
    if (m[1] !== undefined) out.push({ kind: "strong", text: m[1] });
    else if (m[2] !== undefined) out.push({ kind: "code", text: m[2] });
    else out.push({ kind: "em", text: m[3] ?? "" });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ kind: "text", text: text.slice(last) });
  return out;
}

export function parseMarkdown(src: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: Inline[][] = [];
  const flush = () => {
    if (para.length > 0) blocks.push({ kind: "p", inline: parseInline(para.join(" ")) });
    para = [];
    if (list.length > 0) blocks.push({ kind: "ul", items: list });
    list = [];
  };
  for (const raw of src.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    const heading = /^#{1,6}\s+(\S.*)$/.exec(line);
    const item = /^[-*+]\s+(\S.*)$/.exec(line);
    if (line === "") flush();
    else if (heading) {
      flush();
      blocks.push({ kind: "h", inline: parseInline(heading[1] ?? "") });
    } else if (item) {
      if (para.length > 0) flush();
      list.push(parseInline(item[1] ?? ""));
    } else {
      if (list.length > 0) flush();
      para.push(line);
    }
  }
  flush();
  return blocks;
}

/**
 * The HTML formatting elements. The parser opens every unclosed one again in each later paragraph
 * (up to millions of elements from one description), so they are parsed under a neutral name; only
 * the text is read, and that stays the same.
 */
const FORMATTING = /<(\/?)(?=(?:a|b|big|code|em|font|i|nobr|s|small|strike|strong|tt|u)[\s/>])/gi;

/** Legacy HTML description → paragraphs of plain text (tags dropped, entities decoded). */
export function htmlToPlainBlocks(html: string): Block[] {
  const withBreaks = html
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/\s*(p|div|li|h[1-6])\s*>/gi, "\n\n")
    // Last: the line ends written above can complete a formatting tag.
    .replace(FORMATTING, "<$1x-");
  const doc = new DOMParser().parseFromString(withBreaks, "text/html");
  doc.querySelectorAll("script,style").forEach((n) => {
    n.remove();
  });
  return (doc.body.textContent || "")
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, (gap) => (gap.includes("\n") ? " " : gap)).trim())
    .filter((p) => p !== "")
    .map((p): Block => ({ kind: "p", inline: [{ kind: "text", text: p }] }));
}

const DATA_URL = /\bdata:[^\s"'<>]+/gi;

export function descriptionBlocks(description: string, markdown: boolean): Block[] {
  let text = description;
  // An embedded picture shows nothing here, so it must not use up the limit.
  if (!markdown && text.length > DESCRIPTION_LIMIT) text = text.replace(DATA_URL, "");
  if (text.length > DESCRIPTION_LIMIT) {
    text = text.slice(0, DESCRIPTION_LIMIT);
    if (!markdown) {
      // A tag cut in half would take the "…" with it; the "<" of "a < b" starts no tag.
      const rest = text.lastIndexOf(">") + 1;
      const tag = text.slice(rest).search(/<[a-z/!?]/i);
      if (tag >= 0) text = text.slice(0, rest + tag);
    }
    text += "…";
  }
  return markdown ? parseMarkdown(text) : htmlToPlainBlocks(text);
}

function renderInline(parts: readonly Inline[]): ReactNode {
  return parts.map((p, i) => {
    if (p.kind === "strong") return <strong key={i}>{p.text}</strong>;
    if (p.kind === "em") return <em key={i}>{p.text}</em>;
    if (p.kind === "code")
      return (
        <code key={i} className="rounded-sm bg-fill-3 px-1 font-mono text-fine">
          {p.text}
        </code>
      );
    return p.text;
  });
}

export function Description({ blocks }: { blocks: readonly Block[] }) {
  return (
    <div className="flex flex-col gap-2 text-reading text-label-2 [overflow-wrap:anywhere]">
      {blocks.map((b, i) => {
        if (b.kind === "h")
          return (
            <p key={i} className="text-tile-title text-label">
              {renderInline(b.inline)}
            </p>
          );
        if (b.kind === "ul")
          return (
            <ul key={i} className="list-disc ps-5">
              {b.items.map((it, j) => (
                <li key={j}>{renderInline(it)}</li>
              ))}
            </ul>
          );
        return <p key={i}>{renderInline(b.inline)}</p>;
      })}
    </div>
  );
}
