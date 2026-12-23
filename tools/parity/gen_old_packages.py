"""Writes packages as old Anki versions made them, and what REAL Anki 26.09.4 makes of them
(OLD-PACKAGES): `crates/testkit/fixtures/parity/packages/old_*.apkg` and `old_packages.json`.

    .claude/tmp/anki-26.09.4/python tools/parity/gen_old_packages.py <fixtures_dir>
    # <fixtures_dir> = .../crates/testkit/fixtures/parity

Every package has the Legacy 1 layout (Anki 2.0 to 2.1.49): a zip with `collection.anki2`
(schema 11) and a JSON `media` map, no `meta`. That layout is the same for `.apkg` and `.colpkg`,
so each file is used for both paths.

- `old_v1.apkg`: a scheduler v1 collection (`schedVer` 1, no `creationOffset`) with cards in
  every state v1 left behind, filtered decks with and without custom steps (`delays`) and with
  rescheduling off, and one answer of each button and kind.
  `apkg`: imported into a fresh collection, which upgrades the package first
  (`import_export/package/apkg/import/mod.rs:161-176`, `scheduler/upgrade.rs`,
  `storage/revlog/v2_upgrade.sql`). `colpkg`: restored, then upgraded as Anki asks the user to
  (`scheduler/mod.rs` SchedulerUpgradeRequired; backend `upgrade_scheduler`).
- `old_dups.apkg`: tags, decks, note types, fields and templates whose names differ only in case,
  a deck without a name, and deletion records stored twice. Anki walks its maps in random order,
  so which of the decks and note types keeps its name is unspecified: the names are recorded in
  lower case, sorted.
- `old_odd.apkg`: fractional and out-of-range values in the columns Anki reads tolerantly
  (`storage/card/get_card.sql`, `storage/card/mod.rs:84,90`, `storage/revlog/get.sql`,
  `storage/revlog/mod.rs:43-44`).

The JSON is deterministic; the packages are not (guids, wall-clock ids of the stock note types).
"""

import json
import os
import sqlite3
import sys
import tempfile
import zipfile

from anki.buildinfo import version as anki_version
from anki.collection import Collection, ImportAnkiPackageRequest
from anki.import_export_pb2 import ImportAnkiPackageOptions

CRT = 1_795_597_200
MOD = 1_795_600_000
TS = 1_795_700_000  # an intraday learning due (unix seconds)
HOME, CUSTOM, PLAIN, PREVIEW, PREVIEW_CUSTOM = 10, 30, 31, 32, 33
PRESET = 20

# id: (did, type, queue, due, ivl, left, odue, odid)
V1_CARDS = {
    101: (HOME, 2, 1, TS, 7, 2002, 0, 0),  # relearning today
    102: (HOME, 2, 3, 41, 7, 1001, 0, 0),  # relearning, over a day
    103: (HOME, 2, 2, 45, 30, 0, 0, 0),  # plain review
    104: (HOME, 1, 1, TS, 0, 3003, 0, 0),  # learning
    105: (HOME, 0, 0, 5, 0, 0, 0, 0),  # new
    106: (HOME, 2, -1, 40, 9, 0, 0, 0),  # suspended review
    107: (PLAIN, 2, 0, -100000, 20, 0, 50, HOME),  # early review: v1 used the new queue
    108: (PLAIN, 2, 2, -99999, 20, 0, 39, HOME),  # due review
    109: (CUSTOM, 2, 1, TS, 3, 4004, 44, HOME),  # relearning with custom steps
    110: (CUSTOM, 1, 1, TS, 0, 5005, 6, HOME),  # learning with custom steps
    111: (PREVIEW, 0, 0, -100000, 0, 0, 7, HOME),  # preview, new
    112: (PREVIEW, 1, 1, TS, 0, 2002, 8, HOME),  # preview, learning
    113: (PREVIEW, 2, 0, -99998, 15, 0, 60, HOME),  # preview, early review
    114: (PREVIEW_CUSTOM, 1, 3, 42, 0, 1001, 9, HOME),  # preview with custom steps
    115: (HOME, 2, 3, 43, 5, 1001, 44, 1),  # home deck left over, not in a filtered deck
}


def base(tmp: str, count: int) -> tuple[str, dict]:
    """A schema 11 collection made by Anki (`count` Basic notes, ids 1.., cards 101..) as a file,
    and its JSON columns."""
    col = Collection(os.path.join(tmp, "src.anki2"))
    basic = col.models.by_name("Basic")
    for i in range(count):
        note = col.new_note(basic)
        note["Front"], note["Back"] = f"front {i + 1}", "back"
        col.add_note(note, 1)
        nid, cid = note.id, note.cards()[0].id
        col.db.execute("update cards set id=?, nid=?, mod=?, usn=0 where id=?", 101 + i, 1 + i, MOD, cid)
        col.db.execute("update notes set id=?, guid=?, mod=?, usn=0 where id=?", 1 + i, f"old{i + 1}", MOD, nid)
    filtered = col.decks.new_filtered("Filtered")
    pkg = os.path.join(tmp, "src.colpkg")
    template = col.decks.get(filtered)
    col.export_collection_package(pkg, include_media=False, legacy=True)
    path = os.path.join(tmp, "patch.anki2")
    with zipfile.ZipFile(pkg) as z, open(path, "wb") as f:
        f.write(z.read("collection.anki21"))
    db = sqlite3.connect(path)
    assert db.execute("select ver from col").fetchone()[0] == 11
    row = db.execute("select conf, models, decks, dconf from col").fetchone()
    data = dict(zip(("conf", "models", "decks", "dconf"), map(json.loads, row)))
    data["decks"].pop(str(filtered), None)
    data["conf"].update({"curDeck": 1, "activeDecks": [1]})
    data["filtered"] = template
    db.execute("update col set crt=?, mod=?, scm=?", (CRT, MOD * 1000, MOD * 1000))
    db.commit()
    db.close()
    os.remove(os.path.join(tmp, "src.anki2"))
    return path, data


def add_deck(data: dict, did: int, name: str, **changes) -> None:
    source = data["filtered"] if changes.get("dyn") else data["decks"]["1"]
    data["decks"][str(did)] = {**source, "id": did, "name": name, "mod": MOD, "usn": 0, **changes}


def add_shared(data: dict) -> None:
    """Deck Home on a preset with three learning and two relearning steps."""
    preset = json.loads(json.dumps(data["dconf"]["1"]))
    preset.update({"id": PRESET, "name": "Home preset", "mod": MOD, "usn": 0})
    preset["new"]["delays"], preset["lapse"]["delays"] = [1, 10, 60], [5, 20]
    data["dconf"][str(PRESET)] = preset
    add_deck(data, HOME, "Home", conf=PRESET)


def save(path: str, data: dict, statements=()) -> bytes:
    db = sqlite3.connect(path)
    for sql, args in statements:
        db.execute(sql, args)
    for column in ("conf", "models", "decks", "dconf"):
        db.execute(f"update col set {column} = ?", (json.dumps(data[column]),))
    if "tags" in data:
        db.execute("update col set tags = ?", (json.dumps(data["tags"]),))
    db.commit()
    db.close()
    with open(path, "rb") as f:
        out = f.read()
    os.remove(path)
    return out


def write(pkg: str, collection: bytes) -> None:
    with zipfile.ZipFile(pkg, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("collection.anki2", collection)
        z.writestr("media", "{}")


def write_v1(tmp: str, pkg: str) -> None:
    path, data = base(tmp, len(V1_CARDS))
    data["conf"]["schedVer"] = 1
    for key in ("creationOffset", "sched2021", "rollover"):
        data["conf"].pop(key, None)
    add_shared(data)
    add_deck(data, CUSTOM, "Cram custom", dyn=1, resched=True, delays=[1, 2, 3, 4])
    add_deck(data, PLAIN, "Cram plain", dyn=1, resched=True, delays=None)
    add_deck(data, PREVIEW, "Cram preview", dyn=1, resched=False, delays=None)
    add_deck(data, PREVIEW_CUSTOM, "Cram preview custom", dyn=1, resched=False, delays=[7])
    statements = [
        ("update cards set did=?, type=?, queue=?, due=?, ivl=?, left=?, odue=?, odid=?, factor=2500, reps=4, lapses=1 where id=?", (*values, cid))
        for cid, values in V1_CARDS.items()
    ]
    statements.append(("delete from revlog", ()))
    for kind in range(4):
        for ease in range(1, 5):
            statements.append((
                "insert into revlog values (?, 101, 0, ?, 3, -600, 2500, 4000, ?)",
                (MOD * 1000 + kind * 10 + ease, ease, kind),
            ))
    write(pkg, save(path, data, statements))


def write_dups(tmp: str, pkg: str) -> None:
    path, data = base(tmp, 4)
    data["conf"]["schedVer"] = 2
    add_deck(data, 40, "Foo")
    add_deck(data, 41, "foo")
    add_deck(data, 42, "FOO")
    add_deck(data, 43, "")
    basic = next(m for m in data["models"].values() if m["name"] == "Basic")
    twin = json.loads(json.dumps(basic))
    twin.update({"id": 500, "name": "basic", "mod": MOD, "usn": 0})
    twin["flds"][1]["name"] = "front"
    extra = json.loads(json.dumps(twin["tmpls"][0]))
    extra.update({"name": "card 1", "ord": 1, "qfmt": "{{front}}"})
    twin["tmpls"].append(extra)
    for part in twin["flds"] + twin["tmpls"]:
        part["id"] = None
    data["models"]["500"] = twin
    data["tags"] = {"Verb": 0, "verb": 0, "noun": 0}
    statements = [("update cards set did = 40 + id - 101, type=2, queue=2, due=3, ivl=3, factor=2500", ())]
    statements.append(("update notes set mid = 500 where id = 3", ()))
    for usn in (3, 4):
        statements.append(("insert into graves (usn, oid, type) values (?, 77, 0)", (usn,)))
    write(pkg, save(path, data, statements))


def write_odd(tmp: str, pkg: str) -> None:
    path, data = base(tmp, 6)
    data["conf"]["schedVer"] = 2
    add_shared(data)
    add_deck(data, PLAIN, "Cram plain", dyn=1, resched=True, delays=None)
    write(pkg, save(path, data, [
        ("update cards set did = ?", (HOME,)),
        ("update cards set due = 3000000000 where id = 101", ()),
        ("update cards set due = 1.5 where id = 102", ()),
        ("update cards set type=2, queue=2, due=9, ivl=5.5, factor=2500, mod=? where id = 103", (MOD + 0.75,)),
        ("update cards set did=?, odid=?, odue=99999999999 where id = 104", (PLAIN, HOME)),
        ("update cards set did=?, odid=?, odue=2.5 where id = 105", (PLAIN, HOME)),
        ("update cards set type=2, queue=2, due=9, ivl=4, factor=2500 where id = 106", ()),
        ("delete from revlog", ()),
        ("insert into revlog values (?, 103, 0, 3, 5.5, -60.5, 2500, 4000, 1)", (MOD * 1000 + 1,)),
        ("insert into revlog values (?, 103, 0, 3, 5, 3, 2500, 5000000000, 1)", (MOD * 1000 + 2,)),
        ("insert into revlog values (?, 103, 0, 3, 5, 3, 2500, 12.5, 1)", (MOD * 1000 + 3,)),
        ("insert into revlog values (?, 103, 0, 3, 5, 3, 2500, 4000, 9)", (MOD * 1000 + 4,)),
        ("insert into revlog values (?, 103, 0, 3, 5, 3, 2500, -5, 1.5)", (MOD * 1000 + 5,)),
    ]))


def revlog(col: Collection) -> list:
    return col.db.all("select id, cid, ease, ivl, lastIvl, factor, time, type from revlog order by id")


def deck_names(col: Collection) -> dict:
    return {str(d.id): d.name for d in col.decks.all_names_and_ids()}


def imported(tmp: str, pkg: str) -> Collection:
    path = os.path.join(tmp, "target.anki2")
    if os.path.exists(path):
        os.remove(path)
    col = Collection(path)
    options = ImportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True)
    col.import_anki_package(ImportAnkiPackageRequest(package_path=pkg, options=options))
    return col


def restored(tmp: str, pkg: str) -> Collection:
    path = os.path.join(tmp, "restored.anki2")
    if os.path.exists(path):
        os.remove(path)
    col = Collection(path)
    backend = col._backend
    col.close()
    media = os.path.join(tmp, "restored.media")
    os.makedirs(media, exist_ok=True)
    backend.import_collection_package(
        col_path=path, backup_path=pkg, media_folder=media, media_db=os.path.join(tmp, "restored.mdb")
    )
    return Collection(path)


def v1_results(tmp: str, pkg: str) -> dict:
    col = imported(tmp, pkg)
    names = deck_names(col)
    # Day-number dues move to the target's day count, which depends on when this runs.
    cards = {
        str(cid): {"deck": names[str(did)], "type": t, "queue": q, "ivl": ivl, "left": left, "due": due if due > 1_000_000_000 else None}
        for cid, did, t, q, ivl, left, due in col.db.all("select id, did, type, queue, ivl, left, due from cards order by id")
    }
    apkg = {"cards": cards, "revlog": revlog(col)}
    col.close()
    col = restored(tmp, pkg)
    before = col.get_config("schedVer", None)
    col._backend.upgrade_scheduler()
    colpkg = {
        "schedVerBefore": before,
        "schedVer": col.get_config("schedVer", None),
        "hasCreationOffset": col.get_config("creationOffset", None) is not None,
        "cards": col.db.all("select id, did, type, queue, due, ivl, left, odue, odid from cards order by id"),
        "revlog": revlog(col),
    }
    col.close()
    return {"apkg": apkg, "colpkg": colpkg}


def dups_results(tmp: str, pkg: str) -> dict:
    col = restored(tmp, pkg)
    twin = col.models.get(500)
    out = {
        "decks": sorted(name.lower() for name in deck_names(col).values()),
        "notetypes": sorted(n.name.lower() for n in col.models.all_names_and_ids()),
        "fields": [f["name"] for f in twin["flds"]],
        "templates": [t["name"] for t in twin["tmpls"]],
        "tags": sorted(t.lower() for t in col.tags.all()),
        "graves": col.db.all("select oid, type from graves"),
    }
    col.close()
    col = imported(tmp, pkg)
    out["apkgDecks"] = sorted(name.lower() for name in deck_names(col).values())
    col.close()
    return out


def odd_results(tmp: str, pkg: str) -> dict:
    col = imported(tmp, pkg)
    out = {
        # The two review cards' day-number dues depend on when this runs.
        "cards": [
            [cid, None if ctype == 2 else due, ivl, odue, mod]
            for cid, ctype, due, ivl, odue, mod in col.db.all("select id, type, due, ivl, odue, mod from cards order by id")
        ],
        "revlog": revlog(col),
    }
    col.close()
    return out


def main(fixtures_dir: str) -> None:
    packages = os.path.abspath(os.path.join(fixtures_dir, "packages"))
    out = {"kind": "old_packages", "ankiVersion": anki_version, "generator": "tools/parity/gen_old_packages.py"}
    for name, build, results in (
        ("v1", write_v1, v1_results),
        ("dups", write_dups, dups_results),
        ("odd", write_odd, odd_results),
    ):
        pkg = os.path.join(packages, f"old_{name}.apkg")
        with tempfile.TemporaryDirectory() as tmp:
            build(tmp, pkg)
            out[name] = results(tmp, pkg)
    with open(os.path.join(packages, "old_packages.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1, sort_keys=True)
        f.write("\n")


if __name__ == "__main__":
    main(sys.argv[1])
