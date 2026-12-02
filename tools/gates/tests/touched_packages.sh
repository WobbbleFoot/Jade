#!/usr/bin/env bash
# Self-test for quick-level crate selection (TEST-OPT D, lib.sh touched_packages + rdeps.py): the
# touched crates plus every crate that depends on them (normal, dev, transitive), "--workspace"
# when that is all of them, when a workspace-wide file changed, when no path is in a crate, or
# when cargo metadata fails (fails closed); files outside a crate that its tests read select it.
# Uses a scratch workspace, then checks stable facts about the real one.
# Run: bash tools/gates/tests/touched_packages.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LIB="$HERE/../lib.sh"
REAL="$(cd "$HERE" && git rev-parse --show-toplevel)"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT
WS="$SCRATCH/ws"

# a <- b <- e (normal), a <- c (dev only), d alone; "ab" is a directory name that only shares a prefix.
crate() { # name, extra [dependencies]/[dev-dependencies] lines
  mkdir -p "$WS/crates/$1/src" && : >"$WS/crates/$1/src/lib.rs"
  printf '[package]\nname = "%s"\nversion = "0.1.0"\nedition = "2021"\n%b' "$1" "${2:-}" >"$WS/crates/$1/Cargo.toml"
}
mkdir -p "$WS/crates/ab" "$WS/docs"
printf '[workspace]\nresolver = "2"\nmembers = ["crates/a", "crates/b", "crates/c", "crates/d", "crates/e"]\n' >"$WS/Cargo.toml"
crate a
crate b '[dependencies]\na = { path = "../a" }\n'
crate c '[dev-dependencies]\na = { path = "../a" }\n'
crate d
crate e '[dependencies]\nb = { path = "../b" }\n'
git -C "$WS" init -q

sel() { # paths -> touched_packages output, run from the given root
  local root="$1"; shift
  (cd "$root" && GATE_LEVEL=quick GATE_PATHS="$*" GATE_LOGDIR="$SCRATCH/logs" bash -c 'source "$1"; touched_packages' _ "$LIB" | sed 's/ *$//')
}
expect() { # description, expected, actual
  [ "$2" = "$3" ] || { echo "FAIL: $1: wanted '$2', got '$3'" >&2; exit 1; }
}

expect "a: itself, its users and their users" "-p a -p b -p c -p e" "$(sel "$WS" crates/a/src/lib.rs)"
expect "b: itself and e" "-p b -p e" "$(sel "$WS" crates/b/src/lib.rs)"
expect "d: nothing depends on it" "-p d" "$(sel "$WS" crates/d/src/lib.rs)"
expect "bare crate directory" "-p a -p b -p c -p e" "$(sel "$WS" crates/a)"
expect "trailing slash" "-p d" "$(sel "$WS" crates/d/)"
expect "every crate selected" "--workspace" "$(sel "$WS" crates/a/src/lib.rs crates/d/src/lib.rs)"
expect "workspace manifest" "--workspace" "$(sel "$WS" Cargo.toml crates/d/src/lib.rs)"
expect "lint config" "--workspace" "$(sel "$WS" clippy.toml)"
# Build-wide inputs (master's condition for D): each one alone, next to a single-crate change.
for f in Cargo.toml crates/d/Cargo.toml Cargo.lock rust-toolchain rust-toolchain.toml .cargo/config.toml \
  clippy.toml .clippy.toml rustfmt.toml deny.toml .config/nextest.toml build.rs crates/d/build.rs; do
  expect "build-wide input $f" "--workspace" "$(sel "$WS" crates/d/src/lib.rs "$f")"
done
expect "no path in a crate" "--workspace" "$(sel "$WS" docs/notes.md)"
expect "prefix is not a crate (crates/ab vs crates/a)" "--workspace" "$(sel "$WS" crates/ab/x.rs)"
expect "docs plus a crate" "-p d" "$(sel "$WS" docs/notes.md crates/d/src/lib.rs)"
expect "no paths at all" "--workspace" "$(sel "$WS")"

# cargo metadata failing must widen, not narrow.
mkdir -p "$SCRATCH/bin" && printf '#!/usr/bin/env bash\nexit 101\n' >"$SCRATCH/bin/cargo" && chmod +x "$SCRATCH/bin/cargo"
expect "cargo metadata fails" "--workspace" "$(PATH="$SCRATCH/bin:$PATH" sel "$WS" crates/d/src/lib.rs)"

# The real workspace: a core change reaches the app crate; nothing depends on the app crate.
core=$(sel "$REAL" crates/core/src/lib.rs)
case " $core " in *" -p jade-core "*) ;; *) echo "FAIL: real core selection lacks jade-core: $core" >&2; exit 1 ;; esac
case " $core " in *" -p jade-app "*) ;; *) echo "FAIL: real core selection lacks jade-app: $core" >&2; exit 1 ;; esac
expect "real app crate" "-p jade-app" "$(sel "$REAL" app/src-tauri/src/lib.rs)"

# Files outside a crate that its tests read select that crate (rdeps.py EXTERNAL_INPUTS; master
# review R1.4): jade-core's parity tests read crates/testkit/fixtures by path and include_str!.
has() { # description, selection, crate
  case " $2 " in *" -p $3 "* | " --workspace ") ;; *) echo "FAIL: $1: '$2' lacks $3" >&2; exit 1 ;; esac
}
has "parity fixture" "$(sel "$REAL" crates/testkit/fixtures/parity/next_states.json)" jade-core
has "fixture package" "$(sel "$REAL" crates/testkit/fixtures/parity/packages/latest.apkg)" jade-core
has "sync protocol doc" "$(sel "$REAL" docs/SYNC_PROTOCOL.md)" jade-sync-types
has "deploy kit" "$(sel "$REAL" deploy/README.md)" jade-sync-server
expect "app sources the CSP test scans" "-p jade-app" "$(sel "$REAL" app/src/main.tsx)"
# ...and make nextest run at all (lib.sh rust_tests_changed), while e2e specs and docs don't.
tests_changed() {
  (cd "$REAL" && GATE_LEVEL=quick GATE_PATHS="$*" GATE_LOGDIR="$SCRATCH/logs" bash -c \
    'source "$1"; if rust_tests_changed; then echo yes; else echo no; fi' _ "$LIB")
}
expect "fixture triggers nextest" yes "$(tests_changed crates/testkit/fixtures/parity/next_states.json)"
expect "app source triggers nextest" yes "$(tests_changed app/src/main.tsx)"
expect "legal text triggers nextest" yes "$(tests_changed LICENSE)"
expect "sync protocol doc triggers nextest" yes "$(tests_changed docs/SYNC_PROTOCOL.md)"
expect "Rust source triggers nextest" yes "$(tests_changed crates/cli/src/main.rs)"
expect "e2e spec does not" no "$(tests_changed app/e2e/app-info.spec.ts)"
expect "other docs do not" no "$(tests_changed docs/ARCHITECTURE.md)"
# Every out-of-crate read in the real sources is declared...
python3 -I "$HERE/../rdeps.py" --check-inputs "$REAL" || { echo "FAIL: undeclared out-of-crate test inputs (above)" >&2; exit 1; }
# ...and the scan finds an undeclared one (d's tests read a file in crate a).
echo 'const X: &str = include_str!("../../a/data.txt");' >"$WS/crates/d/src/lib.rs"
if out=$(python3 -I "$HERE/../rdeps.py" --check-inputs "$WS" 2>&1); then
  echo "FAIL: --check-inputs missed an undeclared read" >&2; exit 1
fi
case "$out" in *"d reads crates/a/data.txt"*) ;; *) echo "FAIL: --check-inputs said: $out" >&2; exit 1 ;; esac
echo "touched_packages self-test: ok"
