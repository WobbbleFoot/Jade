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
3. ~~`onLateApply` fires only for **changed** text~~ **Superseded in r1 (review Must 1):** it fires once for any read that applies after a rejected customize, changed or not. The restart case usually brings the *same* text, so round 0 was wrong to call it rare.
4. After dispose, `customize` now returns null from inside the wait loop as well. Before, it could still throw "script load timeout" after a dispose during the wait. This is a small side effect of rebuilding the list and is covered by the existing dispose tests.
5. `__import` (the saved `importScripts`) is block-scoped in the prelude, so the script can't regain `importScripts`, which is hidden like the network globals. *(Corrected in r1: round 0 said this stops the script loading blob code "since the CSP already blocks the network". The frame CSP allows `script-src blob:`, so a script holding `importScripts` could load blob code it made itself, though that code would run in the same sandbox. Hiding it keeps the HIDDEN_GLOBALS promise.)* `__post` stays reachable at top level, as in r1, because the e2e forge test relies on that vector and the frame rebuilds every reply anyway.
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
`tools/gates/run.sh --level quick --paths "<the 13 changed code files>"` (exit 0). *(r1 check: round 0 changed 15 files, `git diff --stat e9ba7011..1248d140`: the 13 code, test and CI files given to the gate, plus this report and the notes.)*
```
G0 PASS — app scans rename (32s)
G1 PASS — vitest 831 (scans: skipped (GATES_SCANS unset)) (32s)
G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (3s)
GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (67s)
```
(The first run failed G8 on "Anki" in a test-fixture comment. It is fixed in the last commit, which says "the reference's `pop_entry`".)
- `PW_PORT=1497 pnpm exec playwright test e2e/custom-scheduling.security.spec.ts --workers=1`: **16 passed (1.5m)**.
- Commits: session/fixture, customizer/StudyScreen, sandbox/runner/e2e/CI, brand-clean comment, then this report and notes.

---

# Round r1 (review a414f553d0f6b6d06)
**Branch:** agent/ui-study/STUDY-BACKSTOP-FOLLOW-b-r1 · **Base:** 1248d140 · **Status:** DONE

## Summary (r1)
- **Must 1** (custom-scheduling/index.ts): one customizer-wide `rejectedSinceApply` flag replaces the per-read `rejected` mark. `customize` sets it when it throws for a timed-out read. The next read that applies (`mine >= applied`), whether its text changed or not, clears it, calls `onLateApply` once, and resolves false. This covers (a) a restart's re-read that times out and then lands with the same text, and (b) read 1 timing out while read 2 is pending, then read 2 applying (read 1 can never apply after it).
- **Should 5**: `onLateApply` runs inside try/catch and warns ("Custom scheduling re-run after a late script read failed (…)"). It can't reject the load, `refresh` or a customize.
- **Should 2** (sandbox-source.ts): `URL.createObjectURL(new Blob(…))` moved inside the prelude's `try`. The script body now begins `"use strict"; __began = true;` (a top-level `let` the prelude shares with the imported script). On a load failure: a SyntaxError, or any throw after `__began`, is the script's own error and posts `{ loadError }` as before. Anything else (a NetworkError or CSP refusal from `__import`, the blob store failing) posts `{ hostError }`, which the frame maps before ready to `retry(hostError)`. One prelude helper `__describe(e, full)` makes all error text and caps it at 500 characters plus "…" (run errors too). The protocol doc comments are updated.
- **Should 3** (runner.ts): the synchronous `postMessage` catch leaves untagged only `error instanceof DOMException && error.name === "DataCloneError"`. Any other throw resolves `{ ok: false, error, retry: true }`.
- **Should 4**: sharding spreads the webkit tests over all 3 shards, and impact-probe runs every test, so a per-job `playwright-webkit` input could not limit WebKit to one job without ci.yml changes beyond the grant. I took the **cache** route in `linux-setup`. A step reads `playwright --version` (1.65.1 here). `actions/cache@v5` caches `~/.cache/ms-playwright` under `playwright-<os>-<version>-chromium-webkit`. On a miss, `install --with-deps chromium webkit` runs as before; on a hit, only `install-deps chromium webkit` (apt). The input description now says "Chromium and WebKit (cached by Playwright version)". Locally, `playwright.config.ts` leaves the `webkit` project out when `webkit.executablePath()` doesn't exist and `CI` is unset, and it prints a one-line warning with the install command. With `CI` set the project is always kept, so a missing WebKit fails CI.
- **Nits**: the session.ts backstop comment now names the stale `answerable` flag, not the day-learning case. The StudyScreen `onStart` and `onLateApply` comments are updated. The e2e "…on WebKit" title is renamed to "every kind of compile error reports its SyntaxError, then the sandbox runs the next script" (it runs in both projects), and the spec header now names both engines. There is one error-text helper and the cap. The round-0 report fixes (decisions 3 and 5, the gate file count) are above.
- Evidence: `vitest run src/features/study`: **21 files, 267/267 pass** (round 0: 257). tsc, eslint and prettier are clean. e2e spec, both projects, one worker: **18 passed (55.0s)**. Quick gate: `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (65s)`.

## Tests (r1): red first, then revert-red
| # | Test | Kind | Red (pre-fix) / revert-red (actual) |
|---|---|---|---|
| r1-1 | index.test "unchanged late text from a read that rejected a customize calls onLateApply once" (Must 1a) | behavioural | `expected "vi.fn()" to be called once, but got 0 times`, the same on revert |
| r1-2 | index.test "a newer load that applies after an older one rejected a customize calls onLateApply once" (Must 1b) | behavioural | `expected true to be false` (read 2's refresh answered true, with no re-run), the same on revert |
| r1-3 | StudyScreen.custom-script.test "a restart's re-read that answers after the load timeout with unchanged text still runs the script" (Must 1a, real customizer, session and Undo through the command bus) | behavioural | `expected [] to deeply equal [ '1:customData.good.v = 1', …(1) ]`, the same on revert |
| r1-4 | index.test "an onLateApply that throws is warned about; the refresh still answers" (Should 5) | behavioural | `expected 'rejected' to be false` (with `Error: listener broke`). Revert of only the try/catch gives the same |
| r1-5 | index.test "no onLateApply for changed late text that rejected no customize" | guard (kept from round 0's `it.each`, whose "unchanged" case is inverted into r1-1 per the review) | passes both ways |
| r1-6 | runner.test "a host load failure (importScripts refuses the blob (NetworkError) / the blob URL can't be made) posts a host error, and never ready" (Should 2) | behavioural (real worker source, node:vm) | `+ "loadError": "NetworkError: Failed to load 'blob:x'"`, and `TypeError: blob store gone` thrown out of the prelude uncaught. Same on whole-file revert |
| r1-7 | runner.test frame "tags retry when the prelude reports a host load failure" (Should 2) | behavioural | `expected {ok:false,error:'protocol'} to match {ok:false,retry:true}`, same on revert |
| r1-8 | runner.test "the script's own top-level throw stays its load error, whatever it is named" | guard: passes on the old code. It is load-bearing for `__began`: revert of only `__began \|\| ` gives `+ "hostError": "NetworkError: mine"` | see left |
| r1-9 | runner.test "a very long load error is cut to 500 characters" (nit) | behavioural | `expected 2007 to be less than or equal to 501`; also red with only `__began` reverted |
| r1-10 | runner.test "a postMessage that throws a TypeError / another DOMException is tagged retry" (Should 3) | behavioural (jsdom) | `expected { ok: false, …(1) } to match object { ok: false, retry: true }` ×2, same on revert |
| r1-11 | e2e "a script whose top level throws is its own error, not a retry" (Chromium and WebKit) | guard in a real engine: it checks that `__began` is shared with the imported script there (if not, the throw would come back as a retry) | passed both projects; not run against the old code (it would pass there too) |

## Decisions & assumptions (r1)
1. **A flag, not "don't throw while a newer, non-timed-out read is pending".** The flag covers both (a) and (b) with one rule. The alternative would make a card wait past the load timeout for read 2, and it doesn't cover (a).
2. **Residual (not built; your call):** if a timed-out read later *fails* (and no other read applies), `rejectedSinceApply` stays set. The cards that gave up keep the core's states until their next showing, as before r1, and the next read that applies fires one extra, harmless re-run. A fix would be "on a failed read, if the flag is set and no read newer than `applied` is pending, call `onLateApply`" (about 3 lines). The findings didn't ask for it, so I logged it instead.
3. `__began` is reachable by the script (a top-level `let`). A hostile escaped script could reset it and throw a NetworkError-named error to get a retry tag. It gains nothing new: escaped top-level code can already force a retry by looping until the boot timeout (e2e "…hangs at start-up is terminated too" expects `retry: true`). Nothing the worker posts after ready is honoured (r1 Must 1 of the earlier step). This is noted in the prelude comment.
4. The 500-character cap applies to run errors as well as load errors, because they share one helper. No test or caller depended on longer text.
5. `actions/cache@v5`: this is the first `actions/cache` use in the repo, so there is no pin to copy. v5 is the current major as far as I know. **Please confirm the major when merging.** On a cache miss, concurrent shards each try to save the same key; one wins and the others log a harmless "unable to reserve" warning.
6. Honest cost note for Should 4: the cache saves the browser download (WebKit about 90 MB, Chromium more), but `install-deps` still apt-installs WebKit's system packages in every Playwright job. Removing that would need WebKit in a separate CI job (ci.yml, outside the grant). It is a possible follow-up if the apt time matters.

## Requests to master (r1)
- Confirm the `actions/cache` major (decision 5).
- Decide the residual in decision 2.

## Gates (r1)
`tools/gates/run.sh --level quick --paths "<the 11 changed files>"` (exit 0):
```
G0 PASS — app scans rename (29s)
G1 PASS — vitest 837 (scans: skipped (GATES_SCANS unset)) (35s)
G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (1s)
GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (65s)
```
- `PW_PORT=1497 pnpm exec playwright test e2e/custom-scheduling.security.spec.ts --workers=1` (in the slot the master gave): **18 passed (55.0s)**, 9 Chromium + 9 WebKit.
- The local skip was checked with `--list`: with `PLAYWRIGHT_BROWSERS_PATH` pointing at an empty directory and no CI, it prints the warning and lists 9 tests (Chromium only). With `CI=1` and the same empty path it lists 18.
- Commits: 4655c7aa (customizer, Must 1 and Should 5), 7fc2bed9 (prelude, frame, runner and e2e: Should 2, Should 3 and the e2e nits), cafd7518 (CI cache, local WebKit skip, session comment), then this report and the notes.
