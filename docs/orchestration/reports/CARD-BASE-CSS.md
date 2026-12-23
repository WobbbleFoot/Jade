# CARD-BASE-CSS report (audit 54, 57) · ui-study · base lane/base-study cbb2dfa1

## Summary
Imported cards are laid out as in Anki: masks lie over the picture, replay icons are 40 px, big pictures fit, lists and
code start at the edge, night colours beat a deck's day colours. A deck's own CSS still wins.

## What changed
1. **Masks over the picture** (frame.html, image-occlusion.ts `fitContainer`). The script gives a block container the
   picture's `aspect-ratio`; the picture and the canvas then fill it.
   *Differs from the plan, smaller:* an `inline-block` container (Jade's note type) and a broken picture are left
   alone, instead of getting an inline width and a `static` picture. The absolute rule applies only under
   `:where([data-jade-fit])`, which adds no weight. Jade's own question card is pixel-identical.
2. **Big pictures, replay icons, lists, rules, buttons** (frame.html, runtime.ts). No `95vh` limits (Q2 = A).
   Replay icon: a white disc behind the triangle; it was not visible at all before (see the before picture).
   Q3 fits: a table or code line that would be cut off scrolls sideways (runtime.ts `scrollWide`, 13 lines, 6 of CSS)
   and takes the keyboard. Ones that fit are untouched; the height is right in the first `drawn`.
   Type-in box: centred, in the field's font and size. The core writes these only on the answer's placeholder, so
   `CardFrame.buildRenderPayload` copies them to the question's box; no core or protocol change.
3. **Night colours** (frame.html): `body.nightMode` uses `--jade-card-bg/fg`; LaTeX images and drawings are inverted.
   ANKI_ANALYSIS §11.4 and §14 say so.

## Evidence
- Red on the old code: card-base.spec 14 failed, 10 passed (7 tests in each of Chromium and WebKit). The 10 are controls
  and the pictures: Jade's own card, a broken picture, a deck's sizes winning. Unit: 4 failed, 204 passed.
- Green: card-base.spec all pass in Chromium and WebKit, under the shipped frame CSP, with Anki's own occlusion CSS and
  the core's stock CSS read from the repo. Unit: card-frame, study and mock 789 passed; card-frame, gallery and
  card-detail 256 passed after the last edit. tsc and eslint clean; prettier clean on the app files.
- Study, occlusion, card-frame and card-media specs in Chromium: only the two io-answer pictures differed (rebased).
- WebKit, first run on a loaded machine: 5 failed.
  - reveal (2) and type-answer (1): time-outs, passed on the second run.
  - card-media "finds its media": failed twice, then 8 of 8 with this change and 8 of 8 on the base. Taken as load.
  - card-frames "every card change is timed": **fails on the base too** (same missing probe line). Not this step.

## Tests changed
- `type-answer.spec.ts`, `image-occlusion.test.ts`, `runtime.test.ts`, `CardFrame.test.tsx`: tests added, none edited.
- 15 baselines rebased, each cause seen in a before/after of its group: `study-reviewer-answer*`, `-worst*`, `io-answer*`
  (rule and button margins), `study-reviewer*-dark` (night background, 32 to 52 px), `insights-card*` (a long unbroken
  word now wraps, so its card is taller).

## Not run
- The proof in the real app's webview (`card_media_proof.rs`): platform's file, needs its OK.
- The other gallery pictures (only sections matching reviewer, insights-card, notetypes, editor, browser, add-window,
  occlusion ran). No Rust was touched or run.

## Known limits
- In dark mode a card with a user's own `.card` background loses it, as in Anki (Q1).
- A type field that is only on the question gets 20 px and the card's font: the answer carries no font for it.
- A table that scrolls keeps doing so if the window is widened, until the card is drawn again.
- Mask colours and shapes are IO-PARITY's; the pictures show today's.

## For the master
- Add `card-base` to the `study[\\/](…)` list of the `webkit` project in app/playwright.config.ts (not my path). Until
  then CI runs the spec in Chromium only; I ran WebKit with a scratch config.
- IO-PARITY edits image-occlusion.ts too: mine is `fitContainer` and the `start` lines in `setupImageOcclusion`.

## Pictures (this worktree, .claude/tmp/pictures/)
`before/` and `after/`, light and dark: anki-occlusion-question/-answer, jade-occlusion-question/-answer, photo-2000px,
tall-picture, two-sounds, list-hr-pre, wide-table-and-code, anki-basic. `typebox/type-box-*.png` (light only).
