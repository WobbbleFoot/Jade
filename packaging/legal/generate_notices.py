#!/usr/bin/env python3
"""Generates the third-party notices shipped with the app (P16.01, ADR-0009).

Sources (real dependency data, no hand-maintained lists):
  * Rust: `cargo metadata` resolved graph, walking normal (shipped) dependencies of the
    `athena-app` package for every target platform. Licence texts are read from each
    crate's own LICENSE*/COPYING*/NOTICE* files in the cargo registry.
  * JavaScript: `pnpm licenses list --prod --json` for the app's production bundle.

Output: packaging/legal/THIRD_PARTY_NOTICES.md (deterministic; identical licence texts are
deduplicated and listed once with every package that uses them).

Usage:
  packaging/legal/generate_notices.py           # (re)write the file
  packaging/legal/generate_notices.py --check   # exit 1 if the committed file is stale

This plays the role of `cargo about` + `license-checker`; if those tools are adopted in CI
(requested in the P16.01 report) this script can be replaced by them.
"""

from __future__ import annotations

import hashlib
import json
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = ROOT / "packaging" / "legal" / "THIRD_PARTY_NOTICES.md"
ROOT_PACKAGE = "athena-app"
LICENSE_FILE = re.compile(r"^(licen[cs]e|copying|notice|copyright)([-_.].*)?$", re.IGNORECASE)
# Our own workspace crates are AGPL-3.0-or-later and covered by the top-level LICENSE.
OWN_PREFIX = "athena"


def app_name() -> str:
    """The product name, read from the one place it is defined (crates/core/src/brand.rs)."""
    brand = (ROOT / "crates" / "core" / "src" / "brand.rs").read_text(encoding="utf-8")
    match = re.search(r'pub const APP_NAME: &str = "([^"]+)";', brand)
    if not match:
        sys.exit("APP_NAME not found in crates/core/src/brand.rs")
    return match.group(1)


def run(cmd: list[str], cwd: pathlib.Path) -> str:
    return subprocess.run(cmd, cwd=cwd, check=True, capture_output=True, text=True).stdout


def license_texts(directory: pathlib.Path) -> list[tuple[str, str]]:
    found = []
    if not directory.is_dir():
        return found
    for path in sorted(directory.iterdir()):
        if path.is_file() and LICENSE_FILE.match(path.name):
            try:
                text = path.read_text(encoding="utf-8", errors="replace").strip()
            except OSError:
                continue
            if text:
                found.append((path.name, text.replace("\r\n", "\n")))
    return found


def rust_packages() -> list[dict]:
    meta = json.loads(run(["cargo", "metadata", "--format-version", "1", "--locked"], ROOT))
    packages = {p["id"]: p for p in meta["packages"]}
    nodes = {n["id"]: n for n in meta["resolve"]["nodes"]}
    roots = [p["id"] for p in meta["packages"] if p["name"] == ROOT_PACKAGE]
    if not roots:
        sys.exit(f"package {ROOT_PACKAGE} not found in cargo metadata")
    seen: set[str] = set()
    stack = list(roots)
    while stack:
        pid = stack.pop()
        if pid in seen:
            continue
        seen.add(pid)
        for dep in nodes[pid]["deps"]:
            # Only dependencies that end up in the shipped binary (kind null = normal).
            if any(k["kind"] is None for k in dep["dep_kinds"]):
                stack.append(dep["pkg"])
    out = []
    for pid in seen:
        p = packages[pid]
        if p["source"] is None and p["name"].startswith(OWN_PREFIX):
            continue
        directory = pathlib.Path(p["manifest_path"]).parent
        out.append(
            {
                "ecosystem": "Rust",
                "name": p["name"],
                "version": p["version"],
                "license": p.get("license") or "(see licence file)",
                "url": p.get("repository") or p.get("homepage") or "",
                "texts": license_texts(directory),
            }
        )
    return out


def js_packages() -> list[dict]:
    data = json.loads(run(["pnpm", "licenses", "list", "--prod", "--json"], ROOT / "app"))
    out = []
    for license_id, entries in data.items():
        for e in entries:
            for version, path in zip(e["versions"], e["paths"]):
                out.append(
                    {
                        "ecosystem": "JavaScript",
                        "name": e["name"],
                        "version": version,
                        "license": license_id,
                        "url": e.get("homepage") or "",
                        "texts": license_texts(pathlib.Path(path)),
                    }
                )
    return out


def render(pkgs: list[dict]) -> str:
    pkgs.sort(key=lambda p: (p["ecosystem"], p["name"].lower(), p["version"]))
    groups: dict[str, dict] = {}
    missing = []
    for p in pkgs:
        if not p["texts"]:
            missing.append(p)
        for _, text in p["texts"]:
            key = hashlib.sha256(text.encode()).hexdigest()
            g = groups.setdefault(key, {"text": text, "users": []})
            label = f'{p["name"]} {p["version"]}'
            if label not in g["users"]:
                g["users"].append(label)

    lines = [
        "# Third-party notices",
        "",
        "<!-- GENERATED by packaging/legal/generate_notices.py. Do not edit by hand. -->",
        "",
        f"{app_name()} is free software licensed under the GNU Affero General Public License v3.0 or",
        "later (see `LICENSE`). It includes the third-party components listed below, each",
        "distributed under its own licence.",
        "",
        "## Components",
        "",
        "| Ecosystem | Package | Version | Licence | Source |",
        "|---|---|---|---|---|",
    ]
    for p in pkgs:
        lines.append(
            f'| {p["ecosystem"]} | {p["name"]} | {p["version"]} | {p["license"]} | {p["url"]} |'
        )
    lines += ["", f"Total: {len(pkgs)} components.", ""]
    if missing:
        lines += [
            "## Components without a bundled licence file",
            "",
            "These packages declare the SPDX licence shown above but ship no licence file; the",
            "standard text of that licence applies.",
            "",
        ]
        lines += [f'- {p["name"]} {p["version"]} ({p["license"]})' for p in missing]
        lines.append("")
    lines += ["## Licence texts", ""]
    ordered = sorted(groups.values(), key=lambda g: (g["users"][0].lower(), g["text"][:64]))
    for i, g in enumerate(ordered, 1):
        lines += [
            f"### Text {i}",
            "",
            "Used by: " + ", ".join(g["users"]),
            "",
            "```text",
            g["text"].replace("```", "'''"),
            "```",
            "",
        ]
    return "\n".join(lines)


def main() -> int:
    content = render(rust_packages() + js_packages())
    if "--check" in sys.argv:
        current = OUT.read_text(encoding="utf-8") if OUT.exists() else ""
        if current != content:
            print(f"{OUT.relative_to(ROOT)} is stale; run {pathlib.Path(__file__).name}")
            return 1
        return 0
    OUT.write_text(content, encoding="utf-8")
    print(f"wrote {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
