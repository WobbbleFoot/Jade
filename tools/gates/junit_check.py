#!/usr/bin/env python3
"""Checks that a set of nextest tests ran and passed in an earlier JUnit report (CI-SPEED).

Usage: junit_check.py <junit.xml> <list.txt>
  junit.xml  nextest's JUnit output from G1 in the same `run.sh` invocation.
  list.txt   `cargo nextest list -E <filterset> --message-format oneline` output:
             one "<binary-id> <test name>" per line.

Prints the number of tests checked. Exits 1 when the list is empty, or when any listed test is
missing from the report, failed, errored or was skipped. Gates G2-G5 use it instead of re-running
tests G1 has just run (owner CI speed policy, ORCHESTRATION §12).
"""

import re
import sys
import xml.etree.ElementTree as ET

# ANSI colour codes, in case a listing was produced with colour on (CARGO_TERM_COLOR=always in CI).
ANSI = re.compile(r"\x1b\[[0-9;]*m")


def main() -> int:
    junit, listing = sys.argv[1], sys.argv[2]
    passed: set[tuple[str, str]] = set()
    bad: dict[tuple[str, str], str] = {}
    for case in ET.parse(junit).getroot().iter("testcase"):
        key = (case.get("classname", ""), case.get("name", ""))
        problem = next(
            (child.tag for child in case if child.tag in ("failure", "error", "skipped")), None
        )
        if problem:
            bad[key] = problem
        else:
            passed.add(key)
    wanted = []
    with open(listing, encoding="utf-8") as fh:
        for line in fh:
            line = ANSI.sub("", line).strip()
            if not line:
                continue
            binary, _, name = line.partition(" ")
            wanted.append((binary, name))
    if not wanted:
        print("no tests matched the filter: nothing to check")
        return 1
    missing = [w for w in wanted if w not in passed]
    for binary, name in missing[:20]:
        why = bad.get((binary, name), "not in G1's report")
        print(f"  {binary} {name}: {why}")
    if missing:
        print(f"{len(missing)} of {len(wanted)} tests did not pass in G1's run")
        return 1
    print(len(wanted))
    return 0


if __name__ == "__main__":
    sys.exit(main())
