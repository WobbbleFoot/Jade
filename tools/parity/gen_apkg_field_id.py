"""Writes what REAL Anki (anki PyPI package, 26.09.4) does when an .apkg brings a note type whose
fields or templates were renamed or added (APKG-FIELD-ID-MATCH), without merging:
`crates/testkit/fixtures/parity/packages/apkg_field_id.json` and `packages/apkg_field_id_*.apkg`.

    python3 -I tools/parity/gen_apkg_field_id.py <fixtures_dir>   # .../crates/testkit/fixtures/parity

Packages (one source note, guid `fidguid`, of "Basic": Front "front", Back "back"; every package
is copied from one source collection, so note type, field and template ids match):
- `apkg_field_id_v1.apkg`: the source as is (latest format).
- `apkg_field_id_rename_field.apkg`: field "Back" renamed "Answer" (same field id), newer mtime.
- `apkg_field_id_rename_field_legacy.apkg`: the same, exported as schema 11 (legacy).
- `apkg_field_id_rename_template.apkg`: template "Card 1" renamed "Recto" (same id), newer mtime.
- `apkg_field_id_added.apkg`: a field "Extra" added (a new id), newer mtime.

Scenarios (each in a fresh collection with the stock note types removed; merge_notetypes off,
update_notetypes Always):
- `renameField`, `renameFieldLegacy`, `renameTemplate`: v1, then the rename -> Anki matches by id
  (`rslib/src/notetype/merge.rs:88-107`, `apkg/import/notes.rs:594-607`) and updates the note
  type in place: one note type, renamed.
- `addedOnce`: v1, then `added` -> a different schema: a copy under a new id with
  `originalId` = the source id (`notes.rs:138-180`).
- `addedTwice`: v1, then `added` twice -> the second import reuses that copy
  (`get_previously_duplicated_notetype`, `notes.rs:183-192`): still two note types.

The JSON is deterministic apart from the ids it records from the source (they are the package's,
so regenerate the JSON and the .apkg files together).
"""

import json
import os
import shutil
import sys
import tempfile

from anki.buildinfo import version as anki_version
from anki.collection import Collection, ExportAnkiPackageOptions, ImportAnkiPackageRequest
from anki.import_export_pb2 import ExportLimit, ImportAnkiPackageOptions

GUID = "fidguid"
NOTETYPE = "Basic"
SOURCE_MOD = 1_795_700_000
NT_MOD = 1_795_700_000
NOTETYPE_ID = 1_795_700_000_001
ALWAYS = 1


def write_base(path: str) -> None:
    src = Collection(path)
    note = src.new_note(src.models.by_name(NOTETYPE))
    note["Front"], note["Back"] = "front", "back"
    src.add_note(note, 1)
    db = src.db
    db.execute("update notes set id = 3001, guid = ?, mod = ?, usn = -1", GUID, SOURCE_MOD)
    db.execute("update cards set id = 300100, nid = 3001, mod = ?, usn = -1", SOURCE_MOD)
    old = src.models.by_name(NOTETYPE)["id"]
    db.execute("update notetypes set id = ?, mtime_secs = ? where id = ?", NOTETYPE_ID, NT_MOD, old)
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


def export(src: Collection, pkg: str, legacy: bool) -> None:
    src.export_anki_package(
        out_path=pkg,
        options=ExportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True, with_media=True, legacy=legacy),
        limit=ExportLimit(),
    )
    src.close()


def set_nt_mod(src: Collection, mod: int) -> None:
    src.db.execute("update notetypes set mtime_secs = ? where id = ?", mod, NOTETYPE_ID)


def no_edit(src: Collection) -> None:
    pass


def rename_field(src: Collection) -> None:
    nt = src.models.get(NOTETYPE_ID)
    src.models.rename_field(nt, nt["flds"][1], "Answer")
    src.models.save(nt)
    set_nt_mod(src, NT_MOD + 100)


def rename_template(src: Collection) -> None:
    nt = src.models.get(NOTETYPE_ID)
    nt["tmpls"][0]["name"] = "Recto"
    src.models.save(nt)
    set_nt_mod(src, NT_MOD + 100)


def add_field(src: Collection) -> None:
    nt = src.models.get(NOTETYPE_ID)
    src.models.add_field(nt, src.models.new_field("Extra"))
    src.models.save(nt)
    set_nt_mod(src, NT_MOD + 100)


def fresh_collection(path: str) -> Collection:
    col = Collection(path)
    for nt in list(col.models.all()):
        if len(col.models.all()) > 1:
            col.models.remove(nt["id"])
    last = col.models.all()[0]
    last["name"] = "Placeholder (unused)"
    col.models.save(last)
    return col


def run_import(col: Collection, pkg: str) -> None:
    options = ImportAnkiPackageOptions(with_scheduling=True, update_notetypes=ALWAYS, merge_notetypes=False)
    col.import_anki_package(ImportAnkiPackageRequest(package_path=pkg, options=options))


def state(col: Collection) -> dict:
    notetypes = []
    for nt in sorted(col.models.all(), key=lambda m: m["id"]):
        if nt["name"] == "Placeholder (unused)":
            continue
        notetypes.append({
            "isSource": nt["id"] == NOTETYPE_ID,
            "originalId": nt.get("originalId"),
            "fieldNames": [f["name"] for f in nt["flds"]],
            "fieldIds": [f.get("id") for f in nt["flds"]],
            "templateNames": [t["name"] for t in nt["tmpls"]],
            "templateIds": [t.get("id") for t in nt["tmpls"]],
            "notes": col.db.scalar("select count() from notes where mid = ?", nt["id"]),
        })
    nid = col.db.scalar("select id from notes where guid = ?", GUID)
    note = col.get_note(nid)
    return {
        "notetypes": notetypes,
        "noteOnSource": note.mid == NOTETYPE_ID,
        "noteFields": list(note.fields),
    }


def scenario(tmp: str, name: str, packages: list) -> dict:
    col = fresh_collection(os.path.join(tmp, f"target-{name}.anki2"))
    for pkg in packages:
        run_import(col, pkg)
    out = state(col)
    col.close()
    return {"name": name, "packages": [os.path.basename(p) for p in packages], "output": out}


def main(fixtures_dir: str) -> None:
    packages = os.path.join(fixtures_dir, "packages")
    os.makedirs(packages, exist_ok=True)

    def pkg(name: str) -> str:
        return os.path.abspath(os.path.join(packages, f"apkg_field_id_{name}.apkg"))

    with tempfile.TemporaryDirectory() as tmp:
        write_base(os.path.join(tmp, "base.anki2"))
        export(write_source(tmp, "v1", no_edit), pkg("v1"), False)
        export(write_source(tmp, "rf", rename_field), pkg("rename_field"), False)
        export(write_source(tmp, "rfl", rename_field), pkg("rename_field_legacy"), True)
        export(write_source(tmp, "rt", rename_template), pkg("rename_template"), False)
        export(write_source(tmp, "add", add_field), pkg("added"), False)
        scenarios = [
            scenario(tmp, "renameField", [pkg("v1"), pkg("rename_field")]),
            scenario(tmp, "renameFieldLegacy", [pkg("v1"), pkg("rename_field_legacy")]),
            scenario(tmp, "renameTemplate", [pkg("v1"), pkg("rename_template")]),
            scenario(tmp, "addedOnce", [pkg("v1"), pkg("added")]),
            scenario(tmp, "addedTwice", [pkg("v1"), pkg("added"), pkg("added")]),
        ]
    doc = {
        "kind": "apkg_field_id",
        "ankiVersion": anki_version,
        "generator": "tools/parity/gen_apkg_field_id.py",
        "scenarios": scenarios,
    }
    with open(os.path.join(packages, "apkg_field_id.json"), "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1, sort_keys=True)
        f.write("\n")


if __name__ == "__main__":
    main(sys.argv[1])
