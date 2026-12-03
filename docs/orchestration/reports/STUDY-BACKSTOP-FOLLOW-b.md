# Report STUDY-BACKSTOP-FOLLOW-b: answerable head rule, late script text, WebKit compile errors
**Agent:** ui-study · **Branch:** agent/ui-study/STUDY-BACKSTOP-FOLLOW-b · **Base:** origin/main@e9ba7011 · **Status:** DONE

## Summary
- session.ts: `reconcile` shows the head when the shown card is missing from the just-fetched queue or that queue marks it `answerable: false` (CCR-STUDY-ANSWERABLE). This replaces the "only learning kinds ahead" rule, which missed day-learning cards and switched away from intraday learning cards. A prefetched card fetched as `answerable: false` is still shown and answered. The `pendingAnswers` decrement now counts only this generation's answers (a late answer from before a restart pushed it to -1, so the next pair of answers made an extra queue read).
- custom-scheduling/index.ts: each pending load records `timedOut`. `customize` rebuilds its wait list after every wake-up (it waits with `Promise.race`) and throws only for a timed-out load newer than `applied`. The load-timeout warning fires only when `!disposed && mine > applied`. New `onLateApply` option: when a load that rejected a customize later applies changed text, it fires once and that load's `refresh()` resolves false (dedupe).
- StudyScreen.tsx: `onLateApply: () => session.recustomize()`.
- sandbox-source.ts (WebKit fix): the user script goes into the worker as a JSON string literal, wrapped as `"use strict"; const __run = async (states, customData, ctx) => {<script>};`. The prelude keeps `importScripts` before hiding the globals, block-scoped so the script can't reach it. It makes the blob URL inside the worker and runs `try { import(url) } catch → __post({ loadError })`, untagged. It posts `ready` only on success. The frame maps a pre-ready `loadError` to `{ ok: false, error }`, untagged. A plain `error` Event still means retry. The protocol doc comment is updated. HIDDEN_GLOBALS unchanged.
- runner.ts: a synchronous `postMessage` throw (DataCloneError) resolves `{ ok: false, error }` untagged. A rejected `run` stays retry, with no text matching.
- Playwright: new `webkit` project, `testMatch: /custom-scheduling\.security\.spec\.ts/` only. CI's linux-setup installs `chromium webkit`. New e2e test "a script that fails to compile reports SyntaxError on WebKit".
- Q1: Playwright WebKit DOES reproduce webkit2gtk's plain-Event behaviour. On the old sandbox the webkit run got `{"error":"worker failed to load","ok":false,"retry":true}`. So the e2e is a real red; no manual step is needed (an optional one is below).
- Q2: a blob the worker makes itself loads with `importScripts` under the frame CSP in both Chromium and WebKit (whole spec green). No design switch was needed.
- Evidence: `vitest run src/features/study`: 257/257 pass. Every fix was revert-checked red (below). tsc, eslint and prettier are clean. e2e spec: **16 passed** (8 Chromium + 8 WebKit).
- Quick gates: `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (67s)`.

## Tests added (all red first; revert-red shown)
| # | Test | Kind | Red / revert-red (actual) |
|---|---|---|---|
| 1 | session.test "shows the queue head when a day-learning card is put ahead of the shown card" | behavioural | `expected 2 to be 9` on the kind rule |
| 2 | session.test "keeps a shown intraday learning card when a new card is put ahead of it" | behavioural | `expected 9 to be 2` on the kind rule |
| 3 | session.test "shows and answers a prefetched card the queue marked not answerable when it was fetched" | guard (passes both ways; pins "answerable only from a just-fetched queue") | n/a |
| 4 | session.test "an answer from before a restart that lands late leaves this generation's answer count alone" | behavioural (counts queue reads) | `expected 4 to be 3` without the gen guard |
| 5 | index.test "a load that times out after a newer one applied does not reject a customize waiting on it" | behavioural | `expected null to be '{"s":"customData.good.v = 3"}'` with the old Promise.all/throw-any-timeout wait |
| 6 | index.test "no load-timeout warning for a read a newer one superseded, or after dispose" | behavioural | red with `if (true)` and, separately, with only `mine > applied` (`called 1 times`) |
| 7 | index.test "late changed text from a load that rejected a customize calls onLateApply; that refresh answers false", "first load: late text after a rejected customize calls onLateApply" | behavioural | red before the option existed (`expected true to be false`, `called once, but got 0 times`) |
| 7b | index.test "no onLateApply for unchanged late text / changed late text that rejected no customize" | guards | red with the `entry.rejected` check removed (`expected false to be true`, `called 1 times`) |
| 8 | StudyScreen.custom-script.test "a first read that answers after the load timeout still runs the script for the shown cards" | behavioural (real customizer + session, fake timers) | `expected [] to deeply equal ['1:…', '2:…']` without the StudyScreen wiring |
| 9 | runner.test "a run whose input can't be sent to the frame (DataCloneError) is not tagged retry" | behavioural (jsdom) | on the old runner the run rejected with `DataCloneError: could not be cloned` |
| 10 | runner.test "a script that fails to compile posts a load error with its SyntaxError, and never ready", "the script cannot reach the prelude's saved importScripts", frame "does not tag retry when the prelude reports the script's load error" | behavioural (real worker source in node:vm) | old source: `SyntaxError: Unexpected token '}'` thrown at boot; frame `expected {ok:false,error:'protocol'}`; `var __import`: `expected 'functionundefined' to be 'undefinedundefined'` |
| 10m | runner.test "sandbox frame on a WebKit-like engine (model)": compile error → SyntaxError untagged, + valid-script guard | **model** (labelled in the file header: Worker double behaves like webkit2gtk) | old frame: `{ok:false, …(2)}` (error + `retry`); with the loadError mapping reverted: `expected {ok:false,error:'protocol'}` |
| 11 | e2e "a script that fails to compile reports SyntaxError on WebKit" (`(`, `}`, `let let = 1;`, then a valid run) | e2e, real WebKit | old sandbox, `--project=webkit`: `+ "error": "worker failed to load", + "retry": true` (the existing compile test also failed there the same way) |

## Decisions & assumptions
1. The study test fake (`test-fixtures.ts` `fakeApi`) now follows the core's answerable rule: intraday learning is always answerable, and a main-queue card only at the main head. A new `dayLearning` set marks learning cards that sit in the main queue. The old fake marked every card answerable, so the new head rule would have kept card 2 in the existing "new card ahead" test. All 264 study, settings and editor tests that use the fake still passed on the old code after the change.
2. `customize` waits with `Promise.race` over the current wait list, not `Promise.all`, so a superseded hung read no longer holds a card until its timeout once a newer load applied. It still waits for every load that could apply (the existing "older load's text when the newer fails first" tests pass).
3. `onLateApply` fires only for **changed** text, as the plan says. If a timed-out read later brings the same text, the cards that gave up keep the core's states until their next showing. This is rare (the restart case almost always changes the text). It is logged here, not built.
4. After dispose, `customize` now returns null from inside the wait loop as well. Before, it could still throw "script load timeout" after a dispose during the wait. This is a small side effect of rebuilding the list and is covered by the existing dispose tests.
5. `__import` is block-scoped in the prelude, so the script can't use it to load blob code (the CSP already blocks the network). `__post` stays reachable at top level, as in r1, because the e2e forge test relies on that vector and the frame rebuilds every reply anyway.
6. The load error text is `String(e)` (for example "SyntaxError: Unexpected end of input"), so the error names its type on every engine.
7. The `linux-setup` input description still says "Playwright's Chromium". Only the install line was granted, so I left the description alone. The master may want to update it to "Chromium and WebKit".
8. Machine slot: I have no channel to the master before the final hand-off, so I couldn't ask for a slot. The two e2e runs were kept small instead: one spec, `--workers=1`, about 1.5 min each (the red run on webkit only, then the whole spec in both projects).

## Requests to master
- None blocking. Optional: change the `linux-setup` `playwright` input description (decision 7).

## Risks noticed
- CI's Playwright job now downloads WebKit (about 90 MB plus `--with-deps` system packages) and runs 8 more tests (about 40 s on one worker locally). Tools that read the Playwright list (impact selector, shards) are project-aware (`keyOf(project, …)` in tools/impact/lib.mjs), so the webkit copies are keyed separately.
- Optional manual check on the real webview (not required, since Playwright WebKit reproduced the behaviour): `just dev` on Linux, set a custom scheduling script of `(` in Deck Options, study a card. Expected: the console shows "Custom scheduling script failed for card N (SyntaxError: …)" once per card, and no repeated retry warnings.

## Screenshots (UI steps)
None: nothing visual changed.

## Gates
`tools/gates/run.sh --level quick --paths "<the 13 changed files>"` (exit 0):
```
G0 PASS — app scans rename (32s)
G1 PASS — vitest 831 (scans: skipped (GATES_SCANS unset)) (32s)
G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (3s)
GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (67s)
```
(The first run failed G8 on "Anki" in a test-fixture comment. It is fixed in the last commit, which says "the reference's `pop_entry`".)
- `PW_PORT=1497 pnpm exec playwright test e2e/custom-scheduling.security.spec.ts --workers=1`: **16 passed (1.5m)**.
- Commits: session/fixture, customizer/StudyScreen, sandbox/runner/e2e/CI, brand-clean comment, then this report and notes.
