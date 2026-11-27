"""Bundle budget numbers for G7 (SIZE-1): `bundle_budget.py <dist>` prints `startup total` bytes.

startup = the main entry chunk + every chunk it imports statically + the CSS index.html links.
total   = every .js and .css file in the build.
"""
import os
import re
import sys

root = sys.argv[1]
assets = os.path.join(root, "assets")


def size(name):
    return os.path.getsize(os.path.join(assets, name))


total = sum(size(f) for f in os.listdir(assets) if f.endswith((".js", ".css")))
html = open(os.path.join(root, "index.html"), encoding="utf-8").read()
seen = set()


def walk(name):
    if name in seen:
        return
    seen.add(name)
    code = open(os.path.join(assets, name), encoding="utf-8").read()
    # Static imports only (`from"./x.js"` / `import"./x.js"`); a dynamic `import("./x.js")` has a paren.
    for m in re.finditer(r'(?:from|import)\s*"\./([^"]+\.js)"', code):
        walk(m.group(1))


for m in re.finditer(r'<script[^>]+src="[^"]*assets/([^"]+\.js)"', html):
    walk(m.group(1))
css = {
    m.group(1)
    for m in re.finditer(r'<link[^>]+rel="stylesheet"[^>]+href="[^"]*assets/([^"]+\.css)"', html)
}
print(sum(size(f) for f in seen | css), total)
