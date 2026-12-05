#!/usr/bin/env node
// SHADOW-ONLY (owner A-TEST-OPT 3): this tool never skips a test in CI or a gate; see tools/impact/lib.mjs.
// Planted-bug check for the test-impact selection (TEST-OPT B; owner A-TEST-OPT 3: "planted bugs
// check that the pick never misses a failure"). Two commands:
//
//   probe.mjs plant --map <map> --seed <n> --kind fn|css
//       Plants one bug in the working tree, picked by the seed among what the map saw run:
//         fn      `throw new Error("impact-probe")` as the first statement of a function some test
//                 ran and the e2e global setup did not (block bodies only; needs map.setup)
//         css     a rule that turns all text one fixed grey (a CSS file some test loaded)
//       There is no module kind: the global setup imports every module, so a module-level throw
//       fails it and every test before any runs, and no pick can be measured (TEST-OPT-1c-SETUP).
//       Prints JSON { kind, file, line }. Run select.mjs afterwards for the expected pick.
//
//   probe.mjs check <playwright.json> <test-list file | ALL> [--json <out.json>]
//       Every test that failed in a full run must be in the pick. Prints the counts and every
//       miss; exit 1 on a miss. --json also writes { total, failedOrFlaky, picked, all, missed }.
//
//   probe.mjs result <dir> --kind <k> --seed <n> --map-run <id>
//       One verdict for the probe from the step files in <dir> (planted.json, summary.json,
//       check.json, picked.json): caught when a picked test ran and failed, no unpicked test
//       failed, and the pick was not ALL. An ALL pick is marked trivial and never counts
//       (TEST-OPT option B, owner 2026-12-05). shadow-status.sh reads it.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { sourceFile, testListLine, walkReport } from "./lib.mjs";

const [command, ...rest] = process.argv.slice(2);
const opt = (name) => {
  const i = rest.indexOf(name);
  return i < 0 ? undefined : rest[i + 1];
};

/** Deterministic pick (mulberry32), so a seed names one probe on every machine. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Inserts the throw as the first statement of the block-bodied function that starts on `line`. */
export function plantInFunction(ts, fileName, source, line) {
  const sf = sourceFile(ts, fileName, source);
  let found;
  const visit = (node) => {
    if (found) return;
    const isFn =
      ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) ||
      ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node) || ts.isGetAccessor(node) || ts.isSetAccessor(node);
    if (isFn && node.body && ts.isBlock(node.body) && sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1 === line) {
      found = node.body;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  if (!found) return undefined;
  const at = found.getStart(sf) + 1; // just after "{"
  return source.slice(0, at) + ' throw new Error("impact-probe");' + source.slice(at);
}

function plant() {
  const mapPath = opt("--map");
  const seed = Number(opt("--seed") ?? "1");
  const kind = opt("--kind") ?? "fn";
  const raw = readFileSync(mapPath);
  const map = JSON.parse((mapPath.endsWith(".gz") ? gunzipSync(raw) : raw).toString("utf8"));
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  const random = rng(seed);
  const shuffled = (list) => list.map((x) => [random(), x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x);

  // Never plant a throw where the e2e global setup runs it: setup fails, every test fails before
  // any runs, and no per-test pick can be checked (TEST-OPT-1c-SETUP; L0.2 runs 1-4 and 7).
  // Setup imports every module, so a module-level throw anywhere does that: the module kind can't
  // be measured. A CSS rule can't break setup (it waits for elements, not colours).
  if (kind === "module") {
    throw new Error("probe: the global setup imports every module, so a module-level throw fails it and every test; this kind can't measure a pick (TEST-OPT-1c-SETUP)");
  }
  if (kind === "fn" && !map.setup) {
    throw new Error(`probe: the map has no${map.setupBroken ? " complete" : ""} global setup record, so a planted function may be one setup runs; record the map with PW_IMPACT=1 first`);
  }
  const setupRan = new Map(map.setup?.ran ?? []); // repo path -> spans | "all"
  const setupRuns = (f, start) => {
    const spans = setupRan.get(map.files[f]);
    return spans === "all" || (spans ?? []).some(([a, b]) => a <= start && start <= b);
  };
  if (kind === "fn") {
    const ts = createRequire(join(root, "app", "package.json"))("typescript");
    const seen = new Set();
    const candidates = [];
    for (const test of map.tests) {
      for (const [f, spans] of test.ran) {
        if (spans === "all" || !/\.tsx?$/.test(map.files[f])) continue;
        for (const [start] of spans) {
          if (setupRuns(f, start)) continue;
          const key = `${f}:${start}`;
          if (!seen.has(key)) {
            seen.add(key);
            candidates.push([map.files[f], start]);
          }
        }
      }
    }
    for (const [file, line] of shuffled(candidates.sort())) {
      const source = readFileSync(join(root, file), "utf8");
      const planted = plantInFunction(ts, file, source, line);
      if (!planted) continue;
      writeFileSync(join(root, file), planted);
      return { kind, file, line };
    }
    throw new Error("probe: no block-bodied function to plant in");
  }
  const want = kind === "css" ? /\.css$/ : /\.tsx?$/;
  const loaded = new Set();
  for (const test of map.tests) {
    for (const f of test.loaded) if (want.test(map.files[f]) && map.files[f].startsWith("app/src/")) loaded.add(map.files[f]);
  }
  const [file] = shuffled([...loaded].sort());
  if (!file) throw new Error(`probe: no loaded ${kind} file`);
  const source = readFileSync(join(root, file), "utf8");
  const added = kind === "css" ? "\n* { color: rgb(200, 200, 200) !important; }\n" : '\nthrow new Error("impact-probe");\n';
  writeFileSync(join(root, file), source + added);
  return { kind, file, line: source.split("\n").length + 1 };
}

function check() {
  // Positional arguments, wherever --json sits (round 1 nit).
  const [reportPath, listPath] = rest.filter((a, i) => a !== "--json" && rest[i - 1] !== "--json");
  const report = JSON.parse(readFileSync(reportPath, "utf8"));
  const all = listPath === "ALL";
  const picked = new Set(all ? [] : readFileSync(listPath, "utf8").split("\n").filter(Boolean));
  const pickedFiles = new Set([...picked].filter((l) => l.split(" › ").length === 2));
  let failed = 0;
  let total = 0;
  const misses = [];
  walkReport(report, (key, test, spec) => {
    total++;
    if (test.status === "expected" || test.status === "skipped") return;
    failed++;
    const line = testListLine(key);
    if (!all && !picked.has(line) && !pickedFiles.has(`[${test.projectName}] › ${spec.file}`)) misses.push(line);
  });
  console.log(`probe check: ${total} tests ran, ${failed} failed or flaky, ${all ? "ALL" : picked.size} picked, ${misses.length} missed`);
  for (const m of misses) console.log(`  MISSED ${m}`);
  const json = opt("--json");
  if (json) writeFileSync(json, JSON.stringify({ total, failedOrFlaky: failed, picked: all ? total : picked.size, all, missed: misses }));
  return misses.length === 0;
}

/**
 * The verdict of one probe (TEST-OPT option B). Inputs are the parsed step files; any may be
 * undefined when its step did not run. `picked` is the Playwright JSON of the picked tests.
 */
export function probeResult({ planted, summary, check: checked, picked }) {
  const all = Boolean(summary?.all);
  const failed = [];
  if (picked) walkReport(picked, (key, test) => { if (test.status === "unexpected") failed.push(testListLine(key)); });
  const ran = (picked?.stats?.expected ?? 0) + (picked?.stats?.unexpected ?? 0) + (picked?.stats?.flaky ?? 0);
  const setupFailed = Boolean(picked && ran === 0 && (picked.errors ?? []).length > 0);
  const missed = checked?.missed ?? [];
  let why;
  if (!planted) why = "nothing was planted";
  else if (!picked) why = "the picked tests did not run";
  else if (setupFailed) why = "global setup failed: no test ran";
  else if (failed.length === 0) why = "no picked test failed: the bug did not bite";
  else if (all) why = "an ALL pick: every test is picked, so it says nothing about the selection (trivial)";
  else if (!checked) why = "no check report: misses unknown";
  else if (missed.length > 0) why = `${missed.length} unpicked test failed: a miss`;
  else why = "a picked test ran and failed; no unpicked test failed";
  const caught = Boolean(planted && picked && !setupFailed && failed.length > 0 && !all && checked && missed.length === 0);
  return {
    planted,
    all: summary?.all || false,
    selected: summary?.selected ?? null,
    total: summary?.total ?? null,
    failed,
    missed,
    setupFailed,
    trivial: all,
    caught,
    why,
  };
}

function result() {
  const dir = rest[0];
  const read = (name) => {
    try {
      return JSON.parse(readFileSync(join(dir, name), "utf8"));
    } catch {
      return undefined; // the step that writes it did not run
    }
  };
  const verdict = probeResult({ planted: read("planted.json"), summary: read("summary.json"), check: read("check.json"), picked: read("picked.json") });
  return { kind: opt("--kind"), seed: Number(opt("--seed")), mapRun: opt("--map-run"), ...verdict };
}

// Run as a command only (the tests import plantInFunction and probeResult).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (command === "plant") console.log(JSON.stringify(plant()));
  else if (command === "check") process.exit(check() ? 0 : 1);
  else if (command === "result") console.log(JSON.stringify(result(), null, 2));
  else {
    console.error("usage: probe.mjs plant --map <map> --seed <n> --kind fn|css | probe.mjs check <playwright.json> <list|ALL> | probe.mjs result <dir> --kind <k> --seed <n> --map-run <id>");
    process.exit(2);
  }
}
