# Report CORE-HARDEN-A — Presets repaired when read, one pass for the deck list, a tidy recompute marker
**Agent:** scheduler · **Branch:** agent/scheduler/CORE-HARDEN-A · **Base:** master/BATCH-315 (2d6ed0827)

## Summary
- **Presets are repaired when read.** Every number Anki checks (16 options) reads as its default when it is out of range; the stored row changes only when the preset is saved. The workload simulator also gets a longest interval of at least 1, parameters inside the model's ranges, and memory states inside the model's ranges.
- **The deck list builds one limit tree** instead of one per top-level deck. 20,000 top-level decks: over 120 s before (stopped), 4.7 s for the whole test after, unoptimised build.
- **The recompute marker** lists each preset and deck once when read. A restored collection takes over only that a recompute waits, as "every card", or nothing.

## Reference (tools/parity/anki-ref/rslib/src)
`deckconfig/mod.rs:227-327` (ranges), `storage/deckconfig/mod.rs:19-23` and its readers (`:33-60`).

## Tests added
| Test | What it proves |
|---|---|
| `deckconfig::tests::presets_are_repaired_when_read` | both ends of all 16 ranges, one step beyond |
| `deckconfig::tests::a_repaired_preset_is_stored_only_when_it_is_saved` | no write on read or on an unchanged save |
| `reschedule::tests::simulate_workload_with_unusual_values` | the simulator finishes with finite numbers |
| `model::tests::clipped_params_are_the_ones_the_model_uses` | the ranges change nothing for the model |
| `counts::tests::many_top_level_decks_are_counted_in_one_pass` | 20,000 top-level decks |
| `fsrs_hook_tests::a_repeated_entry_is_recomputed_once`, `a_restored_collection_recomputes_everything_or_nothing` | the marker |

## Decisions & assumptions
Owner answers applied: A-FSRS-RECOMPUTE-JOB, A-ANKI-REF
Skills loaded: none in this dispatch (tdd in the one before)
1. Two tests pinned the old reading and now expect Anki's: `unusual_finite_preset_numbers_are_kept` (renamed `preset_numbers_outside_ankis_range_read_as_their_defaults`) and the leech threshold 0 part of `answer_result_reports_leeches...` (0 now reads as 8). `leech_threshold_met(_, 0)` keeps its own unit test.
2. A marker that holds nothing, or can't be read, isn't restored.

## Requests to master
- `app/src/features/options/sections.tsx:26`: `LIMIT_MAX = 99_999` must become `9_999`. A preset's daily limit above 9,999 now reads as the default (20 new, 200 reviews), as in Anki, so the screen must not accept more.

## Risks noticed
- None open: A2 below settled the daily limits above 9,999 and a deck's own desired retention.

## CORE-HARDEN-A2 (branch agent/scheduler/CORE-HARDEN-A2, base 4dacf3e30)
- A deck's own desired retention outside 0.7-0.99 counts as not set, so the preset's applies: one helper, `Deck::own_desired_retention`, used by answering, the recompute and rescheduling, the comparison before and after a save, Change Deck and Insights. Nothing is written on read.
- A preset's new cards or reviews per day above 9,999 read as 9,999 instead of the default.
- Both are deliberate differences from Anki, noted in ANKI_ANALYSIS §3.6.
- Tests: `answering::tests::a_decks_own_retention_out_of_range_counts_as_not_set` (all four answers, new and review cards, no steps), `deckconfig::tests::presets_are_repaired_when_read`.
