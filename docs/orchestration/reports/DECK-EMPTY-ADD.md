# DECK-EMPTY-ADD report

## Summary
- Branch `agent/ui-study/DECK-EMPTY-ADD` from `7fe23a4`. Complete; everything below was run.
- Deck overview: when core's `totalCards` (deck plus subdecks, any queue) is 0, the screen shows the empty state (title, body, primary "Add cards", secondary "Import…") instead of counts or "done". Filtered decks keep their old view. Coming-up and the congrats lookup are skipped for an empty deck.
- Keyboard: "Add cards" is the first tab stop after "Decks"; Return activates it (the screen's Return handler runs Add instead of Study).
- Today deck list: one small addition, an "Add cards…" item on each deck row's menu (hover menu and context menu), not on filtered decks. Chosen because it reuses the existing menu, adds no new control to the row, and sits next to Study.
- How the Add window gets its deck: it starts on the current deck (`curDeck` config) when "add to current deck" is on (the default), otherwise the last deck used for the note type (`pickDeck` in `features/add/api.ts`). So "Add cards" calls `decksSetCurrent(deckId)` and then dispatches `openAdd`, like Options and Browse. Preselection works with the default preference. With "add to current deck" off, the Add window picks the last-used deck for that note type and ignores this deck; that is existing behaviour, and fixing it needs a window parameter (Rust/contract), not done. No change to `windows.ts`, `screens.tsx` or `AppFrame.tsx` was needed.
- Tests: 7 new in `deck.test.tsx` (empty shows both buttons and no "done"; cards but nothing due still "done"; cards only in a subdeck is not empty; Add cards sets current then dispatches `openAdd`; Import dispatches `import`; tab order and Return; a freshly created mock deck "sugoi" shows the empty state) and 1 in `home.test.tsx` (row menu Add cards). Existing "done" tests and the gallery `doneApi` now model "has cards, none due" with `totalCards >= 1`, because they relied on an empty deck being "done".
- Gallery: `deck-empty` ("Deck overview — empty (no cards)"). Axe, `--workers=2`, `PW_PORT=14391`: `axe light`, `axe dark`, `axe light-hc` for deck-empty, 3 passed, 0 violations.
- Gates: `quick --paths app/src/features/deck,app/src/features/home,app/src/app-frame`: G0 PASS (113s), G1 PASS vitest 1606 (134s), G8 PASS. `merge --only G7 --paths app`: PASS, bundle total 2081346 B (baseline 1904972, +9.3 %, limit +12 %), startup 491408 B (baseline 475509, +3.3 %, limit +10 %).
- Not done: screenshots in this report (no visual baselines taken; baselines are the master's). Worst-case check (break-ui): a very long deck name wraps in the header (`overflow-wrap:anywhere`, existing); the empty state is centred and wraps at narrow widths; a deck with an emoji name needs no change.

## Requests
- Master: `app/src/ipc/mock/base.ts` `totalCards` counts only due cards (`dueCards`), contrary to the binding's "every card in any queue". In the dev mock a deck whose cards are all not due looks empty. Fix to count all cards in the subtree.
- Master: I added one line `"deck-empty"` to `app/src/features/dev-gallery/section-ids.ts` (master-owned; needed to register the entry). Revert or keep as you see fit.
- Optional, needs Rust/contract: a deck parameter on `windows_open("add")` so the Add window can ignore the last-used-deck preference.

Owner answers applied: A-Q25 (sticky fields untouched; deck choice follows the existing current-deck rule), A-P11.01 (Today deck list keeps its existing actions; one added menu item), A-Q13, A-Q17, A-P16.01, A-ANKI-REF (Add window behaviour matches the reference: current deck when "add to current deck" is on).
Skills loaded: impeccable, break-ui, accessibility-compliance.
