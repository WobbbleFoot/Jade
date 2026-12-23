# OPTIONS-WINDOW-a

Part a of the OPTIONS-WINDOW plan (audit #28) and the audit row 22 half of part g. Branch
`agent/ui-authoring/OPTIONS-WINDOW-a` from `lane/base-study` (cbb2dfa1); fix round on `…-a-fix1`, on top of it.

## What changed
- **Custom Study, "increase today's limit" (#28).** The dialog tells the frame when it raised a limit and built no
  deck; the frame counts those raises and hands the number to Study. When it goes up while the end screen shows, the
  session reads the queue again, so the card that is now due shows. Mid-session nothing restarts. Still nothing due:
  the end screen again, with its numbers read anew. Building a deck works as before.
- **Options on a filtered deck (#22).** The main window's frame now answers `openDeckOptions`: a normal deck (or none
  stored) opens the options window as before; a filtered deck opens the existing `FilteredDeckSheet` on it, and saving
  goes to that deck's page. This covers the Decks row, the Study menu, the palette and the `O` key outside Study.
  - Fix round: when that deck's page is already behind the sheet, saving also refreshes it (it kept the old name and
    counts). The overlay in `screens.tsx` marks the page's kept answer stale. FRESH-SCREENS, not in this base, reaches the
    page through `op_changes` too; the two can live together.
  - Another sheet or dialog open: it stays, and a toast says to close it (the wording Custom Study uses).
  - The deck can't be read, or the window can't open: a toast (`frame.toast.deckOptionsFailed`, one new string).
- Files: `app-frame/{AppFrame,screens}.tsx`, `app-frame/strings.ts`, `study/StudyScreen.tsx`, `locales/en/frame.json`.
  No product Rust, IPC, contract, binding or dependency change.

## The seam test
`crates/core/src/scheduler/filtered/app_fixture.json` holds what a real collection answers (queue at the limit, queue
after the raise, a filtered deck and its settings). A new core test builds the collection and fails if the file differs
from core's answers. `options-window-core.test.tsx` plays the file back under the app's own frame, screens and sheets.
The card's HTML and the end screen's numbers still come from test helpers. The core paths are outside my grant: the
test and its fixture are the only files there, added because the step asks for one test on real core data.

## Evidence
- **Red, source at the base:** `StudyScreen.limits-raised` + `options-window`: 9 failed, 4 passed. The 4 are guards
  (mid-session, a raise before this visit, a normal deck, no deck stored).
- **Red, seam:** the filtered-deck case fails at the base ("Unable to find role=dialog"). The limit case first failed for
  a wrong reason (the mock's end screen offered Keep going, not Custom Study), so I fixed the test's end screen, then
  took out only `onLimitsRaised` from `screens.tsx`: it fails with no Show Answer button. Line put back.
- **Red, core:** the fixture test fails against an empty file and prints core's answers.
- **Fix round, red:** the new case in `options-window-core.test.tsx` (start on `deck/<id>`, rename, Rebuild) fails before
  the fix: 1 failed, 2 passed, no heading with the new name.
- **Fix round, green:** all of `app-frame`, `filtered` and `deck`: 556 of 556 (60 files). tsc, eslint and prettier: clean.
- **Green (first round):** the three new files plus `nav-races`: 27 of 27. Core `scheduler::filtered`: 14 of 14.
- **Wider run** (all of `app-frame`, `home`, `filtered`, `platform`, `i18n`, `App.test`, Study's screen and end tests):
  860 passed, 2 failed: the seam test above, since fixed, and one that fails on the base (last section).
- tsc, eslint (`app-frame`, `features/study`), prettier, cargo fmt, clippy on jade-core: clean.

## Tests changed
No test from before this step was edited. The fix round adds the app's `IpcQueryProvider` (as `main.tsx` has) and one case
to this step's own `options-window-core.test.tsx`; its deck tree is the mock's, holding core's filtered deck.
New: `options-window.test.tsx`, `options-window-core.test.tsx`,
`StudyScreen.limits-raised.test.tsx`, and one test added to core's `scheduler/filtered/tests.rs`.

## Not run
Playwright, the gate, the rest of the vitest and core suites, and the real app (a real window or a real card frame).

## Known limits
- Options from inside Study (S3) is unchanged: in a filtered session it still opens the window, which shows the error.
- From the menu of the Add or Browse window with a filtered current deck, the error screen still shows (accepted).
- A raise in the moment the session is loading (last answer just given) isn't followed; the dialog would have to be
  applied before that read returns.
- The vitest selection in the gate may not know that `options-window-core.test.tsx` reads a file under `crates/core`.
  Core's own test catches a stale file.

## Found, not fixed
- `home/decks.test.tsx` "Undo of a deletion after a newer change…" fails on this base: it looks for "Delete deck", the
  button says "Delete Deck". 759db5ec already fixes it, and isn't in `lane/base-study`.
