import assert from "node:assert/strict";
import { test } from "node:test";
import { exitCode, judge, objections, percentile, ROWS, table } from "./budgets.mjs";

const quiet = { loadAtStart: 0.4, steps: { start: { foreign: 0.1 } }, onBattery: false, full: true, builtFrom: "a", head: "a" };

test("percentiles are nearest-rank, whatever the order", () => {
  const values = [5, 1, 4, 2, 3];
  assert.deepEqual([50, 95, 100].map((p) => percentile(values, p)), [3, 5, 5]);
});

test("a budget is judged by its own measure, and the limit itself passes", () => {
  const values = [10, 10, 10, 10, 60];
  assert.equal(judge({ limit: 50, by: "median" }, values).result, "PASS");
  assert.equal(judge({ limit: 50, by: "worst" }, values).result, "MISS");
  assert.equal(judge({ limit: 60, by: "worst" }, values).result, "PASS");
  assert.equal(judge({ limit: null, by: "worst" }, values).result, "-");
});

test("what was not measured is never a pass", () => {
  const row = judge(ROWS.undo, undefined);
  assert.equal(row.result, "NOT MEASURED");
  assert.equal(judge(ROWS.undo, []).result, "NOT MEASURED");
  assert.equal(exitCode([row], []), 1);
  assert.match(table([row]), /NOT MEASURED/);
});

test("a busy machine, a battery, another build or a small collection make a run invalid", () => {
  assert.deepEqual(objections(quiet), []);
  for (const change of [
    { loadAtStart: 3 },
    { steps: { start: { foreign: 0.1 }, study: { foreign: 0.9 } } },
    { onBattery: true },
    { full: false },
    { builtFrom: "" },
    { builtFrom: "b" },
  ])
    assert.equal(objections({ ...quiet, ...change }).length, 1, JSON.stringify(change));
  const pass = [judge(ROWS.decksTree, [1])];
  assert.equal(exitCode(pass, []), 0);
  assert.equal(exitCode(pass, ["busy"]), 3);
  assert.equal(exitCode([judge(ROWS.decksTree, [1000])], []), 1);
});
