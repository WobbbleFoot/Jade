# Report REAL-WEBVIEW-SMOKE — real-webview smoke test (FRAME-DEV-REAL item 3)
**Agent:** platform · **Branch:** agent/platform/REAL-WEBVIEW-SMOKE · **Head:** see branch · **Base:** main@48ec324
**Status:** DONE (case (c) is red on base by design: R27)

## Summary
- `tools/smoke/` (`webdriver.mjs`, `smoke.test.mjs`, `README.md`) plus `just smoke`, `smoke-dev`, `smoke-dist`. It drives the real `athena-app` binary in WebKitGTK through `/usr/bin/WebKitWebDriver`.
- Why `tools/smoke/`, not `app/e2e-real/`: it has no npm dependency, so it adds no `package.json` or lockfile entry. The app's lint, typecheck and prettier do not touch it. `tools/` already holds plain `.mjs` tools with `node --test`.
- **No dependency added** (so no cargo-deny or JS licence step). `tauri-driver` is not installed and not in the offline cargo cache; it is only a proxy that sets `webkitgtk:browserOptions`. The harness does that itself with Node `fetch`. The app needs `TAURI_WEBVIEW_AUTOMATION=true` (`tauri-runtime-wry` `lib.rs:4716`), which the test sets.
- Display: the native one (`DISPLAY=:0`, Xwayland). Xvfb is not installed here; the README says `xvfb-run just smoke` for headless.
- Isolation: `XDG_DATA_HOME`, `XDG_CONFIG_HOME` and `XDG_CACHE_HOME` point at a `mkdtemp` dir, removed in `after`. Verified: no `/tmp/athena-smoke-*` and no leftover app, driver or vite processes. Children run detached and are killed by process group.
- Cases (both flavours):
  - **(a) passes.** Import `crates/testkit/fixtures/parity/packages/latest-noscheduling.apkg` through the real `import_apkg` IPC command and reload. Today shows "Study All". The Reviewer opens. A card frame reports `data-ready=true`. Inside the frame, `#qa` holds the card text ("[...] is the capital of France"). That text is not in the app's own DOM.
  - **(b) passes in `dist`.** The binary is built with `--features tauri/custom-protocol` into `target/smoke-dist`, with the Vite-built `app/dist` embedded and no dev server. It additionally asserts that a drawn frame's `src` is served by `athena-card:` or `http://athena-card.localhost`. Dev mode (the `just dev` shape, R23) loads the frame from `localhost:1420`.
  - **(c) FAILS on base for the R27 reason.** The Add window opened via `windows_open("add")` shows "Add\nAdd\n\nThis window is coming soon.". It is named `(c) R27: ...` and not skipped. I did not check it against WIRE-WINDOWS (not reported yet).
- Not done: I did not prove that (a) would have caught R23 itself, because it is already fixed on this base. A mutation check (put the old dev-server null-origin refusal back and confirm (a) fails) is left to the master or a follow-up.

## Run times and exact commands (8 cores, another agent building)
- `cargo build -p athena-app`: 2m40 (dev). `cargo build -p athena-app --features tauri/custom-protocol --target-dir target/smoke-dist`: 4m26 cold. `pnpm -C app build`: about 30 s.
- Test run only: dev about 20 s (includes starting Vite), dist about 7 s.
- Commands: `just smoke`, or `just smoke-dev` and `just smoke-dist`. Manually:
  - dev: `SMOKE_MODE=dev node --test tools/smoke/smoke.test.mjs`
  - dist: `SMOKE_MODE=dist SMOKE_BIN=target/smoke-dist/debug/athena-app node --test tools/smoke/smoke.test.mjs`
- Quick gate: `GATES quick: PASS G8 · SKIP G0 G1` (no Rust or app paths changed).

## Findings and caveats
- Vite listens only on `[::1]:1420` here, so the readiness probe uses `http://[::1]:1420/`.
- The Reviewer holds several iframes with `data-ready=true`, some empty (index 0 has no `#qa`). The test looks in every drawn frame for text.
- A raw `invoke` import bypasses the UI's cache invalidation, so the test reloads the page before looking for the deck. This is a test choice, not a bug I can confirm.
- With the owner's Athena open, the single-instance plugin would swallow the test binary. Port 1420 must be free in dev mode (fixed `devUrl`). Both are in the README.
- Node `--test` with the output piped to `tail` hung once because Vite grandchildren kept the pipe open. Fixed by the process-group kill. Redirect to a file when running from a tool.

## Proposed text for docs/ARCHITECTURE.md (testing chapter; master-owned)
> **Real-webview smoke (`just smoke`).** Every other UI test runs in Chromium against mock IPC, so it cannot see problems that only exist in the real webview: the sandboxed frame's null origin against the dev server (R23), unmounted window screens (R27), the `athena-card` protocol. `tools/smoke/` runs the real binary in WebKitGTK via `WebKitWebDriver` (no `tauri-driver`, no npm dependencies) on a throwaway XDG profile. It has two flavours: `dev` (debug binary + Vite, like `just dev`) and `dist` (frontend embedded with `tauri/custom-protocol`). It imports a small package, opens the Reviewer and asserts a card is drawn inside the card frame, and asserts the Add window is not the placeholder. Linux only: macOS has no WKWebView driver, and Windows would need msedgedriver.

## Proposal for CI (I did not edit workflows)
- `ubuntu-latest`, apt: `libwebkit2gtk-4.1-dev webkit2gtk-driver xvfb` (plus the usual Tauri build deps and Node and Rust setup), run as `xvfb-run just smoke`.
- Time: about 10 to 12 minutes cold (two cargo builds), about 3 minutes with a warm cache (cache `target/` and `target/smoke-dist`). Could be cut to one build by running only `smoke-dist` plus a dev run of the same binary.
- Recommend: a separate non-blocking job on pushes to main for a week to measure flake, then a required gate once (c) is green (after WIRE-WINDOWS). Until then (c) makes it red; either mark that job `continue-on-error` or merge it after WIRE-WINDOWS.
- Open question for CI: `webkit2gtk-driver` must match the installed `libwebkit2gtk-4.1` version.

## Requests to master
- None blocking. Optional: a mutation check for R23, and the CI job above.
