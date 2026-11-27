# Report WIRE-SQ — OpChanges.study_queues for scheduling edits
**Agent:** core-storage · **Branch:** agent/core-storage/WIRE-SQ · **Base:** main @ 99009c5
**Status:** DONE

## Summary
- Most public ops already set the flag explicitly: `set_bool`, `set_config_json` and `remove_config` for scheduling keys, `update_deck_config`, `remove_deck_config` when decks move, and `update_deck`. The gaps were writes made *inside* an op without the explicit flag:
  - `set_config(ConfigKey::…)` called inside `transact`;
  - deck counters bumped by custom study (P12.01) through `update_deck_studied_counts`;
  - deck rows written by other ops.
- I fixed this at the single choke point, `changes_from_rows` in `undo/mod.rs`, so no future write path can forget the flag:
  - `config` row with a scheduling key → `study_queues`. It reuses `config::affects_study_queues`, which is now `pub(crate)`.
  - `deck_config` row update → `study_queues`. Adding a preset doesn't set the flag: no deck uses it yet. Removing one sets the flag through the moved `decks` rows, which keeps the existing test `removing_an_unused_preset_leaves_decks_and_queues_alone` passing.
  - `decks` row → `study_queues`, except under `Op::AnswerCard` (the queue is updated in place) and except when only `studyCollapsed`/`browserCollapsed` changed (plus mtime/usn). The new helper `collapse_only` compares the row images.
- Undo and redo of these ops report `study_queues`, because the undo entry stores the op's changes.
- I didn't touch any queue code.
- Quick gates (whole workspace): see the final message. Logs: `target/wire-sq-{fmt,clippy,test}.log`.

## Tests added (crates/core/src/undo/study_queues_tests.rs)
| Test | Case |
|---|---|
| scheduling_config_set_inside_an_op_flags_queues | `set_config(Rollover)` inside transact, and its undo |
| non_scheduling_config_does_not_flag_queues | A UI-only key doesn't set the flag |
| scheduling_bool_flags_queues | `set_bool(NewCardsIgnoreReviewLimit)` |
| preferences_rollover_and_learn_ahead_flag_queues | `set_preferences` |
| preset_update_and_remove_flag_queues_add_does_not | Preset add, update (and its undo), and removal of a preset in use |
| deck_limit_overrides_flag_queues | review_limit, new_limit, review_limit_today, new_limit_today, and undo |
| custom_study_bump_flags_queues_but_answering_does_not | `update_deck_studied_counts` under a custom op compared with AnswerCard |
| collapsing_a_deck_does_not_flag_queues | Study and browser collapse |

## Decisions & assumptions
1. Updating a preset that no deck uses still sets `study_queues`. That's harmless: it only causes one extra rebuild.
2. Custom study (P12.01) must run as an op other than `AnswerCard` to get the flag. Any op name works, e.g. `Op::Custom`.

## Requests to master
- None.

## Risks noticed
- `collapse_only` relies on the JSON keys `studyCollapsed` and `browserCollapsed` of `DeckCommon`. If they are renamed, collapsing would start setting `study_queues`: an extra rebuild, not a missed one.
