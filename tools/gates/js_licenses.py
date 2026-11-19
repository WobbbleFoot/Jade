"""JS licence check for gate G8: production deps must use AGPL-3.0-or-later compatible licences."""
import json
import sys

ALLOWED = {
    "MIT", "MIT-0", "ISC", "BSD-2-Clause", "BSD-3-Clause", "0BSD", "Apache-2.0", "Zlib",
    "CC0-1.0", "Unlicense", "BlueOak-1.0.0", "MPL-2.0", "Python-2.0", "CC-BY-4.0",
    "AGPL-3.0-or-later", "OFL-1.1", "Apache-2.0 OR MIT", "MIT OR Apache-2.0",
}


def ok(expr: str) -> bool:
    expr = expr.strip("() ")
    if expr in ALLOWED:
        return True
    if " OR " in expr:
        return any(ok(p) for p in expr.split(" OR "))
    if " AND " in expr:
        return all(ok(p) for p in expr.split(" AND "))
    return False


data = json.load(open(sys.argv[1]))
bad = []
for licence, pkgs in data.items():
    if not ok(licence):
        bad += [f"{p.get('name')}@{','.join(p.get('versions', []))}: {licence}" for p in pkgs]
if bad:
    print("Disallowed JS licences:\n  " + "\n  ".join(bad))
    sys.exit(1)
