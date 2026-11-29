# Report REVIEWER-SHOT-STABLE — the card frame says "ready" before the card is drawn; reviewer screenshots race it
**Agent:** ui-study · **Branch:** agent/ui-study/REVIEWER-SHOT-STABLE · **Head:** see `git log -1` (the report is part of the last commit) · **Base:** master/BATCH-7@90a2001
**Status:** DONE (stability numbers below; two items for the master: baselines to regenerate, one stale-copy finding)

## Summary
- **Root cause was two races, not one.** (1) `data-ready` was set by the frame's `ready` message (frame booted), 15-100 ms before the card was rendered and sized (`true:0px` states in a sampled trace), so the screenshot spec's wait passed while the reviewer still showed its skeleton. (2) Playwright's `fullPage` screenshot resizes the page viewport to 1x1 and back. At 1 px the card re-wraps (404 px tall instead of 171 px), the frame reported that height, the host stretched the stage, and the capture that follows the restore landed inside the ~15 ms the host takes to follow the frame back. The two stable states of `study-reviewer-answer` (219 px vs 453 px card panel, always 155708 differing pixels) are the settled state and that transient. The committed dark baseline holds the transient. A third race appeared only under CPU load (see "scroll to answer").
- **One honest signal: `data-ready` now means DRAWN.** The host numbers every render (`RenderPayload.seq`), the frame echoes it in a new `drawn {seq, height, answerTop}` message sent when HTML, scripts, MathJax, fonts and images are in (images capped at 1.5 s) and the size is measured. The host sets height, `data-ready` and `onDrawn(card)` from that one message (one React update). The frame iframe stays `opacity: 0` until it has drawn the current card, so a previous card's pixels never show. `booted` (the old `ready`) is internal.
- **The reviewer uses the same signal:** `CardStage` shows its skeleton until `onDrawn` reported the active card (`Reviewer.tsx`, replaces the `height === 0` test). Users could see: a frame at zero height (collapsed card area, other screens), and, when answering fast, a slot that had just been given a new card still showing the previous card's pixels. Both are fixed (opacity 0 until drawn). A side change (reveal) deliberately keeps the old side visible until the new one is drawn (no blank flash).
- **Zero-width frames report nothing** (`runtime.measure()` returns null when the viewport width is 0): hidden, collapsed or dragged-shut frames wrapped every word and sent nonsense heights. This is what removes the viewport-dance transient. After it, the 1x1 dance leaves the stage untouched.
- **Scroll to answer made deterministic** (found by the load run): `onAnswerTop` scrolled inside the frame's message handler, before the stage had grown, so the browser clamped the scroll: idle = no scroll, loaded = scrolled. It now scrolls in an effect after the commit that applied the height. `study-reviewer-worst` therefore now shows what the product is meant to do: the card scrolled to its answer.
- **CORS workaround removed** from `e2e/image-occlusion-review.spec.ts` (kept: only the production frame CSP injection) and `e2e/insights/insights-flow.spec.ts`. New guard `e2e/frame-cors.spec.ts` (Origin `null` gets `Access-Control-Allow-Origin: null`; a foreign origin gets none). Proven red by removing `"null"` from `vite.config.ts` (Expected "null", Received undefined) and restored.
- **`insights-card`:** the "Error" variant showed "This card no longer exists." because `SeededQueries` rejected its seeded error from a `setTimeout(0)`; on a heavy page the timer fired before the screen mounted, the mount retried the failed query and the mock backend answered NotFound. The seeded failure now fires from an effect after mount (`sections-insights-deck.tsx`). The blank worst-case frame was the screenshot racing the frame (the frame is the last to boot); it renders (see decision 3).
- Done when:
  1. ✔ Frame load sequence and the one signal: section "Frame load sequence" below.
  2. ✔ stability section below: 190/190 idle, 190/190 under CPU load (after the scroll fix).
  3. ✔ both specs run without the CORS workaround; guard exists and passes (2 tests).
  4. ✔ `insights-card` error variant and worst-case frame explained and fixed; spec test `insights-card: the error and the deleted variants differ` (red 3/3 on the old code, green 10/10).
  5. ✔ quick gate PASS, G7 PASS (lines at the end); list of baselines to regenerate below.
- Add-on IO-FADE-PRECONDITION (second commit): section near the end. Deterministic precondition proven 20/20 idle and 20/20 under load with the card frame delayed 3.5 s.

## Frame load sequence (question side, answer side, the reviewer's three slots)
1. Host mounts `<iframe sandbox="allow-scripts" src=frame.html>`; `data-ready=false`, `opacity:0`, height 0.
2. The frame's module `main.ts` loads (dev server: with `Origin: null`, needs the CORS answer), installs the key channel and posts `ready` (+ private key port).
3. Host: `booted = true` (was: `data-ready = true`), sends `render {…, seq}` (effect).
4. Frame `render()`: set base/CSS/classes/colour scheme, `innerHTML`, re-create scripts (card JS runs), focus `#typeans` on the question side, force layout (starts font and image loads), then wait for: images not yet complete (load or error), `document.fonts` if loading, MathJax typeset; capped at 1.5 s.
5. Frame `measure()` (null at zero width) then posts `drawn {seq, height, answerTop}`; autoplay starts after it. If the frame has no width yet it keeps the render pending and posts `drawn` when the body gets one (ResizeObserver).
6. Host on `drawn` with the current `seq`: `setHeight`, `onHeight`, `drawn` state, `onDrawn(card)` in one update; `data-ready=true`, iframe visible. A `drawn` for an older `seq` is ignored.
7. Later changes (fonts, late images, window resize): frame posts `resize` (height changed only); host follows.
- Answer side: same, the host re-sends `render` with `side: "answer"` (new `seq`): `data-ready` goes false, the old side stays visible, `drawn` brings the new height and `answerTop` together.
- Reviewer slots: three frames stay mounted. The `next` slot renders and draws its prefetched card off-screen; on promotion it is already `drawn`, so the swap needs no round trip (the answer -> next budget is unchanged: Reviewer.test "under the 50 ms budget" passes). The skeleton shows while the active slot has not drawn the active card; the stage height is the drawn height. Scroll to `#answer` runs after the commit.

## Stability (the three reviewer entries, `insights-card`, three looks)
Scratch baselines (committed baselines untouched; see decision 5), `PW_VISUAL=1`, `-g "study-reviewer|insights-card" --repeat-each=10 --workers=2` (19 tests x 10 = 190 runs; includes `-done`, `-error` and the new variant test):
- Idle (final code): `190 passed (11.3m)`, 0 failed.
- Under CPU load (8 busy loops on 8 cores, load average ~16): `190 passed (17.2m)`, 0 failed.
- The first loaded run (before the scroll fix) was 188 passed, 2 failed, both `study-reviewer-worst` (dark, light-hc): the card had scrolled to the answer. That is the scroll race fixed above; the numbers here are the runs after the fix.
- Before this step on the same base: `-g study-reviewer-answer --repeat-each=4`: 6 of 12 failed (this machine), 155708/156940/156953 px.

## Baselines the master should regenerate (I did not)
| Entry (light, dark, light-hc) | Why |
|---|---|
| `study-reviewer-answer-dark` | Committed image is the viewport-dance transient (card panel 453 px tall). Settled state is 219 px. `-light` and `-light-hc` are byte-identical to the settled state (no change). |
| `study-reviewer-worst-light`, `-dark`, `-light-hc` | The card now scrolls to its answer after the reveal (the intended behaviour; before, scrolled or not depending on timing). |
| `insights-card-light`, `-dark`, `-light-hc` | Error variant now shows the error state (plain sentence, Details, Try again) and the worst-case frame is drawn (long unbroken question, clipped at the frame edge). |
| `study-reviewer-error-light`, `-dark`, `-light-hc` | NOT caused by this step: the base copy is "Couldn’t load the next card" / "Try again" and the committed images say "Couldn't" / "Try Again". Stale on the base. |
| `study-reviewer-light`, `-dark`, `-light-hc`, `study-reviewer-done-*` | no change (byte-identical). |

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| `protocol.test.ts` (seq bounds, `drawn` accept/reject) | The new messages are schema-validated like all others (strict allowlist, bounded) | ADR-0006 |
| `runtime.test.ts` "drawn" (6) | one ack per render with the host's seq, no separate resize; waits for images (load and error); gives up after the cap; a replaced render never acks; zero width measures nothing and acks once a width exists; later changes are `resize` only when the height changed | ADR-0006 |
| `CardFrame.test.tsx` "drawn" (4) | `data-ready` false after boot and after a size report, true only on the matching `drawn`; stale ack ignored; previous card hidden until drawn, side change keeps visible, same-content new object stays visible | |
| `Reviewer.test.tsx` (2) | placeholder stays until the active frame is drawn; scroll to answer happens after the stage took the answer's height | P11.04 |
| `e2e/frame-cors.spec.ts` (2) | dev server answers `Origin: null` with `null`, a foreign origin with nothing | ADR-0006 |
| `gallery.visual.spec.ts` "insights-card: the error and the deleted variants differ" | each Card Detail variant shows its own state | |
- Red before green: the 16 new/changed card-frame unit tests failed against the base sources (`git checkout 90a2001 -- CardFrame.tsx runtime.ts protocol.ts`), pass now. Guard test red when `"null"` is removed from `vite.config.ts`. The variant test is red 3/3 on the old `SeededQueries`. The scroll-after-commit unit test was NOT proven red against the old in-handler scroll (not run); the load run is the evidence for it.

## Decisions & assumptions
Owner answers applied: A-P11.04 (frame `key` still only over the private port; the host's grading guard is untouched; `drawn` cannot grade or reveal anything), A-P16.01 (no names/URLs touched), A-ANKI-REF (no reference source needed; the word is not used in new code).
Skills loaded: diagnosing-bugs, webapp-testing, tdd, ponytail, verification-before-completion, break-ui, accessible-animation
1. **Protocol additions inside v1:** `RenderPayload.seq` (required), `drawn` frame->host message. Both sides ship in one bundle, so no version bump; `resize` is unchanged. Frames never send a `resize` for the render itself any more, `drawn` carries the size. CCR: none (card-frame protocol is ui-study's own; `docs/contracts` has no entry for it).
2. **`data-ready` semantics changed** (frame loaded -> card drawn). Only the screenshot spec and one unit test used it.
3. **Worst-case `insights-card` frame:** it renders, but a very long unbroken word (272 characters) is clipped at the frame edge, because the frame's `html, body` are `overflow: hidden` and nothing wraps or scrolls horizontally. That is a product decision for the owner (wrap with `overflow-wrap: anywhere`? scroll?); I did not change card rendering parity.
4. **Image/font/MathJax wait cap of 1.5 s** (`SETTLE_MS`): a card with an image that never answers still appears; its size follows by `resize`.
5. **Verification without touching committed baselines:** `--update-snapshots` on the repo was (rightly) refused by the permission layer, so I used a scratch Playwright config in `app/tmp-rss.playwright.config.ts` whose `snapshotPathTemplate` points into `.claude/tmp/` (deleted before the commit). The scratch baselines are single captures; I checked the reviewer ones by eye (settled state).
6. **The scroll-to-answer clamp is only fixed for a stage that already has its height at commit** (first draw, or heights that do not transition). A reveal on a card whose answer side is taller than the question side still animates the stage height (spring), so the browser may clamp the smooth scroll to the shorter, current content. Not changed here; worth a look in P11.05 polish.

## Requests to master
- Dependencies: none.
- CCRs: none.
- Cross-path edits needed: none beyond the dispatch grant (I touched `app/src/features/dev-gallery/sections-insights-deck.tsx` for `SeededQueries`, as the grant for "your gallery sections" covers; and `docs/orchestration/notes/ui-study.md`).
- Follow-ups: owner decision on long unbroken words in cards (decision 3); regenerate the baselines listed above; the stale `study-reviewer-error` copy; `waitForCardFrames` in `gallery-helpers.ts` is available to the other visual/a11y specs that screenshot a card frame.

## Risks noticed
- Any new consumer that posts `render` to the frame by hand must send `seq` (the frame drops the payload otherwise). `CardFrame` is the only sender.
- `data-ready` is now false during every re-render (theme, font scale, side). Specs that wait for `data-ready="true"` after a state change now wait for the redraw, which is the point.
- A frame in a hidden container (width 0) never reports `drawn` until it is shown; hosts must not wait on it while hidden.

## Screenshots (UI steps)
No visual change except the baselines listed above (settled states). Scratch images: `.claude/tmp/rss-baselines/gallery.visual.spec.ts/` (not committed).

## IO-FADE-PRECONDITION (add-on from the coordinator; own commit)
**Cause.** `IO review: Space reveals while the palette is still fading out` stretched the palette exit to 4 s, then waited for the card's mask pixel, then asserted the palette is still mounted. When the card took longer than 4 s to draw, the precondition was false before anything was tested (CI: Windows, `toHaveCount(1)` received 0). It was a fixed budget racing the card.
**Reproduced** with the card frame's entry script delayed 3.5 s (scratch copy of the spec): the old 4 s form fails with exactly `Expected: 1  Received: 0` at the `toHaveCount(1)` line (4 runs started with `--repeat-each=4`; I read the first two failures in the output and did not count the rest, so I claim a reproduction, not a rate).
**Fix** (`e2e/image-occlusion-review.spec.ts`): the exit is stretched to 3600 s, so the palette stays mounted for the whole test however late the card draws; no sleep, no retry, no platform condition. The assertion that the palette is still mounted stays. The stretch is the shorthand form `transition: opacity 3600s linear !important` (the form design-system found takes effect), and the helper now asserts `toHaveCSS("transition-duration", "3600s")` on the open palette on every run, so a stretch that silently stops applying fails loudly instead of weakening the test.
**Proof** (scratch copy with the entry script delayed 3.5 s, so the card draws after 4 s): idle `20 passed (1.9m)`; under CPU load (8 busy loops) `20 passed (3.2m)`. The same shape with the old 4 s form failed as above.
**Found on the way (affects the CORS removal in item 4):** once only `frame.html` is answered by `route.fulfill` (to add the production CSP), Chromium treats that document as no longer coming from loopback and blocks its requests to the dev server ("Permission was denied for this request to access the `loopback` address space", scripts never load, mask pixel stays null). The old catch-all `Origin: null` fulfilment hid this. Fix in the same spec: `page.context().grantPermissions(["local-network-access"])` (test-only; the real app serves the frame from its own address space). With it the six IO tests pass (they failed 4 of 6 before).
**The two other tests with a stretched or time-budgeted palette** (not edited):
- `e2e/a11y/palette-opener.spec.ts`, case `slowExit: true`: stretches the exit to 4 s (`transition: opacity 4s linear`) and later expects the palette to unmount within 15 s. Same fixed-budget shape, but it fails open: if the sheet takes more than 4 s to open after Enter, the palette is already gone and the case "the palette must not take focus back on its way out" is not exercised, while the test still passes. Suggested change (design-system's file): stretch to 3600 s, assert `[data-command-palette]` still has count 1 at the moment the sheet is focused (the proof), then release the stretch (`addStyleTag` with a short transition) before the existing `toHaveCount(0, { timeout: 15_000 })`.
- `e2e/a11y/palette-type-ahead.spec.ts` has no stretched exit. Its "Escape pressed straight after the shortcut" test has `page.waitForTimeout(2500)` to let a wrongly queued palette appear (frames are delayed 1 s there). Also a fixed budget, but of the harmless kind (a negative check that can only pass falsely, not fail on a slow machine). Could be replaced by waiting for two delayed frames to elapse via a promise in the init script. Not needed for R25.

## Commands run (quick gate and G7)
- `tools/gates/run.sh --level quick --paths app/src/card-frame,app/src/features/study,app/src/features/insights,app/e2e` -> `G0 PASS — app (77s)`, `G1 PASS — vitest 1686 (101s)`, `G8 PASS — brand clean · Rust licences ok (2s)`, `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (180s)` (final tree; an earlier run found one lint error, `prefer-optional-chain` in Reviewer.tsx, fixed).
- `tools/gates/run.sh --level merge --only G7 --paths app` -> `G7 PASS — bundle total 2106561B (baseline 1904972) bundle startup 496034B (baseline 475509) (9s)`, `GATES merge: PASS G7`.
- `npx playwright test e2e/image-occlusion-review.spec.ts e2e/insights e2e/a11y/keyboard.flows.spec.ts e2e/frame-cors.spec.ts e2e/gallery.visual.spec.ts -g "^(?!.*@visual)" --workers=2` -> `44 passed (2.0m)`.
- `/verify` (gstack-checks) only detects cargo build/clippy, untrusted, nothing relevant to this TypeScript-only change; I did not trust or run it.
- Vitest on the touched areas before the gate: `src/card-frame` 85 passed; `src/features/study` + `src/card-frame` 209 passed.
