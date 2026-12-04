# SCREEN-HOLD-OWED-TEST — report (apple-designer, 2026-12-04)

From FLAKE-UNDER-LOAD's mutation table: M4 (`settle` without `owed !== entry`, `screen-transition.ts`) turned no test red. Plan option A approved by the master: keep the check, comment it, add a module test, try to falsify first.

## What I found (corrects my plan's proof)
My plan said M4 is an equivalent mutant: the `latest()` check at each call site (`:178` instant swap, `:211` transition `done`) makes the `owed` check redundant. That half is true. The half I got wrong is that the converse also holds: **the `owed` check makes each `latest()` check redundant too.** They are two guards for one rule (an `after` runs at most once, never after a newer commit), and either alone is enough.

Mutation runs (scratch copy of `screen-transition.ts`, restored after each, `cmp` OK), whole `screen-transition.test.ts` (38 tests):
| Mutation | Red |
|---|---|
| M4 (no `owed !== entry`) | 0 |
| G178 (`settle(entry)` without `latest()` at the instant swap) | 0 |
| G211 (`done` without `latest()`) | 0 |
| DONE2 (`done` settles twice) | 0 |
| **G178 + M4** | **3**: `:278` superseded while waiting (without API); new `:596` (without API: commit, cancel, wait ends); new `:622` (without API: commit, newer commit, first wait ends) |
| **G211 + M4** | **4**: `:315` cancelling a newer change runs the on-show `after` once; `:542` a newer navigation during the wait after the callback; new `:596` and `:622` (with the API) |
| **DONE2 + M4** | **10** (including new `:627`, `:638` with the API) |

So no single line is untested by accident: each layer is a backup for the other, and the tests catch the loss of both on each path. M4 alone is green for that reason (proven above), not because the behaviour is untested.

## Change (`34be7630`)
- `screen-transition.test.ts`: six interleavings (with and without the View Transitions API):
  - commit, cancel, then its own wait ends → `after` once, at the cancel;
  - commit, a newer commit, then the first wait ends → only the newer change's `after`;
  - its wait ends, then a cancel → once, at the wait.
- `screen-transition.ts`: a comment at `settle` (no code change) naming the two guards and saying to keep both, because a new call site may skip one.

## For the FLAKE-UNDER-LOAD report on record (the master edits from this text)
M4 row → "0 in both: **redundant guard (proven), see SCREEN-HOLD-OWED-TEST**. `settle`'s `owed !== entry` and the `latest()` check at each call site guard the same rule, each alone enough. Removing both on a path is red (instant path 3, transition path 4)."

## Checks
- vitest `screen-transition.test.ts` 38/38. `just check-fast` OK. Quick gate: `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (37s)`. No Playwright and no pictures (module test and comment only).

## Files
`app/src/app-frame/screen-transition.ts` (comment), `app/src/app-frame/screen-transition.test.ts`.
