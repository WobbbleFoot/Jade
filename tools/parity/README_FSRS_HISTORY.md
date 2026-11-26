# FSRS history fixtures (PARITY-FSRS2)

`generate_fsrs_history.py` is a second generator (same pinned package, reuses `generate.py`'s helpers) for
revlog-driven FSRS behaviour. Run it under a UTC timezone: `TZ=UTC ANKI_TEST_MODE=1 python3 -I
tools/parity/generate_fsrs_history.py <out_dir> [memory|reschedule|workload|training]`.

| File | What Anki computed |
|---|---|
| `fsrs_memory.json` | `compute_memory_state(card)` for crafted revlogs (reset, cutoff, cram, manual/rescheduled rows, SM-2 start, no history) |
| `fsrs_reschedule.json` | card fields, memory state and kind-5 revlog rows after `update_deck_configs(fsrs_reschedule=True)` for ~22 card situations |
| `fsrs_training.json` | `compute_fsrs_params(...).fsrs_items` per history and cutoff (about 2 s per optimizer call: run `training` alone) |
| `fsrs_workload.json` | `simulate_fsrs_workload` for several request settings |

Revlog rows are written relative to the next rollover (`daysAgo`/`offSecs`), so the Rust replay rebuilds them
from its own clock. The scheduler copies the files into `crates/core/src/scheduler/fsrs/testdata/` (not the testkit dir: gate G2 wants a testkit replay summary for every file there).

## Round 3 (PARITY-FSRS3): `generate_fsrs_parity3.py`

`TZ=UTC ANKI_TEST_MODE=1 python3 -I tools/parity/generate_fsrs_parity3.py <out_dir> [optimizer|simulate]`

| File | What Anki computed |
|---|---|
| `fsrs_optimizer.json` | `compute_fsrs_params` parameters for synthetic histories (stored as data; revlog ids use a 1000 ms per-card stride), and `evaluate_params_legacy` with and without a cutoff |
| `fsrs_simulate.json` | `simulate_fsrs_workload` / `simulate_fsrs_review` for easy days, `suspend_after_lapse_count` and every review order |
