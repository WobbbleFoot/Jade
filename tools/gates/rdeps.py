"""Workspace crates to check for a set of changed paths (TEST-OPT D, master-approved 2026-12-02).

Reads `cargo metadata --no-deps --format-version 1` on stdin; the changed paths (relative to the
workspace root) are the arguments. A path belongs to the workspace member whose directory is its
longest prefix. The result is those members plus every member that depends on one of them
(normal, dev or build dependency, transitively), because a change to jade-core can break the
crates built on it. Prints "-p a -p b ...", or "--workspace" when that is every member or when no
path belongs to a member. Master-owned (quick level: `just check-fast` and the quick gate).
"""

import json
import os
import sys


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


if __name__ == "__main__":
    sys.exit(main())
