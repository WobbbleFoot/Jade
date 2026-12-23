# CARD-BASE-CSS report (audit 54, 57) · ui-study · base lane/base-study cbb2dfa1

## Summary
Imported cards are laid out as in Anki: masks lie over the picture, replay icons are 40 px, big pictures fit, lists and
code start at the edge, night colours beat a deck's day colours. A deck's own CSS still wins.

## What changed
1. **Masks over the picture** (frame.html, image-occlusion.ts `fitContainer`). The script gives a block container the
   picture's `aspect-ratio`; the picture and the canvas then fill it.
   *Smaller than the plan:* an `inline-block` container (Jade's note type) and a broken picture are left alone.
   Jade's own question card is pixel-identical.
2. **Big pictures, replay icons, lists, rules, buttons** (frame.html, runtime.ts). No `95vh` limits (Q2 = A).
   Q3 fits: a table or code line that would be cut off scrolls sideways (runtime.ts `scrollWide`); others are untouched.
   Type-in box: centred, in the field's font and size, copied from the answer by `CardFrame.buildRenderPayload`.
3. **Night colours** (frame.html): `body.nightMode` uses `--jade-card-bg/fg`; LaTeX images and drawings are inverted.
   ANKI_ANALYSIS §11.4 and §14 say so.

## Fix round (review of 7c3d38ba; all three findings were right)
1. **A Jade note type's edited night block wins again**: `body.nightMode` reads `--card-bg/fg` first, then the app's.
2. **Hidden tables and code stay hidden** next to a wide one (`scrollWide` skips what has no width).
3. **Right-to-left cards scroll too**: the first check also asks `#qa`, which counts overflow on the left. The check
   stays, so a table in a deck's own scrolling box is left alone (new control test).
4. Missing part: the table test now also runs at text size 1.5. It passed before the fix: no bug there.
- Red without the fix: 3 failed in each of Chromium and WebKit. Green: card-base.spec 30 of 30 (15 in each). With only
  the night line taken back: its test fails again in both. Unit: card-frame 208 passed.
  tsc, eslint and prettier clean.

## Evidence (first round)
- Red on the old code: card-base.spec 14 failed, 10 passed (7 tests in each of Chromium and WebKit). The 10 are controls
  and the pictures. Unit: 4 failed, 204 passed.
- Green: card-base.spec all pass in Chromium and WebKit, under the shipped frame CSP, with Anki's own occlusion CSS and
  the core's stock CSS read from the repo. Unit: card-frame, study and mock 789 passed.
- WebKit on a loaded machine: reveal (2), type-answer (1) and card-media (1) failed, then passed on a rerun (card-media
  after two failures). card-frames "every card change is timed" **fails on the base too**.

## Tests changed
- `type-answer.spec.ts`, `image-occlusion.test.ts`, `runtime.test.ts`, `CardFrame.test.tsx`: tests added, none edited.
- `card-base.spec.ts` (new here), fix round: the table test gains size 1.5, an 8-column table and a "nothing past the
  edge" check; the host page now declares UTF-8.
- 15 baselines rebased, each cause seen before and after: `study-reviewer-answer*`, `-worst*`, `io-answer*` (margins),
  `study-reviewer*-dark` (night background), `insights-card*` (a long word now wraps).

## Not run
- Fix round: the other browser specs and the gallery pictures were not run again; no new pictures.
- The proof in the real app's webview (`card_media_proof.rs`): platform's file, needs its OK.
- The other gallery pictures (only sections matching reviewer, insights-card, notetypes, editor, browser, add-window,
  occlusion ran). No Rust was touched or run.

## Known limits
- In dark mode a card with a user's own `.card` background loses it, as in Anki (Q1). Exception: CSS that sets a
  variable named `--card-bg` or `--card-fg` for day only keeps that colour at night.
- A type field that is only on the question gets 20 px and the card's font: the answer carries no font for it.
- A table that scrolls keeps doing so if the window is widened, until the card is drawn again.

## For the master
- Add `card-base` to the `study[\\/](…)` list of the `webkit` project in app/playwright.config.ts (not my path);
  until then CI runs it in Chromium only.
- IO-PARITY edits image-occlusion.ts too: mine is `fitContainer` and the `start` lines in `setupImageOcclusion`.

## Pictures (first round; worktree wf_c827ada2-4bb-1, .claude/tmp/pictures/)
`before/` and `after/`, light and dark: anki-occlusion-question/-answer, jade-occlusion-question/-answer, photo-2000px,
tall-picture, two-sounds, list-hr-pre, wide-table-and-code, anki-basic. `typebox/type-box-*.png` (light only).
