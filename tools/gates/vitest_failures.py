#!/usr/bin/env python3
"""Names every failed test in a Vitest JSON report, with the first line of its error (G1).

    vitest_failures.py <vitest.json>
"""
import json
import sys


def failures(report):
    for f in report.get("testResults", []):
        path = f["name"].split("/app/", 1)[-1]
        failed = [a for a in f["assertionResults"] if a["status"] == "failed"]
        for a in failed:
            error = (a.get("failureMessages") or [""])[0].strip().split("\n")[0]
            yield f"FAILED {path} > {a['fullName']}\n       {error[:300]}"
        if f["status"] == "failed" and not failed:  # the file itself didn't load
            yield f"FAILED {path} (no test ran)\n       {(f.get('message') or '').strip()[:300]}"


if __name__ == "__main__":
    try:
        with open(sys.argv[1]) as report:
            print("\n".join(failures(json.load(report))) or "no failed test in the report: see the log above")
    except (OSError, ValueError) as err:
        print(f"no Vitest report to read: {err}")
