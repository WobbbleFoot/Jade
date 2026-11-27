# Report DS-2 — chart onActivate (CCR-10), axis spacing, visual-gate sensitivity
**Agent:** design-system · **Branch:** agent/design-system/DS-2 · **Base:** main@32fb928 (does not contain FIX-DS-1)
**Status:** DONE

## Summary
- **CCR-10:** `CartesianChartProps.onActivate?: (index: number) => void` (BarChart, Histogram, LineChart) and the same prop on `ChartFrameProps`. It fires on a click on a bar or point (the same `indexAt` as hover; a click on empty space does nothing) and on Enter or Space at the keyboard cursor. With no cursor, Enter and Space do nothing. The prop is additive and optional.
- **Axis spacing (P11.14):** `MARGINS.bottom` goes from 22 to 26 px. X labels now sit 10 px below the baseline (`X_LABEL_PAD`, was 6), so the y-axis "0" and the first x label no longer touch. Chart baselines were regenerated and checked by eye.
- **Gallery:** a new `bar-chart` variant, "onActivate: click or Enter/Space", shows the last activated day.
- **Visual gate:** I found and fixed why it missed large changes (details below). A self-test now guards it.

## Visual gate: what I found
- The comparator is **not** broken and `fullPage` is irrelevant. Playwright compares pixels with a per-pixel colour `threshold` (YIQ distance 0–1), which defaults to **0.2**. Pixels that differ by less than that count as equal, and only the rest count against `maxDiffPixelRatio` 0.002, which is 2048 px at 1280×800.
- Light-theme UI is mostly low-contrast: track fills, white-on-near-white cards, light grey text. Removing a whole row of segmented controls in light theme counted:

| threshold | differing pixels | result vs the 2048 px budget |
|---|---|---|
| 0.2 | 358 | passes (blind) |
| 0.1 | 437 | passes (blind) |
| 0.05 | 729 | passes (blind) |
| 0.02 | 82,960 | fails, as it should |

- The FIX-DS-1 stale baseline matches this: about 1,420 px at 0.2, so it passed. Dark theme counted 3,722 px and failed, which is why only the light baseline slipped through.
- **Noise check before changing the threshold:** I ran the whole visual suite against the committed baselines with `maxDiffPixels: 0`. With both `threshold: 0.2` and `threshold: 0.02`, 111 of 118 tests had **0** differing pixels. The other 7 are the open-overlay sections (dialog-open, sheet-open, menu-open), probably backdrop blur. They differed by at most 1,384 px at 0.2 and 1,455 px at 0.02, both inside the 2048 px budget.
- **Fix:** I set `threshold: 0.02` in `app/playwright.config.ts`, a file outside my paths but within this dispatch's scope; the evidence is in a comment there. `maxDiffPixelRatio` is unchanged.
- **Guard:** the new test `the screenshot gate itself › fails when a light-theme row disappears` in `app/e2e/gallery.visual.spec.ts` uses `test.fail()`. It removes a row from `segmented` in light theme and expects `toHaveScreenshot` to fail. Under the old config it was reported as "Expected to fail, but passed", which is the blindness reproduced; with the fix it passes.
- Logs: `target/ds2/gate-probe*.log`, `probe3.log`, `probe4.log` (threshold sweep), `noise-run1.log` (0.2), `noise-t002.log` (0.02), `guard-current.log` (before) and `guard-fixed.log` (after).

## Tests added
| Test | Proves |
|---|---|
| `design/charts/activate.test.tsx` › onActivate (4) | the click index for a bar and for a line point, Enter/Space at the cursor and nothing with no cursor, safe without the prop |
| › axis spacing (1) | x labels sit ≥10 px below the baseline and the bottom margin is ≥25 px |
| `e2e/gallery.visual.spec.ts` › the screenshot gate itself | a removed light-theme row fails the screenshot gate |

## Gates
- Quick: `G0 PASS`, `G1 PASS — vitest 406`, `G8 PASS` → `GATES quick: PASS G0 G1 G8` (`target/ds2/gates.log`).
- Playwright, `PW_VISUAL=1`, full visual + a11y suites with 2 workers (`target/ds2/pw-full.log`): 249 passed and 3 failed. The guard test also shows ✘ in the list, but that is its expected failure and it counts among the 249 passed. All 3 failures were load timeouts in `page.goto` or `page.evaluate` (a11y light heatmap, light retention-table, dark bar-chart). I reran the chart a11y sections for all themes with 1 worker and all 12 passed (`target/ds2/pw-a11y-rerun.log`).

## Notes and requests
- When FIX-DS-1 and DS-2 are merged, regenerate the `segmented-*` baselines on the merged tree: FIX-DS-1's new variant was baselined under the old threshold. The guard test removes a row that exists on main, so it does not depend on FIX-DS-1.
- Under load the a11y suite times out on page load with more than one worker. The gate may want `--workers=1`, or a longer timeout for @a11y.
- The chart's keyboard hint still reads "Use the arrow keys to read each value." Mentioning Enter when `onActivate` is set would need a new message key. I suggest it as a P15.04 item.
- CCRs: none new (CCR-10 implemented as approved). No dependency changes.

## Screenshots
`app/e2e/__screenshots__/gallery.visual.spec.ts/bar-chart-{light,dark,light-hc,reduced-motion}.png` and `line-chart-{light,dark,light-hc}.png`
