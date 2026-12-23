# Report STUDY-WIRE-A2 — type in the answer, in Study
**Agent:** ui-study · **Branch:** agent/ui-study/STUDY-WIRE-A2 · **Base:** main@ba2f941a
**Status:** PARTIAL. Everything that needs neither a Playwright slot nor A1 is built. Open: G1, the switch to A1's binding, and then the `type-answer` e2e run with the pictures.

## Summary
- **Typed text:** kept per card in the session, outside the snapshot. ↩ in the box, Space, Show Answer and the Study menu all reveal with it. Undo and the next card clear it. An edit while the answer shows is compared again with the new text.
- **Comparison:** `StudyApi.typedAnswer(answerHtml, typed)` fills the answer before the reveal, so there is one render and one `drawn`. `CardFrame` takes it as `answerHtml`; the card object is untouched. A failed call reveals without it.
- **Frame:** new `focus` message, and `keepTyped` on a redraw of the same question. ↩ is ignored during IME composition (`isComposing` or key code 229) and while held. A box without a label is named "Type the answer". The styles are the designer's, in `frame.html` before the note's CSS.
- **Focus:** the box gets it once per card when drawn, not from another control, and only after an open sheet or the palette has closed. After ↩ it goes to Good.
- **Status line:** the approved wording, plain text from the tokens.
- **Not connected yet:** `ipcStudyApi` has no `typedAnswer` until A1's binding exists, so the app reveals typed cards without a comparison today.

## Checks
- Vitest: `src/card-frame src/features/study src/i18n src/features/insights src/features/browse` 1087 passed, before the last small refactor (`hasTypeBox` moved to `protocol.ts`). After it: card-frame, `study/session*` and `Reviewer.typed` ran, 265 of 266; the one failure was the new CardFrame test's key order, since fixed (CardFrame.test 31 passed).
- `tsc` and eslint clean on the changed files.
- Quick gate: G0 PASS, G8 PASS, **G1 NOT COMPLETED**. I stopped its Vitest twice (245 s and 110 s in, no test had failed) because available memory fell to 3.4 GB and 2.7 GB. The log says "G1 FAIL" for that reason. The first run was started at 5.7 GB available, under the 6 GB floor: my mistake.
- Guards proved by removing them: the held ↩ on Good, the active-slot check and the "card has a box" check each turn a test red.
- After the 2 s limit (red, then green): `study/session*` and `Reviewer.typed` 93 passed; `tsc`, eslint and prettier clean on the two files. G1 was not tried again: 5.2 GB available, under the 6 GB the master asked for. **G1 is still open.**
- Playwright slot, 2026-12-22 (ET), 2 workers, one spec at a time:
  - **Focus probe:** 8 of 8. Focusing the iframe first, then the box, works in Chromium and WebKit, with and without a click on the page before it, so the fallback isn't needed. In Chromium the frame can't take focus by itself. In WebKit it can, so the old focus on every render could have taken it for a prefetched card. The probe is deleted (it is in 5cfd94eb). Playwright's WebKit is not the WebKitGTK webview itself.
  - `study/reveal` 8 of 8, `study/reviewer` 5 of 5, `study/card-fill` 6 of 6.
  - `study/card-frames`: Chromium 2 of 2, WebKit FAILED once ("the probe's card line" missing at change 3). Repeated 6 times in WebKit: my branch failed 2, `app/src` of newer origin/main failed 4, same message. It is not from this branch.
- **Gallery height (P15.04g regression):** the status `<p>` is absolute and had no positioned parent inside the scroller. Fixed with `relative` on the card area. `study/status-region.spec.ts`: 1219 vs 873 px before, equal after. `study-reviewer-worst` failed in all 3 looks before; all 19 `study-reviewer*` pictures match after, none updated.

## Ordinary cards
Same reveal in the same task, no call, no focus request, the same render payloads. Tests: "an ordinary card reveals at once…" (session), "never for a card without a box…" (Reviewer), "sends an ordinary card exactly what it always did" (CardFrame). The motion and jitter Playwright specs (`study/reveal`, `reviewer`, `card-frames`, `card-fill`) are unchanged and ran in the slot (above): no motion or height change, apart from the WebKit `card-frames` failure that the base has too.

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
3. **Known difference from Anki, after v1 (master):** text a card's own script puts in the box without an `input` event (an on-screen keyboard deck) is not compared; Anki reads the box at reveal.
4. A comparison that hasn't answered within 2 s (`COMPARE_LIMIT_MS`) counts as failed: the answer shows without it and a late result is dropped (master).
5. "Type the answer" is an English string in `frame-strings.ts`, like the frame's other labels.

## Requests to master
- Slots, listed in the final message.
- When A1 is merged: add `typedAnswer` to `ipcStudyApi`, and `mockTypedAnswer` as the mock's handler.
- Follow-up: `card-frames.spec.ts` is unreliable in WebKit on a loaded machine (main too).

## Risks noticed
- The focus result is from Playwright's WebKit. Check once in the real Linux app.
