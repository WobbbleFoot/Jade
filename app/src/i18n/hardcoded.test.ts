/**
 * Fails when a component hard-codes user-facing text (P15.05a). Flags JSX text nodes and the
 * string attributes `aria-label`, `title`, `placeholder`, `alt` that contain letters. Strings
 * belong in a feature `strings.ts` backed by `i18n/locales/en.json`.
 *
 * `BASELINE` lists files that still contain literals (counted per file, so new ones fail even in
 * those files). Shrink it as screens are converted; never raise a count.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const SRC = join(import.meta.dirname, "..");
const SKIP =
  /(\.test\.tsx?|\.d\.ts|[\\/]dev-gallery[\\/]|gallery\.tsx$|[\\/]test[\\/]|[\\/]ipc[\\/]mock[\\/])/;

/** Existing literals at the time of the check (relative path to count). */
const BASELINE: Readonly<Record<string, number>> = {};

const ATTR = /\b(?:aria-label|title|placeholder|alt)="([^"{}]*[A-Za-z]{2,}[^"{}]*)"/g;
// JSX text: `>` then text with letters then `<` or `{`, ignoring generics and arrows.
const TEXT = />\s*([A-Za-z][^<>{}=;&]*[A-Za-z.!?:…])\s*(?=<|\{)/g;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return p.endsWith(".tsx") && !SKIP.test(p) ? [p] : [];
  });
}

/** Drops comments and TypeScript generics so `Promise<X>` and `a > b` aren't read as JSX text. */
function stripNoise(source: string): string {
  let out = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "");
  for (let prev = ""; prev !== out;) {
    prev = out;
    out = out.replace(/\b[A-Za-z_]\w*<[^<>]*>/g, "T");
  }
  return out;
}

export function findLiterals(raw: string): string[] {
  const source = stripNoise(raw);
  const hits = [...source.matchAll(ATTR)].map((m) => m[1] ?? "");
  for (const m of source.matchAll(TEXT)) {
    const text = (m[1] ?? "").trim();
    // Lines of code like `a > b` or `=> x <` are not JSX; require no operators/parens.
    if (
      text &&
      !/[()=|?\n]| : |\b(?:return|const|let|if|else)\b/.test(text.replace(/[?!.:…]$/, ""))
    ) {
      hits.push(text);
    }
  }
  return hits;
}

describe("hard-coded user-facing strings", () => {
  it("detects literals", () => {
    expect(findLiterals(`<button aria-label="Close dialog">x</button>`)).toEqual(["Close dialog"]);
    expect(findLiterals(`<p>Nothing here yet.</p>`)).toEqual(["Nothing here yet."]);
    expect(findLiterals(`<p>{S.title}</p><i aria-label={S.x} />`)).toEqual([]);
  });

  it("finds no new literals outside the baseline", () => {
    const found: Record<string, string[]> = {};
    for (const file of files(SRC)) {
      const hits = findLiterals(readFileSync(file, "utf8"));
      if (hits.length > 0) found[relative(SRC, file)] = hits;
    }
    const over = Object.entries(found).filter(([f, h]) => h.length > (BASELINE[f] ?? 0));
    expect(
      over.map(([f, h]) => `${f}: ${h.join(" | ")}`),
      "move these strings into strings.ts / en.json",
    ).toEqual([]);
  });
});
