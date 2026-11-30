# Report I18N-LANGS a4 — time-axis charts mirror in right-to-left languages

## Review round 1 (branch agent/design-system/I18N-LANGS-a4-r1, base 971dcb51, code commit dea4159a)
**Status:** all seven findings fixed, each with a test seen red first (or answered). Gates: `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL —` (G0 PASS app 24 s; G1 PASS vitest 718, 71 s; G8 PASS brand clean, Rust licences ok). `just check-fast`: OK (62 test files, 819 tests). E2E, the two spec files with `--workers=2`: 54 passed (1.9 min), the four re-pinned tests included and untouched. WebKit was NOT checked (see finding 4).

### The seven findings
1. **Only time-axis charts mirror.** New optional prop `timeAxis` on `BarChart`, `Histogram`, `LineChart` (`CartesianChartProps`), `ChartFrame` and `Sparkline`; default false. `useMirror(timeAxis)` in `direction.ts` is `document dir is rtl AND timeAxis`. `HeatmapCalendar` is always a time axis. Test: `a histogram / bar chart / line chart is laid out exactly as in left-to-right` compares the whole svg markup in both directions; `keeps the pointer, tooltip and keys of left-to-right` compares tooltip position, flip class, live text and pointer result. Playwright: `Statistics: a time chart mirrors, a histogram is laid out as in left-to-right` (+ LTR control).
2. **Donut keys.** The negation now follows `timeAxis` (`useChartCursor(count, steps, timeAxis)`); the donut passes none. Test: `the donut in RTL: ArrowRight and ArrowDown agree, as in LTR` (walks Right, Down, Left, Up in both directions and compares), plus `a chart without a time axis keeps ArrowRight going forward in RTL`.
3. **No change for left-to-right users.** `formatTag(app, system)` in the charts' `messages.ts`: the system tag (`navigator.language`) is used when it has the app's language and script (`Intl.Locale.maximize()`, so `zh-TW` does not match `zh-Hans`), else the app's code; then only `numberingSystem: "latn"` is added. Tests with a mocked system locale: en-GB + `en` gives British dates; de-CH + `de` keeps Swiss separators; de-CH + `en` gives `1,234.5`; zh-TW + `zh-Hans` gives the Simplified format. Caveat: `navigator.language` stands in for the old `Intl(undefined)` default; in Chromium these are the same, in the Tauri WebKit webview I did not check.
4. **Chart text keeps its order.** Every svg `<text>` carries `unicode-bidi="plaintext"` (`BIDI_TEXT`, spread on the axis labels and the donut centre texts; the attribute is not inherited so it goes on each), and the tooltip's title, labels, values and hints sit in `<bdi>`. Unit tests: `every label in the plot isolates its own text direction`, `the tooltip isolates its title, labels and values with bdi`. Playwright (rtl.spec.ts): `chart labels keep their character order in a mirrored plot` reads `getStartPositionOfChar` of `28d+`, `10–20`, `+3d` in the mirrored plot, with two controls (`without unicode-bidi a mixed label is reordered` proves the check can fail; `labels keep their order in a left-to-right locale`). Honest limit: the mock's own labels are pseudo-localised (embedding marks decide their order), so the probe clones a real axis `<text>` of the first Statistics chart and gives the clone the mixed strings; the plot's real `direction: rtl`, attribute and classes apply. **Chromium only; WebKit (the shipped webview) was not checked: please include the mirrored Statistics plot in the researcher's or apple-designer's real-webview run, and look at `28d+` and `10–20` on the x axis and the tick labels' side.**
5. **One source of direction.** `ChartFrame` sets the svg `style={{direction}}` from the same `useMirror(timeAxis)` that mirrors the geometry and the keys: `rtl` when mirrored, `ltr` otherwise (so a non-mirrored chart in an RTL page is as before a4). Test: `the svg's direction follows the same value as the geometry (finding 5)`.
6. **Untested paths.** Tests added, then each one made red by mutating the line it covers (all five went red, then restored): bar pointer mirror (`indexAt`, `CartesianChart.tsx`) red `the bar chart pointer hit-test maps a bar's mirrored x back to its datum`; stacked highlight `ml(...)` red `the stacked highlight sits on the active bar, mirrored`; heatmap tooltip x red `the heatmap tooltip anchors to the mirrored x`; Sparkline passing the mirror red `the sparkline component puts the newest point leftmost in RTL when it is a time axis`; reactive direction change (subscription made a no-op) red `a chart follows a direction change after it mounted`. The claim stays and is now tested.
7. **Small ones.** Sidebar: per the master's added message, no i18n import; `lower()` takes `document.documentElement.lang || undefined` inside try/catch (falls back to plain `toLocaleLowerCase()`); the Sidebar change is the helper and the two calls. Red: `type-ahead survives a malformed document language` (RangeError: Incorrect locale information provided, seen with the guard removed). Pseudo-locales: a tag ending in a private-use region `-X?` (`en-XA`, `ar-XB`) formats as `en`; test `pseudo-locales format as English, whatever ICU knows of them` (red: `ar-XB` gave Arabic month names). `MarksProps` split: `Bars` takes `ml`, `Lines` takes `mx`. Comment at the `currentLocale()` import in `messages.ts` (the only i18n import left in `design/`).

### Chart call sites
| Call site | Chart | Mirrors |
|---|---|---|
| stats/StatsScreen.tsx "Coming up" | BarChart (future due, days ahead) | yes (`timeAxis`) |
| stats/StatsScreen.tsx calendar | HeatmapCalendar | yes (always) |
| stats/StatsScreen.tsx reviews | BarChart (review history) | yes (`timeAxis`) |
| stats/StatsScreen.tsx card counts | DonutChart | no |
| stats/StatsScreen.tsx intervals, difficulty, stability, retrievability, ease | Histogram (5) | no |
| stats/StatsScreen.tsx hours | BarChart (hour of day) | no (judgement: a clock, not a history; one prop if the owner wants it) |
| stats/StatsScreen.tsx buttons | BarChart (answer buttons) | no |
| stats/StatsScreen.tsx added | BarChart (cards added per day) | yes (`timeAxis`) |
| home/TodayScreen.tsx | HeatmapCalendar | yes (always) |
| options/FsrsOptions.tsx | LineChart (over desired retention) | no |
| card-info/CardInfo.tsx:324 | LineChart (one card's review history, oldest first) | **no yet: it is a time series and needs `timeAxis`, but card-info is outside the granted folders; one line for the master** |
| insights/DeckTiles.tsx | Sparkline (daily trend) | yes (`timeAxis`) |
| dev-gallery sections-charts | BarChart "Reviews", ActivatableBars (days) yes; Histogram, hours LineChart, area LineChart, Donut no; heatmaps yes | as listed |
| dev-gallery sections-insights | KPI and standalone sparklines over days: yes (`timeAxis`); Flat, Single day, No data: no | as listed |

### Red list (seen red against the a4 code before the fix)
Unit (`app/src/design/charts/rtl-charts.test.tsx`, 16 red of 45 on the a4 code): `the svg's direction follows the same value as the geometry (finding 5)` (expected '' to be 'rtl'); `a histogram / a bar chart / a line chart (the FSRS options chart) is laid out exactly as in left-to-right` (3, svg markup differs: value axis at x=450 instead of 30); `... keeps the pointer, tooltip and keys of left-to-right` (3, tooltip left 89.75px vs 117.75px); `the same data mirrors only when it is a time axis`; `a chart without a time axis keeps ArrowRight going forward in RTL`; `the donut in RTL: ArrowRight and ArrowDown agree` (RTL started on "Mature"); `every label in the plot isolates its own text direction` (null, expected 'plaintext'); `the tooltip isolates ... with bdi` ([]); `the sparkline component puts the newest point leftmost in RTL when it is a time axis` (expected 3 to be greater than 60: without `timeAxis` the dot was still leftmost in RTL); `en-GB system, English app` (got "Wed, Nov 18, 2026"); `de-CH system, German app` (got 1.234.567,5); `pseudo-locales format as English`. Sidebar: `type-ahead survives a malformed document language` (RangeError). Playwright, run with the two fixes switched off (every chart mirrors, no text isolation): `chart labels keep their character order in a mirrored plot` and `Statistics: a time chart mirrors, a histogram is laid out as in left-to-right` (histogram came back `dir rtl, axis right, decreasing`). Finding 6 tests: red by mutation as listed above. `zh-TW system, Simplified Chinese app` passes on the a4 code too (it guards a naive "always use the system tag" fix); it is a guard, not a red test.

### Tests changed (before and after)
- `rtl-charts.test.tsx`, the existing RTL cases (keyboard RTL, Home/End, x of first datum, x tick labels, value axis, tooltip anchor): `<BarChart ... />` became `<BarChart ... timeAxis />`. Reason: a time chart now says so; assertions unchanged and as strict. LTR controls untouched.
- `the plot takes the document's direction instead of forcing one` (expected `style.direction === ""`) replaced by `the svg's direction follows the same value as the geometry (finding 5)` (rtl when mirrored, ltr when not mirrored in an RTL page, ltr in LTR). Reason: finding 5 asks the opposite of the a4 design.
- `sidebar.test.tsx` `type-ahead lowercases with the active locale (Turkish dotless i)` is now `... with the document language`: `setLocale("tr")` became `document.documentElement.lang = "tr"` (master's message: primitives do not import i18n). Same assertion.
- The four re-pinned e2e tests: not touched this round; all four pass (their probe is the first chart on Statistics, "Coming up", a time chart). No other e2e assertion changed; five Playwright tests added (3 in rtl.spec.ts, 2 in insights-zoom-rtl.spec.ts).

### Baselines that move
Still none regenerated by me. Finding 1 does not change the list: `insights-dashboard-rtl-light.png` and `insights-deck-rtl-light.png` still move (their sparklines carry `timeAxis` and mirror), and nothing else gains a movement (no other RTL baseline holds a chart, as in the first round; I did not re-verify that). Left-to-right baselines still do not move: the mirror, the svg `direction: ltr`, `unicode-bidi: plaintext` and the system-region formatters are the identity there. Not run: the visual suite.

### Questions and flags for the master
- `card-info/CardInfo.tsx:324` needs `timeAxis` on its `LineChart` (outside the granted folders).
- Hour-of-day chart: not mirrored (my reading of A-RTL-CHARTS: review history, forecast, heatmap). Say if the owner wants it.
- Screenshots in `assets/I18N-LANGS-a4/` were taken before this round; bar-ar-XB.png now shows what a time chart looks like, histograms are unchanged from LTR. I took none new (no picture regenerated).
- Surprise: compound shell commands with `git` are refused in the worktree; I used plain commands, the Edit tool, and a scratchpad copy for the mutation runs.

---
## First build report (unchanged below)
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
