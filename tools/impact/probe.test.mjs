// Tests for tools/impact/probe.mjs (TEST-OPT B). Run: node --test tools/impact/*.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { plantInFunction } from "./probe.mjs";

const ts = createRequire(fileURLToPath(new URL("../../app/package.json", import.meta.url)))("typescript");
const PROBE = fileURLToPath(new URL("./probe.mjs", import.meta.url));

test("plantInFunction: the throw becomes the first statement of the function starting on the line", () => {
  const source = ["export function A() {", "  return 1;", "}", "const b = (x: number) => {", "  return x;", "};"].join("\n");
  assert.equal(
    plantInFunction(ts, "a.ts", source, 4),
    ["export function A() {", "  return 1;", "}", 'const b = (x: number) => { throw new Error("impact-probe");', "  return x;", "};"].join("\n"),
  );
  assert.match(plantInFunction(ts, "a.ts", source, 1), /^export function A\(\) \{ throw new Error\("impact-probe"\);/);
  assert.equal(plantInFunction(ts, "a.ts", source, 2), undefined, "no function starts on line 2");
  assert.equal(plantInFunction(ts, "a.ts", "const c = () => 1;", 1), undefined, "expression bodies are skipped");
});

test("probe check: a failing test outside the pick is a miss; inside it, or under a whole-file line, is not", () => {
  const dir = mkdtempSync(join(tmpdir(), "probe-"));
  const report = {
    suites: [
      {
        title: "a.spec.ts",
        file: "a.spec.ts",
        specs: [
          { title: "ok", file: "a.spec.ts", tests: [{ projectName: "chromium", status: "expected" }] },
          { title: "broke", file: "a.spec.ts", tests: [{ projectName: "chromium", status: "unexpected" }] },
        ],
        suites: [
          {
            title: "group",
            file: "a.spec.ts",
            specs: [{ title: "flaked", file: "a.spec.ts", tests: [{ projectName: "chromium", status: "flaky" }] }],
          },
        ],
      },
      {
        title: "b.spec.ts",
        file: "b.spec.ts",
        specs: [{ title: "broke too", file: "b.spec.ts", tests: [{ projectName: "chromium", status: "unexpected" }] }],
      },
    ],
  };
  writeFileSync(join(dir, "report.json"), JSON.stringify(report));
  const run = (list) => {
    writeFileSync(join(dir, "list.txt"), list.join("\n"));
    try {
      execFileSync("node", [PROBE, "check", join(dir, "report.json"), join(dir, "list.txt")], { encoding: "utf8" });
      return "pass";
    } catch (e) {
      return e.stdout;
    }
  };
  assert.equal(run(["[chromium] › a.spec.ts › broke", "[chromium] › a.spec.ts › group › flaked", "[chromium] › b.spec.ts"]), "pass");
  const out = run(["[chromium] › a.spec.ts › broke"]);
  assert.match(out, /3 failed or flaky, 1 picked, 2 missed/);
  assert.match(out, /MISSED \[chromium\] › a\.spec\.ts › group › flaked/);
  assert.match(out, /MISSED \[chromium\] › b\.spec\.ts › broke too/);
  // --json writes the same counts for shadow.sh, which no longer parses the text (TEST-OPT-1c-USE 10).
  writeFileSync(join(dir, "list.txt"), "[chromium] › a.spec.ts › broke\n");
  try {
    // --json before the positional arguments (round 1 nit: any order).
    execFileSync("node", [PROBE, "check", "--json", join(dir, "check.json"), join(dir, "report.json"), join(dir, "list.txt")]);
  } catch {
    // exit 1 on a miss
  }
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "check.json"), "utf8")), {
    total: 4,
    failedOrFlaky: 3,
    picked: 1,
    all: false,
    missed: ["[chromium] › a.spec.ts › group › flaked", "[chromium] › b.spec.ts › broke too"],
  });
});

test("select --print-commit prints the map's own commit (TEST-OPT-1c-USE 11)", () => {
  const dir = mkdtempSync(join(tmpdir(), "probe-"));
  writeFileSync(join(dir, "map.json.gz"), gzipSync(JSON.stringify({ commit: "abc123", files: [], tests: [] })));
  const SELECT = fileURLToPath(new URL("./select.mjs", import.meta.url));
  assert.equal(execFileSync("node", [SELECT, "--map", join(dir, "map.json.gz"), "--print-commit"], { encoding: "utf8" }).trim(), "abc123");
});

test("e2e-affected --map takes a path relative to where it is run (TEST-OPT-1c-USE 12)", () => {
  const app = fileURLToPath(new URL("../../app/", import.meta.url));
  const dir = mkdtempSync(join(app, ".impact-test-"));
  try {
    // A map whose commit is in no clone: the script must find the file, then select says ALL.
    writeFileSync(join(dir, "map.json.gz"), gzipSync(JSON.stringify({ commit: "0".repeat(40), files: [], tests: [] })));
    const script = fileURLToPath(new URL("./e2e-affected.sh", import.meta.url));
    const rel = join(dir.slice(app.length), "map.json.gz");
    const out = execFileSync("bash", [script, "--map", rel, "--dry-run"], { cwd: app, encoding: "utf8" });
    assert.doesNotMatch(out, /no impact map/, out);
    assert.match(out, /^ALL: map commit 0+ is not in this clone/m, out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("shadow.sh uses the map's own commit and probe's JSON (TEST-OPT-1c-USE 10, 11)", () => {
  const dir = mkdtempSync(join(tmpdir(), "shadow-"));
  // A scratch repo with two commits and the impact tools: the real checkout may be shallow (CI's
  // app lane has no HEAD~1), so the test never reads its history.
  const root = join(dir, "repo");
  mkdirSync(join(root, "tools", "impact"), { recursive: true });
  const tools = fileURLToPath(new URL(".", import.meta.url));
  for (const f of ["shadow.sh", "select.mjs", "probe.mjs", "lib.mjs"]) cpSync(join(tools, f), join(root, "tools", "impact", f));
  const git = (...a) => execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" }).trim();
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  const parent = git("rev-parse", "HEAD");
  writeFileSync(join(root, "notes.md"), "a later commit\n");
  git("add", "-A");
  git("commit", "-q", "-m", "later");
  const head = git("rev-parse", "HEAD");
  // gh stub: "run list" prints one run whose headSha is HEAD~1; "run download" copies STUB_MAP.
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), [
    "#!/usr/bin/env bash",
    'if [ "$1 $2" = "run list" ]; then echo "7 $STUB_HEADSHA"; exit 0; fi',
    'if [ "$1 $2" = "run download" ]; then while [ $# -gt 0 ]; do [ "$1" = -D ] && d=$2; shift; done; mkdir -p "$d"; cp "$STUB_MAP" "$d/e2e-impact-map.json.gz"; exit 0; fi',
    "exit 1",
  ].join("\n"), { mode: 0o755 });
  const report = { suites: [{ title: "a.spec.ts", file: "a.spec.ts", specs: [{ title: "t", file: "a.spec.ts", tests: [{ projectName: "chromium", status: "expected" }] }] }] };
  writeFileSync(join(dir, "report.json"), JSON.stringify(report));
  writeFileSync(join(dir, "list.json"), JSON.stringify(report));
  const shadow = (mapCommit) => {
    writeFileSync(join(dir, "map.json.gz"), gzipSync(JSON.stringify({ commit: mapCommit, files: [], tests: [] })));
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r", GITHUB_RUN_ID: "8", GITHUB_STEP_SUMMARY: join(dir, "summary.md"),
      STUB_HEADSHA: parent, STUB_MAP: join(dir, "map.json.gz") };
    execFileSync("bash", [join(root, "tools", "impact", "shadow.sh"), join(dir, "report.json"), join(dir, "out.json"), join(dir, "list.json")], { cwd: root, env, encoding: "utf8" });
    return JSON.parse(readFileSync(join(dir, "out.json"), "utf8"));
  };
  // The run's headSha is an ancestor, but its map was recorded at a commit that isn't (a merge commit).
  assert.match(shadow("f".repeat(40)).skipped ?? "", /no earlier main run/, "a map from a non-ancestor commit is skipped");
  const ok = shadow(parent);
  assert.equal(ok.mapRun, 7);
  assert.equal(ok.mapCommit, parent);
  assert.equal(ok.failedOrFlaky, 0);
  assert.deepEqual(ok.missed, []);
  assert.notEqual(parent, head);
});

test("shadow-status: READY needs 10 clean reports since the last miss, 5 real picks, 1 caught failure (A-TEST-OPT 3, L0.1)", () => {
  const dir = mkdtempSync(join(tmpdir(), "status-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  // gh stub: "run list" prints STUB_RUNS (newest first); "run download <id>" copies reports/<id>.json if it exists.
  writeFileSync(join(bin, "gh"), [
    "#!/usr/bin/env bash",
    'if [ "$1 $2" = "run list" ]; then printf "%s\\n" $STUB_RUNS; exit 0; fi',
    'if [ "$1 $2" = "run download" ]; then id=$3; while [ $# -gt 0 ]; do [ "$1" = -D ] && d=$2; shift; done',
    '  [ -f "$STUB_DIR/$id.json" ] || exit 1; mkdir -p "$d"; cp "$STUB_DIR/$id.json" "$d/e2e-impact-shadow.json"; exit 0; fi',
    "exit 1",
  ].join("\n"), { mode: 0o755 });
  const reports = join(dir, "reports");
  mkdirSync(reports);
  const status = (runs) => {
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, STUB_DIR: reports, STUB_RUNS: runs.map(String).join(" "), XDG_CACHE_HOME: join(dir, `cache-${Math.random()}`) };
    try {
      return { code: 0, out: execFileSync("bash", [fileURLToPath(new URL("./shadow-status.sh", import.meta.url))], { env, encoding: "utf8" }) };
    } catch (e) {
      return { code: e.status, out: e.stdout };
    }
  };
  const put = (id, r) => writeFileSync(join(reports, `${id}.json`), JSON.stringify({ mapRun: 1, mapCommit: "c", total: 100, ...r }));
  const pickOk = { all: null, selected: 20, failedOrFlaky: 0, missed: [] };
  // 12 runs, newest first: 112..101. 101 has no artifact (no app change); 102 skipped.
  for (let id = 103; id <= 112; id++) put(id, id <= 107 ? { all: "app/package.json shapes every test", selected: 100, failedOrFlaky: 0, missed: [] } : pickOk);
  put(102, { skipped: "no earlier main run with a map" });
  const runs = Array.from({ length: 12 }, (_, i) => 112 - i);
  let r = status(runs);
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /NOT READY/);
  assert.match(r.out, /a failing test inside a real pick: 0 of 1/, r.out);
  assert.match(r.out, /READY when: /, "the rule is printed");
  // A caught failure inside a real pick makes it READY: 10 clean, 5 real picks.
  put(110, { all: null, selected: 20, failedOrFlaky: 2, missed: [] });
  r = status(runs);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^READY/m, r.out);
  // A miss resets the count: only the runs after it count.
  put(108, { all: null, selected: 20, failedOrFlaky: 1, missed: ["[chromium] › a.spec.ts › t"] });
  r = status(runs);
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /clean reports since the last miss \(run 108\): 4 of 10/, r.out);
  // gh failing is an error, never READY.
  const broken = status([]);
  assert.notEqual(broken.code, 0, broken.out);
});
