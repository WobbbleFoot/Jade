"""Real Anki (anki PyPI package, 26.09.4) CSV importer outcomes for rows with a guid
(CSV-GUID-PARITY): `crates/testkit/fixtures/parity/csv_guid.json`.

    ANKI_TEST_MODE=1 python3 -I tools/parity/gen_csv_guid.py <out_json>

Anki's rule (`rslib/src/import_export/text/import.rs:317-335` find_duplicates, `351-368` import_note):
a row with a non-empty guid is looked up by guid ONLY; the first-field checksum is used only when the
guid is empty. Unknown guid -> added as new with that guid, even when another note has the same
first field.

Each case starts from the same target collection (stock Basic and Cloze, default deck), one CSV row
is imported with each duplicate option. The target notes all have `mod = 1`, so `modChanged` says
whether the importer wrote the note (real Anki time is far from 1).

Target notes (guid / note type / fields):
  g_known  Basic  q1 / a1          g_same  Basic  q3 / a3
  g_other  Cloze  "{{c1::q2}}" / x      g_ff    Basic  qff / aff
"""

import json
import os
import sys
import tempfile

from anki.collection import Collection
from anki.import_export_pb2 import CsvMetadata, ImportCsvRequest

OLD_MOD = 1
HEADER = "#separator:tab\n#html:false\n#guid column:1\n#notetype:Basic\n#deck:Default\n"

# name -> (what it shows, the row: guid, front, back)
CASES = {
    "knownGuidChanged": ("known guid, same note type, new back", ("g_known", "q1", "a1new")),
    "knownGuidIdentical": ("known guid, content identical", ("g_same", "q3", "a3")),
    "knownGuidOtherNotetype": ("known guid on a Cloze note, CSV note type is Basic", ("g_other", "q2x", "a2x")),
    "unknownGuidFirstFieldHit": ("unknown guid, first field equals note g_ff", ("g_fresh", "qff", "newback")),
    "unknownGuidNew": ("unknown guid, first field unknown", ("g_new", "qnew", "anew")),
    "emptyGuidFirstFieldHit": ("empty guid, first field equals note g_ff (control)", ("", "qff", "newback")),
}
OPTIONS = {"update": CsvMetadata.UPDATE, "preserve": CsvMetadata.PRESERVE, "duplicate": CsvMetadata.DUPLICATE}
KNOWN_GUIDS = {"g_known", "g_same", "g_other", "g_ff"}


def build_target(path: str) -> Collection:
    col = Collection(path)
    basic = col.models.by_name("Basic")
    cloze = col.models.by_name("Cloze")
    rows = [
        ("g_known", basic, ["q1", "a1"]),
        ("g_same", basic, ["q3", "a3"]),
        ("g_other", cloze, ["{{c1::q2}}", "x"]),
        ("g_ff", basic, ["qff", "aff"]),
    ]
    for guid, model, flds in rows:
        note = col.new_note(model)
        for i, value in enumerate(flds):
            note.fields[i] = value
        col.add_note(note, 1)
        col.db.execute("update notes set guid = ?, mod = ? where id = ?", guid, OLD_MOD, note.id)
    return col


def snapshot(col: Collection, allowed: set) -> list:
    out = []
    for guid, mid, flds, tags, mod in col.db.all("select guid, mid, flds, tags, mod from notes order by id"):
        out.append(
            {
                # Notes added without a guid get a random one.
                "guid": guid if guid in allowed else "*",
                "notetype": col.models.get(mid)["name"],
                "fields": flds.split("\x1f"),
                "tags": tags.strip(),
                "modChanged": mod != OLD_MOD,
            }
        )
    return out


def first_fields(notes) -> list:
    return [n.fields[0] for n in notes]


def run_case(tmp: str, row: tuple, option: int) -> dict:
    col = build_target(os.path.join(tmp, "t.anki2"))
    path = os.path.join(tmp, "rows.tsv")
    with open(path, "w", encoding="utf-8") as f:
        f.write(HEADER + "\t".join(row) + "\n")
    meta = col.get_csv_metadata(path, None)
    meta.dupe_resolution = option
    log = col.import_csv(ImportCsvRequest(path=path, metadata=meta)).log
    result = {
        "new": first_fields(log.new),
        "updated": first_fields(log.updated),
        "duplicate": first_fields(log.duplicate),
        "conflicting": first_fields(log.conflicting),
        "firstFieldMatch": first_fields(log.first_field_match),
        "notes": snapshot(col, KNOWN_GUIDS | {row[0]}),
    }
    col.close()
    for suffix in ("", "-wal", "-shm"):
        if os.path.exists(os.path.join(tmp, "t.anki2" + suffix)):
            os.remove(os.path.join(tmp, "t.anki2" + suffix))
    return result


def main(out_path: str) -> None:
    out = {"kind": "csv_guid", "ankiVersion": "26.09.4", "oldMod": OLD_MOD, "header": HEADER, "cases": {}}
    with tempfile.TemporaryDirectory() as tmp:
        for name, (what, row) in CASES.items():
            out["cases"][name] = {
                "what": what,
                "row": list(row),
                "options": {opt: run_case(tmp, row, value) for opt, value in OPTIONS.items()},
            }
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=1, sort_keys=True, ensure_ascii=False)
        f.write("\n")


if __name__ == "__main__":
    main(sys.argv[1])
