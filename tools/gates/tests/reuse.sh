#!/usr/bin/env bash
# Self-test for quick-level result reuse (TEST-OPT C, lib.sh stamp_begin/stamp_pass): a recorded
# pass is reused only for exactly the same working tree content (tracked, untracked, deleted and
# mode changes, gate scripts included; a commit in between doesn't matter), toolchain, ignored
# cargo config and app/.env* files, environment and command; never at merge level or with
# GATES_NO_REUSE=1; and never recorded when the tree changed while the check ran. Ignored build
# output must not matter.
# Run: bash tools/gates/tests/reuse.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LIB="$HERE/../lib.sh"
SCRATCH="$(mktemp -d)"
trap 'chmod -R u+rw "$SCRATCH" 2>/dev/null; rm -rf "$SCRATCH"' EXIT
REPO="$SCRATCH/repo"; LOGS="$SCRATCH/logs"; BIN="$SCRATCH/bin"
mkdir -p "$REPO" "$BIN"

# Toolchain stubs: versions come from files, so a test can "upgrade" one.
echo "rustc 1.100.0 (stub)" >"$SCRATCH/rustc.v"
cat >"$BIN/rustc" <<EOF
#!/usr/bin/env bash
cat "$SCRATCH/rustc.v"
EOF
printf '#!/usr/bin/env bash\necho "cargo-stub $*"\n' >"$BIN/cargo"
printf '#!/usr/bin/env bash\necho v24-stub\n' >"$BIN/node"
printf '#!/usr/bin/env bash\necho 10-stub\n' >"$BIN/pnpm"
chmod +x "$BIN"/*
export PATH="$BIN:$PATH"
# The test's own environment must not leak in: CI sets CARGO_TERM_COLOR, agents may set others.
unset GATES_NO_REUSE JADE_HEAVY_CASES
export CARGO_HOME="$SCRATCH/cargo-home"

git -C "$REPO" init -q
mkdir -p "$REPO/src" "$REPO/tools/gates"
echo one >"$REPO/src/a.txt"
echo gate >"$REPO/tools/gates/g.sh"
mkdir -p "$REPO/app"
printf 'target/\n.cargo/\n*.local\n' >"$REPO/.gitignore"
git -C "$REPO" add -A
git -C "$REPO" -c user.name=t -c user.email=t@example.invalid commit -q -m base

# probe [arg]: "hit" if a pass is recorded for step "unit" with this arg, else "miss" (fresh process).
probe() {
  (cd "$REPO" && GATE_LEVEL="${LVL:-quick}" GATE_LOGDIR="$LOGS" bash -c \
    'source "$1"; if stamp_begin unit "$2" 2>/dev/null; then echo hit; else echo miss; fi' _ "$LIB" "${1:-a}")
}
# record [arg]: runs stamp_begin + stamp_pass (a passing check) for step "unit".
record() {
  (cd "$REPO" && GATE_LEVEL="${LVL:-quick}" GATE_LOGDIR="$LOGS" bash -c \
    'source "$1"; stamp_begin unit "$2" 2>/dev/null || stamp_pass note' _ "$LIB" "${1:-a}")
}
expect() { # description, expected, actual
  [ "$2" = "$3" ] || { echo "FAIL: $1: wanted $2, got $3" >&2; exit 1; }
}

expect "nothing recorded yet" miss "$(probe)"
record
expect "same tree, same inputs" hit "$(probe)"
expect "other arguments" miss "$(probe b)"

echo two >"$REPO/src/a.txt"
expect "tracked file modified" miss "$(probe)"
git -C "$REPO" add src/a.txt
expect "modification staged" miss "$(probe)"
git -C "$REPO" checkout -q HEAD -- src/a.txt
expect "modification undone (content-addressed)" hit "$(probe)"

echo new >"$REPO/src/new.txt"
expect "untracked file added" miss "$(probe)"
rm "$REPO/src/new.txt"
expect "untracked file removed" hit "$(probe)"

rm "$REPO/src/a.txt"
expect "tracked file deleted" miss "$(probe)"
git -C "$REPO" checkout -q -- src/a.txt
expect "deleted file restored" hit "$(probe)"

chmod +x "$REPO/src/a.txt"
expect "executable bit changed" miss "$(probe)"
chmod -x "$REPO/src/a.txt"
expect "executable bit restored" hit "$(probe)"

echo edited >>"$REPO/tools/gates/g.sh"
expect "gate script changed" miss "$(probe)"
git -C "$REPO" checkout -q -- tools/gates/g.sh

mkdir -p "$REPO/target/debug" && echo build >"$REPO/target/debug/out"
expect "ignored build output does not matter" hit "$(probe)"

mkdir -p "$REPO/.cargo" && echo '[build]' >"$REPO/.cargo/config.toml"
expect "ignored cargo config added" miss "$(probe)"
record
echo 'jobs = 2' >>"$REPO/.cargo/config.toml"
expect "ignored cargo config changed" miss "$(probe)"
rm -r "$REPO/.cargo"
expect "cargo config gone again" hit "$(probe)"

echo "rustc 1.101.0 (stub)" >"$SCRATCH/rustc.v"
expect "toolchain upgraded" miss "$(probe)"
echo "rustc 1.100.0 (stub)" >"$SCRATCH/rustc.v"

expect "heavy cases switched on" miss "$(JADE_HEAVY_CASES=full probe)"
# Variables that change what a test run does (master review R1.5).
for v in NEXTEST_PROFILE=ci VITEST_POOL=threads TZ=Asia/Tokyo LANG=de_DE.UTF-8 LANGUAGE=de LC_ALL=C CC=clang CC_x86_64_unknown_linux_gnu=clang CFLAGS=-O3 CXX=clang++ CXXFLAGS=-O3; do
  expect "environment $v" miss "$(export "$v"; probe)"
done
# Ignored env files Vite and Vitest load (R1.5): added, changed, removed.
echo "VITE_FLAG=1" >"$REPO/app/.env.local"
expect "app/.env.local added" miss "$(probe)"
record
expect "app/.env.local recorded" hit "$(probe)"
echo "VITE_FLAG=2" >"$REPO/app/.env.local"
expect "app/.env.local changed" miss "$(probe)"
rm "$REPO/app/.env.local"
expect "app/.env.local gone again" hit "$(probe)"
# The key is the command itself (R1.6): a weaker command never stands in for a stronger one.
expect "same step, other flags" miss "$(probe "a --weak")"
expect "a random Playwright port does not matter" hit "$(PW_PORT=4711 probe)"
expect "GATES_NO_REUSE=1 runs again" miss "$(GATES_NO_REUSE=1 probe)"
expect "merge level never reuses" miss "$(LVL=merge probe)"
expect "checkpoint level never reuses" miss "$(LVL=checkpoint probe)"

before=$(find "$LOGS/stamps" -type f | wc -l)
LVL=merge record c
expect "merge level records nothing" "$before" "$(find "$LOGS/stamps" -type f | wc -l)"

# The tree changes while the check runs: the pass is not recorded, even after the tree goes back.
(cd "$REPO" && GATE_LEVEL=quick GATE_LOGDIR="$LOGS" bash -c \
  'source "$1"; stamp_begin unit d 2>/dev/null || { echo racing >"src/race.txt"; stamp_pass note; }' _ "$LIB")
rm "$REPO/src/race.txt"
expect "tree changed during the check" miss "$(probe d)"

# An unreadable file makes the tree unhashable: no reuse, no crash (fails closed).
echo secret >"$REPO/src/locked.txt" && chmod 000 "$REPO/src/locked.txt"
if [ -r "$REPO/src/locked.txt" ]; then
  echo "reuse self-test: (unreadable-file case skipped: running as root)"
else
  expect "unhashable tree" miss "$(probe)"
fi
chmod 644 "$REPO/src/locked.txt" && rm "$REPO/src/locked.txt"
expect "back to the recorded tree" hit "$(probe)"

# A commit in between keeps the key (R1.7): check-fast before a commit, the quick gate after it.
# Racy git (TEST-OPT-1c-SETUP): a same-size edit with the same mtime as the committed version, and
# the real index no newer than both. Git trusts a file's stat data when it is older than the index;
# the throwaway index copy must keep the real index's mtime (cp -p), or the edit passes as
# unchanged. Times are pinned (touch -d), ctime is left out (core.trustctime), so no timing luck.
# `touch -d @<epoch>` is GNU coreutils: Linux CI and the dev machines have it (BSD touch does not).
git -C "$REPO" config core.trustctime false
T=$(( $(date +%s) - 100 ))
echo four >"$REPO/src/a.txt"
touch -d "@$T" "$REPO/src/a.txt"
record
git -C "$REPO" -c user.name=t -c user.email=t@example.invalid commit -q -am "after check-fast"
expect "same content, now committed" hit "$(probe)"
echo five >"$REPO/src/a.txt"
touch -d "@$T" "$REPO/src/a.txt" "$(git -C "$REPO" rev-parse --path-format=absolute --git-path index)"
expect "content differs from the commit" miss "$(probe)"
git -C "$REPO" checkout -q HEAD -- src/a.txt

# The real index is never written (identity built in a throwaway index).
idx="$(cd "$REPO" && realpath "$(git rev-parse --git-path index)")"
sum=$(sha256sum <"$idx")
echo three >"$REPO/src/a.txt" && probe >/dev/null
expect "index untouched" "$sum" "$(sha256sum <"$idx")"
echo "reuse self-test: ok"
