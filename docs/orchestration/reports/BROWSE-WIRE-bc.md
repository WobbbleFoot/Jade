# Report BROWSE-WIRE-bc: parts b, c and d of BROWSE-WIRE-PLAN
**Agent:** ui-authoring · **Branch:** agent/ui-authoring/BROWSE-WIRE-bc · **Base:** lane/base-core @ c3da4733
**Status:** DONE (parts a and e are not in this step)

## What changed
- **#21 cloze:** Change Note Type sends no card type map and hides the "Card types" section when either
  note type is cloze. From cloze to N card types it says "Cards for cloze numbers above N will be deleted."
- **#70 suspend:** Toggle Suspend asks core (`cid:<active> -is:suspended`, `nid:` in notes mode) and no
  longer reads the row tint, which a flag or mark hides. If the read fails, nothing changes and the usual error shows.
  Review fix: an empty answer also fits a deleted row, so it then asks `cid:<active> is:suspended`. Only a hit
  unsuspends; with none, nothing changes and "The results changed, so nothing was changed…" shows.
- **#71 bad search:** `SearchError` (what core sends) shows "couldn't be understood" and Show All.
  `InvalidInput` still does too; other errors keep Try Again.
- **#81 Change Deck:** filtered decks are left out; a normal deck under one stays.
- **#80 empty deck:** Custom Study and a new filtered deck say "No cards matched, so no deck was built.";
  an edit says "No cards matched, so nothing was saved." The dialog stays open. Other refusals keep the general sentence.
- **Part d:** `crates/core/tests/it/browse_core_answers.rs` runs a real collection and compares its answers
  with `crates/testkit/fixtures/browse/core_answers.json`. The app tests take their replies from that file.
- The mock refuses the four recorded bad searches with `SearchError` and answers the suspend question.

## Red and green
- **Red** (new tests, product and mock files from the base): 25 failed, 24 passed of 49 in
  `core-answers.test.tsx` and `filtered.test.tsx`. All 25 are new tests, covering every row above.
- **Green:** `vitest run src/features/browser src/features/filtered src/i18n src/ipc`: 25 files, 353 passed.
- tsc: exit 0. eslint on browser, filtered and the mock scenarios: exit 0. prettier: clean.
- Rust: `nextest -p jade-core --test it browse_core` 1 passed; clippy `--test it -D warnings` and fmt clean.
  No Rust product code changed, so this test has no red: it records core as it is.
- **Review fix, red:** 3 failed (deleted row in cards and notes mode; second read fails), 62 passed in
  `core-answers.test.tsx` and `paged.test.tsx`. **Green:** `src/features/browser src/features/filtered src/ipc`:
  17 files, 285 passed; typecheck, eslint and prettier clean. The fixture was regenerated from real core.
- `rdeps.py --check-inputs`: clean (before the review fix; not rerun).

## Existing tests changed
- `browser/paged.test.tsx`: its made-up cards are not in the mock store, so `withApi` and `sortedWorld` now
  answer the new suspend question. No assertion changed. Review fix: `sortedWorld` answers both questions.
- `filtered/filtered.test.tsx`: imports and a new describe block only.

## Decisions
1. The fixture is in `crates/testkit/fixtures/browse/`, not `app/src/features/browser/` as planned. That
   folder is already a declared input of jade-core's tests; the planned place needs master-owned edits
   (`rdeps.py`, `ci.yml`).
2. The cloze sentence has plural forms, as asked; in English both read the same.
3. The plan calls the button "Clear Search"; its label in the app is "Show All". Not changed.
4. Toggle Suspend stays off while the active row's cells failed to load, as before.
5. The fixture also holds the odd deck name's search (`A_b*::"C"`), for part a.

## Not run
- Playwright, the full vitest suite, the full jade-core suite and `tools/gates/run.sh`.
- The real app window: no REAL-APP-WALK, so any `knownBug` marks for #21, #70, #71, #80, #81 are untouched.
- No pictures taken of the changed dialogs.

## Known limits
- After the deleted-row message the list isn't searched again, so the dead row stays until the next search.
- `vitest related` may not pick these app tests when only the fixture JSON changes; a full run does.
- The cloze sentence shows whether or not the notes have such cards, since the dialog doesn't read them.
- Regenerate the fixture with `UPDATE_CORE_ANSWERS=1` (command in the Rust file's header).

Skills loaded: test-driven-development.
