# Report AXE-HEAVY — make the accessibility scan of the heavy Insights gallery entries fast and stable
**Agent:** design-system · **Branch:** agent/design-system/AXE-HEAVY · **Head:** see `git log -1` · **Base:** master/BATCH-6@cd963f9
**Status:** DONE

## Summary
- Cause found by measurement: it was not the DOM. Inside the page, `axe.run` over the 560 tiles of `insights-grid` takes 0.5 to 0.8 s. The rest was `@axe-core/playwright`'s default partial-results mode (`runPartial` in each frame, then `finishRun` in a second page), which carries every rule's result for every node (passes included) between processes.
- Fix: `gallery.a11y.spec.ts` uses `.setLegacyMode(true).options({ resultTypes: ["violations"] })`. Same rules, same elements, same tags, no exclusion added, no timeout raised, no retry.
- Equivalence checked with a seeded control (3 unnamed buttons on the page, 2 buttons and an image inside a same-origin iframe): default mode, legacy mode and legacy plus violations report identical violations (`button-name x5, image-alt x1, region x1`).
- A lighter `InsightsTile` (fill painted on the tile, no fill span) was built and measured: no gain in-page (760 ms against 850 ms, noise), so it was reverted. `InsightsTile` and `TileGrid` are unchanged.
- Added a unit test that pins the DOM window of a 50,000-card grid.
- Done when:
  1. before/after under the same load: grid 26.5 s to 4.7 s, map-worst 23.9 s to 4.4 s (a third of 30 s is 10 s) ✔
  2. `gallery.a11y.spec.ts --grep insights --workers=2 --repeat-each=5` under 8 busy workers: **105 passed (10.0m)**, i.e. 7 Insights entries x light, dark, light-hc x 5 runs; slowest whole test (page load plus scan) 9.3 s ✔
  3. `insights.test.tsx` "pins the DOM size for 50,000 cards at the fallback size (AXE-HEAVY)": 22 rows x 10 columns = 220 tiles, at most 4 elements per tile; 99/99 in `src/design/insights` ✔
  4. Quick gate: `G0 PASS — app (192s) · G1 PASS — vitest 1597 (117s) · G8 PASS`; G7: `G7 PASS — bundle total 2079726B (baseline 1904972) bundle startup 491374B (baseline 475509) (11s)` (no app source changed, so these are the base's numbers) ✔

## Measurements (before and after, same session)
Load = 8 busy `worker_threads` loops I started, on a host that other agents were also loading (load average 13 to 20). DOM = elements in the page at scan time. "Ready" = goto until `[data-gallery-ready]`. Axe = `AxeBuilder.analyze()` wall time. Lighter-spec means the axe call only; the pages are the same.

| Entry | DOM nodes (tiles) | Idle before | Idle after | Loaded before | Loaded after |
|---|---|---|---|---|---|
| insights-grid | 2291 (560) | ready 2.0 s, axe 6.8 to 7.2 s | axe 1.4 to 1.6 s | ready 9.1 s, axe 26.5 s (29.7 s in another run, over budget) | ready 11.9 s, axe 4.7 s |
| insights-map-worst | 1653 (416) | ready 2.1 s, axe 5.5 s | axe 1.4 to 1.7 s | ready 6.8 s, axe 23.9 s | ready 8.5 s, axe 4.4 s |
| insights-kpi (ordinary) | 157 (0) | ready 1.4 s, axe 1.0 s | axe 0.6 to 1.7 s | ready 5.5 s, axe 4.1 s | ready 2.6 s, axe 0.6 s |

In-page `axe.run` alone (5 runs, idle-ish): grid 660 to 1300 ms, map-worst 460 to 910 ms. Slowest in-page rules on the grid: target-size 0.77 s, color-contrast 0.44 s, aria-allowed-attr 0.34 s. Each `analyze()` also pays about 0.4 s of fixed cost per call.
Per grid in the DOM: 200 tiles (224 px high grids, 10 rows), 160 (the 50,000-card grid at `h-40`, 8 rows), 416 on the map (16 rows). The window is the viewport plus 2 rows of overscan, as designed.
The "ready" times (Vite dev-server page load under load) are not part of the axe cost and are unchanged by this step; the test budget also covers them.

## What I could not reduce, and why
The in-page scan is linear in elements (about 1 to 2.5 ms per tile on an idle machine). It is already about 0.7 s, so it is not the floor worth attacking: removing a span per tile did not change it measurably.

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| `insights.test.tsx` "pins the DOM size for 50,000 cards at the fallback size (AXE-HEAVY)" | rows, tiles and elements per tile of a 50,000-card grid are bounded | plan §8.3 |
| (spec change) `gallery.a11y.spec.ts` | same axe rules and tags, now cheap | gate G6 |

## Decisions & assumptions
Owner answers applied: A-P16.01 (no network, nothing commercial: nothing external used; axe is already a dependency), A-Q13 (AA contrast: every axe rule including color-contrast still runs on every element in all three themes), A-ANKI-REF (read; no Anki source needed for this step; no command was refused). The "How to use" section and SUBAGENT_PROTOCOL §2 were read before starting this time.
Skills loaded: diagnosing-bugs, accessibility-compliance, webapp-testing
1. `resultTypes: ["violations"]` also hides "incomplete" (needs review) results from the test; the spec never read them (it asserted on `violations` only).
2. Other specs that use AxeBuilder on large pages (`e2e/a11y/*`, `image-occlusion-review.spec.ts`) are not mine and unchanged; they may benefit from the same two calls if they get slow.
3. The measurement specs were scratch files, kept out of the repo (`.claude/tmp/AXE-HEAVY-*`, git-ignored).

## Requests to master
- Optional follow-up: apply the same `setLegacyMode(true)` plus `resultTypes: ["violations"]` in `app/e2e/a11y/helpers.ts` (not in my paths) if its screen scans ever get slow.
- No visual baselines are affected (no rendered change).

## Risks noticed
- Legacy mode cannot reach opaque-origin frames (see Revision 1, which replaces my earlier claim that no gallery entry has one).

## Revision 1 (review finding 1: legacy mode drops cross-origin frames)
The finding was right and my first report was wrong ("every gallery frame is same-origin" was only true of my seeded control, which used a plain srcdoc frame).
1. **Per-entry mode.** `gallery.a11y.spec.ts` counts `iframe` elements at scan time (after the 600 ms settle). Any entry with one is scanned exactly as before my change (default mode, all result types); entries without one use legacy mode with `resultTypes: ["violations"]`. Commit 8638c7e.
2. **Control, sandboxed frame** (`sandbox="allow-scripts"`, no `allow-same-origin`, like CardFrame) holding an unnamed button and an image without alt, in a gallery page:
   - default mode (before my change, and now for such entries): reported `button-name:iframe>button`, `image-alt:iframe>img`, `region:iframe>img`;
   - legacy plus violations (my first commit): reported **nothing** (`[]`), so the review's concern was real: the first commit would have silently skipped the card frame's contents;
   - the spec's final scan path (same builder logic, copied into a scratch spec): `hasFrame:true`, reports `button-name:iframe>button`, `image-alt:iframe>img` (region is disabled by the spec, as before).
   Second control on a page without a frame, final path: `hasFrame:false`, reports `button-name` and `color-contrast` for a seeded unnamed button and low-contrast text, and no `region`: the tags and the disabled-rule list are still applied.
3. **Entries containing an iframe today** (census of all 130 ids in `SECTION_IDS`, light theme, 700 ms after load, counting `iframe` in the page): `study-reviewer` (3), `study-reviewer-answer` (3), `study-reviewer-worst` (3). The other 127 have none. `insights-card` (P18.05c) is not on this base; the per-page guard covers it when it arrives, with no id list to maintain.
4. **A bug I introduced and caught while re-running:** my first draft of the per-entry change called `.options({ resultTypes })` after `withTags`/`disableRules`; `AxeBuilder.options()` replaces the whole option object, so tags and the `region` exemption were dropped and tooltip and menu-open failed on `region` (9 failures of 390). Fixed by calling `options()` first (commit 8638c7e); the first commit already had the right order. The earlier 105-pass loop was therefore valid. Note for the future: always call `options()` before `withTags`/`disableRules`.
5. **Re-runs, real output:**
   - `gallery.a11y.spec.ts`, every entry, all three looks, `--workers=2`: `390 passed (19.0m)`.
   - `--grep insights --workers=2 --repeat-each=5` under 8 busy workers: `105 passed (10.4m)`.
   - Quick gate: the first run after the commit failed G0 on Prettier (a long line in the spec); formatted, then `G0 PASS — app (111s)` (`--only G0`), and the same-tree full quick run gave `G1 PASS — vitest 1597 (118s)`, `G8 PASS — brand clean`. The final edit after those runs was Prettier formatting and one comment, no logic.

## Screenshots (UI steps)
None: no UI change.
