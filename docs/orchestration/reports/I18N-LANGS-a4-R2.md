# Report I18N-LANGS a4, review round 2 (the last round)

**Agent:** design-system · **Branch:** `agent/design-system/I18N-LANGS-a4-r2b` · **Base:** `1f9d6b3f` (the master's WIP commit from the dead agent's edits, on top of the red-test commit `3696c9eb`). Nothing merged.
**Status:** all six findings fixed or answered; each has a test I saw fail before and pass after. The WIP commit was read in full and kept: nothing in it was wrong. Two test-only fixes and one stronger test were added (below).

## Findings

| # | Fix | Test (file) | Red evidence |
|---|---|---|---|
| 1 | `formatTag(app, system)` in `design/charts/messages.ts`: while the app language is the English source (`SOURCE_LOCALE`, no catalogue active) the system locale decides, plus `-u-nu-latn`; a translated app language decides otherwise, and the system tag still wins when it is the same language and script (de-CH in the German app). | `English source active: a de-DE system keeps its dates and separators`, `... a fr-FR system keeps its formats, with Western digits`, `an Arabic-digit system keeps its month names but shows Western digits`, `a translated app language wins over a system in another language` (all `rtl-charts.test.tsx`). | With `messages.ts` put back to its `3696c9eb` state: 6 failed of 53. de-DE gave `1,234.5` (wanted `1.234,5`); fr-FR gave `Wed, Nov 18, 2026` (wanted `mer. 18 nov. 2026`); ar-EG gave `Wed, Nov 18, 2026`. |
| 1 (test rewrite) | The old test "a system language that is not the app's gives way to the app language" (system de-CH, app en, expected `1,234.5`) is gone. Before: it locked in US formats for a German machine. After: the four tests above (a German or French machine keeps its own formats while English is the source; a translated app language wins over a foreign system language). | as above | n/a |
| 2 | The system locale is `new Intl.DateTimeFormat().resolvedOptions().locale` (what `Intl(undefined)` resolved to: ICU's default, which follows the region), resolved once; `resetFormatCache()` test hook clears it. `navigator.language` is no longer read. | `language en-US with region GB keeps en-GB dates` (the test sets `navigator.language` to en-US and the resolved locale to en-GB). | Same run as finding 1: it gave `Wed, Nov 18, 2026`, wanted `Wed, 18 Nov 2026`. |
| 3 | `isolate(text, mirrored)` in `design/charts/direction.ts` wraps a mirrored plot's label in FSI ... PDI (U+2068 ... U+2069, written as escapes in the source, not as invisible characters). `bidiText(mirrored)` keeps `unicode-bidi: plaintext` on mirrored text only, as a helper, not as the thing the order rests on. Used for the value-axis ticks and the x labels in `CartesianChart.tsx`. | Vitest `a mirrored plot wraps every label in FSI ... PDI, around the label as given`. Playwright (`app/e2e/i18n/rtl.spec.ts`): `chart labels keep their character order in a mirrored plot` (probe reads the real label's marks, then measures `getStartPositionOfChar` for `28d+`, `10–20`, `+3d`), `isolation marks alone keep a label's order in a mirrored plot` (clone's `unicode-bidi` set to `normal`, so only the marks can keep the order), kept controls `control: without isolation a mixed label is reordered in a mirrored plot` (can fail) and `control: labels keep their order, and carry no marks, in a left-to-right locale`. | Vitest, source from `86d6f283` (round 1): `a mirrored plot wraps every label ...` failed (`0: expected false to be true`). Playwright, `isolate()` made the identity: both order tests failed (`the real label carries the isolation marks`: expected true, received false). |
| 4 | Isolation and `unicode-bidi` only where the plot is mirrored. The donut lost `BIDI_TEXT` altogether (it never mirrors), so its text is what it was before a4, byte for byte. A left-to-right plot, and a non-time chart in a right-to-left document, add nothing to any text. | `a left-to-right plot has no isolation marks and no unicode-bidi`, `a chart without a time axis in an RTL document is plain too`, `a donut label starting with a Hebrew letter is untouched in an English UI` (centre label `עברית 12`: text unchanged, no `unicode-bidi`, svg `direction` ltr). | Round 1 source: 3 failed (`expected true to be false`; the attribute was on every text), plus the finding-3 test above: 4 failed in all. |
| 5 | `timeAxis` added to the `LineChart` in `card-info/CardInfo.tsx` (the granted line; the chart opens at line 324, the prop sits at line 332). | `Card Info's review history mirrors in a right-to-left document: the svg reads right to left` (+ control `is unchanged in a left-to-right document`) in the new `design/charts/time-axis-call-sites.test.tsx`. | Round 1 `CardInfo.tsx`: failed, `expected 'ltr' to be 'rtl'`. |
| 6a | Pseudo-locales return `en-u-nu-latn` first, using the existing `isPseudoLocale`. | `pseudo-locales format as English, whatever ICU or the system knows`, now run on a de-DE and an en-GB system (en-GB is the case the old language-match rule got wrong: it kept British dates for `en-XA`). | Early return disabled: `ar-XB on de-DE: expected 'الأربعاء، 18 نوفمبر 2026' to be 'Wed, Nov 18, 2026'`. |
| 6b | Sidebar type-ahead: no module-level helper; an inline guard (`Intl.getCanonicalLocales(lang)` in a try, malformed tag gives the default locale) at the two `toLocaleLowerCase(lang)` call sites, the locale read from `document.documentElement.lang`. No import of the i18n module. | `type-ahead survives a malformed document language`. | Guard commented out: failed, `RangeError: Incorrect locale information provided`. |
| 6c | The Sidebar tests restore `<html lang>` to what they found (they used to remove it). A `beforeEach` sets `en`, and an `afterEach` asserts it is still `en`. | `<html lang> as found` (the `afterEach`, in `sidebar.test.tsx`). | Turkish test's `finally` put back to `removeAttribute("lang")`: failed, `expected null to be 'en'`. |
| 6d | The doc examples in `Sparkline.tsx` and `KpiCard.tsx` show `timeAxis`. | n/a (comments) | n/a |

## What I kept and dropped from the WIP commit
- Kept: everything in `1f9d6b3f` (the `formatTag`, `isolate`/`bidiText`, donut, CardInfo, doc examples, Sidebar inline guard, test changes, the new call-site test). I ran each of its fixes red (above) rather than trust it.
- Dropped: nothing.
- Changed on top of it:
  1. The invisible U+2066 to U+2069 characters sat as raw characters in `direction.ts`, the unit test and `rtl.spec.ts` (unreadable, and bidi control characters in source is the "Trojan Source" hazard). They are now `⁨`-style escapes. No behaviour change.
  2. The test helper `system()` stacked a second spy on `resolvedOptions` when called twice (stack overflow, found when I made the pseudo test loop over two systems), so it now restores first. The en-US/GB test sets the navigator spy after it.
  3. The pseudo-locale test now covers en-GB as well as de-DE (it would have passed with the old rule on de-DE alone).

## Honest limits
- Chromium only. No real WebKit check this round, as told (apple-designer's picture run or the researcher's slot C). FSI/PDI is plain Unicode and does not rest on any `unicode-bidi` support, which is why it was chosen; I did not see it render in WebKit.
- In a real Tauri webview `new Intl.DateTimeFormat().resolvedOptions().locale` is what the formatters used before a4 when called with no locale; I tested it with a mocked `resolvedOptions`, not on a de-DE operating system.
- The tooltip's `<bdi>` (round 1) is still in place in every direction. It is HTML, not SVG text, and the master's round-2 finding 4 names the SVG text; but a Hebrew-initial label in the tooltip of a left-to-right chart is isolated where it was not before a4. Say if you want that gated on the mirror too (it is a small change to `ChartFrame.tsx`).
- `options/FsrsOptions.tsx:154` is a `LineChart` over desired retention (not a time series), so it stays unmirrored, as in round 1.

## Gates and tests
- Vitest, the charts, insights and Sidebar folders: 10 files, 206 tests passed. Single files before: `rtl-charts.test.tsx` 53 passed, `sidebar.test.tsx` 11, `time-axis-call-sites.test.tsx` 2.
- Playwright `e2e/i18n/rtl.spec.ts`, `--workers=1`, Chromium: 38 passed, 0 failed (includes the two order tests and both controls).
- Quick gate: see the line at the bottom (filled in after the run).

## Files changed (round 2, on top of round 1 `86d6f283`)
`app/src/design/charts/CartesianChart.tsx`, `DonutChart.tsx`, `direction.ts`, `messages.ts`, `rtl-charts.test.tsx`, `time-axis-call-sites.test.tsx` (new); `app/src/design/insights/KpiCard.tsx`, `Sparkline.tsx`; `app/src/design/primitives/Sidebar.tsx`, `sidebar.test.tsx`; `app/src/features/card-info/CardInfo.tsx` (one line, granted); `app/e2e/i18n/rtl.spec.ts`; notes and this report.

## Baselines
No picture moved this round. Left-to-right output is byte-for-byte what it was before a4 for every chart (markup and text), and the Playwright control checks the left-to-right label carries no marks. The two RTL insights baselines still move because of round 1's mirror (unchanged from the round 1 report); I regenerated none and ran no visual suite.

## CCR
None. Public props unchanged.
