# Report STUDY-WIRE-A2 — type in the answer, in Study
**Agent:** ui-study · **Branch:** agent/ui-study/STUDY-WIRE-A2 · **Base:** main@ba2f941a
**Status:** DONE, connected to A1 (f3715a5e) and merged with main c7b81ebb. The quick gate line is in Checks.

## Summary
- **Typed text:** kept per card in the session, outside the snapshot. ↩ in the box, Space, Show Answer and the Study menu all reveal with it. Undo and the next card clear it. An edit while the answer shows is compared again with the new text.
- **Comparison:** `StudyApi.typedAnswer(answerHtml, typed)` fills the answer before the reveal, so there is one render and one `drawn`. `CardFrame` takes it as `answerHtml`; the card object is untouched. A failed call reveals without it.
- **Frame:** new `focus` message, and `keepTyped` on a redraw of the same question. ↩ is ignored during IME composition (`isComposing` or key code 229) and while held. A box without a label is named "Type the answer". The styles are the designer's, in `frame.html` before the note's CSS.
- **Focus:** the box gets it once per card when drawn, not from another control, and only after an open sheet or the palette has closed. After ↩ it goes to Good.
- **Status line:** the approved wording, plain text from the tokens.
- **Connected:** `ipcStudyApi.typedAnswer` calls `render_typed_answer`; the status line follows A1's token rules. One addition: an expected answer with no text (only a picture) says "Answer shown" only.
- **WebKit:** no script may focus the box in a frame the user hasn't acted in. There the frame gets the focus, and the first key that types goes into the box (`refused` in runtime.ts). The caret shows from that key on. An input method can't start on it: in that frame the first key arrives as a plain letter (S).
- **Cap:** typed text over 10,000 characters is dropped by the host (`MAX_TYPED`; the limit existed, unnamed). The frame trims to it, so a long paste can still be submitted.

## Checks
- Vitest: `src/card-frame src/features/study src/i18n src/features/insights src/features/browse` 1087 passed, before the last small refactor (`hasTypeBox` moved to `protocol.ts`). After it: card-frame, `study/session*` and `Reviewer.typed` ran, 265 of 266; the one failure was the new CardFrame test's key order, since fixed (CardFrame.test 31 passed).
- `tsc` and eslint clean on the changed files.
- Quick gate at 0fb7e8f1 (my own files, two workers), its first complete run: `GATES quick: PASS G0 G8 · SKIP — · FAIL G1 (691s)`. All 3373 tests in 163 files passed. G1 fails on one unhandled error outside this step: `features/add/api.ts:472` calls `setCheck` from a timer after `features/add/add-switch.test.ts` was torn down ("window is not defined"). Follow-up for the owner of `features/add`. Two earlier runs were stopped by me for memory; the first was started at 5.7 GB, under the 6 GB floor. The master runs the gate from now on.
- Guards proved by removing them: the held ↩ on Good, the active-slot check and the "card has a box" check each turn a test red.
- After the 2 s limit (red, then green): `study/session*` and `Reviewer.typed` 93 passed; `tsc`, eslint and prettier clean on the two files. G1 was not tried again: 5.2 GB available, under the 6 GB the master asked for. **G1 is still open.**
- Playwright slot, 2026-12-22 (ET), 2 workers, one spec at a time:
  - **Focus probe: its WebKit result was WRONG.** It passed 8 of 8, but Playwright's `evaluate` counts as a user gesture in WebKit and `postMessage` carried it into the frame. In the app WebKit refuses the focus (traced: `userActivation` false, refused for 1 s of retries; the same call from `evaluate` works). The fallback is therefore needed and built.
  - `study/reveal` 8 of 8, `study/reviewer` 5 of 5, `study/card-fill` 6 of 6.
  - `study/card-frames`: Chromium 2 of 2, WebKit FAILED once ("the probe's card line" missing at change 3). Repeated 6 times in WebKit: my branch failed 2, `app/src` of newer origin/main failed 4, same message. It is not from this branch.
  - `study/type-answer`: first run 0 of 12, and it found two real bugs: focus was left on the screen's hidden h1, and the WebKit refusal above. After the fixes 12 of 12. The WebKit forced-colours case is now skipped: its pictures were identical to the light ones, since Playwright's WebKit ignores that emulation. NOT rerun after merging f3715a5e and c7b81ebb.
- **Gallery height (P15.04g regression):** the status `<p>` is absolute and had no positioned parent inside the scroller. Fixed with `relative` on the card area. `study/status-region.spec.ts`: 1219 vs 873 px before, equal after. `study-reviewer-worst` failed in all 3 looks before; all 19 `study-reviewer*` pictures match after, none updated.

## Security round (master, 2026-12-23), on master/BATCH-241
- **T1, forged submit (medium), fixed.** My plan accepted a forged `typeAnswer` as "can only reveal its own answer". That missed the focus hand-off: a reveal moves focus to Good, so the user's next keys act in the app. `submit` now counts only on the private key port, and the frame sends it only for a trusted ↩. On the window only the text is read. Red first: "a forged submit on a card with a box…" was revealed. The e2e spec has the same attack plus a scripted ↩, in both engines.
- **T3, the Undo chip, fixed.** `AnswerResult.undoStep` is kept (`session.lastAnswerStep()`), and the chip passes it as `onlyStep`. With something newer done, nothing is undone and the "Something newer was done since" toast shows. An answer with no step undoes nothing. Z and Edit > Undo are unchanged. Red first: the chip had passed `null`.
- **T1 again (researcher), fixed.** The private port and `isTrusted` held, but `onKey` read the event through built-ins the card can replace. `card-frame/native.ts` takes the natives before any card script runs, and `onKey` uses nothing else: event target, key, repeat, composing, key code, modifiers, element name and id, contenteditable, the input's value, slice, preventDefault, focus, querySelector, activeElement, body. STUDY-WIRE-B can add the click getters there.
- **Found on the same path: focus can reach the app without any forged submit.** Three ways, all shown with real key presses in Chromium and WebKit, all with the same result (the user's next keys grade or act in the app):
  1. A script blurs the box. The next Space is then a reviewer key and revealed the card, and my hand-off moved focus to Good on any reveal. Now it moves only after a real Enter in the box.
  2. `parent.focus()`, which a cross-origin frame may call.
  3. A second forged `ready`: the host replaces the frame, and focus falls to the page.
  For 2 and 3, on type-in cards only (`useCardKeepsKeys` in Reviewer.tsx): if the focus was last in the card and no press or focus change here moved it, a key that arrives in the app is swallowed and focus goes back. Tab may leave. The user loses that one key.
- **KEYS-GUARD merged (168b2ce7):** the frame's `code` and its Mod+B / Mod+F check are read natively too, with plain comparisons instead of regular expressions and `toUpperCase`, which a script can replace. Two more attacks: keys that claim to be Ctrl+B in the box, and Ctrl+1 (flag) outside it.
- **Checks of this round** (42499ead and the test fixes after it): e2e "a hostile card" and the main typing tests pass in Chromium and WebKit. Red before the fix, in both engines, for the first 11 attacks. The two chord attacks were shown red by reading `key`, `code` and `ctrlKey` from the page again: both in Chromium; in WebKit, which runs as macOS, only Mod+B went red, and for its `key` lie, because that change left `metaKey` native. The host guard was shown needed by removing it (unit test).
- Frame unit tests: an earlier test's frame stops trusting keys when the next is set up, because all share one document. No assertion changed.
- **Checked, no change needed:** `postKey` is `postMessage` bound at boot; messages are plain literals; the port is transferred before any card script; `isTrusted` can't be redefined. A card's capture listener runs before ours and can stop a key or change the box's text, but not what key it was.
- **Left open, for the master:** (a) with the box blurred, digits go through the frame's own rules (250 ms, A-P11.04), so a card can still get one typed digit counted as a grade after it has been revealed; (b) on ordinary cards 2 and 3 also move keys to the app, where the 250 ms rule and the frame's forbidden keys don't apply. Older than this step, and there the keys are meant for the reviewer; (c) an input inside a card's shadow root isn't seen as a text field, so what is typed there counts as reviewer keys (older too).
- **T1 tests:** 13 attacks in `study/type-answer.spec.ts`, "a hostile card", including the researcher's own combination. On the old code the user's "a 3" graded the card.
- Existing tests changed: `CardFrame.test` "surfaces type-in and links…" expects `("dog", false)` for a window message with `submit: true` (it expected `true`; stricter). `runtime.test` "posts the type-in answer…" expects ↩ on the key channel, not the window (stricter). The A2 tests that press ↩ now do it on the port.

- Checks of this round: `study` + `card-frame` 756 passed after both fixes. Then one lint-only change (`useReviewerActions` returns an object); after it tsc, eslint and the touched test files pass. `study/type-answer` 13 of 13 in Chromium and WebKit, run just before that change. The pictures were retaken in that run and are identical. Full run: GitHub.

- Designer: `.typeMissed` has `text-decoration-skip-ink: none`, with a forced-colours test (red: `auto`). The five "wrong" pictures are retaken; the other ten came out identical. `frame.html` is the only copy of these styles.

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
2. The box's text is accepted from the window channel, only from the active slot, on the question side, for a card with a box. A script can therefore change the text that is compared. It can't submit it (T1 below).
3. **Known difference from Anki, after v1 (master):** text a card's own script puts in the box without an `input` event (an on-screen keyboard deck) is not compared; Anki reads the box at reveal.
4. A comparison that hasn't answered within 2 s (`COMPARE_LIMIT_MS`) counts as failed: the answer shows without it and a late result is dropped (master).
5. "Type the answer" is an English string in `frame-strings.ts`, like the frame's other labels.

6. The wrong answer in the e2e spec is A1's `dashes_only_for_pure_insertions` HTML verbatim. That test asserts no tokens, so I wrote them from the same runs in the core's documented order.

## Screenshots
`docs/orchestration/reports/assets/STUDY-WIRE-A2/type-answer-<engine>-<look>-<state>.png`: Chromium light, dark and forced; WebKit light and dark; each wrong, right and empty.

## Requests to master
- CARD-BASE-CSS: the box's centring, font and size.
- Follow-up: `card-frames.spec.ts` is unreliable in WebKit on a loaded machine (main too).

## Risks noticed
- Check typing into the first card once in the real Linux app (WebKitGTK), with an input method too.
