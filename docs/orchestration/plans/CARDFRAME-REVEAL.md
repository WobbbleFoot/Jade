# CARDFRAME-REVEAL — approved plan (ui-study a18773d4a7355ec0c phase 1, 2026-11-30)

## Approach (the agent's plan, as amended by apple-designer and the master)
- `<hr id=answer>` is the split point. It is Anki's convention and ours (`stock_tests.rs:69`; `runtime.ts:117`). A reveal means the previous render was side=question and the new render is side=answer. Answer→answer re-renders and a first render that is already the answer do **not** animate.
- **Targets:** the following siblings of `#answer`, then of each ancestor up to `#qa`, skipping `<script>`, `<style>` and `<link>`.
- **The motion (amended): a fade only.** WAAPI `opacity` from 0 to the node's own value, 120 ms, ease-out, `fill: "backwards"`, **no translate**. It is the same under Reduce Motion: an opacity fade is what Reduce Motion keeps everywhere in the app (`theme.css`). `Element.animate` is feature-detected.
- **Bare text runs** (the plain-field case) get a temporary wrapper:
  - it is an unknown hyphenated element, **not a `<span>`** (note-type CSS often styles `span`); no class, id or inline style;
  - whitespace-only text nodes are not wrapped;
  - unwrap on finish or cancel by moving whatever children the wrapper holds back in place, then removing it; **no `normalize()`**.
- **No new protocol field.** With no lift, Reduce Motion needs no difference, so `RenderPayload` is unchanged and there is no CCR.
- **Timing:**
  - the answer side's height is reported **before** the fade starts, as today, and a height report never waits for the fade (no translate, so no size change and no `reportSize` deferral);
  - the animations are created in the same task that un-hides the answer side, so no painted frame shows the answer at full opacity first;
  - a new render during a running fade cancels it and leaves no wrapper.

## Tests first (`runtime.test.ts` with a fake `animate`; `CardFrame.test.tsx`)
- question→answer with `#answer` fades the following elements (120 ms, ease-out, opacity only, fill backwards); the hr and the question are untouched; a nested `#answer` fades the ancestors' later siblings;
- a bare text run is wrapped in the custom element, and after the fade the answer's `innerHTML` equals a render with no fade **and the original text node is the same node object**;
- whitespace-only nodes are not wrapped;
- a re-render during a running fade (an answer within 120 ms, an edit refresh) leaves no wrapper;
- no animation and no wrapper for: answer→answer; a first render that is the answer; no `#answer` (cloze, image occlusion); a missing `Element.animate`;
- unchanged and tested: `onDrawn`, `onHeight` with `answerTop`, `data-ready`, audio/TTS autoplay at reveal, keys during the fade (1–4 answer at once), answer → next card < 50 ms.

## Screenshots
- First check whether Playwright's `animations: "disabled"` reaches the frame, or whether any screenshot or axe check can catch the fade. Prove it either way: a red proof if it can.
- **Only if it can:** one granted change, to `waitForCardFrames` in `app/e2e/gallery-helpers.ts`. Also wait until no card frame has a running finite animation (the `waitUntilSettled` rule). No fixed sleep, no longer timeout, no `openSection` or emulation change.
  - That counts as an `openSection`-class change: one `gallery.visual` run with `PW_VISUAL=1`, 2 workers, zero differences, no baseline update, on the final commit. The diff goes to apple-designer before merge.
  - Name every spec that screenshots or axe-checks a reviewer after a reveal.
- Note: `waitForCardFrames`' 300 ms stillness window outlasts 120 ms by luck, not as a guard.

## Answers (PLAN-OK, master + apple-designer, 2026-11-30)
1. Fade only (apple-designer withdrew the 4 px lift; the spec line is corrected in AW-PRIM's docs commit).
2. Bare text: (a) with the four conditions above.
3. Reduce Motion: the same fade. **No `reduceMotion` field and no CCR** (the master agrees; the ADR-0006 boundary stays as it is).
4. Screenshots: the state wait above, conditional, red-proved first.
5. No parity or security objection: card HTML/CSS untouched, the final DOM is identical, no new message, capability or CSP change. Effort medium. Wanted before AW-GATE.
