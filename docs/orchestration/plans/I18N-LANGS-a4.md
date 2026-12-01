# I18N-LANGS a4: confirming plan (agent a9df547e4370614a0 phase 1, 2026-11-30)

PLAN: I18N-LANGS a4 (design-system), read-only. Base main 40abfc02. I wrote nothing. Skills loaded: accessibility-compliance, vitest-v4.

1. FILE LIST vs main
- `useDirection`/`mirrorX`: absent. New file design/charts/direction.ts. It reads `document.documentElement.dir` and exports a pure `mirrorX(x,width)`.
- design/charts/ChartFrame.tsx: exists. The `direction:"ltr"` is at line 242, the tooltip align at 180-188 and `useChartCursor` at 55.
- CartesianChart.tsx, HeatmapCalendar.tsx, grid.ts, messages.ts: exist.
- design/insights/Sparkline.tsx: exists. `sparkPoints` is at line 39.
- design/primitives/Sidebar.tsx: exists. `toLocaleLowerCase()` at 333 and 337.
- Select.tsx: exists. `options` map at line 118.
- No separate tooltip file; it lives in ChartFrame.
- The keyboard model is `moveCursor` in grid.ts, called from ChartFrame.
- Touched, with tests: those above plus charts.test.tsx, charts-logic.test.ts, insights.test.tsx, a new rtl-charts.test.tsx, the Select test, e2e/i18n/rtl.spec.ts, e2e/insights/insights-zoom-rtl.spec.ts.
- Compared with AW-PRIM: `git diff main...agent/apple-designer/AW-PRIM` touches none of design/charts, design/insights, Sidebar or Select. No overlap now. Select (dev-gallery section only) is the one to recheck at build.
- Nothing in the plan moved.

2. KEYBOARD (RTL)
- ArrowLeft moves to the later day or datum and ArrowRight to the earlier one, so the key points the way the time axis runs (WCAG 2.1.1, and 1.3.2 for meaningful order). Home and End stay first and last in time. The heatmap's Up and Down stay by day.
- Implementation: pass `steps.horizontal` negated from `useChartCursor` in RTL. `moveCursor` stays pure. Its "last on ArrowLeft" comment becomes "backward step".
- The live region keeps announcing the same text, such as "Tue 3 Mar: 42 reviews" (SC 4.1.3). No direction word is read. `dir` and `lang` come from the document, and the tooltip text sits in a `<bdi>`-safe run. The sr-only keyboardHint text stays "Use the arrow keys…", which is direction-neutral (SC 3.3.2).

3. FOUR RE-PINNED E2E TESTS (A-RTL-CHARTS, master answer 5)
- rtl.spec.ts "time charts keep time running left to right".
  - Before: `{svgDir:"ltr", firstBeforeLast:true}`.
  - After, renamed "time charts run right to left in RTL": `{svgDir:"rtl", firstBeforeLast:false}`, i.e. the first cell right of the last.
  - LTR control stays: the same probe under `en` expects `{ltr, true}`.
- insights-zoom-rtl.spec.ts "plot is ltr, x labels increase left to right, title mirrors".
  - Before: `dir` is "ltr" and label x increases.
  - After: `dir` is "rtl", label x decreases, and the title is still at the right.
  - Header line 16 and the test count are updated.
- Same file, "the legend mirrors while the plot does not".
  - Before: svgDir "ltr".
  - After, renamed "the legend and the plot both mirror": svgDir "rtl".
- Same file, "control: a mirrored plot would be caught".
  - Before: the detector flags a mirrored plot.
  - After: the inverted control. It flags an unmirrored plot in RTL, and an LTR-locale control keeps the old assertion.
- No unit test pins the old behaviour (checked: charts.test.tsx uses ArrowRight and ArrowLeft only in LTR).

4. NEW UNIT TESTS (written first)
In design/charts/rtl-charts.test.tsx unless noted; `dir=rtl` is set on `<html>`.
- `mirrorX flips x and is an involution`.
- `LTR is the identity` (control).
- `ArrowLeft reaches the later datum in RTL; ArrowRight the earlier; LTR unchanged`.
- `Home/End keep first/last in time`.
- `bar chart: x of the first datum is greater than the last in RTL`.
- `x tick labels run right to left, digits unchanged`.
- `value axis sits on the right in RTL, text-anchor flips`.
- `tooltip anchors to the mirrored x, edge flip uses the mirrored side`.
- `heatmap: week 0 is the rightmost column; the pointer hit-test maps back to the same cell`.
- `heatmap ArrowLeft moves forward one week in RTL`.
- `sparkPoints mirrored: last point is leftmost`.
- `live region text is identical in LTR and RTL`.
- `chart messages format with the active locale and Western digits` (messages.ts: `Intl` with currentLocale() and -u-nu-latn, one shared `fmt` if a1 has merged, else a local one-line helper).
- In the Sidebar test: `type-ahead lowercases with the active locale` (Turkish dotless-i case).
- In the Select test: `option lang/dir attributes are set when given`.

5. BASELINES THAT MOVE
- gallery.visual.spec.ts: insights-dashboard-rtl-light.png and insights-deck-rtl-light.png.
- I regenerate none. apple-designer does it on my branch.
- LTR baselines are unchanged: the mirror is the identity there.

6. LEFT TO OTHERS
- a5: the `no-physical-direction` lint rule and the 47 hits (the chart SVG coordinates get `// rtl-ok`).
- a6 (apple-designer): fonts, leading and tracking, new baselines. Under answer 10 the list needs ja/ko/zh-Hant fonts and a Nastaliq fallback for ur.
- a7: the long-text spec.
- a4 also does not touch DonutChart (a circle, no time axis), nor RetentionTable.

7. SIZE
About 450 to 550 changed lines including tests, so a4 is not split. If the diff passes 600, the split is a4a (direction.ts, ChartFrame, CartesianChart, Sparkline) and a4b (Heatmap, messages, Sidebar, Select, e2e).

DIFFERENCES FROM THE PLAN FILE
- Plan answer 10: RTL is `ar` and `ur`. `directionOf`/`RTL_LANGUAGES` in i18n/locales.ts needs `ur`. That is a1's file, so a4's direction helper reads `document.dir` and does not depend on it.
- The tooltip alignment uses Tailwind `translate-x` classes with a physical `left:` style. I will mirror the anchor x, not the classes.

CCR / DEPENDENCY: none. The new design/charts/direction.ts is inside my paths. Public props are unchanged. The Select `lang` per option is optional.

QUESTIONS FOR MASTER
1. May a4 use a local number-format helper until a1's `fmt` lands, to be swapped later? I propose yes.
2. Confirm the keyboard direction (ArrowLeft goes later in RTL) is wanted. A-RTL-CHARTS does not say.

## Master's answers (PLAN-OK, 2026-11-30, master project-hercules-a7)
1. **A private number-format helper is fine** until a1's `fmt` lands: one function in the charts' `messages.ts`, with the active locale and `-u-nu-latn`. The report names it as taken by a3 (the call sites move to `fmt`).
2. **Keyboard:** the arrows follow the eye. In right-to-left, ArrowLeft moves to the later datum and ArrowRight to the earlier; Home and End stay first and last in time; the heatmap's Up and Down stay by day. apple-designer is asked to object before the build if it wants otherwise.
3. **The four re-pinned e2e tests are approved under A-RTL-CHARTS** exactly as listed, each shown before and after in the report, each with its left-to-right control kept. No other existing assertion changes.
4. **Pictures:** you regenerate none. The two baselines you named are regenerated by apple-designer on your branch on the master's word.
5. **Direction** comes from the document, as planned (`ur` is already in `RTL_LANGUAGES` on main).
6. **Size:** split into a4a and a4b as you propose only if the diff passes 600 lines.
7. **Before merge** the diff goes to apple-designer.
