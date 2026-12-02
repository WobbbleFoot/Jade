#!/usr/bin/env node
// Picks the Playwright tests a change can affect (TEST-OPT B; owner A-TEST-OPT 3).
// Usage: node tools/impact/select.mjs --map <map.json[.gz]> [--list <playwright --list JSON>]
//          [--out <test list file>] [--json <summary file>]
// The change is everything that differs between the map's commit and the working tree (committed,
// staged, unstaged and untracked), so a map from an older commit stays sound: it just picks more.
// Prints "ALL: <reason>" or "SELECTED <n> of <m>"; --out writes a `playwright test --test-list`
// file (left empty when everything is picked: run the whole suite then). Exit 0 either way; 2 on
// bad usage. See lib.mjs for the rules.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  SCRIPT_RE,
  analyzeChange,
  classifyPath,
  codeLines,
  e2eImports,
  functionRanges,
  globPatterns,
  globToRegExp,
  isTriviaHunk,
  keyOf,
  normalizePath,
  parseHunks,
  selectTests,
  testKey,
  testListLine,
} from "./lib.mjs";

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i < 0 ? undefined : args[i + 1];
};
const mapPath = opt("--map");
if (!mapPath) {
  console.error("usage: select.mjs --map <map.json[.gz]> [--list <list.json>] [--out <file>] [--json <file>]");
  process.exit(2);
}
const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const git = (...a) => execFileSync("git", ["-C", root, "-c", "core.quotePath=false", ...a], { encoding: "utf8", maxBuffer: 1 << 28 });

const raw = readFileSync(mapPath);
const map = JSON.parse((mapPath.endsWith(".gz") ? gunzipSync(raw) : raw).toString("utf8"));

function finish(result) {
  const out = opt("--out");
  if (out) writeFileSync(out, result.lines.join("\n") + (result.lines.length ? "\n" : ""));
  const summary = opt("--json");
  if (summary) writeFileSync(summary, JSON.stringify(result.summary, null, 2));
  console.log(result.summary.all ? `ALL: ${result.summary.all}` : `SELECTED ${result.summary.selected} of ${result.summary.total}`);
  process.exit(0);
}

// Current tests, from `playwright test --list --reporter=json` (optional).
let current;
const listPath = opt("--list");
if (listPath) {
  const report = JSON.parse(readFileSync(listPath, "utf8"));
  current = [];
  const walk = (suite, titles) => {
    const here = suite.title && !suite.file?.endsWith(suite.title) ? [...titles, suite.title] : titles;
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) current.push(keyOf(t.projectName, spec.file, [...here, spec.title]));
    }
    for (const child of suite.suites ?? []) walk(child, here);
  };
  for (const suite of report.suites ?? []) walk(suite, []);
}
const total = current?.length ?? map.tests.length;

try {
  git("cat-file", "-e", `${map.commit}^{commit}`);
} catch {
  finish({ lines: [], summary: { all: `map commit ${map.commit} is not in this clone`, selected: total, total } });
}

// What changed since the map's commit.
const changes = [];
const nameStatus = git("diff", "--name-status", "--no-renames", "-z", map.commit).split("\0").filter(Boolean);
for (let i = 0; i + 1 < nameStatus.length; i += 2) changes.push({ status: nameStatus[i][0], path: nameStatus[i + 1] });
for (const path of git("ls-files", "-z", "--others", "--exclude-standard").split("\0").filter(Boolean)) {
  changes.push({ status: "A", path });
}

// Import resolution for analyzeChange: a repo path, "style", or undefined for a package.
function resolveImport(from, spec) {
  if (!spec.startsWith(".")) return undefined;
  const bare = spec.split("?")[0];
  const base = normalizePath(`${from.slice(0, from.lastIndexOf("/"))}/${bare}`);
  if (/\.(css|scss|sass|less)$/.test(base)) return "style";
  for (const candidate of [base, ...[".ts", ".tsx", ".js", ".mjs", ".json"].map((x) => base + x), `${base}/index.ts`, `${base}/index.tsx`]) {
    if (existsSync(join(root, candidate)) && !statSync(join(root, candidate)).isDirectory()) return candidate;
  }
  return undefined;
}

// Every app/src module some other module still imports (working tree), built on first use.
let imported;
function stillImported(target) {
  if (!imported) {
    imported = new Set();
    for (const file of listFiles("app/src", /\.[cm]?[jt]sx?$/)) {
      const source = readFileSync(join(root, file), "utf8");
      for (const m of source.matchAll(/(?:from\s*|import\s*\(?\s*)["'](\.[^"']+)["']/g)) {
        const hit = resolveImport(file, m[1]);
        if (hit && hit !== "style") imported.add(hit);
      }
    }
  }
  return imported.has(target);
}

// App modules at the map's commit that may import `target` (their text names its file), for the
// readers of a changed pure-literal const; null when an import.meta.glob reaches it (a namespace).
const atMap = (path) => git("show", `${map.commit}:${path}`);
const grepAtMap = (text) => {
  try {
    return git("grep", "-l", "-z", "-F", "-e", text, map.commit, "--", "app/src")
      .split("\0")
      .filter(Boolean)
      .map((hit) => hit.slice(map.commit.length + 1))
      .filter((f) => SCRIPT_RE.test(f) && classifyPath(f) === "src");
  } catch (e) {
    if (e.status === 1) return []; // no match
    throw e;
  }
};
let aliases;
function importersAt(target) {
  // Import aliases (Vite resolve.alias, tsconfig paths) would hide importers from a relative scan.
  aliases ??= (() => {
    try {
      return /\balias\b|"paths"/.test(git("grep", "-h", "-E", "-e", "alias", "-e", '"paths"', map.commit, "--", "app/vite.config.*", "app/tsconfig*.json"));
    } catch (e) {
      if (e.status === 1) return false;
      throw e;
    }
  })();
  if (aliases) return null;
  for (const module of grepAtMap("import.meta.glob")) {
    const dir = module.slice(0, module.lastIndexOf("/"));
    if (globPatterns(atMap(module)).flat().some((p) => globToRegExp(dir, p).test(target))) return null;
  }
  const stem = target.replace(/\/index\.[cm]?[jt]sx?$/, "").replace(/^.*\//, "").replace(SCRIPT_RE, "");
  return grepAtMap(stem)
    .filter((f) => f !== target)
    .map((f) => ({ path: f, source: atMap(f) }));
}

// The e2e import graph at the working tree, and import.meta.glob patterns for new files.
const listFiles = (dir, re) =>
  existsSync(join(root, dir))
    ? readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile()) // __screenshots__ has folders named like spec files
        .map((entry) => relative(root, join(entry.parentPath, entry.name)).split("\\").join("/"))
        .filter((f) => re.test(f))
    : [];
const e2eGraph = e2eImports(listFiles("app/e2e", /\.[cm]?ts$/).map((f) => [f, readFileSync(join(root, f), "utf8")]));
const globs = [];
if (changes.some((c) => c.status === "A" && classifyPath(c.path) === "src")) {
  for (const module of listFiles("app/src", /\.[cm]?[jt]sx?$/)) {
    const source = readFileSync(join(root, module), "utf8");
    if (!source.includes("import.meta.glob")) continue;
    const dir = module.slice(0, module.lastIndexOf("/"));
    globs.push({ module, regexps: globPatterns(source).flat().map((p) => globToRegExp(dir, p)) });
  }
}

// Hunks and function ranges for changed scripts that some test loaded.
const requireTs = createRequire(join(root, "app", "package.json"));
let ts;
const inMap = new Set(map.files);
for (const change of changes) {
  if (change.status !== "M" || classifyPath(change.path) !== "src" || !SCRIPT_RE.test(change.path) || !inMap.has(change.path)) continue;
  ts ??= requireTs("typescript");
  const oldSource = git("show", `${map.commit}:${change.path}`);
  const newSource = readFileSync(join(root, change.path), "utf8");
  const oldCode = codeLines(ts, change.path, oldSource);
  const newCode = codeLines(ts, change.path, newSource);
  // Comment- and blank-line-only hunks can't change what runs.
  change.hunks = parseHunks(git("diff", "-U0", "--no-renames", map.commit, "--", change.path)).filter(
    (hunk) => !isTriviaHunk(hunk, oldCode, newCode),
  );
  change.oldRanges = functionRanges(ts, change.path, oldSource);
  change.effects = analyzeChange({
    ts,
    path: change.path,
    oldSource,
    newSource,
    hunks: change.hunks,
    resolve: (spec) => resolveImport(change.path, spec),
    stillImported,
    importers: importersAt,
    resolveFrom: resolveImport,
  });
}

const result = selectTests({ map, changes, e2eGraph, globs, current });
if (result.all) finish({ lines: [], summary: { all: result.all, selected: total, total } });

const exists = current ? new Set(current) : undefined;
const keys = new Set();
for (const i of result.tests) {
  const key = testKey(map.tests[i]);
  if (!exists || exists.has(key)) keys.add(key);
}
for (const key of result.extra) keys.add(key);
const why = {};
for (const [i, reasons] of result.reasons) why[testKey(map.tests[i])] = reasons;
finish({
  lines: [...keys].sort().map(testListLine),
  summary: {
    all: null,
    selected: keys.size,
    total,
    new: result.extra.size,
    mapCommit: map.commit,
    changed: changes.map((c) => `${c.status} ${c.path}`),
    reasons: why,
  },
});
