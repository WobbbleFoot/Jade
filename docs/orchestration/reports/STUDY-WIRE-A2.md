# Report STUDY-WIRE-A2 — type in the answer, in Study
**Agent:** ui-study · **Branch:** agent/ui-study/STUDY-WIRE-A2 · **Base:** main@ba2f941a
**Status:** PARTIAL. Everything that needs neither a Playwright slot nor A1 is built. Open: the WebKit focus probe, the e2e run with the pictures, and the switch to the real binding.

## Summary
- **Typed text:** kept per card in the session, outside the snapshot. ↩ in the box, Space, Show Answer and the Study menu all reveal with it. Undo and the next card clear it. An edit while the answer shows is compared again with the new text.
- **Comparison:** `StudyApi.typedAnswer(answerHtml, typed)` fills the answer before the reveal, so there is one render and one `drawn`. `CardFrame` takes it as `answerHtml`; the card object is untouched. A failed call reveals without it.
- **Frame:** new `focus` message, and `keepTyped` on a redraw of the same question. ↩ is ignored during IME composition (`isComposing` or key code 229) and while held. A box without a label is named "Type the answer". The styles are the designer's, in `frame.html` before the note's CSS.
- **Focus:** the box gets it once per card when drawn, not from another control, and only after an open sheet or the palette has closed. After ↩ it goes to Good.
- **Status line:** the approved wording, plain text from the tokens.
- **Not connected yet:** `ipcStudyApi` has no `typedAnswer` until A1's binding exists, so the app reveals typed cards without a comparison today.

## Ordinary cards
Same reveal in the same task, no call, no focus request, the same render payloads. Tests: "an ordinary card reveals at once…" (session), "never for a card without a box…" (Reviewer), "sends an ordinary card exactly what it always did" (CardFrame). The motion and jitter Playwright specs (`study/reveal`, `reviewer`, `card-frames`, `card-fill`) are unchanged and NOT RUN: they need a slot.

## Existing tests changed
| Test | Change | Why it isn't weaker |
|---|---|---|
| runtime.test.ts "posts the type-in answer on input and on Enter" | the line "the box has focus after a render" is gone | the frame must no longer do that. "takes focus only when the host asks…" asserts both halves |

The plan also listed runtime.test.ts:294-306 (links) and CardFrame.test.tsx:192-205: neither needed a change. `test-fixtures.ts` only gained options.

## Decisions & assumptions
Owner answers applied: A-P11.04 (the 250 ms frame grade gate is untouched).
Skills loaded: tdd, accessibility-compliance, verification-before-completion.
1. Designer's message replaces answer 5: strike and underline marks, plus the reference's two `#typeans` rules.
2. `typeAnswer` counts only from the active slot, on the question side, for a card with a box. A script on such a card can still post one: it can reveal its own answer, never grade.
3. The box's text is what its `input` events reported. Text a card script writes without that event (an on-screen keyboard deck) is missed; Anki reads the value at reveal.
4. No time limit on the comparison: a call that never returns would hold the reveal. A failed one does not.
5. "Type the answer" is an English string in `frame-strings.ts`, like the frame's other labels.

## Requests to master
- Slots, listed in the final message.
- When A1 is merged: add `typedAnswer` to `ipcStudyApi`, and `mockTypedAnswer` as the mock's handler.
- After the probe: delete `type-answer-probe.spec.ts` and its entry in `playwright.config.ts`.

## Risks noticed
- WebKit may refuse to focus a frame the user hasn't touched. The fallback in the plan is not built.
