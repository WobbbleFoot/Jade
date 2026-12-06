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
export, so two runs write the same JSON (the .apkg zips carry the run's file dates).

APKG-NOTETYPE-ALWAYS-MTIME adds `notetypeScenarios`: the same note's type in three packages
(`packages/apkg_nt_mtime_v0|v1|v2.apkg`, note type mtime T0 < T1 < T2, each with its own front
template), all before the run's clock. A fresh collection imports v1 with `update_notetypes`
IfNewer / Always / Never (and, APKG-MERGE-NOTETYPE-REWRITE, each of the three with
`merge_notetypes`), then the note type's and its templates' usn are set to 7, and v0, v1 or v2
is imported with the same options. Each import records the stored note type mtime + usn, the
templates' mtime + usn + front, and the `notetype` flag. A stored time at or after the import's
start is written as "now". In merge mode Anki rewrites the merged type on every import, whatever
the update mode (`update_or_merge_notetype` -> `update_notetype(.., true)`,
apkg/import/notes.rs:228-253): note type mtime now, usn -1; the templates keep the saved
struct's mtimes and usns (the package's when its version is taken, else ours).

APKG-NOTETYPE-UPDATE-NAME adds `notetypeNameScenarios` (n1-n6): after v1 is imported, our note
type is renamed to "Mine" by SQL (mtime T1 kept, usn 7), and for n4 the collection's other note
type takes the package's name ("Basic"); then v1 or v2 is imported again. Each records the stored
name, mtime, usn and all note type names after the second import, to show whether an update keeps
our name or takes the package's (made unique with "+", `ensure_notetype_name_unique`).
"""

import json
import os
import sys
import tempfile
import time

from anki.buildinfo import version as anki_version
from anki.collection import Collection, ExportAnkiPackageOptions, ImportAnkiPackageRequest
from anki.import_export_pb2 import ExportLimit, ImportAnkiPackageOptions

GUID = "mtimeguid"
SOURCE_MOD = 1_795_600_000
SOURCE_CRT = 1_795_597_200
TARGET_USN = 7
MODES = {"IfNewer": 0, "Always": 1, "Never": 2}
TARGETS = {"older": -100, "equal": 0, "newer": 100}
NT_ID = 1_790_000_000_000
NT_MTIMES = {"v0": SOURCE_MOD - 2000, "v1": SOURCE_MOD - 1000, "v2": SOURCE_MOD}
NT_MODES = [
    ("IfNewer", False), ("Always", False), ("Never", False), ("Always", True), ("IfNewer", True), ("Never", True),
]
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


def write_notetype_sources(tmp: str, packages: str) -> dict:
    """One Basic note in a note type with a fixed id; exported three times, each with its own
    front template and note type + template mtime (NT_MTIMES). Returns version -> path."""
    src = Collection(os.path.join(tmp, "nt-src.anki2"))
    note = src.new_note(src.models.by_name("Basic"))
    note["Front"], note["Back"] = "front", "back"
    src.add_note(note, 1)
    db = src.db
    old = note.note_type()["id"]
    db.execute("update notes set id = 1001, guid = ?, mod = ?, usn = -1, mid = ?", GUID, SOURCE_MOD, NT_ID)
    db.execute("update cards set id = 100100, nid = 1001, mod = ?, usn = -1", SOURCE_MOD)
    db.execute("update notetypes set id = ? where id = ?", NT_ID, old)
    db.execute("update fields set ntid = ? where ntid = ?", NT_ID, old)
    db.execute("update templates set ntid = ? where ntid = ?", NT_ID, old)
    db.execute("update col set crt = ?, mod = ?, scm = ?", SOURCE_CRT, SOURCE_MOD * 1000, SOURCE_MOD * 1000)
    paths = {}
    for version, mtime in NT_MTIMES.items():
        src.models._clear_cache()
        nt = src.models.get(NT_ID)
        nt["tmpls"][0]["qfmt"] = "{{Front}} " + version
        src.models.save(nt)
        db.execute("update notetypes set mtime_secs = ?, usn = -1 where id = ?", mtime, NT_ID)
        db.execute("update templates set mtime_secs = ?, usn = -1 where ntid = ?", mtime, NT_ID)
        path = os.path.abspath(os.path.join(packages, f"apkg_nt_mtime_{version}.apkg"))
        src.export_anki_package(
            out_path=path,
            options=ExportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True, with_media=True, legacy=False),
            limit=ExportLimit(),
        )
        paths[version] = path
    src.close()
    return paths


def notetype_state(col: Collection, start: int) -> dict:
    def when(t: int):
        return "now" if t >= start else t

    col.models._clear_cache()
    mtime, usn = col.db.first("select mtime_secs, usn from notetypes where id = ?", NT_ID)
    tmpls = col.db.all("select ord, mtime_secs, usn from templates where ntid = ? order by ord", NT_ID)
    fronts = [t["qfmt"] for t in col.models.get(NT_ID)["tmpls"]]
    return {
        "mtime": when(mtime),
        "usn": usn,
        "templates": [{"mtime": when(m), "usn": u, "front": fronts[o]} for o, m, u in tmpls],
        "notetypes": col.db.scalar("select count() from notetypes"),
    }


def notetype_import(col: Collection, pkg: str, mode: str, merge: bool) -> dict:
    options = ImportAnkiPackageOptions(update_notetypes=MODES[mode], merge_notetypes=merge)
    start = int(time.time())
    resp = col.import_anki_package(ImportAnkiPackageRequest(package_path=pkg, options=options))
    return {"notetype": notetype_state(col, start), "changedNotetype": resp.changes.notetype}


def notetype_scenarios(tmp: str, pkgs: dict) -> list:
    out = []
    for mode, merge in NT_MODES:
        for second in ("v1", "v2", "v0"):
            name = f"{mode}{'+merge' if merge else ''}/v1-then-{second}"
            col = fresh_collection(os.path.join(tmp, "nt-" + name.replace("/", "-").replace("+", "-") + ".anki2"))
            first = notetype_import(col, pkgs["v1"], mode, merge)
            col.db.execute("update notetypes set usn = ? where id = ?", TARGET_USN, NT_ID)
            col.db.execute("update templates set usn = ? where ntid = ?", TARGET_USN, NT_ID)
            # Reopened: the backend's note type cache (which `_clear_cache()` doesn't reach) would
            # still hold usn -1, and a merge saves the type it reads from there.
            path = col.path
            col.close()
            col = Collection(path)
            again = notetype_import(col, pkgs[second], mode, merge)
            col.close()
            out.append({
                "name": name,
                "input": {"mode": mode, "merge": merge, "first": "v1", "second": second, "targetUsn": TARGET_USN},
                "first": first,
                "second": again,
            })
    return out


# (name, mode, merge, second package, another note type already holds the package's name)
NAME_SCENARIOS = [
    ("n1/IfNewer/v2", "IfNewer", False, "v2", False),
    ("n2/Always/v2", "Always", False, "v2", False),
    ("n3/Never/v2", "Never", False, "v2", False),
    ("n4/IfNewer/v2/name-taken", "IfNewer", False, "v2", True),
    ("n5/IfNewer/v1", "IfNewer", False, "v1", False),
    ("n6/Always+merge/v2", "Always", True, "v2", False),
]


def notetype_name_scenarios(tmp: str, pkgs: dict) -> list:
    out = []
    for name, mode, merge, second, taken in NAME_SCENARIOS:
        col = fresh_collection(os.path.join(tmp, "ntname-" + name.replace("/", "-").replace("+", "-") + ".anki2"))
        options = ImportAnkiPackageOptions(update_notetypes=MODES[mode], merge_notetypes=merge)
        col.import_anki_package(ImportAnkiPackageRequest(package_path=pkgs["v1"], options=options))
        package_name = col.db.scalar("select name from notetypes where id = ?", NT_ID)
        col.db.execute("update notetypes set name = 'Mine', usn = ? where id = ?", TARGET_USN, NT_ID)
        col.db.execute("update templates set usn = ? where ntid = ?", TARGET_USN, NT_ID)
        if taken:
            col.db.execute("update notetypes set name = ? where id != ?", package_name, NT_ID)
        # Reopened, as in notetype_scenarios: the backend's note type cache would still hold the
        # package's name and usn -1 (PARITY-GEN-CACHE-AUDIT).
        col.close()
        col.reopen()
        start = int(time.time())
        resp = col.import_anki_package(ImportAnkiPackageRequest(package_path=pkgs[second], options=options))
        col.models._clear_cache()
        stored, mtime, usn = col.db.first("select name, mtime_secs, usn from notetypes where id = ?", NT_ID)
        names = sorted(col.db.list("select name from notetypes"))
        col.close()
        out.append({
            "name": name,
            "input": {
                "mode": mode, "merge": merge, "first": "v1", "second": second, "localName": "Mine",
                "packageName": package_name, "nameTaken": taken, "targetUsn": TARGET_USN,
            },
            "output": {
                "name": stored,
                "mtime": "now" if mtime >= start else mtime,
                "usn": usn,
                "names": names,
                "changedNotetype": resp.changes.notetype,
            },
        })
    return out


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
        nt_pkgs = write_notetype_sources(tmp, packages)
        nt_scenarios = notetype_scenarios(tmp, nt_pkgs)
        name_scenarios = notetype_name_scenarios(tmp, nt_pkgs)
    doc = {
        "kind": "apkg_mtime",
        "ankiVersion": anki_version,
        "generator": "tools/parity/gen_apkg_mtime.py",
        "sourceMtime": SOURCE_MOD,
        "scenarios": scenarios,
        "notetypeId": NT_ID,
        "notetypeMtimes": NT_MTIMES,
        "notetypeScenarios": nt_scenarios,
        "notetypeNameScenarios": name_scenarios,
    }
    with open(os.path.join(fixtures_dir, "apkg_mtime.json"), "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1, sort_keys=True)
        f.write("\n")


if __name__ == "__main__":
    main(sys.argv[1])
