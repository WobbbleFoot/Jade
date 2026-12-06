"""Writes what REAL Anki (anki PyPI package, 26.09.4) does to a deck that the collection already
has when an .apkg brings a deck of the same name and kind (APKG-DECK-UPDATE-PARITY):
`crates/testkit/fixtures/parity/packages/apkg_decks.json` and `packages/apkg_decks_*.apkg`.

    python3 -I tools/parity/gen_apkg_decks.py <fixtures_dir>   # .../crates/testkit/fixtures/parity

Anki (`rslib/src/import_export/package/apkg/import/decks.rs`): per deck, parents first (:55-60),
`maybe_correct_day_limits` (:88-107) then `import_deck` (:63-73). A same-name same-kind deck is
updated unconditionally (`update_deck` :126-138, no update option, no mtime check): a normal deck
by `update_normal_with_other` (:186-197: description + markdown flag if the package's is
non-empty, preset if the package's is not 1, limits and today-limits `package.or(ours)`), a
filtered deck takes the package's filtered config whole. Day limits: a today-limit whose `today`
is the source collection's today moves to the target's today; another one becomes
min(today, target_today - 1); on a target at day 0 it is dropped. The import options
`with_scheduling` / `with_deck_configs` off reset the package's limits / preset first
(`import_export/gather.rs:108-141`).

Packages (one source collection, note type Basic; note 1 in deck "D", note 2's card moved into a
filtered deck "F" that searches deck:D):
- `apkg_decks_full.apkg`: D has description "theirs" (markdown), preset "B", new limit 5, review
  limit 50, new limit today {7, S} (active on the source's today S) and review limit today
  {9, S - 5} (inactive). F searches `deck:D` (limit 100, rescheduling on).
- `apkg_decks_blank.apkg`: the same, but D has no description, the default preset (id 1) and no
  limits at all.
The source's crt is set so that its today is S = SOURCE_TODAY at generation time (local noon,
SOURCE_TODAY days before the current study day), so the package files change with the run day;
the JSON does not: days are recorded relative to nothing but the scenario's own numbers.

Scenarios (target: a fresh collection without the stock note types, crt set so that its today is
`targetToday`; reopened after every SQL edit, decks and presets are backend-cached):
- existing: the full package is imported once, then our D is set to description "ours"
  (not markdown), a new preset "A", new limit 20, review limit 200, today-limits {3, T} / {4, T};
  our F to search "ours" (limit 10, rescheduling off); both decks to mtime TARGET_MTIME, usn 7;
  then the scenario's package is imported with its options.
- added: the package is imported into a target without D.
Each records D (and F when imported with scheduling) after the import: description, markdown,
preset name, limits, today-limits, mtime ("now" if at or after the import's start) and usn,
plus all deck and preset names. Without scheduling the package's F arrives as a normal deck and
clashes with our filtered F (" <unique suffix>", APKG-DECK-UPDATE-PARITY-b).

Kind clashes (APKG-DECK-UPDATE-PARITY-b, `clashScenarios`, packages `apkg_decks_<k>_{ours,theirs}.apkg`):
a fresh target imports the scenario's "ours" package (our decks), then its "theirs" package. A
package deck whose name is taken by a deck of the other kind is renamed "<name> <suffix>" (suffix =
`TimestampSecs::now()` once per import, decks.rs:28, :63-73, :119-124, :170-173) and its subdecks
follow (`renamed_parents`, :75-88); a deck whose first existing ancestor is filtered goes under a new
normal "<ancestor> <suffix>" (:148-166). Every package deck holds one note (front "<k> <deck>"); a
parent listed in `drop` is deleted from the source before export, so the package lacks it. The
suffix is recorded as "<unique suffix>" after checking that every new deck carries the same one and
that it lies within the import's wall-clock seconds. Recorded: all deck names (filtered ones marked
" [filtered]"), and for each package note the deck its card is in (and its original deck).
- k1 normal F + F::c over our filtered F;   k2 filtered N over our normal N + N::c;
- k3 F::c only (F dropped) under our filtered F;   k4 A::B::C only under our filtered A;
- k5 two clashes (F, G + children) in one import;   k6 control, no clash;
- k7 k1 while our normal "F <t>" exists for every second t of the next PAD_SECS (Anki then adds
  "F <suffix>+" but the child goes under our existing "F <suffix>"; the other pads are not recorded);
- k8 the cases of Anki's own unit test (decks.rs:204-239, suffix "★" there).

Study info (APKG-NOSCHED-DECK-COMMON, `commonScenarios`, package `apkg_decks_common.apkg`): the
source (today S) has decks P and P::c, one note each, with their common set: both collapsed
flags, last_day_studied = S, new/review/learning studied > 0, milliseconds studied > 0, and an
unknown legacy key "probeKey" on P (kept by Anki in `common.other`). Without scheduling Anki
clears the package decks' common (`reset_decks`, gather.rs:113-121), which only reaches decks
the import ADDS (`update_deck` keeps ours, decks.rs:126-138). Recorded per deck: the common
fields, the "other" JSON (or null), and all deck names.
- c1 fresh target, without scheduling;   c2 fresh target, with scheduling;
- c3 the target already has P with its own common (and no P::c), without scheduling.
Filtered (APKG-NOSCHED-DECK-OTHER-FILTERED, package `apkg_decks_common_filtered.apkg`): the source
has a normal deck H with one note whose card sits in the FILTERED deck Fd (searches deck:H), Fd's
common set as P's above, with "probeKey". Without scheduling Anki clears Fd's common (for every
deck, before the match on its kind) and turns Fd into `NormalDeck { config_id: 1, ..Default }`
(gather.rs:113-136). These scenarios add `input.package` and `input.decks`, and record Fd's kind,
preset and description in `output.FdDeck`.
- c4 fresh target, without scheduling;   c5 fresh target, with scheduling (Fd stays filtered).

Deck set (APKG-NOSCHED-DECK-SET, `deckSetScenarios`, package `apkg_decks_deck_set.apkg`): the source
has Default (id 1, description "their default", new limit 9, review limit 90) holding a card, D
(a card), H (no card of its own) and the filtered Fd holding H's card. Anki's exporter runs the
same `gather_decks` (with scheduling), so it never writes an empty deck; the empty D::sub and E
(copies of D's row, as an older or third-party exporter writes them) are added to the exported
`collection.anki21b` afterwards (zstd, stdlib `compression.zstd`). Anki reads the package with `gather_decks(with_original = with_scheduling, skip_default =
!with_scheduling)` (gather.rs:48, :261-273): the decks of the package's cards (+ their original
decks with scheduling) and their parents, deck id 1 dropped without scheduling; a card whose deck
is not imported keeps its deck id (`remap_deck_ids`, apkg/import/cards.rs:157-163). The target is
fresh, its Default has the description "our default". Recorded: all deck names (filtered ones
marked " [filtered]"), each package card's deck and original deck, our Default's settings, and
the card count after the import next to the package's.
- s1 without scheduling;   s2 with scheduling;
- s3 s1 with the target's current deck set to its own deck "Ours" (the Default card's landing
  does not follow the current deck).
"""

import datetime
import json
import os
import re
import sys
import sqlite3
import tempfile
import time
import zipfile
from compression import zstd

from anki.buildinfo import version as anki_version
from anki.collection import Collection, ExportAnkiPackageOptions, ImportAnkiPackageRequest
from anki.import_export_pb2 import ExportLimit, ImportAnkiPackageOptions

SOURCE_TODAY = 1000
SOURCE_MOD = 1_795_600_000
TARGET_MTIME = 1_795_500_000
TARGET_USN = 7
ROLLOVER_HOURS = 4
MODES = {"IfNewer": 0, "Always": 1, "Never": 2}

# (name, package, existing D, target today, options)
SCENARIOS = [
    ("d1/full-over-ours", "full", True, SOURCE_TODAY + 100, {}),
    ("d2d3/blank-over-ours", "blank", True, SOURCE_TODAY + 100, {}),
    ("d4/younger-target", "full", True, SOURCE_TODAY - 100, {}),
    ("d5/target-day-0", "full", True, 0, {}),
    ("d4n/added-deck", "full", False, SOURCE_TODAY + 100, {}),
    ("d4n/added-deck-younger-target", "full", False, SOURCE_TODAY - 100, {}),
    ("d7/never", "full", True, SOURCE_TODAY + 100, {"update_notes": "Never", "update_notetypes": "Never"}),
    ("d8/without-scheduling", "full", True, SOURCE_TODAY + 100, {"with_scheduling": False}),
    ("d8/without-deck-configs", "full", True, SOURCE_TODAY + 100, {"with_deck_configs": False}),
]


def crt_for_today(today: int) -> int:
    """Local noon `today` study days before the current study day (rollover 4 am)."""
    study_day = (datetime.datetime.now() - datetime.timedelta(hours=ROLLOVER_HOURS)).date()
    day = study_day - datetime.timedelta(days=today)
    return int(datetime.datetime(day.year, day.month, day.day, 12).timestamp())


def set_today(col: Collection, today: int) -> Collection:
    col.db.execute("update col set crt = ?", crt_for_today(today))
    col.close()
    col.reopen()
    assert col.sched.today == today, (col.sched.today, today)
    return col


def fresh_collection(path: str) -> Collection:
    col = Collection(path)
    for nt in list(col.models.all()):
        if len(col.models.all()) > 1:
            col.models.remove(nt["id"])
    last = col.models.all()[0]
    last["name"] = "Placeholder (unused)"
    col.models.save(last)
    return col


def write_package(tmp: str, pkg: str, blank: bool) -> None:
    src = Collection(os.path.join(tmp, f"src-{'blank' if blank else 'full'}.anki2"))
    src = set_today(src, SOURCE_TODAY)
    did = src.decks.id("D")
    basic = src.models.by_name("Basic")
    for i in (1, 2):
        note = src.new_note(basic)
        note["Front"], note["Back"] = f"front {i}", f"back {i}"
        src.add_note(note, did)
    deck = src.decks.get(did)
    if not blank:
        conf = src.decks.add_config_returning_id("B")
        deck.update({
            "desc": "theirs", "md": True, "conf": conf, "newLimit": 5, "reviewLimit": 50,
            "newLimitToday": {"limit": 7, "today": SOURCE_TODAY},
            "reviewLimitToday": {"limit": 9, "today": SOURCE_TODAY - 5},
        })
    src.decks.save(deck)
    fid = src.decks.new_filtered("F")
    filtered = src.decks.get(fid)
    filtered["terms"] = [["deck:D front:*2", 100, 0]]
    filtered["resched"] = True
    src.decks.save(filtered)
    src.sched.rebuild_filtered_deck(fid)
    assert src.db.scalar("select count() from cards where did = ?", fid) == 1
    src.db.execute("update decks set mtime_secs = ?, usn = -1", SOURCE_MOD)
    src.db.execute("update notes set mod = ?, usn = -1", SOURCE_MOD)
    src.db.execute("update col set mod = ?, scm = ?", SOURCE_MOD * 1000, SOURCE_MOD * 1000)
    src.export_anki_package(
        out_path=pkg,
        options=ExportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True, with_media=True, legacy=False),
        limit=ExportLimit(),
    )
    src.close()


def import_options(opts: dict) -> ImportAnkiPackageOptions:
    return ImportAnkiPackageOptions(
        with_scheduling=opts.get("with_scheduling", True),
        with_deck_configs=opts.get("with_deck_configs", True),
        update_notes=MODES[opts.get("update_notes", "IfNewer")],
        update_notetypes=MODES[opts.get("update_notetypes", "IfNewer")],
    )


def day_limit(value):
    return None if value is None else {"limit": value["limit"], "today": value["today"]}


def deck_state(col: Collection, name: str, start: int) -> dict:
    did = col.decks.id_for_name(name)
    if did is None:
        return None
    deck = col.decks.get(did)
    mtime, usn = col.db.first("select mtime_secs, usn from decks where id = ?", did)
    out = {"mtime": "now" if mtime >= start else mtime, "usn": usn, "filtered": bool(deck["dyn"])}
    if deck["dyn"]:
        out.update({"terms": deck["terms"], "resched": deck["resched"]})
    else:
        out.update({
            "description": deck["desc"],
            "markdown": bool(deck.get("md", False)),
            "preset": col.decks.get_config(deck["conf"])["name"],
            "newLimit": deck["newLimit"],
            "reviewLimit": deck["reviewLimit"],
            "newLimitToday": day_limit(deck["newLimitToday"]),
            "reviewLimitToday": day_limit(deck["reviewLimitToday"]),
        })
    return out


def scenario(tmp: str, pkgs: dict, name: str, package: str, existing: bool, target_today: int, opts: dict) -> dict:
    col = fresh_collection(os.path.join(tmp, name.replace("/", "-") + ".anki2"))
    col = set_today(col, target_today)
    if existing:
        col.import_anki_package(ImportAnkiPackageRequest(package_path=pkgs["full"], options=import_options({})))
        conf = col.decks.add_config_returning_id("A")
        deck = col.decks.get(col.decks.id_for_name("D"))
        deck.update({
            "desc": "ours", "md": False, "conf": conf, "newLimit": 20, "reviewLimit": 200,
            "newLimitToday": {"limit": 3, "today": target_today},
            "reviewLimitToday": {"limit": 4, "today": target_today},
        })
        col.decks.save(deck)
        filtered = col.decks.get(col.decks.id_for_name("F"))
        filtered["terms"] = [["ours", 10, 0]]
        filtered["resched"] = False
        col.decks.save(filtered)
        col.db.execute("update decks set mtime_secs = ?, usn = ? where name in ('D', 'F')", TARGET_MTIME, TARGET_USN)
        col.close()
        col.reopen()
        assert col.sched.today == target_today
    before = {"D": deck_state(col, "D", 1 << 62), "F": deck_state(col, "F", 1 << 62)}
    start = int(time.time())
    col.import_anki_package(ImportAnkiPackageRequest(package_path=pkgs[package], options=import_options(opts)))
    after = {"D": deck_state(col, "D", start)}
    if opts.get("with_scheduling", True):
        after["F"] = deck_state(col, "F", start)
    # A kind clash adds " <unique suffix>" (the import's wall-clock seconds, decks.rs:30, :171-174).
    after["deckNames"] = sorted(re.sub(r" \d{10}$", " <unique suffix>", d.name) for d in col.decks.all_names_and_ids())
    after["presetNames"] = sorted(c["name"] for c in col.decks.all_config())
    col.close()
    return {
        "name": name,
        "input": {
            "package": package, "existing": existing, "sourceToday": SOURCE_TODAY, "targetToday": target_today,
            "options": opts, "targetMtime": TARGET_MTIME, "targetUsn": TARGET_USN,
            "before": before if existing else None,
        },
        "output": after,
    }


PAD_SECS = 120

# (name, ours, theirs): each side is {"decks": normal decks with one note each, "filtered":
# [(name, search)], "drop": parents deleted before export}.
CLASH_SCENARIOS = [
    ("k1", {"decks": ["T"], "filtered": [("F", "deck:T")]}, {"decks": ["F", "F::c"]}),
    ("k2", {"decks": ["N", "N::c"]}, {"decks": ["S"], "filtered": [("N", "deck:S")]}),
    ("k3", {"decks": ["T"], "filtered": [("F", "deck:T")]}, {"decks": ["F::c"], "drop": ["F"]}),
    ("k4", {"decks": ["T"], "filtered": [("A", "deck:T")]}, {"decks": ["A::B::C"], "drop": ["A::B", "A"]}),
    ("k5", {"decks": ["T1", "T2"], "filtered": [("F", "deck:T1"), ("G", "deck:T2")]},
     {"decks": ["F", "F::c", "G", "G::c"]}),
    ("k6", {"decks": ["N"]}, {"decks": ["M", "M::c", "N::x"]}),
    ("k7", {"decks": ["T"], "filtered": [("F", "deck:T")], "pad": "F"}, {"decks": ["F", "F::c"]}),
    ("k8", {"decks": ["T", "PARENT"], "filtered": [("filtered", "deck:T")]},
     {"decks": ["unknown parent::child", "filtered::child", "parent::child", "NEW PARENT::child", "new parent"],
      "drop": ["unknown parent", "filtered", "parent", "NEW PARENT"]}),
]


def write_side(tmp: str, pkg: str, tag: str, side: dict) -> None:
    src = Collection(os.path.join(tmp, f"{tag}.anki2"))
    basic = src.models.by_name("Basic")
    for name in side["decks"]:
        if name == "new parent":
            continue  # added after "NEW PARENT" is dropped (unicase clash)
        note = src.new_note(basic)
        note["Front"], note["Back"] = f"{tag} {name}", "back"
        src.add_note(note, src.decks.id(name))
    for name, search in side.get("filtered", []):
        fid = src.decks.new_filtered(name)
        filtered = src.decks.get(fid)
        filtered["terms"] = [[search, 100, 0]]
        filtered["resched"] = True
        src.decks.save(filtered)
        src.sched.rebuild_filtered_deck(fid)
        assert src.db.scalar("select count() from cards where did = ?", fid) >= 1
    for name in side.get("drop", []):
        src.db.execute("delete from decks where name = ?", name.replace("::", "\x1f"))
    src.close()
    src.reopen()
    if "new parent" in side["decks"]:
        note = src.new_note(basic)
        note["Front"], note["Back"] = f"{tag} new parent", "back"
        src.add_note(note, src.decks.id("new parent"))
    src.export_anki_package(
        out_path=pkg,
        options=ExportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True, with_media=True, legacy=False),
        limit=ExportLimit(),
    )
    src.close()


def deck_names(col: Collection) -> set:
    return {d.name + (" [filtered]" if col.decks.is_filtered(d.id) else "") for d in col.decks.all_names_and_ids()}


def clash_scenario(tmp: str, packages: str, name: str, ours: dict, theirs: dict) -> dict:
    pkgs = {side: os.path.abspath(os.path.join(packages, f"apkg_decks_{name}_{side}.apkg")) for side in ("ours", "theirs")}
    write_side(tmp, pkgs["ours"], f"{name}-ours", ours)
    write_side(tmp, pkgs["theirs"], name, theirs)
    col = Collection(os.path.join(tmp, f"{name}-target.anki2"))
    col.import_anki_package(ImportAnkiPackageRequest(package_path=pkgs["ours"], options=import_options({})))
    start = int(time.time())
    pads = set()
    if "pad" in ours:
        for t in range(start, start + PAD_SECS):
            pads.add(f"{ours['pad']} {t}")
            col.decks.id(f"{ours['pad']} {t}")
        start = int(time.time())
    before = deck_names(col)
    col.import_anki_package(ImportAnkiPackageRequest(package_path=pkgs["theirs"], options=import_options({})))
    end = int(time.time())
    after = deck_names(col)
    suffixes = {int(m) for d in after - before for m in re.findall(r" (\d{10})(?=$|::|\+| \[)", d)}
    assert len(suffixes) <= 1, suffixes
    suffix = suffixes.pop() if suffixes else None
    if suffix is not None:
        assert start <= suffix <= end, (start, suffix, end)

    def show(deck: str) -> str:
        return deck if suffix is None else deck.replace(f" {suffix}", " <unique suffix>")

    kept_pad = f"{ours.get('pad')} {suffix}"
    names = sorted(show(d) for d in after if d not in pads or d == kept_pad)
    cards = {}
    for front, did, odid in col.db.execute(
        "select n.flds, c.did, c.odid from cards c join notes n on n.id = c.nid"
    ):
        front = front.split("\x1f")[0]
        if not front.startswith(f"{name} "):
            continue
        cards[front] = {"deck": show(col.decks.name(did)), "originalDeck": show(col.decks.name(odid)) if odid else None}
    col.close()
    return {
        "name": name,
        "input": {"ours": ours, "theirs": theirs, "padSecs": PAD_SECS if "pad" in ours else 0},
        "output": {"deckNames": names, "cards": cards, "clash": suffix is not None},
    }


# Study info (APKG-NOSCHED-DECK-COMMON): (deck, collapsed, browser collapsed, new, review, learning, ms).
THEIR_COMMON = [("P", True, True, 3, 4, 2, 6000), ("P::c", True, False, 5, 6, 1, 7000)]
OUR_COMMON = ("P", False, True, 1, 2, 0, 500)
# (name, our P exists, with scheduling)
COMMON_SCENARIOS = [
    ("c1/added-without-scheduling", False, False),
    ("c2/added-with-scheduling", False, True),
    ("c3/ours-without-scheduling", True, False),
]
# APKG-NOSCHED-DECK-OTHER-FILTERED: (name, with scheduling) over the filtered package.
FILTERED_COMMON = ("Fd", True, False, 2, 3, 1, 4000)
FILTERED_COMMON_SCENARIOS = [
    ("c4/filtered-added-without-scheduling", False),
    ("c5/filtered-added-with-scheduling", True),
]


def set_common(col: Collection, entry: tuple, today: int, extra: dict) -> None:
    name, collapsed, browser, new, rev, lrn, ms = entry
    deck = col.decks.get(col.decks.id(name))
    deck.update({
        "collapsed": collapsed, "browserCollapsed": browser, "newToday": [today, new],
        "revToday": [today, rev], "lrnToday": [today, lrn], "timeToday": [today, ms], **extra,
    })
    col.decks.save(deck)


def write_common_package(tmp: str, pkg: str) -> None:
    src = Collection(os.path.join(tmp, "src-common.anki2"))
    src = set_today(src, SOURCE_TODAY)
    basic = src.models.by_name("Basic")
    for entry in THEIR_COMMON:
        note = src.new_note(basic)
        note["Front"], note["Back"] = f"common {entry[0]}", "back"
        src.add_note(note, src.decks.id(entry[0]))
        set_common(src, entry, SOURCE_TODAY, {"probeKey": 1} if entry[0] == "P" else {})
    src.close()
    src.reopen()
    src.export_anki_package(
        out_path=pkg,
        options=ExportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True, with_media=True, legacy=False),
        limit=ExportLimit(),
    )
    src.close()


def write_filtered_common_package(tmp: str, pkg: str) -> None:
    src = Collection(os.path.join(tmp, "src-common-filtered.anki2"))
    src = set_today(src, SOURCE_TODAY)
    basic = src.models.by_name("Basic")
    note = src.new_note(basic)
    note["Front"], note["Back"] = "common H", "back"
    src.add_note(note, src.decks.id("H"))
    fid = src.decks.new_filtered("Fd")
    filtered = src.decks.get(fid)
    filtered["terms"] = [["deck:H", 100, 0]]
    filtered["resched"] = True
    src.decks.save(filtered)
    src.sched.rebuild_filtered_deck(fid)
    assert src.db.scalar("select count() from cards where did = ?", fid) == 1
    set_common(src, FILTERED_COMMON, SOURCE_TODAY, {"probeKey": 1})
    src.close()
    src.reopen()
    assert src.decks.get(fid)["dyn"]
    src.export_anki_package(
        out_path=pkg,
        options=ExportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True, with_media=True, legacy=False),
        limit=ExportLimit(),
    )
    src.close()


def kind_state(col: Collection, name: str) -> dict:
    did = col.decks.id_for_name(name)
    if did is None:
        return None
    deck = col.decks.get(did)
    if deck["dyn"]:
        return {"filtered": True, "terms": deck["terms"], "resched": deck["resched"]}
    return {
        "filtered": False, "description": deck["desc"], "markdown": bool(deck.get("md", False)),
        "preset": col.decks.get_config(deck["conf"])["name"], "presetId": deck["conf"],
        "newLimit": deck["newLimit"], "reviewLimit": deck["reviewLimit"],
        "newLimitToday": day_limit(deck["newLimitToday"]),
        "reviewLimitToday": day_limit(deck["reviewLimitToday"]),
        "extendNew": deck["extendNew"], "extendRev": deck["extendRev"],
    }


def filtered_common_scenario(tmp: str, pkg: str, name: str, with_scheduling: bool) -> dict:
    target_today = SOURCE_TODAY + 100
    col = fresh_collection(os.path.join(tmp, name.replace("/", "-") + ".anki2"))
    col = set_today(col, target_today)
    decks = ["H", "Fd"]
    col.import_anki_package(ImportAnkiPackageRequest(
        package_path=pkg, options=import_options({"with_scheduling": with_scheduling})))
    after = {d: common_state(col, d) for d in decks}
    after["FdDeck"] = kind_state(col, "Fd")
    after["deckNames"] = sorted(d.name for d in col.decks.all_names_and_ids())
    col.close()
    return {
        "name": name,
        "input": {
            "package": "common_filtered", "decks": decks, "existing": False,
            "withScheduling": with_scheduling, "sourceToday": SOURCE_TODAY, "targetToday": target_today,
            "before": {d: None for d in decks},
        },
        "output": after,
    }


def common_state(col: Collection, name: str) -> dict:
    did = col.decks.id_for_name(name)
    if did is None:
        return None
    common = col._backend.get_deck(did).common
    return {
        "studyCollapsed": common.study_collapsed, "browserCollapsed": common.browser_collapsed,
        "lastDayStudied": common.last_day_studied, "newStudied": common.new_studied,
        "reviewStudied": common.review_studied, "learningStudied": common.learning_studied,
        "millisecondsStudied": common.milliseconds_studied,
        "other": json.loads(common.other) if common.other else None,
    }


def common_scenario(tmp: str, pkg: str, name: str, existing: bool, with_scheduling: bool) -> dict:
    target_today = SOURCE_TODAY + 100
    col = fresh_collection(os.path.join(tmp, name.replace("/", "-") + ".anki2"))
    col = set_today(col, target_today)
    if existing:
        set_common(col, OUR_COMMON, target_today, {})
        col.close()
        col.reopen()
    before = {d: common_state(col, d) for d in ("P", "P::c")}
    col.import_anki_package(ImportAnkiPackageRequest(
        package_path=pkg, options=import_options({"with_scheduling": with_scheduling})))
    after = {d: common_state(col, d) for d in ("P", "P::c")}
    after["deckNames"] = sorted(d.name for d in col.decks.all_names_and_ids())
    col.close()
    return {
        "name": name,
        "input": {
            "existing": existing, "withScheduling": with_scheduling, "sourceToday": SOURCE_TODAY,
            "targetToday": target_today, "before": before,
        },
        "output": after,
    }


# APKG-NOSCHED-DECK-SET: (name, with scheduling, target's current deck or None).
DECK_SET_SCENARIOS = [
    ("s1/deck-set-without-scheduling", False, None),
    ("s2/deck-set-with-scheduling", True, None),
    ("s3/deck-set-without-scheduling-other-current-deck", False, "Ours"),
]
DECK_SET_CARDS = ["Default", "D", "H"]
DECK_SET_EMPTY = ["D::sub", "E"]


def write_deck_set_package(tmp: str, pkg: str) -> int:
    src = Collection(os.path.join(tmp, "src-deck-set.anki2"))
    src = set_today(src, SOURCE_TODAY)
    basic = src.models.by_name("Basic")
    for name in DECK_SET_CARDS:
        note = src.new_note(basic)
        note["Front"], note["Back"] = f"set {name}", "back"
        src.add_note(note, 1 if name == "Default" else src.decks.id(name))
    default = src.decks.get(1)
    default.update({"desc": "their default", "newLimit": 9, "reviewLimit": 90})
    src.decks.save(default)
    fid = src.decks.new_filtered("Fd")
    filtered = src.decks.get(fid)
    filtered["terms"] = [["deck:H", 100, 0]]
    filtered["resched"] = True
    src.decks.save(filtered)
    src.sched.rebuild_filtered_deck(fid)
    assert src.db.scalar("select count() from cards where did = ?", fid) == 1
    src.close()
    src.reopen()
    assert src.db.scalar("select count() from cards where did = 1") == 1
    assert src.db.scalar("select count() from cards where did = ?", src.decks.id_for_name("H")) == 0
    count = src.card_count()
    src.export_anki_package(
        out_path=pkg,
        options=ExportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True, with_media=True, legacy=False),
        limit=ExportLimit(),
    )
    src.close()
    add_empty_decks(tmp, pkg, DECK_SET_EMPTY)
    return count


def add_empty_decks(tmp: str, pkg: str, names: list) -> None:
    """Adds normal decks without cards (copies of D's row) to an exported package's collection."""
    with zipfile.ZipFile(pkg) as z:
        entries = [(info, z.read(info.filename)) for info in z.infolist()]
    db_path = os.path.join(tmp, "deck-set-package.anki21b.db")
    with open(db_path, "wb") as f:
        f.write(zstd.decompress({i.filename: d for i, d in entries}["collection.anki21b"]))
    db = sqlite3.connect(db_path)
    db.create_collation("unicase", lambda a, b: (a.lower() > b.lower()) - (a.lower() < b.lower()))
    row = db.execute("select id, mtime_secs, usn, common, kind from decks where name = 'D'").fetchone()
    for offset, name in enumerate(names, start=1):
        db.execute(
            "insert into decks (id, name, mtime_secs, usn, common, kind) values (?, ?, ?, ?, ?, ?)",
            (row[0] + 100 + offset, name.replace("::", "\x1f"), *row[1:]),
        )
    db.commit()
    got = sorted(n.replace("\x1f", "::") for (n,) in db.execute("select name from decks"))
    db.close()
    assert got == sorted(["Default", "D", "H", "Fd", *names]), got
    with open(db_path, "rb") as f:
        data = zstd.compress(f.read())
    with zipfile.ZipFile(pkg, "w") as z:
        for info, blob in entries:
            z.writestr(info, data if info.filename == "collection.anki21b" else blob)


def deck_set_scenario(tmp: str, pkg: str, package_cards: int, name: str, with_scheduling: bool, current) -> dict:
    target_today = SOURCE_TODAY + 100
    col = fresh_collection(os.path.join(tmp, name.replace("/", "-") + ".anki2"))
    col = set_today(col, target_today)
    ours = col.decks.get(1)
    ours.update({"desc": "our default", "md": False})
    col.decks.save(ours)
    if current is not None:
        col.decks.select(col.decks.id(current))
    col.close()
    col.reopen()
    if current is not None:
        assert col.decks.get_current_id() == col.decks.id_for_name(current)
    before = {"Default": kind_state(col, "Default"), "cardCount": col.card_count()}
    col.import_anki_package(ImportAnkiPackageRequest(
        package_path=pkg, options=import_options({"with_scheduling": with_scheduling})))
    cards = {}
    for front, did, odid in col.db.execute(
        "select n.flds, c.did, c.odid from cards c join notes n on n.id = c.nid"
    ):
        front = front.split("\x1f")[0]
        cards[front] = {
            "deck": col.decks.name_if_exists(did), "deckId1": did == 1,
            "originalDeck": col.decks.name_if_exists(odid) if odid else None,
        }
    after = {
        "deckNames": sorted(deck_names(col)), "cards": cards, "Default": kind_state(col, "Default"),
        "cardCount": col.card_count(),
    }
    col.close()
    return {
        "name": name,
        "input": {
            "package": "deck_set", "withScheduling": with_scheduling, "currentDeck": current,
            "sourceToday": SOURCE_TODAY, "targetToday": target_today, "packageCardCount": package_cards,
            "before": before,
        },
        "output": after,
    }


def main(fixtures_dir: str) -> None:
    packages = os.path.join(fixtures_dir, "packages")
    os.makedirs(packages, exist_ok=True)
    pkgs = {name: os.path.abspath(os.path.join(packages, f"apkg_decks_{name}.apkg")) for name in ("full", "blank")}
    with tempfile.TemporaryDirectory() as tmp:
        write_package(tmp, pkgs["full"], blank=False)
        write_package(tmp, pkgs["blank"], blank=True)
        scenarios = [scenario(tmp, pkgs, *s) for s in SCENARIOS]
        clashes = [clash_scenario(tmp, packages, *s) for s in CLASH_SCENARIOS]
        common_pkg = os.path.abspath(os.path.join(packages, "apkg_decks_common.apkg"))
        write_common_package(tmp, common_pkg)
        commons = [common_scenario(tmp, common_pkg, *s) for s in COMMON_SCENARIOS]
        filtered_pkg = os.path.abspath(os.path.join(packages, "apkg_decks_common_filtered.apkg"))
        write_filtered_common_package(tmp, filtered_pkg)
        commons += [filtered_common_scenario(tmp, filtered_pkg, *s) for s in FILTERED_COMMON_SCENARIOS]
        set_pkg = os.path.abspath(os.path.join(packages, "apkg_decks_deck_set.apkg"))
        set_cards = write_deck_set_package(tmp, set_pkg)
        deck_sets = [deck_set_scenario(tmp, set_pkg, set_cards, *s) for s in DECK_SET_SCENARIOS]
    doc = {
        "kind": "apkg_decks",
        "ankiVersion": anki_version,
        "generator": "tools/parity/gen_apkg_decks.py",
        "sourceToday": SOURCE_TODAY,
        "scenarios": scenarios,
        "clashScenarios": clashes,
        "commonScenarios": commons,
        "deckSetScenarios": deck_sets,
    }
    with open(os.path.join(packages, "apkg_decks.json"), "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1, sort_keys=True)
        f.write("\n")


if __name__ == "__main__":
    main(sys.argv[1])
