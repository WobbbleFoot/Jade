# FRAME-PER-CARD: a card's scripts end with the card

Agent ui-study, branch `agent/ui-study/FRAME-PER-CARD`, base `lane/base-study` (cbb2dfa1). C6 fixed. C12 measured, not fixed.

## What changed
- **A page per card** (`Reviewer.tsx`, `useSlotPages`): no frame document is given a second card. A card's question and answer still share one page, as decks expect.
- **When:** the page of the card that left is closed, and an empty one loaded, 150 ms after the slots last changed (after the next card's 100 ms fade), or with the slot's next card if that comes sooner. Never in the answer itself. Two earlier versions, during the fade and in the answer's commit, were dropped after measuring.
- **Placeholder:** "drawn" belongs to a page, so a card that looks like an earlier one can't show blank.
- **Keys** are read through getters taken at boot. `native.ts` is STUDY-WIRE-A2's file, byte for byte (d1bd2a24).
- **Two bugs in the same lines, fixed:** after a click in a card the next cards ignored the keyboard (red on the base in both engines); drawing the prefetched card stopped the speech of the card on stage.

## Red, then green (`card-frames.spec.ts`, Chromium and WebKit)
- "every card has a page of its own", "a key pressed in a card arrives as the key that was pressed", "after a click in a card, the keys go on working": red on the base in both engines, now green in both.
- "fast answers" on plain, picture and script cards (Space, 3, ten times): 10 of 10 answers, no frame without card or placeholder; green before and after.
- Unit: 9 new tests. Six parts taken out one at a time each turn a test red.
- Final code: study and card-frame Vitest 759 passed; tsc, eslint, prettier clean; Playwright in two runs 29 and 35 passed, 1 skipped in each (existing engine-only skips): all of card-frames, reviewer, reveal, type-answer, card-frame.security, occlusion review, and more.

## Speed: answer → next card, p95 in ms, 20 changes per run
| Cards | Chromium before | after | WebKit before | after |
|---|---|---|---|---|
| plain | 27, 24, 27 | 27, 32, 21 | 19 | 21 |
| pictures | 30, 22, 19 | 24, 25, 25 | 12 | 28 |
| scripts | 35 | 33 | 12 | 16 |

- Dev server, load 8 to 12, before and after in turn (scripts in Chromium: two runs, an hour apart, load 18 and 9). `reviewer.spec.ts` rules 2 and 5 passed in all six.
- On a busier machine (load 15 to 28) single runs pass 50 ms with and without the change: before 52, 55, 61, 65; an earlier version of the change 51, 56. So the committed test checks the median and notes the p95.
- CPU time of the answer (existing unit test, p95): 13, 13, 13 before, 14, 13, 12 after.
- **Real WebKitGTK 2.54.5, production build, the app's own schemes, no window:** a new page draws in 10 ms (p95 16). A key every 85 or 50 ms: the answer takes 3 to 16 ms, the next card is on stage after 6 to 25 ms, as before; 3 of 60 cards came later than the next key (before 0 of 60).
- On the slower dev server the same mashing shows the placeholder on more frames (Chromium 34 of 76, before 4 of 69). No key is lost.
- Script cards: the card after next is ready sooner (WebKit median 1239 → 619 ms), as old cards' timers are gone.

## C12: a card that loops for ever
- **Real WebKitGTK:** the app page freezes, even when the card is only prefetched, for the 8 s I watched. Playwright's WebKit: the same. macOS not measured (same engine family).
- **Study can't recover there:** the loop holds the app's own thread. Ending the web process from the native side and loading again works (measured), but the same card is then next again.
- **With site isolation, as I expect in WebView2** (Chromium, `--site-per-process`): the app stays alive, every card page hangs. Closing all three pages ends it, so End Session and Study again should recover; one new page is not enough.
- Not fixed: it needs a native watchdog and a way to skip the card. Not small.

## Merging (tried in memory, then the study and card-frame tests on the result)
- STUDY-WIRE-B, STUDY-WIRE-C, CARD-BASE-CSS, TEST-FLAKES: no conflict; 778, 785, 765, 761 passed.
- STUDY-WIRE-A2 (d1bd2a24): `runtime.ts` only. **Take A2's side of every hunk**, it holds more; 829 passed.
- MATHJAX: one import line in `runtime.ts`, keep both; 782 passed.

## Existing tests changed
None. `openStudy` in the spec takes an optional card.

## Not run
macOS, Windows, a Jade window, gates, full suites.

## Follow-ups
- Insights' Card Detail keeps one page while the arrows walk loaded cards: `key={cardId}` on its `CardFrame` (`features/insights/CardDetail.tsx`, not my path). Browse and Add already use a new one.
- C12 watchdog and "skip this card": owner's decision.
- A prefetched question is drawn again when it comes on stage (`autoplay` changes), so its scripts run twice. Older than this step.
- ADR-0006 and DESIGN_SYSTEM §5.3 (not my paths) should say: "Every card gets a frame page of its own."
- `slot.sh`: my ticket vanished from the queue while its job still waited.
