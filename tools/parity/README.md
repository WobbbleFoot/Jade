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

The script refuses to run against any other `anki` version. To check reproducibility, generate
into a second directory and diff:
`generate.py target/parity-run2 && diff -r -x packages crates/testkit/fixtures/parity target/parity-run2`
(the binary packages embed timestamps and differ byte-wise; `packages.json` does not).

## File format

Each `<kind>.json` is `{kind, ankiVersion, generator, scenarios: [{name, input, output}]}`.

| File | What Anki computed |
|---|---|
| `next_states.json` | `SchedulingStates` (again/hard/good/easy) for 9 crafted card states x 5 presets (3 SM-2, 2 FSRS) |
| `answer_sequences.json` | card after every answer + revlog rows, with explicit elapsed days/secs between answers (SM-2 and FSRS) |
| `queue_order.json` | `get_queued_cards` order and counts for each gather/sort/mix/review-order option |
| `deck_counts.json` | `deck_due_tree` with parent/child limits |
| `renders.json` | question/answer HTML for basic, reversed, cloze (incl. nested), filters, conditionals, type-in |
| `search.json` | first scenario is the corpus; then query -> sorted card and note ids (or error kind) |
| `cardgen.json` | generated ords and due positions, edit-time generation, `nextPos` (OPEN_QUESTIONS Q15, P02.05) |
| `manual_ops.json` | set due date, forget, suspend/bury/unbury, reposition (P03.08) |
| `filtered_custom_study.json` | filtered build/empty, empty-search save error, new filtered defaults, custom study (P12.01) |
| `packages.json` + `packages/*` | `.apkg` latest / legacy / no-scheduling and `.colpkg` latest / legacy, with the source collection as `expected` (P08.01/P08.02) |

## Determinism rules

- Every scenario uses a fresh collection. Notes get GUIDs `guid0001..`; note ids are renumbered
  to `1001..` and card ids to `nid*100 + ord`. Fuzz is seeded by card id + reps, so fixed ids
  make fuzzed intervals reproducible. `ANKI_TEST_MODE=1` is set as ARCHITECTURE asks, but the
  26.09.4 backend does not appear to read it (no such string in `_rsbridge.so`), so **fuzz is on**
  in these fixtures; replay must use the same seeding, or FuzzMode::Off where fuzz cannot apply.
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
