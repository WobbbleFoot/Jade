//! Time primitives and the injected [`Clock`] (ADR-0004).
//!
//! Core code never reads the wall clock directly: it asks the collection's `Clock`. Only
//! [`SystemClock`] touches the system time; tests use [`FixedClock`].
//!
//! Owner: master (shared contract file).

use std::sync::Arc;
use std::sync::atomic::{AtomicI32, AtomicI64, Ordering};

use serde::{Deserialize, Serialize};

/// Seconds since the Unix epoch (UTC). Used for `mod` columns, intraday learning `due`, `crt`.
#[derive(
    Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize,
)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(transparent)]
pub struct TimestampSecs(pub i64);

/// Milliseconds since the Unix epoch (UTC). Used for ids, `notetypes.mtime`-style fields and undo.
#[derive(
    Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize,
)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(transparent)]
pub struct TimestampMillis(pub i64);

impl TimestampSecs {
    /// Seconds in one day.
    pub const DAY: i64 = 86_400;

    /// This timestamp in milliseconds.
    pub const fn as_millis(self) -> TimestampMillis {
        TimestampMillis(self.0 * 1000)
    }

    /// This timestamp moved by `secs` (may be negative).
    pub const fn adding_secs(self, secs: i64) -> Self {
        Self(self.0 + secs)
    }

    /// Seconds elapsed from `earlier` to `self` (negative if `earlier` is later).
    pub const fn elapsed_since(self, earlier: Self) -> i64 {
        self.0 - earlier.0
    }
}

impl TimestampMillis {
    /// This timestamp in whole seconds (floored toward negative infinity).
    pub const fn as_secs(self) -> TimestampSecs {
        TimestampSecs(self.0.div_euclid(1000))
    }

    /// This timestamp moved by `millis` (may be negative).
    pub const fn adding_millis(self, millis: i64) -> Self {
        Self(self.0 + millis)
    }
}

impl From<TimestampSecs> for TimestampMillis {
    fn from(secs: TimestampSecs) -> Self {
        secs.as_millis()
    }
}

/// Source of "now" and the local UTC offset. Injected into the collection.
///
/// Offsets follow Anki's convention: **minutes west of UTC** (UTC+2 → `-120`, UTC−5 → `300`),
/// the same sign as JavaScript's `Date.getTimezoneOffset()` and Anki's `localOffset` config key.
pub trait Clock: Send + Sync + std::fmt::Debug {
    /// Current time in milliseconds since the epoch.
    fn now_millis(&self) -> TimestampMillis;

    /// Local UTC offset right now, in minutes west of UTC.
    fn local_offset_mins(&self) -> i32 {
        self.local_offset_mins_at(self.now_secs())
    }

    /// Local UTC offset in effect at `stamp` (differs from now across DST changes), minutes west.
    fn local_offset_mins_at(&self, stamp: TimestampSecs) -> i32;

    /// Current time in whole seconds.
    fn now_secs(&self) -> TimestampSecs {
        self.now_millis().as_secs()
    }
}

/// The real clock. The only place in core allowed to read the wall clock.
#[derive(Debug, Clone, Copy, Default)]
pub struct SystemClock;

impl Clock for SystemClock {
    #[allow(clippy::disallowed_methods)] // ADR-0004: SystemClock is the single wall-clock reader.
    fn now_millis(&self) -> TimestampMillis {
        let since_epoch = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        TimestampMillis(i64::try_from(since_epoch).unwrap_or(i64::MAX))
    }

    fn local_offset_mins_at(&self, stamp: TimestampSecs) -> i32 {
        offset_mins_west(&jiff::tz::TimeZone::system(), stamp)
    }
}

/// The offset of `tz` at `stamp` in minutes west of UTC. Out-of-range stamps fall back to UTC.
fn offset_mins_west(tz: &jiff::tz::TimeZone, stamp: TimestampSecs) -> i32 {
    match jiff::Timestamp::from_second(stamp.0) {
        Ok(ts) => -tz.to_offset(ts).seconds() / 60,
        Err(_) => 0,
    }
}

/// A deterministic clock for tests: settable, advanceable, and shared between clones
/// (a test keeps one handle while the collection holds another).
#[derive(Debug, Clone)]
pub struct FixedClock {
    millis: Arc<AtomicI64>,
    offset_mins_west: Arc<AtomicI32>,
}

impl FixedClock {
    /// A clock frozen at `now`, in UTC (offset 0).
    pub fn new(now: TimestampMillis) -> Self {
        Self::with_offset(now, 0)
    }

    /// A clock frozen at `now` with the given offset in minutes west of UTC.
    pub fn with_offset(now: TimestampMillis, offset_mins_west: i32) -> Self {
        Self {
            millis: Arc::new(AtomicI64::new(now.0)),
            offset_mins_west: Arc::new(AtomicI32::new(offset_mins_west)),
        }
    }

    /// A clock frozen at `secs` seconds since the epoch, UTC.
    pub fn at_secs(secs: i64) -> Self {
        Self::new(TimestampSecs(secs).as_millis())
    }

    /// Sets the current time.
    pub fn set(&self, now: TimestampMillis) {
        self.millis.store(now.0, Ordering::SeqCst);
    }

    /// Moves time forward (or backward, if negative) by `millis`.
    pub fn advance_millis(&self, millis: i64) {
        self.millis.fetch_add(millis, Ordering::SeqCst);
    }

    /// Moves time forward by `secs` seconds.
    pub fn advance_secs(&self, secs: i64) {
        self.advance_millis(secs * 1000);
    }

    /// Moves time forward by `days` whole days.
    pub fn advance_days(&self, days: i64) {
        self.advance_secs(days * TimestampSecs::DAY);
    }

    /// Changes the local offset (minutes west of UTC), e.g. to simulate travel or DST.
    pub fn set_offset_mins(&self, offset_mins_west: i32) {
        self.offset_mins_west
            .store(offset_mins_west, Ordering::SeqCst);
    }
}

impl Clock for FixedClock {
    fn now_millis(&self) -> TimestampMillis {
        TimestampMillis(self.millis.load(Ordering::SeqCst))
    }

    fn local_offset_mins_at(&self, _stamp: TimestampSecs) -> i32 {
        self.offset_mins_west.load(Ordering::SeqCst)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn millis_to_secs_floors_toward_negative_infinity() {
        assert_eq!(TimestampMillis(1_999).as_secs(), TimestampSecs(1));
        assert_eq!(TimestampMillis(-1).as_secs(), TimestampSecs(-1));
        assert_eq!(TimestampSecs(5).as_millis(), TimestampMillis(5_000));
    }

    #[test]
    fn fixed_clock_is_settable_advanceable_and_shared() {
        let clock = FixedClock::at_secs(1_700_000_000);
        let handle = clock.clone();
        assert_eq!(clock.now_secs(), TimestampSecs(1_700_000_000));
        handle.advance_secs(90);
        assert_eq!(clock.now_millis(), TimestampMillis(1_700_000_090_000));
        handle.advance_days(1);
        assert_eq!(clock.now_secs(), TimestampSecs(1_700_086_490));
        handle.set(TimestampMillis(42));
        assert_eq!(clock.now_millis(), TimestampMillis(42));
    }

    #[test]
    fn fixed_clock_offset_is_minutes_west() {
        let clock = FixedClock::with_offset(TimestampMillis(0), -120); // UTC+2
        assert_eq!(clock.local_offset_mins(), -120);
        clock.set_offset_mins(300); // UTC−5
        assert_eq!(clock.local_offset_mins_at(TimestampSecs(0)), 300);
    }

    #[test]
    fn system_clock_is_after_2025_and_offset_is_sane() {
        let clock = SystemClock;
        assert!(clock.now_millis() > TimestampMillis(1_735_689_600_000));
        let offset = clock.local_offset_mins();
        assert!(
            (-14 * 60..=12 * 60).contains(&offset),
            "offset {offset} out of range"
        );
    }

    #[test]
    fn zone_offsets_are_minutes_west_and_follow_dst() {
        let new_york = jiff::tz::TimeZone::get("America/New_York").unwrap();
        let berlin = jiff::tz::TimeZone::get("Europe/Berlin").unwrap();
        let jan = TimestampSecs(1_704_067_200); // 2024-01-01T00:00Z
        let jul = TimestampSecs(1_719_792_000); // 2024-07-01T00:00Z
        assert_eq!(offset_mins_west(&new_york, jan), 300);
        assert_eq!(offset_mins_west(&new_york, jul), 240);
        assert_eq!(offset_mins_west(&berlin, jan), -60);
        assert_eq!(offset_mins_west(&berlin, jul), -120);
        assert_eq!(offset_mins_west(&berlin, TimestampSecs(i64::MAX)), 0);
    }

    #[test]
    fn timestamps_serialise_as_plain_numbers() {
        assert_eq!(serde_json::to_string(&TimestampSecs(7)).unwrap(), "7");
        assert_eq!(
            serde_json::from_str::<TimestampMillis>("8").unwrap(),
            TimestampMillis(8)
        );
    }
}
