# CI-SPEED-CORE — approved plan (core-storage a07937e8436b89062 phase 1; master PLAN-OK 2026-11-29)

## Files
- `git mv` `crates/core/tests/data_safety_fuzz.rs` and `data_safety_kill.rs` into `crates/core/tests/it/`.
- New `crates/core/tests/it/main.rs` (`mod heavy; mod data_safety_fuzz; mod data_safety_kill;`) and `it/heavy.rs`: the canonical helper, per `plans/HEAVY-CASES.md`.
- **GRANTED:**
  - `crates/core/src/lib.rs`: exactly one line, `#[cfg(test)] #[path = "../tests/it/heavy.rs"] mod heavy_cases;`.
  - Test-only files: `scheduler/queue/counts_tests.rs` (deck_tree_budget, 200k), `stats/insights_core_tests.rs:343` (20k), `stats/insights_tests.rs` (property, 25 seeds).

## Kill worker
- `WORKER` becomes `fn worker() -> String`, built from `module_path!()` with the crate prefix stripped plus `::data_safety_kill_worker`. It is used at both `--exact` call sites.
- New `data_safety_kill_really_kills_a_child_process`:
  - at least one ack arrives (so `--exact` matched one test);
  - the exit signal is SIGKILL;
  - the child pid is gone afterwards.
  It is red with a wrong WORKER.

## Loops

| Loop | Full count | Reduced default | Floor |
|---|---|---|---|
| inspect fuzz | 400 each | 40 | 20 |
| import fuzz | 150 each | 15 | 10 |
| inner-collection | 120 | 12 | 10 |
| CSV | 300 | 30 | 20 |
| parser | 2000 | 200 | 100 |
| insights map payload | 20,000 | 2,000 | 2,000 |
| deck tree budget | 200,000 | 20,000 | 20,000 |
| tree property | 25 seeds | 5 | 5 |

**Master change:** `deck_tree_budget`'s 100 ms timing assertion runs only at full size. There is no linear scaling. Every correctness assertion still runs at every size (see `HEAVY-CASES.md`).

## G3
`test(/data_safety/)` still matches through the test names. The count goes 48 → 49, the new proof test. Record both lists. Binary ids change to `athena-core::it`. `junit_check` pairs the binary id and the name from the same run, so this is fine; re-check by grep in the build.

## Not touched
The importer (PERF-IMPORT-GUID), `simulator_request_mapping_matches_anki` (confirm it's a fixture), and loops outside the top 25.

## Proof
- Red-first helper tests and the kill proof test.
- The G3 list before and after.
- nextest times for the core binaries before and after, once reduced and once with `ATHENA_HEAVY_CASES=full` (all green).

Size: about 250 lines plus renames. Quick gate on core.
