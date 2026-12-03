#!/usr/bin/env node
// SHADOW-ONLY (owner A-TEST-OPT 3): this tool never skips a test in CI or a gate; see tools/impact/lib.mjs.
// Picks the Playwright tests a change can affect (TEST-OPT B; owner A-TEST-OPT 3).
// Usage: node tools/impact/select.mjs --map <map.json[.gz]> [--list <playwright --list JSON>]
//          [--out <test list file>] [--json <summary file>]
//        node tools/impact/select.mjs --map <map.json[.gz]> --print-commit
//          prints the commit the map was recorded at (callers check it is an ancestor of HEAD).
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
  needsSetupCheck,
  normalizePath,
  parseHunks,
  reachableFrom,
  readsAppSrc,
  resolveImport as resolveIn,
  selectTests,
  serializedUses,
  setupCheckTest,
  specsReaching,
  testKey,
  testListLine,
  tokensMatchOutside,
  walkReport,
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
if (args.includes("--print-commit")) {
  // The map's own commit (GITHUB_SHA of its run): on a pull_request run that is the merge commit,
  // not the run's headSha, so callers check this one (TEST-OPT-1c-USE finding 11).
  console.log(map.commit);
  process.exit(0);
}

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
let runnable;
const listPath = opt("--list");
if (listPath) {
  current = [];
  runnable = [];
  walkReport(JSON.parse(readFileSync(listPath, "utf8")), (key, test) => {
    current.push(key);
    if (test.expectedStatus !== "skipped") runnable.push(key); // smoke test candidates (round 2 nit)
  });
}
const total = current?.length ?? map.tests.length;

try {
  git("cat-file", "-e", `${map.commit}^{commit}`);
} catch {
  finish({ lines: [], summary: { all: `map commit ${map.commit} is not in this clone`, selected: total, total, mapCommit: map.commit } });
}

// What changed since the map's commit.
const changes = [];
const nameStatus = git("diff", "--name-status", "--no-renames", "-z", map.commit).split("\0").filter(Boolean);
for (let i = 0; i + 1 < nameStatus.length; i += 2) changes.push({ status: nameStatus[i][0], path: nameStatus[i + 1] });
for (const path of git("ls-files", "-z", "--others", "--exclude-standard").split("\0").filter(Boolean)) {
  changes.push({ status: "A", path });
}

// Import resolution for analyzeChange: a repo path, "style", or undefined for a package.
const isFile = (path) => existsSync(join(root, path)) && !statSync(join(root, path)).isDirectory();
const resolveImport = (from, spec) => resolveIn(from, spec, isFile);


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
const e2eSources = listFiles("app/e2e", /\.[cm]?ts$/).map((f) => [f, readFileSync(join(root, f), "utf8")]);
const e2eGraph = e2eImports(e2eSources);
// Specs that read app/src through node:fs, directly or through a helper (lazy-modules lists every
// screen module that way): any source change can break them (TEST-OPT-1c-USE finding 9).
// Helpers that only check a file exists (gallery-helpers) matter when files are added or deleted.
const srcReaders = new Set();
const srcPresence = new Set();
for (const [file, source] of e2eSources) {
  const how = readsAppSrc(source);
  if (!how) continue;
  const into = how === "content" ? srcReaders : srcPresence;
  if (file.endsWith(".spec.ts")) into.add(file);
  for (const spec of specsReaching(e2eGraph, file)) into.add(spec);
}
// One pass over the app sources (working tree): import.meta.glob owners, for new files and for
// export-list changes (round 1 MUST 4); names any module turns into text, for functions that run
// elsewhere (MUST 5: x.toString(), String(x), and `${x}` of an imported name); stylesheets another
// stylesheet @imports (SHOULD: they load without a record).
const globs = [];
const serialized = new Set();
const cssImported = new Set();
const scripts = [];
const functions = new Set(); // every name app/src declares as a function (round 2 nit)
for (const module of listFiles("app/src", /\.([cm]?[jt]sx?|css)$/)) {
  const source = readFileSync(join(root, module), "utf8");
  if (module.endsWith(".css")) {
    for (const m of source.matchAll(/@import\s+(?:url\(\s*)?["'](\.[^"']+)["']/g)) {
      cssImported.add(normalizePath(`${module.slice(0, module.lastIndexOf("/"))}/${m[1]}`));
    }
    continue;
  }
  if (source.includes("import.meta.glob")) {
    const dir = module.slice(0, module.lastIndexOf("/"));
    globs.push({ module, regexps: globPatterns(source).flat().map((p) => globToRegExp(dir, p)) });
  }
  scripts.push(source);
  for (const m of source.matchAll(/\bfunction\s*\*?\s*([A-Za-z_$][\w$]*)|\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[A-Za-z_$][\w$]*\s*=>)/g)) {
    functions.add(m[1] ?? m[2]);
  }
}
// Exported names other modules turn into text (aliases mapped back, default imports as "default").
for (const source of scripts) for (const name of serializedUses(source, functions)) serialized.add(name);
// Everything the e2e global setup reaches: a change there can fail every test (round 1 MUST 1).
const setupReach = reachableFrom(e2eGraph, "app/e2e/global-setup.ts");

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
  // Comment- and blank-line-only hunks can't change what runs, unless together they open and close
  // a block comment (or template string) around code: then the tokens outside the kept hunks
  // differ, and the file counts as changed at module level (TEST-OPT-1c-USE finding 6).
  change.hunks = parseHunks(git("diff", "-U0", "--no-renames", map.commit, "--", change.path)).filter(
    (hunk) => !isTriviaHunk(hunk, oldCode, newCode),
  );
  if (!tokensMatchOutside(ts, change.path, oldSource, newSource, change.hunks)) {
    change.moduleLevel = `${change.path}: a comment or string edit changed code outside the diff's lines`;
    continue;
  }
  change.oldRanges = functionRanges(ts, change.path, oldSource);
  change.effects = analyzeChange({
    ts,
    path: change.path,
    oldSource,
    newSource,
    hunks: change.hunks,
    resolve: (spec) => resolveImport(change.path, spec),
    importers: importersAt,
    resolveFrom: resolveImport,
    serialized,
  });
}

for (const change of changes) {
  if (change.status === "M") change.globOwners = globs.filter((g) => g.regexps.some((re) => re.test(change.path))).map((g) => g.module);
}
const result = selectTests({ map, changes, e2eGraph, globs, current, srcReaders, srcPresence, setupReach, cssImported });
if (result.all) finish({ lines: [], summary: { all: result.all, selected: total, total, mapCommit: map.commit } });
const exists = current ? new Set(current) : undefined;
const keys = new Set();
for (const i of result.tests) {
  const key = testKey(map.tests[i]);
  if (!exists || exists.has(key)) keys.add(key);
}
for (const key of result.extra) keys.add(key);

// The smoke test runs the e2e global setup, which imports every lazy module. Added, on the final
// pick, when the change touches what setup loaded or ran (result.setupSmoke, (a')), when an app
// source change picked nothing (needsSetupCheck, (b); round 2 S1), and when the map's setup record
// is incomplete, so what setup runs is unknown (round 2 S5). Such a pick is never empty.
let smoke;
const setupBroken = map.setupBroken ? "the map's global setup record is incomplete (setup stopped early or lost coverage)" : null;
const smokeWhy =
  result.setupSmoke ??
  (needsSetupCheck(changes, keys.size) ? "no test picked for an app source change" : undefined) ??
  (setupBroken && changes.some((c) => classifyPath(c.path) === "src") ? "the map's setup record is incomplete" : undefined);
if (smokeWhy) {
  const weightsPath = join(root, "tools", "ci", "e2e-weights.json");
  const weights = existsSync(weightsPath) ? JSON.parse(readFileSync(weightsPath, "utf8")) : {};
  smoke = setupCheckTest(map, weights.files ?? weights, runnable);
  console.log(`SETUP-CHECK: ${smokeWhy}; one smoke test runs the global setup`);
}
if (smoke) keys.add(smoke);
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
    setupCheck: smoke ? smokeWhy : null,
    setupBroken,
  },
});
