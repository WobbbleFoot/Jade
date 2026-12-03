# Report FIX-CLOSESYNC-CI — the close-sync harness test emitted before the listener existed
**Agent:** sync · **Branch:** agent/sync/FIX-CLOSESYNC-CI · **Head:** branch tip · **Base:** main@16ceeb53
**Status:** DONE

## Summary
- **Cause (Proven): a race in the test, not in the product code and not a leak from another file.**
  - The failing test is `closeSync.test.tsx › useSyncOnClose › through the real window loader and a mocked Tauri close event › inside Tauri the same close is held and syncs`. It renders the hook with `win={undefined}`, so the hook loads the real window through `loadCloseWindow()`.
  - That registration is asynchronous: first a dynamic `import("@tauri-apps/api/window")`, then `onCloseRequested`, which calls `plugin:event|listen` on the mocked event plugin.
  - The test then waited with `settle()` (one `act` with 30 microtask turns) and emitted `tauri://close-requested`. `settle()` does not prove that the listener is registered. When the import takes longer than that (full suite, CPU contention), the emit reaches no listener and the close is lost. No close means no overlay, so the body is an empty `<div />`, which is exactly the CI output.
  - Cross-file state is ruled out. CI and local runs both report "173 workers spawned", so each file gets its own worker and `ipc-bootstrap.test.ts` cannot leak into this file. Between the last green run (e7c4d66a) and red (0f761467, 16ceeb53), no change touches `features/sync`, `src/test`, the vitest/vite config, `design/testing` or the theme. The batch only added load. The race has existed since SYNC-ON-CLOSE (f5141602).
- **Fix (test only, owned path):** the describe block now watches `listen`/`unlisten` of `tauri://close-requested` at `window.__TAURI_INTERNALS__.invoke`. It has to look there because, with `shouldMockEvents`, `mockIPC` answers event-plugin calls itself and never passes them to the handler. The test then `waitFor`s exactly one live close listener before it emits. The assertions are unchanged, and the wait is condition-based with no timeout raised.
- **Proof:** see Evidence. It went red on unmodified main in the full suite, and red/green/revert-red under a deterministic slow import. After the fix, 5 consecutive full-suite runs were green.
- Quick gate: `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (60s)`.

## Evidence
1. CI: runs 47035297719 (0f761467) and 47039842988 (16ceeb53), `G1 FAIL — vitest`, `TestingLibraryElementError: Unable to find role="dialog" and name "Syncing before closing"`, body `<div />`.
2. Local red on unmodified 16ceeb53 (full suite, `pnpm exec vitest run`, 8 cores): `Test Files 1 failed | 172 passed (173)`, the same test, the same message. Alone, the file passes 47/47, including 3 runs under 24 busy-loop CPU spinners. Natural reproduction rate locally: 1 red in 10 full runs. The other 9 had tagged timing logs and ran under 8 spinners, plain, or `taskset -c 0-3`. In those runs the listener was registered 4–44 ms after the effect started, only just ahead of the emit. CI failed 2 out of 2 runs.
3. Deterministic mechanism repro: a temporary `await new Promise(r => setTimeout(r, 100))` before the dynamic import in `closeWindow.ts` (tagged `[DEBUG-cs01]`, removed):
   - old test: `FAIL … Unable to find role="dialog" and name "Syncing before closing"` (`Tests 1 failed | 1 passed | 45 skipped`), the CI symptom exactly
   - fixed test: `Tests 2 passed | 45 skipped`
   - test reverted to the old one: red again with the same message
   - fix restored: green
4. After the fix: 5 consecutive full-suite runs (`pnpm exec vitest run`), each `Test Files 173 passed (173) | Tests 2650 passed (2650)`, exit 0. Other agents' builds were running at the same time (load average about 32 on 8 cores). Runs 1–3 used the fix before `prettier`/`tsc` tidied its types (formatting and a type annotation only, the same runtime code). Run 5 used the committed bytes. The red/green/revert-red in item 3 was repeated on the committed bytes, with the same results.
5. Quick gate on the committed branch: `G0 PASS — app scans rename (39s)` · `G1 PASS — vitest 541 (19s)` · `G8 PASS — brand clean` · `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (60s)`.

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| (changed) closeSync.test.tsx › inside Tauri the same close is held and syncs | It now emits only once the real loader has registered the close listener. Same assertions. | SYNC_PROTOCOL §6 sync on close |

## Decisions & assumptions
Owner answers applied: none specific (A-SHIP-FAST: Vitest full run is a CI concern; fixed forward).
Skills loaded: diagnosing-bugs, red-green-proof, vitest-v4, systematic-debugging.
1. The fix is in the test, not in `useSyncOnClose`. In the app the listener is registered long before a user can close the window. A close that arrives before registration is simply not held, and that is acceptable: there is no data to lose before the collection has loaded. So I did not change the product behaviour.
2. `waitFor`'s default 1 s timeout is kept. The measured registration time under load was at most 44 ms.

## Requests to master
- None. No cross-path edits; `platform/ipc-bootstrap.test.ts` is not involved.

## Risks noticed
- Same pattern elsewhere: `ipc/queries.test.tsx` already re-emits inside `waitFor` (safe for an idempotent event), and `app-frame/frameMounts.test.tsx` never emits. No other test emits into a listener that sits behind a dynamic import.
