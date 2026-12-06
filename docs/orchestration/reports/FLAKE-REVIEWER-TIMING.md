# FLAKE-REVIEWER-TIMING — report (Apple Designer)

**Status:** PARTIAL — built, slot proof done; the master's review pending.
**Branch:** `agent/apple-designer/FLAKE-REVIEWER-TIMING` from origin/main. Helper F2 (`d4c05b01`, `0efb32ea`); CI guard, §5.3 and the slot runs mine.
**Why:** main went red twice on reviewer rules 2–3 under a loaded runner (`efa929d7`: rule 2 (b) and rule 3; `add79ee3`: rule 3 at 1004.3 ms); an A/B (903e9494 vs efa929d7, ×3) showed no app regression.

## Assertions, before → after (`app/e2e/study/reviewer.spec.ts` only)
- **Rule 2 (b) start:** `startMs (key mark → first frame above 0) ≤ 50 + 16.7` → `commitToVisible ≤ 2`: frames from the answer's commit (the first sample at/after the mark whose active slot differs from the slot at the key) to the first frame above opacity 0. Asserted first: the slot at the key and the change frame exist. `startMs`, `startFrames`, `changeMs` kept as notes. (An intermediate version counted from the key mark: it failed under load at 3 frames / 92 ms, because the commit itself spans frames under contention; key → commit is rule 5's measure.)
- **Rule 2 (a) fade:** `fadeMs ≤ 120 + 16.7` → `fadeFrames ≤ 9`.
- **Rule 3:** `wall clock across 20 presses < 1000 ms` → an in-page capture `keydown` recorder; asserts the exact 20 keys first, then the median gap between presses ≤ 120 ms (each press lands while the previous card is still arriving). Wall clock and page totals kept as notes. Every correctness assert unchanged.
- **Rule 5** (answer → next card < 50 ms, the in-page measure) unchanged: the speed guard.
- **Proof hooks** (`REVIEWER_MUTATE=slow-start | slow-keys`, off by default, marked PROOF HOOK), kept at the master's request; the spec throws if `REVIEWER_MUTATE` and `CI` are both set (checked with `CI=1`).

## Slot (Chromium, `--workers=1`)
| Run | Load | Result | Rule 2 commit→visible / fade (frames), startMs | Rule 3 median gap / wall clock | Rule 5 median / max (ms) |
|---|---|---|---|---|---|
| RED slow-start | 1.86 | rule 2 fails on (b) only | 6 / 4, 145.5 | — | — |
| RED slow-keys | 1.79 | rule 3 fails on the gap only | — | 220.7 / 4,477 | — |
| green 1 | 2.99 | 5/5 | 0 / 4, 33.1 | 24.3 / 497 | 10.6 / 10.8 |
| green 2 | 2.35 | 5/5 | 1 / 3, 34.4 | 26.7 / 525 | 10.2 / 12.0 |
| green 3 | 2.08 | 5/5 | 0 / 3, 33.2 | 27.0 / 522 | 13.0 / 15.5 |
| loaded (my own vitest over src/features + design + app-frame as the load) | 6.6 → 16.3 | 5/5 | 2 / 0, 221.8 | 95.5 / 2,043 | 29.4 / 36.9 |

- Under load the old asserts would have failed (startMs 221.8 > 66.7; wall clock 2,043 > 1,000); the new ones pass.
- **Margins under heavy load are thin:** commit→visible 2 (limit 2), median key gap 95.5 ms (limit 120), rule 5 median 29.4 ms (limit 50). On a much busier runner these could still trip; if one does, the next candidate is the key-gap limit (the test's own sender slows down with the machine), not the app.

## Checks
- eslint, prettier, typecheck clean (spec only). No app code changed; G7 unchanged.
