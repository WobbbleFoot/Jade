# Report PALETTE-BROWSE (+ PREACT-RO, PLAIN-LANG 24-26)
**Agent:** design-system · **Branch:** agent/design-system/PALETTE-BROWSE · **Base:** main@a045750

## Summary
- PALETTE-BROWSE: the palette entry "Open Browse in New Window" now dispatches `openBrowseWindow` and is shown only when that action has a handler (it was gated on and dispatched `openBrowse`). The unit test expectation was wrong (it registered and asserted `openBrowse`); it now registers and asserts `openBrowseWindow`. A corrected expectation, not a weakened test.
- PREACT-RO: audited every ResizeObserver: ChartFrame `useElementWidth`, `useVirtualRows`, Table and Combobox height, Toolbar overflow, TileGrid metrics. SplitView has no ResizeObserver (pointer drag only). All of them set state synchronously inside the callback; the numeric ones rely on React's same-value bailout, which Preact does not give in the same way. New `design/primitives/resize.ts` `observeResize()` defers the callback to one rAF (coalesced, cancelled on disconnect); all six use it. Test: `resize.test.ts`.
- PLAIN-LANG 24: chart rows take an optional `hint` (series/slice, shown under the tooltip row). Gallery uses "Recently learned" / "Well known" with "Under/Over 21 days between reviews".
- PLAIN-LANG 25: gallery strings: "Reviews by hour", "Recently learned", "Well known", "How often you remember" (RetentionTable title and labels).
- PLAIN-LANG 26: no "Optimise FSRS parameters" entry exists in the palette (palette titles come from the menu actions; there is no FSRS action). Nothing to change; the FSRS options screen strings were already done in PLAIN-LANG ("Tune to my reviews").

## Tests added/changed
| Test | Proves |
|---|---|
| AppFrame.test "offers Browse in a new window" (corrected) | palette dispatches `openBrowseWindow` |
| resize.test.ts | RO callback deferred to rAF, bursts coalesced, disconnect cancels, no RO is a no-op |
| charts.test "shows a series hint" | tooltip hint renders |

## For the Preact branches (not touched)
Port `resize.ts` and the six call sites (a cherry-pick of this branch's design/ changes applies). Preact's setState has no render-phase same-value bailout guarantees, so the rAF deferral is what removes the WebKit "ResizeObserver loop" notice. Re-run the WebKit e2e after.

## Visual snapshots (PW_VISUAL=1, --update-snapshots, bar/line/donut/retention-table x light/dark/hc + reduced-motion bar)
Changed on disk: `donut-chart-light.png`, `donut-chart-dark.png`, `donut-chart-light-hc.png` (legend labels). Bar, line and retention-table baselines did not change (Playwright's pixel tolerance absorbed the shorter/longer title text; the strings did change). 25 playwright tests passed, a11y (axe) included.

## Gates
- G0 PASS, G8 PASS. G1 FAIL under load on 2 tests outside my paths, both PASS when re-run alone (17s): `filtered.test.tsx` "validates, counts matches, and saves" (textbox /^Search/ not found in the full run) and `Reviewer.test.tsx` 50 ms budget (51.1 ms on a loaded machine). Treat as flakes; the master's merge-level run will tell.
- eslint (design, app-frame, dev-gallery) clean; tsc --noEmit clean; vitest for app-frame, design, dev-gallery, stats: 623+ passed.
- G7 startup bundle: one 20-line helper plus rAF; no new dependency. Not measured at merge level.
- Expect a merge conflict with P15.05a in app-frame/palette and dev-gallery strings.
