#!/usr/bin/env bash
# Self-test for `run_logged` (lib.sh): a failing command's output must be printed in full when
# short, and as the first failing test block plus the tail when long. Run: bash tools/gates/tests/run_logged.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT
export GATE_LOGDIR="$SCRATCH/logs"
# shellcheck source=../lib.sh
source "$HERE/../lib.sh"

check() { # description, haystack, needle, expect (yes|no)
  local found=no
  grep -qF -- "$3" <<<"$2" && found=yes
  [ "$found" = "$4" ] || { echo "FAIL: $1 (wanted '$3' present=$4)" >&2; exit 1; }
}

# Short log: everything is printed.
short() { for i in $(seq 1 10); do echo "line $i"; done; echo "panicked: short boom"; return 1; }
if out=$(run_logged t-short short 2>&1 >/dev/null); then echo "FAIL: short passed" >&2; exit 1; fi
check "short: full log header" "$out" "full log" yes
check "short: first line" "$out" "line 1" yes
check "short: panic" "$out" "panicked: short boom" yes

# Long log: the failing test block (well before the last 40 lines) and the tail are printed.
long() {
  for i in $(seq 1 100); do echo "noise $i"; done
  echo "        FAIL [   0.1s] pkg::test_that_fails"
  echo "--- STDERR: pkg::test_that_fails ---"
  echo "thread 'x' panicked at src/lib.rs:1: long boom"
  for i in $(seq 1 600); do echo "after $i"; done
  return 1
}
if out=$(run_logged t-long long 2>&1 >/dev/null); then echo "FAIL: long passed" >&2; exit 1; fi
check "long: first-failure header" "$out" "first failure + last 40" yes
check "long: FAIL line" "$out" "FAIL [   0.1s] pkg::test_that_fails" yes
check "long: panic message" "$out" "long boom" yes
check "long: tail marker" "$out" "---- tail ----" yes
check "long: last line" "$out" "after 600" yes
check "long: early noise skipped" "$out" "noise 1" no

# Long log without nextest markers (cargo deny: the error, then hundreds of tree lines): the error
# line itself must still be printed (TEST-OPT: a yanked-crate error was lost this way in CI).
deny_like() {
  for i in $(seq 1 50); do echo "fetching $i"; done
  echo "error[yanked]: detected yanked crate (try \`cargo update -p pin-project-lite\`)"
  echo "  ┌─ Cargo.lock:300:1"
  for i in $(seq 1 600); do echo "      ├── tree line $i"; done
  echo "advisories FAILED, bans ok, licenses ok, sources ok"
  return 1
}
if out=$(run_logged t-deny deny_like 2>&1 >/dev/null); then echo "FAIL: deny_like passed" >&2; exit 1; fi
check "no markers: first-errors header" "$out" "first errors + last 40" yes
check "no markers: the error line" "$out" "error[yanked]: detected yanked crate" yes
check "no markers: its context" "$out" "Cargo.lock:300:1" yes
check "no markers: last line" "$out" "advisories FAILED" yes
check "no markers: early noise skipped" "$out" "fetching 1" no

# Success prints nothing.
ok() { echo hidden; }
[ -z "$(run_logged t-ok ok 2>&1)" ] || { echo "FAIL: success printed output" >&2; exit 1; }
echo "run_logged self-test PASS"
