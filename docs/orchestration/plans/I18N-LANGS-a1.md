# I18N-LANGS a1: confirming plan (agent a3fb4f4be55d3250c phase 1, 2026-11-30)

PLAN: I18N-LANGS a1, confirming plan. Base main @ 40abfc02. Read-only; no build run.

1. FILES AND BUNDLE
- Edit in app/src/i18n/: locales.ts (registry, own names, matchLocale, lazy loader), index.ts (loader hook), scoped.ts, all 24 ns/*.ts (one-line change each), pseudo.ts (add en-XL), format.ts (only if the -u-nu-latn option must pass through it).
- New in app/src/i18n/: fmt.ts, number-input.ts, locales.test.ts, parity.test.ts, fmt.test.ts, number-input.test.ts.
- Also: extend startup.test.ts; new app/e2e/i18n/locale-loading.spec.ts.
- Overlap with apple-designer: a1 adds or edits no catalogue under locales/<code>/ (the 14 translations come later), but it edits all 24 ns/*.ts files, which apple-designer also holds. Sequence this against AW-PRIM.
- Startup effect: loader, registry, own names and matchLocale add about 3 KB raw and about 1.2 KB gzipped (budget room about 13 KB); I will measure it with the bundle gate. The eager import.meta.glob becomes lazy with top-level await in ns/*. English stays static. fmt and the parser are tiny and load with the first feature that imports them.

2. REGISTRY
- 15 codes: en, es, pt, zh-Hans, de, ja, fr, ru, ar, it, ur, pl, zh-Hant, ko, hi, with an own-name table (constant data, not Intl.DisplayNames).
- matchLocale(list): exact code first, then an alias table. zh-TW, zh-HK, zh-MO and any zh-Hant-* go to zh-Hant. zh-CN, zh-SG and plain zh go to zh-Hans. pt-PT and pt-BR go to pt. Otherwise the primary subtag; anything unknown goes to en.
- RTL: ar and ur (ur is already in RTL_LANGUAGES).
- Plural categories (tests read them from Intl.PluralRules(code).resolvedOptions().pluralCategories; the list below is only a sanity table):
  - other only: ja, ko, zh-Hans, zh-Hant.
  - one, other: de, hi, ur (and en).
  - one, many, other: es, fr, it, pt.
  - one, few, many, other: ru, pl.
  - zero, one, two, few, many, other: ar.

3. PARITY TESTS
- For every registry code, glob its existing files and check: keys are a subset of English keys; ICU argument names match English per key; every plural message has other plus all categories its language needs.
- Catalogues may be partial, because missing keys fall back to English by design. Codes with no files check nothing and pass, so nothing is skipped or weakened.
- Fixture catalogues prove the checker fails on a missing category, an extra key and a renamed argument, so the tests are not vacuous.
- A registry test asserts one code per language and that an unknown code resolves to en.

4. en-XL
- In pseudo.ts: about +40 % filler, at least +6 characters, wrapped in [ ], ICU kept intact.
- Reachable in dev and test builds only, through the existing DEV_BUILD gate. It is never in the shipped picker. A test asserts it resolves to English in a production build.

5. fmt
- fmt.number, fmt.date, fmt.relative and fmt.duration always use currentLocale() plus -u-nu-latn. Pseudo-locales use en. The # in format.ts goes through the same option.
- Tests: ar and ur format to Western digits; a ja date.

6. TYPED-NUMBER PARSER
- app/src/i18n/number-input.ts exports parseTypedNumber(text, locale?) returning number or null.
- It reads Western, Arabic-Indic (U+0660..), Extended Arabic-Indic (U+06F0.., Urdu), Devanagari and Bengali digits as the same number, plus the locale decimal separator, the Arabic decimal and thousands marks, a leading minus and surrounding spaces. It rejects empty or letter input.
- Tests by name:
  - "parses Western, Arabic-Indic, Urdu, Devanagari and Bengali digits as one number"
  - "reads a mixed-digit string"
  - "reads the locale decimal separator"
  - "rejects 12a, empty and 1.2.3"
  - "is pure and never alters stored text"
- a1 wires no input. a3 moves the inputs (settings panels, deck options, bulk dialogs and others) and lists each one.

7. LEFT TO OTHERS
- a2: picker, reload, cross-window reload, first-run default (uses matchLocale), LOCALE_STORAGE_KEY in tests.
- a3: the 13 Intl call sites and the number inputs.
- a4 to a7: RTL charts and lint, fonts (a6 needs Japanese, Korean, Traditional Chinese and Nastaliq entries and an Urdu leading value), long-text e2e.
- Size: about 480 lines including tests. No split.

DIFFERENCES FROM THE PLAN FILE
- Main has 24 ns files (the plan says 19 feature STRINGS modules).
- ur is already in RTL_LANGUAGES.
- The storage key is still athena.locale.v1.

CONTRACT OR DEPENDENCY REQUESTS: none.

QUESTIONS FOR THE MASTER
1. May a1 edit all 24 ns/*.ts while AW-PRIM holds them? I suggest building after AW-PRIM merges, or after a rebase.
2. Should the parser stay a pure function? I propose yes, with no hook or React helper; a3 calls it from the inputs.

## Master's answers (PLAN-OK, 2026-11-30, master project-hercules-a7)
1. **The ns files:** AW-PRIM's diff against main touches only `app/src/i18n/locales/en/settings.json` (one line) and no `ns/*.ts` file (checked 19:27Z). a1 may edit the 24 ns files. apple-designer is told and merges main afterwards.
2. **The parser stays a pure function**, with no hook and no React helper. a3 calls it from the inputs.
3. **The storage key `athena.locale.v1` stays as it is.** JADE-RENAME part b moves persisted names with its legacy-storage helper. Rename nothing by hand.
4. **Untranslated languages are visible:** keep one explicit list of registry codes that have no catalogue yet and assert it equals what the glob finds. Adding a catalogue then changes that list in the same commit, and a code with no files is a stated fact instead of a silent pass.
5. **Top-level await:** the report states which WebKitGTK, WKWebView and WebView2 versions support top-level await in modules (it feeds the master's WEBVIEW-MINIMUMS). If a test or the dev build shows an engine without it, stop and report.
6. **Startup bytes** are measured with the bundle gate and given in the report (room is about 13 KB on AW-PRIM).
7. **Order:** a1 is ui-authoring's next build. CUSTOM-SCRIPT-UI part a waited for a security review and has been dispatched; a1 follows it.
