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
has "self-hosting doc (deploy_kit.rs)" "$(sel "$REAL" docs/self-hosting.md)" jade-sync-server
# ...and make nextest run at all (lib.sh rust_tests_changed), while e2e specs and docs don't.
# The app sources the CSP test scans count at merge level only (R2.1): a UI commit's quick gate
# builds no Rust; CI's merge gate runs jade-app's tests for it, not the workspace's.
tests_changed() { # level, paths...
  local level="$1"; shift
  (cd "$REAL" && GATE_LEVEL="$level" GATE_PATHS="$*" GATE_LOGDIR="$SCRATCH/logs" bash -c \
    'source "$1"; if rust_tests_changed; then echo yes; else echo no; fi' _ "${LIB_UNDER_TEST:-$LIB}")
}
readers() { (cd "$REAL" && GATE_LEVEL=merge GATE_PATHS="$*" GATE_LOGDIR="$SCRATCH/logs" bash -c 'source "$1"; input_readers' _ "$LIB"); }
expect "fixture triggers nextest" yes "$(tests_changed quick crates/testkit/fixtures/parity/next_states.json)"
expect "app source: no Rust at quick level" no "$(tests_changed quick app/src/main.tsx)"
expect "index.html: no Rust at quick level" no "$(tests_changed quick app/index.html)"
expect "app source triggers nextest at merge level" yes "$(tests_changed merge app/src/main.tsx)"
expect "merge level runs only the reader crate" "-p jade-app" "$(readers app/src/main.tsx app/index.html)"
expect "merge level, two readers" "-p jade-app -p jade-sync-server" "$(readers app/src/main.tsx deploy/README.md)"
# Readers bring their dependents, as at quick level (TEST-OPT-1ab-FOLLOW 6): every crate uses
# jade-sync-types, so its input selects the workspace; jade-core's reaches all but jade-sync-types.
# "No readers" is an answer (exit 3), not a failure (round 1 SHOULD 9).
rc=0; cargo metadata --no-deps --offline --format-version 1 2>/dev/null | python3 -I "$HERE/../rdeps.py" --readers docs/ARCHITECTURE.md >/dev/null || rc=$?
expect "--readers with no readers" 3 "$rc"
noreaders=$(cd "$REAL" && GATE_LEVEL=merge GATE_PATHS=docs/ARCHITECTURE.md GATE_LOGDIR="$SCRATCH/logs" bash -c 'source "$1"; input_readers' _ "$LIB" 2>&1)
expect "input_readers, no readers: whole workspace, no warning" "--workspace" "$noreaders"
expect "readers add dependents: sync protocol doc" "--workspace" "$(readers docs/SYNC_PROTOCOL.md)"
fixture=$(readers crates/testkit/fixtures/parity/next_states.json)
has "readers add dependents: parity fixture" "$fixture" jade-app
has "readers add dependents: parity fixture" "$fixture" jade-cli
for f in docs/SYNC_PROTOCOL.md deploy/README.md docs/self-hosting.md LICENSE; do
  expect "readers match quick for $f" "$(sel "$REAL" "$f")" "$(readers "$f")"
done
expect "a directory that holds an input" yes "$(tests_changed quick crates/testkit)"
expect "legal text triggers nextest" yes "$(tests_changed quick LICENSE)"
expect "self-hosting doc triggers nextest" yes "$(tests_changed quick docs/self-hosting.md)"
expect "sync protocol doc triggers nextest" yes "$(tests_changed quick docs/SYNC_PROTOCOL.md)"
expect "Rust source triggers nextest" yes "$(tests_changed quick crates/cli/src/main.rs)"
expect "e2e spec does not" no "$(tests_changed merge app/e2e/app-info.spec.ts)"
expect "other docs do not" no "$(tests_changed merge docs/ARCHITECTURE.md)"
# Fails closed (R2.2): a crashing rdeps.py or no python3 reads as "touched", never as "no".
mkdir -p "$SCRATCH/broken"
cp "$LIB" "$SCRATCH/broken/lib.sh"
printf 'raise RuntimeError("broken")\n' >"$SCRATCH/broken/rdeps.py"
expect "rdeps.py crashes" yes "$(LIB_UNDER_TEST="$SCRATCH/broken/lib.sh" tests_changed merge docs/ARCHITECTURE.md)"
mkdir -p "$SCRATCH/nopy" && printf '#!/usr/bin/env bash\nexit 127\n' >"$SCRATCH/nopy/python3" && chmod +x "$SCRATCH/nopy/python3"
expect "no python3" yes "$(PATH="$SCRATCH/nopy:$PATH" tests_changed merge docs/ARCHITECTURE.md)"
# ...and says so (TEST-OPT-1ab-FOLLOW 4): a crash must not pass as a quiet "everything".
warns() { # description, lib, function, paths...
  local d="$1" lib="$2" fn="$3"; shift 3
  local err
  err=$(cd "$REAL" && GATE_LEVEL=merge GATE_PATHS="$*" GATE_LOGDIR="$SCRATCH/logs" bash -c 'source "$1"; '"$fn" _ "$lib" 2>&1 >/dev/null)
  case "$err" in *"warning: rdeps.py"*"exited 1"*) ;; *) echo "FAIL: $d: no warning on stderr, got '$err'" >&2; exit 1 ;; esac
}
warns "rust_tests_changed, rdeps.py crashes" "$SCRATCH/broken/lib.sh" rust_tests_changed docs/ARCHITECTURE.md
warns "input_readers, rdeps.py crashes" "$SCRATCH/broken/lib.sh" input_readers app/src/main.tsx
warns "touched_packages, rdeps.py crashes" "$SCRATCH/broken/lib.sh" touched_packages crates/core/src/lib.rs
quiet=$(cd "$REAL" && GATE_LEVEL=merge GATE_PATHS=docs/ARCHITECTURE.md GATE_LOGDIR="$SCRATCH/logs" bash -c 'source "$1"; rust_tests_changed' _ "$LIB" 2>&1 >/dev/null || true)
expect "a plain 'no' (exit 3) is not a warning" "" "$quiet"
expect "readers when rdeps.py crashes" "--workspace" "$(cd "$REAL" && GATE_LEVEL=merge GATE_PATHS=app/src/main.tsx GATE_LOGDIR="$SCRATCH/logs" bash -c 'source "$1"; input_readers' _ "$SCRATCH/broken/lib.sh")"
# Every out-of-crate read in the real sources is declared...
python3 -I "$HERE/../rdeps.py" --check-inputs "$REAL" || { echo "FAIL: undeclared out-of-crate test inputs (above)" >&2; exit 1; }
# ...and the scan finds an undeclared read in each form (R2.3), and passes traversal test data.
mkdir -p "$WS/docs" && echo data >"$WS/crates/a/data.txt" && echo guide >"$WS/docs/guide.md"
planted() { # description, lib.rs line, expected read
  printf '%s\n' "$2" >"$WS/crates/d/src/lib.rs"
  if out=$(python3 -I "$HERE/../rdeps.py" --check-inputs "$WS" 2>&1); then
    echo "FAIL: --check-inputs missed $1: $2" >&2; exit 1
  fi
  case "$out" in *"d reads $3"*) ;; *) echo "FAIL: --check-inputs, $1, said: $out" >&2; exit 1 ;; esac
}
planted "include_str!" 'const X: &str = include_str!("../../a/data.txt");' crates/a/data.txt
planted "concat! of CARGO_MANIFEST_DIR" 'const P: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../a/data.txt");' crates/a/data.txt
planted "join onto CARGO_MANIFEST_DIR" 'fn p() -> std::path::PathBuf { std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../a/data.txt") }' crates/a/data.txt
planted ".parent() of CARGO_MANIFEST_DIR" 'fn p() -> std::path::PathBuf { std::path::Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().join("a/data.txt") }' crates/a/data.txt
planted "cwd-relative fs::read" 'fn r() -> Vec<u8> { std::fs::read("../a/data.txt").unwrap() }' crates/a/data.txt
planted "a helper joining onto some base" 'fn t() -> String { read("../docs/guide.md") }' docs/guide.md
printf '%s\n' 'fn t() { assert!(std::fs::read("../evil.js").is_err()); let _ = ["../x", "a/../../evil", ".."]; }' >"$WS/crates/d/src/lib.rs"
python3 -I "$HERE/../rdeps.py" --check-inputs "$WS" || { echo "FAIL: --check-inputs flagged path-traversal test data" >&2; exit 1; }
# An .expect() message next to CARGO_MANIFEST_DIR is not a path (TEST-OPT-1ab-FOLLOW 5): with a
# .parent() before it, "read the data" used to resolve outside the crate and fail the scan.
cat >"$WS/crates/d/src/lib.rs" <<'RS'
fn r() -> String {
    let p = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().join("d/src/lib.rs");
    std::fs::read_to_string(p)
        .expect("read the data")
}
RS
python3 -I "$HERE/../rdeps.py" --check-inputs "$WS" || { echo "FAIL: --check-inputs flagged an .expect() message" >&2; exit 1; }
# rustfmt's wrapped form: `.expect(` ends a line and the message opens the next (round 1 SHOULD 6).
cat >"$WS/crates/d/src/lib.rs" <<'RS'
fn r() -> String {
    let p = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().join("d/src/lib.rs");
    std::fs::read_to_string(p).expect(
        "read the data, a long message that rustfmt wraps",
    )
}
RS
python3 -I "$HERE/../rdeps.py" --check-inputs "$WS" || { echo "FAIL: --check-inputs flagged a wrapped .expect() message" >&2; exit 1; }
# ...and a wrapped panic!( message (round 2 nit).
cat >"$WS/crates/d/src/lib.rs" <<'RS'
fn r() -> String {
    let p = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().join("d/src/lib.rs");
    std::fs::read_to_string(p).unwrap_or_else(|_| panic!(
        "read the data, a long message that rustfmt wraps"
    ))
}
RS
python3 -I "$HERE/../rdeps.py" --check-inputs "$WS" || { echo "FAIL: --check-inputs flagged a wrapped panic!() message" >&2; exit 1; }
# ...while a real path in the same spot still counts.
planted "a read after an .expect() message" 'fn p() { let b = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap(); std::fs::read(b.join("a/data.txt")).expect("read a"); }' crates/a/data.txt
: >"$WS/crates/d/src/lib.rs"
# CI starts for every declared input (R2.3): each is re-included after the docs/Markdown exclusions.
python3 -I "$HERE/../rdeps.py" --check-ci "$REAL/.github/workflows/ci.yml" || { echo "FAIL: ci.yml paths miss a declared input (above)" >&2; exit 1; }
grep -v '"docs/self-hosting.md"' "$REAL/.github/workflows/ci.yml" >"$SCRATCH/ci.yml"
if python3 -I "$HERE/../rdeps.py" --check-ci "$SCRATCH/ci.yml" 2>/dev/null; then echo "FAIL: --check-ci missed a dropped input" >&2; exit 1; fi
echo "touched_packages self-test: ok"
