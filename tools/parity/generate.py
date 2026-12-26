"""Parity fixture generator (P05.06a, ARCHITECTURE §8.3).

Drives the official `anki` package (pinned in requirements.txt) and writes JSON fixtures
(input -> Anki's output) to `crates/testkit/fixtures/parity/`. See README.md.

Determinism: every scenario builds a fresh collection, gives notes fixed GUIDs and renumbers
note/card ids to fixed small values. Run with ANKI_TEST_MODE=1, which turns fuzz off in the
26.09.4 backend, so the fixtures are unfuzzed (replay with FuzzMode::Off; P04.02). Anything that depends on the wall clock is written relative to "today" (days)
or to the moment of the operation (seconds). Random gather/review orders and date-range
`set_due_date` are left out because Anki seeds them with the current day.
"""

import json
import os
import sys
import tempfile
import time

# Fixtures are unfuzzed (ANKI_TEST_MODE). The load_balancer kind needs fuzz, so main() runs it
# in child processes with PARITY_FUZZ_ON=1 and without ANKI_TEST_MODE (see scenario_load_balancer).
if os.environ.get("PARITY_FUZZ_ON") == "1":
    os.environ.pop("ANKI_TEST_MODE", None)
else:
    os.environ.setdefault("ANKI_TEST_MODE", "1")

from google.protobuf.json_format import MessageToDict  # noqa: E402

from anki.buildinfo import version as anki_version  # noqa: E402
from anki.collection import Collection, ExportAnkiPackageOptions, ImportAnkiPackageOptions, ImportAnkiPackageRequest  # noqa: E402
from anki.decks import DeckId  # noqa: E402
from anki.import_export_pb2 import ExportLimit  # noqa: E402
from anki.scheduler.v3 import CardAnswer  # noqa: E402
from anki.scheduler_pb2 import CustomStudyRequest  # noqa: E402

PINNED = "26.09.4"
RATINGS = {"again": CardAnswer.AGAIN, "hard": CardAnswer.HARD, "good": CardAnswer.GOOD, "easy": CardAnswer.EASY}
FSRS_PARAMS = [
    0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796,
    1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
]


# ---------------------------------------------------------------------------------------------
# helpers


class Ctx:
    """A fresh collection in a temp dir with fixed-id helpers."""

    def __init__(self, tmp: str, name: str):
        self.col = Collection(os.path.join(tmp, f"{name}.anki2"))
        # Load balancer picks among equal-cost days using review counts; off for replayability.
        # (Private setter: no public API in 26.09.4; documented in README.)
        self.col._set_load_balancer_enabled(False)
        self.guid_n = 0

    def deck(self, name: str) -> int:
        return int(self.col.decks.id(name))

    def add(self, notetype: str, fields, deck: str = "Default", tags=()):
        col = self.col
        note = col.new_note(col.models.by_name(notetype))
        for i, v in enumerate(fields):
            note.fields[i] = v
        note.tags = list(tags)
        self.guid_n += 1
        note.guid = f"guid{self.guid_n:04d}"
        col.add_note(note, DeckId(self.deck(deck)))
        return note

    def renumber(self) -> None:
        """Note ids -> 1001.., card ids -> nid*100 + ord. Uses raw SQL (no public API)."""
        db = self.col.db
        nids = db.list("select id from notes order by id")
        for i, old in enumerate(nids):
            new = -(1001 + i)  # negative temp ids avoid collisions
            db.execute("update notes set id=? where id=?", new, old)
            db.execute("update cards set nid=? where nid=?", new, old)
        db.execute("update notes set id=-id")
        db.execute("update cards set nid=-nid")
        for cid, nid, ord_ in db.all("select id, nid, ord from cards"):
            db.execute("update cards set id=? where id=?", -(nid * 100 + ord_), cid)
            db.execute("update revlog set cid=? where cid=?", -(nid * 100 + ord_), cid)
        db.execute("update cards set id=-id")
        db.execute("update revlog set cid=-cid where cid<0")

    def cid(self, guid: str, ord_: int = 0) -> int:
        nid = self.col.db.scalar("select id from notes where guid=?", guid)
        return nid * 100 + ord_

    def close(self):
        self.col.close()


def preset(ctx: Ctx, deck: str, name: str, **changes) -> dict:
    col = ctx.col
    conf_id = col.decks.add_config_returning_id(name)
    cfg = col.decks.get_config(conf_id)
    for path, value in changes.items():
        target = cfg
        keys = path.split("__")
        for k in keys[:-1]:
            target = target[k]
        target[keys[-1]] = value
    col.decks.update_config(cfg)
    d = col.decks.get(ctx.deck(deck))
    d["conf"] = conf_id
    col.decks.save(d)
    return cfg


def preset_summary(cfg: dict) -> dict:
    return {
        "learnSteps": cfg["new"]["delays"],
        "graduatingIvl": cfg["new"]["ints"][0],
        "easyIvl": cfg["new"]["ints"][1],
        "initialEase": cfg["new"]["initialFactor"],
        "relearnSteps": cfg["lapse"]["delays"],
        "lapseMult": cfg["lapse"]["mult"],
        "minLapseIvl": cfg["lapse"]["minInt"],
        "leechThreshold": cfg["lapse"]["leechFails"],
        "leechAction": cfg["lapse"]["leechAction"],
        "easyBonus": cfg["rev"]["ease4"],
        "ivlMod": cfg["rev"]["ivlFct"],
        "hardFactor": cfg["rev"]["hardFactor"],
        "maxIvl": cfg["rev"]["maxIvl"],
        "newPerDay": cfg["new"]["perDay"],
        "reviewsPerDay": cfg["rev"]["perDay"],
        "newGatherPriority": cfg["newGatherPriority"],
        "newSortOrder": cfg["newSortOrder"],
        "reviewOrder": cfg["reviewOrder"],
        "newMix": cfg["newMix"],
        "interdayLearningMix": cfg["interdayLearningMix"],
        "desiredRetention": cfg["desiredRetention"],
        "fsrsParams": cfg["fsrsParams6"],
    }


def card_state(ctx: Ctx, cid: int, now: int | None = None) -> dict:
    """Card fields with clock-dependent dues made relative."""
    col = ctx.col
    c = col.get_card(cid)
    today = col.sched.today
    out = {
        "id": cid,
        "ord": c.ord,
        "deck": col.decks.name(c.did),
        "type": c.type,
        "queue": c.queue,
        "ivl": c.ivl,
        "factor": c.factor,
        "reps": c.reps,
        "lapses": c.lapses,
        "left": c.left,
        "flags": c.flags,
        "odeck": col.decks.name(c.odid) if c.odid else None,
    }
    now = now if now is not None else int(time.time())
    out.update(relative_due("due", c.due, c.type, today, now))
    if c.odue:
        out.update(relative_due("odue", c.odue, c.type, today, now))
    if c.memory_state:
        out["memory"] = {
            "stability": round(c.memory_state.stability, 4),
            "difficulty": round(c.memory_state.difficulty, 4),
        }
    return out


def relative_due(key: str, due: int, ctype: int, today: int, now: int) -> dict:
    """Classify a due/odue value: epoch secs (intraday learning), negative filtered-deck
    positions, new-card positions, or day numbers (written relative to today)."""
    if due > 1_000_000_000:
        return {f"{key}SecsFromNow": due - now}
    if due < 0 or ctype == 0:
        return {f"{key}Raw": due}
    return {f"{key}DaysFromToday": due - today}


def craft(ctx: Ctx, cid: int, st: dict) -> None:
    """Apply a crafted state: {type, queue, ivl, factor, reps, lapses, left, daysOverdue | dueSecs,
    memory, lrtDaysAgo}."""
    col = ctx.col
    c = col.get_card(cid)
    c.type = st["type"]
    c.queue = st["queue"]
    c.ivl = st.get("ivl", 0)
    c.factor = st.get("factor", 0)
    c.reps = st.get("reps", 0)
    c.lapses = st.get("lapses", 0)
    c.left = st.get("left", 0)
    if "daysOverdue" in st:
        c.due = col.sched.today - st["daysOverdue"]
    elif "dueSecs" in st:
        c.due = int(time.time()) + st["dueSecs"]
    if "memory" in st:
        from anki.cards import FSRSMemoryState

        c.memory_state = FSRSMemoryState(
            stability=st["memory"]["stability"], difficulty=st["memory"]["difficulty"]
        )
    if "lrtDaysAgo" in st:
        c.last_review_time = int(time.time()) - st["lrtDaysAgo"] * 86_400
    col.update_card(c, skip_undo_entry=True)


def states_dict(ctx: Ctx, cid: int) -> dict:
    s = ctx.col._backend.get_scheduling_states(cid)  # used by Anki's own reviewer
    return MessageToDict(s, preserving_proto_field_name=False)


def answer(ctx: Ctx, cid: int, rating: str) -> None:
    col = ctx.col
    card = col.get_card(cid)
    card.start_timer()
    states = col._backend.get_scheduling_states(cid)
    col.sched.answer_card(col.sched.build_answer(card=card, states=states, rating=RATINGS[rating]))


def shift(ctx: Ctx, cid: int, days: int = 0, secs: int = 0) -> None:
    """Pretend time passed: move the card's due (and last-review revlog) into the past."""
    col = ctx.col
    c = col.get_card(cid)
    if days:
        if c.queue in (2, 3):
            c.due -= days
        col.db.execute("update revlog set id=id-? where cid=?", days * 86_400_000, cid)
    if secs:
        if c.queue in (1, 4):
            c.due -= secs
        col.db.execute("update revlog set id=id-? where cid=?", secs * 1000, cid)
    col.update_card(c, skip_undo_entry=True)


def revlog(ctx: Ctx, cid: int) -> list:
    rows = ctx.col.db.all(
        "select ease, ivl, lastIvl, factor, type from revlog where cid=? order by id", cid
    )
    return [dict(zip(("ease", "ivl", "lastIvl", "factor", "type"), r)) for r in rows]


def use_fsrs(ctx: Ctx, deck: str, name: str, retention: float = 0.9) -> dict:
    ctx.col.set_config("fsrs", True)
    return preset(ctx, deck, name, fsrsParams6=FSRS_PARAMS, desiredRetention=retention)


# ---------------------------------------------------------------------------------------------
# (1) next states

CRAFTED = {
    "new": {"type": 0, "queue": 0},
    "learning_step0": {"type": 1, "queue": 1, "left": 2, "dueSecs": 0, "reps": 1},
    "learning_last_step": {"type": 1, "queue": 1, "left": 1, "dueSecs": 0, "reps": 2},
    "review_due_today": {"type": 2, "queue": 2, "ivl": 10, "factor": 2500, "reps": 5, "daysOverdue": 0},
    "review_overdue_7": {"type": 2, "queue": 2, "ivl": 10, "factor": 2500, "reps": 5, "daysOverdue": 7},
    "review_early_3": {"type": 2, "queue": 2, "ivl": 10, "factor": 2500, "reps": 5, "daysOverdue": -3},
    "review_low_ease": {"type": 2, "queue": 2, "ivl": 3, "factor": 1300, "reps": 9, "lapses": 4, "daysOverdue": 1},
    "review_long": {"type": 2, "queue": 2, "ivl": 400, "factor": 2700, "reps": 12, "daysOverdue": 20},
    # P15.07 / A-Q22: a learning card answered "in the future" (due further away than its step):
    # elapsed secs / days are negative (clock skew, imported dues). Anki casts to u32 and wraps.
    "learning_answered_in_future": {"type": 1, "queue": 1, "left": 2, "dueSecs": 1060, "reps": 1},
    "interday_learning_answered_in_future": {"type": 1, "queue": 3, "left": 2, "daysOverdue": -9, "reps": 1, "ivl": 1},
    "relearning": {"type": 3, "queue": 1, "ivl": 5, "factor": 2300, "reps": 6, "lapses": 1, "left": 1, "dueSecs": 0},
}
FSRS_MEM = {"stability": 12.5, "difficulty": 5.2}
SHORT_TERM_STATES = {
    **{n: CRAFTED[n] for n in ("new", "learning_last_step", "review_due_today", "relearning")},
    # Answered 10 minutes after its due: Anki keeps the elapsed seconds on Hard and Good here
    # (states/relearning.rs:107-119, 158-173), unlike a learning card.
    "relearning_late": {**CRAFTED["relearning"], "dueSecs": -600},
}
SHORT_TERM_MEM = {"stability": 0.3, "difficulty": 8.0}


def scenario_next_states(tmp: str) -> list:
    presets = {
        "sm2_default": {},
        "sm2_custom": {
            "new__delays": [2.0, 15.0, 60.0, 1440.0],
            "new__ints": [3, 6, 0],
            "lapse__delays": [5.0, 30.0],
            "lapse__mult": 0.5,
            "lapse__minInt": 2,
            "rev__ease4": 1.5,
            "rev__hardFactor": 1.4,
            "rev__ivlFct": 0.8,
            "rev__maxIvl": 300,
        },
        "sm2_no_steps": {"new__delays": [], "lapse__delays": []},
    }
    out = []
    for pname, changes in list(presets.items()) + [("fsrs_default", None), ("fsrs_r95", None)]:
        ctx = Ctx(tmp, f"ns_{pname}")
        if changes is None:
            cfg = use_fsrs(ctx, "Default", pname, 0.95 if pname == "fsrs_r95" else 0.9)
        else:
            cfg = preset(ctx, "Default", pname, **changes)
        for i, sname in enumerate(CRAFTED):
            ctx.add("Basic", [f"{pname}-{sname}", "b"])
        ctx.renumber()
        for i, (sname, st) in enumerate(CRAFTED.items()):
            st = dict(st)
            if changes is None and st["type"] != 0:
                st["memory"] = FSRS_MEM
            cid = ctx.cid(f"guid{i + 1:04d}")
            craft(ctx, cid, st)
            out.append(
                {
                    "name": f"{pname}/{sname}",
                    "input": {"cardId": cid, "fsrs": changes is None, "preset": preset_summary(cfg), "card": st},
                    "output": states_dict(ctx, cid),
                }
            )
        ctx.close()
    # Short-term scheduling without steps (rslib answering/mod.rs:523-534): on with positive w17
    # and w18, off when either is 0, also for a 21-parameter set. Low stabilities, so FSRS's
    # intervals are under half a day.
    for pname, zeroed in (("fsrs_no_steps", None), ("fsrs_no_steps_w17_zero", 17), ("fsrs_no_steps_w18_zero", 18)):
        ctx = Ctx(tmp, f"ns_{pname}")
        ctx.col.set_config("fsrs", True)
        params = [0.0 if i == zeroed else w for i, w in enumerate(FSRS_PARAMS)]
        cfg = preset(ctx, "Default", pname, fsrsParams6=params, new__delays=[], lapse__delays=[])
        for sname in SHORT_TERM_STATES:
            ctx.add("Basic", [f"{pname}-{sname}", "b"])
        ctx.renumber()
        for i, (sname, st) in enumerate(SHORT_TERM_STATES.items()):
            st = dict(st)
            if st["type"] != 0:
                st["memory"] = SHORT_TERM_MEM
            cid = ctx.cid(f"guid{i + 1:04d}")
            craft(ctx, cid, st)
            out.append(
                {
                    "name": f"{pname}/{sname}",
                    "input": {"cardId": cid, "fsrs": True, "preset": preset_summary(cfg), "card": st},
                    "output": states_dict(ctx, cid),
                }
            )
        ctx.close()
    return out


# ---------------------------------------------------------------------------------------------
# (2) answer sequences with explicit elapsed time

SEQUENCES = {
    "graduate_good": [("good", 0, 0), ("good", 0, 600), ("good", 1, 0), ("good", 3, 0)],
    "easy_from_new": [("easy", 0, 0), ("good", 4, 0)],
    "lapse_and_relearn": [("good", 0, 0), ("good", 0, 600), ("good", 1, 0), ("again", 3, 0), ("good", 0, 600), ("good", 2, 0)],
    "hard_hard_hard": [("hard", 0, 0), ("hard", 0, 60), ("good", 0, 600), ("hard", 1, 0), ("hard", 2, 0)],
    "late_review": [("easy", 0, 0), ("good", 30, 0), ("easy", 90, 0)],
    "leech": [("easy", 0, 0)] + [("again", 1, 0), ("good", 0, 600)] * 8,
}


def scenario_answers(tmp: str) -> list:
    out = []
    for mode in ("sm2", "fsrs"):
        ctx = Ctx(tmp, f"ans_{mode}")
        cfg = use_fsrs(ctx, "Default", "fsrs") if mode == "fsrs" else preset(ctx, "Default", "sm2")
        for name in SEQUENCES:
            ctx.add("Basic", [f"{mode}-{name}", "b"])
        ctx.renumber()
        for i, (name, steps) in enumerate(SEQUENCES.items()):
            cid = ctx.cid(f"guid{i + 1:04d}")
            after = []
            for rating, days, secs in steps:
                shift(ctx, cid, days, secs)
                now = int(time.time())
                answer(ctx, cid, rating)
                after.append({"rating": rating, "elapsedDays": days, "elapsedSecs": secs, "card": card_state(ctx, cid, now)})
            out.append(
                {
                    "name": f"{mode}/{name}",
                    "input": {"cardId": cid, "fsrs": mode == "fsrs", "preset": preset_summary(cfg),
                              "steps": [{"rating": r, "elapsedDays": d, "elapsedSecs": s} for r, d, s in steps]},
                    "output": {"after": after, "revlog": revlog(ctx, cid)},
                }
            )
        ctx.close()
    return out


# ---------------------------------------------------------------------------------------------
# (3) queue order

QUEUE_CARDS = [
    # (deck, state)
    ("Q::A", {"type": 0, "queue": 0}),
    ("Q::B", {"type": 0, "queue": 0}),
    ("Q::A", {"type": 0, "queue": 0}),
    ("Q::B", {"type": 0, "queue": 0}),
    ("Q::A", {"type": 2, "queue": 2, "ivl": 5, "factor": 2500, "reps": 3, "daysOverdue": 0}),
    ("Q::B", {"type": 2, "queue": 2, "ivl": 30, "factor": 2100, "reps": 7, "daysOverdue": 4}),
    ("Q::A", {"type": 2, "queue": 2, "ivl": 2, "factor": 2600, "reps": 2, "daysOverdue": 2}),
    ("Q::B", {"type": 2, "queue": 2, "ivl": 100, "factor": 2300, "reps": 9, "daysOverdue": 1}),
    ("Q::A", {"type": 1, "queue": 3, "left": 1, "reps": 2, "daysOverdue": 1}),
    ("Q::B", {"type": 1, "queue": 1, "left": 2, "reps": 1, "dueSecs": -300}),
]

QUEUE_OPTIONS = [
    {},
    {"newGatherPriority": 1},  # ascending position
    {"newGatherPriority": 2},  # descending position
    {"newSortOrder": 1},  # template
    {"newSortOrder": 4},  # gathered
    {"newMix": 1},  # new after reviews
    {"newMix": 2},  # new before reviews
    {"interdayLearningMix": 1},
    {"interdayLearningMix": 2},
    {"reviewOrder": 1},  # due then deck
    {"reviewOrder": 2},  # deck then due
    {"reviewOrder": 3},  # ascending intervals
    {"reviewOrder": 4},  # descending intervals
    {"reviewOrder": 5},  # ascending ease
    {"reviewOrder": 6},  # descending ease
    # reviewOrder 7 (relative overdueness) and the random orders are omitted: their result depends
    # on the wall clock / day seed and was not stable across runs.
    {"new__perDay": 1, "rev__perDay": 2},
]


def scenario_queues(tmp: str) -> list:
    out = []
    for i, opts in enumerate(QUEUE_OPTIONS):
        ctx = Ctx(tmp, f"q{i}")
        for n, (deck, _) in enumerate(QUEUE_CARDS):
            ctx.add("Basic", [f"q{n}", "b"], deck)
        cfg = preset(ctx, "Q", "qp", **opts)
        for sub in ("Q::A", "Q::B"):
            d = ctx.col.decks.get(ctx.deck(sub))
            d["conf"] = cfg["id"]
            ctx.col.decks.save(d)
        ctx.renumber()
        cards = []
        for n, (deck, st) in enumerate(QUEUE_CARDS):
            cid = ctx.cid(f"guid{n + 1:04d}")
            craft(ctx, cid, st)
            cards.append({"id": cid, "deck": deck, "card": st})
        ctx.col.decks.select(DeckId(ctx.deck("Q")))
        q = ctx.col.sched.get_queued_cards(fetch_limit=100)
        out.append(
            {
                "name": "default" if not opts else ",".join(f"{k}={v}" for k, v in opts.items()),
                "input": {"selectedDeck": "Q", "options": opts, "preset": preset_summary(ctx.col.decks.get_config(cfg["id"])), "cards": cards},
                "output": {
                    "order": [{"id": c.card.id, "queue": int(c.queue)} for c in q.cards],
                    "counts": {"new": q.new_count, "learning": q.learning_count, "review": q.review_count},
                },
            }
        )
        ctx.close()
    return out


# ---------------------------------------------------------------------------------------------
# (4) deck counts


def tree(node) -> dict:
    return {
        "name": node.name,
        "new": node.new_count,
        "learn": node.learn_count,
        "review": node.review_count,
        "children": [tree(c) for c in node.children],
    }


def scenario_counts(tmp: str) -> list:
    out = []
    variants = {
        "child_limits_below_parent": ({"new__perDay": 3, "rev__perDay": 2}, {"new__perDay": 10, "rev__perDay": 10}),
        "parent_limits_cap_children": ({"new__perDay": 20, "rev__perDay": 20}, {"new__perDay": 1, "rev__perDay": 1}),
        "new_ignores_review_limit_zero": ({"new__perDay": 5, "rev__perDay": 0}, {}),
    }
    for name, (child_opts, parent_opts) in variants.items():
        ctx = Ctx(tmp, f"dc_{name}")
        for n in range(6):
            ctx.add("Basic", [f"a{n}", "b"], "P::C1")
        for n in range(4):
            ctx.add("Basic (and reversed card)", [f"r{n}", "b"], "P::C2::G")
        preset(ctx, "P", "parent", **parent_opts)
        preset(ctx, "P::C1", "child", **child_opts)
        ctx.renumber()
        crafted = []
        for n in range(3):
            cid = ctx.cid(f"guid{n + 1:04d}")
            st = {"type": 2, "queue": 2, "ivl": 4, "factor": 2500, "reps": 3, "daysOverdue": n}
            craft(ctx, cid, st)
            crafted.append({"id": cid, "card": st})
        cid = ctx.cid("guid0007", 1)
        st = {"type": 1, "queue": 1, "left": 1, "reps": 1, "dueSecs": -60}
        craft(ctx, cid, st)
        crafted.append({"id": cid, "card": st})
        out.append(
            {
                "name": name,
                "input": {"childPreset": child_opts, "parentPreset": parent_opts, "crafted": crafted,
                          "notes": "6 Basic in P::C1, 4 reversed in P::C2::G"},
                "output": tree(ctx.col.sched.deck_due_tree()),
            }
        )
        ctx.close()
    return out


# ---------------------------------------------------------------------------------------------
# (5) template and cloze renders


def scenario_renders(tmp: str) -> list:
    ctx = Ctx(tmp, "render")
    col = ctx.col
    basic = col.models.by_name("Basic")
    custom = col.models.copy(basic, add=False)
    custom["name"] = "Filters"
    for f in ("Hint", "Reading", "Extra"):
        col.models.add_field(custom, col.models.new_field(f))
    t = custom["tmpls"][0]
    t["qfmt"] = (
        "{{Front}}{{#Extra}}<i>{{Extra}}</i>{{/Extra}}{{^Extra}}no-extra{{/Extra}}"
        "<br>{{hint:Hint}}<br>{{furigana:Reading}}|{{kana:Reading}}|{{kanji:Reading}}"
        "<br>{{text:Back}}<br>{{type:Back}}"
    )
    t["afmt"] = "{{FrontSide}}<hr id=answer>{{Back}}<br>{{Tags}}|{{Deck}}|{{Subdeck}}|{{Card}}|{{Type}}"
    col.models.add_dict(custom)
    cases = [
        ("Basic", ["front <b>bold</b>", "back &amp; more"], "Default", []),
        ("Basic (and reversed card)", ["猫", "cat"], "Default", []),
        ("Cloze", ["{{c1::Paris}} is the capital of {{c2::France::country}}", "extra"], "Default", []),
        ("Cloze", ["{{c1::a}} {{c1::b}} {{c2::c}} {{c3::d::hint}}", ""], "Default", []),
        ("Cloze", ["nested {{c1::outer {{c2::inner}} text}}", ""], "Default", []),
        ("Filters", ["q", "<b>answer</b>", "a hint", "日本[にほん]語[ご]", "more"], "Lang::JP", ["t1", "t2"]),
        ("Filters", ["q2", "ans", "", "漢字[かんじ]", ""], "Lang", []),
        ("Basic (type in the answer)", ["capital of France?", "Paris"], "Default", []),
    ]
    for nt, fields, deck, tags in cases:
        ctx.add(nt, fields, deck, tags)
    ctx.renumber()
    out = []
    for i, (nt, fields, deck, tags) in enumerate(cases):
        nid = col.db.scalar("select id from notes where guid=?", f"guid{i + 1:04d}")
        model = col.models.by_name(nt)
        for cid in sorted(col.card_ids_of_note(nid)):
            card = col.get_card(cid)
            r = card.render_output(reload=True)
            out.append(
                {
                    "name": f"{nt}/{i + 1}/ord{card.ord}",
                    "input": {"notetype": nt, "fields": dict(zip([f["name"] for f in model["flds"]], fields)),
                              "deck": deck, "tags": tags, "ord": card.ord,
                              "qfmt": model["tmpls"][min(card.ord, len(model["tmpls"]) - 1)]["qfmt"],
                              "afmt": model["tmpls"][min(card.ord, len(model["tmpls"]) - 1)]["afmt"]},
                    "output": {"question": r.question_text, "answer": r.answer_text, "css": r.css},
                }
            )
    ctx.close()
    return out


# ---------------------------------------------------------------------------------------------
# (6) search


SEARCH_NOTES = [
    ("Basic", ["dog", "Hund"], "Lang::DE", ["animal", "lang::de"]),
    ("Basic", ["cat", "Katze"], "Lang::DE", ["animal"]),
    ("Basic", ["Dogma", "belief"], "Misc", ["philosophy"]),
    ("Basic (and reversed card)", ["über", "over"], "Lang::DE", ["prep"]),
    ("Cloze", ["{{c1::Berlin}} is in {{c2::Germany}}", "geo"], "Geo", ["place"]),
    ("Basic", ["<b>bold</b> text", "html_field"], "Misc", []),
    ("Basic", ["café", "coffee shop"], "Lang::FR", ["lang::fr", "food"]),
    ("Basic", ["a_b*c", "special"], "Misc", ["Odd-Tag"]),
]
SEARCHES = [
    "", "dog", "dog*", "*og*", "Dog", "front:dog", "back:K*", "\"is in\"", "-animal",
    "tag:animal", "tag:lang", "tag:lang::*", "tag:odd*", "tag:none", "deck:Lang", "deck:Lang::DE",
    "-deck:Lang*", "deck:Geo or tag:food", "(dog or cat) tag:animal", "note:Cloze", "note:Basic*",
    "card:1", "card:2", "card:Card 2", "is:new", "is:review", "is:due", "is:learn", "is:suspended",
    "is:buried", "flag:1", "flag:0", "prop:ivl>=5", "prop:due=1", "prop:reps>2", "prop:ease>2.4",
    "re:^d", "re:(?i)DOG", "nc:cafe", "cafe", "w:dog", "back:", "front:_*", "a_b\\*c", "bold",
    "\"front:<b>*\"", "nid:1001", "cid:100100", "added:1", "rated:1", "rated:1:3", "introduced:1",
    "dupe:{mid},dog",
]
# PARITY-ERROR-KINDS-a: invalid and edge searches. Each error records Anki's class, its message
# (recorded, never compared: ARCHITECTURE §5) and the SearchErrorKind behind it (`reason`).
SEARCH_ERRORS = [
    "and dog", "dog or", "dog and and cat", "()", "dog)", "(dog", "re:(", '""', '"dog', 'front:"dog',
    ":dog", "dog\\q", "is:foo", "is:", "flag:8", "flag:x", "prop:foo>1", "prop:ivl~1", "prop:ease>x",
    "prop:ivl>1.5", "prop:ivl>-1", "prop:due>x", "prop:rated>1", "prop:resched>1", "prop:rated=-1:5",
    "prop:pos>x", "added:x", "added:-1", "edited:x", "introduced:x", "rated:x", "rated:1:5",
    "resched:x", "nid:abc", "nid:1,x", "cid:x", "mid:x", "dupe:abc,x", "dupe:abc", "dupe:123",
    "re:a[", "front:re:[", "back:re:a[", "*:re:a[", "\"re:a(b\"", "deck:re:a[", "note:re:a[", "card:re:a[",
    "nid:123456789012345678901",
    "deck:", "tag:", "nc:", "w:",
]
# SearchErrorKind (rslib/src/error/search.rs:20-40) from a fragment of its English message
# (Anki's pylib only passes the text). Other{info} carries an untranslated text: "expected only
# digits and commas" (search/parser.rs:671-675) and "invalid 'dupe:' search" (:690-694);
# Other{None} is tr.search_invalid_other(). Exactly one fragment must match, or the generator stops.
SEARCH_REASONS = [
    ("an `and` was found", "misplacedAnd"),
    ("an `or` was found", "misplacedOr"),
    ("a group `(...)` was found", "emptyGroup"),
    ("a closing bracket `)` was found", "unopenedGroup"),
    ("an opening bracket `(` was found", "unclosedGroup"),
    ("a pair of double quotes", "emptyQuote"),
    ("an opening double quote", "unclosedQuote"),
    ("a colon `:` was found", "missingKey"),
    ("the escape sequence", "unknownEscape"),
    ("`⁨is:⁩` was given an invalid argument", "invalidState"),
    ("`flag:` must be followed by a valid flag number", "invalidFlag"),
    ("`⁨prop:⁩` was given an invalid argument", "invalidPropProperty"),
    ("must be followed by one of the following comparison operators", "invalidPropOperator"),
    ("expected a number in", "invalidNumber"),
    ("expected a whole number in", "invalidWholeNumber"),
    ("expected a positive whole number in", "invalidPositiveWholeNumber"),
    ("expected a whole number less than or equal to 0", "invalidNegativeWholeNumber"),
    ("expected an answer button between 1-4", "invalidAnswerButton"),
    ("expected only digits and commas in", "invalidIdList"),
    ("invalid 'dupe:' search", "invalidDupe"),
    ("please check for typing mistakes", "unexpected"),
]


def search_error(e: Exception) -> dict:
    """{error: class, message, reason (SearchError only)} for a failed search."""
    res = {"error": type(e).__name__, "message": str(e)}
    if res["error"] == "SearchError":
        hits = [reason for fragment, reason in SEARCH_REASONS if fragment in res["message"]]
        if len(hits) != 1:
            raise RuntimeError(f"search error reason: {len(hits)} fragments match {res['message']!r}")
        res["reason"] = hits[0]
    return res


def scenario_search(tmp: str) -> list:
    ctx = Ctx(tmp, "search")
    col = ctx.col
    for nt, fields, deck, tags in SEARCH_NOTES:
        ctx.add(nt, fields, deck, tags)
    ctx.renumber()
    craft(ctx, ctx.cid("guid0001"), {"type": 2, "queue": 2, "ivl": 10, "factor": 2500, "reps": 4, "daysOverdue": -1})
    craft(ctx, ctx.cid("guid0002"), {"type": 2, "queue": 2, "ivl": 3, "factor": 2300, "reps": 2, "daysOverdue": 0})
    craft(ctx, ctx.cid("guid0003"), {"type": 1, "queue": 1, "left": 1, "reps": 1, "dueSecs": 60})
    col.sched.suspend_cards([ctx.cid("guid0006")])
    col.sched.bury_cards([ctx.cid("guid0007")])
    col.set_user_flag_for_cards(1, [ctx.cid("guid0004", 1)])
    answer(ctx, ctx.cid("guid0002"), "hard")
    mid = col.models.by_name("Basic")["id"]
    out = []
    for q in SEARCHES:
        query = q.replace("{mid}", str(mid))
        try:
            res = {"cards": sorted(col.find_cards(query)), "notes": sorted(col.find_notes(query))}
        except Exception as e:  # invalid searches are fixtures too
            res = search_error(e)
        out.append({"name": q or "<empty>", "input": {"query": q.replace("{mid}", "<Basic notetype id>")}, "output": res})
    for q in SEARCH_ERRORS:
        try:
            res = {"cards": sorted(col.find_cards(q)), "notes": sorted(col.find_notes(q))}
        except Exception as e:  # noqa: BLE001 - the error is the fixture
            res = search_error(e)
        out.append({"name": f"{'error' if 'error' in res else 'edge'}/{q}", "input": {"query": q}, "output": res})
    ctx.close()
    return [{"name": "corpus", "input": {"notes": [
        {"notetype": n, "fields": f, "deck": d, "tags": t} for n, f, d, t in SEARCH_NOTES],
        "setup": "guid0001 review ivl10 due tomorrow; guid0002 review ivl3 due today then answered hard; "
                 "guid0003 learning due in 60s; guid0006 suspended; guid0007 buried; guid0004 ord1 flag 1"},
        "output": None}] + out


# ---------------------------------------------------------------------------------------------
# seeded from OPEN_QUESTIONS: cardgen (P02.05), manual ops (P03.08), filtered/custom study (P12.01)


def scenario_cardgen(tmp: str) -> list:
    ctx = Ctx(tmp, "cardgen")
    col = ctx.col
    cases = [
        ("Basic", ["a", ""]),
        ("Basic (and reversed card)", ["a", ""]),
        ("Basic (and reversed card)", ["a", "b"]),
        ("Basic (optional reversed card)", ["a", "b", ""]),
        ("Basic (optional reversed card)", ["a", "b", "y"]),
        ("Cloze", ["{{c1::x}} {{c3::y}}", ""]),
        ("Cloze", ["{{c2::x}} {{c2::y}}", ""]),
        ("Cloze", ["{{c0::zero}} {{c500::big}}", ""]),
    ]
    out = []
    next_pos_before = col.get_config("nextPos", None)
    for nt, fields in cases:
        ctx.add(nt, fields)
    ctx.renumber()
    for i, (nt, fields) in enumerate(cases):
        nid = col.db.scalar("select id from notes where guid=?", f"guid{i + 1:04d}")
        cards = [{"ord": o, "due": d} for o, d in col.db.all("select ord, due from cards where nid=? order by ord", nid)]
        out.append({"name": f"add/{i + 1}/{nt}", "input": {"notetype": nt, "fields": fields}, "output": {"cards": cards}})
    # Edit: filling the optional reverse field generates the extra card.
    note = col.get_note(col.db.scalar("select id from notes where guid='guid0004'"))
    note["Add Reverse"] = "y"
    col.update_note(note)
    cards = [{"ord": o, "due": d, "type": t} for o, d, t in col.db.all("select ord, due, type from cards where nid=? order by ord", note.id)]
    out.append({"name": "edit/fill_add_reverse", "input": {"guid": "guid0004", "set": {"Add Reverse": "y"}}, "output": {"cards": cards}})
    out.append({"name": "nextPos", "input": {"newCollection": True, "notesAdded": len(cases)},
                "output": {"before": next_pos_before, "after": col.get_config("nextPos", None)}})
    ctx.close()
    return out


def scenario_manual_ops(tmp: str) -> list:
    out = []
    review = {"type": 2, "queue": 2, "ivl": 12, "factor": 2400, "reps": 6, "lapses": 1, "daysOverdue": 2}
    ops = {
        "set_due_date_0": lambda c, ids: c.sched.set_due_date(ids, "0"),
        "set_due_date_5": lambda c, ids: c.sched.set_due_date(ids, "5"),
        "set_due_date_5_bang": lambda c, ids: c.sched.set_due_date(ids, "5!"),
        "forget": lambda c, ids: c.sched.schedule_cards_as_new(ids),
        "forget_restore_reset": lambda c, ids: c.sched.schedule_cards_as_new(ids, restore_position=True, reset_counts=True),
        "suspend": lambda c, ids: c.sched.suspend_cards(ids),
        "bury": lambda c, ids: c.sched.bury_cards(ids),
        "bury_then_unbury": lambda c, ids: (c.sched.bury_cards(ids), c.sched.unbury_cards(ids)),
        "suspend_then_unsuspend": lambda c, ids: (c.sched.suspend_cards(ids), c.sched.unsuspend_cards(ids)),
    }
    for name, op in ops.items():
        for start in ("review", "new"):
            ctx = Ctx(tmp, f"op_{name}_{start}")
            for n in range(3):
                ctx.add("Basic", [f"o{n}", "b"])
            ctx.renumber()
            cid = ctx.cid("guid0002")
            if start == "review":
                craft(ctx, cid, review)
            op(ctx.col, [cid])
            out.append({"name": f"{name}/{start}", "input": {"cardId": cid, "card": review if start == "review" else "new pos 2"},
                        "output": card_state(ctx, cid)})
            ctx.close()
    # Set due date depends on whether FSRS is on, not on the card's data (rslib
    # scheduler/reviews.rs:38-68); a new card keeps interval 0, so its first answer starts from
    # the initial stability (fsrs/memory_state.rs:417).
    memory = {"memory": FSRS_MEM}
    starts = {
        "fsrs_new": (True, None),
        "fsrs_learning": (True, {"type": 1, "queue": 1, "left": 2, "reps": 1, "dueSecs": 600}),
        "fsrs_review": (True, review),
        "fsrs_review_memory": (True, {**review, **memory}),
        # Reviewed 9 days ago, not the interval's 14: the stored time decides (reviews.rs:44-47).
        "fsrs_review_last_review": (True, {**review, **memory, "lrtDaysAgo": 9}),
        "sm2_review_memory": (False, {**review, **memory}),
    }
    for start, (fsrs, card) in starts.items():
        for days in (["0"], ["5"], ["5!"], ["30", "0"]):
            ctx = Ctx(tmp, f"due_{start}_{'_'.join(days)}")
            ctx.col.set_config("fsrs", fsrs)
            ctx.add("Basic", ["o", "b"])
            ctx.renumber()
            cid = ctx.cid("guid0001")
            if card:
                craft(ctx, cid, card)
            for d in days:
                ctx.col.sched.set_due_date([cid], d)
                time.sleep(0.002)  # one revlog row per millisecond
            output = {"card": card_state(ctx, cid)}
            if days[-1] == "0":
                answer(ctx, cid, "good")
                output["afterGood"] = card_state(ctx, cid)
            output["revlog"] = revlog(ctx, cid)
            out.append({"name": f"set_due_date_{'_then_'.join(days)}/{start}",
                        "input": {"cardId": cid, "fsrs": fsrs, "card": card, "days": days}, "output": output})
            ctx.close()
    # Reposition new cards.
    for shift_existing in (False, True):
        ctx = Ctx(tmp, f"repos_{shift_existing}")
        for n in range(5):
            ctx.add("Basic", [f"r{n}", "b"])
        ctx.renumber()
        ids = [ctx.cid("guid0004"), ctx.cid("guid0005")]
        ctx.col.sched.reposition_new_cards(ids, starting_from=2, step_size=1, randomize=False, shift_existing=shift_existing)
        dues = ctx.col.db.all("select id, due from cards order by id")
        out.append({"name": f"reposition/shift={shift_existing}", "input": {"cards": ids, "start": 2, "step": 1},
                    "output": [{"id": i, "due": d} for i, d in dues]})
        ctx.close()
    return out


# What else an answer changes: the siblings it buries and the deck's "studied today" counters.
EFFECT_CARDS = {
    "new": {"type": 0, "queue": 0},
    "learn": {"type": 1, "queue": 1, "left": 1, "reps": 2, "dueSecs": 0},
    "dayLearn": {"type": 1, "queue": 3, "left": 1, "reps": 2, "daysOverdue": 0},
    "review": {"type": 2, "queue": 2, "ivl": 10, "factor": 2500, "reps": 5, "daysOverdue": 0},
}
BURY_OPTIONS = {
    "bury_new": {"new__bury": True},
    "bury_reviews": {"rev__bury": True},
    "bury_interday": {"buryInterdayLearning": True},
    "bury_all": {"new__bury": True, "rev__bury": True, "buryInterdayLearning": True},
}


def studied_today(ctx: Ctx, deck: str) -> dict:
    d = ctx.col.decks.by_name(deck)
    return {"new": d["newToday"][1], "review": d["revToday"][1]}


def scenario_answer_effects(tmp: str) -> list:
    """Sibling burying by the answered card's queue (rslib scheduler/bury_and_suspend.rs:132-165)
    and the studied counters (scheduler/answering/mod.rs:417-446)."""
    out = []
    for answered, st in EFFECT_CARDS.items():
        for option, changes in BURY_OPTIONS.items():
            ctx = Ctx(tmp, f"bury_{answered}_{option}")
            preset(ctx, "Default", option, **changes)
            # Card 1 is answered; its siblings are one card per queue, in EFFECT_CARDS order.
            siblings = [st, *EFFECT_CARDS.values()]
            ctx.add("Cloze", ["".join(f"{{{{c{n + 1}::x}}}} " for n in range(len(siblings))), ""])
            ctx.renumber()
            for n, card in enumerate(siblings):
                if card["type"] != 0:
                    craft(ctx, ctx.cid("guid0001", n), card)
            answer(ctx, ctx.cid("guid0001"), "good")
            queues = [ctx.col.get_card(ctx.cid("guid0001", n)).queue for n in range(len(siblings))]
            out.append({"name": f"{option}/{answered}_answered",
                        "input": {"noteId": 1001, "bury": option, "cards": siblings},
                        "output": {"queues": queues, "studied": studied_today(ctx, "Default")}})
            ctx.close()
    # The review limit after an answer: 2 interday-learning, 4 review and 5 new cards in P::C.
    for answered, first in (("dayLearn", 1), ("review", 3), ("new", 7)):
        ctx = Ctx(tmp, f"limit_{answered}")
        for n in range(11):
            ctx.add("Basic", [f"l{n}", "b"], "P::C")
        limits = {"new__perDay": 5, "rev__perDay": 3}
        preset(ctx, "P", "parent", **limits)
        preset(ctx, "P::C", "child", **limits)
        ctx.renumber()
        cards = [EFFECT_CARDS["dayLearn"]] * 2 + [EFFECT_CARDS["review"]] * 4 + [EFFECT_CARDS["new"]] * 5
        for n, card in enumerate(cards):
            if card["type"] != 0:
                craft(ctx, ctx.cid(f"guid{n + 1:04d}"), card)
        before = tree(ctx.col.sched.deck_due_tree())
        answer(ctx, ctx.cid(f"guid{first:04d}"), "easy")
        out.append({"name": f"limit/{answered}_answered",
                    "input": {"cards": cards, "limits": limits, "answered": ctx.cid(f"guid{first:04d}")},
                    "output": {"before": before, "after": tree(ctx.col.sched.deck_due_tree()),
                               "studied": {d: studied_today(ctx, d) for d in ("P", "P::C")}}})
        ctx.close()
    return out


def scenario_filtered(tmp: str) -> list:
    out = []
    # Filtered orders (Anki DYN_*): 3 decreasing intervals, 4 most lapses, 5 order added, 6 due.
    # 1 (random) is omitted: it is seeded per day.
    setups = {
        "resched_due_order": {"terms": [["deck:Src", 100, 6]], "resched": True},  # DYN_DUE
        "no_resched_added_order": {"terms": [["deck:Src", 100, 5]], "resched": False},
        "limit_2_ivl_desc": {"terms": [["deck:Src", 2, 3]], "resched": True},
        "two_terms": {"terms": [["is:new", 1, 5], ["is:review", 1, 3]], "resched": True},
        "empty_search": {"terms": [["tag:nomatch", 100, 6]], "resched": True},
    }
    for name, s in setups.items():
        ctx = Ctx(tmp, f"f_{name}")
        col = ctx.col
        for n in range(6):
            ctx.add("Basic", [f"f{n}", "b"], "Src")
        ctx.renumber()
        crafted = {
            ctx.cid("guid0003"): {"type": 2, "queue": 2, "ivl": 7, "factor": 2500, "reps": 3, "daysOverdue": 1},
            ctx.cid("guid0004"): {"type": 2, "queue": 2, "ivl": 20, "factor": 2500, "reps": 5, "daysOverdue": -3},
            ctx.cid("guid0005"): {"type": 1, "queue": 1, "left": 1, "reps": 1, "dueSecs": 120},
        }
        for cid, st in crafted.items():
            craft(ctx, cid, st)
        did = col.decks.new_filtered("Cram")
        deck = col.decks.get(did)
        deck["terms"] = s["terms"]
        deck["resched"] = s["resched"]
        result = {}
        try:
            col.decks.save(deck)
            result["rebuildCount"] = col.sched.rebuild_filtered_deck(did).count
        except Exception as e:
            result["error"] = type(e).__name__
            result["message"] = str(e)
        now = int(time.time())
        result["cards"] = [card_state(ctx, cid, now) for cid in col.db.list("select id from cards order by id")]
        out.append({"name": f"build/{name}", "input": {**s, "crafted": {str(k): v for k, v in crafted.items()}}, "output": result})
        # Empty then rebuild again.
        if "error" not in result:
            col.sched.empty_filtered_deck(did)
            result2 = [card_state(ctx, cid, now) for cid in col.db.list("select id from cards order by id")]
            out.append({"name": f"empty/{name}", "input": {"after": f"build/{name}"}, "output": result2})
        ctx.close()
    # Defaults of a new filtered deck.
    ctx = Ctx(tmp, "f_defaults")
    d = ctx.col.sched.get_or_create_filtered_deck(DeckId(0))
    # Saving through the deck-options path (add_or_update_filtered_deck) with a search that matches
    # nothing: P12.01 assumed this errors, unlike a plain rebuild.
    d.config.search_terms[0].search = "tag:nomatch"
    try:
        res = {"count": ctx.col.sched.add_or_update_filtered_deck(d).count}
    except Exception as e:
        res = {"error": type(e).__name__, "message": str(e)}
    out.append({"name": "save_empty_via_options", "input": {"search": "tag:nomatch"}, "output": res})
    d = ctx.col.sched.get_or_create_filtered_deck(DeckId(0))
    out.append({"name": "new_filtered_defaults", "input": {},
                "output": {"name": d.name, "config": MessageToDict(d.config, preserving_proto_field_name=False)}})
    ctx.close()
    # Custom study: extend limits reaches parents and children.
    ctx = Ctx(tmp, "custom_study")
    col = ctx.col
    for n in range(30):
        ctx.add("Basic", [f"c{n}", "b"], "CS::Child" if n % 2 else "CS")
    preset(ctx, "CS", "cs", new__perDay=5)
    preset(ctx, "CS::Child", "cs-child", new__perDay=5)
    ctx.renumber()
    parent = ctx.deck("CS")
    before = tree(col.sched.deck_due_tree(DeckId(parent)))
    defaults = MessageToDict(col.sched.custom_study_defaults(DeckId(parent)), preserving_proto_field_name=False)
    col.decks.select(DeckId(parent))
    col.sched.custom_study(CustomStudyRequest(deck_id=parent, new_limit_delta=7))
    after = tree(col.sched.deck_due_tree(DeckId(parent)))
    out.append({"name": "custom_study/extend_new", "input": {"deck": "CS", "newLimitDelta": 7},
                "output": {"defaults": defaults, "before": before, "after": after}})
    col.sched.custom_study(CustomStudyRequest(deck_id=parent, cram=CustomStudyRequest.Cram(
        kind=CustomStudyRequest.Cram.CRAM_KIND_NEW, card_limit=4)))
    cs_did = col.decks.id_for_name("Custom Study Session")
    cs = col.decks.get(cs_did)
    out.append({"name": "custom_study/cram_new", "input": {"deck": "CS", "kind": "new", "cardLimit": 4},
                "output": {"deck": cs["name"], "terms": cs["terms"], "resched": cs["resched"],
                           "cards": sorted(col.find_cards('deck:"Custom Study Session"'))}})
    ctx.close()
    out.extend(_custom_study_extra(tmp))
    return out


def _custom_study_extra(tmp: str) -> list:
    """P15.07: every custom study request kind (terms, order, rescheduling), the limit bump on a
    three-level tree (only the target deck changes), and DUE order over mixed card states."""
    out = []
    # (a) Request kinds. Notes 1..6 alternate D / D::Sub, tags a / a b / a b c repeating; the
    # first three D cards are reviews with one lapse-button (ease 1) revlog row.
    ctx = Ctx(tmp, "cs_kinds")
    col = ctx.col
    for i in range(6):
        ctx.add("Basic", [f"x{i}", "b"], "D::Sub" if i % 2 else "D", ["a", "b", "c"][: i % 3 + 1])
    ctx.renumber()
    now_ms = int(time.time() * 1000)
    d_cards = sorted(col.find_cards("deck:D -deck:D::Sub"))
    for n, cid in enumerate(d_cards):
        craft(ctx, cid, {"type": 2, "queue": 2, "ivl": 5, "factor": 2500, "reps": 1, "daysOverdue": -2})
        col.db.execute("insert into revlog values (?,?,?,?,?,?,?,?,?)", now_ms - 1000 - n, cid, -1, 1, 5, 1, 2500, 1000, 1)
    did = ctx.deck("D")
    R = CustomStudyRequest
    cases = [
        ("forgot3", {"forgotDays": 3}, R(deck_id=did, forgot_days=3)),
        ("forgot0", {"forgotDays": 0}, R(deck_id=did, forgot_days=0)),
        ("ahead5", {"reviewAheadDays": 5}, R(deck_id=did, review_ahead_days=5)),
        ("preview4", {"previewDays": 4}, R(deck_id=did, preview_days=4)),
        ("cram_new", {"cram": {"kind": "new", "limit": 7}},
         R(deck_id=did, cram=R.Cram(kind=R.Cram.CRAM_KIND_NEW, card_limit=7))),
        ("cram_due", {"cram": {"kind": "due", "limit": 7}},
         R(deck_id=did, cram=R.Cram(kind=R.Cram.CRAM_KIND_DUE, card_limit=7))),
        ("cram_review", {"cram": {"kind": "review", "limit": 7}},
         R(deck_id=did, cram=R.Cram(kind=R.Cram.CRAM_KIND_REVIEW, card_limit=7))),
        ("cram_all", {"cram": {"kind": "all", "limit": 7}},
         R(deck_id=did, cram=R.Cram(kind=R.Cram.CRAM_KIND_ALL, card_limit=7))),
        ("cram_new_tags", {"cram": {"kind": "new", "limit": 7, "include": ["a", "b"], "exclude": ["c"]}},
         R(deck_id=did, cram=R.Cram(kind=R.Cram.CRAM_KIND_NEW, card_limit=7, tags_to_include=["a", "b"],
                                    tags_to_exclude=["c"]))),
        ("cram_all_tags", {"cram": {"kind": "all", "limit": 7, "include": ["a"], "exclude": ["b", "c"]}},
         R(deck_id=did, cram=R.Cram(kind=R.Cram.CRAM_KIND_ALL, card_limit=7, tags_to_include=["a"],
                                    tags_to_exclude=["b", "c"]))),
    ]
    results = []
    for name, spec, req in cases:
        try:
            col.sched.custom_study(req)
        except Exception as e:  # noqa: BLE001 - an error is a fixture too
            results.append({"name": name, "error": type(e).__name__, "message": str(e)})
            continue
        cs = col.decks.get(col.decks.id_for_name("Custom Study Session"))
        results.append({"name": name, "terms": cs["terms"], "resched": cs["resched"]})
    out.append({"name": "custom_study/kinds", "input": {"requests": [{"name": n, **sp} for n, sp, _ in cases]},
                "output": results})
    ctx.close()
    # (b) Limit bump on A / A::B / A::B::C (new limits 3 / 4 / 5): only the target deck changes.
    ctx = Ctx(tmp, "cs_nested")
    col = ctx.col
    for deck in ("A", "A::B", "A::B::C"):
        for i in range(12):
            ctx.add("Basic", [f"{deck}{i}", "b"], deck)
        preset(ctx, deck, f"p-{deck}", new__perDay={"A": 3, "A::B": 4, "A::B::C": 5}[deck])
    ctx.renumber()
    before = tree(col.sched.deck_due_tree(DeckId(ctx.deck("A"))))
    mid = ctx.deck("A::B")
    col.sched.custom_study(CustomStudyRequest(deck_id=mid, new_limit_delta=2))
    plus2 = tree(col.sched.deck_due_tree(DeckId(ctx.deck("A"))))
    col.sched.custom_study(CustomStudyRequest(deck_id=mid, new_limit_delta=-3))
    minus3 = tree(col.sched.deck_due_tree(DeckId(ctx.deck("A"))))
    out.append({"name": "custom_study/extend_nested", "input": {"deck": "A::B", "limits": {"A": 3, "A::B": 4, "A::B::C": 5},
                                                                "deltas": [2, -3]},
                "output": {"before": before, "after+2": plus2, "after-3": minus3}})
    ctx.close()
    # (c) PARITY-ERROR-KINDS-a: the error kinds of two refusals. Custom study when a normal deck
    # already has the session's name (CustomStudyError ExistingDeck), and rebuilding a normal deck
    # (FilteredDeckError FilteredDeckRequired).
    ctx = Ctx(tmp, "cs_errors")
    col = ctx.col
    for i in range(3):
        ctx.add("Basic", [f"e{i}", "b"], "D")
    ctx.deck("Custom Study Session")
    ctx.renumber()
    did = ctx.deck("D")
    req = CustomStudyRequest(deck_id=did, cram=CustomStudyRequest.Cram(
        kind=CustomStudyRequest.Cram.CRAM_KIND_NEW, card_limit=5))
    try:
        col.sched.custom_study(req)
        res = {"ok": True}
    except Exception as e:  # noqa: BLE001 - the error is the fixture
        res = {"error": type(e).__name__, "message": str(e)}
    out.append({"name": "custom_study/existing_normal_deck",
                "input": {"deck": "D", "normalDeck": "Custom Study Session", "cram": {"kind": "new", "limit": 5}},
                "output": res})
    try:
        res = {"count": col.sched.rebuild_filtered_deck(did).count}
    except Exception as e:  # noqa: BLE001 - the error is the fixture
        res = {"error": type(e).__name__, "message": str(e)}
    out.append({"name": "rebuild_normal_deck", "input": {"deck": "D"}, "output": res})
    ctx.close()
    return out


# ---------------------------------------------------------------------------------------------
# (7) packages (absorbs tools/parity/import_fixtures.py from P08.02)


def build_package_source(ctx: Ctx) -> None:
    col = ctx.col
    preset(ctx, "Lang::Japanese Vocab", "Fixture Preset", new__perDay=33, new__delays=[2.0, 15.0, 60.0],
           rev__perDay=444, lapse__delays=[5.0], lapse__leechFails=6, lapse__leechAction=0)
    d = col.decks.get(ctx.deck("Lang::Japanese Vocab"))
    d["desc"] = "Child <b>description</b>"
    col.decks.save(d)
    ctx.deck("Lang")
    basic = col.models.by_name("Basic")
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
    ctx.add("Basic", ["hello", "world"], "Lang", ["greeting", "Lang::en"])
    ctx.add("Basic (and reversed card)", ["猫", "cat"], "Lang::Japanese Vocab", ["kanji"])
    ctx.add("Cloze", ["{{c1::Paris}} is the capital of {{c2::France}}", "geo"], "Lang")
    ctx.add("Custom Vocab", ["犬", "dog", "pet"], "Lang::Japanese Vocab", ["kanji", "animal"])
    media = col.media.write_data("fixture.png", b"\x89PNG fixture bytes")
    ctx.add("Basic", [f'<img src="{media}">', "a picture [sound:missing.mp3]"], "Lang")
    ctx.renumber()
    for rating, days in (("good", 0), ("good", 0), ("good", 1), ("easy", 2)):
        shift(ctx, ctx.cid("guid0001"), days)
        answer(ctx, ctx.cid("guid0001"), rating)
    answer(ctx, ctx.cid("guid0003", 0), "again")
    cid = ctx.cid("guid0002", 1)
    col.sched.suspend_cards([cid])
    col.set_user_flag_for_cards(3, [cid])
    did = col.decks.new_filtered("Cram")
    f = col.decks.get(did)
    f["terms"] = [["note:Cloze", 50, 5]]
    f["resched"] = False
    col.decks.save(f)
    col.sched.rebuild_filtered_deck(did)


def package_expected(ctx: Ctx) -> dict:
    col = ctx.col
    used = {col.get_note(n).mid for n in col.find_notes("")}
    notes = []
    for nid in sorted(col.find_notes("")):
        n = col.get_note(nid)
        notes.append({"id": nid, "guid": n.guid, "notetype": n.note_type()["name"], "fields": list(n.fields), "tags": list(n.tags)})
    cards = []
    for cid in sorted(col.find_cards("")):
        s = card_state(ctx, cid)
        s.pop("dueSecsFromNow", None)
        s.pop("odueSecsFromNow", None)  # absolute in the file; compare against the package itself
        s["guid"] = col.get_card(cid).note().guid
        cards.append(s)
    notetypes = [
        {"name": nt["name"], "kind": nt["type"], "sortf": nt["sortf"], "css": nt["css"],
         "fields": [{"name": f["name"], "sticky": f["sticky"], "rtl": f["rtl"], "description": f.get("description", ""),
                     "plainText": f.get("plainText", False)} for f in nt["flds"]],
         "templates": [{"name": t["name"], "qfmt": t["qfmt"], "afmt": t["afmt"]} for t in nt["tmpls"]]}
        for nt in col.models.all() if nt["id"] in used
    ]
    decks = []
    for d in col.decks.all():
        e = {"name": d["name"], "filtered": bool(d["dyn"])}
        if d["dyn"]:
            e.update(terms=d["terms"], resched=d["resched"])
        else:
            e.update(preset=col.decks.get_config(d["conf"])["name"], desc=d.get("desc", ""))
        decks.append(e)
    presets = [preset_summary(c) | {"name": c["name"]} for c in col.decks.all_config()]
    return {
        "notes": notes,
        "cards": cards,
        "notetypes": sorted(notetypes, key=lambda n: n["name"]),
        "decks": sorted(decks, key=lambda d: d["name"]),
        "presets": sorted(presets, key=lambda p: p["name"]),
        "revlog": [dict(zip(("cid", "ease", "ivl", "lastIvl", "factor", "type"), r))
                   for r in col.db.all("select cid, ease, ivl, lastIvl, factor, type from revlog order by id")],
        "media": sorted(os.listdir(col.media.dir())),
    }


def scenario_packages(tmp: str, out_dir: str) -> list:
    pkg_dir = os.path.join(out_dir, "packages")
    os.makedirs(pkg_dir, exist_ok=True)
    ctx = Ctx(tmp, "package_src")
    build_package_source(ctx)
    col = ctx.col
    files = []
    for legacy, name in ((False, "latest.apkg"), (True, "legacy.apkg")):
        col.export_anki_package(
            out_path=os.path.join(pkg_dir, name),
            options=ExportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True, with_media=True, legacy=legacy),
            limit=ExportLimit(),
        )
        files.append({"file": f"packages/{name}", "meta": "v3 schema18 zstd" if not legacy else "v2 schema11 anki21"})
    col.export_anki_package(
        out_path=os.path.join(pkg_dir, "latest-noscheduling.apkg"),
        options=ExportAnkiPackageOptions(with_scheduling=False, with_deck_configs=False, with_media=True, legacy=False),
        limit=ExportLimit(),
    )
    files.append({"file": "packages/latest-noscheduling.apkg", "meta": "v3, scheduling stripped"})
    expected = package_expected(ctx)
    for legacy, name in ((False, "latest.colpkg"), (True, "legacy.colpkg")):
        col.export_collection_package(os.path.join(pkg_dir, name), include_media=True, legacy=legacy)
        col.reopen()  # the backend closes the collection while writing a colpkg
        files.append({"file": f"packages/{name}", "meta": "colpkg " + ("legacy" if legacy else "latest")})
    # export_collection_package closes the collection.
    return [{"name": "fixture_collection", "input": {"files": files}, "output": expected}]


def patch_noscheduling(tmp: str, out_dir: str) -> None:
    """Adds `outputNoScheduling` to packages.json: what Anki 26.09.4 holds after importing the
    committed `latest-noscheduling.apkg` (default options) into a fresh collection with the
    source's crt. Reads the committed package files; does not regenerate them."""
    import sqlite3
    import zipfile

    pkg_dir = os.path.join(out_dir, "packages")
    with zipfile.ZipFile(os.path.join(pkg_dir, "legacy.apkg")) as z:
        z.extract("collection.anki21", tmp)
    crt = sqlite3.connect(os.path.join(tmp, "collection.anki21")).execute("select crt from col").fetchone()[0]
    ctx = Ctx(tmp, "nosched_import")
    ctx.col.db.execute("update col set crt = ?", crt)
    ctx.col.close()
    ctx.col = Collection(os.path.join(tmp, "nosched_import.anki2"))
    ctx.col._set_load_balancer_enabled(False)
    # Our fresh collections hold no stock note types (add_stock_notetypes is a stub); remove
    # Anki's so the import doesn't rename the package's "Basic" to "Basic+".
    for nt in list(ctx.col.models.all()):
        if len(ctx.col.models.all()) > 1:
            ctx.col.models.remove(nt["id"])
    # The last note type can't be removed: rename it (unused note types aren't compared).
    last = ctx.col.models.all()[0]
    last["name"] = "Placeholder (unused)"
    ctx.col.models.save(last)
    ctx.col.import_anki_package(
        ImportAnkiPackageRequest(
            package_path=os.path.join(pkg_dir, "latest-noscheduling.apkg"),
            options=ImportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True),
        )
    )
    out = package_expected(ctx)
    ctx.col.close()
    path = os.path.join(out_dir, "packages.json")
    with open(path, encoding="utf-8") as fh:
        doc = json.load(fh)
    doc["scenarios"][0]["outputNoScheduling"] = out
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, ensure_ascii=False, indent=1, sort_keys=True)
        fh.write("\n")


# ---------------------------------------------------------------------------------------------

KINDS = [
    ("next_states", scenario_next_states),
    ("answer_sequences", scenario_answers),
    ("queue_order", scenario_queues),
    ("deck_counts", scenario_counts),
    ("renders", scenario_renders),
    ("search", scenario_search),
    ("cardgen", scenario_cardgen),
    ("manual_ops", scenario_manual_ops),
    ("filtered_custom_study", scenario_filtered),
    ("answer_effects", scenario_answer_effects),
]


# ---------------------------------------------------------------------------------------------
# (11) load balancer + Easy Days (P04.05). Runs with fuzz ON (the balancer picks among the fuzz
# range), in child processes: one per time zone, so "today" falls on different weekdays.

LB_REVIEW = {"type": 2, "queue": 2, "ivl": 10, "factor": 2500, "reps": 5, "daysOverdue": 0}
EASY_DAYS = [1.0, 1.0, 1.0, 1.0, 1.0, 0.5, 0.0]  # Mon..Sun
# Seeds where Anki picks another day than without the card's own entry, and than plain fuzz.
LB_OWN_ENTRY_REPS = (7, 13)
LB_90_REPS = (5, 6)
# Time zones putting the local date on three different weekdays at any instant.
LB_TIME_ZONES = ["Etc/GMT+11", "UTC", "Etc/GMT-13"]


def lb_load(spread: dict) -> list:
    """{days_from_today: count} -> list of due offsets, one per load card."""
    return [d for d, n in sorted(spread.items()) for _ in range(n)]


def lb_run(tmp: str, name: str, *, target=None, load=(), easy_days=None, sibling_day=None,
           filtered=False, rollover=None, bury_reviews=False, balancer=True, fsrs=False,
           relearn_steps=None) -> dict:
    """One balancer scenario: a target review card plus same-preset load cards due on given
    days; records the four next states and the card after answering Good."""
    target = target or LB_REVIEW
    ctx = Ctx(tmp, "lb_" + name.replace("/", "_"))
    col = ctx.col
    col._set_load_balancer_enabled(balancer)
    changes = {}
    if easy_days is not None:
        changes["easyDaysPercentages"] = easy_days
    if bury_reviews:
        changes["rev__bury"] = True
    if relearn_steps is not None:
        changes["lapse__delays"] = relearn_steps
    if fsrs:
        col.set_config("fsrs", True)
        changes["fsrsParams6"] = FSRS_PARAMS
    if changes:
        preset(ctx, "Default", "Easy", **changes)
    notetype = "Basic (and reversed card)" if sibling_day is not None else "Basic"
    ctx.add(notetype, ["target", "t"])
    for n in range(len(load)):
        ctx.add("Basic", [f"load{n}", "b"])
    ctx.renumber()
    cid = ctx.cid("guid0001")
    if sibling_day is not None:
        craft(ctx, ctx.cid("guid0001", 1), {**LB_REVIEW, "daysOverdue": -sibling_day})
    for n, day in enumerate(load):
        craft(ctx, ctx.cid(f"guid{n + 2:04d}"),
              {"type": 2, "queue": 2, "ivl": 20, "factor": 2500, "reps": 3, "daysOverdue": -day})
    # Last: a relearning target's `dueSecs` counts from now, and crafting the others takes a while.
    craft(ctx, cid, target)
    if filtered:
        did = col.decks.new_filtered("Cram")
        deck = col.decks.get(did)
        deck["terms"] = [[f"cid:{cid}", 10, 6]]
        deck["resched"] = True
        col.decks.save(deck)
        col.sched.rebuild_filtered_deck(did)
    if rollover is not None:
        col.set_config("rollover", rollover)
    # The balancer lives in the queue state: build the queues first, like the reviewer does.
    col.sched.get_queued_cards(fetch_limit=1)
    reps = col.get_card(cid).reps
    now = int(time.time())
    states = states_dict(ctx, cid)
    answer(ctx, cid, "good")
    after = card_state(ctx, cid, now)
    # Local weekday of today's study day (Mon=0), as the balancer sees it.
    weekday = time.localtime(now - col.get_config("rollover", 4) * 3600).tm_wday
    out = {
        "name": name,
        "input": {
            "cardId": cid,
            "card": target,
            "fuzzSeed": {"cardId": cid, "reps": reps},
            "loadDaysFromToday": list(load),
            "easyDays": easy_days,
            "siblingDueDaysFromToday": sibling_day,
            "filteredResched": filtered,
            "buryReviews": bury_reviews,
            "loadBalancer": balancer,
            "fsrsParams": FSRS_PARAMS if fsrs else [],
            "relearnSteps": [10.0] if relearn_steps is None else relearn_steps,
            "timeZone": os.environ.get("TZ", "UTC"),
            "utcOffsetMins": -time.localtime(now).tm_gmtoff // 60,
            "todayWeekday": weekday,
            "rollover": col.get_config("rollover", 4),
        },
        "output": {
            "states": states,
            "afterGood": after,
            "chosenDueDaysFromToday": after.get("dueDaysFromToday"),
        },
    }
    ctx.close()
    return out


def lb_scenarios_for_zone(tmp: str) -> list:
    zone = os.environ.get("TZ", "UTC")
    out = []
    # Good = 25 days unfuzzed; the fuzz range is about 22-28. Loads cover 20-30.
    spread5 = {21: 1, 22: 1, 24: 1, 26: 1, 28: 1}
    spike50 = {20: 3, 21: 3, 22: 3, 23: 3, 24: 4, 25: 20, 26: 3, 27: 3, 28: 3, 29: 3, 30: 2}
    if zone == "UTC":
        out.append(lb_run(tmp, "load_0"))
        out.append(lb_run(tmp, "load_5", load=lb_load(spread5)))
        out.append(lb_run(tmp, "load_50_spike_day25", load=lb_load(spike50)))
        out.append(lb_run(tmp, "sibling_on_day25", load=lb_load(spread5), sibling_day=25))
        # Good = ivl x ease: 36 x 2.5 = 90 and 36 x 2.528 = 91 days (unfuzzed).
        for factor, good in ((2500, 90), (2528, 91)):
            out.append(lb_run(tmp, f"good_{good}_days",
                              target={**LB_REVIEW, "ivl": 36, "factor": factor},
                              load=lb_load({84: 2, 88: 3, 90: 3, 91: 3, 94: 2, 97: 2})))
        out.append(lb_run(tmp, "filtered_resched", load=lb_load(spread5), filtered=True))
        # Two cards due on every candidate day, so no day has the full weight 1.0 (which ignores
        # the modifiers) and the seeds below land on different days with and without them.
        busy = lb_load({d: 2 for d in range(9, 40)})
        for reps in (6, 7):
            target = {**LB_REVIEW, "reps": reps}
            # Sibling days only count when the preset buries review siblings (answering/mod.rs:249-256).
            for bury in (False, True):
                out.append(lb_run(tmp, f"busy_sibling_on_day25/bury_{'on' if bury else 'off'}_reps{reps}",
                                  target=target, load=busy, sibling_day=25, bury_reviews=bury))
        for reps in (7, 10):
            target = {**LB_REVIEW, "reps": reps}
            # A card in a rescheduling filtered deck is balanced with its home preset (:243-262).
            out.append(lb_run(tmp, f"busy_filtered_resched/reps{reps}", target=target, load=busy, filtered=True))
            out.append(lb_run(tmp, f"busy_filtered_resched/easy_days_reps{reps}", target=target, load=busy,
                              filtered=True, easy_days=EASY_DAYS))
        # The card's own entry, due today, is a sibling day too when burying is on (`has_sibling`
        # looks only at the note, states/load_balancer.rs:88-90): intervals up to 4 days change.
        near = lb_load({d: 2 for d in range(1, 13)})
        for reps in LB_OWN_ENTRY_REPS:
            out.append(lb_run(tmp, f"busy_own_entry/bury_on_reps{reps}", target={**LB_REVIEW, "ivl": 2, "reps": reps},
                              load=near, bury_reviews=True))
        # 36 x 2.514 = 90.5 days is still balanced (`interval as usize > 90`, :220).
        far = lb_load({d: 2 + d % 3 for d in range(80, 99)})
        for reps in LB_90_REPS:
            out.append(lb_run(tmp, f"good_90.5_days/reps{reps}",
                              target={**LB_REVIEW, "ivl": 36, "factor": 2514, "reps": reps}, load=far))
        # FSRS leaving relearning: the interval is rounded, then fuzzed (states/relearning.rs:59,
        # 108, 159, 193). These stabilities give other fuzz ranges and other days unrounded.
        relearning = {"type": 3, "queue": 1, "ivl": 5, "factor": 2300, "lapses": 1, "left": 1, "dueSecs": 0}
        for balancer in (False, True):
            for stability, reps in ((3.6, 5), (5.4, 7), (12.45, 11), (28.65, 10)):
                target = {**relearning, "reps": reps, "memory": {"stability": stability, "difficulty": 6.0}}
                out.append(lb_run(tmp, f"fsrs_relearning/{'balanced' if balancer else 'plain'}_s{stability}",
                                  target=target, load=busy if balancer else (), balancer=balancer, fsrs=True))
        for reps in (5, 11):
            target = {**relearning, "reps": reps, "memory": {"stability": 60.0, "difficulty": 6.0}}
            out.append(lb_run(tmp, f"fsrs_relearning/no_steps_reps{reps}", target=target, balancer=False,
                              fsrs=True, relearn_steps=[]))
    tag = zone.replace("/", "_")
    out.append(lb_run(tmp, f"easy_days/{tag}", load=lb_load(spread5), easy_days=EASY_DAYS))
    # A late rollover moves the study day back a calendar day: another weekday.
    out.append(lb_run(tmp, f"easy_days/{tag}_rollover23", load=lb_load(spread5),
                      easy_days=EASY_DAYS, rollover=23))
    return out


def fuzz_on_child(flag: str, zone: str) -> list:
    """Runs this script's `flag` with fuzz on and `TZ` set (both are per-process settings)."""
    import subprocess

    env = {k: v for k, v in os.environ.items() if k != "ANKI_TEST_MODE"}
    env.update({"PARITY_FUZZ_ON": "1", "TZ": zone})
    # The child must import the same `anki` as this process: `-I` would drop a PYTHONPATH
    # (an unpacked 26.09.4) and could pick up another installed version.
    flags = ["-I"] if sys.flags.isolated else ["-P", "-s"]
    child = subprocess.run(
        [sys.executable, *flags, os.path.abspath(__file__), flag],
        env=env, capture_output=True, text=True, check=True,
    )
    return json.loads(child.stdout)


def scenario_load_balancer(tmp: str) -> list:
    """Parent: one fuzz-on child per time zone."""
    return [scenario for zone in LB_TIME_ZONES for scenario in fuzz_on_child("--lb-child", zone)]


KINDS.append(("load_balancer", scenario_load_balancer))


def lb_session(tmp: str, name: str, cards: list, *, load=(), easy_days=None, filtered=False,
               bury_reviews=False, balancer=True) -> dict:
    """A session with the balancer: `cards` (states plus the rating to give) answered from the
    head of the queue until none is left, so every answer's effect on the balancer reaches the
    next card (scheduler/answering/mod.rs:365-376, `LoadBalancer::add_card`). `filtered`: all of
    them in one rescheduling filtered deck. Records each answered card's queue and interval."""
    ctx = Ctx(tmp, "lbs_" + name.replace("/", "_"))
    col = ctx.col
    col._set_load_balancer_enabled(balancer)
    # A lapse to half the interval, so relearning cards have an interval worth balancing.
    changes = {"lapse__mult": 0.5}
    if easy_days is not None:
        changes["easyDaysPercentages"] = easy_days
    if bury_reviews:
        changes["rev__bury"] = True
    preset(ctx, "Default", "Session", **changes)
    for n in range(len(cards) + len(load)):
        ctx.add("Basic", [f"session{n}", "b"])
    ctx.renumber()
    ratings = {}
    for n, card in enumerate(cards):
        cid = ctx.cid(f"guid{n + 1:04d}")
        ratings[cid] = card["rating"]
        craft(ctx, cid, card)
    for n, day in enumerate(load):
        craft(ctx, ctx.cid(f"guid{len(cards) + n + 1:04d}"),
              {"type": 2, "queue": 2, "ivl": 20, "factor": 2500, "reps": 3, "daysOverdue": -day})
    if filtered:
        did = col.decks.new_filtered("Cram")
        deck = col.decks.get(did)
        deck["terms"] = [[f"cid:{','.join(map(str, ratings))}", 100, 5]]  # 5: by note id
        deck["resched"] = True
        col.decks.save(deck)
        col.sched.rebuild_filtered_deck(did)
    answered = []
    for _ in cards:
        cid = col.sched.get_queued_cards(fetch_limit=1).cards[0].card.id
        answer(ctx, cid, ratings[cid])
        after = col.get_card(cid)
        answered.append({"cardId": cid, "queue": after.queue, "ivl": after.ivl})
    now = int(time.time())
    out = {
        "name": name,
        "input": {
            "cards": cards,
            "loadDaysFromToday": list(load),
            "easyDays": easy_days,
            "filteredResched": filtered,
            "buryReviews": bury_reviews,
            "loadBalancer": balancer,
            "lapseMult": changes["lapse__mult"],
            "todayWeekday": time.localtime(now - 4 * 3600).tm_wday,
            "rollover": 4,
            "utcOffsetMins": 0,
        },
        "output": answered,
    }
    ctx.close()
    return out


def lb_session_scenarios(tmp: str) -> list:
    def cards(first_overdue: int, last_overdue: int, rating: str = "good", ivl: int = 10) -> list:
        """One card per overdue day: ties would be answered in an order that changes per run."""
        return [{**LB_REVIEW, "ivl": ivl, "daysOverdue": late, "rating": rating}
                for late in range(first_overdue, last_overdue - 1, -1)]

    overdue = cards(30, 1)
    out = [
        # No card of the preset is due outside the filtered deck, so it has no entry in the
        # balancer (`self.days_by_preset.get(&deckconfig_id)?`) and answers never add one
        # (`add_card` uses `get_mut`): plain fuzz for the whole session, Easy Days unused.
        lb_session(tmp, "filtered_whole_preset", overdue, filtered=True),
        lb_session(tmp, "filtered_whole_preset/easy_days", overdue, filtered=True, easy_days=EASY_DAYS),
        # One other card of the preset due on day 40: balanced, and each answer counts.
        lb_session(tmp, "filtered_other_card_due", overdue, filtered=True, load=[40]),
        # The same in a normal deck whose cards are all overdue.
        lb_session(tmp, "overdue_whole_preset", overdue),
        lb_session(tmp, "overdue_other_card_due", overdue, load=[40]),
        # Lapsed cards (interval 10, now about 5) are relearning, not in the review queue, so they
        # are not counted (answering/mod.rs:365); then cards with Good at 4 to 10 days.
        lb_session(tmp, "lapses_are_not_counted", cards(30, 21, "again") + cards(6, 1, ivl=1), load=[40]),
    ]
    return out


def scenario_load_balancer_session(tmp: str) -> list:
    return fuzz_on_child("--lb-session-child", "UTC")


KINDS.append(("load_balancer_session", scenario_load_balancer_session))


# ---------------------------------------------------------------------------------------------
# (12) learning session (LEARN-QUEUE-PARITY): the intraday learning queue under the wall clock.
#
# Anki keeps one `current_learning_cutoff` per built queue: set at build, moved to the time of
# every answer, and to the clock when all counts are zero (rslib/src/scheduler/queue/mod.rs:
# 189-195, 216-229; learning.rs:33-67, 107-150). Time passing alone does not move it, so the
# replay has to be given the same seconds. Determinism: the scenario is built first, against a
# planned whole second T0 in the near future; every operation then runs at T0 + k seconds
# (+0.05 s) and the scenario is run again from scratch if any operation finished in a different
# whole second. All dues are written as seconds from T0 and replayed with a fixed clock at T0 + k.
# Each scenario lasts at most a few seconds of wall time (cards sit just past the window edge
# instead of waiting minutes).

LS_LEARN = {"type": 1, "queue": 1, "left": 2, "reps": 1}


def ls_learn(due: int, reps: int = 1) -> dict:
    return {**LS_LEARN, "reps": reps, "dueSecs": due}


LS_NEW = {"type": 0, "queue": 0}

# Cutoff = build time T0, learn-ahead 1200 s. The answered card x (Again) falls due in 60 s; the
# next card y is `1200 + off` after T0. Nudge only if y.due + 1 < cutoff (learning.rs:117).
LS_SCENARIOS = [
    (
        f"nudge_next_due_cutoff_{name}",
        [("x", ls_learn(-30)), ("y", ls_learn(1200 + off))],
        [("fetch", 0), ("answer", 0, "x", "again"), ("fetch", 0)],
    )
    for name, off in (("minus2", -2), ("minus1", -1), ("at", 0), ("plus1", 1))
] + [
    # The requeue sees the cutoff as the previous answer left it (build time T0), not the answer
    # time T0+3: with a cutoff of T0 the nudge window ends at T0+1200, so y (T0+1200) is not
    # nudged behind (1200 + 1 < 1200 is false); a window moved to T0+3 would nudge.
    (
        "requeue_uses_the_cutoff_before_the_answer",
        [("x", ls_learn(-30)), ("y", ls_learn(1200))],
        [("fetch", 0), ("answer", 3, "x", "again"), ("fetch", 3)],
    ),
    # Counts and presentation hold still without an answer: l (T0+1202) is outside the window
    # (cutoff T0 + 1200) even at T0+3; the answer moves the cutoff to T0+3 (window T0+1203).
    (
        "window_is_anchored_at_the_last_answer",
        [("n", LS_NEW), ("l", ls_learn(1202))],
        [("fetch", 0), ("fetch", 3), ("answer", 3, "n", "easy"), ("fetch", 3)],
    ),
    # All counts zero: a fetch moves the cutoff to now (T0+3, window T0+1203: l1 in); then the
    # counts are not zero and the cutoff holds (T0+6 would reach l2 at T0+1204).
    (
        "all_zero_refreshes_the_cutoff_once",
        [("l1", ls_learn(1202)), ("l2", ls_learn(1204))],
        [("fetch", 0), ("fetch", 3), ("fetch", 6)],
    ),
    # A due learning card waits behind the main queue until an answer moves the cutoff.
    (
        "due_card_waits_for_the_next_answer",
        [("n", LS_NEW), ("l", ls_learn(2))],
        [("fetch", 0), ("fetch", 3), ("answer", 3, "n", "good"), ("fetch", 3)],
    ),
    # The window edge is inclusive at build (due <= cutoff + learn-ahead), and does not move.
    (
        "window_edge_is_inclusive",
        [("n", LS_NEW), ("l1", ls_learn(1200)), ("l2", ls_learn(1201))],
        [("fetch", 0), ("fetch", 3), ("answer", 3, "n", "easy"), ("fetch", 3)],
    ),
    # Requeue position is by (reps == 0, due): x (Good -> +600) goes between a (+100, reps 1) and
    # z (+10, reps 0).
    (
        "requeue_orders_by_reps_then_due",
        [("n", LS_NEW), ("x", ls_learn(-30)), ("a", ls_learn(100)), ("z", ls_learn(10, reps=0))],
        [("fetch", 0), ("answer", 0, "x", "good"), ("fetch", 0)],
    ),
    # "now" and "ahead" filter the whole queue: z (reps 0, due before the cutoff) sorts after a
    # (due after it) but is shown first.
    (
        "now_and_ahead_are_filters",
        [("n", LS_NEW), ("a", ls_learn(500)), ("z", ls_learn(-10, reps=0))],
        [("fetch", 0)],
    ),
    # A session: answer whatever is on top, fetch after each answer.
    (
        "session_follows_the_top_card",
        [("n1", LS_NEW), ("n2", LS_NEW), ("n3", LS_NEW), ("x", ls_learn(-30)), ("y", ls_learn(700)), ("w", ls_learn(1000))],
        [("fetch", 0)]
        + [
            step
            for rating in ("again", "again", "good", "again", "hard", "again", "good", "again", "good", "again", "easy", "good")
            for step in (("answer", 0, "top", rating), ("fetch", 0))
        ],
    ),
    # LEARN-FETCH-LIMIT: `intraday_learning_only` returns every "now" and "ahead" entry and no
    # main entry whatever the fetch limit (rslib/src/scheduler/queue/mod.rs:97-102); the
    # whole-queue path still takes `fetch_limit` (line 104). Ops are ("fetch", at, limit, only).
    (
        "intraday_only_ignores_fetch_limit",
        [
            ("n", LS_NEW),
            ("l1", ls_learn(-30)),
            ("l2", ls_learn(-20)),
            ("l3", ls_learn(-10)),
            ("a", ls_learn(500)),
            ("far", ls_learn(2000)),
        ],
        [("fetch", 0, 2, True), ("fetch", 0, 0, True), ("fetch", 0, 2, False)],
    ),
]


class _Retry(Exception):
    """An operation straddled a second boundary: run the scenario again."""


def _ls_wait_until(moment: float) -> None:
    delay = moment - time.time()
    if delay > 0:
        time.sleep(delay)


def _ls_fetch(ctx: Ctx, labels: dict, limit: int = 100, intraday_only: bool = False) -> dict:
    q = ctx.col.sched.get_queued_cards(fetch_limit=limit, intraday_learning_only=intraday_only)
    return {
        "op": "fetch",
        "order": [labels[c.card.id] for c in q.cards],
        "queues": [int(c.queue) for c in q.cards],
        "counts": {"new": q.new_count, "learning": q.learning_count, "review": q.review_count},
    }


def _ls_run(tmp: str, name: str, cards: list, ops: list, attempt: int) -> dict:
    ctx = Ctx(tmp, f"ls_{name}_{attempt}")
    try:
        for label, _ in cards:
            ctx.add("Basic", [label, "b"])
        ctx.renumber()
        ids = {label: ctx.cid(f"guid{i + 1:04d}") for i, (label, _) in enumerate(cards)}
        labels = {cid: label for label, cid in ids.items()}
        # The scenario starts at the next whole second after the (slow) setup.
        t0 = int(time.time()) + 2
        for label, st in cards:
            if st["queue"] != 0:
                c = ctx.col.get_card(ids[label])
                c.type, c.queue, c.left, c.reps = st["type"], st["queue"], st["left"], st["reps"]
                c.due = t0 + st["dueSecs"]
                ctx.col.update_card(c, skip_undo_entry=True)
        results = []
        last = None
        for op in ops:
            _ls_wait_until(t0 + op[1] + 0.05)
            if op[0] == "fetch":
                last = _ls_fetch(ctx, labels, *op[2:])
                results.append(last)
            else:
                _, at, label, rating = op
                if label == "top":
                    label = last["order"][0] if last and last["order"] else None
                if label is None:
                    results.append({"op": "answer", "card": None})
                else:
                    answer(ctx, ids[label], rating)
                    c = ctx.col.get_card(ids[label])
                    out = {"op": "answer", "card": label, "rating": rating, "queue": c.queue}
                    if c.queue == 1:
                        out["dueSecsFromT0"] = c.due - t0
                    results.append(out)
            if int(time.time()) != t0 + op[1]:
                raise _Retry
        return {"cards": [{"label": label, "id": ids[label], "card": st} for label, st in cards], "steps": results}
    finally:
        ctx.close()


def scenario_learning_session(tmp: str) -> list:
    out = []
    for name, cards, ops in LS_SCENARIOS:
        for attempt in range(30):
            try:
                result = _ls_run(tmp, name, cards, ops, attempt)
                break
            except _Retry:
                continue
        else:
            raise RuntimeError(f"learning_session/{name}: the clock kept crossing a second boundary")
        out.append(
            {
                "name": name,
                "input": {
                    "cards": result["cards"],
                    "ops": [list(op) for op in ops],
                    "learnAheadSecs": 1200,
                },
                "output": {"steps": result["steps"]},
            }
        )
    return out


KINDS.append(("learning_session", scenario_learning_session))


# Deck Options saves (OPTIONS-ONE-SAVE): name -> (steps of the deck's preset A, steps of preset B,
# what the one save does). Steps are (learning, relearning); `edit` gives a preset new steps, `delete`
# removes it, `add` makes "New" with these steps, `choose` is the preset the deck ends on, and
# `children` is "Save to All Subdecks".
DOS_SHORT = ([1.0, 10.0], [10.0])
DOS_DAY = ([1.0, 10.0, 1440.0], [5.0, 10.0])
DOS_LONG = ([1.0, 1440.0], [10.0, 1440.0])
DOS_SCENARIOS = {
    "edit_a": (DOS_SHORT, DOS_DAY, {"edit": {"A": DOS_DAY}, "choose": "A"}),
    "move_to_b": (DOS_SHORT, DOS_DAY, {"choose": "B"}),
    "edit_a_and_move_to_b": (DOS_DAY, DOS_DAY, {"edit": {"A": DOS_SHORT}, "choose": "B"}),
    "edit_both_and_move_to_b": (DOS_DAY, DOS_SHORT, {"edit": {"A": DOS_LONG, "B": DOS_DAY}, "choose": "B"}),
    "delete_a_and_choose_default": (DOS_DAY, DOS_SHORT, {"delete": ["A"], "choose": "Default"}),
    "delete_a_and_choose_b": (DOS_DAY, DOS_DAY, {"delete": ["A"], "choose": "B"}),
    "delete_a_edit_b_and_choose_b": (DOS_DAY, DOS_SHORT, {"delete": ["A"], "edit": {"B": DOS_LONG}, "choose": "B"}),
    "edit_a_and_move_to_a_new_one": (DOS_DAY, DOS_SHORT, {"edit": {"A": DOS_SHORT}, "add": DOS_DAY, "choose": "New"}),
    "edit_a_and_move_all_to_b": (DOS_DAY, DOS_DAY, {"edit": {"A": DOS_SHORT}, "choose": "B", "children": True}),
}
DOS_CARDS = [(ctype, left) for ctype in (1, 3) for left in (1, 2, 3, 1001)]


def scenario_deck_options_save(tmp: str) -> list:
    """Learning and relearning cards after one `update_deck_configs` call. Half the cards are in the
    saved deck, half in its subdeck, which uses preset A too."""
    from anki.deck_config_pb2 import UpdateDeckConfigsMode as Mode
    from anki.decks import UpdateDeckConfigs

    out = []
    for name, (steps_a, steps_b, save) in DOS_SCENARIOS.items():
        ctx = Ctx(tmp, f"dos_{name}")
        col = ctx.col
        for key, steps in (("B", steps_b), ("A", steps_a)):
            conf = preset(ctx, "Top", key, new__delays=steps[0], lapse__delays=steps[1])
        kid = col.decks.get(ctx.deck("Top::Kid"))
        kid["conf"] = conf["id"]
        col.decks.save(kid)
        for n in range(2 * len(DOS_CARDS)):
            ctx.add("Basic", [f"f{n}", "b"], deck="Top" if n < len(DOS_CARDS) else "Top::Kid")
        ctx.renumber()
        cids = col.db.list("select id from cards order by id")
        for cid, (ctype, left) in zip(cids, DOS_CARDS * 2):
            craft(ctx, cid, {"type": ctype, "queue": 1, "left": left, "reps": 2, "ivl": 1, "dueSecs": 0})
        due = col.db.list("select due from cards order by id")

        resp = col.decks.get_deck_configs_for_update(ctx.deck("Top"))
        by_name = {c.config.name: c.config for c in resp.all_config}
        if "add" in save:
            added = type(resp.defaults)()
            added.CopyFrom(resp.defaults)
            added.id, added.name = 0, "New"
            by_name["New"] = added
            save = {**save, "edit": {**save.get("edit", {}), "New": save["add"]}}
        for key, steps in save.get("edit", {}).items():
            by_name[key].config.learn_steps[:] = steps[0]
            by_name[key].config.relearn_steps[:] = steps[1]
        chosen = save["choose"]
        col.decks.update_deck_configs(UpdateDeckConfigs(
            target_deck_id=ctx.deck("Top"),
            # The chosen preset comes last, as Anki's screen sends them.
            configs=[by_name[k] for k in save.get("edit", {}) if k != chosen] + [by_name[chosen]],
            removed_config_ids=[by_name[k].id for k in save.get("delete", [])],
            mode=Mode.UPDATE_DECK_CONFIGS_MODE_APPLY_TO_CHILDREN if save.get("children")
            else Mode.UPDATE_DECK_CONFIGS_MODE_NORMAL,
            card_state_customizer="", limits=resp.current_deck.limits, new_cards_ignore_review_limit=False,
            fsrs=False, apply_all_parent_limits=False, fsrs_reschedule=False, fsrs_health_check=False))

        rows = col.db.all("select type, queue, left, due from cards order by id")
        cards = [{"type": t, "queue": q, "left": left, "dueKept": d == was}
                 for (t, q, left, d), was in zip(rows, due)]
        # Only the saved deck when the preset is deleted: where the other decks go is a known
        # difference (Anki: the chosen preset; Jade: Default, as its question says).
        half = len(DOS_CARDS)
        result = {"top": cards[:half]} if "delete" in save else {"top": cards[:half], "kid": cards[half:]}
        out.append({
            "name": name,
            "input": {"a": steps_a, "b": steps_b, "cards": DOS_CARDS, **DOS_SCENARIOS[name][2]},
            "output": result,
        })
        ctx.close()
    return out


KINDS.append(("deck_options_save", scenario_deck_options_save))


def write(out_dir: str, kind: str, scenarios: list) -> None:
    doc = {"kind": kind, "ankiVersion": anki_version, "generator": "tools/parity/generate.py", "scenarios": scenarios}
    with open(os.path.join(out_dir, f"{kind}.json"), "w", encoding="utf-8") as fh:
        json.dump(doc, fh, ensure_ascii=False, indent=1, sort_keys=True)
        fh.write("\n")


def main() -> None:
    if anki_version != PINNED:
        sys.exit(f"anki {anki_version} installed; fixtures must come from {PINNED} (pip install -r requirements.txt)")
    children = {"--lb-child": lb_scenarios_for_zone, "--lb-session-child": lb_session_scenarios}
    if len(sys.argv) == 2 and sys.argv[1] in children:
        assert "ANKI_TEST_MODE" not in os.environ, "load balancer scenarios need fuzz on"
        with tempfile.TemporaryDirectory() as tmp:
            print(json.dumps(children[sys.argv[1]](tmp)))
        return
    out_dir = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else "crates/testkit/fixtures/parity")
    only = set(sys.argv[2:])
    os.makedirs(out_dir, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        for kind, fn in KINDS:
            if not only or kind in only:
                write(out_dir, kind, fn(tmp))
                print(f"wrote {kind}.json")
        if "packages-noscheduling" in only:
            patch_noscheduling(tmp, out_dir)
            print("patched packages.json (outputNoScheduling)")
        if not only or "packages" in only:
            write(out_dir, "packages", scenario_packages(tmp, out_dir))
            print("wrote packages.json")


if __name__ == "__main__":
    main()
