# Report STUDY-WIRE-C: deck options in Study, Auto Advance hidden, a flag keeps the answer
**Agent:** ui-study. **Branch:** agent/ui-study/STUDY-WIRE-C. **Base:** lane/base-study (cbb2dfa1)

## What changed
- **Source:** `session.prepare()` reads `decks_config_for_deck(originalDeckId || deckId)` beside the render, off the answer path. It is read again on a preset change and on a deck change (another preset chosen), through one query key, `["decks","config","studyOptions"]`. If the read fails, the core's defaults apply and the card is still studied.
- **disableAutoplay:** nothing plays by itself. The choice is fixed as a side is shown, because changing a frame's `autoplay` draws it again and plays it: a save counts from the next side. A leaving card's sound is now stopped explicitly (before, only the autoplay redraw did that).
- **skipQuestionWhenReplayingAnswer:** Replay on the answer plays question then answer (Anki's default), or only the answer. `audio:replay` may carry a playlist; the frame validates it.
- **showTimer:** shown when the deck or Settings says so. Switched on in the middle of a card, it shows that card's time so far.
- **stopTimerOnAnswer:** freezes the visible timer only; the recorded time runs on. It applies to the Settings timer too.
- **C2:** the Auto Advance section (Wait for audio included) is not rendered. The component and strings stay for AUTO-ADVANCE-TOGGLE.
- **#67:** a flag no longer restarts the session; the card's new `flags` are written into the held card. Mark already kept the answer in this base; a test now holds it. Bury, suspend and delete still go to the queue's head.
- **Template editor preview:** `autoplay={false}` (the brief's one line).

## Evidence
- **Red, before the change:** 18 failed, 215 passed (6 files). Bury, suspend, delete and mark passed already.
- **Green:** 1125 of 1125 (study, card-frame, options, notetypes, dev-gallery, i18n). tsc, eslint and prettier clean.
- **Core:** the new test failed against an empty fixture, then passed. `scheduler::queue::session` 64 of 64; clippy and fmt clean.
- **The seam:** `crates/testkit/fixtures/study/deck-options.json` is the core's own output (a filtered deck's card, its home preset, a flag). The Rust test `deck_options_and_flags_for_study` checks the file, and `Reviewer.options.test.tsx` studies with it. It shows a flag changes only the card's `flags`, with `studyQueues` false.
- **Pictures:** `deck-options*` 27 of 27 match, none updated (they never showed the section).
- **Playwright:** `study/reviewer`, `reveal` and `type-answer`: Chromium 15 of 15. In WebKit 4 of 9 hit the 30 s test limit on the busy machine (one more skips itself); run again with one worker and a 90 s limit, 9 of 9 passed, the slowest in 21.5 s; the base takes the same time (9 of 9, 23.0 s). They exercise the changed frame code, not the four options.

## Existing tests changed
| Test | Change | Why |
|---|---|---|
| options.test.tsx "loads the deck's preset with its use count and every section" | "Auto Advance" left out of the list | C2; a new test asserts it is absent and that Save keeps its five values |

`test-fixtures.ts` gained `deckOptions` and `optionReads`. No other existing assertion changed.

## Not run
- The real app window (Tauri): neither the options nor the audio were tried there or by ear.
- The full suites and `tools/gates/run.sh` (the master's).

## Known limits and follow-ups
- Undo of a flag or a mark still restarts the session, so it goes back to the question. The core rebuilds the queue on every undo of a card change (`undo/mod.rs`, `study_queues`), so this needs its own step.
- A card showing `{{CardFlag}}` or `{{Tags}}` keeps the old text until it is drawn again.
- The visible timer does not stop at "Maximum answer seconds".
- DESIGN_SYSTEM §5.6 still lists Auto Advance among the sections (not my file).

## Decisions
Skills loaded: none; the brief and the plan covered the work. No dependency, IPC or contract change.
