#!/usr/bin/env bash
# Self-test for `run_without_gh` (lib.sh, IMPACT-TESTS-NO-GH): the command must see no gh login
# (empty GH_CONFIG_DIR, every gh token variable empty) and an empty XDG_CACHE_HOME, as on CI,
# where G0 has no gh auth (red main, run 47473518746). PATH is kept, so a test's own gh stub
# still wins. The exit code passes through and the temp dir is removed.
# Run: bash tools/gates/tests/no_gh.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT
export GATE_LOGDIR="$SCRATCH/logs"
# shellcheck source=../lib.sh
source "$HERE/../lib.sh"

fail() { echo "FAIL: $*" >&2; exit 1; }

# A fake gh: "logged in" when any token is set or the config dir has hosts.yml, as real gh does.
mkdir -p "$SCRATCH/bin" "$SCRATCH/gh" "$SCRATCH/cache/jade-impact"
cat >"$SCRATCH/bin/gh" <<'GH'
#!/usr/bin/env bash
dir="${GH_CONFIG_DIR:-$HOME/.config/gh}"
if [ -n "${GH_TOKEN:-}${GITHUB_TOKEN:-}${GH_ENTERPRISE_TOKEN:-}${GITHUB_ENTERPRISE_TOKEN:-}" ] || [ -f "$dir/hosts.yml" ]; then
  echo "logged in"; exit 0
fi
echo "not logged in" >&2; exit 4
GH
chmod +x "$SCRATCH/bin/gh"
: >"$SCRATCH/gh/hosts.yml"
echo '{"ready":true}' >"$SCRATCH/cache/jade-impact/status.json"
export PATH="$SCRATCH/bin:$PATH"

# The outer environment is logged in, every way gh accepts.
for v in GH_TOKEN GITHUB_TOKEN GH_ENTERPRISE_TOKEN GITHUB_ENTERPRISE_TOKEN; do
  export GH_CONFIG_DIR="$SCRATCH/gh" XDG_CACHE_HOME="$SCRATCH/cache"
  export "$v=secret"
  gh auth status >/dev/null || fail "fixture: outer env with $v should be logged in"
  if run_without_gh gh auth status >/dev/null 2>&1; then fail "gh still logged in through $v"; fi
  unset "$v"
done
# Logged in through the config dir only.
gh auth status >/dev/null || fail "fixture: outer config dir should be logged in"
if run_without_gh gh auth status >/dev/null 2>&1; then fail "gh still logged in through GH_CONFIG_DIR"; fi

# A cached READY verdict outside must not be visible inside; the inner cache is empty.
# shellcheck disable=SC2016 # expanded by the inner shell
inner=$(run_without_gh bash -c 'ls -A "$XDG_CACHE_HOME"; echo "cache=$XDG_CACHE_HOME"')
case "$inner" in
  *jade-impact*) fail "outer impact cache visible inside: $inner" ;;
esac
cache_dir="${inner##*cache=}"
[ "$cache_dir" != "$SCRATCH/cache" ] || fail "XDG_CACHE_HOME not replaced"
[ ! -e "$cache_dir" ] || fail "temp dir left behind: $cache_dir"

# PATH is kept (tests' own gh stubs), and the exit code passes through.
[ "$(run_without_gh command -v gh)" = "$SCRATCH/bin/gh" ] || fail "PATH changed"
set +e; run_without_gh bash -c 'exit 7'; rc=$?; set -e
[ "$rc" -eq 7 ] || fail "exit code $rc, wanted 7"
run_without_gh true || fail "true failed"

echo "no_gh: ok"
