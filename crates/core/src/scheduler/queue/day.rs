//! The study day as calendar dates for the UI (DAY-FROM-CORE, ANALYSIS §4): the screens label
//! days from these instead of redoing the rollover arithmetic in TypeScript.
//!
//! - `study_day_date`: the local date on which the current study day began. That instant is
//!   `next_day_at − 1 day`, i.e. exactly the rollover hour at the offset in effect at `now`
//!   (Anki's fixed-offset model, `scheduler/timing.rs`), so the date is never ambiguous and
//!   advances exactly when `days_elapsed` does.
//! - `next_day_when`: today or tomorrow, comparing the local dates of `next_day_at` and `now`,
//!   each at the offset really in effect at that instant, so the word agrees with the time the
//!   UI formats. It differs from the fixed-offset date only when a DST change between `now` and
//!   `next_day_at` moves that instant across local midnight: America/Santiago with rollover 0
//!   (the change is at midnight), or rollover 0 in New York in the fall-back night's EDT hours
//!   (next_day_at is 23:00 EST, "today").

use super::NextDayWhen;
use crate::collection::Collection;
use crate::scheduler::timing::SchedTimingToday;
use crate::time::TimestampSecs;

impl Collection {
    /// The local calendar date (`YYYY-MM-DD`) on which the current study day began.
    pub(crate) fn study_day_date(&self, timing: &SchedTimingToday) -> String {
        let start = timing.next_day_at.0 - TimestampSecs::DAY;
        local_date(start, self.clock().local_offset_mins_at(timing.now))
            .map(|date| date.to_string())
            .unwrap_or_default()
    }

    /// Whether the next study day starts today or tomorrow, in local calendar dates.
    pub(crate) fn next_day_when(&self, timing: &SchedTimingToday) -> NextDayWhen {
        let clock = self.clock();
        let at = |stamp: TimestampSecs| local_date(stamp.0, clock.local_offset_mins_at(stamp));
        match (at(timing.next_day_at), at(timing.now)) {
            (Some(next), Some(now)) if next <= now => NextDayWhen::Today,
            _ => NextDayWhen::Tomorrow,
        }
    }
}

/// The calendar date of `secs` at `mins_west` minutes west of UTC (`None` out of range; the
/// timing checks reject such stamps first).
fn local_date(secs: i64, mins_west: i32) -> Option<jiff::civil::Date> {
    let local = jiff::Timestamp::from_second(secs - i64::from(mins_west) * 60).ok()?;
    Some(jiff::tz::Offset::UTC.to_datetime(local).date())
}
