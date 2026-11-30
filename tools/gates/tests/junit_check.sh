#!/usr/bin/env bash
# Self-test for junit_check.py (CI-SPEED): a gate that reuses G1's JUnit must fail when a tagged
# test is missing, failed or skipped, or when the filter matched nothing; and pass when all passed.
# Run: bash tools/gates/tests/junit_check.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT
CHECK=(python3 -I "$HERE/../junit_check.py")

cat >"$SCRATCH/junit.xml" <<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="nextest-run" tests="4" failures="1" errors="0" skipped="1">
  <testsuite name="athena-core" tests="2">
    <testcase name="storage::data_safety::ok_one" classname="athena-core"/>
    <testcase name="storage::data_safety::broken" classname="athena-core"><failure message="boom"/></testcase>
  </testsuite>
  <testsuite name="athena-core::data_safety_kill" tests="2">
    <testcase name="data_safety_kill_ok" classname="athena-core::data_safety_kill"/>
    <testcase name="data_safety_kill_skipped" classname="athena-core::data_safety_kill"><skipped/></testcase>
  </testsuite>
</testsuites>
XML

expect() { # description, expected exit (0|1), list contents
  printf '%s' "$3" >"$SCRATCH/list.txt"
  local rc=0 out
  out=$("${CHECK[@]}" "$SCRATCH/junit.xml" "$SCRATCH/list.txt") || rc=$?
  [ "$rc" -eq "$2" ] || { echo "FAIL: $1 (exit $rc, wanted $2): $out" >&2; exit 1; }
}

expect "all listed tests passed" 0 $'athena-core storage::data_safety::ok_one\nathena-core::data_safety_kill data_safety_kill_ok\n'
expect "a listed test failed" 1 $'athena-core storage::data_safety::ok_one\nathena-core storage::data_safety::broken\n'
expect "a listed test was skipped" 1 $'athena-core::data_safety_kill data_safety_kill_skipped\n'
expect "a listed test is not in the report" 1 $'athena-core storage::data_safety::never_ran\n'
expect "the filter matched nothing" 1 ''
expect "same name, other binary, does not count" 1 $'athena-app storage::data_safety::ok_one\n'
# CI sets CARGO_TERM_COLOR=always: a coloured listing must still match (PR #9's first run failed on this).
expect "a coloured listing still matches" 0 $'\e[35;1mathena-core\e[0m \e[34;1mstorage::data_safety::ok_one\e[0m\n'
echo "junit_check self-test: PASS"
