# GALLERY-AXE-FAST — approved plan, pending apple-designer's read (design-system afcee118183fb15c2 phase 1; master PLAN-OK with changes 2026-11-29)

## Finding
The gallery has no in-app route. `?section=` and `?theme=` are read once at boot in `main.tsx`: `parseGalleryParams`, then top-level await on four popup chunks, then `createRoot`. So every test does a full reload, then `openSection` waits for `fonts.ready` plus a fixed `waitForTimeout(600)`.

## Files (about 250 lines)
- `app/e2e/gallery-helpers.ts`: exports
  - the worker-scoped fixture **`galleryWalker`** (type `GalleryWalker`), with `walker.open(section, {theme, reduceMotion})`;
  - `resetGallery()`.

  `openSection()` is unchanged, for the visual specs and other users.
- `app/e2e/gallery.a11y.spec.ts`: the 399 tests keep their names, per-section × per-theme structure, expectations, axe options and the iframe-mode choice. They use `galleryWalker`. `waitForCardFrames` is added for sections with an iframe, which is stricter than today; flag it in the report.
- `app/src/features/dev-gallery/main.tsx`: a dev-only `window.__gallery.open({theme, section, motion})`:
  - `root.render(null)` in `flushSync`;
  - clear portals outside `#root`;
  - re-render `<StrictMode><ThemeProvider key={n} storage={createMemoryAppearanceStorage(...)}><Gallery/>`.
  It exists in the dev gallery only, never in the production build. This is apple-designer's lane: it has been told.
- `app/src/features/dev-gallery/gallery.test.tsx`: unit tests for the hook.
- `app/e2e/gallery-reuse.spec.ts` (new): the stale-DOM check (open A, then B, and A's marker is absent) and the reset self-test (a planted leftover node makes `resetGallery` throw). Both are red against a no-op reset.
- Not touched: `gallery.visual.spec.ts` (it keeps its fresh-page `test.fail()` self-test), the Playwright config, manifests.

## resetGallery (apple-designer condition a)
1. Escape until no dialog, menu or Base UI popup remains.
2. Unmount via the hook.
3. Blur the active element and scroll to 0,0.
4. **Always re-install the mock IPC** (master change: mandatory, not "if it keeps state").
5. Apply the theme and text size, and mount the section.
6. Wait for `[data-gallery-ready]` (or main "Today" for `frame`), then `fonts.ready`.
7. Assert that `[data-gallery-section]` holds only the requested id and that the html theme attributes match.

The fixed 600 ms wait becomes a state wait: two animation frames and no running document animations.
**Master change: no fixed-time fallback.** If a result differs from the per-page run, report it as a finding and keep that section on a fresh page via `openSection` until it is understood.

## Proof (apple-designer condition b)
1. **Planted violation:** one unlabelled control in one section, scratch only and reverted. Exactly that test fails in each of light, dark and light-hc on the fast run; the other 396 pass. The output goes in the report.
2. **Equivalence:** run the old per-page spec and the new one with the same command. Diff the 399 per-test results, including the violation summaries, from the JSON reporter. Any difference is a finding.
3. **Order:** runs with 1, 2 and 4 workers.
4. **Isolation:** a failing test followed by a passing one on the same worker shows the worker is discarded after a failure, so nothing cascades.

## Measurement
Use the Step 0 command and worker count (`--workers=2`). Report wall and summed time for this spec, before and after. The target is a median under about 1 s for the non-iframe sections; report what you get.
Run it on a quiet machine: ask the master for a slot.

## Owner rules
- CI-SPEED: no test is weakened or deleted.
- A-APPLE-WEB and A-APPLE-WEB-2: no visual baseline changes.

## apple-designer's five changes (accepted by the master, 2026-11-29; mandatory)
1. **Reset what a fresh browser context used to reset.** Add these to `resetGallery`, between unmount and mount:
   - clear `localStorage` and `sessionStorage`;
   - restore `<html>` to its boot state (`dir`, `lang`, `class` and every `data-*` attribute) from a snapshot taken once at boot;
   - move the pointer to a neutral point, and re-apply media emulation and the viewport on **every** open, not only when they differ.
2. **No silent portal deletion.** After `root.render(null)`, the hook **returns** whatever it found outside `#root`: a count, plus a short selector per node. `resetGallery` **fails** on a non-empty answer unless the node is on a short allowlist with a reason. A leftover node means a component leaks on unmount; deleting it would hide that. (The planned self-test "a planted leftover node makes resetGallery throw" depends on this.)
3. **The state wait must end on spinners.** "No running animation" means no running animation with a **finite** iteration count: filter on `effect.getComputedTiming().iterations !== Infinity`. Otherwise the wait never ends on `*-loading` sections (spinners, skeleton pulse, indeterminate progress). Say so in the helper's comment.
4. **Cold boot stays covered.** Keep at least **one fresh-page test per theme** in `gallery.a11y.spec.ts`, through `openSection`: 3 tests. The hosted PR job does not run `gallery.visual.spec.ts` (`GATES_SKIP_VISUAL=1`), so without these nothing on every PR would boot a section cold (`parseGalleryParams`, the top-level popup preload).
5. **Helper shape for the AW walker.** `walker.open(section, params)` takes the same keys as `parseGalleryParams`: theme, text size, reduced motion, and locale or direction if the gallery has them. The re-render passes `params` to `<Gallery params={params} />`, as `main.tsx` does today. The report lists the contracts this adds in the gallery (`window.__gallery`, `data-gallery-ready`, `data-gallery-section`), so apple-designer carries them through AW-PRIM, as it does `data-narrow`.
