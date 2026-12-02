"""Split the Playwright spec files into balanced CI shards (TEST-OPT A1).

Playwright's own --shard splits by test count. Our slow tests sit together (the a11y sweeps run
5-11 s each, the gallery checks well under 1 s), so one shard got 470 s of 660 s
(CI run 46932837223). This splits by file instead: longest first, each into the lightest shard
(LPT), using the per-file times in tools/ci/e2e-weights.json. A file with no weight yet counts
as the median. Every spec file goes to exactly one shard, whatever the weights say.

  e2e-shards.py <i> <n>                   files of shard i of n (1-based), one per line, relative
                                          to app/e2e, as `playwright test --test-list` lines
  e2e-shards.py --update <playwright.json>  rewrite the weights from a JSON report
"""

import json
import os
import statistics
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
E2E = os.path.join(ROOT, "app", "e2e")
WEIGHTS = os.path.join(ROOT, "tools", "ci", "e2e-weights.json")


def spec_files(e2e_dir=E2E):
    out = []
    for dirpath, dirnames, filenames in os.walk(e2e_dir):
        dirnames[:] = sorted(d for d in dirnames if d != "__screenshots__" and not d.startswith("."))
        for name in filenames:
            if name.endswith(".spec.ts"):
                out.append(os.path.relpath(os.path.join(dirpath, name), e2e_dir).replace(os.sep, "/"))
    return sorted(out)


def partition(files, weights, n):
    """LPT: heaviest first into the lightest shard; ties by name and shard index (deterministic)."""
    known = [w for f, w in weights.items() if f in files]
    default = statistics.median(known) if known else 1.0
    shards = [[0.0, []] for _ in range(n)]
    for f in sorted(files, key=lambda f: (-weights.get(f, default), f)):
        shard = min(range(n), key=lambda i: (shards[i][0], i))
        shards[shard][0] += weights.get(f, default)
        shards[shard][1].append(f)
    return [sorted(files_) for _, files_ in shards]


def weights_from_report(path):
    report = json.load(open(path))
    totals = {}

    def walk(suite):
        for child in suite.get("suites", []):
            walk(child)
        for spec in suite.get("specs", []):
            for test in spec.get("tests", []):
                for result in test.get("results", []):
                    totals[spec["file"]] = totals.get(spec["file"], 0.0) + result.get("duration", 0) / 1000

    for suite in report.get("suites", []):
        walk(suite)
    return {f: round(s, 1) for f, s in sorted(totals.items())}


def main(argv):
    if len(argv) == 3 and argv[1] == "--update":
        weights = weights_from_report(argv[2])
        with open(WEIGHTS, "w") as fh:
            json.dump(weights, fh, indent=2, sort_keys=True)
            fh.write("\n")
        print(f"e2e-shards: {len(weights)} files, {sum(weights.values()):.0f} s -> {WEIGHTS}")
        return 0
    if len(argv) != 3 or not argv[1].isdigit() or not argv[2].isdigit():
        print(__doc__, file=sys.stderr)
        return 2
    i, n = int(argv[1]), int(argv[2])
    if not 1 <= i <= n:
        print(f"e2e-shards: shard {i} is not in 1..{n}", file=sys.stderr)
        return 2
    weights = json.load(open(WEIGHTS)) if os.path.exists(WEIGHTS) else {}
    files = spec_files()
    if not files:
        print(f"e2e-shards: no spec files under {E2E}", file=sys.stderr)
        return 1
    for f in partition(files, weights, n)[i - 1]:
        print(f)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
