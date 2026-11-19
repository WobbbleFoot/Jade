//! Seconds-or-days intervals (ANALYSIS §5, §6.2 RULE). Port of Anki's `IntervalKind`.

/// An interval in seconds (intraday) or whole days.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[allow(dead_code)] // Consumed by P03.06 (learning transitions) / P03.07 (answering).
pub(crate) enum IntervalKind {
    InSecs(u32),
    InDays(u32),
}

#[allow(dead_code)] // Consumed by P03.06 (learning transitions) / P03.07 (answering).
impl IntervalKind {
    /// Converts a seconds interval that reaches the next rollover into days: reaching the
    /// rollover is day 1, each further full day adds one. Day intervals pass through.
    pub(crate) fn maybe_as_days(self, secs_until_rollover: u32) -> Self {
        match self {
            IntervalKind::InSecs(secs) if secs >= secs_until_rollover => {
                IntervalKind::InDays((secs - secs_until_rollover) / 86_400 + 1)
            }
            other => other,
        }
    }

    /// The interval in seconds (days × 86 400, saturating).
    pub(crate) fn as_seconds(self) -> u32 {
        match self {
            IntervalKind::InSecs(secs) => secs,
            IntervalKind::InDays(days) => days.saturating_mul(86_400),
        }
    }

    /// The revlog `ivl` convention: days positive, seconds negative (ANALYSIS §3.4).
    pub(crate) fn as_revlog_interval(self) -> i32 {
        match self {
            IntervalKind::InDays(days) => i32::try_from(days).unwrap_or(i32::MAX),
            IntervalKind::InSecs(secs) => -i32::try_from(secs).unwrap_or(i32::MAX),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::IntervalKind::{InDays, InSecs};

    /// ANALYSIS §6.2: a step that reaches the rollover becomes a day count.
    #[test]
    fn maybe_as_days_converts_at_and_after_the_rollover() {
        assert_eq!(InSecs(599).maybe_as_days(600), InSecs(599));
        assert_eq!(InSecs(600).maybe_as_days(600), InDays(1));
        assert_eq!(InSecs(600 + 86_399).maybe_as_days(600), InDays(1));
        assert_eq!(InSecs(600 + 86_400).maybe_as_days(600), InDays(2));
        // A 1-day step answered mid-day lands on the next study day.
        assert_eq!(InSecs(86_400).maybe_as_days(3_600), InDays(1));
        // Rollover reached exactly now (legacy timing edge): everything is days.
        assert_eq!(InSecs(0).maybe_as_days(0), InDays(1));
        assert_eq!(InDays(3).maybe_as_days(0), InDays(3));
        assert_eq!(InDays(3).maybe_as_days(u32::MAX), InDays(3));
    }

    /// ANALYSIS §3.4: revlog `ivl` is negative seconds or positive days.
    #[test]
    fn seconds_and_revlog_conventions() {
        assert_eq!(InSecs(600).as_seconds(), 600);
        assert_eq!(InDays(2).as_seconds(), 172_800);
        assert_eq!(InDays(u32::MAX).as_seconds(), u32::MAX);
        assert_eq!(InSecs(600).as_revlog_interval(), -600);
        assert_eq!(InDays(2).as_revlog_interval(), 2);
        assert_eq!(InSecs(u32::MAX).as_revlog_interval(), -i32::MAX);
        assert_eq!(InDays(u32::MAX).as_revlog_interval(), i32::MAX);
    }
}
