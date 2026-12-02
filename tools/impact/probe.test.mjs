// Tests for tools/impact/probe.mjs (TEST-OPT B). Run: node --test tools/impact/*.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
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
});
