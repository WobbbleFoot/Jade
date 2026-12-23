#!/usr/bin/env bash
# Self-test for tools/ci/apt-install.sh (CI-APT-RESILIENCE), with sudo, timeout, apt-get and sleep
# stubbed: a retry really leaves the slow runner mirror (GitHub's Ubuntu images list their mirrors
# in /etc/apt/apt-mirrors.txt and the sources only say mirror+file:, so editing the sources alone
# changed nothing on 2026-12-03, runs 47159985007 and 47168545721); a source that names the mirror
# directly is switched too; three failed attempts fail; APT_DEB_DIR becomes apt's download dir and
# is left readable for actions/cache; the package list is the one the setup always installed.
# Run: bash tools/gates/tests/apt_install.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../../ci/apt-install.sh"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT
BIN="$SCRATCH/bin"; mkdir -p "$BIN"
export STUB_LOG="$SCRATCH/calls.log" STUB_STATE="$SCRATCH/state"

cat >"$BIN/sudo" <<'EOF'
#!/usr/bin/env bash
exec "$@"
EOF
cat >"$BIN/timeout" <<'EOF'
#!/usr/bin/env bash
shift; exec "$@"
EOF
cat >"$BIN/sleep" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
# apt-get logs its arguments and the mirror list it would use; "install" fails until the
# STUB_INSTALL_OK_AT-th install call (0: never succeeds).
cat >"$BIN/apt-get" <<'EOF'
#!/usr/bin/env bash
mirror=$(grep -o '^[^[:space:]]*' "$APT_MIRRORS_FILE" | head -n 1)
echo "apt-get $* | mirror=$mirror" >>"$STUB_LOG"
case " $* " in
  *" install "*)
    n=$(( $(cat "$STUB_STATE" 2>/dev/null || echo 0) + 1 )); echo "$n" >"$STUB_STATE"
    [ "${STUB_INSTALL_OK_AT:-1}" != 0 ] && [ "$n" -ge "${STUB_INSTALL_OK_AT:-1}" ] || exit 100
    for a in "$@"; do case "$a" in Dir::Cache::Archives=*) d=${a#*=}; mkdir -p "$d/partial"; : >"$d/lock"; echo deb >"$d/x.deb" ;; esac; done ;;
esac
exit 0
EOF
chmod +x "$BIN"/*
export PATH="$BIN:$PATH"

fail() { echo "FAIL: $*" >&2; echo "--- calls:" >&2; cat "$STUB_LOG" >&2 2>/dev/null || true; exit 1; }
reset() {
  rm -f "$STUB_LOG" "$STUB_STATE"
  mkdir -p "$SCRATCH/etc"
  # The runner image's files, as configure-apt-sources.sh writes them (the log's 144-byte Mirrorlist).
  printf 'http://azure.archive.ubuntu.com/ubuntu/\tpriority:1\nhttps://archive.ubuntu.com/ubuntu/\tpriority:2\nhttps://security.ubuntu.com/ubuntu/\tpriority:3\n' >"$SCRATCH/etc/apt-mirrors.txt"
  printf 'Types: deb\nURIs: mirror+file:/etc/apt/apt-mirrors.txt\nSuites: resolute resolute-updates\nComponents: main universe\n' >"$SCRATCH/etc/ubuntu.sources"
  printf 'deb http://azure.archive.ubuntu.com/ubuntu resolute main\n' >"$SCRATCH/etc/direct.list"
  export APT_MIRRORS_FILE="$SCRATCH/etc/apt-mirrors.txt"
  export APT_SOURCES="$SCRATCH/etc/ubuntu.sources $SCRATCH/etc/direct.list"
}
installs() { grep -c ' install ' "$STUB_LOG" || true; }

# 1. A first attempt that fails: the second one fetches from archive.ubuntu.com, not the Azure mirror.
reset
STUB_INSTALL_OK_AT=2 bash "$SCRIPT" >"$SCRATCH/out" 2>&1 || fail "case 1: exit $? ($(cat "$SCRATCH/out"))"
[ "$(installs)" = 2 ] || fail "case 1: expected 2 install calls, got $(installs)"
first=$(grep ' install ' "$STUB_LOG" | sed -n 1p); second=$(grep ' install ' "$STUB_LOG" | sed -n 2p)
[[ "$first" == *"mirror=http://azure.archive.ubuntu.com/ubuntu/" ]] || fail "case 1: attempt 1 should use the runner mirror: $first"
[[ "$second" == *"mirror=http://archive.ubuntu.com/ubuntu/" ]] || fail "case 1: attempt 2 still uses the runner mirror: $second"
grep -q 'azure' "$APT_MIRRORS_FILE" && fail "case 1: mirror list still names azure: $(cat "$APT_MIRRORS_FILE")"
grep -q 'security.ubuntu.com' "$APT_MIRRORS_FILE" || fail "case 1: the security mirror was lost"
grep -qx 'deb http://archive.ubuntu.com/ubuntu resolute main' "$SCRATCH/etc/direct.list" || fail "case 1: a source naming the mirror directly was not switched"
grep -q 'mirror+file:/etc/apt/apt-mirrors.txt' "$SCRATCH/etc/ubuntu.sources" || fail "case 1: the mirror+file source was damaged"
grep -q 'apt-mirrors.txt' "$SCRATCH/out" || fail "case 1: the log should show the mirror list after the switch"

# 2. A first attempt that succeeds leaves the mirrors alone.
reset
STUB_INSTALL_OK_AT=1 bash "$SCRIPT" >"$SCRATCH/out" 2>&1 || fail "case 2: exit $?"
grep -q 'azure' "$APT_MIRRORS_FILE" || fail "case 2: mirror list changed without a retry"

# 3. Three failed attempts fail the step, each with a fresh update.
reset
if STUB_INSTALL_OK_AT=0 bash "$SCRIPT" >"$SCRATCH/out" 2>&1; then fail "case 3: three failures passed"; fi
[ "$(installs)" = 3 ] || fail "case 3: expected 3 install calls, got $(installs)"
[ "$(grep -c ' update' "$STUB_LOG")" = 3 ] || fail "case 3: expected 3 updates"

# 4. The package list is exactly what linux-setup always installed (CI-APT-RESILIENCE (c)).
reset
STUB_INSTALL_OK_AT=1 bash "$SCRIPT" >/dev/null 2>&1 || fail "case 4: exit $?"
want='install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf build-essential libssl-dev libxdo-dev |'
grep -qF -- "$want" "$STUB_LOG" || fail "case 4: package list changed: $(grep ' install ' "$STUB_LOG")"

# 5. APT_DEB_DIR: apt downloads there, and the dir is left without apt's lock and partial/ so
#    actions/cache can save it.
reset
deb="$SCRATCH/debs"
APT_DEB_DIR="$deb" STUB_INSTALL_OK_AT=1 bash "$SCRIPT" >"$SCRATCH/out" 2>&1 || fail "case 5: exit $? ($(cat "$SCRATCH/out"))"
grep ' install ' "$STUB_LOG" | grep -qF -- "-o Dir::Cache::Archives=$deb/" || fail "case 5: install did not use APT_DEB_DIR"
grep ' update' "$STUB_LOG" | grep -qF -- "Dir::Cache::Archives" && fail "case 5: update should not need the download dir"
[ -f "$deb/x.deb" ] || fail "case 5: downloaded .deb missing"

# 6. With an empty cache the user, not root, creates the download dir and its parents: a root-owned ~/.cache
#    stopped every later step that writes there (run 51409638343). sudo here only notes whether they existed.
reset
mkdir -p "$SCRATCH/bin6"; new="$SCRATCH/home/.cache/debs"
printf '#!/bin/sh\n[ "$1" = mkdir ] && { [ -d "%s" ] && echo user >>"%s" || echo root >>"%s"; }\nexec "%s" "$@"\n' \
  "$new" "$SCRATCH/who" "$SCRATCH/who" "$(command -v sudo)" >"$SCRATCH/bin6/sudo"; chmod +x "$SCRATCH/bin6/sudo"
PATH="$SCRATCH/bin6:$PATH" APT_DEB_DIR="$new" STUB_INSTALL_OK_AT=1 bash "$SCRIPT" >"$SCRATCH/out" 2>&1 || fail "case 6: exit $? ($(cat "$SCRATCH/out"))"
[ "$(cat "$SCRATCH/who")" = user ] || fail "case 6: sudo created the download dir's parents"
[ -e "$deb/partial" ] && fail "case 5: partial/ left in the cache dir"
[ -e "$deb/lock" ] && fail "case 5: lock left in the cache dir"

echo "apt_install self-test: PASS"
