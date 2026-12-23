// @vitest-environment node
/// <reference types="node" />
/**
 * Guard for the "tokens only" rule (CLAUDE.md, DESIGN_SYSTEM §2): no raw colours or pixel values
 * anywhere in app/src outside design/tokens.css. Tests, test fixtures and generated IPC bindings are exempt.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("..", import.meta.url));
// `__fixtures__` holds test-only data; csp.rs proves no app file imports it (A-FIXTURE-SCAN).
const EXEMPT = [
  /^design\/tokens\.css$/,
  /\.test\.tsx?$/,
  /^ipc\//,
  /^test\//,
  /(^|\/)__fixtures__\//,
  // The reference's own mask colours, drawn on a card's canvas: no app token exists in the card.
  /^card-frame\/image-occlusion\.ts$/,
];

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return files(path);
    return /\.(css|tsx?)$/.test(entry.name) ? [path] : [];
  });
}

/** CSS: any hex colour, rgb()/hsl() literal or px length. TS: the same inside string literals. */
const CSS_RAW = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(\s*\d|\b\d*\.?\d+px\b/gi;
const STRING = /(["'`])(?:\\.|(?!\1)[^\\])*\1/g;

function strip(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

describe("no raw colours or px outside tokens.css", () => {
  it("app/src stays token-only", () => {
    const offenders: string[] = [];
    for (const path of files(SRC)) {
      const rel = relative(SRC, path).split("\\").join("/");
      if (EXEMPT.some((re) => re.test(rel))) continue;
      const source = strip(readFileSync(path, "utf8"));
      const haystack = rel.endsWith(".css")
        ? [source]
        : [...source.matchAll(STRING)].map((m) => m[0]);
      for (const text of haystack) {
        for (const hit of text.matchAll(CSS_RAW)) offenders.push(`${rel}: ${hit[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
