# Notes — scheduler

_Hand-off notes for this agent's future runs. Written by the agent at the end of each dispatch; read at the start of the next. Keep under ~150 lines._

## Conventions
- Pure math lives in free `pub(crate)` fns / `pub(crate)` inherent methods; `Collection` methods are thin wrappers. New `pub` items fail G5 without a CCR.
- `pub(crate)` items not yet used by non-test code need `#[allow(dead_code)] // Consumed by <step>` (clippy runs with `-D warnings`). Remove the allow when the consumer lands.
- Tests cite `ANALYSIS §n` in their doc comments. Test-time stamps: `at(y, m, d, h, mi, s, mins_west)` helper in `timing.rs` tests (via `jiff::civil::date(..).duration_since(date(1970,1,1))`).
- jiff is **1.0** in this workspace: `civil::Date`/`DateTime` have no `to_zoned`; use `duration_since`, `in_tz`, `to_zoned_datetime`. Real zones: `TimeZone::get("America/New_York")`.
- Anki reference source can be fetched from raw.githubusercontent.com/ankitects/anki/main/rslib/... into the scratchpad (AGPL, allowed).

## Timing (P03.01) — what exists
- `scheduler::timing::sched_timing(crt, creation_offset: Option<i32>, now, current_offset, rollover_hour) -> Result<SchedTimingToday>` — exact port of Anki's v2_new / v2_legacy (no V1). `None`/invalid (≥24 h) creation offset → legacy path.
- `is_unix_timestamp(due: i32)` (> 1e9), `SchedTimingToday::{secs_until_rollover, day_for(stamp) -> i64, day_start(day) -> TimestampSecs}`.
- `Collection::timing_for_timestamp` uses `clock().local_offset_mins_at(now)` (Anki uses the offset at the *real* now; same for timing_today). No caching (contract is `&self`); Anki caches in `scheduler_info` and also writes `localOffset` config when it changes — we don't (see report follow-ups).

## Fuzz (P03.04) — what exists
- `scheduler::fuzz` (all pub(crate)): `fuzz_seed(card_id, reps, FuzzMode) -> Option<u64>`, `fuzz_factor(seed) -> Option<f32>`, `with_review_fuzz(factor: Option<f32>, ivl, min, max)`, `minimum_review_fuzz_interval`, `constrained_fuzz_bounds`, `fuzz_bounds`, `fuzz_delta`, `learning_ivl_with_fuzz(seed, secs)`.
- Fuzz off = `None` factor/seed (Anki style). Rescheduling an answered card: pass `reps.saturating_sub(1)` (Anki's `for_reschedule`).
- P03.05: put `fuzz_factor: Option<f32>` in the state context; the load balancer (P04.05) wraps `with_review_fuzz`. Remove the `dead_code` allows as consumers land.
- Golden factors (rand 0.9.4): seed 0 → 0.8014592, 1 → 0.8249526, 42 → 0.13340974.

## Gotchas
- Creation-day before rollover: "day −1" is clamped to 0, so day 0 lasts until the *second* rollover. Don't assert "+1 at every next_day_at" from creation.
- DST: fixed offset of `now` for the whole day → next_day_at an hour off on change days until recompute (ANALYSIS §4). Day count never goes backwards.
- Legacy path: at exactly the rollover, `next_day_at == now` (secs_until_rollover 0).
- Wired Collection methods return NotImplemented until P01.02 (`creation_stamp`) and P01.03 (`get_config`, `rollover_hour`) merge.

## Ideas for later steps
- P03.02: `IntervalKind::maybe_as_days(secs_until_rollover)` uses `SchedTimingToday::secs_until_rollover()`; card state derivation uses `is_unix_timestamp` for queue 1 vs 3.
- Integration test for `timing_today` on a real in-memory collection once P01.02/P01.03 land (set crt, creationOffset, rollover; FixedClock with offset).
- Saturating helpers: chained `saturating_*` can clamp an intermediate value and then move away from the bound. Do extreme-range arithmetic in i128 and clamp once (bit `day_start`).
- G8 (JS licences) failed env-wide at P03.01 time ("Unknown" licences from pnpm). Not ours; report it, don't fix.
- Gate output: don't pipe `run.sh` through `tail`, because G1 details get cut. Use `--only G1` and read `target/gates/g1-nextest.log`.
