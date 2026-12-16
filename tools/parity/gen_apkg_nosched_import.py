"""Writes what REAL Anki 26.09.4 does when an .apkg exported WITH scheduling is imported WITHOUT
scheduling (APKG-NOSCHED-IMPORT-POSITIONS): `crates/testkit/fixtures/parity/packages/
apkg_nosched_import.json` and `packages/apkg_nosched_import*.apkg`.

    .claude/tmp/anki-26.09.4/python tools/parity/gen_apkg_nosched_import.py <fixtures_dir>
    # <fixtures_dir> = .../crates/testkit/fixtures/parity

Source (Basic notes in deck "Lang"; note n has guid `p<n>`, id 4000+n, card id (4000+n)*100):
- p1: review, flags 3, left 1002, data `cd`, tags leech/Marked/keep;
- p2: new due 2; p3: new repositioned to 42; p4: new due 4;
- p5: review with data `pos` 7;
- p6: review with s/d/dr/decay/lrt, left 3;
- x (note 4010, card 400350, between p3 and p4 in id order): exported first as new (tags `x`),
  then made a review card without `pos`, its note newer and tagged leech/x.
- nextPos 20 in the source.

Packages (latest format, with scheduling):
- `apkg_nosched_import_seed.apkg`: note x alone, before its change.
- `apkg_nosched_import.apkg`: the whole source after x's change.
- `apkg_nosched_import_nopos.apkg`: the same, with the `nextPos` row removed from the package's
  `collection.anki21b`.

Scenarios: a fresh target holding one note (guid `existing`) and nextPos 100 imports the seed
WITH scheduling, then the package WITHOUT scheduling (update_notes IfNewer). Anki resets the
package's whole gathered set first (`import_export/package/apkg/import/mod.rs:126-145` ->
`gather_data(with_scheduling=false)`; `gather.rs:93-106`, `:170-182`): each card in id order
becomes new at its last position, else at a running position counted from the PACKAGE's nextPos
(`config/mod.rs:196-198`, missing -> 0 via `get_config_default` `:124-130`), x's card included
though it is then skipped as an existing ord (`apkg/import/cards.rs:96-104`). Flags are cleared,
left and the other data stay, marked/leech tags go (added and updated notes alike). The target's
nextPos is not touched (cards.rs:96-150).

The JSON is deterministic; the .apkg files are not (zip times, wall-clock note type ids), so
regenerate all together.
"""

import compression.zstd as zstd
import json
import os
import sqlite3
import sys
import tempfile
import zipfile

from anki.buildinfo import version as anki_version
from anki.collection import Collection, ExportAnkiPackageOptions, ImportAnkiPackageRequest, NoteIdsLimit
from anki.import_export_pb2 import ImportAnkiPackageOptions

SOURCE_MOD = 1_795_600_000
SOURCE_CRT = 1_795_597_200
IF_NEWER = 0


def add(col: Collection, deck: int, guid: str, nid: int, cid: int, tags=()) -> None:
    note = col.new_note(col.models.by_name("Basic"))
    note["Front"], note["Back"] = guid, "b"
    note.tags = list(tags)
    col.add_note(note, deck)
    col.db.execute("update cards set id = ?, nid = ?, mod = ?, usn = -1 where nid = ?", cid, nid, SOURCE_MOD, note.id)
    col.db.execute("update notes set id = ?, guid = ?, mod = ?, usn = -1 where id = ?", nid, guid, SOURCE_MOD, note.id)


def write_source(path: str) -> Collection:
    src = Collection(path)
    lang = src.decks.id("Lang")
    for i in range(1, 7):
        add(src, lang, f"p{i}", 4000 + i, (4000 + i) * 100, ["leech", "Marked", "keep"] if i == 1 else [])
    add(src, lang, "x", 4010, 400350, ["x"])
    src.db.execute(
        "update cards set type=2, queue=2, ivl=10, due=5, factor=2500, reps=7, lapses=2, flags=3, left=1002, data=? where id=400100",
        json.dumps({"cd": "{\"x\":1}"}),
    )
    src.db.execute("update cards set due=2 where id=400200")
    src.db.execute("update cards set due=42 where id=400300")
    src.db.execute("update cards set due=4 where id=400400")
    src.db.execute("update cards set type=2, queue=2, ivl=3, due=1, data=? where id=400500", json.dumps({"pos": 7}))
    src.db.execute(
        "update cards set type=2, queue=2, ivl=3, due=1, left=3, data=? where id=400600",
        json.dumps({"s": 4.5, "d": 6.1, "dr": 0.8, "decay": 0.2, "lrt": 1797000000}),
    )
    src.db.execute("update cards set due=3 where id=400350")
    src.set_config("nextPos", 20)
    src.db.execute("update col set crt = ?, mod = ?, scm = ?", SOURCE_CRT, SOURCE_MOD * 1000, SOURCE_MOD * 1000)
    return src


def change_x(src: Collection) -> None:
    src.db.execute("update cards set type=2, queue=2, ivl=4, due=1, reps=3, data='{}' where id=400350")
    src.db.execute("update notes set tags = ' leech x ', mod = ? where id = 4010", SOURCE_MOD + 100)


def export(src: Collection, pkg: str, limit) -> None:
    src.export_anki_package(
        out_path=pkg,
        options=ExportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True, with_media=False, legacy=False),
        limit=limit,
    )


def package_next_pos(pkg: str, tmp: str, remove: bool) -> object:
    """Reads (and, with `remove`, deletes) the `nextPos` row of the package's schema-18
    `collection.anki21b` (zstd). Returns the value read, None if missing."""
    with zipfile.ZipFile(pkg) as z:
        entries = [(i.filename, z.read(i.filename)) for i in z.infolist()]
    db_path = os.path.join(tmp, "patch.anki21b")
    out, found = [], None
    for name, data in entries:
        if name == "collection.anki21b":
            with open(db_path, "wb") as f:
                f.write(zstd.decompress(data))
            db = sqlite3.connect(db_path)
            assert db.execute("select ver from col").fetchone()[0] == 18
            row = db.execute("select val from config where key = 'nextPos'").fetchone()
            found = None if row is None else json.loads(row[0])
            if remove:
                assert db.execute("delete from config where key = 'nextPos'").rowcount == 1
                db.commit()
            db.close()
            with open(db_path, "rb") as f:
                data = zstd.compress(f.read())
            os.remove(db_path)
        out.append((name, data))
    if remove:
        with zipfile.ZipFile(pkg, "w", zipfile.ZIP_STORED) as z:
            for name, data in out:
                z.writestr(name, data)
    return found


def run_import(col: Collection, pkg: str, with_scheduling: bool) -> dict:
    options = ImportAnkiPackageOptions(with_scheduling=with_scheduling, with_deck_configs=False, merge_notetypes=False, update_notes=IF_NEWER)
    log = col.import_anki_package(ImportAnkiPackageRequest(package_path=pkg, options=options)).log
    return {"new": len(log.new), "updated": len(log.updated), "duplicate": len(log.duplicate)}


def state(col: Collection) -> dict:
    notes = {}
    for nid, guid in col.db.all("select id, guid from notes order by guid"):
        cards = {}
        for row in col.db.all(
            "select ord, type, queue, due, ivl, reps, left, flags, odue, odid, data from cards where nid = ? order by ord", nid
        ):
            ord_, ctype, queue, due, ivl, reps, left, flags, odue, odid, data = row
            cards[str(ord_)] = {
                "type": ctype, "queue": queue, "due": due, "ivl": ivl, "reps": reps, "left": left,
                "flags": flags, "odue": odue, "odid": odid, "data": json.loads(data or "{}"),
            }
        notes[guid] = {"tags": sorted(col.get_note(nid).tags, key=str.lower), "cards": cards}
    return notes


def scenario(tmp: str, name: str, seed: str, pkg: str) -> dict:
    col = Collection(os.path.join(tmp, f"target-{name}.anki2"))
    add(col, 1, "existing", 1000, 100000)
    col.set_config("nextPos", 100)
    imports = [run_import(col, seed, True), run_import(col, pkg, False)]
    out = {"imports": imports, "notes": state(col), "nextPosAfter": col.get_config("nextPos")}
    col.close()
    return {"name": name, "packages": [os.path.basename(seed), os.path.basename(pkg)], "output": out}


def main(fixtures_dir: str) -> None:
    packages = os.path.join(fixtures_dir, "packages")
    os.makedirs(packages, exist_ok=True)

    def pkg(suffix: str) -> str:
        return os.path.abspath(os.path.join(packages, f"apkg_nosched_import{suffix}.apkg"))

    with tempfile.TemporaryDirectory() as tmp:
        src = write_source(os.path.join(tmp, "src.anki2"))
        export(src, pkg("_seed"), NoteIdsLimit(note_ids=[4010]))
        change_x(src)
        export(src, pkg(""), None)
        export(src, pkg("_nopos"), None)
        src.close()
        next_pos = package_next_pos(pkg(""), tmp, remove=False)
        removed = package_next_pos(pkg("_nopos"), tmp, remove=True)
        assert package_next_pos(pkg("_nopos"), tmp, remove=False) is None
        scenarios = [
            scenario(tmp, "withNextPos", pkg("_seed"), pkg("")),
            scenario(tmp, "missingNextPos", pkg("_seed"), pkg("_nopos")),
        ]
    doc = {
        "kind": "apkg_nosched_import",
        "ankiVersion": anki_version,
        "generator": "tools/parity/gen_apkg_nosched_import.py",
        "packageNextPos": {"apkg_nosched_import.apkg": next_pos, "removedFromNopos": removed},
        "scenarios": scenarios,
    }
    with open(os.path.join(packages, "apkg_nosched_import.json"), "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1, sort_keys=True)
        f.write("\n")


if __name__ == "__main__":
    main(sys.argv[1])
