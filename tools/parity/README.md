# Parity fixture generator (P05.06a)

`generate.py` drives the official `anki` Python package (which embeds Anki's Rust backend) and
writes JSON fixtures to `crates/testkit/fixtures/parity/`. Fixtures are committed, so CI and the
Rust replay (P05.06b, `just parity`) never need Python. ARCHITECTURE §8.3.

## Regenerate

```sh
python3 -m venv tools/parity/.venv          # Python 3.11+
tools/parity/.venv/bin/pip install -r tools/parity/requirements.txt   # anki==26.09.4
ANKI_TEST_MODE=1 tools/parity/.venv/bin/python -I tools/parity/generate.py crates/testkit/fixtures/parity
# one kind only:   ... generate.py crates/testkit/fixtures/parity search renders
```

An unpacked 26.09.4 works too, without a venv: run the script with a Python whose `PYTHONPATH`
points at it (`python3 -P -s`, not `-I`, which would drop the path). The load balancer's child
processes keep the parent's flags and check the version themselves.

The script refuses to run against any other `anki` version. To check reproducibility, generate
into a second directory and diff:
`generate.py target/parity-run2 && diff -r -x packages crates/testkit/fixtures/parity target/parity-run2`
(the binary packages embed timestamps and differ byte-wise; `packages.json` does not).

## File format

Each `<kind>.json` is `{kind, ankiVersion, generator, scenarios: [{name, input, output}]}`.

| File | What Anki computed |
|---|---|
| `next_states.json` | `SchedulingStates` (again/hard/good/easy) for 11 crafted card states x 5 presets (3 SM-2, 2 FSRS); the two `*_answered_in_future` states have negative elapsed time, where Anki's `elapsedSecs` wraps and Jade clamps (A-Q22, ANKI_ANALYSIS §18.1); plus short-term scheduling without steps, relearning cards included, for parameter sets with w17 and w18 positive, w17 = 0 and w18 = 0 |
| `answer_sequences.json` | card after every answer + revlog rows, with explicit elapsed days/secs between answers (SM-2 and FSRS) |
| `queue_order.json` | `get_queued_cards` order and counts for each gather/sort/mix/review-order option |
| `deck_counts.json` | `deck_due_tree` with parent/child limits |
| `renders.json` | question/answer HTML for basic, reversed, cloze (incl. nested), filters, conditionals, type-in |
| `search.json` | first scenario is the corpus; then query -> sorted card and note ids (or error kind) |
| `cardgen.json` | generated ords and due positions, edit-time generation, `nextPos` (OPEN_QUESTIONS Q15, P02.05) |
| `manual_ops.json` | set due date, forget, suspend/bury/unbury, reposition (P03.08); set due date with FSRS on (new, learning, review with and without a memory state, and with a stored last review time) and off with a stored state, the revlog rows and the Good answer after it (SCHED-ANSWER) |
| `answer_effects.json` | what an answer changes besides its card (SCHED-ANSWER): the sibling queues for each answered queue x bury option, the deck's "studied today" counters, and the deck tree's limits before and after an answer |
| `filtered_custom_study.json` | filtered build/empty, empty-search save error, new filtered defaults, custom study limit bump and cram, every custom study request kind (terms, order, reschedule), limit bump on a three-level tree (P12.01, P15.07). All 16 scenarios are replayed |
| `load_balancer.json` | **fuzz on** (the balancer chooses within the fuzz range): next states and the card after Good for a review card (ivl 10, ease 2.5) with 0 / 5 / 50 same-preset cards due across its fuzz days (one spike day), Easy Days `[1,1,1,1,1,0.5,0]` on several weekdays (time zones `Etc/GMT+11`, `UTC`, `Etc/GMT-13`, each also with rollover 23), a sibling due on a candidate day, Good of 90 and 91 days, and a rescheduling filtered deck. `busy_*` have two cards due on every candidate day (an empty day ignores the modifiers), on seeds where Anki picks another day: a sibling with Bury review siblings on and off, the card's own entry with it on (`busy_own_entry`), a filtered deck with and without Easy Days. `good_90.5_days/*`: the 90-day limit is on whole days. `fsrs_relearning/*` leave relearning under FSRS, with and without the balancer, on stabilities and seeds where fuzzing the unrounded interval gives another day (SCHED-ANSWER). Inputs record each card's fuzz seed (`cardId` + `reps`), the time zone, UTC offset, rollover and today's weekday (P04.05) |
| `load_balancer_session.json` | **fuzz on**, whole sessions: every card answered from the head of the queue, with each one's queue and interval, so what an answer does to the balancer reaches the next card. A filtered deck holding every card of its preset, with and without Easy Days, and a normal deck whose cards are all overdue (both plain fuzz throughout); the same two with one other card of the preset due (balanced); lapses, which are not counted (SCHED-ANSWER). Every card is overdue by another number of days, because ties are answered in an order that changes per run |
| `learning_session.json` | the intraday learning queue under the wall clock (LEARN-QUEUE-PARITY): 13 scenarios of `fetch` / `answer` operations at `T0 + k` seconds. The learning cutoff set at build and moved by answers (not by time): the nudge bound at `cutoff - 2 .. cutoff + 1`, the requeue seeing the cutoff before the answer, counts and presentation anchored at the last answer, the all-zero refresh, the window edge, requeue order by `(reps == 0, due)`, "now" and "ahead" as filters, a 12-answer session, and `intraday_learning_only` ignoring `fetch_limit` (LEARN-FETCH-LIMIT; fetch ops may carry a limit and the flag). Each step records the fetched order (labels), Anki queue numbers and counts, or the answered card's queue and due relative to `T0`. All 13 are replayed (`queues.rs::learning_session`) |
| `deck_options_save.json` | learning and relearning cards (four counts of steps left each) after one Save of Deck Options (`update_deck_configs`, OPTIONS-ONE-SAVE): the deck's preset edited, another chosen, both, deleted with Default or a third chosen, a new one made in the same save, and Save to All Subdecks. With a deleted preset only the saved deck is recorded |
| `packages.json` + `packages/*` | `.apkg` latest / legacy / no-scheduling and `.colpkg` latest / legacy, with the source collection as `expected` (P08.01/P08.02) |

## Determinism rules

- Every scenario uses a fresh collection. Notes get GUIDs `guid0001..`; note ids are renumbered
  to `1001..` and card ids to `nid*100 + ord`. Fuzz is seeded by card id + reps, so fixed ids
  make the fixtures reproducible. `ANKI_TEST_MODE=1` **disables fuzz** in the 26.09.4 backend:
  every intraday due in `answer_sequences.json` is exactly the step length (600 s / 330 s), and
  replaying with fuzz on diverges at the first learning step while `FuzzMode::Off` matches every
  row (found by the scheduler in P04.02). So the fixtures are **unfuzzed** and the Rust replay
  (P05.06b) runs with `FuzzMode::Off`. (An earlier version of this README wrongly said fuzz was
  on.)
- Exception: `load_balancer` and `load_balancer_session` run in child processes **without** `ANKI_TEST_MODE` (fuzz on, seeded
  by card id + reps) and with `TZ` set per scenario group. Their outputs depend on today's weekday
  and the time of day, so a regeneration on another day can legitimately differ; the replay
  reads the recorded weekday / offset / rollover and must set its clock to match.
- Exception: `learning_session` depends on whole wall-clock seconds (Anki's learning cutoff is
  the real time of the build and of each answer). The generator builds each scenario against a
  planned second `T0` a couple of seconds ahead, runs every operation at `T0 + k + 0.05 s`, and runs
  the scenario again from scratch when any operation ended in another whole second. All dues are
  written as seconds from `T0` and replayed on a fixed clock at `T0 + k`, so the fixture is
  byte-identical between runs (checked twice). A scenario takes at most ~6 s of wall time, so cards
  sit one or two seconds past the window edge instead of waiting minutes.
- Wall-clock values are relative: `*DaysFromToday` (day number minus `sched.today`),
  `*SecsFromNow` (epoch secs minus the operation time), `*Raw` (new positions / negative
  filtered-deck positions). Time passing is simulated by moving `due` and revlog ids back.
- Load balancer is off.
- Omitted because Anki seeds them with the day/clock (unstable across runs): random gather/review
  orders, filtered order "random", review order "relative overdueness", ranged `set_due_date`.

## Private APIs used (no public equivalent in 26.09.4)

- `col._backend.get_scheduling_states` (what Anki's own reviewer calls)
- `col._set_load_balancer_enabled`
- raw SQL via `col.db` to renumber note/card ids
