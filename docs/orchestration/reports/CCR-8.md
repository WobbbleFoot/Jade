# Report CCR-8/9 — Scheduler queries for deck options (for P11.11)
**Agent:** scheduler · **Branch:** agent/scheduler/CCR-8 · **Head:** see branch tip · **Base:** main@17db1dd
**Status:** DONE

## Summary
- `Collection::scheduler_today() -> Result<u32>` returns `timing_today().days_elapsed`. That value comes from the `Clock` and the rollover hour, the same source the queues use.
- `Collection::steps_preview(&DeckConfigInner) -> Result<StepsPreview>` returns labels for Again, Hard, Good and Easy, plus `graduating`.
  - The labels come from the real state machine: `StateContext::new` with `FuzzMode::Off`, starting from a new card's state, then `next_states`.
  - `graduating` presses Good through every learning step until the card becomes a review card.
  - Seconds are converted the same way as `answer_button_intervals_secs`: a step that reaches the rollover counts as days.
  - No interval maths is duplicated.
- Labels follow Anki's `answer_button_time_collapsible`:
  - **Unit:** the natural one (s, min, h, d, months of 30.417 d, years of 365 d).
  - **Amount:** whole numbers, except one decimal place for months and years.
  - **Flags:** `less_than` (the "<" prefix) when the interval is under the learn-ahead limit (`collapseTime`); `end` (the "(end)" label) at 0.
  - Core returns `{seconds, unit, amount, lessThan, end}` and the UI turns that into i18n text, so core holds no user-facing strings.
- The new types are `TimeUnit`, `IntervalLabel` and `StepsPreview`, in the public module `scheduler::preview`, with serde camelCase and specta derives.
- Contracts updated on this branch (approved CCR):
  - `docs/contracts/public-api.txt`, regenerated; the diff contains only the 8 new items;
  - a new `scheduler/preview` row in `docs/contracts/core-api.md`;
  - 2 new rows in `docs/contracts/ipc.md`.
- Tauri command stubs `scheduler_today` and `scheduler_steps_preview` are in `app/src-tauri/src/commands/scheduler.rs` (my path), following the P09.02 pattern (`stub!("CCR-8")` / `stub!("CCR-9")`).
- **Quick gates: PASS** (log: `target/ccr8-gates.log`; snapshot: `target/ccr8-public-api.txt`):
  - `G0 PASS — rust app`
  - `G1 PASS — rust 653 vitest 401`
  - `G8 PASS — brand clean · Rust licences ok`
  - `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL —`

## Tests added
| Test | Proves | § |
|---|---|---|
| scheduler_today_follows_the_rollover | equals `days_elapsed`; changes exactly at the rollover | §4 |
| labels_follow_answer_button_time_collapsible | unit choice, rounding, "<" below the learn-ahead limit, "(end)" at 0 | Anki answer_button_time_collapsible |
| steps_preview_default_preset | 1m / <6m / 10m / 4d, graduating 1d | §6.1–6.2 |
| steps_preview_custom_presets | a 1-day step shows as 1d, the preset's graduating and easy intervals, no steps → Good graduates at once | §6.2 |

## Decisions & assumptions
1. The preview always uses SM-2 steps, even when FSRS is on. Under FSRS, Easy and graduation depend on a memory state that a hypothetical new card doesn't have. If the UI needs FSRS numbers, that's a separate CCR.
2. `amount` is the rounded value (1-decimal places for months and years), and the UI prints it as is.

## Requests to master
- **Register the commands:** add `scheduler::scheduler_today` and `scheduler::scheduler_steps_preview` to the handler list in `app/src-tauri/src/commands/mod.rs` (not my path), then regenerate `bindings.ts` with `just bindings`.
- **Wire the commands:** fill in the two stub bodies once P09.02's collection-access helper is available to me, or in a follow-up step.

## Risks noticed
- None.
