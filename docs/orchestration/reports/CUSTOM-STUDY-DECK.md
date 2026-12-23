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
- Core `scheduler/filtered/mod.rs`: saving and building a filtered deck makes it current, in the same
  undo step. This is Anki's shared path, so New Filtered Deck and Edit do it too, not only Custom Study.
- Core `custom_study.rs`: `custom_study_defaults` refuses a filtered deck (`InvalidInput`,
  `details.reason = "normalDeckRequired"`); before it returned zeros.
- `commands/scheduler.rs`: `custom_study_impl` split out so a test can call it. No IPC change.
- `DeckOverview.tsx`: after a build, reads core's current deck and calls `onStudy(id)`.
- `CustomStudyDialog.tsx`: says "Custom Study doesn't work in a filtered deck", without Retry (2 i18n keys).
- `StudyEnd.tsx`: no Custom Study link when the studied deck is filtered.
- Mock `base.ts`: Custom Study and filtered saves mirror core (session deck, current deck, refusal).
- `ANKI_ANALYSIS.md` §18: the rule, with the Anki lines.

## Evidence
- Red, core and command (3 of 3 failed before the fix): current deck stayed "Other"
  (`left == right`, filtered/tests.rs:556); `custom_study_hands_study_the_session_deck` (real
  collection: `curDeck` and the queue Study reads) got the old deck; the defaults did not refuse.
- Red, UI: 3 failed, 148 passed (`onStudy` called 0 times; link shown; sentence missing).
- Green: jade-core, testkit (parity) and jade-app: 2368 of 2369 passed; the one failure was the setup
  assumption listed below. After that fix, jade-core `--lib`: 1930 of 1930 passed.
- UI: 663 tests in 65 files passed (deck, StudyEnd, filtered, ipc, app-frame). A wider run (111 files,
  with home, study, dev-gallery, i18n): 1323 passed, 1 failed, not from this step (last section).
- tsc, eslint, prettier, `cargo fmt --check` clean; clippy too (before the last test-setup line).

## Existing tests changed
- `deck.test.tsx` "when it built a deck, dispatches studyNow (not onStudy)": it pinned this bug. It now
  expects `onStudy(<session deck>)` and no `studyNow`.
- `queue/session_tests.rs` `kept_missing_ids_do_not_cross_into_a_filtered_deck`: setup only. It selects
  deck S again after building the filtered deck. Assertions unchanged.

## Not run
Playwright, the real app, the gates, Windows and macOS. The fix was not reverted for a second red run.

## Known limits and other findings (not fixed)
- `qt/aqt/customstudy.py` and the overview page are not in anki-ref, so "acts on the current deck" is
  checked against the backend and CongratsPage only.
- During a session on the session deck, Custom Study in the menu shows the new sentence, as Anki
  refuses it; the user opens the home deck first.
- Already red on lane/base-core: `home/decks.test.tsx:302` (UNDO-STEP) looks for "Delete deck"; the
  label is "Delete Deck".
- A CSV import without a deck defaults to the current deck even if it is filtered
  (import_export/text/mod.rs:256). Read, not tested; more likely now that sessions become current.
