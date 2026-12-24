# FRAME-FIX

Branch `agent/ui-study/FRAME-FIX`: G1 and G2 on BATCH-281, then BATCH-291 and FRAME-PER-CARD (`452965056`) merged in.

## What changed
- **G1:** `questionHtml` in `CardFrame.tsx` is gone. The core writes the type-in box centred and styled (TYPED-PARITY), so it only wrapped the box
  twice, with a pattern that took 54 s on a hostile 1 MB answer (test). No pattern runs over a deck's HTML in the app's page now.
- **G2:** Browse's preview gets a new frame for each card and keeps it while that card's note is edited. The old card stays up until the next
  one is read, never drawn over. Add already had one frame per note type (`<Preview key>`); a test holds it now.
- **Insights' Card Detail:** `key={cardId}`. Going back to a loaded card used to reuse the page.
- **FRAME-PER-CARD:** `native.ts` and `runtime.ts` are main's side of every hunk. New tests: no page gets another card after an undo, a bury, or
  a rebuilt queue with or without the card on stage.
- **FRESH-SCREENS-CDE-r2, finding 1:** `audio:stop` also cancels a playlist that is due once the card is drawn, and `keepAudio` is not sent when
  autoplay goes off. A page that left has no speech engine, so it can't speak either (tested with a message from the leaving page).

## Tests changed
- `inspector-edit.test.tsx` and `mathjax.spec.ts` asked for one frame per row; G2 decides the opposite, and they now ask for a new one.
- `CardFrame.test.tsx`: two tests of the box's look became one that the core's HTML goes out unchanged. The look is tested in the core
  (`typed_answer_tests.rs`) and in `type-answer.spec.ts`.
- `Reviewer.typed.test.tsx`: its helper connects each new page.

## Cost, ms (built app, 20 row changes, 16 cards; before = BATCH-291; load average 10 to 17)
| | Chromium before, median / p95 | after | WebKit before | after |
|---|---|---|---|---|
| Study, formula cards, one every 2 s | 13 / 21 | 13 / 30 | 37 / 94 | 33 / 71 |
| Study, every 0.7 s | 12 / 22 | 22 / 57 | 179 / 408 | 31 / 38 |
| Study, every 0.25 s | 14 / 16 | 11 / 22 | 520 / 1148 | 52 / 218 |
| Browse preview, formula row | 74 / 196 | 173 / 261 | 154 / 263 | 204 / 419 |
| Browse preview, plain row | 54 / 144 | 163 / 446 | 207 / 314 | 162 / 199 |

- Study: from the answer key to the next card drawn, formula included. The prefetch hides the load of MathJax.
- Browse: from the arrow key to the card drawn. Over 150 ms in the median, with and without a formula. The table itself doesn't wait for it.

## For others
- ADR-0006 and DESIGN_SYSTEM §5.3 should say: "Every card gets a frame page of its own."
- The card types of one note type share a frame in Note Types' preview; another note type gets a new one.
