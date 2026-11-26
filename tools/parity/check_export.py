"""Cross-check (P08.04): the official `anki` package must import Athena's .apkg exports.

Usage:
  ATHENA_EXPORT_DIR=$PWD/target/p0804 cargo nextest run -p athena-core exports_for_the_anki_cross_check
  python3 -I tools/parity/check_export.py target/p0804 crates/testkit/fixtures/parity/packages.json

For each `athena-*.apkg` in the directory, imports it into a fresh Anki collection and compares
notes (guid, fields, tags, note type), cards (deck, type, queue, due, ivl, factor, reps, lapses,
flags) and revlog count with packages.json (what Anki reported for the source collection; its today is day 0).
Exits non-zero on any mismatch.
"""

import json
import os
import sys
import tempfile

from anki.collection import Collection, ImportAnkiPackageOptions, ImportAnkiPackageRequest


# col.crt of the fixture packages; the source collection's "today" is day 0.
SOURCE_CRT = 1_795_597_200


def expected_due(card):
    """Raw due (new-card positions, filtered positions) or day number; None for epoch secs."""
    for key in ("dueRaw", "dueDaysFromToday"):
        if key in card:
            return card[key]
    return None


def check(path, expected):
    tmp = tempfile.mkdtemp()
    col = Collection(os.path.join(tmp, "c.anki2"))
    # Same crt as the fixture so review dues are comparable.
    col.db.execute("update col set crt = ?", SOURCE_CRT)
    col.close()
    col = Collection(os.path.join(tmp, "c.anki2"))
    out = col.import_anki_package(
        ImportAnkiPackageRequest(
            package_path=path,
            options=ImportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True),
        )
    )
    problems = []
    if len(out.log.new) != len(expected["notes"]):
        problems.append(f"new notes {len(out.log.new)} != {len(expected['notes'])}")
    notes = {}
    for nid in col.find_notes(""):
        n = col.get_note(nid)
        notes[n.guid] = {
            "fields": list(n.fields),
            "tags": sorted(n.tags),
            "notetype": n.note_type()["name"],
        }
    for e in expected["notes"]:
        got = notes.get(e["guid"])
        want = {"fields": e["fields"], "tags": sorted(e["tags"]), "notetype": e["notetype"]}
        if got is None:
            problems.append(f"missing note {e['guid']}")
        elif got["fields"] != want["fields"] or got["tags"] != want["tags"]:
            problems.append(f"note {e['guid']}: {got} != {want}")
        elif not got["notetype"].startswith(want["notetype"]):
            problems.append(f"note {e['guid']} type {got['notetype']} != {want['notetype']}")
    cards = {}
    for cid in col.find_cards(""):
        c = col.get_card(cid)
        cards[(c.note().guid, c.ord)] = {
            "deck": col.decks.name(c.did),
            "type": c.type,
            "queue": c.queue,
            "ivl": c.ivl,
            "factor": c.factor,
            "reps": c.reps,
            "lapses": c.lapses,
            "flags": c.flags,
            "due": c.due,
        }
    if len(cards) != len(expected["cards"]):
        problems.append(f"cards {len(cards)} != {len(expected['cards'])}")
    for e in expected["cards"]:
        got = cards.get((e["guid"], e["ord"]))
        if got is None:
            problems.append(f"missing card {e['guid']}/{e['ord']}")
            continue
        for key in ("deck", "type", "queue", "ivl", "factor", "reps", "lapses", "flags"):
            if got[key] != e[key]:
                problems.append(f"card {e['guid']}/{e['ord']} {key}: {got[key]} != {e[key]}")
        # Filtered-deck dues are rewritten by Anki's import; compare the rest.
        if e["odeck"] is None and got["due"] != expected_due(e):
            problems.append(f"card {e['guid']}/{e['ord']} due: {got['due']} != {expected_due(e)}")
    revlog = col.db.scalar("select count() from revlog")
    if revlog != len(expected["revlog"]):
        problems.append(f"revlog {revlog} != {len(expected['revlog'])}")
    media = sorted(os.listdir(col.media.dir()))
    if media != sorted(expected["media"]):
        problems.append(f"media {media} != {expected['media']}")
    col.close()
    return problems


def main():
    directory, expected_path = sys.argv[1], sys.argv[2]
    with open(expected_path) as f:
        expected = json.load(f)["scenarios"][0]["output"]
    failed = False
    for name in sorted(os.listdir(directory)):
        if not (name.startswith("athena-") and name.endswith(".apkg")):
            continue
        problems = check(os.path.join(directory, name), expected)
        print(f"{name}: {'OK' if not problems else 'FAIL'}")
        for p in problems:
            print("  " + p)
        failed |= bool(problems)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
