// Tests for tools/impact/probe.mjs (TEST-OPT B). Run: node --test tools/impact/*.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { plantInFunction, probeResult } from "./probe.mjs";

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
  const cache = mkdtempSync(join(tmpdir(), "impact-cache-"));
  try {
    // A map whose commit is in no clone: the script must find the file, then select says ALL.
    writeFileSync(join(dir, "map.json.gz"), gzipSync(JSON.stringify({ commit: "0".repeat(40), files: [], tests: [] })));
    const script = fileURLToPath(new URL("./e2e-affected.sh", import.meta.url));
    const rel = join(dir.slice(app.length), "map.json.gz");
    // Past the L1.3 trust check without gh or network (CI has neither): a fresh READY verdict in
    // the script's own cache, kept fresh by its own TTL (a caller's JADE_IMPACT_STATUS_TTL=0 would
    // send it to gh), so this test checks only the --map path handling.
    mkdirSync(join(cache, "jade-impact"));
    writeFileSync(join(cache, "jade-impact", "status.json"), JSON.stringify({ ready: true, clean: 10, realPicks: 5, caught: 1 }));
    const out = execFileSync("bash", [script, "--map", rel, "--dry-run"], {
      cwd: app,
      encoding: "utf8",
      env: { ...process.env, XDG_CACHE_HOME: cache, JADE_IMPACT_STATUS_TTL: "3600" },
    });
    assert.doesNotMatch(out, /no impact map/, out);
    assert.match(out, /^ALL: map commit 0+ is not in this clone/m, out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(cache, { recursive: true, force: true });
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
  assert.equal(ok.mapRun, 7, JSON.stringify(ok));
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

// ---- TEST-OPT-1c-SETUP ----

test("build-map: a setup record becomes map.setup, never a test [1c-SETUP (a)]", () => {
  const dir = mkdtempSync(join(tmpdir(), "setup-map-"));
  const recs = join(dir, "records");
  mkdirSync(recs);
  writeFileSync(join(recs, "w0-1-1.json"), JSON.stringify({ version: 1, pages: [{ id: 1, late: false, loaded: ["/src/a.tsx"], between: {} }],
    tests: [{ project: "chromium", file: "a.spec.ts", titlePath: ["a"], pages: [1], ran: { "app/src/a.tsx": [[1, 3]] } }] }));
  writeFileSync(join(recs, "setup-1-1.json"), JSON.stringify({ version: 1, setup: true,
    pages: [{ id: 1, late: false, loaded: ["/src/s.tsx", "/src/a.tsx"], between: { "app/src/s.tsx": [[5, 8]] } },
      { id: 2, late: true, loaded: ["/src/popup.tsx"], between: {} }], tests: [] }));
  const BUILD = fileURLToPath(new URL("./build-map.mjs", import.meta.url));
  execFileSync("node", [BUILD, "--commit", "c0", "--out", join(dir, "map.json"), recs]);
  const map = JSON.parse(readFileSync(join(dir, "map.json"), "utf8"));
  assert.equal(map.tests.length, 1);
  assert.deepEqual(map.setup.loaded, ["app/src/a.tsx", "app/src/popup.tsx", "app/src/s.tsx"]);
  // A late page's (popup's) scripts count as fully run, as for tests (round 2 nit).
  assert.deepEqual(map.setup.ran, [["app/src/popup.tsx", "all"], ["app/src/s.tsx", [[5, 8]]]]);
  // Round 2 S4: setup's files stay apart: s.tsx, loaded only by setup, is not in map.files, so a
  // change to a file no test loaded keeps its fallback.
  assert.deepEqual(map.files, ["app/src/a.tsx"]);
  // Round 1 SHOULD 3: an incomplete setup record (setup threw, or CDP attach broke) is flagged,
  // never read as "setup touched nothing".
  writeFileSync(join(recs, "setup-1-1.json"), JSON.stringify({ version: 1, setup: true, complete: false, pages: [], tests: [] }));
  execFileSync("node", [BUILD, "--commit", "c0", "--out", join(dir, "map2.json"), recs]);
  const broken = JSON.parse(readFileSync(join(dir, "map2.json"), "utf8"));
  assert.equal(broken.setup, undefined);
  assert.equal(broken.setupBroken, true);
  // Round 1 nit: only the setup record is not a map; exit 3 means "no test records".
  rmSync(join(recs, "w0-1-1.json"));
  let code = 0;
  try {
    execFileSync("node", [BUILD, "--commit", "c0", "--out", join(dir, "map3.json"), recs], { stdio: "pipe" });
  } catch (e) {
    code = e.status;
  }
  assert.equal(code, 3);
});

test("shadow.sh: a run where no e2e test ran is skipped, never clean [1c-SETUP (c)]", () => {
  const dir = mkdtempSync(join(tmpdir(), "shadow0-"));
  writeFileSync(join(dir, "report.json"), JSON.stringify({ stats: { expected: 0, unexpected: 0, flaky: 0, skipped: 0 }, suites: [] }));
  const env = { ...process.env, GITHUB_REPOSITORY: "o/r", GITHUB_STEP_SUMMARY: join(dir, "summary.md") };
  execFileSync("bash", [fileURLToPath(new URL("./shadow.sh", import.meta.url)), join(dir, "report.json"), join(dir, "out.json")], { env, encoding: "utf8" });
  assert.match(JSON.parse(readFileSync(join(dir, "out.json"), "utf8")).skipped ?? "", /no e2e test ran/);
  // Round 1 SHOULD 1: a shard whose setup failed is missing from the merge (its error is a
  // top-level `errors` entry), and skipped results are not runs.
  const spec = (status) => ({ title: "a.spec.ts", file: "a.spec.ts", specs: [{ title: "t", file: "a.spec.ts", tests: [{ projectName: "chromium", status }] }] });
  const run = (report) => {
    writeFileSync(join(dir, "report.json"), JSON.stringify(report));
    execFileSync("bash", [fileURLToPath(new URL("./shadow.sh", import.meta.url)), join(dir, "report.json"), join(dir, "out.json")], { env, encoding: "utf8" });
    return JSON.parse(readFileSync(join(dir, "out.json"), "utf8")).skipped ?? "";
  };
  assert.match(run({ suites: [spec("expected")], errors: [{ message: "Error: warm-up import failed" }] }), /global setup|errors/);
  assert.match(run({ suites: [spec("skipped")] }), /no e2e test ran/);
});

test("ci.yml: the map step still writes a shadow report when there are no impact records [1c-SETUP (c)]", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  const step = ci.slice(ci.indexOf("- name: Test-impact map and shadow report"));
  const run = step.slice(step.indexOf("run: |") + "run: |".length, step.indexOf("- name:", 10)).split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
  const dir = mkdtempSync(join(tmpdir(), "mapstep-"));
  mkdirSync(join(dir, "target", "gates", "impact"), { recursive: true });
  mkdirSync(join(dir, "tools"));
  cpSync(join(root, "tools", "impact"), join(dir, "tools", "impact"), { recursive: true });
  // GitHub runs `run:` with `bash -e`; no records and no merged report.
  execFileSync("bash", ["-e", "-c", run], { cwd: dir, env: { ...process.env, GITHUB_SHA: "c0", GITHUB_REPOSITORY: "o/r", GITHUB_STEP_SUMMARY: join(dir, "s.md") }, stdio: "pipe" });
  assert.ok(JSON.parse(readFileSync(join(dir, "target/gates/e2e-impact-shadow.json"), "utf8")).skipped);
});

test("probe plant: never in what the global setup loaded or ran [1c-SETUP]", () => {
  const dir = mkdtempSync(join(tmpdir(), "plant-"));
  const root = join(dir, "repo");
  mkdirSync(join(root, "app", "src"), { recursive: true });
  cpSync(fileURLToPath(new URL("../../app/package.json", import.meta.url)), join(root, "app", "package.json"));
  symlinkSync(fileURLToPath(new URL("../../app/node_modules", import.meta.url)), join(root, "app", "node_modules"));
  writeFileSync(join(root, "app/src/s.ts"), "export function s() {\n  return 1;\n}\n");
  writeFileSync(join(root, "app/src/t.ts"), "export function t() {\n  return 2;\n}\n");
  execFileSync("git", ["-C", root, "init", "-q"]);
  const map = { commit: "c0", files: ["app/src/s.ts", "app/src/t.ts"], setup: { loaded: ["app/src/s.ts"], ran: [["app/src/s.ts", [[1, 3]]]] },
    tests: [{ project: "chromium", file: "a.spec.ts", titlePath: ["a"], loaded: [0, 1], ran: [[0, [[1, 3]]], [1, [[1, 3]]]] }] };
  writeFileSync(join(dir, "map.json"), JSON.stringify(map));
  {
    const kind = "fn";
    for (const seed of [1, 2, 3, 4]) {
      const out = JSON.parse(execFileSync("node", [PROBE, "plant", "--map", join(dir, "map.json"), "--seed", String(seed), "--kind", kind], { cwd: root, encoding: "utf8" }));
      assert.equal(out.file, "app/src/t.ts", `${kind} seed ${seed}`);
      writeFileSync(join(root, "app/src/t.ts"), "export function t() {\n  return 2;\n}\n");
      writeFileSync(join(root, "app/src/s.ts"), "export function s() {\n  return 1;\n}\n");
    }
  }
  // The only function any test ran is one setup ran too: there is nothing to plant in.
  const onlySetup = { ...map, tests: [{ ...map.tests[0], ran: [[0, [[1, 3]]]] }] };
  writeFileSync(join(dir, "only.json"), JSON.stringify(onlySetup));
  assert.throws(() => execFileSync("node", [PROBE, "plant", "--map", join(dir, "only.json"), "--seed", "1", "--kind", "fn"], { cwd: root, stdio: "pipe" }));
  assert.equal(readFileSync(join(root, "app/src/s.ts"), "utf8"), "export function s() {\n  return 1;\n}\n", "s.ts untouched");
  // Round 1 MUST: setup imports every module, so a top-level throw anywhere fails it and every
  // test; the module kind refuses and says why. A CSS rule can't break setup: any loaded sheet.
  const mod = (() => {
    try {
      execFileSync("node", [PROBE, "plant", "--map", join(dir, "map.json"), "--seed", "1", "--kind", "module"], { cwd: root, stdio: "pipe" });
      return "planted";
    } catch (e) {
      return String(e.stderr);
    }
  })();
  assert.match(mod, /global setup imports every module/);
  writeFileSync(join(root, "app/src/s.css"), "a {}\n");
  const cssMap = { ...map, files: [...map.files, "app/src/s.css"], setup: { loaded: ["app/src/s.ts", "app/src/s.css"], ran: [["app/src/s.ts", [[1, 3]]]] },
    tests: [{ ...map.tests[0], loaded: [0, 1, 2] }] };
  writeFileSync(join(dir, "css.json"), JSON.stringify(cssMap));
  const css = JSON.parse(execFileSync("node", [PROBE, "plant", "--map", join(dir, "css.json"), "--seed", "1", "--kind", "css"], { cwd: root, encoding: "utf8" }));
  assert.equal(css.file, "app/src/s.css", "a sheet setup loaded");
  // Round 1 SHOULD 3: without setup data (no record, or a broken one) the probe can't tell what
  // setup runs, so it refuses.
  writeFileSync(join(dir, "nosetup.json"), JSON.stringify({ ...map, setup: undefined, setupBroken: true }));
  assert.throws(() => execFileSync("node", [PROBE, "plant", "--map", join(dir, "nosetup.json"), "--seed", "1", "--kind", "fn"], { cwd: root, stdio: "pipe" }), /setup/);
});

test("global-setup.ts: with PW_IMPACT unset it takes today's path; the recorder loads only under PW_IMPACT=1 [1c-SETUP]", () => {
  const src = readFileSync(fileURLToPath(new URL("../../app/e2e/global-setup.ts", import.meta.url)), "utf8");
  assert.doesNotMatch(src, /^import[^;]*["']\.\/impact["']/m, "no static import of the recorder");
  assert.match(src, /process\.env\.PW_IMPACT === "1" \? await import\("\.\/impact"\)/, "loaded only under PW_IMPACT=1");
  assert.match(src, /: await browser\.newPage\(\)/, "otherwise today's browser.newPage()");
  // Round 1 nit: the recorder is made inside the try, so a throw there still closes the browser;
  // flushSetup is told whether the setup got to the end (SHOULD 3).
  assert.match(src, /let recorder[^;]*;\n\s*let complete = false;\n\s*try \{\n[^]*?recorder = await impact\?\.setupRecorder/, "recorder made inside the try");
  assert.match(src, /complete = true;\n\s*\} finally \{\n\s*await recorder\?\.flushSetup\(complete\);\n\s*await browser\.close\(\);/, "flush before close, nothing else added");
});

test("select.mjs: a change in what global setup loaded lists its loaders and the smoke test [1c-SETUP (a')]", () => {
  const dir = mkdtempSync(join(tmpdir(), "smoke-"));
  const root = join(dir, "repo");
  mkdirSync(join(root, "app", "src"), { recursive: true });
  mkdirSync(join(root, "tools"));
  cpSync(fileURLToPath(new URL(".", import.meta.url)), join(root, "tools", "impact"), { recursive: true });
  cpSync(fileURLToPath(new URL("../../app/package.json", import.meta.url)), join(root, "app", "package.json"));
  symlinkSync(fileURLToPath(new URL("../../app/node_modules", import.meta.url)), join(root, "app", "node_modules"));
  writeFileSync(join(root, "app/src/s.ts"), "export const S = 1;\nexport function s() {\n  return S;\n}\n");
  const git = (...a) => execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" }).trim();
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  const map = { commit: git("rev-parse", "HEAD"), files: ["app/src/s.ts"], setup: { loaded: ["app/src/s.ts"], ran: [] }, tests: [
    { project: "chromium", file: "heavy.spec.ts", titlePath: ["loads s"], loaded: [0], ran: [] },
    { project: "chromium", file: "light.spec.ts", titlePath: ["other"], loaded: [], ran: [] },
  ] };
  writeFileSync(join(dir, "map.json"), JSON.stringify(map));
  mkdirSync(join(root, "tools", "ci"));
  writeFileSync(join(root, "tools", "ci", "e2e-weights.json"), JSON.stringify({ "heavy.spec.ts": 50, "light.spec.ts": 1 }));
  writeFileSync(join(root, "app/src/s.ts"), "export const S = 1;\nconsole.log(S);\nexport function s() {\n  return S;\n}\n");
  const SELECT = join(root, "tools", "impact", "select.mjs");
  const out = execFileSync("node", [SELECT, "--map", join(dir, "map.json"), "--out", join(dir, "list.txt")], { cwd: root, encoding: "utf8" });
  const lines = readFileSync(join(dir, "list.txt"), "utf8").trim().split("\n").sort();
  assert.deepEqual(lines, ["[chromium] › heavy.spec.ts › loads s", "[chromium] › light.spec.ts › other"], out);
});

test("select.mjs: the smoke test is decided on the final pick; a broken setup record adds it too [R2 S1, S5]", () => {
  const dir = mkdtempSync(join(tmpdir(), "smoke2-"));
  const root = join(dir, "repo");
  mkdirSync(join(root, "app", "src"), { recursive: true });
  mkdirSync(join(root, "tools"));
  cpSync(fileURLToPath(new URL(".", import.meta.url)), join(root, "tools", "impact"), { recursive: true });
  cpSync(fileURLToPath(new URL("../../app/package.json", import.meta.url)), join(root, "app", "package.json"));
  symlinkSync(fileURLToPath(new URL("../../app/node_modules", import.meta.url)), join(root, "app", "node_modules"));
  writeFileSync(join(root, "app/src/f.ts"), "export function f() {\n  return 1;\n}\n");
  const git = (...a) => execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" }).trim();
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  writeFileSync(join(root, "app/src/f.ts"), "export function f() {\n  return 2;\n}\n");
  // The only test that ran f is in a spec that no longer exists (not in --list).
  const list = { suites: [{ title: "keep.spec.ts", file: "keep.spec.ts", specs: [{ title: "k", file: "keep.spec.ts", tests: [{ projectName: "chromium", expectedStatus: "passed" }] }] },
    { title: "a-skip.spec.ts", file: "a-skip.spec.ts", specs: [{ title: "s", file: "a-skip.spec.ts", tests: [{ projectName: "chromium", expectedStatus: "skipped" }] }] }] };
  writeFileSync(join(dir, "list.json"), JSON.stringify(list));
  const base = { commit: git("rev-parse", "HEAD"), files: ["app/src/f.ts"], tests: [
    { project: "chromium", file: "gone.spec.ts", titlePath: ["ran f"], loaded: [0], ran: [[0, [[1, 3]]]] },
    { project: "chromium", file: "keep.spec.ts", titlePath: ["k"], loaded: [], ran: [] },
    { project: "chromium", file: "a-skip.spec.ts", titlePath: ["s"], loaded: [], ran: [] },
  ] };
  const run = (map) => {
    writeFileSync(join(dir, "map.json"), JSON.stringify(map));
    execFileSync("node", [join(root, "tools", "impact", "select.mjs"), "--map", join(dir, "map.json"), "--list", join(dir, "list.json"), "--out", join(dir, "out.txt"), "--json", join(dir, "s.json")], { cwd: root, encoding: "utf8" });
    return { lines: readFileSync(join(dir, "out.txt"), "utf8").trim().split("\n").filter(Boolean), summary: JSON.parse(readFileSync(join(dir, "s.json"), "utf8")) };
  };
  const r1 = run({ ...base, setup: { loaded: [], ran: [] } });
  assert.deepEqual(r1.lines, ["[chromium] › keep.spec.ts › k"], "the smoke test, not the skipped spec");
  // A broken setup record: what setup runs is unknown, so an app change adds the smoke test even
  // when something else was picked; the summary says so.
  const r2 = run({ ...base, tests: [...base.tests, { project: "chromium", file: "keep.spec.ts", titlePath: ["k"], loaded: [0], ran: [[0, [[1, 3]]]] }].slice(1), setupBroken: true });
  assert.match(r2.summary.setupBroken ?? "", /incomplete/);
  assert.match(r2.summary.setupCheck ?? "", /setup record is incomplete/);
});

test("global-setup.ts hands the tests no state: no storageState, file writes or env writes [R2 S6, (a') condition]", () => {
  const src = readFileSync(fileURLToPath(new URL("../../app/e2e/global-setup.ts", import.meta.url)), "utf8");
  assert.doesNotMatch(src, /storageState/);
  assert.doesNotMatch(src, /from\s*["'](node:)?fs(\/promises)?["']|\b(writeFile|appendFile|mkdir|copyFile|rename|rm)(Sync)?\(/);
  assert.doesNotMatch(src, /process\.env\.[A-Za-z_]+\s*=(?!=)|process\.env\[[^\]]+\]\s*=(?!=)/);
  assert.doesNotMatch(src, /launchPersistentContext|userDataDir/);
  assert.doesNotMatch(src, /^\s*return\s+(?!errors)/m, "no teardown or value handed on (only page.evaluate returns)");
});

// probeResult (TEST-OPT option B, owner 2026-12-05): one verdict per planted-bug probe.
const report = (...tests) => ({
  suites: [{ title: "a.spec.ts", file: "a.spec.ts", specs: tests.map(([title, status]) => ({ title, file: "a.spec.ts", tests: [{ projectName: "chromium", status }] })) }],
  stats: { expected: tests.filter((t) => t[1] === "expected").length, unexpected: tests.filter((t) => t[1] === "unexpected").length },
});
const planted = { kind: "fn", file: "app/src/x.ts", line: 3 };
const real = { all: false, selected: 2, total: 10 };

test("probeResult: a picked test that ran and failed, nothing missed, real pick → caught", () => {
  const r = probeResult({ planted, summary: real, check: { missed: [] }, picked: report(["t1", "unexpected"], ["t2", "expected"]) });
  assert.equal(r.caught, true);
  assert.equal(r.trivial, false);
  assert.deepEqual(r.failed, ["[chromium] › a.spec.ts › t1"]);
  assert.equal(r.why, "a picked test ran and failed; no unpicked test failed");
});

test("probeResult: no picked test failed → not caught (the bug didn't bite)", () => {
  const r = probeResult({ planted, summary: real, check: { missed: [] }, picked: report(["t1", "expected"]) });
  assert.equal(r.caught, false);
  assert.match(r.why, /no picked test failed/);
});

test("probeResult: a miss (an unpicked test failed) → not caught, whatever bit", () => {
  const r = probeResult({ planted, summary: real, check: { missed: ["[chromium] › b.spec.ts › u"] }, picked: report(["t1", "unexpected"]) });
  assert.equal(r.caught, false);
  assert.deepEqual(r.missed, ["[chromium] › b.spec.ts › u"]);
  assert.match(r.why, /1 unpicked test failed/);
});

test("probeResult: no check report on a real pick → not caught (misses unknown)", () => {
  const r = probeResult({ planted, summary: real, check: undefined, picked: report(["t1", "unexpected"]) });
  assert.equal(r.caught, false);
  assert.match(r.why, /no check report/);
});

test("probeResult: global setup failed, no test ran → not caught", () => {
  const picked = { suites: [], errors: [{ message: "Error: impact-probe" }], stats: { expected: 0, unexpected: 0 } };
  const r = probeResult({ planted, summary: real, check: { missed: [] }, picked });
  assert.equal(r.caught, false);
  assert.equal(r.setupFailed, true);
  assert.match(r.why, /global setup failed/);
});

test("probeResult: an ALL pick that bites is trivial, never caught", () => {
  const r = probeResult({ planted: { ...planted, kind: "css" }, summary: { all: "x is @import-ed", total: 10 }, check: undefined, picked: report(["t1", "unexpected"]) });
  assert.equal(r.caught, false);
  assert.equal(r.trivial, true);
  assert.deepEqual(r.failed, ["[chromium] › a.spec.ts › t1"]);
  assert.match(r.why, /ALL pick/);
});

test("probeResult: nothing planted or no picked run → not caught", () => {
  assert.equal(probeResult({ planted: undefined, summary: real, check: { missed: [] }, picked: undefined }).caught, false);
  assert.match(probeResult({ planted, summary: real, check: { missed: [] }, picked: undefined }).why, /picked tests did not run/);
});

test("probe.mjs result <dir>: reads the step files and prints the verdict JSON", () => {
  const dir = mkdtempSync(join(tmpdir(), "probe-result-"));
  try {
    writeFileSync(join(dir, "planted.json"), JSON.stringify(planted));
    writeFileSync(join(dir, "summary.json"), JSON.stringify(real));
    writeFileSync(join(dir, "check.json"), JSON.stringify({ missed: [] }));
    writeFileSync(join(dir, "picked.json"), JSON.stringify(report(["t1", "unexpected"])));
    const out = JSON.parse(execFileSync("node", [PROBE, "result", dir, "--kind", "fn", "--seed", "2", "--map-run", "42"], { encoding: "utf8" }));
    assert.equal(out.caught, true);
    assert.equal(out.seed, 2);
    assert.equal(out.mapRun, "42");
    assert.equal(out.planted.file, "app/src/x.ts");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
