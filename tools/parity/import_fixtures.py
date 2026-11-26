"""Generate real-Anki `.apkg` fixtures for the package readers (P08.02).

Usage (from the repo root, with the official `anki` PyPI package installed):

    python3 -I tools/parity/import_fixtures.py crates/testkit/fixtures/apkg

Writes, into the output directory:
- `latest.apkg`  — `export_anki_package(legacy=False)`: meta v3, schema 18 `collection.anki21b`.
- `legacy.apkg`  — `export_anki_package(legacy=True)`: meta v2, schema 11 `collection.anki21`.
- `expected.json` — what a reader must find in both (built from the source collection through
  Anki's own Python API, so it is the referee, not our code).

Ids and timestamps come from the wall clock, so files differ between runs; tests compare against
`expected.json` from the same run, never against hard-coded ids.
"""

import json
import os
import sys
import tempfile

from anki.buildinfo import version as anki_version
from anki.collection import Collection, ExportAnkiPackageOptions
from anki.import_export_pb2 import ExportLimit
from anki.decks import DeckId
from anki.scheduler.v3 import CardAnswer


def build(col: Collection) -> None:
    # Decks: nested normal decks with a custom preset, plus one filtered deck.
    parent = col.decks.id("Lang")
    child = col.decks.id("Lang::Japanese Vocab")
    conf = col.decks.add_config_returning_id("Fixture Preset")
    cfg = col.decks.get_config(conf)
    cfg["new"]["perDay"] = 33
    cfg["new"]["delays"] = [2.0, 15.0, 60.0]
    cfg["rev"]["perDay"] = 444
    cfg["lapse"]["delays"] = [5.0]
    cfg["lapse"]["leechFails"] = 6
    cfg["lapse"]["leechAction"] = 0  # suspend
    col.decks.update_config(cfg)
    deck = col.decks.get(child)
    deck["conf"] = conf
    deck["desc"] = "Child <b>description</b>"
    col.decks.save(deck)

    # Note types: stock Basic, Basic (and reversed card), Cloze, and a customised copy of Basic.
    basic = col.models.by_name("Basic")
    reversed_ = col.models.by_name("Basic (and reversed card)")
    cloze = col.models.by_name("Cloze")
    custom = col.models.copy(basic, add=False)
    custom["name"] = "Custom Vocab"
    col.models.add_field(custom, col.models.new_field("Notes"))
    custom["flds"][0]["sticky"] = True
    custom["flds"][1]["rtl"] = True
    custom["flds"][2]["description"] = "Extra notes"
    custom["flds"][2]["plainText"] = True
    custom["css"] = ".card { color: teal; }"
    custom["sortf"] = 1
    custom["tmpls"][0]["qfmt"] = "{{Front}}<br>{{Notes}}"
    col.models.add_dict(custom)
    custom = col.models.by_name("Custom Vocab")

    def add(model, fields, deck_id, tags=()):
        note = col.new_note(model)
        for i, value in enumerate(fields):
            note.fields[i] = value
        note.tags = list(tags)
        col.add_note(note, DeckId(deck_id))
        return note

    add(basic, ["hello", "world"], parent, ["greeting", "Lang::en"])
    add(reversed_, ["猫", "cat"], child, ["kanji"])
    add(cloze, ["{{c1::Paris}} is the capital of {{c2::France}}", "geo"], parent)
    add(custom, ["犬", "dog", "pet"], child, ["kanji", "animal"])
    media_name = col.media.write_data("fixture.png", b"\x89PNG fixture bytes")
    add(basic, [f'<img src="{media_name}">', "a picture [sound:missing.mp3]"], parent)

    # Some scheduling history: answer a few cards with the v3 scheduler.
    col.decks.select(parent)
    for rating in (CardAnswer.GOOD, CardAnswer.GOOD, CardAnswer.AGAIN, CardAnswer.EASY):
        queued = col.sched.get_queued_cards()
        if not queued.cards:
            break
        card = col.get_card(queued.cards[0].card.id)
        card.start_timer()
        states = col._backend.get_scheduling_states(card.id)
        answer = col.sched.build_answer(card=card, states=states, rating=rating)
        col.sched.answer_card(answer)

    # One suspended + flagged card.
    cid = col.find_cards("deck:Lang::Japanese*")[0]
    col.sched.suspend_cards([cid])
    col.set_user_flag_for_cards(3, [cid])

    # Filtered deck pulling the cloze cards.
    did = col.decks.new_filtered("Cram")
    fdeck = col.decks.get(did)
    fdeck["terms"] = [["note:Cloze", 50, 1]]
    fdeck["resched"] = False
    col.decks.save(fdeck)
    col.sched.rebuild_filtered_deck(did)


def expected(col: Collection) -> dict:
    notes = []
    for nid in sorted(col.find_notes("")):
        note = col.get_note(nid)
        notes.append(
            {
                "guid": note.guid,
                "notetype": note.note_type()["name"],
                "fields": list(note.fields),
                "tags": list(note.tags),
            }
        )
    cards = []
    for cid in sorted(col.find_cards("")):
        card = col.get_card(cid)
        cards.append(
            {
                "guid": card.note().guid,
                "ord": card.ord,
                "deck": col.decks.name(card.did),
                "odeck": col.decks.name(card.odid) if card.odid else None,
                "type": card.type,
                "queue": card.queue,
                "due": card.due,
                "ivl": card.ivl,
                "factor": card.factor,
                "reps": card.reps,
                "lapses": card.lapses,
                "left": card.left,
                "odue": card.odue,
                "flags": card.flags,
            }
        )
    notetypes = []
    # The package carries only note types that have notes (Anki's exporter skips unused ones).
    used = {col.get_note(nid).mid for nid in col.find_notes("")}
    for nt in col.models.all():
        if nt["id"] not in used:
            continue
        notetypes.append(
            {
                "name": nt["name"],
                "kind": nt["type"],
                "sortf": nt["sortf"],
                "css": nt["css"],
                "fields": [
                    {
                        "name": f["name"],
                        "sticky": f["sticky"],
                        "rtl": f["rtl"],
                        "description": f.get("description", ""),
                        "plainText": f.get("plainText", False),
                    }
                    for f in nt["flds"]
                ],
                "templates": [
                    {"name": t["name"], "qfmt": t["qfmt"], "afmt": t["afmt"]} for t in nt["tmpls"]
                ],
            }
        )
    decks = []
    for d in col.decks.all():
        entry = {"name": d["name"], "filtered": bool(d["dyn"])}
        if d["dyn"]:
            entry["terms"] = d["terms"]
            entry["resched"] = d["resched"]
        else:
            entry["preset"] = col.decks.get_config(d["conf"])["name"]
            entry["desc"] = d.get("desc", "")
        decks.append(entry)
    presets = []
    for c in col.decks.all_config():
        presets.append(
            {
                "name": c["name"],
                "newPerDay": c["new"]["perDay"],
                "learnSteps": c["new"]["delays"],
                "reviewsPerDay": c["rev"]["perDay"],
                "relearnSteps": c["lapse"]["delays"],
                "leechThreshold": c["lapse"]["leechFails"],
                "leechAction": c["lapse"]["leechAction"],
            }
        )
    revlog = col.db.list("select count() from revlog")[0]
    return {
        "ankiVersion": anki_version,
        "crt": col.crt,
        "notes": notes,
        "cards": cards,
        "notetypes": sorted(notetypes, key=lambda n: n["name"]),
        "decks": sorted(decks, key=lambda d: d["name"]),
        "presets": sorted(presets, key=lambda p: p["name"]),
        "revlogCount": revlog,
        "media": sorted(os.listdir(col.media.dir())),
    }


def main() -> None:
    out = os.path.abspath(sys.argv[1])
    os.makedirs(out, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        col = Collection(os.path.join(tmp, "fixture.anki2"))
        build(col)
        for legacy, name in ((False, "latest.apkg"), (True, "legacy.apkg")):
            col.export_anki_package(
                out_path=os.path.join(out, name),
                options=ExportAnkiPackageOptions(
                    with_scheduling=True, with_deck_configs=True, with_media=True, legacy=legacy
                ),
                limit=ExportLimit(),
            )
        with open(os.path.join(out, "expected.json"), "w", encoding="utf-8") as fh:
            json.dump(expected(col), fh, ensure_ascii=False, indent=1, sort_keys=True)
            fh.write("\n")
        col.close()


if __name__ == "__main__":
    main()
