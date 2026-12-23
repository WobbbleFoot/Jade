"""FSRS history parity fixtures (PARITY-FSRS2): revlog -> memory state, reschedule on change,
optimizer training-set size and simulator defaults, all computed by Anki 26.09.4.

Reuses the helpers in generate.py (same directory). Run with a UTC timezone so the local-midnight
cutoff date is reproducible:

    TZ=UTC ANKI_TEST_MODE=1 python3 -I tools/parity/generate_fsrs_history.py <out_dir> [memory|derived|set_deck|reschedule|reschedule_fuzz|workload|training]

Revlog rows are written relative to the collection's next rollover (`day_cutoff`):
`id = (next_day_at - daysAgo * 86400 - offSecs) * 1000 + cardIndex`, so the Rust replay can
rebuild the same rows with its own clock. Output: `fsrs_memory.json`, `fsrs_derived.json`,
`fsrs_set_deck.json`, `fsrs_reschedule.json`,
`fsrs_reschedule_fuzz.json`, `fsrs_workload.json`, `fsrs_training.json`.

Every kind is unfuzzed (ANKI_TEST_MODE) except `reschedule_fuzz`: main() runs it in a child
process with PARITY_FUZZ_ON=1 and without ANKI_TEST_MODE, as generate.py does for its load
balancer kind (FSRS-RESCHED-SEED).
"""

import json
import os
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timedelta, timezone

if os.environ.get("PARITY_FUZZ_ON") == "1":
    os.environ.pop("ANKI_TEST_MODE", None)
else:
    os.environ.setdefault("ANKI_TEST_MODE", "1")
os.environ.setdefault("TZ", "UTC")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import generate as g  # noqa: E402
from anki.cards import FSRSMemoryState  # noqa: E402
from anki.decks import UpdateDeckConfigs  # noqa: E402
from anki import deck_config_pb2 as dc  # noqa: E402

DAY = 86_400
ROLLOVER_HOUR = 4  # Anki's default; the Rust test clock uses the same


def E(days_ago, off, ease, ivl, last=0, factor=2500, typ=1):
    """A revlog row: `ease` is the button (0 = manual/reset), `typ` 0 learn 1 review 2 relearn
    3 filtered 4 manual 5 rescheduled."""
    return {"daysAgo": days_ago, "offSecs": off, "ease": ease, "ivl": ivl, "lastIvl": last,
            "factor": factor, "type": typ}


def learn(d, off, ease, ivl, last=0, factor=0):
    return E(d, off, ease, ivl, last, factor, 0)


def review(d, ease, ivl, last=0, factor=2500, off=3600):
    return E(d, off, ease, ivl, last, factor, 1)


def relearn(d, off, ease, ivl, last=0, factor=2300):
    return E(d, off, ease, ivl, last, factor, 2)


def reset(d, off=3600):
    return E(d, off, 0, 0, 0, 0, 4)


def manual(d, off=3600, factor=2500):
    return E(d, off, 0, 0, 0, factor, 4)


def cram(d, off=3600, ease=3, factor=0):
    return E(d, off, ease, 1, 0, factor, 3)


def resched(d, off=3600):
    return E(d, off, 0, 20, 10, 222, 5)


BASIC = [learn(20, 80000, 3, -600), learn(20, 79000, 3, 1, -600, 2500), review(18, 3, 4, 1),
         review(10, 2, 8, 4), review(3, 4, 21, 8)]

# (name, card state, revlog entries, cutoffDaysAgo or None)
MEMORY = [
    ("complete_basic", {"type": 2, "ivl": 21, "factor": 2500}, BASIC, None),
    ("same_day_learning_steps",
     {"type": 2, "ivl": 3, "factor": 2500},
     [learn(9, 50000, 3, -60), learn(9, 51000, 3, -600, -60), learn(9, 53000, 2, 1, -600, 2500),
      review(8, 3, 3, 1), review(5, 3, 8, 3)], None),
    ("interday_learning",
     {"type": 2, "ivl": 4, "factor": 2500},
     [learn(12, 3600, 1, -600), learn(11, 3600, 3, -600), learn(9, 3600, 3, 1), review(6, 4, 4, 1)], None),
    ("lapse_and_relearn",
     {"type": 2, "ivl": 3, "factor": 2300},
     BASIC + [review(2, 1, -600, 21, 2300), relearn(2, 50000, 3, 3, -600, 2300)], None),
    ("reset_then_relearned",
     {"type": 2, "ivl": 4, "factor": 2500},
     BASIC + [reset(8), learn(7, 3600, 3, -600), learn(7, 4600, 3, 1, -600, 2500), review(4, 3, 4, 1)], None),
    ("reset_then_graded_without_learning",
     {"type": 2, "ivl": 6, "factor": 2500},
     BASIC + [reset(8), review(5, 3, 6, 0)], None),
    ("reset_then_two_reviews_no_learning",
     {"type": 2, "ivl": 12, "factor": 2200},
     BASIC + [reset(9), review(6, 2, 5, 0, 2100), review(3, 4, 12, 5, 2200)], None),
    ("reset_then_manual_then_review",
     {"type": 2, "ivl": 6, "factor": 2500},
     BASIC + [reset(9), manual(7, 3600, 2500), review(5, 3, 6, 0)], None),
    ("reset_last_new_card", {"type": 0, "ivl": 0, "factor": 0}, BASIC + [reset(3)], None),
    ("reset_last_review_card", {"type": 2, "ivl": 10, "factor": 2400}, BASIC + [reset(3)], None),
    ("cutoff_inside_history_incomplete",
     {"type": 2, "ivl": 21, "factor": 2500}, BASIC, 12),
    ("cutoff_before_learning_complete",
     {"type": 2, "ivl": 21, "factor": 2500}, BASIC, 40),
    ("cutoff_after_every_review",
     {"type": 2, "ivl": 21, "factor": 2500}, BASIC, 1),
    ("cutoff_on_last_review_day",
     {"type": 2, "ivl": 21, "factor": 2500}, BASIC, 4),
    ("cram_in_middle_ignored",
     {"type": 2, "ivl": 21, "factor": 2500},
     BASIC[:3] + [cram(14, 3600, 3, 0), cram(14, 4000, 1, 0)] + BASIC[3:], None),
    ("cram_last_ignored",
     {"type": 2, "ivl": 21, "factor": 2500}, BASIC + [cram(1, 3600, 3, 0)], None),
    ("filtered_rescheduling_review_kept",
     {"type": 2, "ivl": 21, "factor": 2500},
     BASIC[:3] + [E(14, 3600, 3, 9, 4, 2500, 3)] + BASIC[3:], None),
    ("sm2_start_review_only",
     {"type": 2, "ivl": 25, "factor": 2300},
     [review(30, 3, 10, 5, 2500), review(15, 3, 25, 10, 2300), review(5, 4, 60, 25, 2300)], None),
    ("sm2_start_hard_first_review",
     {"type": 2, "ivl": 12, "factor": 1900},
     [review(30, 2, 3, 1, 1900), review(20, 3, 12, 3, 1900)], None),
    ("sm2_start_first_ease_zero",
     {"type": 2, "ivl": 12, "factor": 2500},
     [E(30, 3600, 3, 7, 2, 0, 1), review(20, 3, 12, 7)], None),
    ("sm2_start_after_cutoff",
     {"type": 2, "ivl": 21, "factor": 2500}, BASIC, 15),
    ("manual_entries_skipped",
     {"type": 2, "ivl": 21, "factor": 2500},
     BASIC[:4] + [manual(8, 3600, 2500)] + BASIC[4:], None),
    ("rescheduled_entries_skipped",
     {"type": 2, "ivl": 21, "factor": 2500},
     BASIC[:4] + [resched(8)] + BASIC[4:], None),
    ("only_manual_entries", {"type": 2, "ivl": 15, "factor": 2200}, [manual(9), manual(4)], None),
    ("only_learning_same_day", {"type": 1, "ivl": 0, "factor": 0},
     [learn(1, 50000, 3, -60), learn(1, 51000, 3, -600, -60)], None),
    ("only_one_learning_step_card_review", {"type": 2, "ivl": 8, "factor": 2500},
     [learn(1, 50000, 3, -60)], None),
    ("new_card_with_complete_history", {"type": 0, "ivl": 0, "factor": 0}, BASIC, None),
    ("new_card_with_incomplete_history", {"type": 0, "ivl": 0, "factor": 0},
     [review(30, 3, 10, 5, 2500), review(15, 3, 25, 10, 2300)], None),
    ("no_revlog_review_card", {"type": 2, "ivl": 20, "factor": 2300}, [], None),
    ("no_revlog_review_card_factor_zero", {"type": 2, "ivl": 10, "factor": 0}, [], None),
    ("no_revlog_new_card", {"type": 0, "ivl": 0, "factor": 0}, [], None),
    ("no_revlog_learning_card", {"type": 1, "ivl": 0, "factor": 0}, [], None),
    ("no_revlog_relearning_card", {"type": 3, "ivl": 6, "factor": 2100}, [], None),
    ("easy_first_learn_then_again",
     {"type": 2, "ivl": 4, "factor": 2500},
     [learn(14, 3600, 4, 4, 0, 3000), review(10, 1, -600, 4, 2800), relearn(10, 5000, 3, 1, -600, 2800),
      review(8, 3, 3, 1, 2800)], None),
    # FSRS-MEMORY (append-only). A shortened history whose first review was written under FSRS:
    # its factor is the difficulty (100-1100), not an ease (memory_state.rs:552-555).
    ("fsrs_start_difficulty_4_6", {"type": 2, "ivl": 25, "factor": 2500},
     [review(30, 3, 10, 5, 500), review(15, 3, 25, 10, 510)], None),
    ("fsrs_start_one_review", {"type": 2, "ivl": 10, "factor": 2500}, [review(30, 3, 10, 5, 322)], None),
    ("fsrs_start_easiest", {"type": 2, "ivl": 25, "factor": 2500},
     [review(30, 4, 10, 5, 100), review(15, 3, 25, 10, 120)], None),
    ("fsrs_start_hardest", {"type": 2, "ivl": 25, "factor": 2500},
     [review(30, 2, 10, 5, 1100), review(15, 3, 25, 10, 1090)], None),
    ("sm2_start_just_above_fsrs_range", {"type": 2, "ivl": 25, "factor": 2500},
     [review(30, 3, 10, 5, 1101), review(15, 3, 25, 10, 1300)], None),
    ("fsrs_start_after_cutoff", {"type": 2, "ivl": 25, "factor": 2500},
     [learn(40, 3600, 3, 2, 0, 480), review(30, 3, 10, 5, 455), review(15, 3, 25, 10, 460)], 35),
    # One learning answer before the cutoff and nothing after it keeps its state; with any later
    # row the learning start is dropped (params.rs:457-465).
    ("cutoff_after_only_learning_answer", {"type": 2, "ivl": 8, "factor": 2500},
     [learn(20, 3600, 4, 8, 0, 550)], 10),
    ("cutoff_after_two_learning_answers", {"type": 1, "ivl": 0, "factor": 0},
     [learn(20, 50000, 3, -600), learn(20, 49000, 3, -600, -600)], 10),
    ("cutoff_after_learning_answer_then_cram", {"type": 2, "ivl": 8, "factor": 2500},
     [learn(20, 3600, 4, 8, 0, 550), cram(5)], 10),
    ("cutoff_after_learning_answer_then_manual", {"type": 2, "ivl": 8, "factor": 2500},
     [learn(20, 3600, 4, 8, 0, 550), manual(5)], 10),
]


def cutoff_date(next_day_at, k):
    """Local (UTC) date whose midnight lies k study days before today's: mirrors Rust."""
    ts = next_day_at - ROLLOVER_HOUR * 3600 - DAY * (k + 1)
    return datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%d")


def new_ctx(tmp, name, n_cards, **preset_changes):
    ctx = g.Ctx(tmp, name)
    cfg = g.use_fsrs(ctx, "Default", "fsrs")
    if preset_changes:
        g.preset(ctx, "Default", "fsrs", fsrsParams6=g.FSRS_PARAMS, desiredRetention=0.9, **preset_changes)
    for i in range(n_cards):
        ctx.add("Basic", [f"c{i}", "b"])
    ctx.renumber()
    return ctx, cfg


def insert_revlog(col, cid, idx, entries, next_day_at):
    for j, e in enumerate(entries):
        rid = (next_day_at - e["daysAgo"] * DAY - e["offSecs"]) * 1000 + idx * 10 + j
        col.db.execute("insert into revlog values (?,?,?,?,?,?,?,?,?)", rid, cid, -1, e["ease"], e["ivl"],
                       e["lastIvl"], e["factor"], 1000, e["type"])


def craft_card(col, cid, st, now):
    c = col.get_card(cid)
    c.type = st["type"]
    c.queue = st.get("queue", {0: 0, 1: 1, 2: 2, 3: 1}[st["type"]])
    c.ivl = st.get("ivl", 0)
    c.factor = st.get("factor", 0)
    c.reps = st.get("reps", 3)
    c.lapses = st.get("lapses", 0)
    c.left = st.get("left", 0)
    today = col.sched.today
    if "dueDays" in st:
        c.due = today + st["dueDays"]
    elif c.type == 2:
        c.due = today
    elif c.type in (1, 3):
        c.due = now + 600 if c.queue == 1 else today
    if st.get("lrtDaysAgo") is not None:
        c.last_review_time = now - st["lrtDaysAgo"] * DAY
    col.update_card(c, skip_undo_entry=True)


def scenario_memory(tmp):
    ctx, cfg = new_ctx(tmp, "mem", len(MEMORY))
    col = ctx.col
    nda = col.sched.day_cutoff
    now = int(time.time())
    out = []
    for idx, (name, st, entries, cutoff) in enumerate(MEMORY):
        cid = ctx.cid(f"guid{idx + 1:04d}")
        craft_card(col, cid, st, now)
        insert_revlog(col, cid, idx, entries, nda)
        cfg_now = col.decks.get_config(col.decks.get(1)["conf"])
        cfg_now["ignoreRevlogsBeforeDate"] = cutoff_date(nda, cutoff) if cutoff is not None else ""
        col.decks.update_config(cfg_now)
        resp = col._backend.compute_memory_state(cid)
        mem = None
        if resp.HasField("state"):
            mem = {"stability": resp.state.stability, "difficulty": resp.state.difficulty}
        out.append({
            "name": name,
            "input": {"card": st, "entries": entries, "cutoffDaysAgo": cutoff,
                      "cutoffDate": cutoff_date(nda, cutoff) if cutoff is not None else "",
                      "idx": idx, "fsrsParams": g.FSRS_PARAMS},
            "output": {"memory": mem, "desiredRetention": resp.desired_retention, "decay": resp.decay},
        })
    ctx.close()
    return out


# ---------------------------------------------------------------------------------------------
# answering a card with no stored state or no stored last review time (FSRS-MEMORY)

# (name, card state, revlog entries, cutoffDaysAgo or None, stored memory or None)
STORED = {"stability": 20.0, "difficulty": 5.0}
DERIVED = [
    # The last review is the last graded answer that isn't cram (time_of_last_review.sql).
    ("no_lrt", {"type": 2, "ivl": 21, "factor": 2500}, BASIC, None, STORED),
    ("no_lrt_cram_after", {"type": 2, "ivl": 21, "factor": 2500}, BASIC + [cram(0, 80000)], None, STORED),
    ("no_lrt_cram_after_no_state", {"type": 2, "ivl": 21, "factor": 2500}, BASIC + [cram(1)], None, None),
    ("no_lrt_filtered_rescheduling_after", {"type": 2, "ivl": 21, "factor": 2500},
     BASIC + [E(1, 3600, 3, 9, 4, 2500, 3)], None, STORED),
    ("no_lrt_manual_after", {"type": 2, "ivl": 21, "factor": 2500}, BASIC + [manual(1)], None, STORED),
    ("no_lrt_only_cram", {"type": 2, "ivl": 21, "factor": 2500}, [cram(1)], None, STORED),
    # No usable history: a card with no interval is a first review, else its ease and interval
    # give the state (memory_state.rs:409-430).
    ("learning_all_before_cutoff", {"type": 1, "ivl": 0, "factor": 0, "left": 1},
     [learn(20, 50000, 3, -600), learn(20, 49000, 3, -600, -600)], 10, None),
    ("learning_no_revlog", {"type": 1, "ivl": 0, "factor": 0, "left": 1}, [], None, None),
    ("relearning_all_before_cutoff", {"type": 3, "ivl": 6, "factor": 2100, "left": 1}, BASIC, 1, None),
    ("review_all_before_cutoff", {"type": 2, "ivl": 21, "factor": 2300}, BASIC, 1, None),
    ("one_learning_answer_before_cutoff", {"type": 2, "ivl": 8, "factor": 2500},
     [learn(20, 3600, 4, 8, 0, 550)], 10, None),
    ("fsrs_era_start", {"type": 2, "ivl": 25, "factor": 2500},
     [review(30, 3, 10, 5, 500), review(15, 3, 25, 10, 510)], None, None),
    # A new card is a first review whatever its history says: old versions wrote no row for a
    # reset (answering/mod.rs:490).
    ("new_with_complete_history", {"type": 0, "ivl": 0, "factor": 0}, BASIC, None, None),
    ("new_with_incomplete_history", {"type": 0, "ivl": 0, "factor": 0},
     [review(30, 3, 10, 5, 2500), review(15, 3, 25, 10, 2300)], None, None),
    # The last item is the preset's historical retention: outside 0.7-0.97 it reads as 0.9
    # (deckconfig/mod.rs:309-321).
    ("retention_1_no_revlog", {"type": 2, "ivl": 21, "factor": 2300}, [], None, None, 1.0),
    ("retention_1_incomplete_history", {"type": 2, "ivl": 25, "factor": 2300},
     [review(30, 3, 10, 5, 2500), review(15, 3, 25, 10, 2300)], None, None, 1.0),
    ("retention_1_5", {"type": 2, "ivl": 21, "factor": 2300}, [], None, None, 1.5),
    ("retention_0", {"type": 2, "ivl": 21, "factor": 2300}, [], None, None, 0.0),
    ("retention_0_98", {"type": 2, "ivl": 21, "factor": 2300}, [], None, None, 0.98),
    ("retention_0_97", {"type": 2, "ivl": 21, "factor": 2300}, [], None, None, 0.97),
    ("retention_0_7", {"type": 2, "ivl": 21, "factor": 2300}, [], None, None, 0.7),
    ("retention_0_69", {"type": 2, "ivl": 21, "factor": 2300}, [], None, None, 0.69),
]


def scenario_derived(tmp):
    ctx, cfg = new_ctx(tmp, "derived", len(DERIVED))
    col = ctx.col
    nda = col.sched.day_cutoff
    now = int(time.time())
    out = []
    for idx, (name, st, entries, cutoff, stored, *retention) in enumerate(DERIVED):
        cid = ctx.cid(f"guid{idx + 1:04d}")
        craft_card(col, cid, st, now)
        if stored:
            c = col.get_card(cid)
            c.memory_state = FSRSMemoryState(**stored)
            col.update_card(c, skip_undo_entry=True)
        insert_revlog(col, cid, idx, entries, nda)
        cfg_now = col.decks.get_config(col.decks.get(1)["conf"])
        cfg_now["ignoreRevlogsBeforeDate"] = cutoff_date(nda, cutoff) if cutoff is not None else ""
        cfg_now["sm2Retention"] = retention[0] if retention else 0.9
        col.decks.update_config(cfg_now)
        states = col._backend.get_scheduling_states(cid)
        memory = {}
        for button in ("again", "hard", "good", "easy"):
            normal = getattr(states, button).normal
            state = getattr(normal, normal.WhichOneof("kind"))
            m = (state.learning if normal.WhichOneof("kind") == "relearning" else state).memory_state
            memory[button] = {"stability": m.stability, "difficulty": m.difficulty}
        out.append({"name": name,
                    "input": {"card": st, "entries": entries, "cutoffDaysAgo": cutoff, "stored": stored,
                              "idx": idx, "fsrsParams": g.FSRS_PARAMS,
                              **({"historicalRetention": retention[0]} if retention else {})},
                    "output": {"memory": memory}})
    ctx.close()
    return out


# ---------------------------------------------------------------------------------------------
# moving cards to another deck (card/mod.rs:370-424, FSRS-MEMORY)

OTHER_PARAMS = [round(w * k, 4) for w, k in zip(g.FSRS_PARAMS, [1.4, 1.2, 1.3, 0.9, 0.95, 1.1, 1.05] + [1.0] * 14)]
OTHER_PARAMS[20] = 0.2
STALE = {"s": 99.0, "d": 9.0, "dr": 0.8, "decay": 0.3}
# (name, card state, revlog entries). Every card starts with the STALE values stored.
MOVED = [
    ("learning_last_step", {"type": 1, "ivl": 0, "left": 1}, [learn(0, 50000, 3, -600)]),
    ("learning_first_step", {"type": 1, "ivl": 0, "left": 2}, [learn(0, 50000, 1, -60)]),
    ("learning_left_with_today", {"type": 1, "ivl": 0, "left": 2002}, [learn(0, 50000, 1, -60)]),
    ("learning_last_step_with_today", {"type": 1, "ivl": 0, "left": 1001}, [learn(0, 50000, 3, -600)]),
    ("learning_more_left_than_steps", {"type": 1, "ivl": 0, "left": 5}, [learn(0, 50000, 1, -60)]),
    ("relearning", {"type": 3, "ivl": 6, "factor": 2300, "left": 1}, BASIC + [review(0, 1, -600, 21, 700)]),
    ("review", {"type": 2, "ivl": 21, "factor": 2500, "left": 1}, BASIC),
    ("review_no_revlog", {"type": 2, "ivl": 21, "factor": 2500}, []),
    ("review_only_manual", {"type": 2, "ivl": 15, "factor": 2200}, [manual(9)]),
    ("new_with_history", {"type": 0, "ivl": 0}, BASIC + [reset(2)]),
    ("review_in_filtered_deck", {"type": 2, "ivl": 21, "factor": 2500, "filtered": True}, BASIC),
]
# (name, target preset changes or None for the same preset). Source: steps 1m 10m, relearning 10m.
TARGETS = [
    ("same_preset", None),
    ("longer_steps_other_params", {"new__delays": [1.0, 10.0, 1440.0], "lapse__delays": [10.0, 30.0],
                                   "fsrsParams6": OTHER_PARAMS, "desiredRetention": 0.85}),
    ("shorter_steps", {"new__delays": [15.0], "lapse__delays": []}),
    ("other_steps", {"new__delays": [5.0, 6.0, 20.0, 30.0], "lapse__delays": [1.0, 2.0]}),
]


def scenario_set_deck(tmp, name, changes, fsrs=True):
    ctx, cfg = new_ctx(tmp, f"move_{name}_{fsrs}", len(MOVED), new__delays=[1.0, 10.0], lapse__delays=[10.0])
    col = ctx.col
    target = ctx.deck("Target")
    if changes is None:
        d = col.decks.get(target)
        d["conf"] = col.decks.get(1)["conf"]
        col.decks.save(d)
    else:
        g.preset(ctx, "Target", "target", **{"fsrsParams6": g.FSRS_PARAMS, "desiredRetention": 0.9, **changes})
    nda = col.sched.day_cutoff
    now = int(time.time())
    cids = []
    for idx, (_, st, entries) in enumerate(MOVED):
        cid = ctx.cid(f"guid{idx + 1:04d}")
        craft_card(col, cid, st, now)
        insert_revlog(col, cid, idx, entries, nda)
        cids.append(cid)
    for cid, (_, st, _entries) in zip(cids, MOVED):
        if st.get("filtered"):
            did = col.decks.new_filtered("Filtered")
            deck = col.decks.get(did)
            deck["terms"] = [[f"cid:{cid}", 100, 0]]
            deck["resched"] = True
            col.decks.save(deck)
            col.sched.rebuild_filtered_deck(did)
    if not fsrs:
        col.set_config("fsrs", False)
    for cid in cids:
        col.db.execute("update cards set data=? where id=?", json.dumps(STALE), cid)
    moved = col.set_deck(cids, target).count
    after = []
    for cid in cids:
        did, odid, left, queue, data = col.db.first("select did, odid, left, queue, data from cards where id=?", cid)
        data = json.loads(data or "{}")
        after.append({"inTarget": did == target, "odid": odid, "left": left, "queue": queue,
                      **{k: data.get(k) for k in ("s", "d", "dr", "decay")}})
    ctx.close()
    preset = {"learnSteps": [1.0, 10.0], "relearnSteps": [10.0], "fsrsParams": g.FSRS_PARAMS, "retention": 0.9}
    if changes:
        preset = {"learnSteps": changes["new__delays"], "relearnSteps": changes["lapse__delays"],
                  "fsrsParams": changes.get("fsrsParams6", g.FSRS_PARAMS),
                  "retention": changes.get("desiredRetention", 0.9)}
    return {"name": name if fsrs else f"{name}_fsrs_off",
            "input": {"fsrs": fsrs, "samePreset": changes is None, "target": preset, "stale": STALE,
                      "cards": [{"name": n, "card": st, "entries": e} for n, st, e in MOVED]},
            "output": {"moved": moved, "after": after}}


# ---------------------------------------------------------------------------------------------
# reschedule on change

def hist_to(last_days_ago):
    """Learn (two steps) then one graded review `last_days_ago` days before today."""
    n = last_days_ago
    return [learn(n + 3, 80000, 3, -600), learn(n + 3, 79000, 3, 1, -600, 2500), review(n, 3, 4, 1)]


RESCHEDULE = [
    # (name, card state, entries)
    ("review_queue", {"type": 2, "ivl": 20, "dueDays": 3, "lrtDaysAgo": 17}, hist_to(18)),
    ("review_overdue_by_far", {"type": 2, "ivl": 20, "dueDays": -80, "lrtDaysAgo": 100}, hist_to(100)),
    ("review_no_lrt", {"type": 2, "ivl": 20, "dueDays": -30}, hist_to(18)),
    ("review_lrt_disagrees_with_revlog", {"type": 2, "ivl": 20, "dueDays": 3, "lrtDaysAgo": 60}, hist_to(18)),
    ("suspended_review", {"type": 2, "queue": -1, "ivl": 20, "dueDays": 3, "lrtDaysAgo": 17}, hist_to(18)),
    ("buried_manual_review", {"type": 2, "queue": -3, "ivl": 20, "dueDays": 3, "lrtDaysAgo": 17}, hist_to(18)),
    ("buried_sibling_review", {"type": 2, "queue": -2, "ivl": 20, "dueDays": 3, "lrtDaysAgo": 17}, hist_to(18)),
    ("relearning_intraday", {"type": 3, "queue": 1, "ivl": 20, "left": 1001, "lrtDaysAgo": 17}, hist_to(18)),
    ("relearning_interday", {"type": 3, "queue": 3, "ivl": 20, "dueDays": 1, "left": 1001, "lrtDaysAgo": 17}, hist_to(18)),
    ("relearning_suspended", {"type": 3, "queue": -1, "ivl": 20, "left": 1001, "lrtDaysAgo": 17}, hist_to(18)),
    ("learning_intraday", {"type": 1, "queue": 1, "ivl": 0, "left": 1001, "lrtDaysAgo": 17}, hist_to(18)),
    ("learning_interday", {"type": 1, "queue": 3, "ivl": 0, "dueDays": 1, "left": 1001, "lrtDaysAgo": 17}, hist_to(18)),
    ("new_with_history", {"type": 0, "queue": 0, "ivl": 0}, hist_to(18)),
    ("review_without_revlog", {"type": 2, "ivl": 20, "dueDays": 3, "lrtDaysAgo": 17}, []),
    ("review_incomplete_history_sm2_start", {"type": 2, "ivl": 20, "dueDays": 3, "lrtDaysAgo": 17},
     [review(40, 3, 10, 5, 2500), review(18, 3, 20, 10, 2500)]),
    ("last_entry_cram", {"type": 2, "ivl": 20, "dueDays": 3, "lrtDaysAgo": 17},
     hist_to(18) + [cram(6, 3600, 3, 0)]),
    ("last_entry_manual_set_due", {"type": 2, "ivl": 20, "dueDays": 3, "lrtDaysAgo": 17},
     hist_to(18) + [manual(6, 3600, 2500)]),
    ("last_entry_rescheduled", {"type": 2, "ivl": 20, "dueDays": 3, "lrtDaysAgo": 17},
     hist_to(18) + [resched(6)]),
    ("last_entry_filtered_rescheduling", {"type": 2, "ivl": 20, "dueDays": 3, "lrtDaysAgo": 17},
     hist_to(18) + [E(6, 3600, 3, 9, 4, 2500, 3)]),
    ("two_reviews", {"type": 2, "ivl": 20, "dueDays": 3, "lrtDaysAgo": 5},
     hist_to(18) + [review(5, 4, 30, 4)]),
    ("same_day_last_review", {"type": 2, "ivl": 20, "dueDays": 3, "lrtDaysAgo": 0},
     hist_to(18) + [review(0, 3, 30, 4, 2500, off=1000)]),
    ("filtered_deck_review", {"type": 2, "ivl": 20, "dueDays": 3, "filtered": True,
                              "lrtDaysAgo": 17}, hist_to(18)),
    # FSRS-MIN-FUZZ (append-only: earlier cards keep their indices). Same memory as
    # review_queue (ideal 46 days at DR 0.8), but the last review's lastIvl is 47: Anki keeps the
    # previous interval as the fuzz minimum (memory_state.rs:197-230), so the card gets 47, not 46.
    ("review_previous_interval_above_ideal", {"type": 2, "ivl": 48, "dueDays": 30, "lrtDaysAgo": 17},
     hist_to(18)[:2] + [review(18, 3, 48, 47)]),
    # FSRS-RESCHED-SEED (append-only). A reset after the last review, then a set-due-date row:
    # the card has no FSRS item and get_last_revlog_info clears its last review
    # (memory_state.rs:488-499, params.rs:427-443), so it is not rescheduled.
    ("reset_after_last_review_then_set_due", {"type": 2, "ivl": 20, "dueDays": 3, "lrtDaysAgo": 17},
     hist_to(18) + [reset(10), manual(5, 3600, 2500)]),
]


# FSRS-RESCHED-LOADBAL-b: the `lb_on` scenario's extra cards, after RESCHEDULE (so its cards
# keep their indices). Most RESCHEDULE cards were last reviewed 18 days ago with ideal 46 at DR
# 0.8: fuzz range 42..=50, due 24..=32 days from today. Those days get uneven crowds of review
# cards with no revlog (counted by the balancer, never rescheduled), so the cards spread over
# them one after another (each sees the previous cards' new dues). A card last reviewed 45 days
# ago is overdue inside its range (candidates 45..=50, due 0..=5 days from today; day 0 weighs
# the backlog plus the cards reviewed today), next to backlog and near-day crowds.
LB_CROWD = {24: 4, 25: 0, 26: 3, 27: 5, 28: 1, 29: 0, 30: 2, 31: 6, 32: 3,
            -2: 3, 1: 2, 2: 4, 3: 0, 4: 3, 5: 1}
LB_EXTRA = [("review_overdue_inside_range", {"type": 2, "ivl": 20, "dueDays": -25, "lrtDaysAgo": 44},
             hist_to(45))] + [
    (f"crowd_{day}_{i}", {"type": 2, "ivl": 10, "dueDays": day}, [])
    for day, n in LB_CROWD.items() for i in range(n)]


def scenario_reschedule(tmp, name, preset_changes, new_retention, ctx_kwargs=None, extra_input=None,
                        card_list=None, load_balancer=False):
    """`extra_input` (fuzz kind only) is recorded in the scenario's input, so older fixtures keep
    their exact shape. `card_list` defaults to RESCHEDULE; `load_balancer` turns Anki's on."""
    card_list = RESCHEDULE if card_list is None else card_list
    ctx, cfg = new_ctx(tmp, name, len(card_list), **(ctx_kwargs or {}))
    col = ctx.col
    if load_balancer:
        col._set_load_balancer_enabled(True)
    nda = col.sched.day_cutoff
    now = int(time.time())
    today = col.sched.today
    cards = []
    for idx, (cname, st, entries) in enumerate(card_list):
        cid = ctx.cid(f"guid{idx + 1:04d}")
        craft_card(col, cid, st, now)
        insert_revlog(col, cid, idx, entries, nda)
        cards.append(cid)
    for idx, (cname, st, entries) in enumerate(card_list):
        if st.get("filtered"):
            did = col.decks.new_filtered("Filtered")
            deck = col.decks.get(did)
            deck["terms"] = [[f"cid:{cards[idx]}", 100, 0]]
            deck["resched"] = True
            col.decks.save(deck)
            col.sched.rebuild_filtered_deck(did)

    def snap(cid):
        c = col.get_card(cid)
        d = {"type": c.type, "queue": c.queue, "ivl": c.ivl, "factor": c.factor}
        d.update(g.relative_due("due", c.due, c.type, today, now))
        if c.odue:
            d.update(g.relative_due("odue", c.odue, c.type, today, now))
        d["hasMemory"] = c.memory_state is not None
        return d

    before = [snap(c) for c in cards]
    pre_ids = set(col.db.list("select id from revlog"))
    resp = col.decks.get_deck_configs_for_update(1)
    conf = [a for a in resp.all_config if a.config.id == col.decks.get(1)["conf"]][0].config
    for key, value in preset_changes.items():
        setattr(conf.config, key, value)
    req = UpdateDeckConfigs(
        target_deck_id=1, configs=[conf], removed_config_ids=[],
        mode=dc.UpdateDeckConfigsMode.UPDATE_DECK_CONFIGS_MODE_NORMAL, card_state_customizer="",
        limits=resp.current_deck.limits, new_cards_ignore_review_limit=False, fsrs=True,
        apply_all_parent_limits=False, fsrs_reschedule=True, fsrs_health_check=False)
    col.decks.update_deck_configs(req)
    new_rows = col.db.all("select cid, ease, ivl, lastIvl, factor, time, type, id from revlog "
                          "where type=5 order by cid, id")
    new_rows = [r for r in new_rows if r[7] not in pre_ids]
    after = []
    for cid, b in zip(cards, before):
        a = snap(cid)
        a["memoryAfter"] = None
        c = col.get_card(cid)
        if c.memory_state:
            a["memoryAfter"] = {"stability": c.memory_state.stability, "difficulty": c.memory_state.difficulty}
        after.append(a)
    result = {
        "name": name,
        "input": {"cards": [{"name": n, "card": st, "entries": e, "idx": i}
                            for i, (n, st, e) in enumerate(card_list)],
                  "preset": preset_changes, "newRetention": new_retention, "fsrsParams": g.FSRS_PARAMS,
                  "ctx": ctx_kwargs or {}, **(extra_input or {})},
        "output": {"before": before, "after": after,
                   "newRevlog": [dict(zip(("cid", "ease", "ivl", "lastIvl", "factor", "time", "type"), r[:7]))
                                 for r in new_rows]},
    }
    ctx.close()
    return result


# ---------------------------------------------------------------------------------------------
# optimizer training set (search scope)


TRAIN_CUTOFFS = (None, 40, 12, 4)


def scenario_training(tmp):
    """`compute_fsrs_params(search, ignore_revlogs_before_ms)`: how many FSRS items the training
    set holds for each card, with and without a cutoff. Search scope: the request carries the
    cutoff and relearning-step count (not a preset)."""
    cards = [m for m in MEMORY if m[2]]
    ctx, cfg = new_ctx(tmp, "train", len(cards))
    col = ctx.col
    nda = col.sched.day_cutoff
    now = int(time.time())
    out = []
    for idx, (name, st, entries, _cutoff) in enumerate(cards):
        cid = ctx.cid(f"guid{idx + 1:04d}")
        craft_card(col, cid, st, now)
        insert_revlog(col, cid, idx, entries, nda)
    for idx, (name, st, entries, _cutoff) in enumerate(cards):
        cid = ctx.cid(f"guid{idx + 1:04d}")
        counts = {}
        for k in TRAIN_CUTOFFS:
            ms = 0
            if k is not None:
                midnight = datetime.strptime(cutoff_date(nda, k), "%Y-%m-%d").replace(tzinfo=timezone.utc)
                ms = int(midnight.timestamp()) * 1000
            r = col._backend.compute_fsrs_params(search=f"cid:{cid}", current_params=[],
                                                 ignore_revlogs_before_ms=ms, num_of_relearning_steps=1,
                                                 health_check=False)
            counts["none" if k is None else str(k)] = r.fsrs_items
        out.append({"name": name, "input": {"card": st, "entries": entries, "idx": idx},
                    "output": {"itemsByCutoffDaysAgo": counts}})
    total = {}
    for k in (None, 12):
        ms = 0
        if k is not None:
            ms = int(datetime.strptime(cutoff_date(nda, k), "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp()) * 1000
        r = col._backend.compute_fsrs_params(search="", current_params=[], ignore_revlogs_before_ms=ms,
                                             num_of_relearning_steps=1, health_check=False)
        total["none" if k is None else str(k)] = r.fsrs_items
    ctx.close()
    return {"cards": out, "wholeCollectionItems": total}


# ---------------------------------------------------------------------------------------------
# simulator

WORKLOADS = [
    ("defaults", {}),
    ("ignore_review_limit", {"new_cards_ignore_review_limit": True}),
    ("small_limits_no_steps", {"max_interval": 100, "new_limit": 5, "review_limit": 30,
                               "learning_step_count": 1, "relearning_step_count": 0, "deck_size": 150,
                               "days_to_simulate": 120}),
    ("default_params", {"params": []}),
    # The review limit binds: new cards are limited by what is left of it unless ignored.
    ("tight_review_limit", {"review_limit": 15, "new_limit": 20, "days_to_simulate": 200}),
    ("tight_review_limit_ignored", {"review_limit": 15, "new_limit": 20, "days_to_simulate": 200,
                                    "new_cards_ignore_review_limit": True}),
]


def scenario_workload(tmp):
    from anki import scheduler_pb2 as s

    ctx, cfg = new_ctx(tmp, "sim", 1)
    col = ctx.col
    out = []
    for name, kw in WORKLOADS:
        base = dict(params=g.FSRS_PARAMS, desired_retention=0.9, deck_size=200, days_to_simulate=365,
                    new_limit=20, review_limit=200, max_interval=36500, search="",
                    new_cards_ignore_review_limit=False, historical_retention=0.9,
                    learning_step_count=2, relearning_step_count=1, easy_days_percentages=[1.0] * 7)
        base.update(kw)
        r = col._backend.simulate_fsrs_workload(s.SimulateFsrsReviewRequest(**base))
        out.append({"name": name, "input": {k: (list(v) if k in ("params", "easy_days_percentages") else v)
                                            for k, v in base.items()},
                    "output": {"cost": {str(k): v for k, v in r.cost.items()},
                               "memorized": {str(k): v for k, v in r.memorized.items()},
                               "reviewCount": {str(k): v for k, v in r.review_count.items()}}})
    ctx.close()
    return out


def reschedule_fuzz_scenarios(tmp):
    """Child (fuzz on): reschedule seeds. `lb_off`: g.Ctx turns the load balancer off, so only
    the seed `card_id + reps - 1` decides the fuzz (answering/mod.rs:672-682). `lb_on`: the
    reschedule load balancer (fsrs/rescheduler.rs) over crowded days (FSRS-RESCHED-LOADBAL-b)."""
    assert "ANKI_TEST_MODE" not in os.environ, "reschedule_fuzz needs fuzz on"
    return [scenario_reschedule(tmp, "lb_off", {"desired_retention": 0.8}, 0.8,
                                extra_input={"fuzz": True, "loadBalancer": False}),
            scenario_reschedule(tmp, "lb_on", {"desired_retention": 0.8}, 0.8,
                                extra_input={"fuzz": True, "loadBalancer": True},
                                card_list=RESCHEDULE + LB_EXTRA, load_balancer=True)]


def scenario_reschedule_fuzz():
    """Parent: run the fuzz-on scenarios in a child process (fuzz is a per-process setting)."""
    env = {k: v for k, v in os.environ.items() if k != "ANKI_TEST_MODE"}
    env["PARITY_FUZZ_ON"] = "1"
    child = subprocess.run([sys.executable, "-I", os.path.abspath(__file__), "--fuzz-child"],
                           env=env, capture_output=True, text=True, check=True)
    return json.loads(child.stdout)


def write(out_dir, kind, payload):
    doc = {"kind": kind, "ankiVersion": g.anki_version, "generator": "tools/parity/generate_fsrs_history.py",
           **payload}
    with open(os.path.join(out_dir, f"{kind}.json"), "w", encoding="utf-8") as fh:
        json.dump(doc, fh, ensure_ascii=False, indent=1, sort_keys=True)
        fh.write("\n")
    print(f"wrote {kind}.json", flush=True)


def main():
    if sys.argv[1:] == ["--fuzz-child"]:
        with tempfile.TemporaryDirectory() as tmp:
            print(json.dumps(reschedule_fuzz_scenarios(tmp)))
        return
    out_dir = os.path.abspath(sys.argv[1])
    only = set(sys.argv[2:])
    os.makedirs(out_dir, exist_ok=True)
    if g.anki_version.replace(".0", ".") != g.PINNED.replace(".0", "."):
        sys.exit(f"anki {g.anki_version} installed; need {g.PINNED}")
    with tempfile.TemporaryDirectory() as tmp:
        if not only or "memory" in only:
            write(out_dir, "fsrs_memory", {"scenarios": scenario_memory(tmp)})
        if not only or "derived" in only:
            write(out_dir, "fsrs_derived", {"scenarios": scenario_derived(tmp)})
        if not only or "set_deck" in only:
            write(out_dir, "fsrs_set_deck", {"scenarios": [
                *(scenario_set_deck(tmp, name, changes) for name, changes in TARGETS),
                scenario_set_deck(tmp, *TARGETS[1], fsrs=False)]})
        if not only or "reschedule" in only:
            write(out_dir, "fsrs_reschedule", {"scenarios": [
                scenario_reschedule(tmp, "retention_0_8", {"desired_retention": 0.8}, 0.8),
                scenario_reschedule(tmp, "retention_0_8_max_ivl_30", {"desired_retention": 0.8}, 0.8,
                                    {"rev__maxIvl": 30}),
                scenario_reschedule(tmp, "nothing_changed", {}, 0.9)]})
        if not only or "reschedule_fuzz" in only:
            write(out_dir, "fsrs_reschedule_fuzz", {"scenarios": scenario_reschedule_fuzz()})
        if not only or "workload" in only:
            write(out_dir, "fsrs_workload", {"scenarios": scenario_workload(tmp)})
        if not only or "training" in only:  # slow: ~2 s per optimizer call
            write(out_dir, "fsrs_training", scenario_training(tmp))


if __name__ == "__main__":
    main()
