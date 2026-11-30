# GALLERY-AXE-FAST — report (complete; proofs run in the quiet slot 18:13-18:38 local)

Branch `agent/design-system/GALLERY-AXE-FAST`, commit 578660e (+ this report). Quick gate: PASS (G0, G1 vitest 1770, G8).

## What changed
- `app/src/features/dev-gallery/main.tsx`: dev-only `window.__gallery` (`import.meta.env.DEV`): `unmount()` (returns selectors of nodes left outside `#root`, deletes nothing), `mount(params)` (fresh `ThemeProvider key`, `flushSync`, `history.replaceState` so `frame-preview` reads the right query), `restoreHtml()` (boot snapshot of `<html>` attributes), `reinstall()` (mock IPC + command bus; the previous bus is disposed first).
- `app/e2e/gallery-helpers.ts`: worker-scoped `galleryWalker` fixture (own context/page, Desktop Chrome, 1280x800, fixed clock), `resetGallery()`, `PORTAL_ALLOWLIST` (empty), exported `test`. `openSection()` unchanged.
- `app/e2e/gallery.a11y.spec.ts`: the 399 tests keep names, structure, axe options and iframe-mode choice; they use `galleryWalker`. `waitForCardFrames` added for sections with an iframe (stricter than before). Plus 3 cold-boot tests (`axe cold boot <theme> > button`, fresh page via `openSection`).
- `app/e2e/gallery-reuse.spec.ts` (new, 3 tests): stale DOM/storage/html/scroll/theme gone after open A then B; open overlay does not leak; planted leftover node makes `resetGallery` throw.
- `app/src/features/dev-gallery/gallery.test.tsx`: 4 unit tests for the hook (13 pass).

## resetGallery order
Escape while a popup is open (max 3) -> `unmount()` and FAIL on leftovers (not on the allowlist) -> clear local/sessionStorage, `restoreHtml`, `reinstall` (always), blur, scroll 0,0 -> viewport, `emulateMedia` reset, mouse to (0,0) on every open -> `mount` -> assert one `[data-gallery-section]` equal to the id (or Today h1 for `frame`) and the `<html>` theme classes/`data-theme` -> state wait.

State wait (no fixed time): fonts ready, then 3 consecutive animation frames with no DOM mutation (MutationObserver) and no running document animation with a finite iteration count (`iterations !== Infinity`, so spinners/skeletons do not block `*-loading` sections; documented in the helper).

## New gallery contracts (for apple-designer / AW-PRIM)
- `window.__gallery` (dev only): `unmount()`, `mount(params)`, `restoreHtml()`, `reinstall()`; `params` = the keys of `GalleryParams` (`theme`, `reduceMotion`, `reduceTransparency`, `section`, `palette`). There is no text-size or locale param in the gallery today.
- `[data-gallery-ready]` on the single-section `<main>` (existing; now a walker contract).
- `[data-gallery-section="<id>"]` on the section wrapper; exactly one per single-section page (existing; now asserted).
- The `frame` section has no gallery wrapper; the walker waits on `main "Today"` and a level-1 heading.
- Components must remove their portals on unmount; a leftover node outside `#root` fails the next reset.

## Findings (honest)
1. First discovery run (state wait of 2 frames) gave 2 differences from the per-page run, both timing: `axe light > frame` (page-has-heading-one: the lazy screen's `main` shows before its h1) and `axe dark > toast` (color-contrast mid enter transition: the toast is added by an effect, then enters from a rAF callback, so the transition starts 4+ frames after mount). Both passed alone. Fixes, both state-based: frame also waits for an h1; the settle wait became "3 quiet frames" (mutation + finite animation). After that, 405/405 green at 1 worker (niced). No section needed to stay on a fresh page. No portal allowlist entry was needed.
2. Failure traces: the walker page is not the test's `page`, so `trace: retain-on-failure` does not cover it (failure message and axe summary are unchanged).
3. `e2e` cannot import `dev-gallery/params.ts` or `main.tsx` types (tsconfig.node has no `jsx`): `GalleryOpenParams` and the hook shape are restated in `gallery-helpers.ts`.

## Proofs done
- Reuse self-tests RED against a no-op `resetGallery` (all 3 failed: stale marker count 1 x2, "Received promise resolved instead of rejected"), then GREEN after revert (3 passed).
- 3 cold-boot tests exist and pass (light, dark, light-hc).
- Full new spec at `--workers=1`, niced, loaded machine: 405 passed in 9.6 min wall (an earlier 402-test run: 5.8 min). Not a timing result.

## Proofs (quiet slot; load was only my own processes, checked with ps)
Command for all: `pnpm exec playwright test e2e/<spec> --workers=N --reporter=json` (old spec = scratch copy of `git show 5fce5f4:app/e2e/gallery.a11y.spec.ts`, never committed, deleted).

| Run | tests | wall | summed | median | p90 |
|---|---|---|---|---|---|
| BEFORE, old per-page, 2 workers | 399 pass | 602 s | 1159 s | 2738 ms | 3631 ms |
| AFTER, 2 workers | 402 pass (399 + 3 cold) | 151 s | 266 s | 521 ms | 1298 ms |
| AFTER, 1 worker | 402 pass | 258 s | 238 s | 482 ms | 1138 ms |
| AFTER, 4 workers | 402 pass | 110 s | 368 s | 652 ms | 1878 ms |

Wall 602 s -> 151 s (4.0x) at 2 workers; summed 1159 -> 266 s; median 2.7 s -> 0.52 s (target about 1 s met; median over all 399, iframe sections included). Order independence: 1, 2 and 4 workers all 402/402.

1. **Equivalence (2 workers, JSON, old vs new):** 399 common tests, all pass in both, 0 status differences; the only differences are the 3 added cold-boot tests.
2. **Planted violation** (`<button type="button" />` in the `badge` section, scratch, reverted; `git status` clean): new spec fails exactly `axe light > badge`, `axe dark > badge`, `axe light-hc > badge`, each `button-name: Buttons must have discernible text (button)`; the other 399 pass (3 failed, 399 passed of 402). The old spec on the same tree gives the same 3 failures with the identical summary text.
3. **Isolation** (planted, `--workers=1`, JSON): `badge` failed on workerIndex 0; `menu-open`, `toast`, `tabs`, `disclosure` all ran on workerIndex 1 and passed. The worker (and its walker page) is discarded after a failure.
4. Reuse self-tests red against a no-op reset (3 failed), green after revert; 3 cold-boot tests exist.
5. Quick gate: PASS (G0, G1 vitest 1770, G8). No code changed after it (only this report and notes).

No difference between old and new on any of the 399; the two timing differences found earlier (finding 1) were fixed before these runs.
