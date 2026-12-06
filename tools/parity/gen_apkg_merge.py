"""Writes what REAL Anki (anki PyPI package, 26.09.4) does when an .apkg is imported with
"merge note types" on (MERGE-NOTETYPES-a): `crates/testkit/fixtures/parity/packages/
apkg_merge.json` and `packages/apkg_merge_*.apkg`.

    python3 -I tools/parity/gen_apkg_merge.py <fixtures_dir>   # .../crates/testkit/fixtures/parity

Every package is copied from one source collection (note type "Basic (and reversed card)", id
NOTETYPE_ID; note `mguid1` Front "front" / Back "back"), so note type, field and template ids
match (`rslib/src/notetype/merge.rs:88-107`). Each edited package has a newer note type mtime and
newer note mtimes.
- `v1`: the source as is.
- `added`: a field "Extra" appended; `mguid1` gets Extra "extra"; a new note `mguid2`.
- `swapped`: fields reordered to Back, Front; a new note `mguid2` (Back "b2", Front "f2").
- `template_first`: a third template "Card 3" (front `3: {{Back}}`) moved to the first position;
  a new note `mguid2` whose Card 3 card is a review card (ivl 7).
- `v1_cloze`: the source with the note type made a cloze type (kind conflict), with a media file.
- `renamed`: the note type renamed "Two-way (renamed)".
- `added_v3`: `added` again (same ids), 100 s newer.
- `other`: the type under another id (OTHER_ID, named the same), `mguid1` removed and a note
  `mguid2` (Front "zf", Back "zb") added, 50 s newer.

Scenarios (fresh collection, stock note types removed; merge_notetypes on, update_notes and
update_notetypes Always, with scheduling):
- `addedField`: v1, then `added`.
- `swappedFields`: v1, then `swapped`.
- `templateFirst`: v1, then `template_first`.
- `localField`: v1, a field "Local" added in the target, then v1 again (merge never removes).
- `clozeConflict`: v1, then `v1_cloze` -> the import fails (NotetypeKindMergeConflict) and
  nothing changes.
- `localPlusAdded`: v1, a field "Local" added in the target, then `added` (MERGE-LOCAL-FIELD-TRACE).
MERGE-NOTETYPES-b (a step written `<package>?noMerge` imports with merge_notetypes off):
- `foldEarlierCopy`: v1 and `added` without merging (`added` is copied), then `added_v3`: the
  copy is folded into the type (`update_or_merge_notetype` siblings, notes.rs:229-293).
- `foldTwoCopies`: as above with `swapped` copied too (a second copy, without notes).
- `guidOnOtherType`: v1, `other` (its note `mguid2` sits on OTHER_ID), then `swapped`, whose
  `mguid2` is on the source type: our note moves to it (`resolve_notetype_conflicts`,
  notes.rs:356-403, with the chained field map), and the emptied type is deleted (:509-517).
  Not a scenario: had `other` added a field, real Anki fails that import (InvalidInput). Its
  `update_notetype(incoming, original_existing)` (:384) compares the source type with OUR other
  type, so the source type's own notes keep their old field count.
"""

import json
import os
import shutil
import sys
import tempfile

from anki.buildinfo import version as anki_version
from anki.collection import Collection, ExportAnkiPackageOptions, ImportAnkiPackageRequest
from anki.import_export_pb2 import ExportLimit, ImportAnkiPackageOptions

NOTETYPE = "Basic (and reversed card)"
NOTETYPE_ID = 1_795_800_000_001
SOURCE_MOD = 1_795_800_000
NEWER = SOURCE_MOD + 100
OTHER_ID = 1_795_800_000_002
ALWAYS = 1


def write_base(path: str) -> None:
    src = Collection(path)
    nt = src.models.by_name(NOTETYPE)
    note = src.new_note(nt)
    note["Front"], note["Back"] = "front", "back"
    src.add_note(note, 1)
    db = src.db
    db.execute("update notes set id = 4001, guid = 'mguid1', mod = ?, usn = -1", SOURCE_MOD)
    db.execute("update cards set nid = 4001, mod = ?, usn = -1", SOURCE_MOD)
    db.execute("update cards set id = 400100 + ord")
    old = nt["id"]
    db.execute("update notetypes set id = ?, mtime_secs = ? where id = ?", NOTETYPE_ID, SOURCE_MOD, old)
    db.execute("update fields set ntid = ? where ntid = ?", NOTETYPE_ID, old)
    db.execute("update templates set ntid = ? where ntid = ?", NOTETYPE_ID, old)
    db.execute("update notes set mid = ?", NOTETYPE_ID)
    src.close()


def write_source(tmp: str, name: str, edit) -> Collection:
    path = os.path.join(tmp, f"src-{name}.anki2")
    shutil.copyfile(os.path.join(tmp, "base.anki2"), path)
    src = Collection(path)
    edit(src)
    return src


def export(src: Collection, pkg: str) -> None:
    src.export_anki_package(
        out_path=pkg,
        options=ExportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True, with_media=True, legacy=False),
        limit=ExportLimit(),
    )
    src.close()


def newer(src: Collection) -> None:
    src.db.execute("update notetypes set mtime_secs = ? where id = ?", NEWER, NOTETYPE_ID)
    src.db.execute("update notes set mod = ?", NEWER)


def add_note(src: Collection, guid: str, values: dict) -> None:
    note = src.new_note(src.models.get(NOTETYPE_ID))
    for k, v in values.items():
        note[k] = v
    src.add_note(note, 1)
    src.db.execute("update notes set guid = ? where id = ?", guid, note.id)


def no_edit(src: Collection) -> None:
    pass


def added(src: Collection) -> None:
    nt = src.models.get(NOTETYPE_ID)
    src.models.add_field(nt, src.models.new_field("Extra"))
    src.models.save(nt)
    note = src.get_note(4001)
    note["Extra"] = "extra"
    src.update_note(note)
    add_note(src, "mguid2", {"Front": "f2", "Back": "b2", "Extra": "e2"})
    newer(src)


def swapped(src: Collection) -> None:
    nt = src.models.get(NOTETYPE_ID)
    src.models.reposition_field(nt, nt["flds"][1], 0)
    src.models.save(nt)
    add_note(src, "mguid2", {"Front": "f2", "Back": "b2"})
    newer(src)


def template_first(src: Collection) -> None:
    nt = src.models.get(NOTETYPE_ID)
    t = src.models.new_template("Card 3")
    t["qfmt"], t["afmt"] = "3: {{Back}}", "{{FrontSide}}<hr id=answer>{{Front}}"
    src.models.add_template(nt, t)
    src.models.save(nt)
    nt = src.models.get(NOTETYPE_ID)
    src.models.reposition_template(nt, nt["tmpls"][2], 0)
    src.models.save(nt)
    # A new note whose "Card 3" card (package ord 0) is a review card, so a card that lands on
    # the wrong template is visible.
    add_note(src, "mguid2", {"Front": "f2", "Back": "b2"})
    nid = src.db.scalar("select id from notes where guid = 'mguid2'")
    src.db.execute(
        "update cards set type = 2, queue = 2, ivl = 7, due = 5, factor = 2500 where nid = ? and ord = 0",
        nid,
    )
    cid = src.db.scalar("select id from cards where nid = ? and ord = 0", nid)
    src.db.execute(
        "insert into revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type)"
        " values (1795790000000, ?, -1, 3, 7, 1, 2500, 6000, 1)",
        cid,
    )
    newer(src)


def make_cloze(src: Collection) -> None:
    nt = src.models.get(NOTETYPE_ID)
    src.models.remove_template(nt, nt["tmpls"][1])
    src.models.save(nt)
    nt = src.models.get(NOTETYPE_ID)
    nt["type"] = 1
    nt["tmpls"][0]["qfmt"] = "{{cloze:Front}}"
    nt["tmpls"][0]["afmt"] = "{{cloze:Front}}<br>{{Back}}"
    src.models.save(nt)
    note = src.get_note(4001)
    name = src.media.write_data("merge-conflict.png", b"\x89PNG\r\n\x1a\nmerge-conflict")
    note["Front"] = "{{c1::front}}"
    note["Back"] = f'<img src="{name}">'
    src.update_note(note)
    newer(src)


def renamed(src: Collection) -> None:
    nt = src.models.get(NOTETYPE_ID)
    nt["name"] = "Two-way (renamed)"
    src.models.save(nt)
    newer(src)


def other(src: Collection) -> None:
    db = src.db
    db.execute("update notetypes set id = ? where id = ?", OTHER_ID, NOTETYPE_ID)
    db.execute("update fields set ntid = ? where ntid = ?", OTHER_ID, NOTETYPE_ID)
    db.execute("update templates set ntid = ? where ntid = ?", OTHER_ID, NOTETYPE_ID)
    db.execute("update notes set mid = ?", OTHER_ID)
    src.models._clear_cache()
    src.remove_notes([4001])
    note = src.new_note(src.models.get(OTHER_ID))
    note["Front"], note["Back"] = "zf", "zb"
    src.add_note(note, 1)
    db.execute("update notes set guid = 'mguid2', mod = ? where id = ?", SOURCE_MOD + 50, note.id)
    db.execute("update notetypes set mtime_secs = ? where id = ?", SOURCE_MOD + 50, OTHER_ID)


def added_v3(tmp: str) -> Collection:
    """`added` again, from a copy of its own source (same field ids), 100 s newer."""
    path = os.path.join(tmp, "src-added3.anki2")
    shutil.copyfile(os.path.join(tmp, "src-added.anki2"), path)
    src = Collection(path)
    src.db.execute("update notetypes set mtime_secs = ? where id = ?", NEWER + 100, NOTETYPE_ID)
    src.db.execute("update notes set mod = ?", NEWER + 100)
    return src


def fresh_collection(path: str) -> Collection:
    col = Collection(path)
    for nt in list(col.models.all()):
        if len(col.models.all()) > 1:
            col.models.remove(nt["id"])
    last = col.models.all()[0]
    last["name"] = "Placeholder (unused)"
    col.models.save(last)
    return col


IF_NEWER = 0


def run_import(col: Collection, pkg: str, update_notetypes: int = ALWAYS, merge: bool = True) -> str:
    options = ImportAnkiPackageOptions(
        with_scheduling=True, merge_notetypes=merge, update_notes=ALWAYS, update_notetypes=update_notetypes
    )
    try:
        col.import_anki_package(ImportAnkiPackageRequest(package_path=pkg, options=options))
        return "ok"
    except Exception as e:  # the kind conflict
        return type(e).__name__


def state(col: Collection) -> dict:
    # pylib caches note types; the importer changes them behind its back (MERGE-LOCAL-FIELD-TRACE).
    col.models._clear_cache()
    notetypes = []
    for nt in sorted(col.models.all(), key=lambda m: m["id"]):
        if nt["name"] == "Placeholder (unused)":
            continue
        notetypes.append({
            "isSource": nt["id"] == NOTETYPE_ID,
            "name": nt["name"],
            "kind": nt["type"],
            "fieldNames": [f["name"] for f in nt["flds"]],
            "templateNames": [t["name"] for t in nt["tmpls"]],
        })
    notes = []
    for nid, guid, mid in col.db.all("select id, guid, mid from notes order by guid"):
        note = col.get_note(nid)
        nt = col.models.get(mid)
        cards = [
            {
                "ord": o,
                "template": nt["tmpls"][o]["name"],
                "ivl": ivl,
                "due": due,
                "revlog": col.db.scalar("select count() from revlog where cid = ?", cid),
            }
            for (cid, o, ivl, due) in col.db.all(
                "select id, ord, ivl, due from cards where nid = ? order by ord", nid
            )
        ]
        notes.append({
            "guid": guid,
            "onSource": mid == NOTETYPE_ID,
            "notetype": nt["name"],
            "fields": dict(zip([f["name"] for f in nt["flds"]], note.fields)),
            "cards": cards,
        })
    return {"notetypes": notetypes, "notes": notes}


def scenario(tmp: str, name: str, steps: list) -> dict:
    """`steps`: (label, action) pairs. The scm baseline is read after every step but the last,
    so `schemaMarked` says whether the final step marked the schema."""
    col = fresh_collection(os.path.join(tmp, f"target-{name}.anki2"))
    results = []
    scm = None
    for i, (_, action) in enumerate(steps):
        results.append(action(col))
        if i < len(steps) - 1:
            scm = col.db.scalar("select scm from col")
    out = state(col)
    out["schemaMarked"] = col.db.scalar("select scm from col") != scm
    out["results"] = results
    col.close()
    return {"name": name, "steps": [label for label, _ in steps], "output": out}


def imp(path: str, update_notetypes: int = ALWAYS):
    label = os.path.basename(path) + ("?ifNewer" if update_notetypes == IF_NEWER else "")
    return (label, lambda col: run_import(col, path, update_notetypes))


def imp_no_merge(path: str):
    return (os.path.basename(path) + "?noMerge", lambda col: run_import(col, path, merge=False))


def local_field(col: Collection) -> str:
    nt = col.models.get(NOTETYPE_ID)
    col.models.add_field(nt, col.models.new_field("Local"))
    col.models.save(nt)
    return "local edit"


def local_mtime(col: Collection) -> str:
    col.db.execute("update notetypes set mtime_secs = 1900000000 where id = ?", NOTETYPE_ID)
    # Reopened: the backend's note type cache (which `_clear_cache()` doesn't reach) still holds
    # the old mtime, and the import reads the target's types from there (PARITY-GEN-CACHE-AUDIT).
    col.close()
    col.reopen()
    return "local edit"


LOCAL_FIELD = ("local:addField:Local", local_field)
LOCAL_MTIME = ("local:ntMtime:1900000000", local_mtime)


def main(fixtures_dir: str) -> None:
    packages = os.path.join(fixtures_dir, "packages")
    os.makedirs(packages, exist_ok=True)

    def pkg(name: str) -> str:
        return os.path.abspath(os.path.join(packages, f"apkg_merge_{name}.apkg"))

    with tempfile.TemporaryDirectory() as tmp:
        write_base(os.path.join(tmp, "base.anki2"))
        export(write_source(tmp, "v1", no_edit), pkg("v1"))
        export(write_source(tmp, "added", added), pkg("added"))
        export(write_source(tmp, "swapped", swapped), pkg("swapped"))
        export(write_source(tmp, "tfirst", template_first), pkg("template_first"))
        export(write_source(tmp, "cloze", make_cloze), pkg("v1_cloze"))
        export(write_source(tmp, "renamed", renamed), pkg("renamed"))
        export(added_v3(tmp), pkg("added_v3"))
        export(write_source(tmp, "other", other), pkg("other"))
        scenarios = [
            scenario(tmp, "addedField", [imp(pkg("v1")), imp(pkg("added"))]),
            scenario(tmp, "swappedFields", [imp(pkg("v1")), imp(pkg("swapped"))]),
            scenario(tmp, "templateFirst", [imp(pkg("v1")), imp(pkg("template_first"))]),
            scenario(tmp, "localField", [imp(pkg("v1")), LOCAL_FIELD, imp(pkg("v1"))]),
            scenario(tmp, "clozeConflict", [imp(pkg("v1")), imp(pkg("v1_cloze"))]),
            scenario(tmp, "renamedType", [imp(pkg("v1")), imp(pkg("renamed"))]),
            scenario(
                tmp,
                "ifNewerOursMerged",
                [imp(pkg("v1")), LOCAL_MTIME, imp(pkg("added"), IF_NEWER)],
            ),
            scenario(tmp, "localPlusAdded", [imp(pkg("v1")), LOCAL_FIELD, imp(pkg("added"))]),
            scenario(
                tmp,
                "foldEarlierCopy",
                [imp_no_merge(pkg("v1")), imp_no_merge(pkg("added")), imp(pkg("added_v3"))],
            ),
            scenario(
                tmp,
                "foldTwoCopies",
                [
                    imp_no_merge(pkg("v1")),
                    imp_no_merge(pkg("added")),
                    imp_no_merge(pkg("swapped")),
                    imp(pkg("added_v3")),
                ],
            ),
            scenario(tmp, "guidOnOtherType", [imp(pkg("v1")), imp(pkg("other")), imp(pkg("swapped"))]),
        ]
    doc = {
        "kind": "apkg_merge",
        "ankiVersion": anki_version,
        "generator": "tools/parity/gen_apkg_merge.py",
        "scenarios": scenarios,
    }
    with open(os.path.join(packages, "apkg_merge.json"), "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1, sort_keys=True)
        f.write("\n")


if __name__ == "__main__":
    main(sys.argv[1])
