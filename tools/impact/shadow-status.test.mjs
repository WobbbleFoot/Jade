// Tests for tools/impact/shadow-status.sh (TEST-OPT option B, owner 2026-12-05): a planted-bug
// probe that caught its bug counts as the "failing test inside a real pick"; an ALL (trivial) or
// uncaught probe does not. gh is a stub on PATH; nothing reaches the network.
// Run: node --test tools/impact/*.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const SCRIPT = fileURLToPath(new URL("./shadow-status.sh", import.meta.url));
const GH = `#!/usr/bin/env bash
# Stub gh: run list prints the fixture ids; run download copies a fixture dir (exit 1 if none).
case "$*" in
  *"--workflow CI"*) cat "$STUB/ci-ids" ;;
  *"--workflow impact probe"*) cat "$STUB/probe-ids" ;;
  "run download "*)
    id=$3; src="$STUB/ci/$id"
    if [[ "$*" == *" -p "* ]]; then [[ "$*" == *" -p probe-* "* ]] || exit 1; src="$STUB/probe/$id"; fi
    dir=""; prev=""; for a in "$@"; do [ "$prev" = -D ] && dir=$a; prev=$a; done
    [ -d "$src" ] || exit 1
    mkdir -p "$dir" && cp -r "$src/." "$dir/" ;;
  *) exit 1 ;;
esac
`;

/**
 * Runs shadow-status.sh against 10 main reports, newest first with ids 109..100 (5 real picks,
 * none failing; `missAt` makes that run a miss), and the given probe verdicts (ids 900.. unless
 * `probeIds` says otherwise; run ids grow with time, so 900 is newer than every main run).
 */
function status(probes, { missAt, probeIds } = {}) {
  const t = mkdtempSync(join(tmpdir(), "shadow-status-"));
  try {
    const stub = join(t, "stub");
    mkdirSync(join(stub, "bin"), { recursive: true });
    writeFileSync(join(stub, "bin", "gh"), GH);
    chmodSync(join(stub, "bin", "gh"), 0o755);
    const ci = Array.from({ length: 10 }, (_, i) => 109 - i);
    writeFileSync(join(stub, "ci-ids"), ci.join("\n") + "\n");
    for (const [i, id] of ci.entries()) {
      mkdirSync(join(stub, "ci", String(id)), { recursive: true });
      const r = i < 5 ? { all: false, selected: 70, total: 1439 } : { all: "x is not in the map", total: 1439 };
      writeFileSync(join(stub, "ci", String(id), "e2e-impact-shadow.json"), JSON.stringify({ ...r, failedOrFlaky: 0, missed: id === missAt ? ["[chromium] › x.spec.ts › m"] : [], mapRun: id - 1 }));
    }
    writeFileSync(join(stub, "probe-ids"), probes.map((_, i) => probeIds?.[i] ?? 900 + i).join("\n") + "\n");
    for (const [i, p] of probes.entries()) {
      const d = join(stub, "probe", String(probeIds?.[i] ?? 900 + i), `probe-${p.kind}-${p.seed}`);
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, "probe-result.json"), JSON.stringify(p));
    }
    const out = join(t, "out.json");
    const r = spawnSync("bash", [SCRIPT, "--runs", "10", "--json", out], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${join(stub, "bin")}:${process.env.PATH}`, STUB: stub, XDG_CACHE_HOME: join(t, "cache") },
    });
    return { code: r.status, stdout: r.stdout, json: r.status === 0 || r.status === 3 ? JSON.parse(readFileSync(out, "utf8")) : undefined };
  } finally {
    rmSync(t, { recursive: true, force: true });
  }
}
const base = { kind: "fn", seed: 1, mapRun: "42", selected: 12, total: 1439, failed: ["[chromium] › a.spec.ts › t"], missed: [], setupFailed: false };

test("shadow-status: no probes and no failing main run → NOT READY (caught 0)", () => {
  const r = status([]);
  assert.equal(r.code, 3, r.stdout);
  assert.equal(r.json.caught, 0);
  assert.match(r.stdout, /a failing test inside a real pick: 0 of 1 \(0 on main, 0 planted\)/);
});

test("shadow-status: a probe that caught its bug → READY (option B)", () => {
  const r = status([{ ...base, all: false, trivial: false, caught: true, why: "a picked test ran and failed; no unpicked test failed" }]);
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.json.caughtPlanted, 1);
  assert.equal(r.json.caughtMain, 0);
  assert.match(r.stdout, /probe 900 fn 1 {2}pick 12 of 1439 {2}failed 1 {2}missed 0 {2}CAUGHT/);
  assert.match(r.stdout, /^READY$/m);
});

test("shadow-status: an ALL (trivial) probe or an uncaught one does not count", () => {
  const r = status([
    { ...base, kind: "css", all: "theme.css is @import-ed", trivial: true, caught: false, why: "an ALL pick (trivial)" },
    { ...base, seed: 2, failed: [], setupFailed: true, all: false, trivial: false, caught: false, why: "global setup failed: no test ran" },
  ]);
  assert.equal(r.code, 3, r.stdout);
  assert.equal(r.json.caughtPlanted, 0);
  assert.match(r.stdout, /pick ALL, trivial/);
  assert.match(r.stdout, /not counted: global setup failed/);
});

test("shadow-status: a miss on main resets the planted count too; only probes after the miss count", () => {
  const caught = { ...base, all: false, trivial: false, caught: true, why: "a picked test ran and failed; no unpicked test failed" };
  // Main run 105 missed. Probe 104 ran before it, probe 106 after it.
  const r = status([caught, { ...caught, seed: 2 }], { missAt: 105, probeIds: [104, 106] });
  assert.equal(r.code, 3, r.stdout);
  assert.equal(r.json.caughtPlanted, 1);
  assert.equal(r.json.lastMiss, "105");
  assert.match(r.stdout, /probe 104 fn 1 .* not counted: before the newest miss \(run 105\)/);
  assert.match(r.stdout, /probe 106 fn 2 .* CAUGHT/);
});
