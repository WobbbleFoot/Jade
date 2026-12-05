//! Insights data shapes and entry points (P18.01, `prompts/phase-18-insights.md` §5–6).
//!
//! Every metric is computed per deck over its whole subtree with sums and counts of the home
//! decks' raw aggregates (never averages of averages). All values are local and deterministic.

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::Result;
use crate::ids::DeckId;

/// The selected window length: 7 or 30 study days.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum InsightsPeriod {
    Week,
    Month,
}

impl InsightsPeriod {
    /// Window length in study days.
    pub fn days(self) -> usize {
        match self {
            Self::Week => 7,
            Self::Month => 30,
        }
    }
}

/// How `mastery` was computed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum MasteryMethod {
    Fsrs,
    Maturity,
}

/// The result of a card's latest counted answer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum LastResult {
    None,
    Wrong,
    Right,
}

/// Whether a card is studyable.
// CCR-33: exported to TypeScript as `MapCardState`; `CardState` is the scheduler's state there.
// The container rename only changes the type name; JSON values stay "active"/"suspended"/"buried".
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename = "MapCardState", rename_all = "camelCase")]
pub enum CardState {
    Active,
    Suspended,
    Buried,
}

/// True retention (M1) over the rows Anki's true retention counts (`TRUE_RETENTION_ROWS`:
/// non-cram answers whose previous interval was at least a day), and the deck's target (M2).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RetentionKpi {
    /// 0.0..=1.0.
    pub current: Option<f32>,
    pub previous: Option<f32>,
    /// `current - previous` in percentage points.
    pub delta_pp: Option<f32>,
    /// 0.0..=1.0.
    pub target: f32,
    pub target_is_mixed: bool,
    pub reviews_current: u32,
    pub reviews_previous: u32,
}

/// One row of the Dashboard tree.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct InsightsNode {
    pub deck_id: DeckId,
    /// Last path segment.
    pub name: String,
    /// `Parent::Child`.
    pub full_name: String,
    pub parent_id: Option<DeckId>,
    /// 0 for top level.
    pub depth: u32,
    /// Cards in the whole subtree (by home deck).
    pub card_count: u32,
    pub retention: RetentionKpi,
    /// 0.0..=1.0.
    pub mastery: Option<f32>,
    pub due_today: u32,
    pub overdue: u32,
    pub forecast_7: u32,
    pub est_minutes_today: Option<f32>,
    pub avg_secs: Option<f32>,
    pub time_today_ms: u64,
    pub time_total_ms: u64,
    pub active_days: u32,
    pub active_days_previous: u32,
}

/// The Dashboard tree.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct InsightsTree {
    pub period: InsightsPeriod,
    pub fsrs_enabled: bool,
    pub mastery_method: MasteryMethod,
    /// Depth-first, a parent always before its children.
    pub nodes: Vec<InsightsNode>,
}

/// One value per study day `first_day ..= 0`; `None` for days without data.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DailySeries {
    /// `-(L - 1)`.
    pub first_day: i32,
    pub values: Vec<Option<f32>>,
}

/// The Deck screen's KPIs and series (M1–M8).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DeckInsights {
    pub node: InsightsNode,
    pub median_secs: Option<f32>,
    pub time_7d_ms: u64,
    pub time_30d_ms: u64,
    pub reviews_per_active_day: Option<f32>,
    pub forecast_30: u32,
    /// Length 7: study days 1..=7.
    pub forecast_next_7: Vec<u32>,
    pub streak_days: Option<u32>,
    pub longest_streak_days: Option<u32>,
    pub retention_daily: DailySeries,
    pub reviews_daily: DailySeries,
    pub time_daily_ms: DailySeries,
    pub avg_secs_daily: DailySeries,
}

/// One trouble-spot entry (filled by P18.02).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct TroubleItem {
    pub card_id: Option<crate::ids::CardId>,
    pub label: String,
    pub wrong_rate: Option<f32>,
    pub lapses: Option<u32>,
    pub search: String,
}

/// Trouble spots of a deck (filled by P18.02).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct TroubleSpots {
    pub leeches: Vec<TroubleItem>,
    pub hardest_cards: Vec<TroubleItem>,
    pub hardest_tags: Vec<TroubleItem>,
}

/// The Card Map, columnar: every vector has the same length (filled by P18.02).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DeckMap {
    pub deck_id: DeckId,
    pub card_ids: Vec<crate::ids::CardId>,
    pub right: Vec<u32>,
    pub wrong: Vec<u32>,
    pub last_result: Vec<LastResult>,
    pub state: Vec<CardState>,
    pub due_day: Vec<i32>,
}

/// One card's right/wrong statistics (filled by P18.02).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct CardInsights {
    pub card_id: crate::ids::CardId,
    pub right: u32,
    pub wrong: u32,
    pub last_result: LastResult,
    pub last_answered_ms: Option<i64>,
    pub right_streak: u32,
    pub lapses: u32,
    pub avg_ms: Option<u32>,
}

impl Collection {
    /// The Dashboard tree: every normal deck with subtree roll-ups (D3).
    pub fn insights_tree(&self, period: InsightsPeriod) -> Result<InsightsTree> {
        self.insights_tree_inner(period)
    }

    /// The Deck screen data for `deck_id` (M1–M8); `include_streak` adds the streak fields.
    pub fn deck_insights(
        &self,
        deck_id: DeckId,
        period: InsightsPeriod,
        include_streak: bool,
    ) -> Result<DeckInsights> {
        self.deck_insights_inner(deck_id, period, include_streak)
    }
}
