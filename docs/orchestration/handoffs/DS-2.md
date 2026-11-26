# Handoff DS-2 (design-system)
Branch agent/design-system/DS-2 (from main@32fb928). Not based on FIX-DS-1.

## Done (in wip commit)
- CCR-10: `onActivate(index)` on CartesianChartProps + ChartFrameProps (click via indexAt; Enter/Space at cursor). Tests: app/src/design/charts/activate.test.tsx (5). Gallery: bar-chart "onActivate" variant.
- Margin: MARGINS.bottom 22→26, x labels at baseline+10 (X_LABEL_PAD). Chart baselines regenerated + eyeballed (bar-chart light).
- Visual gate: root cause found: Playwright default per-pixel `threshold` 0.2 ignores low-contrast light UI. Evidence (target/ds2/*.log): removing a segmented row = 358 px @0.2, 437 @0.1, 729 @0.05, 82960 @0.02; budget 2048 px. Noise vs committed baselines at 0.02: 111/118 tests 0 px; 7 overlay-open tests ≤1455 px (same at 0.2). Fix: threshold 0.02 in app/playwright.config.ts. Guard test `the screenshot gate itself` (test.fail) in e2e/gallery.visual.spec.ts — fails as expected with fix, passed (=blind) before.

## In progress
- Full visual+a11y run (workers=2) -> target/ds2/pw-full.log; quick gates -> target/ds2/gates.log.

## NEXT
- Read both logs fully; write docs/orchestration/reports/DS-2.md; notes; delete this handoff in final commit.
