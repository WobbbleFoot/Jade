# Report SCRIPT-SANDBOX-CSP: custom scheduling scripts run in release builds
**Agent:** platform · **Branch:** agent/platform/SCRIPT-SANDBOX-CSP · **Base:** a47d65cc (master/BATCH-238)
**Status:** written; TypeScript green. **Rust is not compiled.** READY FOR RUST SLOT.

## Summary
- The sandbox page was a `srcdoc` frame, so it inherited the app's CSP, which refused its script. It is now a page of its own, `/script-sandbox.html` on `jade-card`, with its own CSP. The app's CSP is unchanged.
- `sandboxDocument()` stays the one source. A Vite plugin writes it into the build and serves it on the dev server with the same CSP header, so dev, the mock and e2e work without Tauri.
- The CSP is today's policy plus `sandbox allow-scripts`. `app/e2e/fixtures/script-sandbox-csp.txt` pins the Rust constant to the TypeScript one.
- `navigation.rs` lets exactly that URL through: no query, no fragment, no prefix match, in WebKit's and Android's URL forms. On Windows it is refused as a page, like every frame document of ours. A test pins this.

## Checks
| Check | Result |
|---|---|
| Three new TypeScript tests (URL per platform, header pin, no `srcdoc`) | red first, then green |
| Vitest: `platform`, `custom-scheduling`, the study screen's script test | 220 of 220 |
| `tsc` (both configs), ESLint, Prettier, rustfmt, CI layout self-test | clean |
| `vite build` | writes `script-sandbox.html` (6.6 KB) |
| Dev server with the mock, by `curl` | the same bytes as the build, with the CSP header |
| Rust units and the two real-webview tests | NOT COMPILED, NOT RUN |
| e2e `custom-scheduling.security` (one selector changed) | NOT RUN |

## Real-webview tests (`shell/script_sandbox_proof.rs`)
1. `a_custom_script_runs_under_the_apps_csp`: the shipped shell and the app's CSP; a script changes a state and sees no Tauri or DOM. Control: the same page as `srcdoc` never becomes ready.
2. `a_custom_script_cannot_reach_the_network`: without the shell, whose dead proxy would hide a hole. `import()` of a LAN address is refused and no connection arrives. Control: a preconnect link in the window's page reaches a second listener.

## Deviations from the plan
- **The app's own `runner.ts` is not in the real-webview test.** It isn't a separate file in the build, and bundling it needed a second Vite config and a CI step. The test speaks the same messages itself. The runner's one new line, the URL, has unit tests, and e2e drives the whole runner. My one-off run of the real runner, which found this bug, can be repeated in the Rust slot.
- Remote `importScripts` and nested workers are not tried there: the worker's prelude removes both before the script runs. `import()` can't be removed, so it is the one that tests the CSP.

Skills loaded: none new in this dispatch.

## Requests to master
- `tools/gates/rdeps.py`, after the card-frame line (not in my grant): `("app/e2e/fixtures/script-sandbox-csp.txt", "jade-app", QUICK_AND_MERGE),  # protocols/csp.rs`. I added the fixture to the two path lists in ci.yml, next to the card-frame one.
- Rust slot, then a Playwright slot.
