"""Writes what REAL Anki (anki PyPI package, 26.09.4) does with card ords that have no template
(APKG-CARD-ORD-CHECK): `crates/testkit/fixtures/parity/packages/apkg_card_ord.json` and
`packages/apkg_card_ord_*.apkg`.

    python3 -I tools/parity/gen_apkg_card_ord.py <fixtures_dir>   # .../crates/testkit/fixtures/parity

Packages (latest format, with scheduling; exported by Anki, then the cards/templates rows of the
package's `collection.anki21b` patched where noted):
- `apkg_card_ord_orphans.apkg`: three notes.
  - `ordExtra` (Basic): its card 1 (ord 0) plus a second card with ord 4 (no such template).
  - `ordOnly` (Basic): its only card moved from ord 0 to ord 4.
  - `ordCloze` (Cloze, `{{c1::x}}`): its c1 card (ord 0) plus a second card with ord 6 (no c7).
- `apkg_card_ord_v1.apkg`: `gapped` (Basic (and reversed card)) with cards ord 0 and 1, as is.
- `apkg_card_ord_gapped.apkg`: the same source, then in the package the second template's row
  and the note's second card moved from ord 1 to ord 2 (template ords 0, 2: a gap).

Scenarios (each in a fresh collection with the stock note types removed; imports with
scheduling and update_notetypes Always):
- `orphans`: the orphans package -> cards are imported with their ords as they are
  (`apkg/import/cards.rs:100-108`, `:130-133`; ords remapped only in merge mode, `:166-174`).
- `orphansCheckDatabase`: the same, then Check Database -> non-cloze cards whose ord has no
  template are removed (`dbcheck.rs:281-282`, `:376-393`); cloze cards are kept.
- `gapped`: the gapped package alone -> template ords renumbered 0, 1 on save
  (`storage/notetype/mod.rs:220-225`), the card keeps ord 2.
- `gappedCheckDatabase`: the same, then Check Database.
- `gappedUpdate`: v1, then the gapped package -> the update path with gapped template ords
  (`notetype/schemachange.rs:34-57`, `:123-160`).

`checkDatabase` records Check Database's problem messages as Anki writes them (English).
The JSON is deterministic; the .apkg files are not (zip times, wall-clock ids), so regenerate
both together.
"""

import compression.zstd as zstd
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

SOURCE_MOD = 1_795_600_000
SOURCE_CRT = 1_795_597_200
ALWAYS = 1
REVERSED = "Basic (and reversed card)"


def add(src: Collection, notetype: str, guid: str, nid: int, fields: dict) -> int:
    note = src.new_note(src.models.by_name(notetype))
    for name, value in fields.items():
        note[name] = value
    src.add_note(note, 1)
    src.db.execute("update cards set id = ? * 100 + ord, nid = ?, mod = ?, usn = -1 where nid = ?", nid, nid, SOURCE_MOD, note.id)
    src.db.execute("update notes set id = ?, guid = ?, mod = ?, usn = -1 where id = ?", nid, guid, SOURCE_MOD, note.id)
    return nid


def extra_card(src: Collection, nid: int, ord_: int) -> None:
    """A copy of the note's ord-0 card with `ord_` (a template the note type doesn't have)."""
    cols = [r[1] for r in src.db.execute("pragma table_info(cards)")]
    row = dict(zip(cols, src.db.first("select * from cards where nid = ? and ord = 0", nid)))
    row["id"], row["ord"] = nid * 100 + ord_, ord_
    src.db.execute(
        f"insert into cards ({', '.join(cols)}) values ({', '.join('?' * len(cols))})",
        *[row[c] for c in cols],
    )


def finish(src: Collection) -> None:
    src.db.execute("update col set crt = ?, mod = ?, scm = ?", SOURCE_CRT, SOURCE_MOD * 1000, SOURCE_MOD * 1000)


def write_orphans(path: str) -> Collection:
    src = Collection(path)
    add(src, "Basic", "ordExtra", 3001, {"Front": "extra", "Back": "b"})
    extra_card(src, 3001, 4)
    add(src, "Basic", "ordOnly", 3002, {"Front": "only", "Back": "b"})
    src.db.execute("update cards set id = 300204, ord = 4 where nid = 3002")
    add(src, "Cloze", "ordCloze", 3003, {"Text": "{{c1::x}}", "Back Extra": ""})
    extra_card(src, 3003, 6)
    finish(src)
    return src


def write_gapped(path: str) -> None:
    src = Collection(path)
    add(src, REVERSED, "gapped", 3004, {"Front": "front", "Back": "back"})
    finish(src)
    src.close()


def export(src: Collection, pkg: str) -> None:
    src.export_anki_package(
        out_path=pkg,
        options=ExportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True, with_media=True, legacy=False),
        limit=ExportLimit(),
    )
    src.close()


def patch_latest(pkg: str, tmp: str, edit) -> None:
    """Rewrites rows of the package's schema-18 `collection.anki21b` (zstd)."""
    with zipfile.ZipFile(pkg) as z:
        entries = [(i.filename, z.read(i.filename)) for i in z.infolist()]
    db_path = os.path.join(tmp, "patch.anki21b")
    out = []
    for name, data in entries:
        if name == "collection.anki21b":
            with open(db_path, "wb") as f:
                f.write(zstd.decompress(data))
            db = sqlite3.connect(db_path)
            db.create_collation("unicase", lambda a, b: (a.casefold() > b.casefold()) - (a.casefold() < b.casefold()))
            assert db.execute("select ver from col").fetchone()[0] == 18
            edit(db)
            db.commit()
            db.close()
            with open(db_path, "rb") as f:
                data = zstd.compress(f.read())
            os.remove(db_path)
        out.append((name, data))
    with zipfile.ZipFile(pkg, "w", zipfile.ZIP_STORED) as z:
        for name, data in out:
            z.writestr(name, data)


def gap_templates(db: sqlite3.Connection) -> None:
    (ntid,) = db.execute("select id from notetypes where name = ?", (REVERSED,)).fetchone()
    assert db.execute("update templates set ord = 2 where ntid = ? and ord = 1", (ntid,)).rowcount == 1
    assert db.execute("update cards set ord = 2 where ord = 1").rowcount == 1


def fresh_collection(path: str) -> Collection:
    col = Collection(path)
    for nt in list(col.models.all()):
        if len(col.models.all()) > 1:
            col.models.remove(nt["id"])
    last = col.models.all()[0]
    last["name"] = "Placeholder (unused)"
    col.models.save(last)
    return col


def run_import(col: Collection, pkg: str) -> dict:
    options = ImportAnkiPackageOptions(with_scheduling=True, update_notetypes=ALWAYS)
    try:
        log = col.import_anki_package(ImportAnkiPackageRequest(package_path=pkg, options=options)).log
    except Exception as err:  # recorded, so a refusal is part of the reference
        return {"error": type(err).__name__}
    return {"new": len(log.new), "updated": len(log.updated), "duplicate": len(log.duplicate)}


def state(col: Collection) -> dict:
    notes = {}
    for nid, guid, mid in col.db.all("select id, guid, mid from notes order by guid"):
        nt = col.models.get(mid)
        tmpls = nt["tmpls"]
        cards = []
        for ord_, ctype in col.db.all("select ord, type from cards where nid = ? order by ord", nid):
            template = tmpls[ord_]["name"] if nt["type"] == 0 and ord_ < len(tmpls) else None
            cards.append({"ord": ord_, "template": template, "type": ctype})
        notes[guid] = {
            "notetype": nt["name"],
            "templateNames": [t["name"] for t in tmpls],
            "templateOrds": [t["ord"] for t in tmpls],
            "fields": col.get_note(nid).fields,
            "cards": cards,
        }
    return notes


def scenario(tmp: str, name: str, packages: list, check_database: bool = False) -> dict:
    col = fresh_collection(os.path.join(tmp, f"target-{name}.anki2"))
    scm = col.db.scalar("select scm from col")
    imports = [run_import(col, pkg) for pkg in packages]
    out = {"imports": imports, "notes": state(col)}
    if check_database:
        problems, _ok = col.fix_integrity()
        out["checkDatabase"] = [line for line in problems.splitlines() if line]
        out["notesAfterCheck"] = state(col)
    else:
        out["schemaMarked"] = col.db.scalar("select scm from col") != scm
    col.close()
    return {"name": name, "packages": [os.path.basename(p) for p in packages], "output": out}


def main(fixtures_dir: str) -> None:
    packages = os.path.join(fixtures_dir, "packages")
    os.makedirs(packages, exist_ok=True)

    def pkg(name: str) -> str:
        return os.path.abspath(os.path.join(packages, f"apkg_card_ord_{name}.apkg"))

    with tempfile.TemporaryDirectory() as tmp:
        export(write_orphans(os.path.join(tmp, "orphans.anki2")), pkg("orphans"))
        write_gapped(os.path.join(tmp, "gapped-base.anki2"))
        for name in ("v1", "gapped"):
            path = os.path.join(tmp, f"src-{name}.anki2")
            shutil.copyfile(os.path.join(tmp, "gapped-base.anki2"), path)
            export(Collection(path), pkg(name))
        patch_latest(pkg("gapped"), tmp, gap_templates)
        scenarios = [
            scenario(tmp, "orphans", [pkg("orphans")]),
            scenario(tmp, "orphansCheckDatabase", [pkg("orphans")], check_database=True),
            scenario(tmp, "gapped", [pkg("gapped")]),
            scenario(tmp, "gappedCheckDatabase", [pkg("gapped")], check_database=True),
            scenario(tmp, "gappedUpdate", [pkg("v1"), pkg("gapped")]),
        ]
    doc = {
        "kind": "apkg_card_ord",
        "ankiVersion": anki_version,
        "generator": "tools/parity/gen_apkg_card_ord.py",
        "scenarios": scenarios,
    }
    with open(os.path.join(packages, "apkg_card_ord.json"), "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1, sort_keys=True)
        f.write("\n")


if __name__ == "__main__":
    main(sys.argv[1])
