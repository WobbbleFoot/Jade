/**
 * Fails when a component hard-codes user-facing text (P15.05a). Flags JSX text nodes and the
 * string attributes `aria-label`, `title`, `placeholder`, `alt` that contain letters. Strings
 * belong in a feature `strings.ts` backed by `i18n/locales/en/<feature>.json`.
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

function files(dir: string, ext = /\.tsx$/): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p, ext);
    return ext.test(p) && !SKIP.test(p) ? [p] : [];
  });
}

// A toast whose `title:` or `description:` is a string or template literal, in `.ts` or `.tsx`.
const TOAST_LITERAL = /\btoast\.show\(\{[^}]*?\b(?:title|description):\s*["'`]([^"'`]*)/g;

export function findToastLiterals(raw: string): string[] {
  return [...stripNoise(raw).matchAll(TOAST_LITERAL)].map((m) => m[1] ?? "");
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

  it("detects toast literals", () => {
    expect(findToastLiterals(`toast.show({ title: "Saved", kind: "success" });`)).toEqual([
      "Saved",
    ]);
    expect(findToastLiterals("toast.show({\n  title:\n    `Deleted ${n}`,\n})")).toEqual([
      "Deleted ${n}",
    ]);
    expect(findToastLiterals(`toast.show({ title: S.saved, description: String(e) });`)).toEqual(
      [],
    );
  });

  it("finds no toast titles or descriptions written inline", () => {
    const found = files(SRC, /\.tsx?$/).flatMap((file) =>
      findToastLiterals(readFileSync(file, "utf8")).map((h) => `${relative(SRC, file)}: ${h}`),
    );
    expect(found, "move these toast texts into strings.ts / en.json").toEqual([]);
  });

  it("keeps every strings module on the message catalogue", () => {
    // The card frame bundle runs in the sandboxed iframe and may not import app code at runtime
    // (ADR-0006, `card-frame/no-ipc.test.ts`), so its three strings cannot call `t()`; the host
    // would have to pass them in (follow-up, see the P15.05a-3 report).
    const sandboxed = join("card-frame", "frame-strings.ts");
    const bare = files(SRC, /strings\.ts$/)
      .filter((file) => relative(SRC, file) !== sandboxed)
      .filter((file) => !/from "(?:\.\.?\/)+(?:i18n\/)?ns\/\w+"/.test(readFileSync(file, "utf8")))
      .map((file) => relative(SRC, file));
    expect(bare, "these strings modules never call t()").toEqual([]);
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
