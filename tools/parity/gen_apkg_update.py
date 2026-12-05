"""Writes what REAL Anki (anki PyPI package, 26.09.4) does when an .apkg updates a note type that
the collection already has (APKG-UPDATE-REORDER):
`crates/testkit/fixtures/parity/packages/apkg_update.json` and `packages/apkg_update_*.apkg`.

    python3 -I tools/parity/gen_apkg_update.py <fixtures_dir>   # .../crates/testkit/fixtures/parity

Packages (one source note, guid `updguid`, of "Basic (optional reversed card)": Front "front",
Back "back", Add Reverse empty, so only card 1 exists):
- `apkg_update_v1.apkg`: the source as is (latest format, with scheduling).
- `apkg_update_front.apkg`: card 2's front changed to `{{Back}}` (newer mtime). The source then
  has card 2 too; it is made a review card (ivl 5) so a copied card would be visible.
- `apkg_update_css.apkg`: only the CSS changed (newer mtime); fronts unchanged.
- `apkg_update_legacy_permuted.apkg`: the v1 source exported as schema 11 (legacy), then the
  `flds` and `tmpls` arrays of the note type are reversed while every JSON `ord` keeps its value.
- `apkg_update_legacy_sortf.apkg`: the v1 source as schema 11 with field ords [0, 2, 3] (array
  order kept), `sortf` 1 and a newer `mod`.

Scenarios (each in a fresh collection with the stock note types removed; imports with scheduling
and update_notetypes Always):
- `front`: v1, then `front` -> Anki generates card 2 for the existing note when a template front
  changed (`rslib/src/notetype/schemachange.rs:155-167`) and that card blocks the package's card 2
  (`apkg/import/cards.rs:47`, `:131`).
- `css`: v1, then `css` -> no card added, schema not marked.
- `legacyPermuted`: `legacy_permuted` alone -> array order wins, ords renumbered
  (`rslib/src/storage/notetype/mod.rs:344-370`, `:161-173`).
- `legacySortf`: v1, then `legacy_sortf` -> same schema, sort field moved: schema marked, sfld
  refilled (`schemachange.rs:74-96`).

The JSON is deterministic; the .apkg files are not (zip times, wall-clock note type ids), so
regenerate both together.
"""

import json
import os
import shutil
import sqlite3
import sys
import tempfile
import zipfile

from anki.buildinfo import version as anki_version
from anki.collection import Collection, ExportAnkiPackageOptions, ImportAnkiPackageRequest
from anki.import_export_pb2 import ExportLimit, ImportAnkiPackageOptions

GUID = "updguid"
NOTETYPE = "Basic (optional reversed card)"
SOURCE_MOD = 1_795_600_000
SOURCE_CRT = 1_795_597_200
NT_MOD = 1_795_600_000
COPIED_CARD_ID = 200101
NOTETYPE_ID = 1_795_600_000_001
ALWAYS = 1


def write_base(path: str) -> None:
    """The one source collection every package is copied from, so the note type, field and
    template ids match (Anki matches fields and templates by their config ids, `merge.rs:85-107`)."""
    src = Collection(path)
    note = src.new_note(src.models.by_name(NOTETYPE))
    note["Front"], note["Back"], note["Add Reverse"] = "front", "back", ""
    src.add_note(note, 1)
    db = src.db
    db.execute("update notes set id = 2001, guid = ?, mod = ?, usn = -1", GUID, SOURCE_MOD)
    db.execute("update cards set id = 200100, nid = 2001, mod = ?, usn = -1", SOURCE_MOD)
    db.execute("update col set crt = ?, mod = ?, scm = ?", SOURCE_CRT, SOURCE_MOD * 1000, SOURCE_MOD * 1000)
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
    ntid = src.models.by_name(NOTETYPE)["id"]
    src.db.execute("update notetypes set mtime_secs = ? where id = ?", mod, ntid)


def no_edit(src: Collection) -> None:
    pass


def edit_front(src: Collection) -> None:
    nt = src.models.by_name(NOTETYPE)
    nt["tmpls"][1]["qfmt"] = "{{Back}}"
    src.models.save(nt)
    src.db.execute(
        "update cards set id = ?, type = 2, queue = 2, ivl = 5, due = 3, factor = 2500 where ord = 1",
        COPIED_CARD_ID,
    )
    set_nt_mod(src, NT_MOD + 100)


def edit_css(src: Collection) -> None:
    nt = src.models.by_name(NOTETYPE)
    nt["css"] += "\n.extra { color: red; }"
    src.models.save(nt)
    set_nt_mod(src, NT_MOD + 100)


def patch_legacy(pkg: str, tmp: str, edit_model) -> None:
    """Rewrites the note type JSON in the package's schema-11 `collection.anki21`."""
    with zipfile.ZipFile(pkg) as z:
        entries = [(i, z.read(i.filename)) for i in z.infolist()]
    db_path = os.path.join(tmp, "patch.anki21")
    out = []
    for info, data in entries:
        if info.filename == "collection.anki21":
            with open(db_path, "wb") as f:
                f.write(data)
            db = sqlite3.connect(db_path)
            assert db.execute("select ver from col").fetchone()[0] == 11
            models = json.loads(db.execute("select models from col").fetchone()[0])
            for model in models.values():
                if model["name"] == NOTETYPE:
                    edit_model(model)
            db.execute("update col set models = ?", (json.dumps(models),))
            db.commit()
            db.close()
            with open(db_path, "rb") as f:
                data = f.read()
            os.remove(db_path)
        out.append((info.filename, data))
    with zipfile.ZipFile(pkg, "w", zipfile.ZIP_STORED) as z:
        for name, data in out:
            z.writestr(name, data)


def permute(model: dict) -> None:
    model["flds"].reverse()
    model["tmpls"].reverse()


def move_sortf(model: dict) -> None:
    for field, ord_ in zip(model["flds"], [0, 2, 3]):
        field["ord"] = ord_
    model["sortf"] = 1
    model["mod"] = NT_MOD + 100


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
    # Always: an added note type gets the wall-clock mtime, so IfNewer would never update it.
    options = ImportAnkiPackageOptions(with_scheduling=True, update_notetypes=ALWAYS)
    col.import_anki_package(ImportAnkiPackageRequest(package_path=pkg, options=options))


def state(col: Collection) -> dict:
    nt = col.models.by_name(NOTETYPE)
    nid = col.db.scalar("select id from notes where guid = ?", GUID)
    note = col.get_note(nid)
    cards = []
    for cid, ord_, ctype, queue, ivl, did in col.db.all(
        "select id, ord, type, queue, ivl, did from cards where nid = ? order by ord", nid
    ):
        cards.append({
            "ord": ord_,
            "template": nt["tmpls"][ord_]["name"],
            "type": ctype,
            "queue": queue,
            "ivl": ivl,
            "deck": col.decks.name(did),
            "copiedFromPackage": cid == COPIED_CARD_ID,
        })
    return {
        "fieldNames": [f["name"] for f in nt["flds"]],
        "templateNames": [t["name"] for t in nt["tmpls"]],
        "templateFronts": [t["qfmt"] for t in nt["tmpls"]],
        "sortField": nt["sortf"],
        "noteFields": list(note.fields),
        "sfld": col.db.scalar("select sfld from notes where id = ?", nid),
        "cards": cards,
    }


def scenario(tmp: str, name: str, packages: list) -> dict:
    col = fresh_collection(os.path.join(tmp, f"target-{name}.anki2"))
    run_import(col, packages[0])
    scm = col.db.scalar("select scm from col")
    for pkg in packages[1:]:
        run_import(col, pkg)
    out = state(col)
    out["schemaMarked"] = col.db.scalar("select scm from col") != scm
    col.close()
    return {"name": name, "packages": [os.path.basename(p) for p in packages], "output": out}


def main(fixtures_dir: str) -> None:
    packages = os.path.join(fixtures_dir, "packages")
    os.makedirs(packages, exist_ok=True)

    def pkg(name: str) -> str:
        return os.path.abspath(os.path.join(packages, f"apkg_update_{name}.apkg"))

    with tempfile.TemporaryDirectory() as tmp:
        write_base(os.path.join(tmp, "base.anki2"))
        export(write_source(tmp, "v1", no_edit), pkg("v1"), False)
        export(write_source(tmp, "front", edit_front), pkg("front"), False)
        export(write_source(tmp, "css", edit_css), pkg("css"), False)
        export(write_source(tmp, "permuted", no_edit), pkg("legacy_permuted"), True)
        patch_legacy(pkg("legacy_permuted"), tmp, permute)
        export(write_source(tmp, "sortf", no_edit), pkg("legacy_sortf"), True)
        patch_legacy(pkg("legacy_sortf"), tmp, move_sortf)
        scenarios = [
            scenario(tmp, "front", [pkg("v1"), pkg("front")]),
            scenario(tmp, "css", [pkg("v1"), pkg("css")]),
            scenario(tmp, "legacyPermuted", [pkg("legacy_permuted")]),
            scenario(tmp, "legacySortf", [pkg("v1"), pkg("legacy_sortf")]),
        ]
    doc = {
        "kind": "apkg_update",
        "ankiVersion": anki_version,
        "generator": "tools/parity/gen_apkg_update.py",
        "scenarios": scenarios,
    }
    with open(os.path.join(packages, "apkg_update.json"), "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1, sort_keys=True)
        f.write("\n")


if __name__ == "__main__":
    main(sys.argv[1])
