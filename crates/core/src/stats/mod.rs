//! Statistics and Card Info (ANALYSIS §22), all from `revlog` + `cards` with SQL aggregates.
//!
//! Owner: queues-search (P06.05). Contract: master. Days are relative study days
//! (0 = today, negative = past), respecting the rollover hour.

use serde::{Deserialize, Serialize};

use crate::cards::FsrsMemoryState;
use crate::collection::Collection;
use crate::error::Result;
use crate::ids::{CardId, NoteId};
use crate::revlog::RevlogEntry;
use crate::time::TimestampSecs;

mod card;
mod card_insights;
mod deck_map;
mod graphs;
pub use insights::*;
mod insights;
#[cfg(test)]
mod insights_core_tests;
#[cfg(test)]
mod insights_tests;
pub(crate) mod insights_tree;
mod study_summary;
#[cfg(test)]
mod tests;
pub use study_summary::{SessionMark, SessionSummary, StudyStreak};
#[cfg(test)]
mod study_summary_perf_tests;
#[cfg(test)]
mod study_summary_tests;
mod trouble;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct TodayStats {
    pub answer_count: u32,
    pub answer_millis: u32,
    pub correct_count: u32,
    pub mature_correct: u32,
    pub mature_count: u32,
    pub learn_count: u32,
    pub review_count: u32,
    pub relearn_count: u32,
    pub early_review_count: u32,
}

/// Count for one relative day.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DayCount {
    pub day: i32,
    pub count: u32,
}

/// Reviews on one day, by kind (counts and milliseconds).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ReviewDay {
    pub day: i32,
    pub learn: u32,
    pub relearn: u32,
    pub young: u32,
    pub mature: u32,
    pub filtered: u32,
    pub learn_millis: u32,
    pub relearn_millis: u32,
    pub young_millis: u32,
    pub mature_millis: u32,
    pub filtered_millis: u32,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct CardCounts {
    pub new: u32,
    pub learn: u32,
    pub relearn: u32,
    /// Interval < 21 days.
    pub young: u32,
    /// Interval ≥ 21 days.
    pub mature: u32,
    pub suspended: u32,
    pub buried: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct HistogramBucket {
    /// Inclusive lower bound of the bucket.
    pub start: f32,
    pub count: u32,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct HourStat {
    /// Local hour 0–23 (shifted by rollover like Anki).
    pub hour: u8,
    pub total: u32,
    pub correct: u32,
}

/// Answer-button counts `[again, hard, good, easy]` per card kind.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ButtonCounts {
    pub learning: [u32; 4],
    pub young: [u32; 4],
    pub mature: [u32; 4],
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RetentionCell {
    pub passed: u32,
    pub failed: u32,
}

/// True retention: young/mature pass rates per period.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct TrueRetentionRow {
    pub young: RetentionCell,
    pub mature: RetentionCell,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct TrueRetentionTable {
    pub today: TrueRetentionRow,
    pub yesterday: TrueRetentionRow,
    pub week: TrueRetentionRow,
    pub month: TrueRetentionRow,
    pub year: TrueRetentionRow,
    pub all_time: TrueRetentionRow,
}

/// Everything the Statistics screen draws, in one call.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct GraphsData {
    pub today: TodayStats,
    /// Due counts per future day (day 0 includes the overdue backlog when requested).
    pub future_due: Vec<DayCount>,
    pub future_due_has_backlog: bool,
    pub reviews: Vec<ReviewDay>,
    pub card_counts: CardCounts,
    /// Review intervals in days.
    pub intervals: Vec<HistogramBucket>,
    /// SM-2 ease (percent); empty under FSRS.
    pub eases: Vec<HistogramBucket>,
    /// FSRS difficulty (0–100 %); empty under SM-2.
    pub difficulty: Vec<HistogramBucket>,
    /// FSRS stability (days).
    pub stability: Vec<HistogramBucket>,
    /// FSRS retrievability (0–100 %).
    pub retrievability: Vec<HistogramBucket>,
    pub hours: Vec<HourStat>,
    pub buttons: ButtonCounts,
    pub added: Vec<DayCount>,
    pub true_retention: TrueRetentionTable,
    pub fsrs: bool,
    pub rollover_hour: u8,
    /// The local calendar date (`YYYY-MM-DD`) on which the current study day began: day 0 of
    /// `future_due`. The UI labels days from it (DAY-FROM-CORE, ANALYSIS §4).
    pub today_date: String,
}

/// Card Info (P11.18).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct CardStats {
    pub card_id: CardId,
    pub note_id: NoteId,
    pub deck: String,
    pub notetype: String,
    pub template: String,
    pub added: TimestampSecs,
    pub first_review: Option<TimestampSecs>,
    pub latest_review: Option<TimestampSecs>,
    /// Due date for review/learning cards.
    pub due_date: Option<TimestampSecs>,
    /// Queue position for new cards.
    pub due_position: Option<u32>,
    pub interval_days: u32,
    /// Ease permille (SM-2).
    pub ease: u32,
    pub reviews: u32,
    pub lapses: u32,
    pub average_millis: u32,
    pub total_millis: u32,
    pub memory_state: Option<FsrsMemoryState>,
    pub retrievability: Option<f32>,
    pub desired_retention: Option<f32>,
    pub custom_data: String,
    /// Newest first.
    pub revlog: Vec<RevlogEntry>,
}

impl Collection {
    /// Statistics for cards matching `search` over the last `days` (0 = all time).
    pub fn graphs(&mut self, search: &str, days: u32) -> Result<GraphsData> {
        self.graphs_inner(search, days)
    }

    /// One card's info and history.
    pub fn card_stats(&mut self, card_id: CardId) -> Result<CardStats> {
        self.card_stats_inner(card_id)
    }
}
