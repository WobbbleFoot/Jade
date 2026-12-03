#!/usr/bin/env bash
# Self-test for CI's lane fan-out (TEST-OPT A1; TEST-OPT-1ab-FOLLOW round 2): every lane job starts
# on the same lib.sh question its G1 block asks. If a job starts when G1 would skip, the lane
# writes no report (an e2e shard leaves no blob or .empty marker, and its upload fails), so
# `linux (gates)` turns red for a change that has nothing to test. If a job is skipped when G1
# would run, the tests never run.
# It checks: the plan job's outputs and the lib.sh function behind each; each lane job's `if:`;
# G1's condition for each lane; and it runs the `linux (gates)` aggregator's own Python on
# synthetic results, so a skipped lane is accepted exactly when its plan output is false.
# Run: bash tools/gates/tests/ci_fanout.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE" && git rev-parse --show-toplevel)"

python3 -I - "$ROOT/.github/workflows/ci.yml" "$ROOT/tools/gates/g01-tests.sh" <<'PY'
import json, os, re, subprocess, sys, textwrap

# Plain text, no YAML library (CI's runner image may lack one): a job is a two-space-indented
# key under `jobs:`, up to the next one.
ci_path, g01_path = sys.argv[1], sys.argv[2]
text = open(ci_path).read()
jobs_text = text[text.index("\njobs:\n"):]
jobs = dict(re.findall(r"^  ([A-Za-z0-9_-]+):\n(.*?)(?=^  [A-Za-z0-9_-]+:\n|\Z)", jobs_text, re.M | re.S))
g01 = open(g01_path).read()


def fail(msg):
    sys.exit(f"FAIL: {msg}")


# 1. Plan outputs -> the lib.sh function each one asks.
plan = jobs["plan"]
asks = dict(re.findall(r"^\s*(\w+)=\$\(ask (\w+)\)", plan, re.M))
for out in ("app", "vitest"):
    if out not in asks:
        fail(f"plan step 'lanes' does not set {out}=$(ask ...)")
    if not re.search(rf"^      {out}: \$\{{\{{ steps\.lanes\.outputs\.{out} \}}\}}$", plan, re.M):
        fail(f"plan job does not export output {out}")
    if not re.search(rf'echo "{out}=\${out}"', plan):
        fail(f"plan step 'lanes' does not write {out} to GITHUB_OUTPUT")
expected_fn = {"app": "app_changed", "vitest": "app_tests_changed"}
for out, fn in expected_fn.items():
    if asks[out] != fn:
        fail(f"plan output {out} asks {asks[out]}, expected {fn}")


# 2. Each lane job: which plan output starts it, and which GATES_LANE it runs.
def job_output(name):
    m = re.search(r"^    if: (.*)$", jobs[name], re.M)
    cond = m.group(1) if m else ""
    found = re.findall(r"needs\.plan\.outputs\.(\w+) == 'true'", cond)
    if len(found) != 1:
        fail(f"job {name}: expected one needs.plan.outputs.X == 'true' in if:, got {cond!r}")
    return found[0]


def job_lane(name):
    m = re.search(r"^\s+GATES_LANE: ([\w-]+)$", jobs[name], re.M)
    if not m:
        fail(f"job {name} sets no GATES_LANE")
    return m.group(1)


# 3. G1's condition for each lane, as a lib.sh function name.
def g1_function(lane):
    if lane == "e2e-report":
        m = re.search(r'"\$\{GATES_LANE:-\}" = e2e-report \]\s*&&\s*\{\s*\$every\s*\|\|\s*(\w+);', g01)
    else:
        m = re.search(rf"in_lane {re.escape(lane)}\s*&&\s*\{{\s*\$every\s*\|\|\s*(\w+);", g01)
    if not m:
        fail(f"g01-tests.sh: no G1 condition found for lane {lane}")
    return m.group(1)


for job in ("app", "e2e", "e2e-report"):
    out, lane = job_output(job), job_lane(job)
    fn_job, fn_g1 = asks[out], g1_function(lane)
    if fn_job != fn_g1:
        fail(f"job {job} starts on {out} ({fn_job}) but G1's {lane} lane checks {fn_g1}")
    print(f"  {job:10} starts on {out} = {fn_job}; G1 {lane} checks {fn_g1}")
if job_output("app") != "vitest":
    fail("the app job must start on plan output vitest (a src-tauri file a Vitest test reads)")


# 4. The aggregator, run on synthetic results.
agg = next(j for j in jobs.values() if re.search(r"^    name: linux \(gates\)$", j, re.M))
step = agg[agg.index("- name: Every lane passed"):]
script = textwrap.dedent(re.search(r"<<'PY'\n(.*?)\n\s*PY\n", step, re.S).group(1))
for key, out in (("APP", "app"), ("VITEST", "vitest")):
    if not re.search(rf"^\s+{key}: \$\{{\{{ needs\.plan\.outputs\.{out} \}}\}}$", step, re.M):
        fail(f"aggregator env {key} is not needs.plan.outputs.{out}")


def aggregate(app, vitest, results):
    needs = {j: {"result": r} for j, r in results.items()}
    env = {"NEEDS": json.dumps(needs), "APP": app, "VITEST": vitest, "PATH": os.environ["PATH"]}
    return subprocess.run([sys.executable, "-I", "-c", script], env=env, capture_output=True).returncode == 0


base = {"plan": "success", "rust-lint": "success", "linux": "success", "policy": "success"}
cases = [
    ("UI change: everything ran", "true", "true", {"app": "success", "e2e": "success", "e2e-report": "success"}, True),
    ("src-tauri Vitest input: app ran, e2e skipped", "false", "true", {"app": "success", "e2e": "skipped", "e2e-report": "skipped"}, True),
    ("src-tauri Vitest input: app skipped", "false", "true", {"app": "skipped", "e2e": "skipped", "e2e-report": "skipped"}, False),
    ("Rust only: all three skipped", "false", "false", {"app": "skipped", "e2e": "skipped", "e2e-report": "skipped"}, True),
    ("UI change: e2e skipped", "true", "true", {"app": "success", "e2e": "skipped", "e2e-report": "skipped"}, False),
    ("UI change: app skipped", "true", "true", {"app": "skipped", "e2e": "success", "e2e-report": "success"}, False),
    ("a failed lane", "false", "false", {"app": "skipped", "e2e": "skipped", "e2e-report": "skipped", "linux": "failure"}, False),
]
for desc, app, vitest, res, want in cases:
    got = aggregate(app, vitest, {**base, **res})
    if got != want:
        fail(f"aggregator, {desc}: {'passed' if got else 'failed'}, expected {'pass' if want else 'fail'}")
print("ci_fanout self-test: ok")
PY
