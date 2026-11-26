# Handoff FRAME-WIRE-1 (design-system)
Branch agent/design-system/FRAME-WIRE-1 from main@3703292.

## Done (wip commit)
- A-Q8: AboutView, its strings, the `about` route and AboutView.test removed; the frame no longer handles `about` (left to the About window, P16.01: request).
- Routes: ScreenId adds `study`, drops `about`. screens.tsx loads features lazily via import.meta.glob (empty map when a file is missing → placeholder). Paths and exports were checked on the branches: home/TodayScreen, study/StudyScreen, stats/StatsScreen, browser/Browser. Verified with a temporary module that a present file lazy-loads.
- studyNow → study; openStats → stats in-frame (A-Q24); palette "Open Browse in New Window" dispatches openBrowse.
- AppFrame tests: sidebar test waits for the route (routeIs) and frame tests inject an empty screen registry; 4 new wiring tests. e2e/app-info.spec.ts rewritten (About page gone).
- vitest app-frame 28 passed; typecheck + eslint clean.

## NEXT
- Quick gates + Playwright (app-info, command-palette, frame visual/a11y) with logs in target/fw1-*.log; report docs/orchestration/reports/FRAME-WIRE-1.md; notes; delete this file in the final commit.
