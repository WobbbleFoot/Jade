# FSRS-MEMORY report

Branch `agent/scheduler/FSRS-MEMORY`, base `lane/base-core`; the fix round is on `agent/scheduler/FSRS-MEMORY-fix1`, which starts at its head `379c9288`. Findings 14, 15, 20, 21, 35, 70, 71, 72 (UNCHECKED-AREAS-2026-12-23), C1 and C9 (SEC-PASS-WAVE1). All held; none dropped. 14 = 70 and 15 = 72 are the same defects.

New proof is from real Anki 26.09.4 (the unpacked copy in `.claude/tmp/anki-26.09.4`), through `tools/parity/generate_fsrs_history.py`: 10 scenarios appended to `fsrs_memory.json` and `fsrs_training.json` (the old ones came out the same, apart from cutoff dates that follow the day of generation), and two new files, `fsrs_derived.json` (22 cards x 4 buttons, 10 of them from the fix round) and `fsrs_set_deck.json` (11 cards x 5 moves).

| Finding | Red (old behaviour, same tests) | Fix | Anki |
|---|---|---|---|
| 14, 70 | `memory_states_match_anki`: D 9.99 against 4.59 / 1.0 / 4.19 | a first review with a factor of 1100 or less gives its difficulty, not an ease | `fsrs/memory_state.rs:552-555` |
| 15, 72 | `derived_states_match_anki` (`no_lrt_cram_*`: S 20.0 against 27.96), `recompute_takes_the_last_real_review_as_the_last_review_time` | one query, `time_of_last_review`, for the answer path and the recompute | `storage/revlog/time_of_last_review.sql` |
| 20 (1) | `cutoff_after_only_learning_answer`: no state against S 8.30 | a lone learning answer before the date keeps its state | `fsrs/params.rs:457-465` |
| 20 (2) | `learning_all_before_cutoff`, `learning_no_revlog`: Good gives S 0.02 against 2.31 | a card with no interval is answered as a first review | `fsrs/memory_state.rs:409-430` |
| 21 | `a_custom_search_uses_the_open_presets_settings`, `suspended_cards_train_only_when_searched_for`, `relearning_steps_of_a_day_or_more_are_not_counted`; UI: 3 red in `fsrs.test.tsx` | Optimize and Evaluate send what the screen shows (`FsrsTrainingRequest`) | `FsrsOptions.svelte:81, 192-233` |
| 35, 71 | `set_deck_matches_anki`: old S, D, `dr`, `decay` and step count kept | Change Deck adjusts the steps left and works the FSRS data out again, in one undo step | `card/mod.rs:201-205, 252-274, 370-424` |
| C1 | `a_long_history_is_held_once`: 12,507,501 reviews held for 5,001; `training_items_of_a_long_history_are_bounded` | one item outside training; at most 512 reviews in a training item | `fsrs/params.rs:528-543` |
| C9 | `unusable_parameters_in_one_preset_dont_stop_the_others`: the recompute ends with an error | a parameter set the model refuses is passed over (older set, else defaults); the historical retention: fix round, 1 | Jade's own rule, see below |

## Fix round after the review (all four findings held)
| Review finding | Red (old code, same tests) | Fix | Anki |
|---|---|---|---|
| 1, rest of C9: a historical retention outside 0.7-0.97 | `unusable_parameters_...` and the new `change_deck_works_with_an_unusable_preset`: `InvalidInput` at 1, where they stop (1.5 and 0 come after it); `derived_states_match_anki`: `InvalidInput` at 1 and 1.5, a wrong state at 0, 0.69 and 0.98 | it reads as 0.9 in `Fsrs::memory_state_from_sm2`, which every use goes through; the stored value stays | `deckconfig/mod.rs:309-321`; fixture |
| 2: a new card with a history | `derived_states_match_anki` (`new_with_*`): Good gives S 69.9 and 51.8 against 2.31; `a_new_card_with_a_history_is_a_first_review` | the history of a new card isn't read | `answering/mod.rs:490`; fixture |
| 3: another preset picked, not saved | `fsrs.test.tsx` "waits for a Save ..." | Tune and Check are off, with a line that says to save first | `FsrsOptions.svelte:205-208`, `:288-291` |
| 4: Tune on settings that can't be checked | `fsrs.test.tsx` "offers the tuned settings ..." | the result shows without a comparison, with Apply; Cancel still stops it | `fsrs/params.rs:152` |

- Red: 4 of 4 in `jade-core`, 2 of 32 in `fsrs.test.tsx` ("cancelling the check ..." passed before too; it guards fix 4). Green: `scheduler:: browser:: deckconfig::` 424 of 424, options and i18n tests 236 of 236, clippy `jade-core --all-targets`, tsc, eslint, prettier, fmt. After the UI run one comment in `FsrsOptions.tsx` changed (prettier run again). Not run: whole suites, Playwright, `run.sh`, a benchmark, the app itself.
- `fsrs_derived.json` was made again by real Anki 26.09.4: its 12 old cards came out the same.
- No contract change. Speed: a new card no longer reads its history when it is shown; the range check is two comparisons.

## Runs (first round)
- Red: the new tests on the old behaviour, 11 of 87 failed in `jade-core`, 3 of 29 in `fsrs.test.tsx`. For 21 the red run already had the request type, filled in the old way.
- Green on the committed tree: `scheduler::fsrs:: set_deck deckconfig::` 110 of 110; clippy for `jade-core`. Before the last test edit, with the same product code: `scheduler:: browser:: deckconfig:: cards:: decks:: storage::revlog config:: dbcheck::` plus `import_export::`, 936 of 937. The one failure was the new C9 test: two mistakes in its setup, now fixed, and it was red again with the old `model.rs`.
- App: `commands::scheduler` 6 of 6, clippy for `jade-app`, options tests 170 of 170, tsc, eslint, prettier.
- Not run: whole suites, Playwright, `run.sh`, a benchmark, and a build of each commit on its own (only the last one was built).

## Differences from Anki, on purpose (ANALYSIS §8.3)
- C9: Anki 26.09.4 refuses every card of such a preset (`InvalidInput`, measured with 5 and 22 values). Jade studies them with the defaults. The stored values are left as they are.
- C1: the trainer drops items over 256 reviews after reading their first reviews and the last one, so parameters stay Anki's. Evaluate differs only on cards with more than 512 reviews. The bound is per card: memory still grows with the number of reviews trained on, as in Anki.
- 71: Anki's move also fills in other cards of the target deck that had no state. Jade does only the moved ones; the others get the same state when answered.

## Tests corrected to Anki
- `learning_steps_on_the_same_day_have_zero_delta` expected one item per review outside training. Anki builds only the last (`fsrs/params.rs:528-543`).
- `search_scope_cutoff_override_is_applied`, `optimizer_params_match_anki`, `evaluate_honours_cutoff_like_anki`, `training_item_counts_match_anki`, `params/tests.rs`, `progress_label_tests.rs` and the app's job test pass the new request; what they assert is the same.
- `fsrs.test.tsx`: "trains on the search" expects the whole request, "runs under the issued id" reads the id one argument earlier.

## Contract changes
- Core: `compute_fsrs_params(&FsrsTrainingRequest, job)`, `evaluate_fsrs_params(&FsrsTrainingRequest, &[f32], job)`; `evaluate_fsrs_params_with_cutoff` is gone (the request holds the date). IPC: both commands take `request`. Bindings, `ipc.md`, `core-api.md` and `public-api.txt` updated. Evaluate now follows the date on screen, which also covers audit item 41 as far as Evaluate goes.
- `fsrs.search.note` now says that suspended cards are left out.

## Speed
Nothing on the study or browse path does more work, by reading (not benchmarked). A card with no `lrt` reads one row through the `cid` index instead of its whole history. The recompute reads a card's history once, not up to three times. Change Deck reads each moved card's history once when FSRS is on, as Anki does.

## Merge with OPTIONS-WINDOW-d (finding 16)
Read, not duplicated. A trial merge (`git merge-tree`) with its tip `6121e866` (fix round: `7ca6532f`, and `349bf254`, the same conflicts) leaves the core code clean. Conflicts: the `fsrs::{...}` import list in `app/src-tauri/src/commands/scheduler.rs` (keep both names), `bindings.ts` and `public-api.txt` (regenerate), and neighbouring lines in `ipc.md`, `core-api.md`, `ANKI_ANALYSIS.md` and `notes/scheduler.md` (keep both). The merged tree was not built.

## Follow-ups (not done)
- `ignore_revlogs_before_ms` reads the date as local midnight; Anki reads it as UTC midnight (`fsrs/params.rs:35-48`, and `new Date("YYYY-MM-DD")` in the options screen). A review between the two is counted differently.
- Editing a preset's steps, or giving a deck another preset, doesn't adjust the steps left on its learning cards (known item S6). `remaining_after_change` in `states/steps.rs` is there for it.
- Of the ranges Anki enforces when it reads a preset (`ensure_deck_config_values_valid`, `deckconfig/mod.rs:227-315`) Jade now has the one for the historical retention only. The others (desired retention 0.7-0.99, multipliers, maximum interval and so on) are taken from a package as they are.
