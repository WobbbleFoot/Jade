# NOTETYPE-SAFE: note type edits don't lose fields or cards

Branch `agent/templates/NOTETYPE-SAFE` on `lane/base-core` (759db5ec). Findings 4, 5, 6 and 36 of `UNCHECKED-AREAS-2026-12-23.md`. All four hold; none dropped.

## 4. A stale copy after Undo (proven, fixed)
- **Red (real core):** `reveals_bug_a_draft_loaded_before_undo_{shifts_the_fields, drops_the_last_field, deletes_a_card_types_cards}`: a CSS save on the old copy left the note a, b, c as a, b, or without its third card. The first version of the two field tests failed in its own setup, so I corrected it and took their red with the new check switched off. UI, `notetypes/staleCopy.test.tsx`: 4 of 4 red.
- **Core:** `update_notetype` refuses with `Conflict` (`details.code = "notetypeChanged"`) when the copy's `mtime` isn't the stored one. Field and template ids alone would miss the dropped **last** field, and `config_id_tests` pins that ids from the client are ignored. No signature change: every caller already saves an edited `get_notetype` copy.
- **Limit:** `mtime` is in seconds, so two saves within one second look the same.
- **UI:** the manager re-reads its list and the open type when Undo here or an op in another window touches note types (`useNotetypesChanged.ts`, the pattern of Study's `useConfigChanged`). Without unsaved edits the new version is shown. With them the draft stays, a sentence says the type changed, Save is off and Discard Changes loads the current version. A refused save does the same.
- **Anki:** no such check (modal dialogs, `rslib/src/notetype/schemachange.rs`). Recorded as a Jade deviation in ANALYSIS §11.3.

## 5 and 36. Change Note Type maps by position and keeps the last mapping (proven, fixed)
- **Red:** `browser/changeNotetype.test.tsx`: Front, Back to Back, Front sent `[0, 1]`; the reopened dialog still had the old target.
- **Fix:** core `notetype_change_defaults` ports `default_field_map` and `default_template_map` (`rslib/src/notetype/notetypechange.rs:122-210`): exact names first, then the unused old ones in order; no card type map for cloze (:126-130). New read-only command `notetypes_change_defaults` (specta bindings regenerated), granted to the set that already has `notetypes_change` (`cmds-browse-actions`).
- The dialog starts over on each opening and for each other source type, Change Note Type stays off until the chosen type's mapping is there, and a slow answer for an earlier choice is dropped.
- Core tests run the defaults through a real `change_notetype` and check where each value and card went.

## 6. Adding or reordering a card type deletes cards without one (proven, fixed)
- **Red (real core):** `reveals_bug_adding_a_card_type_deletes_a_card_without_one`, `reveals_bug_reordering_or_removing_card_types_deletes_a_card_without_one`: the reviewed card was gone.
- **Fix:** only ords below the previous template count can be removed, as in Anki (`schemachange.rs:35-37`). A card type added at the card's ord takes it over, history included. The merge import saves through the same function, so it follows too.

## Checks
All through `slot.sh`:
- **Red:** core 5 of 5 (`reveals_bug_…`, two of them again with the check off, see 4), UI 6 of 6.
- **Green, core:** `cargo nextest -p jade-core --lib` for note types, notes, cards, card generation, browser, templates and import/export: 799 run, 797 passed; the other 2 were the field tests with the broken setup. After correcting them: note types and import/export 490 of 490.
- **Green, parity:** `jade-testkit --test parity` 30 of 30. **App shell:** 81 of 81 (commands, capabilities, bindings).
- **Green, app:** Vitest for note types, Browse, `ipc` and i18n: 402 of 402; typecheck and eslint without errors, prettier clean.
- clippy for `jade-core` and `jade-app` (`--all-targets -D warnings`) and `cargo fmt --check` clean.

**Speed:** nothing on the study or browse path changed. A note type save compares one integer it had already read; picking a type in Change Note Type makes one more read, in parallel with the existing one.

**Existing tests changed:** none.

**Not run:** full suites, gates, Playwright, Windows and macOS (the master's check before the merge); no walk through the real app.

## Overlaps
- `helper/ASK-BEFORE-LOSING` (`NotetypesManager.tsx`): merges without conflicts (`git merge-tree`). In the editor `saved` is still what the draft came from, so its `change(saved)` keeps its meaning.
- `agent/ui-authoring/BROWSE-WIRE-bc` (`BulkDialogs.tsx`, cloze part): merges without conflicts. For cloze this branch alone still sends the positional card type map, which core refuses as before; BROWSE-WIRE sends `null`. After both are in, the `??` fallback in `choose()` can go.
- The tests of the merged result are not run.

## Outside the dispatch's paths, needed for the new command
`app/src-tauri/src/commands/mod.rs`, `permissions/`, `app/src/ipc/{bindings,mock/base}.ts`, `browser/bulk.ts` (one line), `docs/contracts/`, one string in `en/notetypes.json`.

## Fix round (review of 56f17719)
Built on `agent/templates/NOTETYPE-SAFE-fix1`, which starts at 56f17719: the step branch was still checked out in the builder's worktree and the guard refuses git there. Fast-forward the step branch to it. Both findings hold.

- **Change Note Type had no stale-layout check** (Anki: `notetypechange.rs:87, 216-219`). Red, real core: `reveals_bug_change_notetype_applies_a_mapping_of_an_older_{source, target}_layout` and `..._made_before_undo` (a, b, c became b, a, c). `NotetypeChangeDefaults` and `ChangeNotetypeRequest` now carry `current_schema` (`col.scm`); another stamp is refused with the same `Conflict`, `notetypeChanged`. The import passes the current stamp, as Anki's (`import/notes.rs`).
- **Dialog:** it reads the mapping and stamp first, then both types' names, so the names shown fit the mapping. After a refusal it says why and starts over. Red: two new tests in `changeNotetype.test.tsx`; its three older ones now also expect the stamp.
- **Change Note Type deleted a card without a card type.** Red: `reveals_bug_change_notetype_deletes_a_card_without_a_card_type`. Only ords below the old template count can go now, in both modes (`TemplateMap::new`, `notetypechange.rs:46-70`); such a card isn't rewritten.
- **Existing tests:** `ChangeNotetypeRequest` literals in `schema_tests.rs` and `merge_tests.rs` got the new field; no expectation about behaviour changed.
- **After the merge with BROWSE-WIRE:** `crates/core/tests/it/browse_core_answers.rs:69` builds the request too and needs `current_schema: col.schema_modified().unwrap(),`, or the core tests don't compile. The file isn't on this branch.
- **Integration line (d921d922):** `NotetypesManager.tsx` conflicts, already at 56f17719: that line gave `Editor` a `name` prop where this step has `stored` and `onOutOfDate`. Keep all of them. Everything else, ASK-BEFORE-LOSING and BROWSE-WIRE-bc merge cleanly (`git merge-tree`).
- **Speed:** one more integer read per change; choosing a type makes two short IPC steps instead of one. Study and the browse list are untouched.
- **Checks:** core `--lib` for note types, notes, browser and import/export 625 of 625; `jade-app --lib` 365 of 365; bindings regenerated; clippy (both crates, all targets) and `cargo fmt` clean; Vitest for Browse, note types and i18n 348 of 348; tsc, eslint, prettier clean. Not run: parity suite, full suites, gates, Playwright, the merged result.

## Seen, not fixed
- `mtime` in seconds (4 above): no realistic way to hit it found, left as is.
- Moving a card type to an ord that already holds such a card leaves two cards with one ord on the note, as in Anki (`schemachange.rs:147-155`).
