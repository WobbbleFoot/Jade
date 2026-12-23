"""Bundle budget numbers for G7 (SIZE-1): `bundle_budget.py <dist>` prints `startup total` bytes.

startup = the main entry chunk + every chunk it imports statically + the CSS index.html links.
total   = every .js and .css file in the build, except MathJax (`tex-svg-full-*.js`), a file only cards with
formulas load: g07-performance.sh gives it a line and a cap of its own (MATHJAX).

`bundle_budget.py <dist> --first-screen [Chunk]` (SIZE-2) prints `startup total first_screen`:
first_screen = startup + the default screen's lazy chunk (default `TodayScreen`) and everything
that chunk imports statically. It is what must load before the first screen is usable.
"""
import os
import re
import sys

root = sys.argv[1]
assets = os.path.join(root, "assets")


def size(name):
    return os.path.getsize(os.path.join(assets, name))


MATHJAX = "tex-svg-full-"
total = sum(
    size(f)
    for f in os.listdir(assets)
    if f.endswith((".js", ".css")) and not f.startswith(MATHJAX)
)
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
startup = sum(size(f) for f in seen | css)

# The sandboxed card frame (ADR-0006) is its own entry page and must never load the app: fail if
# any other page's script closure reaches a chunk that index.html loads as an entry (SIZE-2).
app_entries = set(re.findall(r'<script[^>]+src="[^"]*assets/([^"]+\.js)"', html))
for folder, _, names in os.walk(root):
    for name in names:
        page = os.path.join(folder, name)
        if not name.endswith(".html") or page == os.path.join(root, "index.html"):
            continue
        page_seen = set()

        def page_walk(chunk):
            if chunk in page_seen:
                return
            page_seen.add(chunk)
            code = open(os.path.join(assets, chunk), encoding="utf-8").read()
            for m in re.finditer(r'(?:from|import)\s*"\./([^"]+\.js)"', code):
                page_walk(m.group(1))

        page_html = open(page, encoding="utf-8").read()
        for m in re.finditer(r'<script[^>]+src="[^"]*assets/([^"]+\.js)"', page_html):
            page_walk(m.group(1))
        if page_seen & app_entries:
            sys.exit(f"{os.path.relpath(page, root)} loads the app's entry chunk: it must stay separate")
if "--first-screen" in sys.argv:
    at = sys.argv.index("--first-screen")
    prefix = (sys.argv[at + 1] if len(sys.argv) > at + 1 else "TodayScreen") + "-"
    screens = [f for f in os.listdir(assets) if f.startswith(prefix) and f.endswith(".js")]
    if len(screens) != 1:
        sys.exit(f"expected one {prefix}*.js chunk, found {len(screens)}")
    walk(screens[0])
    print(startup, total, sum(size(f) for f in seen | css))
else:
    print(startup, total)
