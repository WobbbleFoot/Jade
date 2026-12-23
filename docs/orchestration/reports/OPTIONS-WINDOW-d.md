# OPTIONS-WINDOW-d: due dates follow a save, and a save writes only its own edits

Branch `agent/scheduler/OPTIONS-WINDOW-d`, base `lane/base-core` at c3da4733. Anki paths are under `tools/parity/anki-ref/`.

## What changed
1. **"Update due dates to match" (parts d + e, C4).** Before writing, the screen reads `scheduler_fsrs_inputs()` (per normal deck: parameters, effective retention, Easy Days). After writing it hands them to `scheduler_fsrs_reschedule(before, job_id)`. Core compares, finishes the pending recompute, then reschedules only the decks that changed, in one undo step. No changed deck: no write, no undo entry. If the inputs can't be read, nothing is saved and the edits stay.
2. **Recompute gap.** A deck's own retention or a preset switch now marks that deck for recompute (`Pending.decks`); `decks_update` runs the job. Deleting a preset does the same for the decks that fall back to Default (few lines, so included).
3. **#59.** `decks_update(deck, base)` and `config_set_preferences(prefs, base)`: core writes only the fields that differ from what the screen read. A deck's `common` (today's counts, collapsing) is never taken from the screen. The options draft now holds only the edited settings: before, a re-read (Add Preset) left the old deck name in it.
4. **#68.** `set_preferences` marks a full recompute when FSRS changes, and the command runs the job.

## Anki source for each rule
- Compared inputs: `rslib/src/deckconfig/update.rs:235-240, 254-262` (Easy Days only with rescheduling on, :262).
- Only those decks, without subdecks, one pass per preset: `update.rs:263-267, 286-316`.
- Recompute first, then the interval: `rslib/src/scheduler/fsrs/memory_state.rs:130-240`.
- FSRS toggle recomputes every deck: `update.rs:221-224, 259`. Removed preset: `update.rs:173-176, 243-250`.
- The save edits the deck as stored: `update.rs:243-250`. Added to `docs/ANKI_ANALYSIS.md` §8.3.

## Evidence
- **Red, core:** with the new marks and merges switched off, 8 of 21 selected tests fail (13 pass): own retention, preset switch, cancel, preset deletion, the Settings switch, deck edits, preference edits.
- **Red, app:** `saving_the_fsrs_switch_in_preferences_runs_the_recompute` fails, 5 of 6 pass.
- **Red, UI** (old api files and old mock): 8 of 143 fail. The description test passed there by accident (the mock shared the object), so I fixed the test; it then failed on the old code (2 of 12, the other is the changed test below).
- **Green:** `jade-core --lib` 1940 passed, 6 skipped. `jade-app` commands: first run 95 of 96, the failure was a wrong assertion in my new test; after fixing it, config/scheduler/decks 16 of 16. Clippy `-D warnings` on both crates, `cargo fmt --check`.
- **Green, UI:** options, settings, ipc, job-id guard, options wire, add-lastdeck: 319 of 319; after the test fix, the two touched files again: 44 of 44. tsc, eslint and prettier are clean.
- **Seam test:** `fsrs_inputs_survive_the_trip_to_the_screen_and_back` takes real core data through JSON text and back.

## Existing tests changed (none weaker)
- `customScript.test.tsx`: the reschedule call now gets the inputs read before the save, not a preset id; a `decksUpdate` stub passes `base` on.
- `settings.test.tsx` "saves a collection preference immediately": also checks `base`.
- `extras.test.tsx` "saves text and the markdown switch together": also checks `base`.
- `job-ids.guard.test.ts` needed no change (the job id is still the second argument).

## Contracts
`ipc.md`, `core-api.md`, `public-api.txt` and `bindings.ts` regenerated or updated. New core items: `save_deck_edits`, `save_preferences_edits`, `DeckFsrsInputs`, `deck_fsrs_inputs`, `reschedule_changed_decks`. New command `scheduler_fsrs_inputs` in `cmds-fsrs`. `decks_update` and `config_set_preferences` gained `base`: this goes beyond C1-C4, please confirm. New private file `core/src/edits.rs` and one line in `lib.rs`.

## Not run
Playwright, the real app, parity fixtures through `just parity`, the full vitest suite, the gate script.

## Known limits
- Preset deletion happens outside Save, so it recomputes but never reschedules; Anki does both in one save.
- A cancelled or failed reschedule isn't offered again by the next Save (as before).
- A preset is still saved whole, so an edit to the same preset in another place meanwhile is overwritten.
- The mock never changes a deck's counts, so keeping them is proven in core only.
- Settings waits for the recompute before it says "Saved", with no progress shown (as in Deck Options, #69).

## Fix round 1 (review of 6a55cca6; branch `agent/scheduler/OPTIONS-WINDOW-d-fix1`)
The three findings were right. No existing test changed.
1. **Failed save hidden by a later one (`settings/api.ts`).** When every save in flight has answered, the screen shows what was really saved, and "couldn't be saved" if a change was lost. I did not use the last confirmed values as `base`: turning a switch on and off again quickly would then send off with base off, and core would write nothing. "Saved" now appears when all saves are done, not only the newest.
2. **Backup limits** are merged one by one (`save_preferences_edits`, and the mock).
3. **Pending recompute lost** when a deck leaves its preset by deletion or switch: the deck now takes it along (`keep_fsrs_recompute_of_deck`).

- **Red:** UI 2 of 35 failed (no alert; weekly 10, not 3). Core 2 of 2 failed (daily 12, not 20; old memory state after "delete"). With only the switch half off, the same test failed at "switch".
- **Green:** settings, options and ipc 308 of 308; tsc, eslint, prettier. `jade-core --lib` 1942 passed, 6 ignored. `jade-app` config, decks, scheduler 16 of 16. Clippy on both crates, fmt.
- **Seen, not fixed:** an `.apkg` import that gives an existing deck another preset (`apkg/mod.rs`, `update_deck`) marks no recompute.
- **Not run:** Playwright, the real app, `just parity`, the full vitest suite, the gate.
