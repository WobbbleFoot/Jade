# Report INSIGHTS-NAV-WAIT (R30) — Insights e2e helper times out on a cold dev-server compile
**Agent:** design-system · **Branch:** agent/design-system/INSIGHTS-NAV-WAIT · **Head:** f64cca2 (this report is in it) · **Base:** main@d5f5799
**Status:** DONE

## Summary
- Cause (from the plan, H1): the click landed, the route committed, and `main "Insights"` showed only the Suspense "Loading...". The first visit loads the lazy Insights chunk (about 190 modules) through the dev server, and the 5 s `expect` window closed first. `global-setup.ts` warmed only the gallery and `/`.
- `app/e2e/global-setup.ts` (granted): after the existing warm-up it walks `/?insights=on` > Insights > Dashboard `treegrid` > Biology > Card map > a card > `getByTitle("Card, question")`. Every wait uses the existing `COLD_START_MS`. No new timeout, no test-timeout change.
- `openInsightsDashboard(page, { name? })` in `app/e2e/insights/helpers.ts` is now three stages: click; `aria-selected="true"` on the treeitem (the route committed); the existing h1 and `treegrid` waits at the default timeout. No retry loop. `name` (string or pattern) is for ar-XB.
- The four copies of click-and-wait now use it: `insights-flow.spec.ts` (local `openInsights` removed), `insights-states.spec.ts:200`, `insights-zoom-rtl.spec.ts:92`, `a11y/axe.insights.spec.ts:69`. The last three gain an h1 assertion they did not have; no assertion was weakened or removed.
- **Mechanism check (throwaway, deleted, not committed):** `page.route` holding `InsightsRoute.tsx` for 6 s.
  - old helper: FAIL at the h1 after 5.3 s (the CI shape);
  - new helper: passes `aria-selected`, FAIL at the h1 after 5.1 s (stages separated);
  - new helper, click swallowed by a capture-phase listener: FAIL at `aria-selected` after 5.2 s;
  - new helper, no hold: PASS in 0.74 s.
- **30 fresh-server runs each** (`axe.insights -g light-hc` plus a throwaway timing probe, `nice -n 19 taskset -c 0,1`, `--workers=4`, a new Vite server per run):

  | | red / green | cold click-to-h1 (min / median / max) | warm click-to-h1 (min / median / max) |
  |---|---|---|---|
  | before (old helper, old global-setup) | 0 / 30 | 2005 / 2922 / 4017 ms | 311 / 487 / 934 ms |
  | after (this change) | 0 / 30 | 1636 / 2528 / 4107 ms | 285 / 455 / 944 ms |

  **Linux cannot go red on this**, before or after: the cold compile takes about 2.9 s here against 4.6 s on the Windows CI runner, so the 5 s window is not lost. The mechanism check is the red proof; the 30 runs show only that nothing regressed. The cold median fell 0.4 s, but that is within the run-to-run spread, so do not read it as a measured gain. See Risks for why the margin stays thin.
- "Done when": mechanism check shows stage separation ✔; 30+30 runs reported honestly ✔; the four specs and helper pass (`e2e/insights` + `axe.insights`: 53 passed, `--workers=2`) ✔; entire Playwright suite once, niced, `--workers=2`: **642 passed, 0 failed, 26.7 min** ✔ (global-setup changed); quick gate ✔; the other lazy screens are listed below ✔; notes updated ✔.
- Quick gates: `G0 PASS — app (130s)`, `G1 PASS — vitest 1714 (624s)`, `G8 PASS — brand clean · Rust licences ok (3s)`, `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL —`. No lint or prettier fix was needed after the last edit (eslint and prettier on the changed files were clean before the gate run).

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| none committed | By the master decision, no deliberately failing regression spec is committed. The staged helper is itself the improvement: a failure now names its stage. | n/a |

## Decisions & assumptions
Owner answers applied: A-APPLE-WEB, A-P18, A-P16.01, A-ANKI-REF and the "all" set: no UI, name or reference behaviour touched (test code only).
Skills loaded: webapp-testing, diagnosing-bugs, accessibility-compliance.
1. The warm-up is in `global-setup.ts`, not `server.warmup` in `vite.config` (master decision).
2. The click is never retried: the PR #7 trace showed the treeitem `[selected]` and the toolbar title "Insights", so the click was not lost.
3. The ar-XB h1 matched `{ name: /Insights/ }` in the three ar-XB tests that now use the helper; they pass (no separate h1 matcher was needed).
4. The timing probe ran next to the real specs in one Playwright invocation (4 tests on 4 workers) so the load matched. Its "cold" number is the first click in a fresh browser context after the server warm-up; its "warm" is a second click after visiting Decks.

## Other lazy screens with the same exposure (not changed here; a follow-up)
`app-frame/screens.tsx` loads these with `lazy` through `import.meta.glob`; only `today` (preload before React starts) and `study` (preloaded when idle) are preloaded. Every other first visit loads its chunk through the dev server inside a 5 s `expect`:
- **Browse** (`features/browser/Browser.tsx`), **Note types** (`NotetypesManager.tsx`), **Settings** (`SettingsWindow.tsx`), **Statistics** (`StatsScreen.tsx`), **Deck overview** (`DeckOverview.tsx`).
- Sheets and dialogs: `ImportSheet`, `ExportSheet`, `CardInfo`, `FilteredDeckSheet`, `CustomStudyDialog`.
- In e2e, `goTo(page, "browse" | "settings" | ...)` in `a11y/helpers.ts` waits for `main` at the default timeout after the palette runs, so the first Browse, Settings, Statistics or Note-types visit in a fresh server has the same shape. Those are not warmed by `global-setup.ts`. Stats and the heavier ones (Browse, Settings, Note types) are the likeliest. Warming them is a follow-up step, not part of this one.

## Requests to master
- Dependencies: none.
- CCRs: none.
- Cross-path edits needed: none (`global-setup.ts` was granted).
- Follow-ups: (a) warm Browse, Note types, Settings, Stats in `global-setup.ts` when one shows up in a trace; (b) the Insights chunk is heavy: `CardDetail` pulls in Reviewer, CardFrame and `editor/recording`. Note for apple-designer and AW-READ; it is app code, not changed here.

## Risks noticed
- The warm-up removes only the dev server's transform time. A fresh browser context still fetches the module waterfall, so after the change the cold Insights click was still 1.6 to 4.1 s (max 4107 ms, was 4017 ms) on a loaded 2-core Linux machine. The margin under the 5 s window is still thin on a slow runner (the Windows runner took 4.6 s before this change). If R30 appears again after this change, the next step is shrinking or preloading the Insights chunk in app code, or a per-screen wait, not a longer blanket timeout. The Windows CI run is the real test of this fix; I could not run it.
- `global-setup.ts` now takes a little longer on a cold server (it compiles Insights once up front); the cost moves out of the first test and is allowed `COLD_START_MS`.
- The machine ran niced on 2 cores throughout. No process of mine is left running.

## Screenshots (UI steps)
Not applicable: test code only, no UI change.
