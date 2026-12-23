"""Workspace crates to check for a set of changed paths (TEST-OPT D, master-approved 2026-12-02).

  rdeps.py [--level quick|merge] <paths>        (cargo metadata --no-deps on stdin)
      The members whose directory is a path's longest prefix, plus the crates whose tests read a
      changed file outside their own directory (EXTERNAL_INPUTS, for that level), plus every member
      that depends on one of those (normal, dev or build dependency, transitively), because a
      change to jade-core can break the crates built on it. Prints "-p a -p b ...", or
      "--workspace" when that is every member or when no path belongs to a member. Used at quick
      level (`just check-fast`, the quick gate: lib.sh touched_packages).
  rdeps.py --inputs-touched [--level L] <paths>
      Exit 0 if a path is an external input at that level, 3 if none is. Any other exit (a crash,
      no python3) means "touched" to the caller: it fails closed (lib.sh rust_tests_changed).
  rdeps.py --readers [--level L] <paths>        (cargo metadata --no-deps on stdin)
      "-p a -p b": the crates whose tests read those external inputs, plus every member that
      depends on one of them, as above; "--workspace" when that is all (merge level, for a change
      that touches only such files: lib.sh input_readers). Exit 3 when no path has a reader.
  rdeps.py --check-inputs <root>
      Scans the Rust sources for files their tests read outside their crate and fails on any that
      EXTERNAL_INPUTS does not cover (self-test: tools/gates/tests/touched_packages.sh).
  rdeps.py --check-ci <ci.yml>
      Fails unless every external input is re-included in the CI trigger's paths filters.

Master-owned. Master review TEST-OPT-1 R1.4 and R2.1-R2.3.
"""

import json
import os
import re
import sys

NO = 3  # --inputs-touched: "no input touched" (distinct from a crash's exit 1)

# Files outside a crate's directory that its tests read: (path or directory prefix, crate,
# levels). A directory read may be covered by narrower entries when the test reads only those
# parts (jade-app's CSP test walks app/ but reads only app/src and app/index.html). The app sources
# select jade-app at merge level only (R2.1): a UI commit must not build jade-app at quick level;
# CI's merge gate runs the CSP test for it (`-p jade-app`, not the workspace).
QUICK_AND_MERGE = ("quick", "merge")
MERGE = ("merge",)
EXTERNAL_INPUTS = [
    ("crates/testkit/fixtures/", "jade-core", QUICK_AND_MERGE),  # parity fixtures and packages
    ("docs/SYNC_PROTOCOL.md", "jade-sync-types", QUICK_AND_MERGE),  # schema snapshot vs the doc
    ("deploy/", "jade-sync-server", QUICK_AND_MERGE),  # deploy kit test
    ("docs/self-hosting.md", "jade-sync-server", QUICK_AND_MERGE),  # deploy_kit.rs reads it
    ("packaging/sync-server/Dockerfile", "jade-sync-server", QUICK_AND_MERGE),  # deploy_kit.rs (SYNC-SIGTERM)
    ("app/src/", "jade-app", MERGE),  # CSP test scans the sources; actions.json; ipc/bindings.ts
    ("app/index.html", "jade-app", MERGE),  # CSP test
    ("crates/testkit/fixtures/parity/packages/io_shapes.apkg", "jade-app", MERGE),  # card_media_proof.rs (real webview)
    # The card security spec's fixtures, pinned to the shipped rules by Rust tests (SEC-CARD-NET).
    ("app/e2e/fixtures/card-frame-csp.txt", "jade-app", QUICK_AND_MERGE),  # protocols/csp.rs
    ("app/e2e/fixtures/script-sandbox-csp.txt", "jade-app", QUICK_AND_MERGE),  # protocols/csp.rs
    ("app/e2e/fixtures/media-cors.txt", "jade-app", QUICK_AND_MERGE),  # protocols/media.rs
    ("app/e2e/fixtures/webview2-browser-args.txt", "jade-app", QUICK_AND_MERGE),  # shell/webrtc.rs
    ("packaging/legal/THIRD_PARTY_NOTICES.md", "jade-app", QUICK_AND_MERGE),  # legal.rs include_str!
    ("LICENSE", "jade-app", QUICK_AND_MERGE),  # legal.rs include_str!
    ("Cargo.lock", "jade-app", QUICK_AND_MERGE),  # frame_ipc.rs reads it (also selects --workspace)
    ("tools/parity/anki-ref/rslib/src/search/note_due_order.sql", "jade-core", QUICK_AND_MERGE),  # sqlwriter_tests.rs include_str! (NOTES-DUE-SORT-EXACT port differential)
]
# Generated or scratch locations tests write or read back: never an input. `app/dist` is the built
# frontend: only the ignored real-webview tests read it (card_media_proof.rs), and its source,
# `app/src/`, is declared above.
SCRATCH = ("target/", "app/dist/")


def external_readers(path, level="merge"):
    """Crates whose tests read `path` (a file, or a directory holding an input) at `level`."""
    path = path.strip("/")
    out = set()
    for prefix, crate, levels in EXTERNAL_INPUTS:
        if level not in levels:
            continue
        p = prefix.rstrip("/")
        if path == p or path.startswith(p + "/") or p.startswith(path + "/") or path in ("", "."):
            out.add(crate)
    return out


def options(argv):
    """[--level L] <paths> -> (level, paths)."""
    level = "merge"
    if argv[:1] == ["--level"]:
        if len(argv) < 2 or argv[1] not in ("quick", "merge"):
            raise SystemExit("rdeps: --level quick|merge")
        level, argv = argv[1], argv[2:]
    return level, argv


def load_members():
    """(workspace root, member packages, member names) from `cargo metadata` on stdin, or None."""
    try:
        meta = json.load(sys.stdin)
        root = meta["workspace_root"]
        members = set(meta["workspace_members"])
        pkgs = [p for p in meta["packages"] if p["id"] in members]
    except (ValueError, KeyError, TypeError):
        # The caller then checks the whole workspace (fails closed).
        print("rdeps: no usable cargo metadata; checking the whole workspace", file=sys.stderr)
        return None
    return root, pkgs, {p["name"] for p in pkgs}


def with_dependents(pkgs, names, touched):
    """`touched` plus every member that depends on one of them (normal, dev or build, transitively):
    "-p a -p b ...", or "--workspace" when that is every member."""
    # dependents[x] = members that depend on x (any kind), so a change to x reaches them.
    dependents = {n: set() for n in names}
    for p in pkgs:
        for dep in p["dependencies"]:
            if dep["name"] in names and dep.get("path"):
                dependents[dep["name"]].add(p["name"])
    todo, seen = list(touched), set(touched)
    while todo:
        for user in dependents[todo.pop()]:
            if user not in seen:
                seen.add(user)
                todo.append(user)
    if seen == names:
        return "--workspace"
    return " ".join(f"-p {n}" for n in sorted(seen))


def main(argv) -> int:
    level, paths = options(argv)
    loaded = load_members()
    if loaded is None:
        return 1
    root, pkgs, names = loaded
    dirs = {}
    for p in pkgs:
        d = os.path.relpath(os.path.dirname(p["manifest_path"]), root)
        dirs[p["name"]] = "" if d == "." else d

    touched = set()
    for path in paths:
        path = path.rstrip("/")
        best = None
        for name, d in dirs.items():
            if d == "" or path == d or path.startswith(d + "/"):
                if best is None or len(d) > len(dirs[best]):
                    best = name
        if best is not None:
            touched.add(best)
        touched |= external_readers(path, level) & names
    if not touched:
        print("--workspace")
        return 0
    print(with_dependents(pkgs, names, touched))
    return 0


# --- check-inputs: where the tests read outside their crate ---
LIT = r'"((?:[^"\\]|\\.)*)"'


def repo_paths(root):
    out = set()
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in ("target", "node_modules", ".git") and not d.startswith(".")]
        rel = os.path.relpath(dirpath, root).replace(os.sep, "/")
        if rel != ".":
            out.add(rel)
        for f in filenames:
            out.add(f if rel == "." else f"{rel}/{f}")
    return out


def check_inputs(root):
    """Out-of-crate reads in the Rust sources that EXTERNAL_INPUTS does not cover. Forms:
    include_str!/include_bytes!/#[path] (relative to the file); literals within 4 lines after
    CARGO_MANIFEST_DIR, `concat!(env!("CARGO_MANIFEST_DIR"), "/../x")` included, each `.parent()`
    there going one directory up, `.expect("message")` and `panic!("message")` literals left out; "../" path constants in files that use CARGO_MANIFEST_DIR; and
    any other literal starting with "../" whose tail names a file or directory in the repo outside
    the crate: cwd-relative reads (fs::read("../x"): tests run in the crate directory) and helpers
    joining it onto some base (read("../docs/x.md")).
    Path-traversal test data ("../evil.js") names nothing in the repo and passes."""
    crates = {}
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in ("target", "node_modules", ".git") and not d.startswith(".")]
        if "Cargo.toml" in filenames and dirpath != root:
            m = re.search(r'^name\s*=\s*"([^"]+)"', open(os.path.join(dirpath, "Cargo.toml")).read(), re.M)
            if m:
                crates[os.path.relpath(dirpath, root).replace(os.sep, "/")] = m.group(1)
    existing = repo_paths(root)
    missing = []

    def norm(p):
        return os.path.relpath(os.path.normpath(p), root).replace(os.sep, "/")

    for crate_dir, crate in sorted(crates.items()):
        base = os.path.join(root, crate_dir)
        for dirpath, dirnames, filenames in os.walk(base):
            dirnames[:] = [d for d in dirnames if d != "target"]
            for name in filenames:
                if not name.endswith(".rs"):
                    continue
                path = os.path.join(dirpath, name)
                lines = open(path, encoding="utf-8", errors="replace").read().split("\n")
                manifest_relative = any("CARGO_MANIFEST_DIR" in line for line in lines)
                window = set()
                for i, line in enumerate(lines):
                    if "CARGO_MANIFEST_DIR" in line:
                        window.update(range(i, min(i + 4, len(lines))))
                for i, line in enumerate(lines):
                    if line.lstrip().startswith("//"):
                        continue
                    found = []  # repo-relative paths this line reads
                    precise = set()  # literals resolved by a precise form
                    for lit in re.findall(r'include_(?:str|bytes)!\(\s*' + LIT, line) + re.findall(r'#\[path\s*=\s*' + LIT, line):
                        found.append(norm(os.path.join(dirpath, lit)))
                        precise.add(lit)
                    if i in window:
                        start = max(j for j in range(i + 1) if "CARGO_MANIFEST_DIR" in lines[j])
                        ups = sum(lines[j].count(".parent()") for j in range(start, i + 1))
                        # An .expect() or panic!() message is not a path (TEST-OPT-1ab-FOLLOW 5),
                        # also in rustfmt's wrapped form: the call opens at the end of the line before.
                        messages = set(re.findall(r"(?:\.expect|panic!)\(\s*" + LIT, line))
                        if i > 0 and lines[i - 1].rstrip().endswith((".expect(", "panic!(")):
                            messages.update(re.findall(r"^\s*" + LIT, line))
                        for lit in re.findall(LIT, line):
                            if lit in precise or lit in messages or not lit or "{" in lit or lit == "CARGO_MANIFEST_DIR":
                                continue
                            found.append(norm(os.path.join(base, *[".."] * ups, lit.lstrip("/"))))
                            precise.add(lit)
                    if manifest_relative and "include_" not in line and re.match(r"\s*(pub(\([^)]*\))?\s+)?(const|static)\s", line):
                        for lit in re.findall(r'"(\.\./[^"]*)"', line):
                            found.append(norm(os.path.join(base, lit)))
                            precise.add(lit)
                    for lit in re.findall(LIT, line):
                        if lit in precise or not (lit == ".." or lit.startswith("../")):
                            continue
                        tail = os.path.normpath(lit).replace(os.sep, "/")
                        while tail.startswith("../"):
                            tail = tail[3:]
                        if tail in ("", ".", ".."):
                            continue
                        for p in existing:
                            if (p == tail or p.endswith("/" + tail)) and not (p == crate_dir or p.startswith(crate_dir + "/")):
                                found.append(p)
                    for rel in found:
                        if rel == crate_dir or rel.startswith(crate_dir + "/") or (rel + "/").startswith(SCRATCH):
                            continue
                        covered = any(
                            c == crate and (rel == p.rstrip("/") or rel.startswith(p) or p.startswith(rel + "/"))
                            for p, c, _ in EXTERNAL_INPUTS
                        )
                        if not covered:
                            missing.append(f"{os.path.relpath(path, root)}:{i + 1}: {crate} reads {rel}")
    return sorted(set(missing))


def check_ci(path):
    """Every external input is re-included after the docs/**.md exclusions in each paths list."""
    text = open(path).read()
    blocks = re.findall(r"^    paths:\n((?:      - .*\n)+)", text, re.M)
    if not blocks:
        return ["no `paths:` filters found"]
    problems = []
    for n, block in enumerate(blocks, 1):
        pats = re.findall(r'^      - "([^"]+)"', block, re.M)
        for prefix, crate, _ in EXTERNAL_INPUTS:
            want = prefix + "**" if prefix.endswith("/") else prefix
            if want not in pats:
                problems.append(f"paths list {n} lacks {want} ({crate} reads it)")
            elif any(p.startswith("!") for p in pats[pats.index(want) + 1 :]):
                problems.append(f"paths list {n}: {want} must come after every ! exclusion")
    return problems


if __name__ == "__main__":
    args = sys.argv[1:]
    if args[:1] == ["--inputs-touched"]:
        level, paths = options(args[1:])
        sys.exit(0 if any(external_readers(p, level) for p in paths) else NO)
    if args[:1] == ["--readers"]:
        # The readers plus their dependents, as at quick level (TEST-OPT-1ab-FOLLOW 6).
        level, paths = options(args[1:])
        loaded = load_members()
        if loaded is None:
            sys.exit(1)
        _, pkgs, names = loaded
        crates = set().union(*[external_readers(p, level) for p in paths]) & names
        if not crates:
            sys.exit(NO)  # the answer "no readers", not a failure
        print(with_dependents(pkgs, names, crates))
        sys.exit(0)
    if len(args) == 2 and args[0] in ("--check-inputs", "--check-ci"):
        problems = check_inputs(os.path.abspath(args[1])) if args[0] == "--check-inputs" else check_ci(args[1])
        for line in problems:
            print(f"rdeps: {line}", file=sys.stderr)
        sys.exit(1 if problems else 0)
    sys.exit(main(args))
