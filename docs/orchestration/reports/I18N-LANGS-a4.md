# Report I18N-LANGS a4 — time-axis charts mirror in right-to-left languages
**Agent:** design-system · **Branch:** agent/design-system/I18N-LANGS-a4 · **Head:** see `git log` (code commit `e8de04fe`) · **Base:** main@9058bc99
**Status:** DONE, not split (537 added, 59 removed, 20 files, including 22 + 2 new unit tests, 2 e2e files and 6 screenshots). Before merge the diff goes to apple-designer (master's answer 7).

## Summary
- New `app/src/design/charts/direction.ts`: `isRtl()`, pure `mirrorX(x, width, rtl)` and `useRtl()` (reads `<html dir>`, follows a language switch through a MutationObserver). Left to right, everything is the identity.
- Bar, histogram, line and area charts mirror: bars, lines, areas, crosshair, highlight, gridlines, baseline, x labels, the value axis (now on the right, labels on the outer side), tooltip anchor and its edge flip, and the pointer hit-test. Geometry is laid out left to right and mirrored at the end, so scales and strides are untouched.
- Heatmap: week 0 is the rightmost column, flush right; hit-test and tooltip mirrored. Sparkline: `sparkPoints(..., rtl)` puts the newest point leftmost.
- Keyboard (agreed with apple-designer, master answer 2): in RTL `useChartCursor` negates the horizontal step. ArrowLeft goes to the later datum, ArrowRight to the earlier; Home and End stay first and last in time; heatmap Up/Down stay by day. The live region text is identical in both directions. `moveCursor` stays pure.
- The `style={{direction:"ltr"}}` on the chart svg is gone: the plot inherits the document's direction. Verified in Chromium that `text-anchor="end"` follows `direction` (RTL tick labels sit right of the axis: label right edge 644.8, axis right edge 632.7), so the anchors needed no change.
- Charts' `messages.ts`: Intl formatters per active locale with `-u-nu-latn` (Western digits, A-I18N-DIGITS), cached per locale; falls back to `en` for a tag Intl rejects. **This private helper is taken by a3** (the call sites move to `fmt`).
- Sidebar: the two `toLocaleLowerCase()` calls now pass `currentLocale()`. Select: optional per-option `lang` and `dir`.
- Quick gates: G0 PASS (36 s), G1 PASS (vitest 795, 106 s), G8 PASS. `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL —`. check-fast: OK. E2E: the two spec files with `--workers=2`: 49 passed (1.9 min).

## Tests added
`app/src/design/charts/rtl-charts.test.tsx` (22 tests, `dir=rtl` set on `<html>`, each RTL case with an LTR control). The plan's fifteen are all here, plus extra controls:
1. mirrorX flips x and is an involution (+ LTR identity control)
2. ArrowLeft reaches the later datum in RTL; ArrowRight the earlier (+ LTR unchanged control)
3. Home and End keep first/last in time, both directions
4. bar chart: x of the first datum greater than the last in RTL (+ LTR control)
5. x tick labels run right to left, digits unchanged (+ LTR control, + plot keeps no forced `direction`)
6. value axis on the right in RTL, anchor logical (+ LTR control)
7. tooltip anchors to the mirrored x, edge flip uses the mirrored side (eight bands; LTR `translate-x-0`, RTL `-translate-x-full`)
8. heatmap: week 0 rightmost and flush right (+ LTR control); pointer hit-test maps every cell back (RTL and LTR)
9. heatmap ArrowLeft moves forward one week in RTL, Up/Down by day
10. sparkPoints mirrored: last point leftmost (+ LTR identity)
11. live region text identical in LTR and RTL
12. chart messages format with the active locale and Western digits (`de` gives `1.234,5`; `ar` gives Latin digits)
Also: `sidebar.test.tsx` "type-ahead lowercases with the active locale (Turkish dotless i)"; `inputs.test.tsx` "option lang/dir attributes are set when given".

Seen red before the build (a stub `mirrorX` returning x, nothing else changed): 11 failed, 11 passed. Red: flips x and is an involution; ArrowLeft reaches the later datum; heatmap ArrowLeft moves forward one week; x of the first datum greater than the last; x tick labels run right to left; plot takes the document's direction; value axis on the right; tooltip anchors to the mirrored x; week 0 is the rightmost column; sparkPoints mirrored; chart messages active locale. (The LTR controls, Home/End, live-region and the RTL hit-test pass on a stub: the hit-test passes because an unmirrored plot maps back to itself; its guard is the "week 0 is the rightmost" test.) The Sidebar Turkish test was seen red by reverting the two calls (1 failed). The Select test was not run red (it needs the two attributes, which did not exist); no mutation run.

## The four re-pinned e2e tests (A-RTL-CHARTS, answers 3 and 5)
1. `app/e2e/i18n/rtl.spec.ts`, "time charts keep time running left to right"
   - Before: ar-XB; `expect(order).toEqual({ svgDir: "ltr", firstBeforeLast: true })`.
   - After, renamed "time charts run right to left in RTL": same probe (now `heatmapOrder`), `{ svgDir: "rtl", firstBeforeLast: false }`.
   - Control added: "time charts run left to right in an LTR locale (control)": locale `en`, `{ svgDir: "ltr", firstBeforeLast: true }`.
2. `app/e2e/insights/insights-zoom-rtl.spec.ts`, "Statistics: plot is ltr, x labels increase left to right, title mirrors"
   - Before: `dir` "ltr"; label x increasing; title toRight < toLeft.
   - After, renamed "Statistics: plot is rtl, x labels decrease, title mirrors": `dir` "rtl"; label x strictly decreasing; title toRight < toLeft (unchanged).
   - Control added: "control: Statistics in an LTR locale runs left to right" (`en`: ltr, labels increase, title starts at the left). The probe became the shared `plotFacts`; `statsPlot` takes an optional locale and dir.
   - Header comment (line 16) now names A-RTL-CHARTS.
3. Same file, "Statistics: the legend mirrors while the plot does not"
   - Before: `svgDir` "ltr". After, renamed "Statistics: the legend and the plot both mirror": `svgDir` "rtl". The legend-starts-right assertion is unchanged.
4. Same file, "control: a mirrored plot would be caught"
   - Before: forces `scaleX(-1)` on the svg, expects "labels increase" to be false.
   - After, renamed "control: an unmirrored plot in RTL would be caught": same `scaleX(-1)`, expects "labels decrease" to be false (the flip undoes the mirror, the check sees it).
   - Control added: "control: a mirrored plot in an LTR locale would be caught" keeps the old assertion under `en`.
No other existing assertion changed. All four run and pass; none skipped.

## Baselines that move (I regenerated none)
`gallery.visual.spec.ts`: `insights-dashboard-rtl-light.png` and `insights-deck-rtl-light.png` (the sparklines and charts on those pages mirror). Left-to-right baselines are unchanged by construction (identity). apple-designer regenerates them on this branch on the master's word. Not checked by me: whether other RTL baselines show a chart (the plan found only these two).

## Screenshots (Chromium, 1280x800, ar-XB with the mock backend, light)
In `docs/orchestration/reports/assets/I18N-LANGS-a4/`: `bar-ar-XB.png` (mirrored bar chart: value axis right, first datum "Today" rightmost, labels `[Today]` ... `[28d+]`), `heatmap-ar-XB.png` (week 0 flush right), `spark-ar-XB.png` (end dot leftmost); LTR controls `bar-en.png`, `heatmap-en.png`, `spark-en.png`. They are ar-XB (English text in a RTL embedding), not real Arabic: no `ar` catalogue is on main (the locale `ar` still gives `dir=ltr`; that is a1/a2). Light only: dark and high-contrast show the same geometry, no colour changed, and I took none (gap, named). The sparkline shots are a 3x crop and clipped.

## Decisions & assumptions
Owner answers applied: A-RTL-CHARTS (overrules A-INSIGHTS-RTL-CHARTS), A-I18N-LANGS (RTL is Arabic and Urdu; direction read from the document, `ur` is already in `RTL_LANGUAGES`), A-I18N-DIGITS (Western digits via `-u-nu-latn`), A-APPLE-WEB (no visual change to LTR; tokens only), A-NAME-JADE (no product name in the diff).
Skills loaded: accessibility-compliance, vitest-v4.
1. `Select.tsx`: besides the options map (two attributes) I added the two optional fields `lang` and `dir` to `SelectOption`: without them the options map has no typed source. Nothing else in the file is touched. `git diff main...agent/apple-designer/AW-PRIM` changes 10 lines of Select.tsx (class constants); mine are at the interface (line ~26) and in the map (~line 125). They should merge, but re-check if the AW-PRIM branch merged first (a text conflict would be near `SELECT_ITEM`).
2. `Sidebar.tsx`: one import (`currentLocale`) and the two lowercase calls; nothing else. Charts and Sparkline are mine alone.
3. Design now imports `../../i18n` (messages.ts, Sidebar.tsx). `just check-fast` lint passes; no boundary rule objected.
4. The charts' `useRtl` is reactive (MutationObserver); the `direction` helper doesn't depend on a1's `directionOf`.
5. `ChartFrame.tsx`'s `useChartCursor` keeps its signature `(count, steps?)`; no public prop changed, no CCR.
6. Pseudo-locales (`ar-XB`) fall back through the cache's try/catch only if Intl rejects the tag; Intl accepts `ar-XB-u-nu-latn` and formats as Arabic with Western digits. A pseudo-locale's number formatting therefore follows `ar` rules, not English as `translate` does. Not a problem seen; noted.
7. Surprise: a git worktree has no `node_modules`; `pnpm -C app install --frozen-lockfile --offline` took under 1 s. A python heredoc inside a compound command was refused by the worktree guard; I split it into plain commands, used Edit/Write instead.

## DESIGN_SYSTEM §9 checklist
- Tokens only: no colour, no px added in components; the one new layout number (`ml`) is derived from existing ones. ✔
- Motion: nothing added; bars still grow by transform under motion-safe, fade under Reduce Motion. ✔
- Keyboard: one tab stop kept; arrows follow the eye in RTL; Escape, Enter, Space unchanged (WCAG 2.1.1, 1.3.2). ✔
- Screen reader: live region text unchanged and direction-neutral (4.1.3); the hint text is direction-neutral (3.3.2); table fallback unchanged. ✔
- RTL and i18n: digits Western in every language, formatters follow the active locale, Sidebar type-ahead follows it. ✔
- Light, dark, high contrast: light shots attached; no colour changed. Partial (see Screenshots).
- Gallery: no new component; the Select `lang`/`dir` option has no gallery entry (see below).

## Items of a4 absent from the diff
- Lint rule `no-physical-direction` and the 47 hits (chart SVG coordinates get `// rtl-ok`): a5.
- Fonts, leading, tracking, the new baselines, ja/ko/zh-Hant and the Nastaliq fallback for `ur`: a6 (apple-designer).
- Long-text spec and gallery locale handling: a7.
- DonutChart (a circle, no time axis) and RetentionTable: not touched, by plan.
- A gallery entry for the Select option `lang`/`dir`: not done (dev-gallery untouched); a language picker that uses it (a1/a2/a7) is its first user.
- Moving the call sites to a3's shared `fmt`: a3's step.

## CCR
None.
