"""FSRS parity round 3 (PARITY-FSRS3): optimizer parameters, evaluate with a cutoff override and
simulator request mapping (easy days, suspend-after-lapse, review orders), all from Anki 26.09.4.

Reuses generate.py / generate_fsrs_history.py (same directory). Run under UTC:

    TZ=UTC ANKI_TEST_MODE=1 python3 -I tools/parity/generate_fsrs_parity3.py <out_dir> [optimizer|simulate]

Output: `fsrs_optimizer.json` (compute_fsrs_params + legacy evaluate, with histories as data) and
`fsrs_simulate.json` (simulate_fsrs_workload for the new request fields).
"""

import json
import os
import random
import sys
import tempfile
from datetime import datetime, timezone

os.environ.setdefault("ANKI_TEST_MODE", "1")
os.environ.setdefault("TZ", "UTC")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import generate as g  # noqa: E402
import generate_fsrs_history as h  # noqa: E402

DAY = 86_400


def synth_history(rng, start_days_ago):
    """Learn (one step -> graduate) then reviews with a recall-like rating mix."""
    day = start_days_ago
    rows = [h.learn(day, 3600, 3, -600), h.learn(day, 4600, 3, 1, -600, 2500)]
    ivl = 1
    day -= 1
    while day > 0:
        if day < 0:
            break
        r = rng.random()
        rating = 1 if r < 0.12 else 2 if r < 0.25 else 4 if r > 0.9 else 3
        new_ivl = -600 if rating == 1 else max(1, int(ivl * (1.2 if rating == 2 else 2.2 if rating == 3 else 3.4)))
        rows.append(h.review(day, rating, new_ivl, ivl))
        if rating == 1:
            rows.append(h.relearn(day, 5000, 3, 1, -600))
            ivl = 1
        else:
            ivl = new_ivl
        day -= max(1, ivl + rng.choice((0, 0, 1, 3)))
    return rows


def insert_rows(col, cid, idx, entries, next_day_at):
    """Like h.insert_revlog but with `idx * 1000 + j` ms offsets (long histories)."""
    for j, e in enumerate(entries):
        rid = (next_day_at - e["daysAgo"] * DAY - e["offSecs"]) * 1000 + idx * 1000 + j
        col.db.execute("insert into revlog values (?,?,?,?,?,?,?,?,?)", rid, cid, -1, e["ease"], e["ivl"],
                       e["lastIvl"], e["factor"], 1000, e["type"])


def histories(n, seed):
    rng = random.Random(seed)
    return [synth_history(rng, rng.randint(150, 400)) for _ in range(n)]


def ms_for(nda, k):
    if k is None:
        return 0, ""
    date = h.cutoff_date(nda, k)
    ts = int(datetime.strptime(date, "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp()) * 1000
    return ts, date


OPT_CASES = [
    # name, number of cards, seed, cutoff (days ago), relearning steps
    ("plain", 50, 1, None, 1),
    ("cutoff_250", 50, 1, 250, 1),
    ("no_relearning_steps", 50, 2, None, 0),
    ("two_relearning_steps", 50, 2, None, 2),
    ("larger_set", 150, 5, None, 1),
    ("too_little_data", 2, 3, None, 1),
]


def scenario_optimizer(tmp):
    out = []
    for name, n, seed, cutoff, relearn_steps in OPT_CASES:
        hist = histories(n, seed)
        ctx, _ = h.new_ctx(tmp, f"opt{name}", n)
        col = ctx.col
        nda = col.sched.day_cutoff
        for idx, entries in enumerate(hist):
            cid = ctx.cid(f"guid{idx + 1:04d}")
            h.craft_card(col, cid, {"type": 2, "ivl": 20, "factor": 2500}, 0)
            insert_rows(col, cid, idx, entries, nda)
        ms, date = ms_for(nda, cutoff)
        r = col._backend.compute_fsrs_params(search="", current_params=[], ignore_revlogs_before_ms=ms,
                                             num_of_relearning_steps=relearn_steps, health_check=False)
        entry = {"name": name, "input": {"histories": hist, "cutoffDaysAgo": cutoff, "cutoffDate": date,
                                         "relearnSteps": relearn_steps},
                 "output": {"params": list(r.params), "fsrsItems": r.fsrs_items}}
        # legacy evaluate with the FSRS defaults and with the freshly trained params
        ev = {}
        for label, params in (("trained", list(r.params)), ("preset", g.FSRS_PARAMS)):
            if not params:
                continue
            for ecut in (None, 250):
                ems, _ = ms_for(nda, ecut)
                try:
                    e = col._backend.evaluate_params_legacy(params=params, search="",
                                                            ignore_revlogs_before_ms=ems)
                    ev[f"{label}_{ecut}"] = {"logLoss": e.log_loss, "rmseBins": e.rmse_bins}
                except Exception as exc:  # not enough data
                    ev[f"{label}_{ecut}"] = {"error": str(exc)}
        entry["output"]["evaluateLegacy"] = ev
        entry["input"]["evaluateParams"] = {"preset": g.FSRS_PARAMS}
        out.append(entry)
        ctx.close()
    return {"scenarios": out}


# ---------------------------------------------------------------------------------------------
# simulator

EASY_DAYS = [0.0, 1.0, 1.0, 1.0, 1.0, 1.0, 0.5]  # Sunday off, Saturday half (Anki: Sun..Sat order)
SIMS = [
    ("baseline", {}),
    ("easy_days", {"easy_days_percentages": EASY_DAYS}),
    ("easy_days_strict", {"easy_days_percentages": [1.0, 1.0, 1.0, 1.0, 1.0, 0.0, 0.0]}),
    ("suspend_after_1_lapse", {"suspend_after_lapse_count": 1}),
    ("suspend_after_3_lapses", {"suspend_after_lapse_count": 3}),
]
for order in (3, 4, 5, 6, 7, 11, 12, 8, 9, 10, 0):
    SIMS.append((f"order_{order}_tight", {"review_order": order, "review_limit": 15, "new_limit": 20,
                                         "days_to_simulate": 200}))


def scenario_simulate(tmp):
    from anki import scheduler_pb2 as s

    ctx, _ = h.new_ctx(tmp, "sim3", 1)
    col = ctx.col
    out = []
    for name, kw in SIMS:
        base = dict(params=g.FSRS_PARAMS, desired_retention=0.9, deck_size=200, days_to_simulate=365,
                    new_limit=20, review_limit=200, max_interval=36500, search="",
                    new_cards_ignore_review_limit=False, historical_retention=0.9,
                    learning_step_count=2, relearning_step_count=1, easy_days_percentages=[1.0] * 7
                    )
        base.update(kw)
        r = col._backend.simulate_fsrs_workload(s.SimulateFsrsReviewRequest(**base))
        daily = col._backend.simulate_fsrs_review(s.SimulateFsrsReviewRequest(**base))
        out.append({"name": name,
                    "input": {k: (list(v) if k in ("params", "easy_days_percentages") else v)
                              for k, v in base.items()},
                    "output": {"cost": {str(k): v for k, v in r.cost.items()},
                               "memorized": {str(k): v for k, v in r.memorized.items()},
                               "reviewCount": {str(k): v for k, v in r.review_count.items()},
                               "dailyReviews": list(daily.daily_review_count),
                               "dailyNew": list(daily.daily_new_count)}})
    ctx.close()
    return {"scenarios": out}


def main():
    out_dir = os.path.abspath(sys.argv[1])
    only = set(sys.argv[2:])
    os.makedirs(out_dir, exist_ok=True)
    if g.anki_version.replace(".0", ".") != g.PINNED.replace(".0", "."):
        sys.exit(f"anki {g.anki_version} installed; need {g.PINNED}")
    with tempfile.TemporaryDirectory() as tmp:
        if not only or "optimizer" in only:
            h.write(out_dir, "fsrs_optimizer", scenario_optimizer(tmp))
        if not only or "simulate" in only:
            h.write(out_dir, "fsrs_simulate", scenario_simulate(tmp))


if __name__ == "__main__":
    main()
