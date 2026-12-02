"""Workspace crates to check for a set of changed paths (TEST-OPT D, master-approved 2026-12-02).

Reads `cargo metadata --no-deps --format-version 1` on stdin; the changed paths (relative to the
workspace root) are the arguments. A path belongs to the workspace member whose directory is its
longest prefix. The result is those members plus every member that depends on one of them
(normal, dev or build dependency, transitively), because a change to jade-core can break the
crates built on it. Prints "-p a -p b ...", or "--workspace" when that is every member or when no
path belongs to a member. Master-owned (quick level: `just check-fast` and the quick gate).

Some crates' tests read files outside their own directory (EXTERNAL_INPUTS): a change there
selects the reading crate too (master review TEST-OPT-1 R1.4). `rdeps.py --inputs-touched
<paths>` exits 0 when any path is such an input (lib.sh rust_tests_changed). `rdeps.py
--check-inputs <root>` scans the Rust sources for reads outside their crate (include_str!,
include_bytes!, "../" literals joined onto CARGO_MANIFEST_DIR within the next lines, and "../"
path constants in files that use CARGO_MANIFEST_DIR) and fails
when one is not covered by EXTERNAL_INPUTS (self-test: tools/gates/tests/touched_packages.sh).
"""

import json
import os
import re
import sys

# Files outside a crate's directory that its tests read: (path or directory prefix, crate).
# A directory read may be covered by narrower entries when the test reads only those parts
# (jade-app's CSP test walks app/ but reads only app/src and app/index.html).
EXTERNAL_INPUTS = [
    ("crates/testkit/fixtures/", "jade-core"),  # parity fixtures and packages (include_str!, paths)
    ("docs/SYNC_PROTOCOL.md", "jade-sync-types"),  # schema snapshot vs the protocol doc
    ("deploy/", "jade-sync-server"),  # deploy kit test
    ("app/src/", "jade-app"),  # CSP test scans the sources; actions.json; ipc/bindings.ts
    ("app/index.html", "jade-app"),  # CSP test
    ("packaging/legal/THIRD_PARTY_NOTICES.md", "jade-app"),  # legal.rs include_str!
    ("LICENSE", "jade-app"),  # legal.rs include_str!
    ("Cargo.lock", "jade-app"),  # frame_ipc.rs pins a dependency version (also selects --workspace)
]
# Generated or scratch locations tests write or read back: never an input.
SCRATCH = ("target/",)


def external_readers(path):
    path = path.rstrip("/")
    return {crate for prefix, crate in EXTERNAL_INPUTS if path == prefix.rstrip("/") or path.startswith(prefix)}


def main() -> int:
    try:
        meta = json.load(sys.stdin)
        root = meta["workspace_root"]
        members = set(meta["workspace_members"])
    except (ValueError, KeyError, TypeError):
        # The caller then checks the whole workspace (fails closed).
        print("rdeps: no usable cargo metadata; checking the whole workspace", file=sys.stderr)
        return 1
    pkgs = [p for p in meta["packages"] if p["id"] in members]
    names = {p["name"] for p in pkgs}
    dirs = {}
    for p in pkgs:
        d = os.path.relpath(os.path.dirname(p["manifest_path"]), root)
        dirs[p["name"]] = "" if d == "." else d

    touched = set()
    for path in sys.argv[1:]:
        path = path.rstrip("/")
        best = None
        for name, d in dirs.items():
            if d == "" or path == d or path.startswith(d + "/"):
                if best is None or len(d) > len(dirs[best]):
                    best = name
        if best is not None:
            touched.add(best)
        touched |= external_readers(path) & names
    if not touched:
        print("--workspace")
        return 0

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
        print("--workspace")
    else:
        print(" ".join(f"-p {n}" for n in sorted(seen)))
    return 0


def check_inputs(root):
    """Out-of-crate reads in the Rust sources that EXTERNAL_INPUTS does not cover."""
    crates = {}
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in ("target", "node_modules", ".git") and not d.startswith(".")]
        if "Cargo.toml" in filenames and dirpath != root:
            m = re.search(r'^name\s*=\s*"([^"]+)"', open(os.path.join(dirpath, "Cargo.toml")).read(), re.M)
            if m:
                crates[os.path.relpath(dirpath, root)] = m.group(1)
    missing = []
    for crate_dir, crate in sorted(crates.items()):
        for dirpath, dirnames, filenames in os.walk(os.path.join(root, crate_dir)):
            dirnames[:] = [d for d in dirnames if d != "target"]
            for name in filenames:
                if not name.endswith(".rs"):
                    continue
                path = os.path.join(dirpath, name)
                lines = open(path, encoding="utf-8", errors="replace").read().split("\n")
                manifest_relative = any("CARGO_MANIFEST_DIR" in line for line in lines)
                for i, line in enumerate(lines):
                    found = []
                    # A path constant joined onto CARGO_MANIFEST_DIR elsewhere (BINDINGS_PATH).
                    if manifest_relative and "include_" not in line and re.match(r"\s*(pub(\([^)]*\))?\s+)?(const|static)\s", line):
                        for lit in re.findall(r'"(\.\./[^"]*)"', line):
                            found.append(os.path.join(root, crate_dir, lit))
                    for lit in re.findall(r'include_(?:str|bytes)!\(\s*"([^"]+)"', line):
                        found.append(os.path.join(os.path.dirname(path), lit))
                    if "CARGO_MANIFEST_DIR" in line:
                        for nxt in lines[i : i + 4]:
                            for lit in re.findall(r'"((?:\.\./?)+[^"]*|\.\.)"', nxt):
                                found.append(os.path.join(root, crate_dir, lit))
                    for f in found:
                        rel = os.path.relpath(os.path.normpath(f), root).replace(os.sep, "/")
                        if rel == crate_dir or rel.startswith(crate_dir + "/") or rel.startswith(SCRATCH):
                            continue
                        covered = any(
                            c == crate and (rel == p.rstrip("/") or rel.startswith(p) or p.startswith(rel + "/"))
                            for p, c in EXTERNAL_INPUTS
                        )
                        if not covered:
                            missing.append(f"{os.path.relpath(path, root)}:{i + 1}: {crate} reads {rel}")
    return sorted(set(missing))


if __name__ == "__main__":
    if len(sys.argv) >= 2 and sys.argv[1] == "--inputs-touched":
        sys.exit(0 if any(external_readers(p) for p in sys.argv[2:]) else 1)
    if len(sys.argv) == 3 and sys.argv[1] == "--check-inputs":
        problems = check_inputs(os.path.abspath(sys.argv[2]))
        for line in problems:
            print(f"rdeps: not in EXTERNAL_INPUTS: {line}", file=sys.stderr)
        sys.exit(1 if problems else 0)
    sys.exit(main())
