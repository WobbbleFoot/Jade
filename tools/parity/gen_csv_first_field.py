"""Real Anki (anki PyPI package, 26.09.4) CSV importer outcomes for rows whose first field is
missing, blank or HTML-only (CSV-FIRST-FIELD-ADD): `crates/testkit/fixtures/parity/csv_first_field.json`.

    ANKI_TEST_MODE=1 .claude/tmp/anki-26.09.4/python tools/parity/gen_csv_first_field.py <out_json>

(the 26.09.4 wrapper; the system `anki` may be newer.)

Anki's rule (`rslib/src/import_export/text/import.rs:251-254`, `:602-604`): a row is skipped as
empty_first_field only when its first field cell is present and literally "" (raw, before
normalisation). Every other row goes down the normal path: a non-empty guid is looked up by guid,
else the stripped first field's checksum (`:318-335`, `:633-638`, None for an unmapped or missing
first field, so no dupes), else the note is added and gets card 0 even with an empty front
(`notetype/cardgen.rs:96-117`, `:253-266`).

Each case starts from the same target collection (stock Basic, default deck): note g_known
(q1 / a1), plus the case's `extra` Basic note when it has one. One CSV row (guid, then the cells) is
imported with each duplicate option. `fieldColumns` is the Basic field mapping (one-based, 0 = not
mapped, as the CsvMetadata proto); the rows go to deck "Imp".
"""

import json
import os
import sys
import tempfile

from anki.collection import Collection
from anki.import_export_pb2 import CsvMetadata, ImportCsvRequest

HEADER = "#separator:tab\n#html:{html}\n#guid column:1\n#notetype:Basic\n#deck:Imp\n"

# name -> (what it shows, row, fieldColumns, html, extra note fields or None)
CASES = {
    "unmappedNoGuid": ("first field unmapped, no guid", ["", "IGNORED", "b"], [0, 3], False, None),
    "unmappedNoGuidEmptyNote": (
        "first field unmapped, no guid, a note with an empty front exists",
        ["", "IGNORED", "b"], [0, 3], False, ["", "old"],
    ),
    "unmappedUnknownGuid": ("first field unmapped, unknown guid", ["g_new", "IGNORED", "b"], [0, 3], False, None),
    "unmappedKnownGuid": ("first field unmapped, known guid (control)", ["g_known", "IGNORED", "b"], [0, 3], False, None),
    "shortRow": ("first field's column past the row's end", ["", "b"], [3, 2], False, None),
    "spaces": ("first field three spaces", ["", "   ", "b"], [2, 3], False, None),
    "brHtml": ("first field <br>, html on", ["", "<br>", "b"], [2, 3], True, None),
    "nbspHtml": ("first field &nbsp;, html on", ["", "&nbsp;", "b"], [2, 3], True, None),
    "brPlain": ("first field <br>, html off", ["", "<br>", "b"], [2, 3], False, None),
    "empty": ("first field empty (skipped, control)", ["", "", "b"], [2, 3], False, None),
    "spacesMatch": (
        "first field three spaces, a note with that first field exists",
        ["", "   ", "b"], [2, 3], False, ["   ", "old"],
    ),
}
OPTIONS = {"update": CsvMetadata.UPDATE, "preserve": CsvMetadata.PRESERVE, "duplicate": CsvMetadata.DUPLICATE}
KNOWN_GUIDS = {"g_known", "g_extra"}


def build_target(path: str, extra) -> Collection:
    col = Collection(path)
    basic = col.models.by_name("Basic")
    rows = [("g_known", ["q1", "a1"])] + ([("g_extra", extra)] if extra else [])
    for guid, flds in rows:
        note = col.new_note(basic)
        for i, value in enumerate(flds):
            note.fields[i] = value
        col.add_note(note, 1)
        col.db.execute("update notes set guid = ? where id = ?", guid, note.id)
    return col


def snapshot(col: Collection, allowed: set) -> list:
    out = []
    for nid, guid, mid, flds in col.db.all("select id, guid, mid, flds from notes order by id"):
        cards = col.db.all(
            "select c.ord, d.name from cards c join decks d on d.id = c.did where c.nid = ? order by c.ord", nid
        )
        out.append(
            {
                # Notes added without a guid get a random one.
                "guid": guid if guid in allowed else "*",
                "notetype": col.models.get(mid)["name"],
                "fields": flds.split("\x1f"),
                "cards": [[ord, name.replace("\x1f", "::")] for ord, name in cards],
            }
        )
    return out


def first_fields(notes) -> list:
    return [n.fields[0] if n.fields else None for n in notes]


def run_case(tmp: str, case: tuple, option: int) -> dict:
    _, row, columns, html, extra = case
    col = build_target(os.path.join(tmp, "t.anki2"), extra)
    path = os.path.join(tmp, "rows.tsv")
    with open(path, "w", encoding="utf-8") as f:
        f.write(HEADER.format(html="true" if html else "false") + "\t".join(row) + "\n")
    meta = col.get_csv_metadata(path, None)
    meta.dupe_resolution = option
    del meta.global_notetype.field_columns[:]
    meta.global_notetype.field_columns.extend(columns)
    log = col.import_csv(ImportCsvRequest(path=path, metadata=meta)).log
    result = {
        "new": first_fields(log.new),
        "updated": first_fields(log.updated),
        "duplicate": first_fields(log.duplicate),
        "conflicting": first_fields(log.conflicting),
        "firstFieldMatch": first_fields(log.first_field_match),
        "emptyFirstField": first_fields(log.empty_first_field),
        "notes": snapshot(col, KNOWN_GUIDS | {row[0]}),
    }
    col.close()
    for suffix in ("", "-wal", "-shm"):
        if os.path.exists(os.path.join(tmp, "t.anki2" + suffix)):
            os.remove(os.path.join(tmp, "t.anki2" + suffix))
    return result


def main(out_path: str) -> None:
    out = {"kind": "csv_first_field", "ankiVersion": "26.09.4", "header": HEADER, "cases": {}}
    with tempfile.TemporaryDirectory() as tmp:
        for name, case in CASES.items():
            what, row, columns, html, extra = case
            out["cases"][name] = {
                "what": what,
                "row": row,
                "fieldColumns": columns,
                "html": html,
                "extra": extra,
                "options": {opt: run_case(tmp, case, value) for opt, value in OPTIONS.items()},
            }
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=1, sort_keys=True, ensure_ascii=False)
        f.write("\n")


if __name__ == "__main__":
    main(sys.argv[1])
