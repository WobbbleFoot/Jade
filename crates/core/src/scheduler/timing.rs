//! Study days with a rollover hour (ANALYSIS §4 RULE).
//!
//! Owner: scheduler (P03.01). Contract: master.

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::Result;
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
        crate::stub!("P03.01")
    }

    /// Timing at an arbitrary instant (stats, simulations).
    pub fn timing_for_timestamp(&self, now: TimestampSecs) -> Result<SchedTimingToday> {
        crate::stub!("P03.01", now)
    }
}
