# Report CUSTOM-SCRIPT-LIVE — a custom scheduling script saved while studying applies live
**Agent:** ui-study · **Branch:** agent/ui-study/CUSTOM-SCRIPT-LIVE · **Head:** 1f441ad0 (code) + report commit · **Base:** main@3be3e771
**Status:** DONE

## Summary
- `ScriptCustomizer.refresh()` (`custom-scheduling/index.ts`) re-reads `cardStateCustomizer`. The newest read wins. The sandbox is swapped only when the text changed, and the old sandbox is reset. A failed read keeps the current script. `customize` waits for the latest load. After `dispose` it returns false and creates nothing.
- `StudySession.recustomize()` bumps `customGen`, drops the old script's results (cached and in flight) and re-runs the script for the shown and prefetched cards. There is no `set()`, no redraw and no loading phase, and a revealed answer stays revealed. `advanceTo` and the prefetch slot call `runCustomizer` too (a no-op when the result is cached or a run is in flight), so a card that was still being prepared during the swap also gets the new script. Null results are now cached, so showing a card does not run the script a second time.
- `start()` bumps `customGen` and calls the new `onStart` option. StudyScreen re-reads the script on every start after the first, which covers Undo/Redo and retry: an Undo in this window gets no config broadcast.
- New `custom-scheduling/live.ts` `useConfigChanged(cb | null)`: a `QueryObserver` on the private key `["config","cardStateCustomizer"]`. It is a change signal whose `queryFn` is a counter, and the first result is the baseline. The callback is kept in a ref. With no QueryClient (most tests, the gallery) it does nothing. StudyScreen wires `refresh → recustomize` and gains a `makeSandbox` prop for tests (the iframe sandbox does not run in jsdom).
- Done when, as planned plus the master's changes:
  - ✔ The saved script applies to the shown and later cards: "a saved script runs for the shown and prefetched cards, in a fresh sandbox" and "re-runs the script for the shown and prefetched cards, keeping the revealed answer".
  - ✔ Change 2: "unmounting during a refresh tears its sandbox down and does nothing afterwards". No second sandbox, no further runs, no console.error.
  - ✔ Change 3: "a refetch with unchanged text leaves the sandbox and the cached results alone", plus the unit test "unchanged text keeps the sandbox untouched".
  - ✔ Change 1: the private key is kept and `queries.ts` is untouched.
- Quick gates: `just check-fast`: OK (8 changed files; eslint, prettier, tsc, vitest related 25 files / 286 tests). `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (204s)`. G0 PASS (app rename), G1 PASS (vitest 286), G8 PASS (brand clean, Rust licences ok).

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| `custom-scheduling/index.test.ts` (8) | refresh: swap on changed text (old sandbox reset), unchanged text = untouched, failed refresh keeps script, newest wins, customize waits for a refresh in flight, clearing tears down, dispose mid-refresh creates nothing, refresh before first load just loads (one read) | plan "As planned" |
| `custom-scheduling/live.test.tsx` (6) | fires on each ["config"] invalidation and not on mount; ignores other namespaces; newest callback; stops on unmount; a remount with the signal cached does not fire; no client / null callback is a no-op | plan |
| `session-custom.test.ts` "StudySession.recustomize" (6) | re-runs shown and prefetched cards with the snapshot object unchanged; drops a late old-script result; a card still in flight (render pending) gets the new script; one run per card even for null results; no old result after recustomize; start() calls onStart and drops results from before it | plan |
| `StudyScreen.custom-script.test.tsx` (4) | wiring of the config signal; master change 3; Undo (session restart) re-reads the script while the first start reads it once; master change 2 | plan, master changes 2-3 |

Red checks, each run and then reverted:
- Removing `useConfigChanged(reread)` fails 3 StudyScreen tests.
- Removing the onStart re-read fails the Undo test.
- Dropping the `next === text` check or the `!disposed` guard fails 4 tests, covering changes 2 and 3 at both levels.
- Removing the `customGen` guard together with the `advanceTo` hook fails 4 tests.
- The in-flight test and the null-cache test were each red before their fix.
- In `live.ts`, always calling back fails 4 tests.

## Decisions & assumptions
Owner answers applied:
- A-ANKI-REF: Anki's behaviour is quoted from `tools/parity/anki-ref` (below).
- A-NAME-JADE: no product name in the code or strings.
- A-P16.01 and A-Q6: nothing in scope for this step (no new strings, no UI).

Skills loaded: tdd, react-best-practices, vitest-v4.

1. **Anki desktop reads the script only on reviewer entry.** In `qt/aqt/reviewer.py` (commit 071f4f09, branch master/ANKI-REF-ADD):
   - `Reviewer.show()` reads it once: `self._state_mutation_js = self.mw.col.get_config("cardStateCustomizer")` (line 182).
   - `_run_state_mutation_hook` (lines 286-296) runs that cached string for each question (called at line 391).
   - `op_executed` / `refresh_if_needed` (lines 203-235) rebuild the queues on `study_queues` but never re-read the config.

   So a script saved while the desktop reviewer stays open applies only after the reviewer is entered again (`show()`). Whether closing Deck Options re-enters `show()` is in `deckoptions.py`/`main.py`, which are not in anki-ref.

   **Jade is live**, per the approved plan: the new script applies to the card on screen and later cards. This is a deliberate divergence. It is a candidate for OPEN_QUESTIONS, since the plan cited `ts/reviewer/answering.ts:45-52`, which shows how a mutator is applied, not when it is re-read.
2. The first `start()` does not re-read the script, because the customizer loads it lazily on first use. Re-reading there would run the head card's script twice.
3. **In-flight runs are re-run when shown.** A card still being prepared during a swap gets the new script when it is shown or prefetched (`advanceTo` / prefetch hook), not inside `recustomize`. This was found while writing the Undo test: the restarted head card kept no result.
4. **Null results are cached** (`custom` now holds `CustomizedStates | null`). Without this, the hook above would re-run a failing or empty script each time a card is shown.
5. `useConfigChanged`'s query is a change signal, not the script text. The customizer reads the text and compares it, so there is no second copy of the script in the cache. A refetch with unchanged text costs one IPC read and nothing else.
6. Added `makeSandbox?: () => ScriptSandbox` to `StudyScreenProps`. It is a local component prop used as a test seam, not a contract.

## Requests to master
- Dependencies: none. CCRs: none. Cross-path edits: none.
- **Handed over (master change 1):** moving `READ_QUERIES.schedulerCustomScriptGet` to `["config","customScript"]` belongs to the CUSTOM-SCRIPT-UI-a re-plan (ui-authoring). After that move, the editor's own query refetches on the same `["config"]` invalidation. `live.ts` keeps its private key either way.
- OPEN_QUESTIONS candidate: decision 1, the live script versus Anki desktop's read-on-entry.

## Risks noticed
- StudyScreen edits are wiring only (one hook call, one prop, the session options), so AW-REF-c's rebuild of the screen keeps `useConfigChanged(reread)` and `makeSandbox` if it moves code around.
- `runCustomizer` now runs on each `advanceTo`. It stringifies the card's states once (cached path), which costs microseconds on the answer → next card path.

## Screenshots (UI steps)
None. There is no visual change.

---

## Round 1 (review fixes, plan `docs/orchestration/plans/CUSTOM-SCRIPT-LIVE-R1.md`)
**Branch:** agent/ui-study/CUSTOM-SCRIPT-LIVE-r1 from 31259126, with origin/main 38c72670 merged in. **Code commit:** d21ab3c2. **Status:** DONE

### Findings → changes → tests
1. **(Must) `start()` kept the old script's finished results.** `start()` now also runs `this.custom.clear()` (`session.ts`).
   - Tests in `session-custom.test.ts`: "start() drops finished results too: after an Undo the new script's states are answered" and "after start(), answering before the new run finishes uses the core's states". **Both were red on FROM-SHA** (`[]` vs `[1, 2]`, and `'{"v":1}'` vs null).
   - Knock-on: with the fix, the StudyScreen Undo test ran card 1 twice. The restart's re-read called `recustomize`, which dropped a run that had already waited for that same read. `onStart` now only calls `c.refresh()`. `start()` has already dropped every result, and every run after it waits for the read (item 2's loop), so `recustomize` there was redundant. The existing Undo test ("exactly [1:v2, 2:v2]") holds unchanged.
2. **(Should) A superseded load in `customize`.** `customize` now loops (`do … while (awaited !== latest)`) until the load it awaited is still the newest.
   - **Addition beyond the plan text, logged here:** the loop alone does not fix the case the finding names ("if the newer load then fails, the text is lost"). An older load's text was discarded as soon as a newer read had *started*. With the newer read failing, the result was the same with or without the loop. So a load now applies unless a *newer load already applied* (`applied` seq). The existing "newest wins when an older one answers last" test still passes. This change is 4 lines in `reload`. Drop it if you disagree; the loop test stands without it.
   - Tests in `index.test.ts`:
     - "customize waiting on a superseded load runs the newest script": red on FROM-SHA (v1 vs v3), and red again with only the loop disabled.
     - "an older load's new text stands when the newer load fails": red on FROM-SHA (`older` resolved false). This one is the test with a failing newer load.
3. **(Master's decision) Don't cache failure nulls.** `scriptCustomizer.customize` now rejects when a non-empty script's run gives no result (timeout, throw, reset, bad output). `CustomScheduler` already logged the warning, and runner.ts is untouched. The session's existing rejection branch does not cache, so `refreshCurrent`, a re-show and a restart run the script again. `null` now only means "no script" (empty, unset or a failed first read) and stays cached. A script that ran and changed nothing returns its states, which are cached as a result. The doc comments for `ScriptCustomizer.customize` and `StudySessionOptions.customizer` say this.
   - Tests:
     - "a failed run rejects, so the session does not keep its fallback" (`index.test.ts`): **red on FROM-SHA** (resolved null).
     - "no script set resolves null" (`index.test.ts`).
     - "a failed run (rejected) is not cached: refreshCurrent runs it again" and "a null result (no script) is cached: refreshCurrent does not run it again" (`session-custom.test.ts`). These two are guards that already passed, because the session never cached rejections. The red part is the customizer contract.
   - Decision: "bad output" (invalid states or customData) counts as a failure and is not cached. The master's rule caches null *only* for "ran and made no change" or "empty". Cost: a failing script runs again when its card is shown, so it runs at most twice per card (prepare and show), with a warning each time.
4. **Test hygiene** (`StudyScreen.custom-script.test.tsx`):
   - The `console.error` spy is restored with `onTestFinished(() => errors.mockRestore())`.
   - "unmounting during a refresh …" now gets the session (`StudySession.prototype.start` spy, `mock.contexts[0]`) and the real customizer (`vi.mock(import("./custom-scheduling"), { spy: true })`, `mock.results`). It subscribes a listener and spies on `customize`. After unmount and the late read, it asserts `notified` and `customize` were not called.
   - Red checks:
     - Removing the `disposed` guard in `reload` fails this test and the unit dispose test.
     - A probe where a disposed refresh answers `true` without making a sandbox fails only on the new assertion: "expected customize to not be called at all, but actually been called 2 times".
5. **Nits:** `refresh()` after `dispose` answers false without calling `load` ("refresh after dispose answers false without reading the script"; red on FROM-SHA, 2 loads instead of 1). StudyScreen passes `makeSandbox` straight through, and the default parameter handles `undefined`.
6. Not this round: CUSTOM-SCRIPT-RECONCILE (see Follow-ups).

All probes were reverted from a scratchpad backup. `git diff` after the restore showed only the intended change.

### Checks
- `just check-fast`: OK (10 changed files; eslint, prettier, tsc, vitest related: 25 files / 295 tests). The first run flagged prettier on StudyScreen.tsx; fixed with `prettier --write`.
- Quick gate, second run (code at d21ab3c2): `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (158s)`. G0 PASS (app rename), G1 PASS (vitest 289), G8 PASS (brand clean, Rust licences ok).
- **First gate run failed G1** (`GATES quick: PASS G0 G8 · FAIL G1 (326s)`). No test failed: 0 failed and 18 skipped. All of `session-custom.test.ts` was skipped after "Hook timed out in 15000ms" in the shared setup hook. The load average was 16-18 on 8 cores, with five fix rounds running. Run alone, every test in that file takes 0-7 ms (`--reporter=verbose`). The re-run passed, as above. Reported as a load flake, not fixed or worked around.

### Owner answers applied
- A-CUSTOM-SCRIPT-LIVE: the script applies right away. This round keeps that and fixes the cases where the old script could still steer a card.
- "all" rows: A-ANKI-REF (no Anki fetch; citations from `tools/parity/anki-ref`); A-NAME-JADE (no product name in code or strings); no new user-facing strings (i18n not touched).

### Skills loaded
react-best-practices, vitest-v4, tdd, ponytail, verification-before-completion.

### Proposed lines for the master (at merge)
- **ANKI_ANALYSIS** (custom scheduling; no section exists yet, so a short "Custom scheduling script" note near the card `data.cd` row, §152): "Anki desktop reads `cardStateCustomizer` once per reviewer entry (`qt/aqt/reviewer.py:182`, `Reviewer.show()`) and keeps it until the reviewer is shown again. **Jade deviates (A-CUSTOM-SCRIPT-LIVE):** a saved or cleared script applies at once to the card on screen and every later card, and an Undo/Redo restart re-reads it."
- **OPEN_QUESTIONS** (CUSTOM-SCRIPT-LIVE entry): "Live custom script vs Anki's read-on-reviewer-entry: owner chose 'Apply right away' (A-CUSTOM-SCRIPT-LIVE). Recorded as a deliberate deviation. A failed script run is not cached and is retried on the next showing of the card, at most twice per card."

### Follow-ups
- **CUSTOM-SCRIPT-RECONCILE (ui-study, already proposed by the master):** `reconcile` swaps in fresh states without `runCustomizer`, and an older run of the same card can overwrite a newer one within one generation. Not touched here.

### Requests to master
- None: no CCR, no dependency, no cross-path edit.

### Risks
- A script that keeps failing now runs about twice per card, with two warnings, instead of once. This is the cost of item 3's rule.
- An Undo restart runs the script once for the head and prefetched cards even when the script did not change, because `start()` drops every result. That is one sandbox run per card, off the answer path.
