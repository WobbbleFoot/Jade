# CARDFRAME-REVEAL report

## Summary
- Branch `agent/ui-study/CARDFRAME-REVEAL` from `a0fea28` (worktree was already there). One commit `95a6492`, plus this report and notes.
- When the answer is shown, the section below `<hr id=answer>` fades in inside the sandboxed frame: WAAPI `opacity` 0 to the node's own value, 120 ms, ease-out, `fill: "backwards"`, no translate, identical under Reduce Motion. `Element.animate` is feature-detected.
- Targets: later siblings of `#answer` and of each ancestor up to `#qa`, minus script/style/link. Bare text runs get a temporary `<athena-reveal>` (no attributes); whitespace-only text is not wrapped; unwrap moves the children back (no `normalize()`), so the text node is the same object.
- Created in the render task right after `innerHTML` and scripts, before the size report and before any paint. Height/`drawn`/`answerTop` never wait for the fade. A new render cancels it and leaves no wrapper.
- Triggers only for question -> answer renders with an `#answer`. None for answer -> answer, a first render that is the answer, cloze, image occlusion, or no `Element.animate`.
- No change to `RenderPayload`, allowlist, CSP, sandbox or card HTML/CSS. No CCR.

## Screenshot / axe proof (done first)
- Probe spec (throwaway, deleted) on `study-reviewer`, real Chromium, Space to reveal:
  - 2 running animations in the active frame right after the reveal (the fade works in the real browser).
  - `page.screenshot({animations: "disabled"})` then left 0 animations: **Playwright's disabled animations reaches the sandboxed frame**, so `toHaveScreenshot` cannot catch the fade.
  - axe with the fade paused at 60 ms (about half opacity): **`color-contrast` on `.back, .example` inside the frame**. So axe can catch it (red proof). (A second probe run found the fade already finished by the time it looked: the window is 120 ms.)
- Conditional grant used: `waitForCardFrames` in `app/e2e/gallery-helpers.ts` now also `expect.poll`s until no child frame has a running finite animation. No sleep, no timeout change, no `openSection` or emulation change.
- Specs that screenshot or axe a reviewer after a reveal:
  - `gallery.visual.spec.ts` and `gallery.a11y.spec.ts` for `study-reviewer-answer` and `study-reviewer-worst` (the demo reveals on mount). Both call `waitForCardFrames`.
  - `image-occlusion-review.spec.ts` (screenshots and axe after Space): IO has no `#answer`, so no fade.
  - `insights/insights-flow.spec.ts`: `axeViolations` right after clicking "Show answer" on the Card level, **without `waitForCardFrames`**. Not my path and not covered by the grant: a small race window (axe runs after two `expect`s, likely over 120 ms). Master: add `waitForCardFrames` before that scan if it ever flakes.
  - `a11y/keyboard.flows.spec.ts` presses Space but does not scan.
- `gallery.a11y.spec.ts -g study-reviewer`, 2 workers: 15 passed.
- The diff of `waitForCardFrames` goes to **apple-designer** before merge.

## Tests (runtime.test.ts, +8, fake `animate`)
Red proof: with `startReveal` disabled 7 of the 8 failed (the 8th, "no animation" cases, passes by construction); green after.
- fades `a`, `b` after `#answer` with 120 ms, ease-out, opacity-only keyframe, fill backwards; hr/question untouched;
- nested `#answer` fades the ancestors' later siblings, skipping script/style/link;
- bare text wrapped, `innerHTML` after fade equals the no-fade render, same text node object;
- whitespace-only not wrapped;
- re-render mid-fade cancels and leaves no wrapper;
- none for answer->answer, first-render answer, no `#answer`, missing `animate`;
- `drawn` carries `answerTop`, no animation cancelled by the report; autoplay at reveal; trusted key forwarded during the fade.
- Existing `CardFrame.test.tsx`, Reviewer/StudyScreen tests (245 tests in `card-frame` + `features/study`) pass unchanged. Answer -> next < 50 ms is unchanged by construction (the fade only calls `animate`, no waiting); the existing perf test was not altered.

## Gates
- `just check-fast`: OK (eslint, prettier, tsc, related vitest 41 passed). Prettier needed one `--write` on the first run.
- Quick gate (`--paths` the 3 changed files): G0 PASS, G1 PASS (vitest 41), G8 PASS. No SKIP, no FAIL.
- `gallery.visual` on commit `95a6492`: `PW_VISUAL=1`, 2 workers, started 11:14 UTC (`date -u`), 416 passed in 17.4 min, zero differences, no baseline updated. BATCH-18's G6 was not checked for overlap.
- Product rename (Jade): no user-visible string added; `athena-reveal` is an internal element name.

## Notes / surprises
- A refused compound Bash command runs nothing: my first test append silently did not happen until I grepped. Logged in notes.
- `animations: "disabled"` is only applied at screenshot time; it does not stop the fade for axe.
