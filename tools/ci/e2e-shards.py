"""Split the Playwright test files into balanced CI shards (TEST-OPT A1).

Playwright's own --shard splits by test count. Our slow tests sit together (the a11y sweeps run
5-11 s each, the gallery checks well under 1 s), so one shard got 470 s of 660 s
(CI run 46932837223). This splits by file instead: longest first, each into the lightest shard
(LPT), using the per-file times in tools/ci/e2e-weights.json. A file with no weight yet counts
as the median. The files are the ones Playwright itself lists (`playwright test --list
--reporter=json`), whatever their name pattern; every one goes to exactly one shard.

  e2e-shards.py --list <list.json> <i> <n>   files of shard i of n (1-based), one per line,
                                             relative to app/e2e, as `--test-list` lines; nothing
                                             when there are fewer files than shards
  e2e-shards.py --compare <list.json> <report.json>
                                             exit 1 (and print the difference) unless the report
                                             has exactly the listed files
  e2e-shards.py --update <playwright.json>   merge that report's per-file times into the weights
                                             (files it didn't run keep theirs; deleted files
                                             lose theirs)
"""

import json
import os
import statistics
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
WEIGHTS = os.path.join(ROOT, "tools", "ci", "e2e-weights.json")


def report_files(path):
    """Files with at least one test in a Playwright JSON report or --list output."""
    report = json.load(open(path))
    files = set()

    def walk(suite):
        for child in suite.get("suites", []):
            walk(child)
        for spec in suite.get("specs", []):
            if spec.get("tests"):
                files.add(spec["file"])

    for suite in report.get("suites", []):
        walk(suite)
    return sorted(files)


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
        weights = json.load(open(WEIGHTS)) if os.path.exists(WEIGHTS) else {}
        fresh = weights_from_report(argv[2])
        weights.update(fresh)
        # Files that are gone keep no weight (they would only skew the median for new ones).
        e2e = os.path.join(ROOT, "app", "e2e")
        weights = {f: w for f, w in weights.items() if os.path.exists(os.path.join(e2e, f))}
        with open(WEIGHTS, "w") as fh:
            json.dump(weights, fh, indent=2, sort_keys=True)
            fh.write("\n")
        print(f"e2e-shards: {len(fresh)} files updated, {len(weights)} in all, {sum(weights.values()):.0f} s -> {WEIGHTS}")
        return 0
    if len(argv) == 4 and argv[1] == "--compare":
        listed, ran = set(report_files(argv[2])), set(report_files(argv[3]))
        for f in sorted(listed - ran):
            print(f"not run: {f}")
        for f in sorted(ran - listed):
            print(f"not listed: {f}")
        if not listed:
            print("playwright --list found no test files")
        return 0 if listed and listed == ran else 1
    if len(argv) != 5 or argv[1] != "--list" or not argv[3].isdigit() or not argv[4].isdigit():
        print(__doc__, file=sys.stderr)
        return 2
    i, n = int(argv[3]), int(argv[4])
    if not 1 <= i <= n:
        print(f"e2e-shards: shard {i} is not in 1..{n}", file=sys.stderr)
        return 2
    weights = json.load(open(WEIGHTS)) if os.path.exists(WEIGHTS) else {}
    files = report_files(argv[2])
    if not files:
        print(f"e2e-shards: playwright --list found no test files ({argv[2]})", file=sys.stderr)
        return 1
    for f in partition(files, weights, n)[i - 1]:
        print(f)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
