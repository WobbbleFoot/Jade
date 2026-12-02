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
