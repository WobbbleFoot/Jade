"""Writes what REAL Anki (anki PyPI package, 26.09.4) does when an .apkg is imported over a note
with the same GUID (APKG-MTIME-PARITY):
`crates/testkit/fixtures/parity/apkg_mtime.json` and `packages/apkg_mtime.apkg`.

    python3 -I tools/parity/gen_apkg_mtime.py <fixtures_dir>   # .../crates/testkit/fixtures/parity

Anki decides from the two mtimes only, never from the content
(`rslib/src/import_export/package/apkg/import/notes.rs:416-428`, `should_update` `:521-531`):
IfNewer writes when `existing < incoming`, Always when `existing != incoming`, Never never. A write
stores the incoming mtime and the import's usn (-1), even when the content is identical.

Every scenario starts from a fresh collection (stock note types removed, like the other package
fixtures) that already holds the package's note, sets the target note's `mod` to S + offset and its
`usn` to 7 (so a write is visible as usn -1 and no write as usn 7), optionally edits a field, then
imports the package again with the same mode. The fixture records the log counts, the note row, the
card count and the `OpChanges` flags Anki returned.

The output is deterministic: the source collection's ids and times are fixed by SQL before the
export, so two runs write byte-identical files.
"""

import json
import os
import sys
import tempfile

from anki.buildinfo import version as anki_version
from anki.collection import Collection, ExportAnkiPackageOptions, ImportAnkiPackageRequest
from anki.import_export_pb2 import ExportLimit, ImportAnkiPackageOptions

GUID = "mtimeguid"
SOURCE_MOD = 1_795_600_000
SOURCE_CRT = 1_795_597_200
TARGET_USN = 7
MODES = {"IfNewer": 0, "Always": 1, "Never": 2}
TARGETS = {"older": -100, "equal": 0, "newer": 100}
FLAGS = [
    "card", "note", "deck", "tag", "notetype", "config", "deck_config", "mtime",
    "browser_table", "browser_sidebar", "note_text", "study_queues",
]


def fresh_collection(path: str) -> Collection:
    col = Collection(path)
    for nt in list(col.models.all()):
        if len(col.models.all()) > 1:
            col.models.remove(nt["id"])
    last = col.models.all()[0]
    last["name"] = "Placeholder (unused)"
    col.models.save(last)
    return col


def write_source(tmp: str, pkg: str) -> None:
    """One Basic note (guid `mtimeguid`, tag `alpha`, mod S) exported as a latest-format package."""
    src = Collection(os.path.join(tmp, "src.anki2"))
    note = src.new_note(src.models.by_name("Basic"))
    note["Front"], note["Back"] = "front", "back"
    note.tags = ["alpha"]
    src.add_note(note, 1)
    # Fix everything the clock wrote, so the package is reproducible.
    db = src.db
    db.execute("update notes set id = 1001, guid = ?, mod = ?, usn = -1", GUID, SOURCE_MOD)
    db.execute("update cards set id = 100100, nid = 1001, mod = ?, usn = -1", SOURCE_MOD)
    db.execute("update col set crt = ?, mod = ?, scm = ?", SOURCE_CRT, SOURCE_MOD * 1000, SOURCE_MOD * 1000)
    src.export_anki_package(
        out_path=pkg,
        options=ExportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True, with_media=True, legacy=False),
        limit=ExportLimit(),
    )
    src.close()


def note_row(col: Collection) -> dict:
    guid, flds, tags, mod, usn = col.db.first("select guid, flds, tags, mod, usn from notes")
    return {"guid": guid, "fields": flds.split("\x1f"), "tags": sorted(tags.split()), "mod": mod, "usn": usn}


def run_import(col: Collection, pkg: str, mode: str) -> dict:
    options = ImportAnkiPackageOptions(update_notes=MODES[mode])
    resp = col.import_anki_package(ImportAnkiPackageRequest(package_path=pkg, options=options))
    log = resp.log
    return {
        "new": len(log.new),
        "updated": len(log.updated),
        "duplicate": len(log.duplicate),
        "conflicting": len(log.conflicting),
        "foundNotes": log.found_notes,
        "note": note_row(col),
        "cards": col.db.scalar("select count() from cards"),
        "changes": {flag: getattr(resp.changes, flag) for flag in FLAGS},
    }


def scenario(tmp: str, pkg: str, name: str, mode: str, offset: int, differs: bool, tags_only: bool) -> dict:
    col = fresh_collection(os.path.join(tmp, name.replace("/", "-") + ".anki2"))
    # The same mode as the second import: Anki stores the import options in the collection config
    # (`apkg/import/mod.rs:62-66`), and a change there would add `config` etc. to the flags.
    run_import(col, pkg, mode)
    col.db.execute("update notes set mod = ?, usn = ?", SOURCE_MOD + offset, TARGET_USN)
    if differs:
        col.db.execute("update notes set flds = ?", "front\x1ftarget back")
    if tags_only:
        col.db.execute("update notes set tags = ?", " beta ")
    out = run_import(col, pkg, mode)
    col.close()
    return {
        "name": name,
        "input": {"mode": mode, "targetMtimeOffset": offset, "targetUsn": TARGET_USN, "differs": differs, "tagsOnly": tags_only},
        "output": out,
    }


def twice(tmp: str, pkg: str, mode: str) -> dict:
    """The G3 idempotence case: a fresh target, the package imported, then imported again."""
    col = fresh_collection(os.path.join(tmp, f"twice-{mode}.anki2"))
    run_import(col, pkg, mode)
    out = run_import(col, pkg, mode)
    col.close()
    return {"name": f"twice/{mode}", "input": {"mode": mode, "twice": True}, "output": out}


def main(fixtures_dir: str) -> None:
    packages = os.path.join(fixtures_dir, "packages")
    os.makedirs(packages, exist_ok=True)
    pkg = os.path.abspath(os.path.join(packages, "apkg_mtime.apkg"))
    scenarios = []
    with tempfile.TemporaryDirectory() as tmp:
        write_source(tmp, pkg)
        for mode in MODES:
            for target, offset in TARGETS.items():
                for differs in (False, True):
                    content = "differs" if differs else "identical"
                    scenarios.append(scenario(tmp, pkg, f"{mode}/{content}/target-{target}", mode, offset, differs, False))
        scenarios.append(scenario(tmp, pkg, "IfNewer/tags-only/target-older", "IfNewer", TARGETS["older"], False, True))
        scenarios.append(twice(tmp, pkg, "IfNewer"))
        scenarios.append(twice(tmp, pkg, "Always"))
    doc = {
        "kind": "apkg_mtime",
        "ankiVersion": anki_version,
        "generator": "tools/parity/gen_apkg_mtime.py",
        "sourceMtime": SOURCE_MOD,
        "scenarios": scenarios,
    }
    with open(os.path.join(fixtures_dir, "apkg_mtime.json"), "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1, sort_keys=True)
        f.write("\n")


if __name__ == "__main__":
    main(sys.argv[1])
