"""Cross-check (P08.04, PARITY-EXPORT): the official `anki` package must import Jade's .apkg exports.

Usage:
  JADE_EXPORT_DIR=$PWD/target/p0804 cargo nextest run -p jade-core exports_for_the_anki_cross_check
  python3 -I tools/parity/check_export.py target/p0804 crates/testkit/fixtures/parity/packages.json \
      [--deck-fixture crates/testkit/fixtures/parity/packages/export_deck.json] \
      [--media-fixture crates/testkit/fixtures/parity/packages/export_media.json] \
      [--dummy-fixture crates/testkit/fixtures/parity/packages/export_dummy.json]

For each `jade-*.apkg` in the directory, imports it into a fresh Anki collection and compares
notes (guid, fields, tags, note type), cards (deck, type, queue, due, ivl, factor, reps, lapses,
flags) and revlog count with packages.json (what Anki reported for the source collection; its today is day 0).
Exits non-zero on any mismatch.

Deck scope (EXPORT-DECK-SIBLING-CARDS): with `deck-source.apkg` in the directory, real Anki imports
that source, makes its OWN deck export of "Lang" (DeckIdLimit, as its Export dialog does; with and
without scheduling), and each `jade-deck-{sched,nosched}.apkg` is compared with it after both are
imported into fresh Anki collections: notes, cards, the deck list and the revlog (count and
rows by card). Expected differences: EXPORT-DECK-ODID (see ODID_ONLY_GUIDS); without scheduling,
card dues are a known gap (EXPORT-NO-SCHED-RESET) and are listed, not failed.
`--deck-fixture PATH` writes Anki's side there (replayed by the Rust test without Python).

Media (EXPORT-MEDIA-GATHER-PARITY): with `media-source.apkg` in the directory, real Anki imports
that source, gets every file of `media-source-files/` in its media folder, and makes its OWN
whole-collection export with media. Its package media and `jade-media.apkg`'s are compared
(name + sha1), and so are the media folders of fresh Anki collections that imported each.
Expected difference: EXPORT-MEDIA-SUPERSET (see MEDIA_SUPERSET).
`--media-fixture PATH` writes Anki's side there (replayed by the Rust test without Python).

Dummy (EXPORT-DUMMY-NOTE): every `jade*.apkg` / `jade*.colpkg` holds `collection.anki2` like
real Anki's own exports (latest and legacy .apkg, .colpkg of a fresh collection; rslib
colpkg/export.rs:173-205): the same facts (zip method, page size, journal mode, ver, notes,
cards), and real Anki opening it sees one note on "Basic" whose first field is its own
tr.exporting_colpkg_too_new(), with a new card in "Default".
`--dummy-fixture PATH` writes Anki's side there (replayed by the Rust test without Python).
"""

import hashlib
import json
import os
import shutil
import sqlite3
import sys
import tempfile
import zipfile
from compression import zstd

from anki.import_export_pb2 import MediaEntries

from anki.collection import (
    Collection,
    DeckIdLimit,
    ExportAnkiPackageOptions,
    ImportAnkiPackageOptions,
    ImportAnkiPackageRequest,
)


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


def check_scratch(path, exp):
    """A deck built from scratch in Jade (PARITY-EXPORT): notes, cards, scheduling, revlog,
    media and note types as real Anki sees them after importing."""
    tmp = tempfile.mkdtemp()
    col = Collection(os.path.join(tmp, "c.anki2"))
    col.db.execute("update col set crt = ?", exp["crt"])
    col.close()
    col = Collection(os.path.join(tmp, "c.anki2"))
    out = col.import_anki_package(
        ImportAnkiPackageRequest(
            package_path=path,
            options=ImportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True),
        )
    )
    problems = []
    if len(out.log.new) != len(exp["notes"]):
        problems.append(f"new notes {len(out.log.new)} != {len(exp['notes'])}")
    guid_ord = {}
    notes = {}
    for nid in col.find_notes(""):
        n = col.get_note(nid)
        notes[n.guid] = n
    if len(notes) != len(exp["notes"]):
        problems.append(f"notes {len(notes)} != {len(exp['notes'])}")
    for e in exp["notes"]:
        n = notes.get(e["guid"])
        if n is None:
            problems.append(f"missing note {e['guid']}")
            continue
        nt = n.note_type()
        if list(n.fields) != e["fields"]:
            problems.append(f"note {e['guid']} fields {list(n.fields)} != {e['fields']}")
        if sorted(n.tags) != sorted(e["tags"]):
            problems.append(f"note {e['guid']} tags {sorted(n.tags)} != {sorted(e['tags'])}")
        # Anki may rename a clashing stock type ("Basic-xxxxx"); a custom one must match.
        if not nt["name"].startswith(e["notetype"]):
            problems.append(f"note {e['guid']} type {nt['name']} != {e['notetype']}")
        names = [t["name"] for t in nt["tmpls"]]
        if names != e["templates"]:
            problems.append(f"note {e['guid']} templates {names} != {e['templates']}")
    cards = {}
    for cid in col.find_cards(""):
        c = col.get_card(cid)
        key = (c.note().guid, c.ord)
        cards[key] = c
        guid_ord[cid] = key
    if len(cards) != len(exp["cards"]):
        problems.append(f"cards {len(cards)} != {len(exp['cards'])}")
    for e in exp["cards"]:
        c = cards.get((e["guid"], e["ord"]))
        tag = f"card {e['guid']}/{e['ord']}"
        if c is None:
            problems.append(f"missing {tag}")
            continue
        got = {"deck": col.decks.name(c.did), "type": int(c.type), "queue": int(c.queue),
               "due": c.due, "ivl": c.ivl, "factor": c.factor, "reps": c.reps,
               "lapses": c.lapses, "flags": c.flags}
        for key, value in got.items():
            if value != e[key]:
                problems.append(f"{tag} {key}: {value} != {e[key]}")
    rows = col.db.all("select id, cid, ease, ivl, lastIvl, factor from revlog order by id")
    # Observed with anki 26.09.4: its importer re-stamps revlog ids with the import time (they
    # stay unique and in answer order), so ids are checked for order only, not value.
    got_ids = [r[0] for r in rows]
    if got_ids != sorted(set(got_ids)):
        problems.append(f"revlog ids not unique/ascending: {got_ids}")
    got_rev = [
        {"guid": guid_ord[r[1]][0], "ord": guid_ord[r[1]][1],
         "ease": r[2], "ivl": r[3], "lastIvl": r[4], "factor": r[5]}
        for r in rows if r[1] in guid_ord
    ]
    want_rev = [
        {k: v for k, v in r.items() if k != "id"}
        for r in sorted(exp["revlog"], key=lambda r: r["id"])
    ]
    if len(rows) != len(want_rev):
        problems.append(f"revlog rows {len(rows)} != {len(want_rev)}")
    if got_rev != want_rev:
        problems.append(f"revlog {got_rev} != {want_rev}")
    media_dir = col.media.dir()
    media = sorted(os.listdir(media_dir))
    if media != sorted(exp["media"]):
        problems.append(f"media {media} != {sorted(exp['media'])}")
    for name, hexbytes in exp["media"].items():
        p = os.path.join(media_dir, name)
        if not os.path.exists(p) or open(p, "rb").read().hex() != hexbytes:
            problems.append(f"media {name} content differs or is missing")
    col.close()
    return problems


def fresh_collection():
    tmp = tempfile.mkdtemp()
    path = os.path.join(tmp, "c.anki2")
    col = Collection(path)
    col.db.execute("update col set crt = ?", SOURCE_CRT)
    col.close()
    return Collection(path)


def import_into_fresh(package, with_scheduling):
    col = fresh_collection()
    col.import_anki_package(
        ImportAnkiPackageRequest(
            package_path=package,
            options=ImportAnkiPackageOptions(
                with_scheduling=with_scheduling, with_deck_configs=with_scheduling
            ),
        )
    )
    return col


def anki_deck_export(source, deck, with_scheduling, out):
    """Real Anki's own export of `deck` (with children) from the source collection."""
    col = import_into_fresh(source, True)
    did = col.decks.id_for_name(deck)
    col.export_anki_package(
        out_path=out,
        options=ExportAnkiPackageOptions(
            with_scheduling=with_scheduling,
            with_deck_configs=with_scheduling,
            with_media=True,
            legacy=False,
        ),
        limit=DeckIdLimit(did),
    )
    col.close()


def describe(col):
    notes = []
    for nid in col.find_notes(""):
        n = col.get_note(nid)
        notes.append({"guid": n.guid, "fields": list(n.fields), "tags": sorted(n.tags)})
    cards = []
    for cid in col.find_cards(""):
        c = col.get_card(cid)
        cards.append({
            "guid": c.note().guid, "ord": c.ord, "deck": col.decks.name(c.did),
            "type": int(c.type), "queue": int(c.queue), "due": c.due, "ivl": c.ivl,
            "reps": c.reps, "lapses": c.lapses, "flags": c.flags,
        })
    decks = [
        {"name": d.name, "filtered": bool(col.decks.is_filtered(d.id))}
        for d in col.decks.all_names_and_ids()
    ]
    revlog = []
    for cid, ease, ivl in col.db.all("select cid, ease, ivl from revlog order by id"):
        c = col.get_card(cid)
        revlog.append({"guid": c.note().guid, "ord": c.ord, "ease": ease, "ivl": ivl})
    return {
        "notes": sorted(notes, key=lambda n: n["guid"]),
        "cards": sorted(cards, key=lambda c: (c["guid"], c["ord"])),
        "decks": sorted(decks, key=lambda d: d["name"]),
        "revlog": revlog,
    }


# EXPECTED difference (EXPORT-DECK-ODID): Jade's deck export also takes notes whose cards sit in
# a filtered deck whose home is in the tree. Anki's Export dialog selects by current deck only:
# DeckIdLimit -> DeckIdWithChildren (rslib/src/import_export/service.rs:118) -> `c.did in`
# (rslib/src/search/sqlwriter.rs:540-551). In the source that is guid0003 (both cards in "Cram",
# home "Lang"): its note, its cards, its revlog row and the filtered deck "Cram" are extra on
# Jade's side. Anything else must match.
ODID_ONLY_GUIDS = {"guid0003"}
ODID_ONLY_DECKS = {"Cram"}


def expected_extra(key, item):
    if key == "decks":
        return item["name"] in ODID_ONLY_DECKS
    return item["guid"] in ODID_ONLY_GUIDS


def without_due(items):
    return [{k: v for k, v in c.items() if k != "due"} for c in items]


def diff(jade, anki, compare_due=True):
    """Problems, and notes on known differences (expected or a known gap)."""
    problems, known = [], []
    jade = dict(jade)
    extra = {k: [x for x in jade[k] if expected_extra(k, x)] for k in ("notes", "cards", "decks", "revlog")}
    for key, items in extra.items():
        known += [f"expected (EXPORT-DECK-ODID): {key} Jade has {json.dumps(x, sort_keys=True)}" for x in items]
        jade[key] = [x for x in jade[key] if not expected_extra(key, x)]
    if not compare_due:
        # KNOWN GAP (EXPORT-NO-SCHED-RESET): without scheduling Anki keeps a new card's position
        # and numbers the others from the next position (gather.rs:170-182,
        # scheduler/new.rs:42-63); Jade numbers every card by its note's index. Dues are listed,
        # not failed, until that is decided.
        dues = {(c["guid"], c["ord"]): c["due"] for c in anki["cards"]}
        for c in jade["cards"]:
            want = dues.get((c["guid"], c["ord"]))
            if want is not None and want != c["due"]:
                known.append(f"known gap (EXPORT-NO-SCHED-RESET): card {c['guid']}/{c['ord']} due {c['due']} != Anki {want}")
        jade = dict(jade, cards=without_due(jade["cards"]))
        anki = dict(anki, cards=without_due(anki["cards"]))
    for key in ("notes", "cards", "decks", "revlog"):
        got = {json.dumps(x, sort_keys=True) for x in jade[key]}
        want = {json.dumps(x, sort_keys=True) for x in anki[key]}
        problems += [f"{key}: Anki has, Jade lacks {x}" for x in sorted(want - got)]
        problems += [f"{key}: Jade has, Anki lacks {x}" for x in sorted(got - want)]
    if len(jade["revlog"]) != len(anki["revlog"]):
        problems.append(f"revlog count {len(jade['revlog'])} != Anki {len(anki['revlog'])}")
    return problems, known


def check_deck_scope(directory, fixture_out):
    source = os.path.join(directory, "deck-source.apkg")
    sides = {}
    failed = False
    for mode, with_scheduling in (("sched", True), ("nosched", False)):
        out = os.path.join(tempfile.mkdtemp(), f"anki-deck-{mode}.apkg")
        anki_deck_export(source, "Lang", with_scheduling, out)
        col = import_into_fresh(out, with_scheduling)
        anki = describe(col)
        col.close()
        sides[mode] = anki
        name = f"jade-deck-{mode}.apkg"
        col = import_into_fresh(os.path.join(directory, name), with_scheduling)
        jade = describe(col)
        col.close()
        problems, known = diff(jade, anki, compare_due=with_scheduling)
        print(f"{name}: {'OK' if not problems else 'FAIL'}")
        for p in problems:
            print("  " + p)
        for k in known:
            print("  " + k)
        failed |= bool(problems)
    if fixture_out:
        with open(fixture_out, "w") as f:
            json.dump({"deck": "Lang", "anki": sides}, f, indent=1, sort_keys=True)
            f.write("\n")
    return failed


# EXPECTED difference (EXPORT-MEDIA-SUPERSET): Jade also scans note-type templates and CSS for
# every media reference, so a file only a template names without a leading underscore
# (`<img src="logo.png">`) travels with Jade's export. Anki gathers note-type files by the
# underscore patterns only (rslib/src/notetype/mod.rs:675-686, text.rs:170-207). Its importer
# keeps such a file only when a field uses it (import/media.rs:143-145, notes.rs:493-507), so
# only the package lists differ, never the imported media folders.
MEDIA_SUPERSET = {"logo.png"}


def package_media(path):
    """{name: sha1} of a Latest package's media (zstd protobuf map, zstd entries)."""
    with zipfile.ZipFile(path) as z:
        entries = MediaEntries.FromString(zstd.decompress(z.read("media"))).entries
        return {
            e.name: hashlib.sha1(zstd.decompress(z.read(str(i)))).hexdigest()
            for i, e in enumerate(entries)
        }


def folder_media(col):
    d = col.media.dir()
    return {
        n: hashlib.sha1(open(os.path.join(d, n), "rb").read()).hexdigest()
        for n in os.listdir(d)
        if os.path.isfile(os.path.join(d, n))
    }


def as_rows(media):
    return [{"name": n, "sha1": media[n]} for n in sorted(media)]


def media_diff(label, jade, anki, expected_extra=frozenset()):
    problems, known = [], []
    for name in sorted(set(anki) | set(jade)):
        if name in expected_extra and name in jade and name not in anki:
            known.append(f"expected (EXPORT-MEDIA-SUPERSET): {label} Jade has {name}")
        elif name not in jade:
            problems.append(f"{label}: Anki has, Jade lacks {name}")
        elif name not in anki:
            problems.append(f"{label}: Jade has, Anki lacks {name}")
        elif jade[name] != anki[name]:
            problems.append(f"{label}: {name} sha1 {jade[name]} != Anki {anki[name]}")
    return problems, known


def check_media(directory, fixture_out):
    col = import_into_fresh(os.path.join(directory, "media-source.apkg"), True)
    files = os.path.join(directory, "media-source-files")
    for name in os.listdir(files):
        shutil.copyfile(os.path.join(files, name), os.path.join(col.media.dir(), name))
    problems = []
    # The LaTeX image names Anki computes must be files of the source (else the check is void).
    for nid in col.find_notes(""):
        n = col.get_note(nid)
        svg = bool(n.note_type().get("latexsvg", False))
        for field in n.fields:
            out = col._backend.extract_latex(text=field, svg=svg, expand_clozes=False)
            for latex in out.latex:
                if latex.filename not in os.listdir(files):
                    problems.append(f"source lacks Anki's LaTeX image {latex.filename}")
    out = os.path.join(tempfile.mkdtemp(), "anki-media.apkg")
    col.export_anki_package(
        out_path=out,
        options=ExportAnkiPackageOptions(
            with_scheduling=True, with_deck_configs=True, with_media=True, legacy=False
        ),
        limit=None,
    )
    col.close()
    jade_path = os.path.join(directory, "jade-media.apkg")
    anki_pkg, jade_pkg = package_media(out), package_media(jade_path)
    print("Anki's own export media: " + ", ".join(sorted(anki_pkg)))
    p, known = media_diff("package", jade_pkg, anki_pkg, MEDIA_SUPERSET)
    problems += p
    imported = {}
    for side, path in (("anki", out), ("jade", jade_path)):
        c = import_into_fresh(path, True)
        imported[side] = folder_media(c)
        c.close()
    p, k = media_diff("imported", imported["jade"], imported["anki"])
    problems += p
    known += k
    print(f"jade-media.apkg: {'OK' if not problems else 'FAIL'}")
    for line in problems + known:
        print("  " + line)
    if fixture_out:
        with open(fixture_out, "w") as f:
            json.dump(
                {
                    "anki": {"package": as_rows(anki_pkg), "imported": as_rows(imported["anki"])},
                    "expected_extra": sorted(MEDIA_SUPERSET),
                },
                f,
                indent=1,
                sort_keys=True,
            )
            f.write("\n")
    return bool(problems)


def dummy_facts(package):
    """Facts of a package's `collection.anki2`, read raw (same as the Rust test's dummy_facts)."""
    tmp = os.path.join(tempfile.mkdtemp(), "dummy.anki2")
    with zipfile.ZipFile(package) as z:
        info = z.getinfo("collection.anki2")
        with open(tmp, "wb") as f:
            f.write(z.read(info))
    db = sqlite3.connect(tmp)
    ver, models, decks = db.execute("select ver, models, decks from col").fetchone()
    models, decks = json.loads(models), json.loads(decks)
    notes = [
        {"notetype": models[str(mid)]["name"], "fields": flds.split("\x1f"), "tags": tags}
        for mid, flds, tags in db.execute("select mid, flds, tags from notes order by id")
    ]
    cards = [
        {"deck": decks[str(did)]["name"], "did": did, "ord": ord_, "type": type_,
         "queue": queue, "due": due}
        for did, ord_, type_, queue, due in db.execute(
            "select did, ord, type, queue, due from cards order by id")
    ]
    facts = {
        "compress_type": info.compress_type,
        "page_size": db.execute("pragma page_size").fetchone()[0],
        "journal_mode": db.execute("pragma journal_mode").fetchone()[0],
        "ver": ver,
        "notes": notes,
        "cards": cards,
    }
    db.close()
    return facts, tmp


def anki_dummies():
    """Real Anki's own dummies: latest and legacy .apkg and .colpkg of a fresh collection."""
    out = {}
    for kind in ("latest", "legacy", "colpkg"):
        col = fresh_collection()
        path = os.path.join(tempfile.mkdtemp(), f"anki-{kind}.pkg")
        if kind == "colpkg":
            col.export_collection_package(out_path=path, include_media=False, legacy=False)
        else:
            col.export_anki_package(
                out_path=path,
                options=ExportAnkiPackageOptions(
                    with_scheduling=True, with_deck_configs=True, with_media=False,
                    legacy=kind == "legacy",
                ),
                limit=None,
            )
        col.close()
        out[kind] = dummy_facts(path)[0]
    return out


def open_dummy_in_anki(db_path):
    """What real Anki shows when it opens the dummy as a collection."""
    col = Collection(db_path)
    problems = []
    nids = col.find_notes("")
    if len(nids) != 1:
        problems.append(f"Anki sees {len(nids)} notes, not 1")
    else:
        n = col.get_note(nids[0])
        if n.fields[0] != col.tr.exporting_colpkg_too_new():
            problems.append(f"Anki's note field 0 is {n.fields[0]!r}")
        if n.note_type()["name"] != "Basic":
            problems.append(f"Anki's note type is {n.note_type()['name']!r}")
        cards = n.cards()
        if len(cards) != 1:
            problems.append(f"Anki sees {len(cards)} cards")
        else:
            c = cards[0]
            if col.decks.name(c.did) != "Default" or c.type != 0 or c.queue != 0:
                problems.append(f"Anki's card: deck {col.decks.name(c.did)} type {c.type} queue {c.queue}")
    col.close()
    return problems


def check_dummy(directory, fixture_out):
    anki = anki_dummies()
    failed = False
    for kind, facts in anki.items():
        print(f"Anki's own {kind} dummy: {json.dumps(facts, sort_keys=True)}")
    if not (anki["latest"] == anki["legacy"] == anki["colpkg"]):
        print("Anki's dummies differ between package kinds")
        failed = True
    names = [
        n for n in sorted(os.listdir(directory))
        if n.startswith("jade") and n.endswith((".apkg", ".colpkg"))
    ]
    for name in names:
        kind = "colpkg" if name.endswith(".colpkg") else "legacy" if "legacy" in name else "latest"
        facts, db_path = dummy_facts(os.path.join(directory, name))
        problems = []
        if facts != anki[kind]:
            problems.append(f"facts {json.dumps(facts, sort_keys=True)} != Anki {kind}")
        problems += open_dummy_in_anki(db_path)
        print(f"{name} dummy: {'OK' if not problems else 'FAIL'}")
        for p in problems:
            print("  " + p)
        failed |= bool(problems)
    if not any(n.endswith(".colpkg") for n in names):
        print("dummy: no jade .colpkg in the directory")
        failed = True
    if fixture_out:
        with open(fixture_out, "w") as f:
            json.dump({"anki": anki}, f, indent=1, sort_keys=True)
            f.write("\n")
    return failed


def main():
    args = sys.argv[1:]
    fixture_out = None
    media_fixture_out = None
    if "--deck-fixture" in args:
        i = args.index("--deck-fixture")
        fixture_out = args[i + 1]
        del args[i : i + 2]
    if "--media-fixture" in args:
        i = args.index("--media-fixture")
        media_fixture_out = args[i + 1]
        del args[i : i + 2]
    dummy_fixture_out = None
    if "--dummy-fixture" in args:
        i = args.index("--dummy-fixture")
        dummy_fixture_out = args[i + 1]
        del args[i : i + 2]
    directory, expected_path = args[0], args[1]
    failed = check_dummy(directory, dummy_fixture_out)
    if os.path.exists(os.path.join(directory, "deck-source.apkg")):
        failed |= check_deck_scope(directory, fixture_out)
    if os.path.exists(os.path.join(directory, "media-source.apkg")):
        failed |= check_media(directory, media_fixture_out)
    scratch = os.path.join(directory, "scratch-expected.json")
    if os.path.exists(scratch):
        with open(scratch) as f:
            scratch_exp = json.load(f)
        found = 0
        for name in sorted(os.listdir(directory)):
            if name.startswith("jade-scratch-") and name.endswith(".apkg"):
                found += 1
                problems = check_scratch(os.path.join(directory, name), scratch_exp)
                print(f"{name}: {'OK' if not problems else 'FAIL'}")
                for p in problems:
                    print("  " + p)
                failed |= bool(problems)
        if found != 2:
            print(f"scratch: expected 2 packages (latest, legacy), found {found}")
            failed = True
    if not os.path.exists(expected_path):
        sys.exit(1 if failed else 0)
    with open(expected_path) as f:
        expected = json.load(f)["scenarios"][0]["output"]
    for name in sorted(os.listdir(directory)):
        if not (name.startswith("jade-") and name.endswith(".apkg")) or name.startswith(
            ("jade-scratch-", "jade-deck-", "jade-media")
        ):
            continue
        problems = check(os.path.join(directory, name), expected)
        print(f"{name}: {'OK' if not problems else 'FAIL'}")
        for p in problems:
            print("  " + p)
        failed |= bool(problems)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
