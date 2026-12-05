// Tests for tools/impact/e2e-affected.sh's trust check (TEST-OPT L1.3; master PLAN-OK 2026-12-05):
// it runs only while shadow-status says READY, fails closed otherwise, caches the verdict for a
// TTL, and no gate or CI workflow ever calls it. shadow-status is a stub; nothing reaches gh.
// Run: node --test tools/impact/*.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const ROOT = join(HERE, "..", "..");

// The stub writes the verdict JSON shadow-status would, logs each call, and exits with STUB_RC.
const STUB = `#!/usr/bin/env bash
echo call >>"$STUB_CALLS"
out=""; prev=""; for a in "$@"; do [ "$prev" = --json ] && out=$a; prev=$a; done
if { [ "$STUB_RC" != 1 ] || [ -n "$STUB_ALWAYS_WRITE" ]; } && [ -n "$out" ]; then
  printf '{"ready": %s, "clean": 12, "realPicks": 6, "caught": %s}' "$STUB_READY" "$STUB_CAUGHT" >"$out"
fi
exit "$STUB_RC"
`;

const SELECT_STUB = `import { writeFileSync } from "node:fs";
const out = process.argv[process.argv.indexOf("--out") + 1];
const pick = process.env.STUB_SELECT;
if (pick === "all") console.log("ALL: a manifest changed");
else writeFileSync(out, pick === "list" ? "e2e/a.spec.ts:3:5 › a\\ne2e/b.spec.ts:9:1 › b\\n" : "");
`;

function setup() {
  const t = mkdtempSync(join(tmpdir(), "e2e-affected-"));
  const repo = join(t, "repo");
  mkdirSync(join(repo, "tools", "impact"), { recursive: true });
  cpSync(join(HERE, "e2e-affected.sh"), join(repo, "tools", "impact", "e2e-affected.sh"));
  writeFileSync(join(repo, "tools", "impact", "shadow-status.sh"), STUB);
  chmodSync(join(repo, "tools", "impact", "shadow-status.sh"), 0o755);
  // Past the trust check, with a map: a pnpm that lists nothing and a select.mjs that picks
  // STUB_SELECT (list, all or empty), so --list-out can be checked without Playwright.
  writeFileSync(join(repo, "tools", "impact", "select.mjs"), SELECT_STUB);
  mkdirSync(join(repo, "app"));
  mkdirSync(join(t, "bin"));
  writeFileSync(join(t, "bin", "pnpm"), "#!/usr/bin/env bash\necho '{}'\n");
  chmodSync(join(t, "bin", "pnpm"), 0o755);
  writeFileSync(join(t, "map.json.gz"), "");
  spawnSync("git", ["init", "-q", repo]);
  const calls = join(t, "calls");
  writeFileSync(calls, "");
  /** Runs e2e-affected with --map pointing nowhere: past the trust check it stops at "no impact map". */
  const run = (env = {}, args = ["--map", join(t, "no-map.json.gz"), "--dry-run"]) => {
    const r = spawnSync("bash", ["tools/impact/e2e-affected.sh", ...args], {
      cwd: repo,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${join(t, "bin")}:${process.env.PATH}`,
        XDG_CACHE_HOME: join(t, "cache"),
        STUB_CALLS: calls,
        STUB_READY: "true",
        STUB_CAUGHT: "4",
        STUB_RC: "0",
        ...env,
      },
    });
    return { code: r.status, out: r.stdout + r.stderr, calls: readFileSync(calls, "utf8").split("\n").filter(Boolean).length };
  };
  const cacheFile = join(t, "cache", "jade-impact", "status.json");
  return { run, cacheFile, t, map: join(t, "map.json.gz"), done: () => rmSync(t, { recursive: true, force: true }) };
}
const PASSED = /no impact map for an ancestor of HEAD/;
const REFUSED = /selection is not trusted yet/;

test("e2e-affected: NOT READY → refuses with exit 3 and never reaches the selection", () => {
  const s = setup();
  try {
    const r = s.run({ STUB_READY: "false", STUB_CAUGHT: "0", STUB_RC: "3" });
    assert.equal(r.code, 3, r.out);
    assert.match(r.out, REFUSED);
    assert.match(r.out, /caught 0/);
    assert.doesNotMatch(r.out, PASSED);
  } finally {
    s.done();
  }
});

test("e2e-affected: READY → goes on to the selection; the verdict is cached for the TTL", () => {
  const s = setup();
  try {
    const first = s.run();
    assert.equal(first.code, 0, first.out);
    assert.match(first.out, PASSED);
    assert.equal(first.calls, 1);
    const second = s.run();
    assert.match(second.out, PASSED);
    assert.equal(second.calls, 1, "a fresh cache is reused");
    assert.equal(s.run({ JADE_IMPACT_STATUS_TTL: "0" }).calls, 2, "TTL 0 checks again");
    const old = new Date(Date.now() - 2 * 3600 * 1000);
    utimesSync(s.cacheFile, old, old);
    assert.equal(s.run().calls, 3, "a stale cache checks again");
  } finally {
    s.done();
  }
});

test("e2e-affected: shadow-status can't run (gh, network) → refuses, and nothing is cached", () => {
  const s = setup();
  try {
    const r = s.run({ STUB_RC: "1" });
    assert.equal(r.code, 3, r.out);
    assert.match(r.out, /could not check/);
    assert.equal(existsSync(s.cacheFile), false);
    assert.equal(s.run().calls, 2, "the next run checks again");
    // A failed check counts as failed even if it left a READY file behind.
    const partial = s.run({ STUB_RC: "1", STUB_ALWAYS_WRITE: "1", JADE_IMPACT_STATUS_TTL: "0" });
    assert.equal(partial.code, 3, partial.out);
    assert.equal(existsSync(s.cacheFile), false);
  } finally {
    s.done();
  }
});

test("e2e-affected: a cached NOT READY keeps refusing without a new check", () => {
  const s = setup();
  try {
    s.run({ STUB_READY: "false", STUB_RC: "3" });
    const r = s.run();
    assert.equal(r.code, 3, r.out);
    assert.equal(r.calls, 1);
  } finally {
    s.done();
  }
});

test("e2e-affected: an unreadable cache refuses (fail closed)", () => {
  const s = setup();
  try {
    mkdirSync(join(s.cacheFile, ".."), { recursive: true });
    writeFileSync(s.cacheFile, "not json");
    const r = s.run();
    assert.equal(r.code, 3, r.out);
    assert.doesNotMatch(r.out, PASSED);
  } finally {
    s.done();
  }
});

// L1.4 (master PLAN-OK): one gate may call it, G6, and only inside its opt-in
// GATES_VISUAL=affected branch; the G6 self-test stubs it. Every other gate file and every CI
// workflow must not mention it at all.
test("e2e-affected is called by no CI workflow and no gate except G6's GATES_VISUAL=affected branch", () => {
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
  const files = [...walk(join(ROOT, "tools", "gates")), ...walk(join(ROOT, ".github"))];
  const MENTION = /e2e-affected\.sh|just e2e-affected/;
  const callers = files.filter((f) => MENTION.test(readFileSync(f, "utf8"))).map((f) => relative(ROOT, f));
  assert.deepEqual(callers.sort(), ["tools/gates/g06-ui.sh", "tools/gates/tests/g06_visual.sh"]);
  // In g06-ui.sh every mention sits between the branch's opening `if` and its closing `fi`.
  const lines = readFileSync(join(ROOT, "tools", "gates", "g06-ui.sh"), "utf8").split("\n");
  const open = lines.findIndex((l) => /^if .*"\$\{GATES_VISUAL:-full\}" = affected \]; then$/.test(l));
  assert.ok(open >= 0, "g06-ui.sh has no `if … GATES_VISUAL … = affected` branch");
  assert.match(lines[open], /"\$\{GATES_SKIP_VISUAL:-0\}" != 1/, "the branch must yield to GATES_SKIP_VISUAL=1");
  const close = lines.findIndex((l, i) => i > open && l === "fi");
  assert.ok(close > open, "the GATES_VISUAL=affected branch has no closing fi");
  const outside = lines.flatMap((l, i) => (MENTION.test(l) && (i <= open || i >= close) ? [`${i + 1}: ${l}`] : []));
  assert.deepEqual(outside, [], "g06-ui.sh mentions the selection outside its GATES_VISUAL=affected branch");
  assert.ok(lines.slice(open + 1, close).some((l) => MENTION.test(l)), "the branch should call the selection");
});

test("e2e-affected --list-out: nothing is written unless the selection is trusted", () => {
  const s = setup();
  try {
    const out = join(s.t, "pick.txt");
    const args = ["--map", s.map, "--dry-run", "--list-out", out];
    const refused = s.run({ STUB_READY: "false", STUB_RC: "3", STUB_SELECT: "list" }, args);
    assert.equal(refused.code, 3, refused.out);
    assert.equal(existsSync(out), false, "a refused selection wrote --list-out");
    const unchecked = s.run({ STUB_RC: "1", STUB_SELECT: "list", JADE_IMPACT_STATUS_TTL: "0" }, args);
    assert.equal(unchecked.code, 3, unchecked.out);
    assert.equal(existsSync(out), false, "an unchecked selection wrote --list-out");
  } finally {
    s.done();
  }
});

test("e2e-affected --list-out: a trusted pick writes the list, ALL, or an empty file", () => {
  const s = setup();
  try {
    const out = join(s.t, "pick.txt");
    const pick = (select, map = s.map) => {
      const r = s.run({ STUB_SELECT: select }, ["--map", map, "--dry-run", "--list-out", out]);
      assert.equal(r.code, 0, r.out);
      return readFileSync(out, "utf8");
    };
    assert.equal(pick("list"), "e2e/a.spec.ts:3:5 › a\ne2e/b.spec.ts:9:1 › b\n");
    assert.equal(pick("all"), "ALL\n");
    assert.equal(pick("empty"), "");
    assert.equal(pick("list", join(s.t, "no-map.json.gz")), "", "no map: an empty pick");
  } finally {
    s.done();
  }
});

test("e2e-affected --list-out needs --dry-run", () => {
  const s = setup();
  try {
    const out = join(s.t, "pick.txt");
    const r = s.run({ STUB_SELECT: "list" }, ["--map", s.map, "--list-out", out]);
    assert.equal(r.code, 2, r.out);
    assert.match(r.out, /--list-out needs --dry-run/);
    assert.equal(existsSync(out), false);
  } finally {
    s.done();
  }
});
