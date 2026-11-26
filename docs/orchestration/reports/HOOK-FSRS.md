# Report HOOK-FSRS — FSRS recompute hooks
**Agent:** core-storage · **Branch:** agent/core-storage/HOOK-FSRS · **Base:** agent/scheduler/P04.02 @ ad269fb
**Status:** DONE, but one test outside my paths needs a one-line update (see Requests)

## Summary
- `Collection::set_bool` (config/mod.rs): when the key is `BoolKey::Fsrs` and the stored value actually changed, it calls `recompute_memory_states(FsrsScope::Search(""), JobContext::none())` after the config write.
- `update_deck_config_inner` (deckconfig/update.rs): when `fsrs_params_4/5/6`, `desired_retention` or `historical_retention` changed (checked by `fsrs_inputs_changed`), it calls `recompute_memory_states(FsrsScope::Preset(id), JobContext::none())` after the write.
- Both calls run inside the existing op. `transact` nests (`transact_nested`), so the card rows go into the same SQLite transaction and the same undo entry (`UpdateConfig` / `UpdateDeckConfig`). One undo restores the config or preset and the memory states together.
- `set_bool` has no job parameter, and I kept the contract signature unchanged. The hooks therefore pass `JobContext::none()`, which means no progress reporting or cancellation.
- Done when:
  - Turning FSRS on fills stability/difficulty and turning it off clears them: ✔
  - A parameter change recomputes only that preset: ✔
  - Undo restores both: ✔
  - Evidence: the tests listed below.
- Quick gates (whole workspace):
  - fmt: PASS
  - clippy (`--all-targets -D warnings`): PASS
  - nextest: 655 of 656 pass. The one failure is `scheduler::fsrs::memory_state::tests::recompute_memory_states_for_preset`. My hook causes it, and the fix is in that test (see Requests).
  - Logs: `target/hook-fsrs-test.log`, `target/hook-fsrs-clippy.log`, `target/hook-fsrs-fmt.log`.

## Tests added (crates/core/src/deckconfig/fsrs_hook_tests.rs)
| Test | What it proves | Doc § |
|---|---|---|
| toggling_fsrs_fills_and_clears_memory_states_and_undoes | Turning FSRS on fills the states and turning it off clears them; each undo restores the config and the card states; redo works | ANALYSIS §8.3 |
| setting_fsrs_to_same_value_does_not_recompute | Setting the same value doesn't touch any card | — |
| param_change_recomputes_that_preset_only_and_undoes | A desired_retention change fills states only for cards in that preset; undo restores them | ANALYSIS §8.3 |
| param_change_uses_the_new_params | historical_retention and fsrs_params_6 changes both trigger a recompute | ANALYSIS §8.3 |
| non_fsrs_change_does_not_recompute | Changes to other options don't touch cards | — |

## Decisions & assumptions
1. A recompute only runs when the value really changed: the `put_config_json_if_changed` result for the toggle, or a field-by-field comparison for presets.
2. The hooks don't report progress (`JobContext::none()`) because the public signatures take no job. A later CCR could add a job parameter.

## Requests to master
- Cross-path test edit, owned by scheduler: `crates/core/src/scheduler/fsrs/memory_state/tests.rs`, test `recompute_memory_states_for_preset`.
  - Cause: `set_bool(Fsrs, false)` now clears the memory states itself, so the explicit recompute after it writes 0 cards instead of 1.
  - Proposed change: assert `stored(&col, review.id).data.memory_state() == None` right after `set_bool(false)`, and change the next `assert_eq!(out.output, 1)` to `0`.
  - The behaviour under test stays the same; only the expected count changes because the hook already did the work.
- Dependencies / CCRs: none.

## Risks noticed
- Turning FSRS on now recomputes every card synchronously inside the config op. On a large collection that call will be slow and can't be cancelled.

## Revision 1
Owner answers applied: A-Q10, A-P16.01.
- Merged main (notes conflict resolved, both sides kept).
- `stats::tests::card_stats_new_learning_and_fsrs`: `set_bool(Fsrs, true)` moved before the card-data write, assertions unchanged, comment cites HOOK-FSRS (granted).
- New test `enabling_fsrs_overwrites_a_stale_stored_state` in `deckconfig/fsrs_hook_tests.rs`.
- `cargo nextest run -p athena-core`: 670/671 pass. Failure: `stats::tests::fsrs_histograms_replace_ease` (stats/tests.rs:269-284), same cause (data written, then FSRS enabled). It is outside the "this one test only" grant, so I did not edit it. Needed fix: the same reorder (enable FSRS before the UPDATE). Master must grant it or apply it.
- Full quick gate script not run because core nextest is not green.

### Revision 1, update
- Reordered `fsrs_histograms_replace_ease` as approved (enable FSRS first, then write data). It still fails at stats/tests.rs:282: the difficulty histogram is [12, 50, 66] instead of [50].
- Cause: the fixture has other deck cards with revlog. Enabling FSRS now gives them states too, so they land in the histograms. This is not an ordering problem, and the `[bucket(50.0, 1)]` assertion cannot hold without changing the fixture or the assertion. I stopped there because the owner's approval was "assertions unchanged".
- Needed from queues-search or owner: either restrict the query to card `f.a` (for example `graphs("cid:...")` or a narrower search), or change the expected histograms. The same likely applies to the stability and retrievability assertions.
- Quick gate script not run: core nextest is not green.

### Revision 1, final
- `fsrs_histograms_replace_ease` now calls `graphs(&format!("cid:{}", f.a.0), 0)` with the owner-approved comment. All expected values are unchanged and it passes (difficulty, stability and retrievability).
- `cargo nextest run -p athena-core`: 671/671 pass.
- Quick gate script (`--paths` stats, deckconfig, docs/orchestration): G0 PASS, G1 PASS (797), G8 PASS.
