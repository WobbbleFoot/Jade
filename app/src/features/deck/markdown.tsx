/**
 * Deck descriptions (P11.02). The text never reaches the DOM as HTML: Markdown is parsed into a
 * small block model and rendered as React elements (React escapes the text); legacy HTML
 * descriptions are reduced to plain text through an inert `DOMParser` document (no scripts run,
 * nothing is attached to the page). Links are shown as "text (address)", never as anchors.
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

/** `**bold**`, `*em*`, `` `code` ``; links `[a](u)` become "a (u)". */
export function parseInline(src: string): Inline[] {
  const text = src.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, "$1 ($2)");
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
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    const item = /^[-*+]\s+(.*)$/.exec(line);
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

/** Legacy HTML description → paragraphs of plain text (tags dropped, entities decoded). */
export function htmlToPlainBlocks(html: string): Block[] {
  const withBreaks = html
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/\s*(p|div|li|h[1-6])\s*>/gi, "\n\n");
  const doc = new DOMParser().parseFromString(withBreaks, "text/html");
  doc.querySelectorAll("script,style").forEach((n) => {
    n.remove();
  });
  return (doc.body.textContent || "")
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s*\n\s*/g, " ").trim())
    .filter((p) => p !== "")
    .map((p): Block => ({ kind: "p", inline: [{ kind: "text", text: p }] }));
}

export function descriptionBlocks(description: string, markdown: boolean): Block[] {
  return markdown ? parseMarkdown(description) : htmlToPlainBlocks(description);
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
    <div className="flex flex-col gap-2 text-reading text-label-2 [overflow-wrap:break-word]">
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
