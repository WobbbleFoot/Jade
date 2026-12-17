"""Cross-check (P08.04, PARITY-EXPORT): the official `anki` package must import Jade's .apkg exports.

Usage:
  JADE_EXPORT_DIR=$PWD/target/p0804 cargo nextest run -p jade-core exports_for_the_anki_cross_check
  python3 -I tools/parity/check_export.py target/p0804 crates/testkit/fixtures/parity/packages.json \
      [--deck-fixture crates/testkit/fixtures/parity/packages/export_deck.json] \
      [--media-fixture crates/testkit/fixtures/parity/packages/export_media.json] \
      [--dummy-fixture crates/testkit/fixtures/parity/packages/export_dummy.json] \
      [--nomedia-fixture crates/testkit/fixtures/parity/packages/export_nomedia.json] \
      [--colpkg-fixture crates/testkit/fixtures/parity/packages/export_colpkg.json] \
      [--notes-fixture crates/testkit/fixtures/parity/packages/export_notes.json] \
      [--nosched-fixture crates/testkit/fixtures/parity/packages/export_nosched.json] \
      [--sched-raw-fixture crates/testkit/fixtures/parity/packages/export_sched_raw.json] \
      [--cardless-fixture crates/testkit/fixtures/parity/packages/export_cardless.json]

For each `jade-*.apkg` in the directory, imports it into a fresh Anki collection and compares
notes (guid, fields, tags, note type), cards (deck, type, queue, due, ivl, factor, reps, lapses,
flags) and revlog count with packages.json (what Anki reported for the source collection; its today is day 0).
Exits non-zero on any mismatch.

Deck scope (EXPORT-DECK-SIBLING-CARDS): with `deck-source.apkg` in the directory, real Anki imports
that source, makes its OWN deck export of "Lang" (DeckIdLimit, as its Export dialog does; with and
without scheduling), and each `jade-deck-{sched,nosched}.apkg` is compared with it after both are
imported into fresh Anki collections: notes, cards, the deck list and the revlog (count and
rows by card). Expected differences: EXPORT-DECK-ODID (see ODID_ONLY_GUIDS).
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

EXPORT-REAL-ANKI-COVERAGE (each `--<case>-fixture PATH` writes Anki's side for a Rust replay):
- No media: `jade-nomedia.apkg` (the media source, with_media off) against real Anki's own whole
  export with with_media off: zip entries and methods, the media map, and what a fresh Anki that
  imports each holds (notes, cards, decks, revlog, media folder).
- .colpkg contents: real Anki imports `jade-whole.colpkg` through its backend's
  import_collection_package (what aqt calls), is compared with packages.json (notes, cards,
  note types, decks incl. the filtered one, presets, revlog, media) and must hold every raw row
  the package holds (RAW_QUERIES: revlog in full, deck configs, note types, tags, config,
  graves...). Round trip: Anki's own .colpkg of that collection, imported again, must show the same.
- Notes scope: `jade-notes-{sched,nosched}.apkg` (NOTES_SCOPE_GUIDS of the deck source) against
  real Anki's own NoteIdsLimit export of the same notes, compared like deck scope.

EXPORT-NO-SCHED-RESET (raw): with `nosched-source.apkg` in the directory, real Anki imports that
source with scheduling (precondition: every field the check reads arrived), sets nextPos to
NOSCHED_NEXT_POS and makes its OWN exports without scheduling (whole; deck "Lang"; deck configs
on). Each is read RAW (collection.anki21b, no import), like `jade-nosched-{whole,deck}.apkg`,
and compared structurally (nosched_view): cards, notes' tags, decks, presets (decoded config,
mtime; no usn, like the other rows). Expected: EXPORT-DECK-ODID in deck scope; everything else must match.
`--nosched-fixture PATH` writes Anki's side (replayed by the Rust test without Python).

EXPORT-GATHER-SMALLS (raw, with scheduling): the same source, imported again; Anki's import keeps
its own Default deck and preset 1, so the source's rows of both are copied into Anki's collection
raw (precondition: they read back as the source's). Real Anki makes its OWN exports with
scheduling (whole; deck "Lang"; deck configs on), read RAW like `jade-sched-{whole,deck}.apkg`,
and sched_view compares the deck names, Default's description, limits and preset, and the
presets (decoded config, mtime). No cards, usn or common (review dues and study days shift by
the collection delta). Expected: EXPORT-WHOLE-EMPTY-DECKS in whole scope, EXPORT-DECK-ODID in
deck scope (SCHED_JADE_ONLY_DECKS); everything else must match.
`--sched-raw-fixture PATH` writes Anki's side (replayed by the Rust test without Python).

BACKUP-CARDLESS-NOTES (raw): with `cardless-source.apkg` in the directory (notes CARDLESS_GUIDS:
one with a card, one without), real Anki imports it with scheduling (precondition: the cardless
note arrived with 0 cards) and makes its OWN exports: whole with and without scheduling, notes
scope [the cardless note], and a .colpkg. The note guids of each package, read RAW, must equal
those of `jade-cardless-{whole-sched,whole-nosched,notes}.apkg` and `jade-cardless.colpkg`.
`--cardless-fixture PATH` writes Anki's side (replayed by the Rust test without Python).
"""

import hashlib
import importlib.util
import json
import os
import shutil
import sqlite3
import sys
import tempfile
import types
import zipfile
from compression import zstd

from anki.import_export_pb2 import MediaEntries

from anki.collection import (
    Collection,
    DeckIdLimit,
    ExportAnkiPackageOptions,
    ImportAnkiPackageOptions,
    ImportAnkiPackageRequest,
    NoteIdsLimit,
)
from anki.media import media_paths_from_col_path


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
    problems += compare_with_source(col, expected)
    col.close()
    return problems


def compare_with_source(col, expected):
    """Notes, cards, revlog count and media of an open collection against packages.json."""
    problems = []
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


def diff(jade, anki, extra_of=expected_extra):
    """Problems, and notes on known differences (expected or a known gap)."""
    problems, known = [], []
    jade = dict(jade)
    extra = {k: [x for x in jade[k] if extra_of(k, x)] for k in ("notes", "cards", "decks", "revlog")}
    for key, items in extra.items():
        known += [f"expected (EXPORT-DECK-ODID): {key} Jade has {json.dumps(x, sort_keys=True)}" for x in items]
        jade[key] = [x for x in jade[key] if not extra_of(key, x)]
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
        problems, known = diff(jade, anki)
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


def package_layout(path):
    """Zip entries (name, method) in order, and the media map's names."""
    with zipfile.ZipFile(path) as z:
        entries = [{"name": i.filename, "compress_type": i.compress_type} for i in z.infolist()]
        media = [e.name for e in MediaEntries.FromString(zstd.decompress(z.read("media"))).entries]
    return entries, media


def check_nomedia(directory, fixture_out):
    """EXPORT-REAL-ANKI-COVERAGE: an export without media, against Anki's own of the same source."""
    col = import_into_fresh(os.path.join(directory, "media-source.apkg"), True)
    files = os.path.join(directory, "media-source-files")
    for name in os.listdir(files):
        shutil.copyfile(os.path.join(files, name), os.path.join(col.media.dir(), name))
    out = os.path.join(tempfile.mkdtemp(), "anki-nomedia.apkg")
    col.export_anki_package(
        out_path=out,
        options=ExportAnkiPackageOptions(
            with_scheduling=True, with_deck_configs=True, with_media=False, legacy=False
        ),
        limit=None,
    )
    col.close()
    sides = {}
    for side, path in (("anki", out), ("jade", os.path.join(directory, "jade-nomedia.apkg"))):
        entries, media = package_layout(path)
        c = import_into_fresh(path, True)
        sides[side] = {
            "entries": entries,
            "media": media,
            "imported": describe(c),
            "imported_media": as_rows(folder_media(c)),
        }
        c.close()
    print("Anki's own export without media: " + json.dumps(sides["anki"]["entries"]))
    problems = []
    for key in ("entries", "media", "imported_media"):
        if sides["jade"][key] != sides["anki"][key]:
            problems.append(f"{key}: Jade {sides['jade'][key]} != Anki {sides['anki'][key]}")
    p, known = diff(sides["jade"]["imported"], sides["anki"]["imported"])
    problems += p
    print(f"jade-nomedia.apkg: {'OK' if not problems else 'FAIL'}")
    for line in problems + known:
        print("  " + line)
    if fixture_out:
        with open(fixture_out, "w") as f:
            json.dump({"anki": sides["anki"]}, f, indent=1, sort_keys=True)
            f.write("\n")
    return bool(problems)


# EXPORT-REAL-ANKI-COVERAGE: the notes of the notes-scope export (NOTES_SCOPE_GUIDS in the Rust
# test): the note with the reviewed sibling outside "Lang", a reviewed note, and the note whose
# cards sit in the filtered "Cram".
NOTES_SCOPE_GUIDS = ["guidsib1", "guid0001", "guid0003"]


def check_notes_scope(directory, fixture_out):
    """Real Anki's own NoteIdsLimit export of the same notes (matched by guid), both modes."""
    sides = {}
    failed = False
    for mode, with_scheduling in (("sched", True), ("nosched", False)):
        col = import_into_fresh(os.path.join(directory, "deck-source.apkg"), True)
        nids = [col.db.scalar("select id from notes where guid = ?", g) for g in NOTES_SCOPE_GUIDS]
        out = os.path.join(tempfile.mkdtemp(), f"anki-notes-{mode}.apkg")
        col.export_anki_package(
            out_path=out,
            options=ExportAnkiPackageOptions(
                with_scheduling=with_scheduling,
                with_deck_configs=with_scheduling,
                with_media=True,
                legacy=False,
            ),
            limit=NoteIdsLimit(nids),
        )
        col.close()
        col = import_into_fresh(out, with_scheduling)
        anki = describe(col)
        col.close()
        sides[mode] = anki
        name = f"jade-notes-{mode}.apkg"
        col = import_into_fresh(os.path.join(directory, name), with_scheduling)
        jade = describe(col)
        col.close()
        problems, known = diff(jade, anki, extra_of=lambda k, x: False)
        print(f"{name}: {'OK' if not problems else 'FAIL'}")
        for p in problems + known:
            print("  " + p)
        failed |= bool(problems)
    if fixture_out:
        with open(fixture_out, "w") as f:
            json.dump({"guids": NOTES_SCOPE_GUIDS, "anki": sides}, f, indent=1, sort_keys=True)
            f.write("\n")
    return failed


# EXPORT-NO-SCHED-RESET: nextPos of the Rust nosched_source(); Anki gets the same before its
# own exports (the package doesn't carry it: its nextPos is 1).
NOSCHED_NEXT_POS = 7
# EXPECTED (EXPORT-DECK-ODID), deck scope: Jade's deck export of "Lang" also takes ns02, whose
# card sits in the filtered "Cram" with home "Lang::Sub" (see ODID_ONLY_GUIDS).
NOSCHED_ODID_ONLY = {"cards": ("guid", {"ns02"}), "notes": ("guid", {"ns02"}), "decks": ("name", {"Cram"})}
# The source's empty deck. Anki's import never brings it: it gathers the package like an export
# (import/mod.rs:142 -> gather_decks, gather.rs:258-273: the cards' decks, parents and homes).
# Anki's own exports leave empty decks out too (FINDINGS), and so do Jade's.
NOSCHED_EMPTY_DECKS = {"Empty"}


def nosched_view(query):
    """What the Rust test's nosched_raw reads RAW of a collection (`query(sql)` -> rows): cards by
    (guid, ord), notes' tags, decks by name (kind, preset name, description, limits, decoded
    common), presets by name with mtime and the decoded config (the fields set, by proto
    name; `other` as hex). Lists sorted like the Rust side."""
    from anki.deck_config_pb2 import DeckConfig
    from anki.decks_pb2 import Deck

    presets, preset_names = [], {}
    for pid, name, mtime, config in query("select id, name, mtime_secs, config from deck_config"):
        c = DeckConfig.Config.FromString(bytes(config))
        preset_names[pid] = name
        # repeated fields as lists (their containers have `extend`), bytes as hex
        fields = {f.name: list(v) if hasattr(v, "extend") else v.hex() if isinstance(v, bytes) else v
                  for f, v in c.ListFields()}
        presets.append({"name": name, "mtime": mtime, "config": fields})
    decks, deck_names = [], {}
    for did, name, common, kind in query("select id, name, common, kind from decks"):
        name = name.replace("\x1f", "::")
        deck_names[did] = name
        c = Deck.Common.FromString(bytes(common))
        common = {k: getattr(c, k) for k in ("study_collapsed", "browser_collapsed", "last_day_studied", "new_studied", "review_studied", "learning_studied", "milliseconds_studied")}
        k = Deck.KindContainer.FromString(bytes(kind))
        if k.WhichOneof("kind") == "normal":
            n = k.normal
            day = lambda f: [getattr(n, f).limit, getattr(n, f).today] if n.HasField(f) else None
            opt = lambda f: getattr(n, f) if n.HasField(f) else None
            decks.append({
                "name": name, "kind": "normal", "preset": preset_names.get(n.config_id),
                "description": n.description, "markdown": n.markdown_description,
                "limits": {"extend_new": n.extend_new, "extend_review": n.extend_review,
                           "review_limit": opt("review_limit"), "new_limit": opt("new_limit"),
                           "review_limit_today": day("review_limit_today"),
                           "new_limit_today": day("new_limit_today")},
                "common": common,
            })
        else:
            decks.append({"name": name, "kind": "filtered", "preset": None, "description": "",
                          "markdown": False, "limits": None, "common": common})
    notes, guids = [], {}
    for nid, guid, tags in query("select id, guid, tags from notes"):
        guids[nid] = guid
        notes.append({"guid": guid, "tags": sorted(tags.split())})
    cards = []
    for row in query("select nid, ord, did, odid, type, queue, due, ivl, factor, reps, lapses, left, odue, flags, data from cards"):
        nid, ord_, did, odid = row[:4]
        rest = dict(zip(("type", "queue", "due", "ivl", "factor", "reps", "lapses", "left", "odue", "flags"), row[4:14]))
        cards.append(dict(rest, guid=guids[nid], ord=ord_, deck=deck_names[did], odid=odid != 0,
                          data=json.loads(row[14]) if row[14] else {}))
    key = lambda x: json.dumps(x, sort_keys=True, separators=(",", ":"))
    return {k: sorted(v, key=key) for k, v in (("cards", cards), ("notes", notes), ("decks", decks), ("presets", presets))}


def package_view(path):
    """nosched_view of a Latest package's collection.anki21b, read with sqlite3 (no import)."""
    tmp = os.path.join(tempfile.mkdtemp(), "col.anki21b")
    with zipfile.ZipFile(path) as z:
        with open(tmp, "wb") as f:
            f.write(zstd.decompress(z.read("collection.anki21b")))
    db = sqlite3.connect(tmp)
    db.create_collation("unicase", lambda a, b: (a.lower() > b.lower()) - (a.lower() < b.lower()))
    view = nosched_view(lambda sql: db.execute(sql).fetchall())
    db.close()
    return view


def nosched_precondition(source, col):
    """S2: every source field the check reads arrived in Anki's import with scheduling. Not
    compared: review dues (shifted to Anki's today, import/cards.rs:179-198), the Default deck
    and the Default preset (Anki keeps its own: decks are merged by name, presets added only if
    their id is new, storage/deckconfig/mod.rs:92-104; no export here gathers either)."""
    problems = []
    got = nosched_view(col.db.all)
    for key, ident in (("cards", ("guid", "ord")), ("notes", ("guid",)), ("decks", ("name",)), ("presets", ("name",))):
        have = {tuple(x[i] for i in ident): x for x in got[key]}
        for want in source[key]:
            if key in ("decks", "presets") and want["name"] == "Default":
                continue
            if key == "decks" and want["name"] in NOSCHED_EMPTY_DECKS:
                if want["name"] in have:
                    problems.append(f"precondition: Anki imported the empty deck {want['name']}")
                print(f"  note: Anki's import leaves out the source's empty deck {want['name']}")
                continue
            x = have.get(tuple(want[i] for i in ident))
            if key == "cards" and x is not None and want["type"] != 0:
                x, want = dict(x, due=None), dict(want, due=None)
            if x != want:
                problems.append(f"precondition (S2): source {key} {json.dumps(want, sort_keys=True)} arrived in Anki as {json.dumps(x, sort_keys=True)}")
    return problems


def nosched_diff(jade, anki, mode):
    """Problems, and the expected differences, listed."""
    problems, known = [], []
    jade = json.loads(json.dumps(jade))
    if mode == "deck":
        for key, (field, values) in NOSCHED_ODID_ONLY.items():
            for x in jade[key]:
                if x[field] in values:
                    known.append(f"expected (EXPORT-DECK-ODID): {key} Jade has {json.dumps(x, sort_keys=True)}")
            jade[key] = [x for x in jade[key] if x[field] not in values]
    for key in ("cards", "notes", "decks", "presets"):
        got = {json.dumps(x, sort_keys=True) for x in jade[key]}
        want = {json.dumps(x, sort_keys=True) for x in anki[key]}
        problems += [f"{key}: Anki has, Jade lacks {x}" for x in sorted(want - got)]
        problems += [f"{key}: Jade has, Anki lacks {x}" for x in sorted(got - want)]
    return problems, known


def check_nosched(directory, fixture_out):
    """EXPORT-NO-SCHED-RESET: Jade's raw no-scheduling packages against real Anki's own."""
    source = os.path.join(directory, "nosched-source.apkg")
    col = import_into_fresh(source, True)
    problems = nosched_precondition(package_view(source), col)
    col.set_config("nextPos", NOSCHED_NEXT_POS)
    sides = {}
    lang = col.decks.id_for_name("Lang")
    for mode, limit in (("whole", None), ("deck", DeckIdLimit(lang))):
        out = os.path.join(tempfile.mkdtemp(), f"anki-nosched-{mode}.apkg")
        col.export_anki_package(
            out_path=out,
            options=ExportAnkiPackageOptions(
                with_scheduling=False, with_deck_configs=True, with_media=False, legacy=False
            ),
            limit=limit,
        )
        sides[mode] = package_view(out)
    if col.get_config("nextPos") != NOSCHED_NEXT_POS:
        problems.append(f"Anki's export changed nextPos to {col.get_config('nextPos')}")
    col.close()
    failed = bool(problems)
    for p in problems:
        print("  " + p)
    for mode in ("whole", "deck"):
        name = f"jade-nosched-{mode}.apkg"
        p, known = nosched_diff(package_view(os.path.join(directory, name)), sides[mode], mode)
        print(f"{name} (raw): {'OK' if not p and not problems else 'FAIL'}")
        for line in p + known:
            print("  " + line)
        failed |= bool(p)
    if fixture_out:
        with open(fixture_out, "w") as f:
            json.dump({"next_pos": NOSCHED_NEXT_POS, "anki": sides}, f, indent=1, sort_keys=True)
            f.write("\n")
    return failed


# With scheduling, the decks only Jade's packages hold: the whole scope keeps every deck, empty
# ones included (EXPORT-WHOLE-EMPTY-DECKS; Anki's gather_decks takes only the cards' decks, homes
# and parents, gather.rs:258-273); the deck scope takes ns02 (in "Cram", home "Lang::Sub") by its
# home deck (EXPORT-DECK-ODID).
SCHED_JADE_ONLY_DECKS = {
    "whole": ("EXPORT-WHOLE-EMPTY-DECKS", {"Empty"}),
    "deck": ("EXPORT-DECK-ODID", {"Cram", "Lang::Sub"}),
}


def sched_view(view):
    """What the Rust test's sched_view keeps of a nosched_view."""
    default = next(d for d in view["decks"] if d["name"] == "Default")
    return {
        "decks": sorted(d["name"] for d in view["decks"]),
        "default": {k: default[k] for k in ("description", "limits", "preset")},
        "presets": view["presets"],
    }


def mirror_default_rows(source, col):
    """Copies the source package's Default deck (common, kind) and preset 1 (config, mtime) rows
    into Anki's collection raw (closed; sqlite3, as Anki's db proxy takes no bytes), then reopens
    it. Returns the reopened collection."""
    tmp = os.path.join(tempfile.mkdtemp(), "src.anki21b")
    with zipfile.ZipFile(source) as z:
        with open(tmp, "wb") as f:
            f.write(zstd.decompress(z.read("collection.anki21b")))
    db = sqlite3.connect(tmp)
    common, kind = db.execute("select common, kind from decks where id = 1").fetchone()
    config, mtime = db.execute("select config, mtime_secs from deck_config where id = 1").fetchone()
    db.close()
    path = col.path
    col.close()
    db = sqlite3.connect(path)
    db.create_collation("unicase", lambda a, b: (a.lower() > b.lower()) - (a.lower() < b.lower()))
    db.execute("update decks set common = ?, kind = ? where id = 1", (common, kind))
    db.execute("update deck_config set config = ?, mtime_secs = ? where id = 1", (config, mtime))
    db.commit()
    db.close()
    return Collection(path)


def check_sched_raw(directory, fixture_out):
    """EXPORT-GATHER-SMALLS: Jade's raw with-scheduling packages against real Anki's own."""
    source = os.path.join(directory, "nosched-source.apkg")
    src_view = package_view(source)
    col = mirror_default_rows(source, import_into_fresh(source, True))
    problems = nosched_precondition(src_view, col)
    got = nosched_view(col.db.all)
    for key in ("decks", "presets"):
        want = next(x for x in src_view[key] if x["name"] == "Default")
        have = next(x for x in got[key] if x["name"] == "Default")
        if key == "decks":
            want, have = dict(want, common=None), dict(have, common=None)
        if want != have:
            problems.append(f"precondition: the source's Default {key} reads back as {json.dumps(have, sort_keys=True)}, not {json.dumps(want, sort_keys=True)}")
    sides = {}
    lang = col.decks.id_for_name("Lang")
    for mode, limit in (("whole", None), ("deck", DeckIdLimit(lang))):
        out = os.path.join(tempfile.mkdtemp(), f"anki-sched-{mode}.apkg")
        col.export_anki_package(
            out_path=out,
            options=ExportAnkiPackageOptions(
                with_scheduling=True, with_deck_configs=True, with_media=False, legacy=False
            ),
            limit=limit,
        )
        sides[mode] = sched_view(package_view(out))
    col.close()
    failed = bool(problems)
    for p in problems:
        print("  " + p)
    for mode in ("whole", "deck"):
        name = f"jade-sched-{mode}.apkg"
        jade, anki = sched_view(package_view(os.path.join(directory, name))), sides[mode]
        p, known = [], []
        label, only = SCHED_JADE_ONLY_DECKS[mode]
        for deck in sorted(only):
            if deck in jade["decks"]:
                known.append(f"expected ({label}): decks Jade has {deck}")
            else:
                p.append(f"decks: Jade lacks the expected {label} deck {deck}")
        jade["decks"] = [d for d in jade["decks"] if d not in only]
        if jade["decks"] != anki["decks"]:
            p.append(f"decks: Jade {jade['decks']} != Anki {anki['decks']}")
        if jade["default"] != anki["default"]:
            p.append(f"default: Jade {json.dumps(jade['default'], sort_keys=True)} != Anki {json.dumps(anki['default'], sort_keys=True)}")
        got = {json.dumps(x, sort_keys=True) for x in jade["presets"]}
        want = {json.dumps(x, sort_keys=True) for x in anki["presets"]}
        p += [f"presets: Anki has, Jade lacks {x}" for x in sorted(want - got)]
        p += [f"presets: Jade has, Anki lacks {x}" for x in sorted(got - want)]
        print(f"{name} (raw): {'OK' if not p and not problems else 'FAIL'}")
        for line in p + known:
            print("  " + line)
        failed |= bool(p)
    if fixture_out:
        with open(fixture_out, "w") as f:
            json.dump({"anki": sides}, f, indent=1, sort_keys=True)
            f.write("\n")
    return failed


# The raw rows of a collection, by table (same SQL as the Rust test's colpkg_raw). Field and
# template configs are kept only for note types that notes use: a fresh Jade collection's stock
# note types get random field/template ids each run.
RAW_QUERIES = {
    # Not mod/scm: Anki's .colpkg import stamps both (colpkg/import.rs:63-69).
    "col": "select crt, ver, usn, ls from col",
    "notes": "select id, guid, mid, mod, usn, tags, flds, cast(sfld as text), csum, flags, data from notes order by id",
    "cards": "select id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, lapses, left, odue, odid, flags, data from cards order by id",
    "revlog": "select id, cid, usn, ease, ivl, lastIvl, factor, time, type from revlog order by id",
    "decks": "select id, name, mtime_secs, usn, hex(common), hex(kind) from decks order by id",
    "deck_config": "select id, name, mtime_secs, usn, hex(config) from deck_config order by id",
    "notetypes": "select id, name, mtime_secs, usn, hex(config) from notetypes order by id",
    "fields": "select ntid, ord, name, case when ntid in (select mid from notes) then hex(config) end from fields order by ntid, ord",
    "templates": "select ntid, ord, name, mtime_secs, usn, case when ntid in (select mid from notes) then hex(config) end from templates order by ntid, ord",
    "tags": "select tag, usn, collapsed, hex(config) from tags order by tag collate binary",
    "config": "select key, usn, mtime_secs, cast(val as text) from config order by key collate binary",
    "graves": "select oid, type, usn from graves order by oid, type",
}


def raw_rows(query):
    return {k: [list(r) for r in query(sql)] for k, sql in RAW_QUERIES.items()}


def package_raw(path):
    """The raw rows of a .colpkg's collection.anki21b, read with sqlite3 (no Anki)."""
    tmp = os.path.join(tempfile.mkdtemp(), "col.anki21b")
    with zipfile.ZipFile(path) as z:
        with open(tmp, "wb") as f:
            f.write(zstd.decompress(z.read("collection.anki21b")))
    db = sqlite3.connect(tmp)
    db.create_collation("unicase", lambda a, b: (a.lower() > b.lower()) - (a.lower() < b.lower()))
    rows = raw_rows(lambda sql: db.execute(sql).fetchall())
    db.close()
    return rows


def import_colpkg(path):
    """Real Anki's .colpkg import: the backend replaces a closed collection with the package
    (backend import_collection_package, as aqt/import_export/importing.py:174-189 calls it;
    rslib backend/import_export.rs:24-37 -> colpkg/import.rs)."""
    col_path = os.path.join(tempfile.mkdtemp(), "collection.anki2")
    col = Collection(col_path)
    backend = col._backend
    col.close()
    media_folder, media_db = media_paths_from_col_path(col_path)
    backend.import_collection_package(
        col_path=col_path, backup_path=path, media_folder=media_folder, media_db=media_db
    )
    return Collection(col_path, backend=backend)


def load_generate():
    """tools/parity/generate.py, for package_expected (how packages.json was recorded)."""
    had = "ANKI_TEST_MODE" in os.environ
    spec = importlib.util.spec_from_file_location(
        "generate", os.path.join(os.path.dirname(os.path.abspath(__file__)), "generate.py")
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    if not had:
        os.environ.pop("ANKI_TEST_MODE", None)
    return module


def colpkg_view(col, generate, raw):
    """What Anki shows of an imported .colpkg: packages.json's facts (package_expected) but the
    cards (their dues are written relative to the wall-clock today there), the raw rows (read
    first: Anki's scheduler writes lastUnburied/localOffset/rollover when first used), the media
    folder and how Anki reads the scheduler settings.

    The cross-check source is a fresh Jade collection with its stock note types, so the package's
    clashing ones were imported there as "<name>+"; that is the source, not the .colpkg, so the
    names are compared without the "+" (as check() compares note types by prefix)."""
    view = generate.package_expected(types.SimpleNamespace(col=col))
    del view["cards"]
    source_names = {nt["name"] for nt in view["notetypes"]}

    def unclash(name):
        return name[:-1] if name.endswith("+") and name[:-1] not in source_names else name

    for n in view["notes"]:
        n["notetype"] = unclash(n["notetype"])
    for nt in view["notetypes"]:
        nt["name"] = unclash(nt["name"])
    view["notetypes"].sort(key=lambda n: n["name"])
    view["raw"] = raw
    view["media_files"] = as_rows(folder_media(col))
    view["sched"] = {"schedVer": col.sched_ver(), "v3": col.v3_scheduler(), "tags": col.tags.all()}
    return view


def check_colpkg(directory, expected, fixture_out):
    """EXPORT-REAL-ANKI-COVERAGE: the contents of `jade-whole.colpkg` as real Anki imports it,
    and Anki's own .colpkg of that collection imported again (round trip)."""
    generate = load_generate()
    path = os.path.join(directory, "jade-whole.colpkg")
    col = import_colpkg(path)
    raw = raw_rows(col.db.all)
    again_path = os.path.join(tempfile.mkdtemp(), "anki-again.colpkg")
    col.export_collection_package(again_path, include_media=True, legacy=False)
    col.reopen()
    problems = compare_with_source(col, expected)
    first = colpkg_view(col, generate, raw)
    col.close()
    col = import_colpkg(again_path)
    raw = raw_rows(col.db.all)
    problems += [f"round trip: {p}" for p in compare_with_source(col, expected)]
    second = colpkg_view(col, generate, raw)
    col.close()
    for key in ("notes", "notetypes", "decks", "presets", "revlog", "media"):
        if first[key] != expected[key]:
            problems.append(f"{key}: Anki {json.dumps(first[key])[:300]} != source {json.dumps(expected[key])[:300]}")
    if first["sched"]["schedVer"] != 2 or not first["sched"]["v3"]:
        problems.append(f"Anki reads the scheduler as {first['sched']}")
    package = package_raw(path)
    for key in RAW_QUERIES:
        if first["raw"][key] != package[key]:
            problems.append(f"raw {key}: Anki holds {json.dumps(first['raw'][key])[:300]} != package {json.dumps(package[key])[:300]}")
    for key in first:
        if first[key] != second[key]:
            problems.append(f"round trip {key}: {json.dumps(second[key])[:300]} != first import {json.dumps(first[key])[:300]}")
    print(f"Anki reads jade-whole.colpkg: {json.dumps(first['sched'])}, media {first['media_files']}")
    print(f"jade-whole.colpkg contents: {'OK' if not problems else 'FAIL'}")
    for p in problems:
        print("  " + p)
    if fixture_out:
        with open(fixture_out, "w") as f:
            json.dump(
                {"anki": {"raw": first["raw"], "media": first["media_files"], "sched": first["sched"]}},
                f,
                ensure_ascii=False,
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
        # EXPORT-DUMMY-DEFAULT-COLLAPSED: Deck::new_normal() (rslib decks/mod.rs:64-80)
        "default_deck": {k: decks["1"][k] for k in ("collapsed", "browserCollapsed")},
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


# BACKUP-CARDLESS-NOTES: KEEP and ORPHAN of the Rust cardless_source().
CARDLESS_GUIDS = ["cardkeep", "cardorph"]


def package_guids(path):
    """The note guids of a package's collection.anki21b, read raw, sorted."""
    tmp = os.path.join(tempfile.mkdtemp(), "col.anki21b")
    with zipfile.ZipFile(path) as z:
        with open(tmp, "wb") as f:
            f.write(zstd.decompress(z.read("collection.anki21b")))
    db = sqlite3.connect(tmp)
    guids = [r[0] for r in db.execute("select guid from notes order by guid")]
    db.close()
    return guids


def check_cardless(directory, fixture_out):
    """BACKUP-CARDLESS-NOTES: real Anki's own exports of the cardless source against Jade's."""
    failed = False
    col = import_into_fresh(os.path.join(directory, "cardless-source.apkg"), True)
    source = sorted(
        [g, c]
        for g, c in col.db.all(
            "select n.guid, (select count() from cards c where c.nid = n.id) from notes n"
        )
    )
    if source != [[CARDLESS_GUIDS[0], 1], [CARDLESS_GUIDS[1], 0]]:
        print(f"cardless-source.apkg precondition: FAIL, Anki holds {source}")
        failed = True
    orphan = col.db.scalar("select id from notes where guid = ?", CARDLESS_GUIDS[1])
    anki = {"source": source}
    tmp = tempfile.mkdtemp()
    for name, with_scheduling, limit in (
        ("whole-sched", True, None),
        ("whole-nosched", False, None),
        ("notes", True, NoteIdsLimit([orphan]) if orphan else None),
    ):
        if name == "notes" and orphan is None:
            anki[name] = None
            continue
        out = os.path.join(tmp, f"anki-cardless-{name}.apkg")
        col.export_anki_package(
            out_path=out,
            options=ExportAnkiPackageOptions(
                with_scheduling=with_scheduling,
                with_deck_configs=with_scheduling,
                with_media=False,
                legacy=False,
            ),
            limit=limit,
        )
        anki[name] = package_guids(out)
    out = os.path.join(tmp, "anki-cardless.colpkg")
    col.export_collection_package(out_path=out, include_media=False, legacy=False)
    anki["colpkg"] = package_guids(out)
    for key, name in (
        ("whole-sched", "jade-cardless-whole-sched.apkg"),
        ("whole-nosched", "jade-cardless-whole-nosched.apkg"),
        ("notes", "jade-cardless-notes.apkg"),
        ("colpkg", "jade-cardless.colpkg"),
    ):
        jade = package_guids(os.path.join(directory, name))
        ok = jade == anki[key]
        print(f"{name}: {'OK' if ok else 'FAIL'} (Jade {jade}, Anki {anki[key]})")
        failed |= not ok
    if fixture_out:
        with open(fixture_out, "w") as f:
            json.dump({"guids": CARDLESS_GUIDS, "anki": anki}, f, indent=1, sort_keys=True)
            f.write("\n")
    return failed


def take_option(args, flag):
    """Removes `flag PATH` from args; returns PATH or None."""
    if flag not in args:
        return None
    i = args.index(flag)
    value = args[i + 1]
    del args[i : i + 2]
    return value


def main():
    args = sys.argv[1:]
    fixture_out = take_option(args, "--deck-fixture")
    media_fixture_out = take_option(args, "--media-fixture")
    dummy_fixture_out = take_option(args, "--dummy-fixture")
    nomedia_fixture_out = take_option(args, "--nomedia-fixture")
    colpkg_fixture_out = take_option(args, "--colpkg-fixture")
    notes_fixture_out = take_option(args, "--notes-fixture")
    nosched_fixture_out = take_option(args, "--nosched-fixture")
    sched_raw_fixture_out = take_option(args, "--sched-raw-fixture")
    cardless_fixture_out = take_option(args, "--cardless-fixture")
    directory, expected_path = args[0], args[1]
    failed = check_dummy(directory, dummy_fixture_out)
    if os.path.exists(os.path.join(directory, "deck-source.apkg")):
        failed |= check_deck_scope(directory, fixture_out)
        if os.path.exists(os.path.join(directory, "jade-notes-sched.apkg")):
            failed |= check_notes_scope(directory, notes_fixture_out)
    if os.path.exists(os.path.join(directory, "media-source.apkg")):
        failed |= check_media(directory, media_fixture_out)
        if os.path.exists(os.path.join(directory, "jade-nomedia.apkg")):
            failed |= check_nomedia(directory, nomedia_fixture_out)
    if os.path.exists(os.path.join(directory, "nosched-source.apkg")):
        failed |= check_nosched(directory, nosched_fixture_out)
        if os.path.exists(os.path.join(directory, "jade-sched-whole.apkg")):
            failed |= check_sched_raw(directory, sched_raw_fixture_out)
    if os.path.exists(os.path.join(directory, "cardless-source.apkg")):
        failed |= check_cardless(directory, cardless_fixture_out)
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
    if os.path.exists(os.path.join(directory, "jade-whole.colpkg")):
        failed |= check_colpkg(directory, expected, colpkg_fixture_out)
    for name in sorted(os.listdir(directory)):
        if not (name.startswith("jade-") and name.endswith(".apkg")) or name.startswith(
            ("jade-scratch-", "jade-deck-", "jade-media", "jade-nomedia", "jade-notes-", "jade-nosched-", "jade-sched-",
             "jade-cardless-")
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
