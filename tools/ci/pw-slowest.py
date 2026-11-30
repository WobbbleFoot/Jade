"""Prints the slowest Playwright tests and the gallery ready times from G1's JSON report (CI-PW-TIMES,
R33). Usage: pw-slowest.py <playwright.json> [count]. Master-owned; read-only, never fails the job."""

import json
import sys

report = json.load(open(sys.argv[1]))
count = int(sys.argv[2]) if len(sys.argv) > 2 else 15
runs, ready = [], []


def walk(suite, file=None):
    file = suite.get("file") or file
    for spec in suite.get("specs", []):
        for test in spec.get("tests", []):
            project = test.get("projectName", "")
            for result in test.get("results", []):
                name = f"{spec.get('file') or file} › {spec.get('title')} [{project}]"
                runs.append((result.get("duration", 0) / 1000, result.get("status"), name))
                # openSection records each fresh-page wait for [data-gallery-ready] (WARMUP-SCREENS).
                for a in test.get("annotations", []) + result.get("annotations", []):
                    if a.get("type") == "gallery-ready-ms":
                        try:
                            ready.append((float(a.get("description", "")) / 1000, name))
                        except ValueError:
                            pass
    for child in suite.get("suites", []):
        walk(child, file)


for suite in report.get("suites", []):
    walk(suite)
stats = report.get("stats", {})
print(
    f"Playwright: wall {stats.get('duration', 0) / 1000:.0f} s, expected {stats.get('expected')}, "
    f"unexpected {stats.get('unexpected')}, flaky {stats.get('flaky')}, skipped {stats.get('skipped')}"
)
print(f"Slowest {count} test runs:")
for seconds, status, name in sorted(runs, reverse=True)[:count]:
    print(f"  {seconds:6.1f} s  {status:<8} {name}")
if ready:
    ready.sort(reverse=True)
    print(
        f"Fresh-page gallery ready (R33; the wait is 5 s): {len(ready)} loads, "
        f"max {ready[0][0]:.2f} s, median {ready[len(ready) // 2][0]:.2f} s"
    )
    for seconds, name in ready[:5]:
        print(f"  {seconds:5.2f} s  {name}")
else:
    print("Fresh-page gallery ready: no gallery-ready-ms annotations in this report")
