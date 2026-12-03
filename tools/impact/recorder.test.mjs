// Off means off (TEST-OPT B; the designer's condition 1): without PW_IMPACT=1, app/e2e/impact.ts
// hands specs Playwright's own `test` object, so no fixture, context hook, CDP session or listener
// can change a run. Each case loads the module in a fresh Node process (its mode is read on load).
// Run: node --test tools/impact/*.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const PW = new URL("../../app/node_modules/@playwright/test/index.mjs", import.meta.url).href;
const IMPACT = new URL("../../app/e2e/impact.ts", import.meta.url).href;
const probe = `
const pw = await import(${JSON.stringify(PW)});
const impact = await import(${JSON.stringify(IMPACT)});
console.log(JSON.stringify({ same: impact.test === pw.test, expect: impact.expect === pw.expect }));
`;

/** Loads impact.ts with `env` on top of a copy of this environment stripped of PW_IMPACT*. */
function load(env) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("PW_IMPACT")));
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", probe], {
    env: { ...clean, ...env },
    cwd: fileURLToPath(new URL("../../app", import.meta.url)),
    encoding: "utf8",
  });
  return JSON.parse(out.trim().split("\n").pop());
}

test("recorder off (no PW_IMPACT): test is Playwright's own test object", () => {
  assert.deepEqual(load({}), { same: true, expect: true });
});

test("recorder off unless PW_IMPACT is exactly 1 and a directory is given", () => {
  assert.deepEqual(load({ PW_IMPACT: "0", PW_IMPACT_DIR: tmpdir() }), { same: true, expect: true });
  assert.deepEqual(load({ PW_IMPACT: "1" }), { same: true, expect: true }, "no PW_IMPACT_DIR");
});

test("recorder on (PW_IMPACT=1 with a directory): test is the recording one", () => {
  const dir = mkdtempSync(join(tmpdir(), "impact-"));
  assert.deepEqual(load({ PW_IMPACT: "1", PW_IMPACT_DIR: dir }), { same: false, expect: true });
});
