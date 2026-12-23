#!/usr/bin/env bash
# Self-test of tools/ci/playwright-deps.sh: a hanging download is ended with its children, the next attempt uses
# the other mirror, and three failures fail the step. sudo and dpkg are stubs.
set -euo pipefail
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)
S=$(mktemp -d); trap 'rm -rf "$S"' EXIT; mkdir "$S/bin"
fail() { echo "FAIL: $1" >&2; exit 1; }
printf '#!/bin/sh\nexec "$@"\n' >"$S/bin/sudo"; printf '#!/bin/sh\nexit 0\n' >"$S/bin/dpkg"
# The first run hangs in a child, as apt does; later runs work.
cat >"$S/bin/deps" <<'EOF'
#!/bin/sh
echo run >>"$STUB_LOG"
if [ -n "${ALWAYS_FAIL:-}" ]; then exit 1; fi
if [ "$(wc -l <"$STUB_LOG")" -eq 1 ]; then sleep 341.5; fi
EOF
chmod +x "$S"/bin/*
export PATH="$S/bin:$PATH" STUB_LOG="$S/log" APT_MIRRORS_FILE="$S/mirrors" APT_SOURCES="$S/none" PW_DEPS_CMD=deps PW_DEPS_LIMIT=1
echo 'http://azure.archive.ubuntu.com/ubuntu/' >"$S/mirrors"; : >"$S/log"
bash "$ROOT/tools/ci/playwright-deps.sh" >"$S/out" 2>&1 || fail "a second attempt that works must pass: $(cat "$S/out")"
[ "$(wc -l <"$S/log")" -eq 2 ] || fail "expected two attempts"
grep -qx 'http://archive.ubuntu.com/ubuntu/' "$S/mirrors" || fail "the mirror was not switched: $(cat "$S/mirrors")"
! pgrep -f 'sleep 341.5' >/dev/null || fail "the hanging child survived the time limit"
: >"$S/log"
if ALWAYS_FAIL=1 bash "$ROOT/tools/ci/playwright-deps.sh" >"$S/out" 2>&1; then fail "three failures must fail"; fi
[ "$(wc -l <"$S/log")" -eq 3 ] || fail "expected three attempts"
echo "playwright_deps self-test: ok"
