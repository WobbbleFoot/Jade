"""Writes what REAL Anki (anki PyPI package, 26.09.4) uses as the source collection's "today" when
an .apkg is imported (READ-SOURCE-TIMING): `crates/testkit/fixtures/parity/packages/apkg_timing.json`
and `packages/apkg_timing_*.apkg`.

    python3 -I tools/parity/gen_apkg_timing.py <fixtures_dir>   # .../crates/testkit/fixtures/parity

Anki opens the package's collection (`apkg/import/mod.rs:127-144`), upgrades it to the v2
scheduler if any card has a queue other than new (`:161-176`; the upgrade keeps `creationOffset`
or sets it to the local offset at `crt`, `scheduler/upgrade.rs:110-122`), and asks it for
`timing_today` (`import_export/gather.rs:42`). That collection's own `crt`, `creationOffset` and
v2 `rollover` (missing -> 4; v1 -> none, whole days since `crt`) decide its day
(`scheduler/mod.rs:58-82`, `scheduler/timing.rs:115-178`), with this machine's local offset as the
current offset (`scheduler/mod.rs:90-108`, the client case). That day is `source_col_today`: a deck
today-limit on it moves to the target's today, another one is clamped to target today - 1
(`apkg/import/decks.rs:88-107`), and review dues shift by target today - source today
(`apkg/import/cards.rs:48`, `:69-71`).

The exporter writes a fresh collection with the source's `crt` and `creationOffset` only
(`apkg/export.rs:87-91`): the exporting collection's `rollover` never travels. The packages:
- `apkg_timing_modern.apkg` (schema 18): creationOffset -720 (UTC+12); the exporting collection's
  rollover was 13, the package has none.
- `apkg_timing_rollover.apkg` (legacy, schema 11): the same, with `rollover: 13` patched into
  `col.conf` (what a package from another tool, or a hand-edited one, can carry).
- `apkg_timing_v1.apkg` (legacy): `schedVer: 1` patched into `col.conf`, no creationOffset; it
  has a review card, so Anki upgrades it to v2 first (rollover 4, creationOffset = the local
  offset at crt).
- `apkg_timing_v1new.apkg` (legacy): `schedVer: 1`, no creationOffset, only a new card: no
  upgrade, v1 timing (whole days since crt).
Each holds deck "D" (new limit today {7, S}, review limit today {9, S - 1}) and one card: a review
card (due S + 10, ivl 10), or a new card in v1new, where S = SOURCE_TODAY. `crt` is chosen so
that the day Anki should use for the package ("ownToday") is S; for the v1 packages it is at
18:00 local, after the run's local time, so the v1 day and the v2 day differ by one.

Determinism: the run forces the process time zone so that the local time is in hour LOCAL_HOUR
(TZ set before the backend loads), and sets every `crt` so that each collection's today is the
scenario's number; the packages change with the run day, the JSON does not. Each target is a fresh
collection (stock note types removed) with its own rollover and creationOffset, reopened after
every SQL edit. Each scenario records the package's day with the package's own settings (computed
by Anki), with the TARGET's rollover and creationOffset (also by Anki), the target's today T, and,
after the import: D's today-limits and the card (due - T for a review card).
"""

import os
import time

LOCAL_HOUR = 12
_east = (LOCAL_HOUR - time.gmtime().tm_hour + 12) % 24 - 12
os.environ["TZ"] = f"GEN{-_east:+d}"  # POSIX: the sign is west of UTC
time.tzset()

import json  # noqa: E402
import sqlite3  # noqa: E402
import sys  # noqa: E402
import tempfile  # noqa: E402
import zipfile  # noqa: E402

from anki.buildinfo import version as anki_version  # noqa: E402
from anki.collection import Collection, ExportAnkiPackageOptions, ImportAnkiPackageRequest  # noqa: E402
from anki.import_export_pb2 import ExportLimit, ImportAnkiPackageOptions  # noqa: E402

DAY = 86_400
SOURCE_TODAY = 1000
TARGET_TODAY = 1100
SOURCE_OFFSET = -720  # minutes west: UTC+12
SOURCE_MOD = 1_795_600_000
CARD_IVL = 10
KINDS = ("modern", "rollover", "v1", "v1new")

# (name, package, target rollover, target creationOffset)
SCENARIOS = [
    ("t1/same-settings", "modern", 4, SOURCE_OFFSET),
    ("t2/creation-offset", "modern", 4, 0),
    ("t3/target-rollover", "modern", 13, SOURCE_OFFSET),
    ("t4/package-rollover", "rollover", 4, SOURCE_OFFSET),
    ("t5/package-rollover-same", "rollover", 13, SOURCE_OFFSET),
    ("t6/v1-upgraded", "v1", 13, None),
    ("t7/v1-new-cards-only", "v1new", 4, None),
]


def reopen(col: Collection) -> Collection:
    col.close()
    col.reopen()
    return col


def set_timing(col: Collection, rollover: int, offset) -> Collection:
    """Sets the rollover and creationOffset (None: removed, the legacy cutoff)."""
    col.set_config("rollover", rollover)
    if offset is None:
        col.remove_config("creationOffset")
    else:
        col.set_config("creationOffset", offset)
    col = reopen(col)
    assert col.get_config("creationOffset", None) == offset
    return col


def local_west() -> int:
    return -time.localtime().tm_gmtoff // 60


def local_crt(days_ago: int) -> int:
    """18:00 local, `days_ago` local dates before today: past the run's local time (LOCAL_HOUR),
    so whole days since it (v1) are one fewer than dates since it (v2)."""
    t = time.localtime()
    return int(time.mktime((t.tm_year, t.tm_mon, t.tm_mday - days_ago, 18, 0, 0, 0, 0, -1)))


def set_crt(col: Collection, crt: int) -> Collection:
    col.db.execute("update col set crt = ?", crt)
    return reopen(col)


def calibrate(col: Collection, today: int) -> Collection:
    """`crt` at 18:00 UTC (06:00 the next day at UTC+12, so its date depends on the creation
    offset), moved by whole days until the collection's today is `today`."""
    crt = (int(time.time()) // DAY - today) * DAY + 18 * 3600
    for _ in range(5):
        col = set_crt(col, crt)
        diff = col.sched.today - today
        if diff == 0:
            return col
        crt += diff * DAY
    raise AssertionError(("cannot calibrate", today, col.sched.today))


def fresh_collection(path: str) -> Collection:
    col = Collection(path)
    for nt in list(col.models.all()):
        if len(col.models.all()) > 1:
            col.models.remove(nt["id"])
    last = col.models.all()[0]
    last["name"] = "Placeholder (unused)"
    col.models.save(last)
    return col


def patch_conf(pkg: str, tmp: str, edit) -> None:
    """Edits `col.conf` in the package's schema-11 collection files."""
    with zipfile.ZipFile(pkg) as z:
        entries = [(i.filename, z.read(i.filename)) for i in z.infolist()]
    db_path = os.path.join(tmp, "patch.anki2")
    out = []
    for name, data in entries:
        if name in ("collection.anki21", "collection.anki2"):
            with open(db_path, "wb") as f:
                f.write(data)
            db = sqlite3.connect(db_path)
            assert db.execute("select ver from col").fetchone()[0] == 11
            conf = json.loads(db.execute("select conf from col").fetchone()[0])
            edit(conf)
            db.execute("update col set conf = ?", (json.dumps(conf),))
            db.commit()
            db.close()
            with open(db_path, "rb") as f:
                data = f.read()
            os.remove(db_path)
        out.append((name, data))
    with zipfile.ZipFile(pkg, "w", zipfile.ZIP_STORED) as z:
        for name, data in out:
            z.writestr(name, data)


def package_conf(pkg: str, tmp: str) -> dict:
    """The package collection's rollover / creationOffset / schedVer as stored (schema 11)."""
    with zipfile.ZipFile(pkg) as z:
        if "collection.anki21b" in z.namelist():
            return {"schema": 18}  # zstd-compressed; the Jade tests read it
        data = z.read("collection.anki21")
    path = os.path.join(tmp, "read.anki2")
    with open(path, "wb") as f:
        f.write(data)
    db = sqlite3.connect(path)
    conf = json.loads(db.execute("select conf from col").fetchone()[0])
    db.close()
    os.remove(path)
    return {"schema": 11, **{k: conf.get(k) for k in ("rollover", "creationOffset", "schedVer")}}


def write_package(tmp: str, pkg: str, kind: str, targets: list) -> dict:
    """Builds the package; returns its days (own, and with each target's settings) as Anki computes them."""
    src = Collection(os.path.join(tmp, f"src-{kind}.anki2"))
    own_rollover = 13 if kind == "rollover" else 4
    src = set_timing(src, own_rollover, SOURCE_OFFSET)
    src = calibrate(src, SOURCE_TODAY)
    did = src.decks.id("D")
    note = src.new_note(src.models.by_name("Basic"))
    note["Front"], note["Back"] = "front", "back"
    src.add_note(note, did)
    deck = src.decks.get(did)
    deck.update({
        "newLimitToday": {"limit": 7, "today": SOURCE_TODAY},
        "reviewLimitToday": {"limit": 9, "today": SOURCE_TODAY - 1},
    })
    src.decks.save(deck)
    if kind != "v1new":
        src.db.execute(
            "update cards set type = 2, queue = 2, due = ?, ivl = ?, factor = 2500",
            SOURCE_TODAY + CARD_IVL, CARD_IVL,
        )
    src.db.execute("update cards set mod = ?, usn = -1", SOURCE_MOD)
    src.db.execute("update decks set mtime_secs = ?, usn = -1", SOURCE_MOD)
    src.db.execute("update notes set mod = ?, usn = -1", SOURCE_MOD)
    src.db.execute("update col set mod = ?, scm = ?", SOURCE_MOD * 1000, SOURCE_MOD * 1000)
    src = reopen(src)
    v1_today = None
    own = (own_rollover, SOURCE_OFFSET)
    if kind in ("v1", "v1new"):
        # The v1 packages have no creationOffset. Upgraded (v1, it has a review card): Anki sets
        # it to the local offset at crt (upgrade.rs:118-121), rollover 4, and the v2 day is S.
        # Not upgraded (v1new): the v1 day (whole days since crt, timing.rs:115-123) is S.
        src = set_crt(src, local_crt(SOURCE_TODAY if kind == "v1" else SOURCE_TODAY + 1))
        v1_today = (int(time.time()) - src.db.scalar("select crt from col")) // DAY
        own = (4, local_west())
    days = {}
    for rollover, offset in sorted(set(targets) | {own}, key=str):
        src = set_timing(src, rollover, offset)
        days[(rollover, offset)] = src.sched.today
    own_today = v1_today if kind == "v1new" else days[own]
    assert own_today == SOURCE_TODAY, (kind, own_today)
    if kind == "v1":
        assert v1_today == SOURCE_TODAY - 1, v1_today
    exporting_rollover = 13 if kind == "modern" else own_rollover
    src = set_timing(src, exporting_rollover, None if kind in ("v1", "v1new") else SOURCE_OFFSET)
    exporting_today = src.sched.today
    src.export_anki_package(
        out_path=pkg,
        options=ExportAnkiPackageOptions(
            with_scheduling=True, with_deck_configs=True, with_media=True, legacy=kind != "modern",
        ),
        limit=ExportLimit(),
    )
    src.close()
    if kind == "rollover":
        patch_conf(pkg, tmp, lambda conf: conf.update({"rollover": 13}))
    elif kind in ("v1", "v1new"):
        patch_conf(pkg, tmp, lambda conf: conf.update({"schedVer": 1}))
        assert package_conf(pkg, tmp)["creationOffset"] is None
    return {
        "conf": package_conf(pkg, tmp),
        "exportingRollover": exporting_rollover,
        "exportingCollectionToday": exporting_today,
        "ownToday": own_today,
        "v1Today": v1_today,
        "days": days,
    }


def deck_limits(col: Collection) -> dict:
    deck = col.decks.get(col.decks.id_for_name("D"))
    out = {}
    for key in ("newLimitToday", "reviewLimitToday"):
        value = deck.get(key)
        out[key] = None if value is None else {"limit": value["limit"], "today": value["today"]}
    return out


def scenario(tmp: str, pkgs: dict, info: dict, name: str, package: str, rollover: int, offset: int) -> dict:
    col = fresh_collection(os.path.join(tmp, name.replace("/", "-") + ".anki2"))
    col = set_timing(col, rollover, offset)
    col = calibrate(col, TARGET_TODAY)
    assert time.localtime().tm_hour == LOCAL_HOUR, "the run crossed an hour; run again"
    col.import_anki_package(ImportAnkiPackageRequest(
        package_path=pkgs[package], options=ImportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True),
    ))
    today = col.sched.today
    assert today == TARGET_TODAY
    due, ivl, ctype, queue = col.db.first("select due, ivl, type, queue from cards")
    pinfo = info[package]
    card = {"ivl": ivl, "type": ctype, "queue": queue}
    if ctype == 2:
        card["dueMinusToday"] = due - today
    limits = deck_limits(col)
    col.close()
    return {
        "name": name,
        "input": {
            "package": package,
            "packageConf": pinfo["conf"],
            "exportingRollover": pinfo["exportingRollover"],
            "exportingCollectionToday": pinfo["exportingCollectionToday"],
            "ownToday": pinfo["ownToday"],
            "v1Today": pinfo["v1Today"],
            "targetSettingsSourceToday": pinfo["days"][(rollover, offset)],
            "targetToday": TARGET_TODAY,
            "targetRollover": rollover,
            "targetCreationOffset": offset,
            "localHour": LOCAL_HOUR,
        },
        "output": {**limits, "card": card},
    }


def main(fixtures_dir: str) -> None:
    packages = os.path.join(fixtures_dir, "packages")
    os.makedirs(packages, exist_ok=True)
    pkgs = {k: os.path.abspath(os.path.join(packages, f"apkg_timing_{k}.apkg")) for k in KINDS}
    with tempfile.TemporaryDirectory() as tmp:
        info = {}
        for kind in KINDS:
            targets = [(s[2], s[3]) for s in SCENARIOS if s[1] == kind]
            info[kind] = write_package(tmp, pkgs[kind], kind, targets)
        scenarios = [scenario(tmp, pkgs, info, *s) for s in SCENARIOS]
    doc = {
        "kind": "apkg_timing",
        "ankiVersion": anki_version,
        "generator": "tools/parity/gen_apkg_timing.py",
        "sourceToday": SOURCE_TODAY,
        "targetToday": TARGET_TODAY,
        "sourceCreationOffset": SOURCE_OFFSET,
        "scenarios": scenarios,
    }
    with open(os.path.join(packages, "apkg_timing.json"), "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1, sort_keys=True)
        f.write("\n")


if __name__ == "__main__":
    main(sys.argv[1])
