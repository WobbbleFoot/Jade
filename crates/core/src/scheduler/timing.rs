//! Study days with a rollover hour (ANALYSIS §4 RULE).
//!
//! A study day starts at the rollover hour (default 04:00 local), not at midnight. "Today" is
//! the number of study days since the collection was created (`days_elapsed`); review cards are
//! due when `due <= days_elapsed`.
//!
//! The arithmetic mirrors Anki's `rslib/src/scheduler/timing.rs` exactly, including its use of
//! *fixed* UTC offsets: the offset in effect at `now` is applied to the whole of today (so on a
//! DST change day `next_day_at` can be an hour off the wall-clock rollover until the next
//! recompute). See ANALYSIS §4 "Timezones and DST".
//!
//! Owner: scheduler (P03.01). Contract: master.

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::config::ConfigKey;
use crate::error::{AppError, Result};
use crate::time::TimestampSecs;

/// "Today" for scheduling.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SchedTimingToday {
    /// The instant this was computed for.
    pub now: TimestampSecs,
    /// Days since collection creation; review `due <= days_elapsed` means due today.
    pub days_elapsed: u32,
    /// When the next study day starts.
    pub next_day_at: TimestampSecs,
}

impl Collection {
    /// Today's timing from `crt`, UTC offsets (minutes west) and the rollover hour.
    pub fn timing_today(&self) -> Result<SchedTimingToday> {
        self.timing_for_timestamp(self.now_secs())
    }

    /// Timing at an arbitrary instant (stats, simulations).
    pub fn timing_for_timestamp(&self, now: TimestampSecs) -> Result<SchedTimingToday> {
        let creation = self.creation_stamp()?;
        let creation_offset = self.get_config::<i32>(ConfigKey::CreationOffset)?;
        let rollover_hour = self.rollover_hour()?;
        let current_offset = self.clock().local_offset_mins_at(now);
        sched_timing(
            creation,
            creation_offset,
            now,
            current_offset,
            rollover_hour,
        )
    }
}

/// Seconds in one day.
const DAY: i64 = TimestampSecs::DAY;

/// Largest accepted UTC offset magnitude, in minutes (Anki's `fixed_offset_from_minutes`).
const MAX_OFFSET_MINS: i32 = 23 * 60;

/// Learning `due` values above this are unix timestamps (intraday learning); at or below it they
/// are day numbers (interday learning, reviews). Anki's `is_unix_epoch_timestamp`.
const UNIX_TIMESTAMP_THRESHOLD: i32 = 1_000_000_000;

/// Computes study-day timing (ANALYSIS §4 RULE).
///
/// - `creation`: the collection's `crt`.
/// - `creation_offset_mins_west`: the `creationOffset` config key. When missing (or not a valid
///   offset, i.e. 24 h or more) the legacy cutoff handling for old collections is used.
/// - `now`: the instant to compute for.
/// - `current_offset_mins_west`: the local offset in effect at `now` (clamped to ±23 h).
/// - `rollover_hour`: the configured rollover hour (clamped to 0–23).
///
/// Errors with `InvalidInput` if `creation` or `now` is outside the representable date range.
pub(crate) fn sched_timing(
    creation: TimestampSecs,
    creation_offset_mins_west: Option<i32>,
    now: TimestampSecs,
    current_offset_mins_west: i32,
    rollover_hour: u8,
) -> Result<SchedTimingToday> {
    check_stamp(creation)?;
    check_stamp(now)?;
    let rollover_hour = rollover_hour.min(23);
    let current_offset = current_offset_mins_west.clamp(-MAX_OFFSET_MINS, MAX_OFFSET_MINS);
    match creation_offset_mins_west.filter(|mins| mins.unsigned_abs() < 24 * 60) {
        Some(creation_offset) => Ok(timing_v2(
            creation,
            creation_offset,
            now,
            current_offset,
            rollover_hour,
        )),
        None => Ok(timing_v2_legacy(
            creation,
            now,
            current_offset,
            rollover_hour,
        )),
    }
}

/// True if a learning card's `due` looks like a unix timestamp in seconds (intraday learning)
/// rather than a day number (interday learning). ANALYSIS §4/§5; Anki's
/// `is_unix_epoch_timestamp`.
#[allow(dead_code)] // Consumed by state derivation (P03.02) and manual ops (P03.08).
pub(crate) fn is_unix_timestamp(due: i32) -> bool {
    due > UNIX_TIMESTAMP_THRESHOLD
}

impl SchedTimingToday {
    /// Seconds from `now` until the next study day starts (0 if it already has).
    /// Used to turn learning delays into interday steps (ANALYSIS §4).
    #[allow(dead_code)] // Consumed by interval kinds (P03.02) and learning transitions (P03.06).
    pub(crate) fn secs_until_rollover(&self) -> u32 {
        let secs = self.next_day_at.0.saturating_sub(self.now.0).max(0);
        u32::try_from(secs).unwrap_or(u32::MAX)
    }

    /// The study day (same scale as `days_elapsed`) that `stamp` falls in, using today's day
    /// boundaries: day `days_elapsed` is `[next_day_at − 1 day, next_day_at)` and every earlier
    /// or later day is a whole 86 400 s step from it, as Anki does for `rated:`/`added:` searches
    /// and stats. Negative before the collection's first day.
    #[allow(dead_code)] // Consumed by search (`rated:`/`added:`), stats and revlog grouping.
    pub(crate) fn day_for(&self, stamp: TimestampSecs) -> i64 {
        let today_start = self.next_day_at.0.saturating_sub(DAY);
        let days_from_today = stamp.0.saturating_sub(today_start).div_euclid(DAY);
        i64::from(self.days_elapsed).saturating_add(days_from_today)
    }

    /// The instant study day `day` starts (inverse of [`Self::day_for`]).
    #[allow(dead_code)] // Consumed by search (`rated:`/`added:`) and stats cutoffs.
    pub(crate) fn day_start(&self, day: i64) -> TimestampSecs {
        // i128 so extreme `day`s saturate as a whole instead of clamping an intermediate step.
        let days_from_today = i128::from(day) - i128::from(self.days_elapsed);
        let today_start = i128::from(self.next_day_at.0) - i128::from(DAY);
        let start = today_start + days_from_today * i128::from(DAY);
        let clamped = start.clamp(i128::from(i64::MIN), i128::from(i64::MAX));
        // In range after the clamp, so the conversion cannot fail.
        TimestampSecs(i64::try_from(clamped).unwrap_or(i64::MAX))
    }
}

/// Anki's timing for collections with a `creationOffset` (`sched_timing_today_v2_new`).
fn timing_v2(
    creation: TimestampSecs,
    creation_offset: i32,
    now: TimestampSecs,
    current_offset: i32,
    rollover_hour: u8,
) -> SchedTimingToday {
    let rollover_today = rollover_on_local_day(now, current_offset, rollover_hour);
    let rollover_passed = rollover_today <= now.0;
    let next_day_at = if rollover_passed {
        rollover_today + DAY
    } else {
        rollover_today
    };

    // Calendar days between the local creation date and today's local date; the current day
    // doesn't count before the rollover. Never negative.
    let days = local_day(now, current_offset) - local_day(creation, creation_offset);
    let days = if rollover_passed { days } else { days - 1 };

    SchedTimingToday {
        now,
        days_elapsed: clamp_days(days),
        next_day_at: TimestampSecs(next_day_at),
    }
}

/// Anki's timing for old collections without a `creationOffset`
/// (`sched_timing_today_v2_legacy`): days are counted in whole 86 400 s steps from the rollover
/// on `crt`'s date (in the *current* offset).
fn timing_v2_legacy(
    creation: TimestampSecs,
    now: TimestampSecs,
    current_offset: i32,
    rollover_hour: u8,
) -> SchedTimingToday {
    let crt_at_rollover = rollover_on_local_day(creation, current_offset, rollover_hour);
    // Anki truncates toward zero here; we additionally floor at 0 (Anki would wrap a negative
    // value through `as u32`).
    let days = (now.0 - crt_at_rollover) / DAY;

    let mut next_day_at = rollover_on_local_day(now, current_offset, rollover_hour);
    // Strict `<`, unlike the `<=` of the modern path: exactly at the rollover, Anki's legacy
    // path reports `next_day_at == now`.
    if next_day_at < now.0 {
        next_day_at += DAY;
    }

    SchedTimingToday {
        now,
        days_elapsed: clamp_days(days),
        next_day_at: TimestampSecs(next_day_at),
    }
}

/// Local calendar day number (days since 1970-01-01 local) of `stamp` at a fixed offset.
fn local_day(stamp: TimestampSecs, offset_mins_west: i32) -> i64 {
    (stamp.0 - i64::from(offset_mins_west) * 60).div_euclid(DAY)
}

/// The UTC instant of `rollover_hour:00:00` on `stamp`'s local date, at a fixed offset.
fn rollover_on_local_day(stamp: TimestampSecs, offset_mins_west: i32, rollover_hour: u8) -> i64 {
    local_day(stamp, offset_mins_west) * DAY
        + i64::from(rollover_hour) * 3600
        + i64::from(offset_mins_west) * 60
}

fn clamp_days(days: i64) -> u32 {
    u32::try_from(days.max(0)).unwrap_or(u32::MAX)
}

/// Rejects stamps outside the supported date range (Anki errors on these too).
fn check_stamp(stamp: TimestampSecs) -> Result<()> {
    jiff::Timestamp::from_second(stamp.0)
        .map(|_| ())
        .map_err(|_| AppError::invalid_input(format!("timestamp out of range: {}", stamp.0)))
}

#[cfg(test)]
mod tests {
    use jiff::civil::date;
    use jiff::tz::TimeZone;

    use super::*;
    use crate::error::AppErrorKind;

    /// AEST (UTC+10), minutes west.
    const AEST: i32 = -600;
    /// MDT (UTC−6), minutes west.
    const MDT: i32 = 360;
    /// MST (UTC−7), minutes west.
    const MST: i32 = 420;

    /// Unix seconds of local wall time `y-m-d h:mi:s` at a fixed offset (minutes west).
    fn at(y: i16, m: i8, d: i8, h: i64, mi: i64, s: i64, mins_west: i32) -> TimestampSecs {
        let midnight_utc = date(y, m, d).duration_since(date(1970, 1, 1)).as_secs();
        TimestampSecs(midnight_utc + h * 3600 + mi * 60 + s + i64::from(mins_west) * 60)
    }

    /// Modern timing (creation offset known), unwrapped.
    fn v2(
        crt: TimestampSecs,
        crt_west: i32,
        now: TimestampSecs,
        now_west: i32,
        hour: u8,
    ) -> SchedTimingToday {
        sched_timing(crt, Some(crt_west), now, now_west, hour).unwrap()
    }

    fn elapsed(
        crt: TimestampSecs,
        crt_west: i32,
        now: TimestampSecs,
        now_west: i32,
        hour: u8,
    ) -> u32 {
        v2(crt, crt_west, now, now_west, hour).days_elapsed
    }

    /// Offset of a real zone at `stamp`, minutes west (what `SystemClock` would report).
    fn zone_west(zone: &str, stamp: TimestampSecs) -> i32 {
        let tz = TimeZone::get(zone).unwrap();
        let ts = jiff::Timestamp::from_second(stamp.0).unwrap();
        -tz.to_offset(ts).seconds() / 60
    }

    // ---- days_elapsed: rollover boundaries (ANALYSIS §4 RULE) ----

    /// ANALYSIS §4: before the rollover hour it is still the previous study day; at and after it
    /// the new one has started (`rollover_today <= now`). Port of Anki's `days_elapsed` test.
    #[test]
    fn before_rollover_is_previous_day_and_rollover_instant_starts_new_day() {
        let crt = at(2019, 12, 1, 2, 0, 0, MDT);
        // 02:00 the next day is still day 0.
        assert_eq!(elapsed(crt, MDT, crt.adding_secs(24 * 3600), MDT, 4), 0);
        // 03:59:59 the next day: still day 0.
        assert_eq!(
            elapsed(crt, MDT, at(2019, 12, 2, 3, 59, 59, MDT), MDT, 4),
            0
        );
        // 04:00:00 exactly: day 1.
        assert_eq!(elapsed(crt, MDT, at(2019, 12, 2, 4, 0, 0, MDT), MDT, 4), 1);
        // 06:00 the next day (crt + 28h): day 1.
        assert_eq!(elapsed(crt, MDT, crt.adding_secs(28 * 3600), MDT, 4), 1);
    }

    /// ANALYSIS §4: rollover hour 23 — the longest delay; day 1 starts at 23:00 the next day.
    #[test]
    fn rollover_hour_23() {
        let crt = at(2019, 12, 1, 2, 0, 0, MDT);
        assert_eq!(
            elapsed(crt, MDT, crt.adding_secs((24 + 20) * 3600), MDT, 23),
            0
        );
        assert_eq!(
            elapsed(crt, MDT, crt.adding_secs((24 + 21) * 3600), MDT, 23),
            1
        );
        let t = v2(crt, MDT, at(2019, 12, 2, 22, 59, 59, MDT), MDT, 23);
        assert_eq!(t.next_day_at, at(2019, 12, 2, 23, 0, 0, MDT));
        let t = v2(crt, MDT, at(2019, 12, 2, 23, 0, 0, MDT), MDT, 23);
        assert_eq!(t.next_day_at, at(2019, 12, 3, 23, 0, 0, MDT));
    }

    /// ANALYSIS §4: rollover hour 0 — study days coincide with local calendar days.
    #[test]
    fn rollover_hour_0_matches_calendar_days() {
        let crt = at(2020, 3, 1, 15, 0, 0, AEST);
        assert_eq!(
            elapsed(crt, AEST, at(2020, 3, 1, 23, 59, 59, AEST), AEST, 0),
            0
        );
        assert_eq!(
            elapsed(crt, AEST, at(2020, 3, 2, 0, 0, 0, AEST), AEST, 0),
            1
        );
        assert_eq!(
            elapsed(crt, AEST, at(2020, 3, 11, 0, 0, 1, AEST), AEST, 0),
            10
        );
        let t = v2(crt, AEST, at(2020, 3, 2, 0, 0, 0, AEST), AEST, 0);
        assert_eq!(t.next_day_at, at(2020, 3, 3, 0, 0, 0, AEST));
    }

    /// ANALYSIS §4: hours above 23 are clamped to 23 (the config getter clamps too).
    #[test]
    fn rollover_hour_is_clamped_to_23() {
        let crt = at(2019, 12, 1, 2, 0, 0, MDT);
        let now = at(2019, 12, 5, 12, 0, 0, MDT);
        assert_eq!(v2(crt, MDT, now, MDT, 24), v2(crt, MDT, now, MDT, 23));
        assert_eq!(v2(crt, MDT, now, MDT, 255), v2(crt, MDT, now, MDT, 23));
    }

    /// ANALYSIS §4: exhaustive grid of creation hour × current day/hour × rollover hour.
    /// Port of Anki's combination test: the creation *time* never matters, only its date.
    #[test]
    fn creation_hour_current_hour_rollover_grid() {
        let hours: [i64; 6] = [0, 1, 4, 12, 22, 23];
        for &creation_hour in &hours {
            let crt = at(2018, 8, 6, creation_hour, 0, 0, MDT);
            for current_day in 0..=3_i8 {
                for &current_hour in &hours {
                    for &rollover in &hours {
                        let now = at(2018, 8, 6 + current_day, current_hour, 0, 0, MDT);
                        let expected = if current_hour < rollover {
                            u32::try_from(current_day.max(1) - 1).unwrap()
                        } else {
                            u32::try_from(current_day).unwrap()
                        };
                        let rollover = u8::try_from(rollover).unwrap();
                        assert_eq!(
                            elapsed(crt, MDT, now, MDT, rollover),
                            expected,
                            "crt {creation_hour}h, day {current_day} {current_hour}h, rollover {rollover}"
                        );
                    }
                }
            }
        }
    }

    // ---- creation time vs rollover (ANALYSIS §4 RULE) ----

    /// ANALYSIS §4: a collection created at 03:00 (before the 04:00 rollover) on the 6th: day 1
    /// starts at 04:00 on the 7th and day 3 at 04:00 on the 9th (Anki port).
    #[test]
    fn collection_created_before_rollover() {
        let crt = at(2018, 8, 6, 3, 0, 0, MDT);
        assert_eq!(elapsed(crt, MDT, at(2018, 8, 6, 3, 30, 0, MDT), MDT, 4), 0);
        assert_eq!(elapsed(crt, MDT, at(2018, 8, 6, 4, 0, 0, MDT), MDT, 4), 0);
        assert_eq!(elapsed(crt, MDT, at(2018, 8, 7, 4, 0, 0, MDT), MDT, 4), 1);
        assert_eq!(elapsed(crt, MDT, at(2018, 8, 9, 1, 59, 59, MST), MST, 4), 2);
        assert_eq!(elapsed(crt, MDT, at(2018, 8, 9, 3, 59, 59, MST), MST, 4), 2);
        assert_eq!(elapsed(crt, MDT, at(2018, 8, 9, 4, 0, 0, MST), MST, 4), 3);
    }

    /// ANALYSIS §4: a collection created after the rollover (23:00) is on day 0 until the next
    /// rollover, then day 1 — the study day it was created in is day 0.
    #[test]
    fn collection_created_after_rollover() {
        let crt = at(2021, 5, 10, 23, 0, 0, AEST);
        assert_eq!(elapsed(crt, AEST, crt, AEST, 4), 0);
        assert_eq!(
            elapsed(crt, AEST, at(2021, 5, 11, 3, 59, 59, AEST), AEST, 4),
            0
        );
        assert_eq!(
            elapsed(crt, AEST, at(2021, 5, 11, 4, 0, 0, AEST), AEST, 4),
            1
        );
        let t = v2(crt, AEST, crt, AEST, 4);
        assert_eq!(t.next_day_at, at(2021, 5, 11, 4, 0, 0, AEST));
        assert_eq!(t.now, crt);
    }

    /// ANALYSIS §4 ("min 0"): `days_elapsed` is never negative — not at creation, not before
    /// the first rollover, not for clocks set before `crt`.
    #[test]
    fn days_elapsed_never_negative() {
        let crt = at(2019, 12, 1, 2, 0, 0, MDT);
        assert_eq!(elapsed(crt, MDT, crt, MDT, 4), 0);
        assert_eq!(elapsed(crt, MDT, crt.adding_secs(-DAY), MDT, 4), 0);
        assert_eq!(elapsed(crt, MDT, crt.adding_secs(-400 * DAY), MDT, 4), 0);
        // Legacy path (no creationOffset) as well.
        let t = sched_timing(crt, None, crt.adding_secs(-3 * DAY), MDT, 4).unwrap();
        assert_eq!(t.days_elapsed, 0);
    }

    // ---- next_day_at (ANALYSIS §4 RULE) ----

    /// ANALYSIS §4: before the rollover, the next day starts later the same calendar day; at or
    /// after it, at the rollover tomorrow (Anki's `next_day_at` test).
    #[test]
    fn next_day_at_before_at_and_after_rollover() {
        let crt = at(2019, 1, 1, 2, 0, 0, MST);
        let t = v2(crt, MST, at(2019, 1, 3, 2, 0, 0, MST), MST, 4);
        assert_eq!(t.next_day_at, at(2019, 1, 3, 4, 0, 0, MST));
        let t = v2(crt, MST, at(2019, 1, 3, 4, 0, 0, MST), MST, 4);
        assert_eq!(t.next_day_at, at(2019, 1, 4, 4, 0, 0, MST));
        let t = v2(crt, MST, at(2019, 1, 3, 7, 0, 0, MST), MST, 4);
        assert_eq!(t.next_day_at, at(2019, 1, 4, 4, 0, 0, MST));
    }

    // ---- UTC offsets (ANALYSIS §4 RULE; offsets are minutes WEST) ----

    /// ANALYSIS §4: negative minutes-west (east of UTC, AEST +10) — the rollover is 04:00 local,
    /// i.e. 18:00 UTC the previous day.
    #[test]
    fn negative_offset_east_of_utc() {
        let crt = at(2020, 1, 1, 12, 0, 0, AEST);
        // 2020-01-05 03:00 AEST = 2020-01-04 17:00 UTC: still day 3.
        let now = at(2020, 1, 5, 3, 0, 0, AEST);
        let t = v2(crt, AEST, now, AEST, 4);
        assert_eq!(t.days_elapsed, 3);
        assert_eq!(t.next_day_at, at(2020, 1, 4, 18, 0, 0, 0));
        // 18:00 UTC on the 4th is 04:00 AEST on the 5th: day 4.
        assert_eq!(elapsed(crt, AEST, at(2020, 1, 4, 18, 0, 0, 0), AEST, 4), 4);
    }

    /// ANALYSIS §4: positive minutes-west (west of UTC, MST −7) — 04:00 local is 11:00 UTC.
    #[test]
    fn positive_offset_west_of_utc() {
        let crt = at(2020, 1, 1, 12, 0, 0, MST);
        let now = at(2020, 1, 5, 10, 59, 59, 0); // 03:59:59 MST
        let t = v2(crt, MST, now, MST, 4);
        assert_eq!(t.days_elapsed, 3);
        assert_eq!(t.next_day_at, at(2020, 1, 5, 11, 0, 0, 0));
        assert_eq!(elapsed(crt, MST, at(2020, 1, 5, 11, 0, 0, 0), MST, 4), 4);
    }

    /// ANALYSIS §4: the same UTC instant is a different study day depending on the user's
    /// offset; travelling east can advance the day, west can hold it back.
    #[test]
    fn same_instant_differs_by_offset() {
        let crt = at(2020, 1, 1, 12, 0, 0, 0);
        let now = at(2020, 1, 10, 2, 0, 0, 0); // 02:00 UTC
        assert_eq!(elapsed(crt, 0, now, 0, 4), 8); // 02:00 local: before rollover
        assert_eq!(elapsed(crt, 0, now, AEST, 4), 9); // 12:00 AEST: after rollover
        assert_eq!(elapsed(crt, 0, now, MST, 4), 8); // 19:00 MST on the 9th: after rollover
    }

    /// Offsets beyond ±23 h are clamped like Anki's `fixed_offset_from_minutes`; an invalid
    /// `creationOffset` (≥ 24 h) is treated as missing (legacy path), as `FixedOffset::west_opt`
    /// rejects it in Anki.
    #[test]
    fn out_of_range_offsets() {
        let crt = at(2020, 1, 1, 12, 0, 0, 0);
        let now = at(2020, 2, 1, 12, 0, 0, 0);
        assert_eq!(
            sched_timing(crt, Some(0), now, 5000, 4).unwrap(),
            sched_timing(crt, Some(0), now, 23 * 60, 4).unwrap()
        );
        assert_eq!(
            sched_timing(crt, Some(0), now, -5000, 4).unwrap(),
            sched_timing(crt, Some(0), now, -23 * 60, 4).unwrap()
        );
        for invalid in [24 * 60, -24 * 60, i32::MAX, i32::MIN] {
            assert_eq!(
                sched_timing(crt, Some(invalid), now, 0, 4).unwrap(),
                sched_timing(crt, None, now, 0, 4).unwrap()
            );
        }
        assert_eq!(
            sched_timing(crt, Some(0), now, i32::MIN, 4).unwrap(),
            sched_timing(crt, Some(0), now, -23 * 60, 4).unwrap()
        );
    }

    // ---- DST (ANALYSIS §4 "Timezones and DST") ----

    /// ANALYSIS §4: the creation date uses the creation offset, today uses the current offset,
    /// so a DST change between them doesn't shift the day count (Anki port: 507 days).
    #[test]
    fn dst_between_creation_and_now_does_not_shift_days() {
        let crt = at(2018, 8, 6, 0, 0, 0, MDT);
        let now = at(2019, 12, 26, 20, 0, 0, MST);
        assert_eq!(elapsed(crt, MDT, now, MST, 4), 507);
        assert_eq!(elapsed(crt, MDT, now, MDT, 4), 507);
    }

    /// ANALYSIS §4: spring-forward day in New York (2024-03-10, 02:00 EST → 03:00 EDT). With the
    /// real zone offset at each instant, the day advances exactly once, at 04:00 EDT.
    #[test]
    fn dst_spring_forward_day() {
        let zone = "America/New_York";
        let crt = at(2024, 1, 1, 12, 0, 0, 300);
        let timing = |now: TimestampSecs| v2(crt, 300, now, zone_west(zone, now), 4);
        // 2024-01-01 → 2024-03-10 is 69 calendar days.
        let before = timing(at(2024, 3, 10, 3, 59, 59, 240)); // 07:59:59Z, EDT
        assert_eq!(before.days_elapsed, 68);
        assert_eq!(before.next_day_at, at(2024, 3, 10, 4, 0, 0, 240));
        let after = timing(at(2024, 3, 10, 4, 0, 0, 240));
        assert_eq!(after.days_elapsed, 69);
        assert_eq!(after.next_day_at, at(2024, 3, 11, 4, 0, 0, 240));
        // Parity quirk: computed at 01:30 EST (before the jump), the fixed EST offset puts
        // next_day_at at 04:00 EST = 05:00 EDT, an hour late; a recompute after the jump
        // (04:30 EDT) already sees the new day.
        let early = timing(at(2024, 3, 10, 1, 30, 0, 300));
        assert_eq!(early.days_elapsed, 68);
        assert_eq!(early.next_day_at, at(2024, 3, 10, 4, 0, 0, 300));
        assert_eq!(timing(at(2024, 3, 10, 4, 30, 0, 240)).days_elapsed, 69);
    }

    /// ANALYSIS §4: fall-back day in New York (2024-11-03, 02:00 EDT → 01:00 EST). The day
    /// advances at 04:00 EST; next_day_at from 04:00 EST is 04:00 EST the next day.
    #[test]
    fn dst_fall_back_day() {
        let zone = "America/New_York";
        let crt = at(2024, 1, 1, 12, 0, 0, 300);
        let timing = |now: TimestampSecs| v2(crt, 300, now, zone_west(zone, now), 4);
        // 2024-01-01 → 2024-11-03 is 307 calendar days.
        let before = timing(at(2024, 11, 3, 3, 59, 59, 300));
        assert_eq!(before.days_elapsed, 306);
        assert_eq!(before.next_day_at, at(2024, 11, 3, 4, 0, 0, 300));
        let after = timing(at(2024, 11, 3, 4, 0, 0, 300));
        assert_eq!(after.days_elapsed, 307);
        assert_eq!(after.next_day_at, at(2024, 11, 4, 4, 0, 0, 300));
        // Parity quirk: computed at 01:30 EDT (before falling back), the fixed EDT offset puts
        // next_day_at at 04:00 EDT = 03:00 EST, an hour early. A recompute after that instant
        // (03:30 EST) still reports the same day, with the corrected next_day_at — so a cache
        // keyed on next_day_at just refreshes early; the day never goes backwards.
        let early = timing(at(2024, 11, 3, 1, 30, 0, 240));
        assert_eq!(early.days_elapsed, 306);
        assert_eq!(early.next_day_at, at(2024, 11, 3, 4, 0, 0, 240));
        let recomputed = timing(at(2024, 11, 3, 3, 30, 0, 300));
        assert_eq!(recomputed.days_elapsed, 306);
        assert_eq!(recomputed.next_day_at, at(2024, 11, 3, 4, 0, 0, 300));
    }

    /// ANALYSIS §4: Southern-hemisphere DST (Sydney, AEDT −660 ↔ AEST −600) behaves the same:
    /// one increment per study day across the April 2024 change.
    #[test]
    fn dst_southern_hemisphere_sweep() {
        let zone = "Australia/Sydney";
        let crt = at(2024, 1, 1, 12, 0, 0, -660);
        let mut prev = v2(crt, -660, at(2024, 4, 1, 12, 0, 0, -660), -660, 4);
        // Walk 10 days in 15-minute steps across 2024-04-07 (03:00 AEDT → 02:00 AEST).
        let start = at(2024, 4, 1, 12, 0, 0, -660);
        for step in 1..=(10 * 96) {
            let now = start.adding_secs(step * 900);
            let t = v2(crt, -660, now, zone_west(zone, now), 4);
            assert!(
                t.days_elapsed >= prev.days_elapsed,
                "went backwards at {now:?}"
            );
            assert!(
                t.days_elapsed <= prev.days_elapsed + 1,
                "skipped a day at {now:?}"
            );
            assert!(t.next_day_at > now);
            prev = t;
        }
        // 2024-01-01 → 2024-04-11 12:00 is 101 days.
        assert_eq!(prev.days_elapsed, 101);
    }

    // ---- legacy collections without creationOffset ----

    /// ANALYSIS §4: old collections without `creationOffset` count whole 86 400 s steps from the
    /// rollover on crt's date (Anki's `legacy_timing` values, AEST).
    #[test]
    fn legacy_timing_matches_anki() {
        let now = TimestampSecs(1_584_491_078);
        assert_eq!(
            sched_timing(TimestampSecs(1_533_564_000), None, now, AEST, 0).unwrap(),
            SchedTimingToday {
                now,
                days_elapsed: 589,
                next_day_at: TimestampSecs(1_584_540_000),
            }
        );
        assert_eq!(
            sched_timing(TimestampSecs(1_524_038_400), None, now, AEST, 4).unwrap(),
            SchedTimingToday {
                now,
                days_elapsed: 700,
                next_day_at: TimestampSecs(1_584_554_400),
            }
        );
    }

    /// Legacy path: exactly at the rollover instant `next_day_at == now` (strict `<` in Anki).
    #[test]
    fn legacy_next_day_at_equals_now_at_rollover() {
        let crt = at(2020, 1, 1, 12, 0, 0, 0);
        let now = at(2020, 1, 5, 4, 0, 0, 0);
        let t = sched_timing(crt, None, now, 0, 4).unwrap();
        assert_eq!(t.next_day_at, now);
        assert_eq!(t.secs_until_rollover(), 0);
        let t = sched_timing(crt, None, now.adding_secs(1), 0, 4).unwrap();
        assert_eq!(t.next_day_at, at(2020, 1, 6, 4, 0, 0, 0));
    }

    // ---- invariants (ANALYSIS §4) ----

    /// ANALYSIS §4: over a long sweep with a fixed offset, `next_day_at` is always in
    /// `(now, now + 1 day]`, days never go backwards, and the day increments by exactly one at
    /// each `next_day_at` — except the first boundary when the collection was created before
    /// the rollover hour: that creation-day "day −1" is clamped to 0, so day 0 lasts until the
    /// second rollover (Anki behaviour).
    #[test]
    fn sweep_invariants_fixed_offset() {
        for (west, hour) in [(0, 4), (AEST, 0), (MST, 23), (-345, 4), (570, 12)] {
            let crt = at(2022, 6, 15, 9, 17, 0, west);
            let created_before_rollover = 9 < hour;
            let mut prev: Option<SchedTimingToday> = None;
            let mut boundaries = 0;
            for step in 0..(40 * 24 * 4) {
                let now = crt.adding_secs(step * 900 + 7);
                let t = v2(crt, west, now, west, hour);
                assert!(t.next_day_at > now && t.next_day_at.0 <= now.0 + DAY);
                assert_eq!(t.day_for(now), i64::from(t.days_elapsed));
                if let Some(p) = prev {
                    if now < p.next_day_at {
                        assert_eq!(t.days_elapsed, p.days_elapsed);
                        assert_eq!(t.next_day_at, p.next_day_at);
                    } else {
                        let step = u32::from(!(created_before_rollover && boundaries == 0));
                        assert_eq!(t.days_elapsed, p.days_elapsed + step, "{west} {hour}");
                        assert_eq!(t.next_day_at.0, p.next_day_at.0 + DAY);
                        boundaries += 1;
                    }
                }
                prev = Some(t);
            }
            assert_eq!(boundaries, 40, "{west} {hour}");
        }
    }

    /// Timestamps outside the representable date range are rejected, not wrapped.
    #[test]
    fn out_of_range_timestamps_are_invalid_input() {
        let ok = TimestampSecs(1_700_000_000);
        for bad in [TimestampSecs(i64::MAX), TimestampSecs(i64::MIN)] {
            let err = sched_timing(bad, Some(0), ok, 0, 4).unwrap_err();
            assert_eq!(err.kind, AppErrorKind::InvalidInput);
            let err = sched_timing(ok, Some(0), bad, 0, 4).unwrap_err();
            assert_eq!(err.kind, AppErrorKind::InvalidInput);
        }
    }

    // ---- helpers ----

    /// ANALYSIS §4/§5: learning `due` above 1e9 is a unix timestamp, otherwise a day number.
    #[test]
    fn is_unix_timestamp_heuristic() {
        assert!(!is_unix_timestamp(0));
        assert!(!is_unix_timestamp(-5));
        assert!(!is_unix_timestamp(36_500));
        assert!(!is_unix_timestamp(1_000_000_000));
        assert!(is_unix_timestamp(1_000_000_001));
        assert!(is_unix_timestamp(1_700_000_000));
        assert!(is_unix_timestamp(i32::MAX));
    }

    /// ANALYSIS §4: `secs_until_rollover` is `next_day_at − now`, floored at 0.
    #[test]
    fn secs_until_rollover_values() {
        let crt = at(2020, 1, 1, 12, 0, 0, 0);
        let t = v2(crt, 0, at(2020, 1, 5, 3, 0, 0, 0), 0, 4);
        assert_eq!(t.secs_until_rollover(), 3600);
        let t = v2(crt, 0, at(2020, 1, 5, 4, 0, 0, 0), 0, 4);
        assert_eq!(t.secs_until_rollover(), 86_400);
        let stale = SchedTimingToday {
            now: TimestampSecs(100),
            days_elapsed: 0,
            next_day_at: TimestampSecs(50),
        };
        assert_eq!(stale.secs_until_rollover(), 0);
    }

    /// ANALYSIS §4: `day_for` maps instants onto the study-day scale using today's boundaries;
    /// `day_start` is its inverse.
    #[test]
    fn day_for_and_day_start() {
        let crt = at(2020, 1, 1, 12, 0, 0, MST);
        let t = v2(crt, MST, at(2020, 1, 11, 9, 0, 0, MST), MST, 4);
        assert_eq!(t.days_elapsed, 10);
        let today_start = at(2020, 1, 11, 4, 0, 0, MST);
        assert_eq!(t.day_start(10), today_start);
        assert_eq!(t.day_for(today_start), 10);
        assert_eq!(t.day_for(t.next_day_at.adding_secs(-1)), 10);
        assert_eq!(t.day_for(today_start.adding_secs(-1)), 9);
        assert_eq!(t.day_for(t.next_day_at), 11);
        assert_eq!(t.day_for(at(2020, 1, 1, 12, 0, 0, MST)), 0);
        assert_eq!(t.day_for(at(2020, 1, 1, 3, 0, 0, MST)), -1);
        // Extreme inputs saturate instead of overflowing.
        assert!(t.day_for(TimestampSecs(i64::MIN)) < 0);
        assert!(t.day_for(TimestampSecs(i64::MAX)) > 0);
        assert_eq!(t.day_start(i64::MAX), TimestampSecs(i64::MAX));
        assert_eq!(t.day_start(i64::MIN), TimestampSecs(i64::MIN));
        for day in [-3, 0, 5, 10, 11, 400] {
            assert_eq!(t.day_for(t.day_start(day)), day);
            assert_eq!(t.day_for(t.day_start(day + 1).adding_secs(-1)), day);
        }
    }

    /// The timing type crosses IPC in camelCase with plain-number timestamps.
    #[test]
    fn serialises_camel_case() {
        let t = SchedTimingToday {
            now: TimestampSecs(1),
            days_elapsed: 2,
            next_day_at: TimestampSecs(3),
        };
        assert_eq!(
            serde_json::to_string(&t).unwrap(),
            r#"{"now":1,"daysElapsed":2,"nextDayAt":3}"#
        );
    }
}
