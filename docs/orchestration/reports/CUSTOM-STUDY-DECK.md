# CUSTOM-STUDY-DECK (queues-search)

## Plan (audit #11; checked against the code and tools/parity/anki-ref)
Anki: Custom Study builds one filtered deck, "Custom Study Session", reuses it if it is filtered and
refuses if a normal deck has that name (custom_study.rs `create_custom_study_deck`). Saving a filtered
deck then sets `CurrentDeckId` to it (filtered/mod.rs:182), in the same undoable operation. Limit
changes leave the current deck alone. Custom Study acts on a normal deck only: `custom_study_defaults`
fails on a filtered one (`deck.normal()?`) and the congrats page hides the link (CongratsPage.svelte:67).
Jade: name, reuse and refusal match. Three things don't:
1. Core never sets `curDeck`, so Study (which studies `curDeck`) studies whatever was current before.
   Fix: `save_and_build_filtered_deck` makes the deck current in the same operation.
2. The deck page dispatches `studyNow`; the frame then opens Study under the name of the page's deck.
   Fix: read core's current deck and hand it to `onStudy`, as the frame's own Custom Study does.
3. With 1 fixed, Custom Study from inside the session is asked about the session deck itself: core gives
   zeros and the sheet can only fail on OK. Fix: core refuses the defaults as Anki does, the sheet says
   why, and the end screen hides the link in a filtered deck.
Callers: Study = the deck being studied; a deck's page = that deck; Today and elsewhere = "open a deck
first" toast. These stay. No contract signature changes.

## What changed
- Core: saving and building a filtered deck (Custom Study, New, Edit) makes it current in the same undo
  step; `custom_study_defaults` refuses a filtered deck (`details.reason = "normalDeckRequired"`).
- `commands/scheduler.rs`: `custom_study_impl` split out for a test. No IPC change.
- UI: the deck page hands `onStudy` the built deck; the sheet says Custom Study doesn't work in a
  filtered deck (2 i18n keys); the end screen hides the link there. Mock and ANKI_ANALYSIS §18 match.

## Evidence (first round)
- Red: core and command 3 of 3 (current deck stayed "Other", filtered/tests.rs:556); UI 3 of 151.
- Green: jade-core, testkit, jade-app 2368 of 2369, then jade-core `--lib` 1930 of 1930 after the
  test-setup fix below; UI 663 tests in 65 files; tsc, eslint, prettier, fmt, clippy.

## Existing tests changed
- `deck.test.tsx` "when it built a deck, dispatches studyNow (not onStudy)" pinned this bug; it now
  expects `onStudy(<session deck>)` and no `studyNow`.
- `queue/session_tests.rs` `kept_missing_ids_do_not_cross_into_a_filtered_deck`: setup only.

## Not run
Playwright, the real app, the gates, Windows, macOS. The first fix was not reverted for a second red.

## Known limits and other findings (not fixed)
- `qt/aqt/customstudy.py` and overview are not in anki-ref: checked against the backend and CongratsPage.
- In the session deck, Custom Study shows the new sentence; the user opens the home deck first.
- Already red on lane/base-core: `home/decks.test.tsx:302` looks for "Delete deck" (now "Delete Deck").

## Fix round (review of eb4be783; branch agent/queues-search/CUSTOM-STUDY-DECK-fix1)
All four findings were right. Each has a test that failed without the fix and passes with it.
1. Add window (`add/api.ts`): with a filtered or missing current deck it takes core's
   `notesDefaultsForAdding(null)`, not the first deck by name. Red: got "Arabic", expected Default.
2. Undo or redo that changes the current deck replaces the Study entry (`StudyScreen.tsx`,
   `AppFrame.tsx` `restudy`). Red: heading "Custom Study Session", expected "Spanish".
3. New Filtered Deck from Study: the deck's page takes Study's place in the history. Red: Back showed
   Study "Spanish".
4. CSV metadata (core): no deck in the file means `defaults_for_adding(None)`. Red: the filtered id.
New `study-current-deck.test.tsx` runs the real frame, Study and sheets on the mock; 4 is on real core.
Mock `base.ts`: undo restores the current deck, and undoes a filtered build. ANKI_ANALYSIS §18 updated.
Green: jade-core `--lib` 1931, testkit csv parity 2, clippy, fmt; UI 1222 tests in 100 files (app-frame,
study, add, filtered, deck, ipc); tsc, eslint, prettier. No existing test changed. jade-app not rerun.
Limits: the Add window can't know the reviewed card (passing it needs an IPC change), so during a session
it presets Default where Anki presets the card's home deck. A Study entry further back in the history
(Study, Browse, New Filtered Deck, Back twice) still resumes on the current deck under its old name.
