# CI-SPEED-CORE report

Branch `agent/core-storage/CI-SPEED-CORE`. Plans: `plans/CI-SPEED-CORE.md`, `plans/HEAVY-CASES.md` (followed exactly).

## Summary
- Core integration tests are one binary, `crates/core/tests/it/` (`main.rs`, `heavy.rs`, `data_safety_fuzz.rs`, `data_safety_kill.rs`; moved with `git mv`). Binary id is now `athena-core::it`.
- `heavy.rs` is the canonical `ATHENA_HEAVY_CASES` helper (`scale_from(Option<&str>, full, floor)`, `scale`, `is_full`): unset = max(full/10, floor); `full`; positive N exact; 0 / empty / garbage / negative panic naming the variable; floor > full panics. Seven unit tests, run in `it` and in `src` (via the granted `lib.rs` line).
- Scaled loops (full / floor): inspect fuzz 400/20, import fuzz 150/10, inner-collection 120/10, CSV 300/20, parser 2000/100, insights map 20,000/2,000, deck tree 200,000/20,000, tree property 25/5 (two loops). Each prints the count it ran.
- `deck_tree_budget`'s 100 ms assertion runs only in release at full size (`is_full(200_000)`); all correctness assertions run at every size. The budget is never scaled.
- Kill worker: `WORKER` const became `fn worker()` built from `module_path!()` (crate segment stripped). New `data_safety_kill_really_kills_a_child_process`: an ack arrives, exit signal is SIGKILL, `/proc/<pid>` is gone (Linux only for the last check). Run red with a wrong name (`FAIL ... no ack: worker name "data_safety_kill::data_safety_kill_workerX" matched no test`), then green.
- Typo check: `ATHENA_HEAVY_CASES=bogus` makes `deck_tree_budget` fail with the clear message.

## G3 list (`cargo nextest list --workspace -E 'test(/data_safety/)' --message-format oneline --color never`)
Before (main 288978b): 48 entries. After: 49 (the new proof test). Entries 1-28 and 41-49 below are identical before and after. Before, entries 29-39 were the 11 old names `athena-core::data_safety_fuzz <test>` (5) and `athena-core::data_safety_kill <test>` (6, no proof test, same test names). The first "before" list I took raced with my file moves and was discarded; the real one was retaken on a clean detached checkout of 288978b.

After (49):
```
1-28  athena-core storage::data_safety::* (28 lib tests, unchanged)
29  athena-core::it data_safety_fuzz::data_safety_fuzz_csv_never_panics_and_valid_csv_still_imports
30  athena-core::it data_safety_fuzz::data_safety_fuzz_import_apkg_never_panics_and_rejects_atomically
31  athena-core::it data_safety_fuzz::data_safety_fuzz_import_apkg_with_corrupt_inner_collection
32  athena-core::it data_safety_fuzz::data_safety_fuzz_inspect_package_never_panics
33  athena-core::it data_safety_fuzz::data_safety_fuzz_template_search_and_cloze_parsers_never_panic
34  athena-core::it data_safety_kill::data_safety_abort_at_each_import_step_rolls_everything_back
35  athena-core::it data_safety_kill::data_safety_completed_import_needs_no_repair
36  athena-core::it data_safety_kill::data_safety_kill_during_add_note_keeps_every_acknowledged_note
37  athena-core::it data_safety_kill::data_safety_kill_during_answer_keeps_revlog_and_cards_consistent
38  athena-core::it data_safety_kill::data_safety_kill_during_import_is_all_or_nothing
39  athena-core::it data_safety_kill::data_safety_kill_really_kills_a_child_process   (NEW)
40  athena-core::it data_safety_kill::data_safety_kill_worker
41-47 athena-sync-server::data_safety_sync (7, unchanged)
48-49 athena-sync-types::data_safety_codec (2, unchanged)
```
(The raw before/after lists are in the agent scratchpad `g3_before.txt` / `g3_after.txt`; the numbering above is the `cat -n` of the after file, whose 28 lib names begin `athena-core storage::data_safety::`.)

`tools/gates/tests/junit_check.sh` mentions `athena-core::data_safety_kill` only in synthetic fixtures, so it is unaffected. `junit_check` pairs binary id and name from one run.

## Timings (`nice -n 19 cargo nextest run -p athena-core`)
Load average was 7-10 throughout (other agents building): UNDER LOAD; master re-times at merge.

| Run | Whole core suite | Slowest `it` tests |
|---|---|---|
| before (main), load ~8 | 41.2 s (979 tests) | fuzz import 20.2 s, inner 11.8 s, kill import 4.6 s, abort 3.2 s |
| after, reduced (default), load ~7 | 7.8 s (994 tests) | kill import 3.4 s, fuzz import 2.5 s, abort 1.9 s, add_note 1.2 s |
| after, `ATHENA_HEAVY_CASES=full`, load ~7.5 | 22.8 s | fuzz import 18.3 s, inner 11.1 s, kill import 4.0 s |
| `-E 'binary(it)'` alone, reduced, load ~9.5 | 4.5 s | fuzz import 4.4 s, kill import 4.3 s |
| `just check-fast` / quick gate G1 | 10.6 s / 10 s | |

Lib heavy tests (before -> reduced -> full): `deck_tree_budget` 1.63 -> 0.27 -> 1.49 s; `map_payload` 0.49 -> 0.06 -> 0.40 s; `property_tree_node...` 1.43 -> 0.29 -> 1.16 s.
One earlier reduced whole-suite run took 65 s (it tests 35-58 s) while the machine was at load ~9.7 and overlapping other builds. Re-runs gave 7.8 s and 10.6 s. Recorded as noise.

## Gates
`tools/gates/run.sh --level quick --paths crates/core`: G0 PASS (91 s), G1 PASS (994 tests), G8 PASS. `just check-fast` OK. Reduced and full runs are both 994/994 green.

## Decisions / notes
- Red-first: the kill proof test was run red (wrong name) then green. The pure helper unit tests were written together with the helper, not run red separately.
- `is_full` re-reads the env with floor 1, so it needs no floor argument and panics on a bad value like `scale`.
- Not touched: importer, `simulator_request_mapping_matches_anki`, loops outside the top 25.
- No CCR; no manifest, CI or contract change; src changes are only the granted `lib.rs` line and the three granted test files.
- A single WIP commit was made mid-work to switch to main for the baseline, then folded into the final commit.
