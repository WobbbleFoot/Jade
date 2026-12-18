// @vitest-environment node
/// <reference types="node" />
/**
 * Guard for the retired look (DESIGN_SYSTEM §2.2 "Old tokens", AW-CLEAN): the old type scale and
 * the resting shadow are gone from app/src, so no class, theme variable or token may name them
 * again. Tests and test fixtures are exempt (they hold the ban regexes); tokens.css and theme.css
 * are not.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("..", import.meta.url));
const EXEMPT = [/\.test\.tsx?$/, /^test\//, /(^|\/)__fixtures__\//];

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return files(path);
    return /\.(css|tsx?|html)$/.test(entry.name) ? [path] : [];
  });
}

const OLD = "large-title|title-[123]|headline|body|callout|subheadline|footnote|numeral-xl";
/** One pattern per retired name; each hit is reported on its own line. */
const RETIRED = new RegExp(
  [
    // A class: `text-body`, not `text-body-x` or `context-body`.
    `(?<![\\w-])text-(?:${OLD})(?![\\w-])`,
    // A token, read or redefined: `var(--type-body-size)`, `--type-body-size: 14px`.
    `--type-(?:${OLD})-`,
    // A theme variable: `--text-body` and `--text-body--line-height`, not `--text-body-x`.
    `--text-(?:${OLD})(?!\\w|-\\w)`,
    "shadow-raised",
    // The token: `--shadow-1`, not `--shadow-12`.
    "--shadow-1(?!\\d)",
  ].join("|"),
  "g",
);

/** Every retired name on one line of source. */
function hits(line: string): string[] {
  return [...line.matchAll(RETIRED)].map((m) => m[0]);
}

function walk(): { scanned: string[]; offenders: string[] } {
  const scanned: string[] = [];
  const offenders: string[] = [];
  for (const path of files(SRC)) {
    const rel = relative(SRC, path).split("\\").join("/");
    if (EXEMPT.some((re) => re.test(rel))) continue;
    scanned.push(rel);
    readFileSync(path, "utf8")
      .split("\n")
      .forEach((line, i) => {
        for (const hit of hits(line)) offenders.push(`${rel}:${String(i + 1)}: ${hit}`);
      });
  }
  return { scanned, offenders };
}

describe("the old look's tokens and utilities are retired (§2.2)", () => {
  it("the matcher flags old names and spares the new ones (control)", () => {
    expect(hits('className="text-footnote"')).toEqual(["text-footnote"]);
    expect(hits('cn("p-4 shadow-raised")')).toEqual(["shadow-raised"]);
    expect(hits("font-size: var(--type-callout-size);")).toEqual(["--type-callout-"]);
    // A redefinition anywhere, not only a read (review AW-CLEAN-a, note 2).
    expect(hits("  --type-body-size: 14px;")).toEqual(["--type-body-"]);
    expect(hits("--text-body--line-height: 1;")).toEqual(["--text-body"]);
    expect(hits("box-shadow: var(--shadow-1);")).toEqual(["--shadow-1"]);
    expect(hits('className="text-fine text-ui text-reading"')).toEqual([]);
    expect(hits('className="text-body-x context-body text-title-10"')).toEqual([]);
    expect(hits("box-shadow: var(--shadow-2), var(--shadow-12);")).toEqual([]);
  });

  it("the walk covers app/src, tokens.css and theme.css included", () => {
    const { scanned } = walk();
    expect(scanned).toContain("design/tokens.css");
    expect(scanned).toContain("design/theme.css");
    // The gallery's own page and the card frame's page are source too (review AW-CLEAN-a, note 2).
    expect(scanned).toContain("features/dev-gallery/index.html");
    expect(scanned).toContain("card-frame/frame.html");
    expect(scanned.length).toBeGreaterThan(300);
    expect(scanned.filter((f) => /\.test\.tsx?$/.test(f))).toEqual([]);
  });

  it("no source file names a retired type utility, type token or shadow", () => {
    expect(walk().offenders).toEqual([]);
  });
});
