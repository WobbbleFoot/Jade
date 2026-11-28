# PREACT-PROOF: queued step (owner, 2026-12-01)

**When:** after SIZE-2 and FRAME-H1 merge. The local part runs alongside wave 2. The large CI runs are queued for **Dec 1** (Actions minutes reset), with nothing hosted before then.
**Base:** `agent/research/SIZE-2-preact` (fc50276), rebased on main after the SIZE-2 merge. **Never merge it to main without the owner's decision** (LOG 2026-12-01T03:12Z).
**Owners:** platform (tauri-driver, CI jobs) and design-system (WebKit Playwright project, axe). The master runs the Orca pass with the owner.

## Local (this machine, Linux)
1. Add a Playwright `webkit` project on the Preact branch only (`playwright install webkit`, about 100 MB), then run the full e2e and axe suite.
2. Build the app, add `tauri-driver`, and run a smoke e2e on the real WebKitGTK 2.54 (WebKitWebDriver is installed): Today → Study → grade → Browse → menus/dialogs/palette → editor.
3. Orca screen-reader checklist (manual: master plus owner): Today, Study, Browse, dialogs, menus and tooltips, focus after the lazy popup swap.
4. Measure startup time with the SIZE-2 startup marks, React against Preact, in WebKitGTK.

## CI, queued for Dec 1 (one manual dispatch, `platforms=all`)
- **Windows:** `tauri-driver` + Edge WebDriver smoke e2e on the built app (real WebView2).
- **Linux:** the same smoke e2e on WebKitGTK.
- **macOS:** the full e2e and axe suite with Playwright WebKit (close to WKWebView, not identical; Tauri has no macOS WebDriver).
- Plus the existing `check` and `fork-build` on all three OSes.
- Estimate: about 150–250 quota minutes (macOS counts 10×, Windows 2×).

## Remaining gap
A real WKWebView on macOS: a manual 15-minute click-through on a Mac, or an hourly cloud Mac. The owner decides.

## Decision input for the owner
A size and startup-time table (React against Preact) and every failure found, with a recommendation.
- PREACT-RO follow-up (2026-12-01): if Preact is approved, port app/src/design/primitives/resize.ts + its 6 call sites from agent/design-system/PALETTE-BROWSE (cherry-pick applies cleanly), then re-run WebKit e2e.
