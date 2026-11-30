"""Writes a REAL Anki (anki PyPI package) package whose collection holds two notes with the same
GUID, plus what Anki 26.09.4 does when importing it (PERF-IMPORT-GUID):
`crates/testkit/fixtures/parity/packages/dup_guid.apkg` and `dup_guid.json`.

    python3 -I tools/parity/gen_dup_guid.py <out_dir>   # out_dir = .../fixtures/parity/packages

Why it matters: Anki builds the guid -> note map ONCE before the import loop
(`rslib/src/import_export/package/apkg/import/notes.rs:338`, `rslib/src/storage/note/mod.rs:358-363`)
and never updates it, so two package notes with a new guid are both added, and with a guid that
exists in the target both are matched against the same (stale) target note. A guid duplicated in
the target resolves to the row scanned last (the highest id).

Scenarios (each starts from a fresh collection that has no stock note types, like the other
package fixtures):
  fresh        the package imported into an empty collection
  oneInTarget  the target holds one note with the guid, older than the package's notes
  twoInTarget  the target holds two notes with the guid, both older than the package's notes
"""

import json
import os
import sys
import tempfile

from anki.collection import Collection, ExportAnkiPackageOptions, ImportAnkiPackageRequest
from anki.import_export_pb2 import ExportLimit, ImportAnkiPackageOptions, ImportCsvRequest

GUID = "dupguid"
SOURCE_MOD = 1_795_600_000
OLD_MOD = 1


def fresh_collection(path: str) -> Collection:
    col = Collection(path)
    for nt in list(col.models.all()):
        if len(col.models.all()) > 1:
            col.models.remove(nt["id"])
    last = col.models.all()[0]
    last["name"] = "Placeholder (unused)"
    col.models.save(last)
    return col


def snapshot(col: Collection) -> list:
    rows = col.db.all("select guid, flds from notes order by id")
    return [[guid, flds.split("\x1f")[0]] for guid, flds in rows]


def run_import(col: Collection, pkg: str) -> dict:
    resp = col.import_anki_package(ImportAnkiPackageRequest(package_path=pkg, options=ImportAnkiPackageOptions()))
    log = resp.log
    return {
        "new": len(log.new),
        "updated": len(log.updated),
        "duplicate": len(log.duplicate),
        "conflicting": len(log.conflicting),
        "foundNotes": log.found_notes,
        "notes": snapshot(col),
    }


def csv_scenario(tmp: str) -> dict:
    """The CSV importer reads its guid map once too (`text/import.rs:205,331`)."""
    col = Collection(os.path.join(tmp, "csv.anki2"))
    path = os.path.join(tmp, "dup.tsv")

    def run(rows: str) -> dict:
        with open(path, "w", encoding="utf-8") as f:
            f.write("#separator:tab\n#html:false\n#guid column:1\n#notetype:Basic\n#deck:Default\n" + rows)
        meta = col.get_csv_metadata(path, None)
        resp = col.import_csv(ImportCsvRequest(path=path, metadata=meta))
        log = resp.log
        return {"new": len(log.new), "updated": len(log.updated), "duplicate": len(log.duplicate), "notes": snapshot(col)}

    return {"twoNewRows": run("dupg\tq1\ta1\ndupg\tq2\ta2\n"), "thenOneRow": run("dupg\tx\tz\n")}


def main(out_dir: str) -> None:
    os.makedirs(out_dir, exist_ok=True)
    pkg = os.path.abspath(os.path.join(out_dir, "dup_guid.apkg"))
    with tempfile.TemporaryDirectory() as tmp:
        src = Collection(os.path.join(tmp, "src.anki2"))
        basic = src.models.by_name("Basic")
        for front, back in [("first", "1"), ("second", "2"), ("other", "3")]:
            note = src.new_note(basic)
            note["Front"], note["Back"] = front, back
            src.add_note(note, 1)
        ids = src.db.list("select id from notes order by id")
        guids = [GUID, GUID, "uniqguid"]
        for nid, guid in zip(ids, guids):
            src.db.execute("update notes set guid = ?, mod = ? where id = ?", guid, SOURCE_MOD, nid)
        src.export_anki_package(
            out_path=pkg,
            options=ExportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True, with_media=True, legacy=False),
            limit=ExportLimit(),
        )
        src.close()

        out = {"guid": GUID}

        col = fresh_collection(os.path.join(tmp, "fresh.anki2"))
        out["fresh"] = run_import(col, pkg)
        first_state = col.db.all("select id, guid from notes order by id")
        col.close()

        # One note with the guid in the target: older than the package's notes.
        col = fresh_collection(os.path.join(tmp, "one.anki2"))
        run_import(col, pkg)
        dup_ids = [nid for nid, guid in col.db.all("select id, guid from notes order by id") if guid == GUID]
        col.remove_notes([dup_ids[1]])
        col.remove_notes(col.db.list("select id from notes where guid = 'uniqguid'"))
        col.db.execute("update notes set flds = ?, mod = ? where id = ?", "target\x1f", OLD_MOD, dup_ids[0])
        out["oneInTarget"] = run_import(col, pkg)
        col.close()

        # Two notes with the guid in the target: the highest id wins.
        col = fresh_collection(os.path.join(tmp, "two.anki2"))
        run_import(col, pkg)
        dup_ids = [nid for nid, guid in col.db.all("select id, guid from notes order by id") if guid == GUID]
        col.db.execute("update notes set flds = ?, mod = ? where id = ?", "target1\x1f", OLD_MOD, dup_ids[0])
        col.db.execute("update notes set flds = ?, mod = ? where id = ?", "target2\x1f", OLD_MOD, dup_ids[1])
        out["twoInTarget"] = run_import(col, pkg)
        col.close()
        assert len(first_state) == 3

        out["csv"] = csv_scenario(tmp)

    with open(os.path.join(out_dir, "dup_guid.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, indent=1, sort_keys=True, ensure_ascii=False)
        f.write("\n")


if __name__ == "__main__":
    main(sys.argv[1])
