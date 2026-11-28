/**
 * Startup budget guard (I18N-SPLIT). The message catalogue is split by feature so each feature's
 * messages load with its lazy chunk. This walks the static imports of the entry (`main.tsx`;
 * dynamic `import()` is a chunk boundary and is not followed) and fails if any feature file other
 * than the listed ones is reachable, which would put its messages back into the startup bundle
 * (bundle gate G7). Add a name here only when the first screen or the frame really needs it.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const SRC = join(import.meta.dirname, "..");
const NS = join(SRC, "i18n", "ns");

/** Feature files the startup entry may import: the frame, and the plugin host the frame mounts. */
const ALLOWED = new Set<string>(["frame", "plugins"]);

const STATIC_IMPORT =
  /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:[^"';]*?\s+from\s+)?"(\.[^"]*)"/g;

function resolveModule(from: string, spec: string): string | null {
  const base = resolve(dirname(from), spec);
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
  ]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function reachable(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file) || !/\.tsx?$/.test(file)) continue;
    seen.add(file);
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(STATIC_IMPORT)) {
      const target = match[1] ? resolveModule(file, match[1]) : null;
      if (target) queue.push(target);
    }
  }
  return seen;
}

describe("startup bundle and the message catalogue", () => {
  const files = [...reachable(join(SRC, "main.tsx"))];
  const loaded = files
    .map((f) => relative(NS, f))
    .filter((r) => !r.startsWith("..") && r.endsWith(".ts"))
    .map((r) => r.replace(/\.ts$/, ""))
    .sort();

  it("walks a real module graph", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it("imports no feature message file except the ones listed", () => {
    expect(loaded.filter((ns) => !ALLOWED.has(ns))).toEqual([]);
  });

  it("lists only files the startup really needs (delete a name that is no longer reached)", () => {
    expect(loaded).toEqual([...ALLOWED].sort());
  });

  it("has a module per message file and no stray ones", () => {
    const json = readdirSync(join(SRC, "i18n", "locales", "en"))
      .map((f) => f.replace(/\.json$/, ""))
      .sort();
    const modules = readdirSync(NS)
      .map((f) => f.replace(/\.ts$/, ""))
      .sort();
    expect(modules).toEqual(json);
  });
});
