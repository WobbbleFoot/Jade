# STUDY-ALL + STATS-KEY (ui-study)

Branch `agent/ui-study/STUDY-ALL` (2 feature commits + this report).
Skills loaded: impeccable, break-ui.
Owner answers applied: A-P11.01, A-P05.05 (estimate display unchanged), A-P16.01 (no accounts/upsells; nothing added).

## Summary
- **STATS-KEY:** the duplicate "Ease" key came from the chart's data-table column keys (default series label = title = x label). Series is now "Cards", x labels are "Ease setting" / "Difficulty level". The chart is titled "Ease" under SM-2 and "Difficulty" under FSRS (was "Card difficulty"; tests updated to the new owner-directed heading). Both show the subtitle "How hard cards are for you" (strings module).
- **STUDY-ALL:** Today's main button is "Study All". It sets a one-shot scope (`features/study/scope.ts`, `"currentDeck" | "collection"`), then `studyNow`. `StudyScreen` reads the scope and passes it as the third argument of `study_queued_cards`; core builds the queue (each deck keeps its limits, no extra cap). Deck rows and DeckOverview reset the scope to `currentDeck`. The reviewer title reads "All decks" in this mode. The old "current deck" lookup (`curDeck`) was removed from Today.
- Test changed: the "Study All is absent" assertion became "Study All is present, requests collection scope, and a deck row resets it". Added `StudyScreen.test.tsx` (scope reaches the API; default currentDeck; one-shot) and a duplicate-key console test for Ease.

## Dependency / CCR
- Depends on CCR-29 (branch `agent/queues-search/WIRE-CMD-QUERY`, master merges first): `study_queued_cards(fetchLimit, intradayLearningOnly, scope)`. Until the regenerated bindings land, the scope argument is typed locally in `app/src/features/study/api.ts` (`queuedWithScope`, a cast). **Remove the cast after the bindings regen** (follow-up WIRE). The mock handler ignores scope, so the mock shows the same queue for both.
- `study_counts(scope)` is not used by UI yet (the reviewer counts come from the queue response).
- Honest caveat: I did not confirm that the duplicate-key test fails on the old code (no stash/checkout of old code); the cause was found by reading `ChartFrame.tsx` (`key={c}` on columns).

## Gates and visuals
- Targeted: vitest stats (17 pass), home/study/deck suites, `pnpm typecheck`, `pnpm lint` pass after the final edits. One earlier run had 1 failure, the new StudyScreen test hitting a wrong import (`STRINGS` vs `STUDY_STRINGS`); fixed, 2/2 pass.
- MERGE-level gate (TMPDIR=.claude/tmp, PW_PORT=1503), incomplete: G0 PASS, G1 FAIL (13 timeouts/flakes under heavy machine load: home delete/undo passes alone 13/13; the rest are notetypes, options/FSRS, settings, not my paths), G2/G3 SKIP, G4 PASS, G5 PASS, G6 started (696 tests, 1 worker) and was too slow to finish; G6 axe failures seen were page.goto 30 s timeouts (incl. study-reviewer-answer, reproduced alone: load timeout, not an axe violation), G7/G8 not reached.
- Baselines: no screenshot baseline files were edited by me. Today's button text and the Ease/Difficulty cards changed, so the stats and home gallery baselines may need master regeneration: `features/home` summary button, `features/stats` Difficulty/Ease card (new subtitle line).
- break-ui: Study All label is fixed text (no data-driven overflow). The subtitle is a short fixed string; "All decks" replaces a possibly very long deck name. Empty/error states unchanged.
- a11y/tokens: only existing token classes (`text-footnote text-label-2 mt-2`); no motion added.

## Follow-ups
- WIRE: delete the cast in `api.ts` once CCR-29 bindings land.
- The app frame (not mine) still passes `deckName` for the study route; fine because StudyScreen overrides it in collection mode.
