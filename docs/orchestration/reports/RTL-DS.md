# RTL-DS: right-to-left follow-ups in the design system and app frame

Branch `agent/design-system/RTL-DS` from `b02a949`.

## Summary
1. Sidebar toggle `<PanelLeft />` mirrors in RTL (`rtl:-scale-x-100`); `KNOWN_PROBLEMS` and its "still reproduce" test are deleted from `rtl.spec.ts`.
2. Chart files use logical properties (`ChartFrame` 263/290-307, `HeatmapCalendar` 143/147, `RetentionTable` 34/71/90). Time stays left to right (interim decision): the plot `<svg>` gets CSS `direction: ltr` (the `dir` attribute is not applied on `<svg>`; my first try with it failed the new e2e test, which showed `rtl`).
3. User text isolated with `<bdi>`: sidebar labels (section and rows), palette item titles, SearchField list labels.
4. `settled(page)` in `e2e/i18n/helpers.ts` replaces the fixed 500 ms in the pseudo-locale spec.

## What each chart does in `ar-XB`
| Chart | Plot (axes, bars, cells, SVG text) | Around it |
|---|---|---|
| Review history, forecast, any `CartesianChart` | left to right, time runs left to right, y axis at the left | title, summary, legend, tooltip rows (value at the end edge), data table (first column at the start, numbers at the end) mirror |
| Heatmap calendar | left to right (first week at the left) | the "Less / More" scale and spacing mirror (`pe-1`/`ps-1`) |
| Donut | unchanged (a circle; centre label is centred) | legend and table mirror |
| Retention table | a table, not a plot: fully mirrored (`text-start`/`text-end`, `pe-2`) | |
The tooltip is positioned in plot pixels (`left: x`), which is physical and correct with the LTR plot.
Covered by `rtl.spec.ts` "time charts keep time running left to right" (heatmap cells: svg `direction` is `ltr`, first cell left of last) and the existing chart unit tests.

## Done-when
1. `KNOWN_PROBLEMS` gone; `rtl.spec.ts` passes for every screen and window, both sizes.
2. Above.
3. `design/rtl-isolation.test.tsx` (3 tests): an Arabic deck name next to Latin ones, and the reverse, each alone in a `<bdi>` in the sidebar (section header and rows: exactly 3 `bdi`), search recents (`tag:` + Arabic) and palette titles (`Go to` + Arabic; Arabic alone). jsdom has no layout, so it checks the isolation; the e2e mock names are all English (as P15.05c noted), so I did not add Arabic names to the shared mock.
4. Fixed settle gone. `settled()` waits for: fonts ready, no finite animation running, and the page's text length and width unchanged across two reads two frames apart. Not merged: `layoutProblems` (reflow) and `layout` (i18n) answer different questions (overlaps and any clipped text vs bracketed catalogue messages), so sharing one helper was not a small move; left separate.
5. See results.

## Results (real output)
- Quick gate `--level quick --paths app/src/design,app/src/app-frame,app/e2e/i18n`:
  ```
  G0 PASS — app (292s)
  G1 PASS — vitest 1673 (236s)
  G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (8s)
  GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (536s)
  ```
- `playwright test e2e/i18n e2e/a11y/reflow.spec.ts --workers=2 --repeat-each=3`: `240 passed (15.4m)` (i.e. three passes in a row of both i18n specs and reflow).
- G7: `G7 PASS — bundle total 2104534B (baseline 1904972) bundle startup 495866B (baseline 475509) benches SKIP(load 23.87 > 16; rerun at checkpoint) (47s)`. Total is +10.5 % of baseline but the gate's limit is passed; the +4.9 kB over the P15.05c figure (2,099,698 B) is this step's classes, `<bdi>` and the style prop plus other merged work; benches were skipped by the gate for host load.
- LTR unchanged: logical utilities equal the physical ones in LTR; `<bdi>` is inline with no box; the svg `direction` is already `ltr`; the icon class is `rtl:` only. Checked by running the whole `e2e/gallery.visual.spec.ts` (`PW_VISUAL=1`, it is skipped otherwise) against the committed baselines: `401 passed, 1 failed` (the gallery covers charts, sidebar, search field and palette in light, dark and high contrast). The one failure, `gallery dark study-reviewer-answer` (155,708 px differ), fails identically on the untouched base `b02a949` (checked by detaching to it and running that case: light and high-contrast pass, dark fails); it is the reviewer card frame, REVIEWER-SHOT-STABLE's lane, not this step. `e2e/command-palette.spec.ts` passes. No baseline regenerated.

## Requests
- None. (CCR: none. Dependencies: none; `pnpm install --offline --frozen-lockfile` only populated `node_modules`.)

Owner answers applied: A-Q13, A-Q17, A-P16.01, A-ANKI-REF (no network used).
Skills loaded: accessibility-compliance, impeccable, webapp-testing (first three tool calls).
