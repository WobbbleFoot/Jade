#!/usr/bin/env python3
"""Packaging inputs that every OS's installer relies on (P16.02). Runs anywhere, no build needed.

  python3 packaging/smoke/repo_checks.py

Checks: the icon set is complete and is ours (not Tauri's template icon); file associations
and the deep-link scheme are configured; the Linux packages ask for the audio plugins; the
Windows uninstaller says what its checkbox deletes; the legal files that get bundled exist and are
non-trivial; no "Anki" in any OS-visible identity string.
"""

import hashlib
import json
import pathlib
import re
import sys
import xml.etree.ElementTree as ET

ROOT = pathlib.Path(__file__).resolve().parents[2]
TAURI = ROOT / "app" / "src-tauri"
MIME = "{http://www.freedesktop.org/standards/shared-mime-info}"

# sha256 of Tauri's template icons (as created by `tauri init`, P00.01). Ours must differ.
TEMPLATE_ICONS = {
    "icon.png": "b5d93c8ec365c08b11bd006e46a46e227c681d30bb295af3d017573bfc752a83",
    "icon.ico": "e38ca88e1d5490f3dcbc3c3fa525f7fcb7b80fff3cb2f3a4eb1b2d018c0915c1",
    "icon.icns": "3dc10493b7de48a61de58f768f8a5708d3a44a068c148cedf0502b9b9b71ba5d",
}

# The uninstaller's checkbox. windows.ps1 looks for the same text in the built uninstaller.
DELETE_DATA_TEXT = "Also delete all my decks, media and backups. This can't be undone."
DELETED_DATA = ["$APPDATA\\${BUNDLEID}", "$LOCALAPPDATA\\${BUNDLEID}"]
LANG_STRING = re.compile(r'^LangString (\w+) \$\{LANG_ENGLISH\} "(.*)"$', re.M)
LANG_STRING_BYTES = re.compile(rb'LangString (\w+) \$\{LANG_ENGLISH\} "([^\n]*)"')

errors: list[str] = []


def check(ok: bool, msg: str) -> None:
    print(("  ok    " if ok else "  FAIL  ") + msg)
    if not ok:
        errors.append(msg)


def main() -> int:
    conf = json.loads((TAURI / "tauri.conf.json").read_text(encoding="utf-8"))
    bundle = conf["bundle"]

    print("icons")
    for rel in bundle["icon"]:
        check((TAURI / rel).is_file(), f"bundle icon {rel} exists")
    for name, template in TEMPLATE_ICONS.items():
        path = TAURI / "icons" / name
        digest = hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else ""
        check(bool(digest) and digest != template, f"{name} is our own icon, not Tauri's template")
    check((ROOT / "packaging" / "icon" / "jade-icon.svg").is_file(), "icon master SVG exists")

    print("file associations and scheme")
    exts = sorted(e for a in bundle.get("fileAssociations", []) for e in a["ext"])
    check(exts == ["apkg", "colpkg"], f"associations are .apkg and .colpkg (got {exts})")
    for a in bundle.get("fileAssociations", []):
        check(bool(a.get("mimeType")), f"{a['ext']} has a MIME type (Linux .desktop MimeType)")
    # Linux knows a type only by its definition; the .desktop entry just names it (LINUX-MIME).
    linux = json.loads((TAURI / "tauri.linux.conf.json").read_text(encoding="utf-8"))["bundle"]["linux"]
    for fmt in ("deb", "rpm", "appimage"):
        src = linux[fmt]["files"].get("/usr/share/mime/packages/jade-flashcards.xml", "")
        types = ET.parse(TAURI / src).getroot() if src else ET.Element("missing")
        found = {t.get("type"): t for t in types.iter(f"{MIME}mime-type")}
        for a in bundle.get("fileAssociations", []):
            t = found.get(a.get("mimeType"))
            globs = [g.get("pattern") for g in t.iter(f"{MIME}glob")] if t is not None else []
            check(globs == [f"*.{e}" for e in a["ext"]], f"the .{fmt} defines {a.get('mimeType')} as {a['ext']}")
    # The bundler's own launcher entry has a bare Exec, which drops links and files (START-LINKS).
    for fmt in ("deb", "rpm"):
        template = linux[fmt].get("desktopTemplate")
        lines = (TAURI / template).read_text(encoding="utf-8").splitlines() if template else []
        check("Exec={{exec}} %U" in lines, f"the .{fmt} launcher passes links and files on")
    schemes = conf.get("plugins", {}).get("deep-link", {}).get("desktop", {}).get("schemes", [])
    check(schemes == ["jade"], f"deep-link scheme is jade (got {schemes})")

    # WebKitGTK plays card sounds through GStreamer: the base set holds ogg, vorbis and opus, the good
    # set wav, mp3 and the automatic audio output (LINUX-AUDIO-DEPS).
    print("linux audio")
    for fmt, prefix in (("deb", "gstreamer1.0"), ("rpm", "gstreamer1")):
        depends = bundle["linux"][fmt].get("depends", [])
        for part in ("base", "good"):
            check(f"{prefix}-plugins-{part}" in depends, f"the .{fmt} depends on {prefix}-plugins-{part}")
    # An AppImage declares no dependencies, so it has to carry the plugins itself.
    media = bundle["linux"].get("appimage", {}).get("bundleMediaFramework")
    check(media is True, "the AppImage carries the audio plugins (bundleMediaFramework)")

    print("windows uninstaller")
    nsis = bundle["windows"]["nsis"]
    texts = TAURI / nsis.get("customLanguageFiles", {}).get("English", "missing")
    ours = dict(LANG_STRING.findall(texts.read_text(encoding="utf-8"))) if texts.is_file() else {}
    check(nsis.get("languages") == ["English"] and bool(ours), "the installer has our English texts, no other language")
    check(ours.get("deleteAppData") == DELETE_DATA_TEXT, "the checkbox says that it deletes decks, media and backups")
    # Tauri's own texts and template, from the CLI that builds the installer. A new CLI may need a new
    # text, or delete something else.
    clis = [p.read_bytes() for p in (ROOT / "app/node_modules/.pnpm").glob("@tauri-apps+cli-*/**/cli.*.node")]
    if not clis:
        print("  --    no Tauri CLI installed, its installer texts not compared")
    for cli in clis:
        theirs = {k.decode() for k, _ in LANG_STRING_BYTES.findall(cli)}
        check(bool(theirs) and theirs == set(ours), f"our texts are the ones this CLI needs (differ: {sorted(theirs ^ set(ours))})")
        deleted = sorted({d.decode() for d in re.findall(rb'RmDir /r "([^"]+)"', cli)})
        check(deleted == DELETED_DATA, f"with the checkbox on, only this app id's folders go (got {deleted})")

    print("legal files")
    resources = bundle.get("resources", {})
    targets = set(resources.values()) if isinstance(resources, dict) else set()
    for target in ("legal/LICENSE", "legal/THIRD_PARTY_NOTICES.md"):
        check(target in targets, f"{target} is bundled")
    for src in resources if isinstance(resources, dict) else []:
        path = (TAURI / src).resolve()
        check(path.is_file() and path.stat().st_size > 1000, f"{src} exists and is non-trivial")
    lic = (ROOT / "LICENSE").read_text(encoding="utf-8")
    check("GNU AFFERO GENERAL PUBLIC LICENSE" in lic, "LICENSE is the AGPL")
    check(bundle.get("license") == "AGPL-3.0-or-later", "bundle licence is AGPL-3.0-or-later")

    print("identity")
    visible = [conf["productName"], conf["identifier"], bundle.get("publisher", ""), bundle.get("shortDescription", "")]
    visible += [a["name"] for a in bundle.get("fileAssociations", [])]
    check(all("anki" not in v.lower() for v in visible), "no 'Anki' in OS-visible names")

    if errors:
        print(f"\nrepo_checks: {len(errors)} failure(s)")
        return 1
    print("\nrepo_checks: ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
