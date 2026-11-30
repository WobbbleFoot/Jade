# WARMUP-SCREENS — plan (design-system, a18bd9bcd623187c3, 2026-11-30)

Fixes R33 (fixed 5 s readiness waits against cold lazy screens). The plan came from a read-only turn. Status: **PLAN-OK** (2026-11-30). The master's changes (1–7) and apple-designer's additions (8–13) are at the end; the build must follow them.

## Findings from the code
1. **The gallery sections are not lazy.**
   - `dev-gallery/feature-sections.ts` uses `import.meta.glob(..., { eager: true })`, and `registry.ts` imports every section statically.
   - The gallery entry awaits the four popup chunks before first render.
   - So the gallery's 6× timeouts (deck-options, insights-grid) are probably not "cold lazy chunks". They are more likely the browser fetching and parsing the whole eager graph in each fresh test context (hypothesis H2). Server warm-up cannot reduce that.
2. **The real lazy list** (from `lazy(` and `import(` sites; tauri-API imports excluded):
   - Routed screens (`app-frame/screens.tsx`, a 13-module glob).
     - Covered today: Today, Study and the Insights walk.
     - Not covered: Stats, Browser, DeckOverview, NotetypesManager, Settings, and the Import, Export, CardInfo, FilteredDeck and CustomStudy overlays.
   - Windows reached through `?window=`: About, Placeholder, Add, DeckOptions, Browser, Notetypes, Settings, CardInfo.
   - Frame mounts: HeadlessMounts (Profiles, Onboarding, PluginRuntime) and SyncMount (SyncDialogs).
   - Inside screens: CardInfoSheet, TemplateCodeEditor, HtmlSourceEditor, OcclusionNoteEditor, EditNoteSheet.
3. **The palette "code still loading" test does not depend on a cold chunk.**
   - It holds the chunk itself with `page.route(/CommandPalette/)`, so warming cannot change what it checks.
   - Hypothesis for its 6× failure: `app-frame/type-ahead.ts` `GIVE_UP_MS = 2000` disarms the type-ahead buffer before the held chunk is released and rendered.
   - Falsifier: a local, uncommitted probe with 10 s.
   - It stays a separate finding; the test and the app are not touched.

## Approach: option (a′), recommended
- Keep the global-setup gallery warm-up, the `/` warm-up and the Insights walk.
- Add one `page.evaluate(Promise.all(urls.map(u => import(u))))` from `/` over every lazy module. This compiles each module's whole closure on the dev server, deterministically and with no selectors.
- New `app/e2e/lazy-modules.ts` derives the URL list from the source (`import("…")` targets and `import.meta.glob` arrays under `src/`, tests excluded). It throws on a path that does not resolve.
- New node-only `app/e2e/lazy-modules.spec.ts`, red first:
  - the list contains the 13 screens, the windows and the mount modules;
  - it contains no bare `@tauri-apps` imports;
  - every entry resolves to a file;
  - it is red against a `[]` stub or an Insights-only stub.
- Not chosen:
  - (a) walking each screen: brittle selectors, +40–90 s cold;
  - (b) Vite `server.warmup.clientFiles`: needs a `vite.config.ts` grant, only warms the server, and nothing waits for it to finish. It is added later only if the numbers justify it.
- No change to `vite.config.ts`, `playwright.config.ts`, `src/`, any existing spec, or any baseline. No timeout is raised; no retry, no fixed sleep.

## Diagnosis (Phase A, ~30 min)
1. **Server cold detector.** Run Vite with `DEBUG=vite:transform`. After global-setup, any transform line during the four target specs is a module the warm-up missed: count before N, after 0.
2. **Browser breakdown at 6×.** In fresh contexts with a warm server: time to `[data-gallery-ready]`, the summed server wait (`responseStart − requestStart`), long-task time, the number of module requests, and whether there were two navigations (H3, Vite re-optimisation).
3. **H4, contention.** Record the load average.

## Proofs proposed by the agent
- The mechanism count (primary).
- Unthrottled global-setup time, 3 runs each, before and after.
- 6× throttle ×10 workers=1 arms before and after:
  - keyboard deck-options, 30;
  - axe screens, 120;
  - gallery visual deck-options + insights-grid, 210.
- A CI-like proxy: `nice -n 19 taskset -c 0,1`, workers=4.
- Estimated 2.5–3 h of quiet machine; it would book 3.5 h.

## Master's changes (PLAN-CHANGES)
1. **Stage it.** Run Phase A first, then stop at PARTIAL with the diagnosis results and the H1–H4 verdicts, and a recommendation, before writing the fix. Ask for the quiet slot with "QUIET SLOT NEEDED: Phase A diagnosis, ~30 min".
2. **Proof scope for the build after Phase A:**
   - the mechanism count before/after (primary);
   - global-setup time before/after;
   - the CI-like proxy, because CI runs unthrottled on a 4-vCPU runner, and the R30 failure mode the AW PRs face is server cold compile on first touch.
   - **Drop the 6× ×10 before/after arms (~90 min).** As the plan itself says, they cannot show a meaningful change, and 6× is a stress artefact that CI does not run. They come back only if Phase A shows H1 (a server compile) at 6× and apple-designer asks for them.
3. **If H2 is confirmed,** the master decides option (i) (moving the first-touch gallery tests to `galleryWalker`) or (ii) (accept as a 6× artefact) together with apple-designer, after Phase A. The agent does not do (i) unasked.
4. **Palette:** a separate finding is confirmed. One local, uncommitted `GIVE_UP_MS` probe is allowed; report the result. `type-ahead.ts` and the spec are not changed.
5. **R33's text** is corrected by the master after Phase A.
6. **lazy-modules.ts** stays small. Regex scanning is acceptable if the spec pins the known members and the empty-list case. If it grows past ~60 lines, prefer a short explicit list plus a drift test.
7. **Base:** the build branches after BATCH-13 (PR #12) merges; BLOCKED otherwise.

## apple-designer's view (2026-11-30, adopted) → PLAN-OK
8. **The 6× arms are dropped.** They return only if Phase A shows a server compile at 6× (agreed).
9. **Suite-wide after-count.** One separate full-suite Playwright pass (not timed) runs with `DEBUG=vite:transform`. It reports every module transformed after global-setup. The target is zero; any module that remains must be named and explained (for example, a test-only page).
10. **The H2 decision is fixed before Phase A runs.**
    - The measure: the longest time to `[data-gallery-ready]` in a fresh context on the CI-like proxy, not at 6×.
    - Under 2.5 s → (ii): accept, and R33 says "a 6× artefact, not reachable in CI".
    - 2.5 s or more → (i), moving the first-touch gallery tests to `galleryWalker`. In that case each moved keyboard test needs a focus-equivalence proof: the Tab sequence in the reused page equals the fresh-page sequence, with `resetGallery` resetting focus and the Tab starting point. galleryWalker is proven equivalent for axe results only.
11. **Import-all failures fail global-setup and name the module.** No catch-and-continue: a module that throws under mock IPC is a finding to report.
12. **The spec pins module names in apple-designer's paths.** A rename in AW-MOTION or AW-REST updates the list in that step.
13. **Palette probe:** the result goes to apple-designer either way. Its view: 2 s is right for the real app, so if the probe confirms the cause, the constant stays and the 6× failure is an artefact of the held chunk.
