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
"""

import datetime
import json
import os
import re
import sys
import tempfile
import time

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


def main(fixtures_dir: str) -> None:
    packages = os.path.join(fixtures_dir, "packages")
    os.makedirs(packages, exist_ok=True)
    pkgs = {name: os.path.abspath(os.path.join(packages, f"apkg_decks_{name}.apkg")) for name in ("full", "blank")}
    with tempfile.TemporaryDirectory() as tmp:
        write_package(tmp, pkgs["full"], blank=False)
        write_package(tmp, pkgs["blank"], blank=True)
        scenarios = [scenario(tmp, pkgs, *s) for s in SCENARIOS]
    doc = {
        "kind": "apkg_decks",
        "ankiVersion": anki_version,
        "generator": "tools/parity/gen_apkg_decks.py",
        "sourceToday": SOURCE_TODAY,
        "scenarios": scenarios,
    }
    with open(os.path.join(packages, "apkg_decks.json"), "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1, sort_keys=True)
        f.write("\n")


if __name__ == "__main__":
    main(sys.argv[1])
