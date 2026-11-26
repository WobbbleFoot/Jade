"""Normalised public-API snapshot for gate G5 (P00.06). Master-owned.

Captures every `pub` item of athena-core and the Tauri command/event signatures, including the
serde/specta attributes that shape the wire format, with doc comments and bodies removed.
Usage: python3 -I tools/gates/public_api.py > docs/contracts/public-api.txt
"""
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
SOURCES = [ROOT / "crates/core/src", ROOT / "app/src-tauri/src/commands", ROOT / "app/src-tauri/src/events.rs"]
ITEM = re.compile(r"^\s*pub (?:async )?(?:const )?(fn|struct|enum|trait|type|const|mod|use)\b")


def strip_tests(text: str) -> str:
    """Drops each `#[cfg(test)]` item: a one-line `mod x;` or a brace-balanced block."""
    lines, out, i = text.splitlines(), [], 0
    while i < len(lines):
        if lines[i].strip() == "#[cfg(test)]":
            i += 1
            if i < len(lines) and lines[i].rstrip().endswith(";"):
                i += 1
                continue
            depth, opened = 0, False
            while i < len(lines):
                depth += lines[i].count("{") - lines[i].count("}")
                opened = opened or "{" in lines[i]
                i += 1
                if opened and depth <= 0:
                    break
            continue
        out.append(lines[i])
        i += 1
    return "\n".join(out)


def items(path: pathlib.Path):
    lines = [l for l in strip_tests(path.read_text()).splitlines() if not l.strip().startswith("//")]
    i = 0
    while i < len(lines):
        if not ITEM.match(lines[i]):
            i += 1
            continue
        # leading attributes
        j = i - 1
        attrs = []
        while j >= 0 and lines[j].strip().startswith("#["):
            attrs.insert(0, lines[j].strip())
            j -= 1
        kind = ITEM.match(lines[i]).group(1)
        buf, depth = [], 0
        while i < len(lines):
            line = lines[i]
            stripped = line.strip()
            # Inside a struct body keep only public fields (private fields are not API).
            if kind == "struct" and depth > 0 and re.match(r"^(pub\((crate|super)\)\s+)?[a-z_][a-z0-9_]*\s*:", stripped):
                stripped = ""
            buf.append(stripped)
            if kind == "fn":
                if "{" in line or line.rstrip().endswith(";"):
                    buf[-1] = buf[-1].split("{")[0].strip()
                    break
            else:
                depth += line.count("{") - line.count("}")
                if depth <= 0 and (line.rstrip().endswith(("}", ";", "},")) or "{" not in "".join(buf)):
                    break
            i += 1
        sig = " ".join(attrs + [" ".join(buf)])
        yield re.sub(r"\s+", " ", sig)
        i += 1


def main() -> None:
    out = []
    for src in SOURCES:
        files = [src] if src.is_file() else sorted(
            f for f in src.rglob("*.rs")
            # test-only modules (declared via #[cfg(test)] mod …) are never public API
            if not (f.name == "tests.rs" or f.name.endswith("_tests.rs") or "tests" in f.parent.parts[len(src.parts):])
        )
        for f in files:
            rel = f.relative_to(ROOT)
            for sig in items(f):
                out.append(f"{rel}: {sig}")
    sys.stdout.write("\n".join(out) + "\n")


if __name__ == "__main__":
    main()
