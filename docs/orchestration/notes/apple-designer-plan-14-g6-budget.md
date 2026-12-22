# Plan 14: G6-GLOBAL-BUDGET: a screenshot budget that catches real changes

**Why:** the G6 budget (threshold 0.02 YIQ, `maxDiffPixelRatio: 0.002`, about 2,048–2,235 px per shot) passed real changes as "no difference": a missing 743 px leave button (`study-reviewer-error`) and a visible hint-colour fix (`study-parts`). The master logged this as a RISK. Only `frame-*` has a tight budget (64 px, G6-FRAME-SENSITIVITY).

## Survey (2026-12-05, main `f1cb898c`; Chromium, 2 workers; 3 full `gallery.visual` runs with `--update-snapshots=all`, each compared to the committed baselines with pixelmatch's YIQ rule at 0.02, the count Playwright uses. Baselines were restored byte-identical after each run, nothing was committed)
| Run | Load at start | Tests | Pictures with any YIQ difference | Raw (any byte) |
|---|---|---|---|---|
| 1 | 0.52 | 494 | 6 | 10 |
| 2 | 4.66 | 494 | 6 | 11 |
| 3 | 5.21 | 494 | 6 | 10 |

The six, identical in all three runs:
| Picture | YIQ px | What it is |
|---|---|---|
| `segmented-light` | 112,665 | **Not noise.** The gate's own self-check removes a row; `=all` saved that shot |
| `frame-light` | 456 | **Not noise.** The frame self-check removes the Settings row; same cause |
| `about-light`, `about-dark`, `about-light-hc` | 728–729 | **A stale baseline.** The source-code link (box 588,337–695,350) changed after the baseline was taken; the 2,048 px budget hid it. Deterministic in all three runs |
| `toolbar-light-hc` | 2 | **The only real noise** (raw 236 px, of which only 2 pass the 0.02 threshold) |

**All other 486 pictures: 0 px in every run.** The noise floor is **2 px**.

**Where the missed changes land** (the same rule, measured from git history):
| Change | YIQ px | Current budget | Budget 64 |
|---|---|---|---|
| Missing leave button (`study-reviewer-error`, 9f707ccb → fe77cd5b) | 720–728 | passes (blind) | **fails** |
| Hint colour (`study-parts`) | 312–318 | passes (blind) | **fails** |
| About link | 728–729 | passes (blind) | **fails** |

## The change
1. **One global budget: `maxDiffPixels: 64`** in `app/playwright.config.ts`, replacing `maxDiffPixelRatio: 0.002`. `threshold: 0.02` is unchanged. 64 is 32× the noise floor and 5× below the smallest missed change. It matches what frame-* already uses, so the spec's `FRAME` override goes.
2. **Overlays:** the survey shows 0 px noise on every overlay (`dialog-open`, `sheet-open`, `popover-open`, `menu-open`, `toast`, …), so no exception is needed. The old DS-2 note (up to 1,455 px on blurred overlays) predates the current baselines. If noise ever shows up, the fix is a named per-section override with its own measurement, never a global loosening.
3. **The About baselines** are remade (the link change is real; viewed before commit).
4. **The gate's self-check gains a third case:** a change the size of the hint fix (a single small text colour change of about 300 px) must fail. Like the existing two, it is a `test.fail()`, so the gate can't go blind again unnoticed.
5. **`segmented-light` and `frame-light`** stay as committed. The self-check artifacts came only from `=all` and are never committed.

## Checks
- A no-update `gallery.visual` run ×3 with the new budget: everything passes, including the gate's self-checks (expected failures).
- Red first: with the old budget, the new self-check "unexpectedly passes" (the gate is blind). With 64 it fails as it should.
- `just check-fast`, the quick gate, G7 (no app bytes change).
- Size: about 15 lines plus 3 baselines.

## Risks
- **A slower or different machine shows more noise than 2 px.** Answer: the per-section override path, with numbers. CI doesn't run G6 (local only), and baselines are host-specific already.
- **A future step's real change now fails G6 where it passed before.** That is the point. Rewrite with `=all`, diff, view.

## Who
I write it myself: it's about 15 lines and it is the gate. Then the master's review and the §12 merge.
