# I18N-LANGS: plan (agent af312a25fe1328e72 phase 1, 2026-11-30)

The planner's worktree is gone; this file is the plan as the agent sent it. The master's answers are at the end.

PLAN: I18N-LANGS-a (design-system, read-only; no branch, no edits, no gates run). Base main @ 95a2f28b. Today's names used (storage key athena.locale.v1; JADE-RENAME will rename it).

SUMMARY
- The runtime is closer to ready than expected: ICU subset on Intl.PluralRules, direction set on <html>, ar-XB pseudo, a Language picker in Settings, an own-name list, and nearly all CSS already logical.
- Four real gaps:
  1. The catalogue loader is eager and bundles every non-English file into the startup chunk.
  2. A locale change only applies at next start.
  3. There is no system-locale detection.
  4. About 14 Intl calls ignore the chosen locale (they pass `undefined`, so they follow the OS locale).
- A-RTL-CHARTS needs real chart work: mirroring an SVG plot is not just removing `direction: ltr`.
- Proposed split: 6 sub-steps, each under about 600 lines.
- 1 new dependency: none.

1. WHAT EXISTS
- Choice and storage:
  - Settings value `ui.language` (collection config, default "en", `oneOf(LANGUAGES)` in features/settings/model.ts) is mirrored to localStorage `athena.locale.v1` by AppSettingsProvider (AppSettings.tsx:68).
  - i18n/index.ts reads it synchronously on first import and calls setLocale and applyDocumentLocale, so nothing renders in English first.
  - There is no navigator.language detection anywhere.
  - features/settings/next-launch.test.tsx hardcodes the literal key; it should import LOCALE_STORAGE_KEY so JADE-RENAME is one edit.
- Catalogues:
  - English is registered per feature through i18n/ns/<name>.ts (24 files, 128 KB raw JSON in total). Each is imported by its feature, so English travels in the lazy feature chunk.
  - Other locales use `import.meta.glob("./locales/*/*.json", {eager: true})` (locales.ts:51). That would bundle every translation of every language into the startup chunk, so it cannot stay as is. Today there are none, so there is no cost yet.
  - startup.test.ts walks the static import graph of main.tsx and allows only the ns files `frame` and `plugins`.
- Plurals:
  - format.ts handles plural, select, number, date, `=N`, `#`, and quoting. `#` is formatted with the locale's NumberFormat.
  - It picks the case with `new Intl.PluralRules(locale).select(n)` and falls back to `other`, so all six CLDR categories already work.
  - Missing: selectordinal and number skeletons. Not needed.
- Pseudo-locales:
  - en-XA (accents, vowels doubled, about +30 %, wrapped in `[ ]`) and ar-XB (English inside an RLE; dir=rtl) are generated at lookup, in dev and test builds only.
  - Both are formatted as "en".
  - e2e/i18n/pseudo-locale.spec.ts and rtl.spec.ts run all screens and windows under them at default and minimum size, and check for overflow and clipping.
- Direction: `applyDocumentLocale` sets `lang` and `dir` on <html> from `directionOf` (the RTL_LANGUAGES list already has ar). That is the single place.
- Picker: GeneralPanel (features/settings/panels.tsx:118) has a Select over `LANGUAGES = availableLocales()`. Labels come from `Intl.DisplayNames(code)` (strings.ts:26) and a note says the change applies at next launch.

2. LANGUAGE PICKER AND SWITCHING
- Locale codes: en, zh-Hans, hi, es, ar, fr, bn, pt, ru, id. Files live at locales/<code>/<feature>.json. Brazilian vs European Portuguese is an I18N-LANGS-b question, so I name it `pt` and note pt-PT/pt-BR map to it.
- Where: Settings > General > Language already exists. Nothing new is added; it is changed as follows.
  - Labels come from a constant `AUTONYMS` table in locales.ts (English, 简体中文, हिन्दी, Español, العربية, Français, বাংলা, Português, Русский, Bahasa Indonesia), not from Intl.DisplayNames. Reason: autonyms are data, not translatable strings, and this does not depend on the ICU data of WebKitGTK. Sorted by the table order.
  - Each option carries its own lang and dir, so Arabic and Bengali shape correctly inside an English list. This needs an optional per-option `lang` on the design-system Select (my step a4).
- On change, no app restart, and a webview reload instead of a live switch:
  - The 19 feature `STRINGS` modules call `t()` once at import. A true live switch would mean making all of them getters or re-evaluating every module; that is far over budget and risky.
  - Do: write `ui.language`, then rememberLocale, then `location.reload()` of that window. The Rust process and the collection stay open.
  - Other open windows (the localStorage `storage` event is shared by same-origin windows) reload themselves too.
  - The note text changes from "next launch" to "the window reloads". This needs the owner's OK, because a reload ends an unsaved dialog; Settings is not reachable mid-card, so the cost is low.
- First-run default:
  - If localStorage has no value and the collection has no saved `ui.language`, use `matchLocale(navigator.languages)`: exact code, else primary subtag (es-419 to es, pt-PT to pt, zh-CN/SG/Hans to zh-Hans, ar-* to ar), else "en".
  - zh-TW and zh-HK also fall back to en, because Traditional is not on the list. This is flagged below.
  - The default in model.ts becomes this detected value instead of the literal "en" (ui-authoring).
  - Detection stays in the synchronous bootstrap, so there is still no English flash.

3. PLURALS (Intl.PluralRules, no dependency)

| Language | CLDR categories needed in a message |
|---|---|
| zh-Hans | other |
| id | other |
| hi | one, other |
| bn | one, other |
| es | one, many, other |
| fr | one, many, other |
| pt | one, many, other |
| ru | one, few, many, other |
| ar | zero, one, two, few, many, other |

- `many` in es/fr/pt only matters for exactly 1e6, 1e9 and so on, but it must exist for compact numbers. Fractions and their categories come from Intl.
- No code change to format.ts, except to confirm it has no English-only assumption. `ru` selects `few` for 2 to 4 and `many` for 5 and above. `=0` still wins first.
- New test, in step a1: for each locale file, every plural message must provide `other` plus every category in `new Intl.PluralRules(code).resolvedOptions().pluralCategories`. Alongside it, the key set must be a subset of the English keys and the ICU argument names must match English per key (placeholders such as {appName} survive). This is the gate I18N-LANGS-b relies on. TRANSLATING.md line 28 gets the per-language list (docs: master).
- Open question, digits: "numerals stay as normal" is read here as Western digits (nu-latn) for ar and bn, and for everything else. CLDR defaults to Arabic-Indic digits for `ar` and Bengali digits for `bn`. I propose forcing `-u-nu-latn` in one helper used by every formatter. Owner to confirm; the cost is one line.

4. RIGHT-TO-LEFT
- Audit method, two parts:
  - Search: today the Tailwind classes are the only styling (the three CSS files tokens/theme/global contain 0 physical properties). A grep for `ml- mr- pl- pr- left- right- text-left text-right border-l/r rounded-l/r translate-x- scale-x-` finds 47 raw matches. About 26 of those sit beside an existing `rtl:` variant (icon flips), and 23+ more in features/editor/occlusion and the mock/ipc fixtures are image coordinates or fixtures, not layout. Logical utilities (ms/me/ps/pe/start/end) already appear 191 times. The 47 are triaged in step a5.
  - Lint: a new ESLint rule `jade/no-physical-direction` (same pattern as eslint-rules/focus-ring.js) over className strings and inline `style` (left, right, marginLeft, paddingRight, textAlign "left"/"right", translateX). Escape hatch: a line comment `// rtl-ok: <reason>` for coordinates such as the occlusion image editor and SVG plot space. This is a new rule in eslint.config.js: a config edit that I request, not make.
  - Plus the existing runtime layout check (rtl.spec.ts).
- Fix pattern: Tailwind logical utilities (ms/me/ps/pe/start/end, text-start/text-end, border-s/border-e, rounded-s/rounded-e, `inset-s/e`). Programmatic left/right (arrow keys in Sidebar, SplitView, Table, Dashboard, CardDetail) already read computed direction. Pointer maths on drag handles are checked in a5.
- Mirror (pick `rtl:-scale-x-100`, or rotate-180 for chevrons): back/forward and disclosure chevrons, "next/previous" arrows, undo/redo, send/reply, list-indent, progress bars (fill from the end), sliders and sidebar toggle glyphs, breadcrumbs, split-pane and column-resizer handles.
- Do not mirror: play/pause, clock and refresh (only the arrow-reversal glyph is a judgment; keep as is), checkmarks, search magnifier (mirror), media controls, brand marks, logos, numerals and Latin text, code and mono, card HTML in the sandboxed iframe, charts' value axis labels in digits, the chart donut (circle), plus/minus/close.
- A-RTL-CHARTS, the three time-axis charts:
  - What changes: the plot SVG drops `style={{direction:"ltr"}}` in ChartFrame.tsx:242. Because SVG coordinates do not follow `direction`, a mirror helper `useDirection()` / `mirrorX(x, width)` goes in design/ and the x-scale, bars, ticks, text-anchor (start/end flip), the y axis side, the tooltip x anchor, the heatmap week order (first week at the right), the keyboard model (ArrowLeft goes forward in time when RTL) and the Sparkline in design/insights all flip together. Digits and tick label text stay unmirrored. CartesianChart, ChartFrame, HeatmapCalendar, Sparkline (design/insights) and messages.ts are all in my lane; the redesign grant means apple-designer sees the diff first.
  - Existing tests that pin left-to-right time in RTL, and their re-pin, nothing skipped, deleted or weakened:
    - e2e/i18n/rtl.spec.ts, "time charts keep time running left to right". Before: svg direction `ltr` and first heat cell left of the last. After (renamed "time charts run right to left in RTL"): svg direction `rtl`, first cell right of the last, and the same two assertions repeated for LTR so the test stays non-vacuous.
    - e2e/insights/insights-zoom-rtl.spec.ts, "Statistics: plot is ltr, x labels increase left to right, title mirrors". Before: dir `ltr`, label x increasing. After: dir `rtl`, label x decreasing, title still at the right; the file header comment (line 16, cites A-INSIGHTS-RTL-CHARTS) and the 13-test count are updated.
    - Same file, "Statistics: the legend mirrors while the plot does not". After: legend still runs right to left AND the plot is mirrored too ("the legend and the plot both mirror").
    - Same file, "control: a mirrored plot would be caught". After: the inverted control, which makes an unmirrored (left to right) plot in RTL get caught; the old control stays as the LTR-locale control.
    - No unit test pins it: design/charts/charts.test.tsx and activate.test.tsx use ArrowRight/ArrowLeft only in LTR and stay valid. New RTL unit tests are added next to them (arrow keys, tick order, tooltip anchor).
  - The comment at ChartFrame.tsx:241 and the notes in docs (OPEN_QUESTIONS line 97 and RTL-DS report text) go stale: docs are for the master.
  - Baselines that change in RTL: e2e/__screenshots__/gallery.visual.spec.ts/insights-dashboard-rtl-light.png and insights-deck-rtl-light.png (sparklines and heatmap). LTR baselines are unchanged because every fix is a logical-property equivalent or sits behind `rtl:`.

5. FONTS (system fonts only, no file added)
- Inter (bundled) keeps Latin first. Cyrillic: Inter ships Cyrillic glyphs, and fontsource splits subsets by unicode-range, so ru needs no fallback, but verify the cyrillic woff2 is in the build output (node_modules is not installed in this worktree, so I could not verify; a1 includes a check) and add the system names below anyway as a safety net.
- Ordered list to append, after "Inter" and before `system-ui, sans-serif` in `--font-stack-sans` (browsers pick per glyph, so the order inside each script only matters for the first hit):
  - Windows: "Microsoft YaHei UI", "Microsoft YaHei" (zh-Hans); "Nirmala UI" (hi, bn); "Segoe UI" (ar, Cyrillic); "Tahoma" (ar older).
  - macOS: "PingFang SC" (zh-Hans); "Kohinoor Devanagari", "Devanagari Sangam MN" (hi); "Kohinoor Bangla", "Bangla Sangam MN" (bn); "Geeza Pro", "SF Arabic" is not named (the system font via -apple-system covers Arabic) (ar); "Helvetica Neue" (Cyrillic).
  - Linux: "Noto Sans CJK SC", "Noto Sans SC", "Source Han Sans SC", "WenQuanYi Micro Hei"; "Noto Sans Devanagari"; "Noto Sans Bengali"; "Noto Sans Arabic"; "Noto Sans", "DejaVu Sans".
  - Final order: `-apple-system, BlinkMacSystemFont, "Inter Variable", "Inter", "Segoe UI Variable", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", "Noto Sans CJK SC", "Noto Sans SC", "Kohinoor Devanagari", "Nirmala UI", "Noto Sans Devanagari", "Kohinoor Bangla", "Noto Sans Bengali", "Geeza Pro", "Noto Sans Arabic", "Noto Sans", system-ui, sans-serif`. Han glyph variant is chosen by `<html lang="zh-Hans">`, which applyDocumentLocale already sets.
- Optical sizing: the opsz axis exists only in Inter; fallback fonts ignore `font-variation-settings`, so `font-optical-sizing: auto` is harmless. Visual weight differs between Inter and a fallback at the same weight; the Medium/Semibold ladder needs an eye check on CJK and Devanagari (apple-designer).
- Line height: the token leadings are fixed px (for example 20 px at 14 px). Devanagari, Bengali and Arabic have tall marks and need more. Rule for apple-designer (a6): `:lang(hi), :lang(bn), :lang(ar)` raise leading by about 1.15 via a `--leading-scale` token; CJK about 1.1. Letter-spacing (the negative tracking on titles) must be 0 for ar, hi, bn (cursive joining breaks). `text-transform: uppercase` is already harmless. The 12 px floor (A-APPLE-WEB) is kept; Indic and Arabic should not drop below 12 px.

6. TEXT GROWTH AND OVERFLOW
- Add a long-text pseudo-locale `en-XL` in i18n/pseudo.ts (dev and test only): English padded with a Latin filler tail to reach about +40 % (a minimum of +6 characters for short labels so "OK" also grows), ICU kept intact like en-XA, wrapped in `[ ]` so clipping shows, and with one unbreakable long token option for the worst case. It joins the offered list in dev only.
- Test: e2e/i18n/long-text.spec.ts (new) reuses helpers.ts (SCREENS, WINDOWS, layout, openLocale): every main screen and window at default and minimum size under en-XL, and under ar-XB with en-XL combined (a `ar-XB-XL` is not needed: check en-XL with dir=rtl set by the test). Asserts no page scroll, no clipped closing bracket, no overlap. The gallery check: the dev-gallery sections are opened with the locale set through localStorage before load (the bootstrap reads it), under en-XL (LTR) and RTL. The gallery needs no code change except confirming `?locale` works.
- Existing visual baselines that change: only the two RTL chart ones above. LTR baselines do not change. New baselines needed (apple-designer regenerates): gallery sections under en-XL, light, one per layout-bearing section (about 12: form rows, sidebar, table, tabs, buttons, toolbar, dialog, menu, command palette, KPI/tiles, charts, settings) and the RTL light set expanded from 2 entries to the same 12. Exact count fixed when the section list is read at build time.

7. DATES, NUMBERS, DURATIONS TODAY
- Through Intl with the chosen locale: i18n/format.ts (ICU number/date/plural), features/settings/strings.ts, card-info/format.ts, features/insights/model.ts, features/stats/StatsScreen.tsx, study and occlusion `toLocaleLowerCase(currentLocale())`.
- Not through the chosen locale (use `undefined`, which means the OS locale, or a hardcoded "en"): 13 call sites.
  - features/sync/FullSyncDialog.tsx:105
  - features/import/ImportResults.tsx:98, 109 and 135
  - features/deck/DeckOverview.tsx:487
  - features/browser/cells.ts:11 (hardcoded "en")
  - features/insights/CardDetail.tsx:65 and 197
  - features/insights/columns.tsx:62
  - design/charts/messages.ts:49-51 (mine)
  - design/primitives/Sidebar.tsx:333/337 `toLocaleLowerCase()` with no locale (type-ahead; mine)
- Fix: one helper `fmt` in i18n (`number(n, opts)`, `date(d, opts)`, `relative(...)`) that always passes currentLocale() and the nu-latn extension. Durations come from the core as text? Interval strings are formatted through ICU messages (`plural`), so they work once translated.

8. STARTUP BUNDLE
- Loader: ns/<name>.ts (the 24 modules) use one lazy `import.meta.glob("../locales/*/*.json")` indexed by the active code, with top-level await, so each feature's translation loads with its own feature chunk and only for the active locale. The target is ES2023, which supports top-level await, so no config change. English stays static in the feature chunk. Cost estimate in the startup chunk: loader + matchLocale + autonyms + plural-category check (the check is test-only) is about 2 to 3 KB raw, about 1 KB gzipped; measured with the G7 bundle gate at build time and quoted in the report.
- A translated locale is about 130 to 180 KB raw and about 35 KB gzipped across 24 lazy chunks, downloaded only when active.
- Proof, not by name (hashed chunk names do not show the locale), but by content: new Playwright test `e2e/i18n/locale-loading.spec.ts`. With the stored locale es, record every JS response body; assert a string unique to the `es` catalogue is present, a string unique to `fr` (and to each other language) is absent, and with `en` no translated catalogue is fetched at all. Plus the existing startup.test.ts walk (extended: no static import of any `locales/<non-en>/*.json`).
- Request (not made): none for vite.config.ts; the proof above needs no config change.

9. SPLIT (each under about 600 changed lines)

| Sub-step | Owner | Needs | Size | What |
|---|---|---|---|---|
| a1 | ui-authoring | none | about 450 | i18n runtime: lazy per-feature loader with TLA, locale registry (10 codes, AUTONYMS), matchLocale, plural-category and key/argument parity tests, `en-XL` pseudo, `fmt` helper, startup and loading tests, locale-loading e2e |
| a2 | ui-authoring | a1 | about 250 | Settings picker: own-name list with lang per option, reload on change, cross-window reload, first-run default from system locale, `LOCALE_STORAGE_KEY` import in tests, picker tests |
| a3 | ui-authoring (with each feature's owner) | a1 | about 200 | The 11 feature call sites listed in 7 moved to `fmt` with the active locale and nu-latn; tests per site |
| a4 | design-system | none (parallel with a1) | about 500 | A-RTL-CHARTS: `useDirection`/`mirrorX`, ChartFrame, CartesianChart, HeatmapCalendar, Sparkline, tooltip, keyboard model, charts messages.ts to the active locale, Sidebar `toLocaleLowerCase`, Select option `lang`; re-pinned e2e (the 4 listed in 4) and new RTL unit tests |
| a5 | design-system | a4 | about 400 | RTL lint rule `jade/no-physical-direction` (config edit requested), fixes for the triaged 47 hits (20 in design/primitives, 3 in app-frame, 5 insights, 3 charts, rest in features), `rtl-ok` annotations, rule unit tests |
| a6 | apple-designer | a5 for the lint list | about 250 | Fonts into `--font-stack-sans` (list in 5), `:lang()` leading and tracking rules in tokens/global, regenerate baselines: 2 changed RTL chart ones, about 12 new en-XL and about 12 new RTL light ones |
| a7 | design-system | a1, a4, a5 | about 300 | long-text.spec.ts (en-XL and RTL on all screens and gallery), gallery locale handling, report with screenshots |

- Order: a1 and a4 first (parallel), then a2, a3 and a5 (parallel), then a6 and a7.
- Cross-path grants needed by file:
  - ui-authoring: app/src/i18n/** (locales.ts, index.ts, ns/*.ts, scoped.ts, pseudo.ts, format.ts and their tests), features/settings/** (panels.tsx, strings.ts, AppSettings.tsx, model.ts, next-launch.test.tsx), the 11 feature files in 7.
  - design-system, for the steps I run: app/e2e/i18n/**, app/e2e/insights/insights-zoom-rtl.spec.ts, app/e2e/__screenshots__ (baselines are regenerated by apple-designer, not by me), app/eslint.config.js plus app/eslint-rules/ (config; requested), and docs text fixes (master).
  - apple-designer: tokens.css, global.css, and the baselines.
- What I18N-LANGS-b needs from this step: a1 merged (locale codes and directories, loader, plural/ICU parity test, en-XL), a2 for the picker to show the language, and TRANSLATING.md updated with the nine plural lists and the digits decision. The translator brief must say never write the product name (use {appName}), keep the 12 px floor in mind for CJK/Indic text, and that `pt` is one catalogue.

DECISIONS NEEDED FROM THE OWNER (recommendation first)
1. Digits in ar and bn: Western digits everywhere (recommended; "numerals stay as normal"), or the local digits?
2. Language change applies by reloading that window (recommended, no restart), instead of re-evaluating every module live.
3. Traditional Chinese (zh-TW/HK): not on the list; falls back to English, or to zh-Hans? I recommend English, since it can be added later.
4. pt means one catalogue (Brazilian wording as base), with pt-PT falling back to it.

RISKS
- apple-designer is changing tokens and the primitives (a5 touches 20 primitive lines): rebase conflicts. a5 should wait for AW-PRIM to merge, or touch only unaffected lines.
- A mirrored SVG plot is the hardest part: the existing coordinate maths (tooltip, hit areas, keyboard) all assume left to right. The mirror helper has to be applied once at the scale, not per element.
- Top-level await in 24 ns modules delays each feature chunk by one tiny fetch; measure in Tauri, not only in Vite.
- Reload on change loses unsaved state in other windows; the cross-window reload is only for same-origin windows.

LOGGING (to note): assumptions above (nu-latn default, pt, reload) go in docs/orchestration/notes/design-system.md at build; I wrote nothing in this phase.

## Master's answers (2026-11-30; PLAN-OK is logged after the owner's two answers and apple-designer's read)
1. The split a1–a7 and the owners are accepted in outline. First to build: a1 (ui-authoring: loader, registry, parity tests, the long-text pseudo-locale, the `fmt` helper) and a4 (design-system: A-RTL-CHARTS). a5 waits for AW-PRIM to be on main (it edits 20 primitive lines). a6 is apple-designer's and uses the font list in section 5.
2. No new dependency: confirmed. `Intl.PluralRules` only.
3. Owner decisions asked on 2026-11-30: (a) digits in Arabic and Bengali; (b) a language change reloads the window. Taken as defaults by the master and recorded in OPEN_QUESTIONS for the owner to overrule: Traditional Chinese system locales fall back to English; `pt` is one catalogue with Brazilian wording as the base.
4. The lint rule is named without the product name: `no-physical-direction` under the existing local plugin namespace. The master adds it to `eslint.config.js` at integration.
5. The four re-pinned RTL chart tests are approved under A-RTL-CHARTS, each listed before and after in a4's report, with the LTR control kept. Nothing is skipped, deleted or weakened.
6. Baselines are regenerated by apple-designer only (a6); a4 and a7 list them.
7. Each sub-step is its own plan-first dispatch that cites this file; a1 and a4 need only a short confirming plan.
8. **apple-designer's read (2026-11-30): OK.** The font list is accepted as written. Its changes for a6: tracking is 0 for `ar`, `hi`, `bn` and also `zh`, done as one block that zeroes every `--type-*-tracking` keyed on the language of `<html>`; one `--leading-scale` token (1 by default, about 1.15 for `ar`/`hi`/`bn`, about 1.1 for `zh`), tuned by eye and by the 125 % reflow test; 44 px rows and 28/32/44 px controls must still hold their text. a4 may build now beside its part b; a4's diff goes to apple-designer before merge, and apple-designer regenerates a4's two changed RTL pictures on a4's branch on the master's word. a5 waits for AW-PRIM on main.
9. **Owner answers (2026-11-30): PLAN-OK.** A-I18N-DIGITS: display uses Western digits in every language (`-u-nu-latn` in the one `fmt` helper). Typing is never restricted: every number input accepts Arabic-Indic and Bengali digits and reads them as the same number, and typed text is stored as typed. a1 adds one shared parser for typed numbers with tests for both digit sets; a3 routes the app's number inputs through it and lists each input in its report. A-I18N-RELOAD: the window reloads on a language change (a2).
10. **The language list changed (owner, 2026-11-30, A-I18N-LANGS): fifteen languages.** `en`, `es`, `pt`, `zh-Hans`, `de`, `ja`, `fr`, `ru`, `ar`, `it`, `ur`, `pl`, `zh-Hant`, `ko`, `hi`. Bengali and Indonesian are out. This replaces the ten codes everywhere in this plan: the locale registry and own-name table (a1) take these fifteen; plural categories per CLDR (`pl` has one, few, many, other; `it` one, many, other; `ja`, `ko`, `zh-*` other; `ur`, `de`, `hi` one, other); system-locale matching sends zh-TW and zh-HK to `zh-Hant`; RTL covers `ar` and `ur`. For a6 the font list needs Japanese, Korean and Traditional Chinese system fonts per OS and a Nastaliq fallback for Urdu, and the leading rule needs a value for Urdu; the Bengali entries go. The plan's section 5 list is therefore out of date for those scripts: a1's confirming plan and apple-designer's a6 use this answer.
