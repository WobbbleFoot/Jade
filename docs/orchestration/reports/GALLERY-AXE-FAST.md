# GALLERY-AXE-FAST — report (PARTIAL: build done, timed proofs waiting for a quiet slot)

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

## Proofs NOT done yet (need the quiet slot; I have no SendMessage tool, so I could not ask)
1. Timed before/after at `--workers=2` (wall, summed, median of non-iframe sections).
2. 399-result equivalence diff old (per-page, scratch copy of the HEAD spec) vs new, JSON reporter, with violation summaries.
3. Planted violation (scratch, reverted) x light/dark/light-hc: exactly that test fails, 396 others pass.
4. 1/2/4 workers.
5. Isolation: failing test then a passing one on the same worker.
