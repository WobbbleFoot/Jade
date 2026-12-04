# FLAKE-UNDER-LOAD — report (apple-designer, 2026-12-04)

QUEUE.md:243 (merges FLAKE-SCREEN-CHANGE-CANCEL + ROW-6B-UNDER-LOAD). Plan approved by the master (overnight approver, A-OVERNIGHT-2026-12-04). Skill: diagnosing-bugs. Branch `agent/apple-designer/FLAKE-UNDER-LOAD`.

## Outcome
| Member | Cause (proven) | Fix | Owner |
|---|---|---|---|
| `app-frame/screen-change-cancel` (×2 seen), `-supersede` (:144) | The hold is wall-clock time. Under load one test step outlasted the 150 ms, so the premise "second action inside the hold" was false. | The test owns the clock (`87f466cd`) | me |
| `maintenance/job-ids.guard` (15 s timeout) | CPU cost: the tree scan parsed every source file | Text pre-filter built from the rules' own patterns (`366db42e`) | me (granted) |
| e2e row 6b (`screen-change.spec.ts:222`) + 2 siblings | The slowed transition is finite; the second input outlasted it under load | Animations held at rate 0 until the input is in (`e1e9595b`) | me |
| `browser/paged.test.tsx` "2: fetches only the pages near the window" | not this family (the Table cursor bug) | none here | ui-authoring, FLAKE-BROWSER-PAGED |
| sync-server R44 "busy" | not this family (server admission release race), stated as a hypothesis | merged by the sync lane as FLAKE-SYNC-BUSY | sync |

No app code changed. No assertion was removed or loosened. The guard's timeout is unchanged.

## Phase 1: loops (numbers)
- **1b, light** (the machine shared with other agents):
  - Seeded perturbation (each timer callback busy-waits 0..MAX ms): MAX 0 ×2, 40 ×4, 150 ×4 → 0 fail.
  - Vitest pinned to one core with 3 busy loops (~¼ core) ×3 → 0 fail.
  - Simple H2/H3 ruled out: slowing timers alone does not break the tests.
- **1a(i):** whole vitest suite ×4, 8 burners, load 19–22 (+ the master's niced FSRS-MIN-FUZZ build): 3290/3290 every run.
- **1a(ii):** 8 parallel vitest processes × 5 rounds on cancel + supersede + paged, 8 burners, load 15–24 → **8/40 red**:
  - supersede "Today in the sidebar while a change to Decks waits…" :144 ×3 ("no main named Today");
  - cancel "Today in the sidebar while a change to Browse waits…" :226 ×3 (scrollTop 0, expected 120);
  - cancel "Go › Today while a change to Browse waits…" :176 ×1 (same);
  - paged :94 ×1 ("Unable to find … sortField 1").
- **1c:** CDP CPU throttle 6× on row 6b ×20: 20/20 timed out at `transitionRunning`, a different path from the gate's false premise. Dropped as a loop.

## Minimised cause (frame)
One main-thread stall of ≥150 ms between the first navigation and the second action (a slow `user.click` or `act` render under load) ends the hold, which is `SCREEN_HOLD_MS` measured with real `setTimeout` and `performance.now` (`screen-transition.ts:181, :206`, `within()`). The waiting change commits, and the second action becomes a new navigation, so the test's premise is false.
- Proof on scratch copies: a 200 ms busy-wait right after the first action → red 3/3 with exactly the gate's messages; the same at 0 ms → green.
- **Not an app bug:** §2.5 says the hold is at most 150 ms, so a click 200 ms later really is after it.

## Fixes
### Frame tests (`87f466cd`)
- After Today shows (`todayOnShow()`), `setTimeout`, `clearTimeout` and `performance` are faked; `wait(ms)` advances them inside `act`.
- Testing Library advances a fake clock only when it sees Jest (its `asyncWrapper` drain after a user action, and `waitFor`), so a one-call stub `jest.advanceTimersByTime → vi.advanceTimersByTime` is installed while the clock is frozen. `userEvent.setup({ advanceTimers: vi.advanceTimersByTime })`.
- **Condition 1:** `vi.useRealTimers()` and `vi.unstubAllGlobals()` are the first lines of `afterEach`.
- Two attempts failed before this: freezing in `beforeEach` hung, because the initial render needs timers; and without the stub, `user.click` hung on RTL's `setTimeout(0)` drain.

**Condition 2: tests whose premise is "inside the hold" (all converted; every test in both files freezes the clock the same way):**
| File | Test | Premise inside the hold |
|---|---|---|
| supersede | choosing the screen on show while a change waits in the hold cancels it | yes (seen red) |
| supersede | Today in the sidebar while a change to Decks waits in the hold stays on Today | yes (seen red, :144) |
| supersede | two Backs during the hold land two steps back | yes (`wait(HOLD/3)`) |
| supersede | two Backs within one frame land two steps back and wait for the right screen | yes (`wait(HOLD/5)`) |
| supersede | with Insights off, Back to an Insights visit waits for Today | yes (`wait(HOLD/5)`) |
| cancel | Forward then Back while Back's change waits keeps that change's scroll and focus | yes |
| cancel | Go › Today while a change to Browse waits keeps the on-show change's scroll and focus | yes (seen red, :176) |
| cancel | Today in the sidebar while a change to Browse waits keeps the on-show change's scroll | yes (seen red, :226) |
| cancel | Today's wait ending before the cancel still gets its `after`, once | yes (`wait(10)` then Back) |
| cancel | a change cancelled after the on-show change's `after` ran leaves its focus to the heading | yes (Forward/Back after the hold ran out) |
| cancel | with Insights off, Forward then Back during the hold returns to the entry it left | yes |
| cancel | unmounting during the hold leaves the change uncommitted | yes |
| cancel (no API) | Forward then Back while Back's change waits restores Today's scroll and focus | guard; same helper |
| cancel (no API) | two navigations in one tick give no entry another screen's position | no (one tick); frozen too, harmless |

**Re-proof (b): targeted mutations.** Each was run against scratch copies of the OLD test files (from HEAD) and the NEW ones; the red sets were identical every time. The pristine sources were restored (`cmp` OK).
| # | Mutation | Red (old = new) |
|---|---|---|
| M1 | `screen-transition.ts` `cancelScreenChange` without `settle(owed)` | 4: Forward-then-Back keeps after; Go › Today; sidebar Today/Browse; Today's wait ending before the cancel |
| M2 | `cancelScreenChange` without `generation += 1` | 8: the 4 above + sidebar Today/Decks; choosing the screen on show; unmount during the hold; Insights-off Forward/Back |
| M3 | no `if (!latest()) return` after the hold | 1: unmount during the hold |
| M4 | `settle` without `owed !== entry` | **0 in both**: an older coverage gap, queued by the master as SCREEN-HOLD-OWED-TEST |
| M5 | `AppFrame.tsx` `update(navNow.current)` instead of `pending ?? navNow` | 3: two Backs during the hold; two Backs within one frame; Insights-off Forward/Back |
| M6 | `AppFrame.tsx` saves scroll without the `rendered` check | 1: two navigations in one tick |
| M7 | `AppFrame.tsx` target = raw entry instead of `shown(next)` | 1: Insights-off Back waits for Today |

Not reached by any mutation: "a change cancelled after the on-show change's `after` ran…". Its clock is frozen like the others.

Stall copies with the fix (200 ms busy-wait on `Date.now`, since `performance` is the test's clock): green 3/3, against red 3/3 before.

### Guard (`366db42e`, red `6226dfae` first)
- `mayHaveJobIdProblems(source, commands)`: parse only files whose text matches a rule's own name pattern with its anchors dropped (`JOB_NAME`, new `HELPER_NAME`, which the rule now uses too) or contains a job command's name from the bindings. Each rule needs one of those strings by construction.
- Self-test: every snippet the rules flag, plus each job command given a literal id, passes the filter; a file with no job words is skipped. No whole-tree re-parse.
- Mutations: no command names → red; no name words → red; an offender planted in the tree → the tree test is red.
- Time: 2570 ms → 151 ms alone; 8.98 s → 0.91 s on ¼ core. Timeout unchanged (15 s).

### Row 6b + siblings (`e1e9595b`)
- "the reveal key pressed while Study is still entering", "a sidebar click during a running transition", and row 6b: `slowAnimations(page, 0)` once `transitionRunning`, then the second input, then rate 1. The `slowAnimations` doc says rate 0 holds.
- Proof: scratch copies with a 4 s `waitForTimeout` before the second input. Old: 3/3 fail on exactly their premise lines (:205, :220, :249). New: 3/3 pass.

## Loop (d) after the fix
8 parallel vitest × 5 rounds, 8 burners, **load 20–36**. Background load: the master's niced DEAD-CODE-SWEEP and DAY-FROM-CORE Rust agents. Files: cancel + supersede + paged + guard. **Frame 0/40, guard 0/40** (before: frame 7/40). paged.test :94 1/40, the same shape as before; the data point goes to ui-authoring.

## Checks
- `just check-fast`: OK.
- Quick gate (5 changed paths): `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (30s)`.
- e2e/nav: 16 passed (Chromium).
- origin/main `f50b8611` merged in (`a11a880f`). Full merge gate (`GATES_SCANS=all`): see the line below.
- All scratch files and `[DEBUG-flu]` probes removed (`grep` clean).

## Files
- `app/src/app-frame/screen-change-cancel.test.tsx`, `app/src/app-frame/screen-change-supersede.test.tsx`
- `app/src/features/maintenance/job-ids.guard.test.ts` (granted)
- `app/e2e/nav/screen-change.spec.ts`, `app/e2e/nav/helpers.ts` (doc comment)

## Follow-ups
- SCREEN-HOLD-OWED-TEST (M4 gap), queued by the master after TOOLBAR-MATERIAL-UNSCROLLED.
- paged.test "2" stays with ui-authoring FLAKE-BROWSER-PAGED Part B.
- CDP CPU throttle stops view-transition animations from showing as running in Chromium at 6×. Unexplored; note for AW-MOTION's WebKit and throttle work.
