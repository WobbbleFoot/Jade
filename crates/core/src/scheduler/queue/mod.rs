//! The v3 study queue: limit tree, gathering, sorting, mixing, session, deck counts (ANALYSIS §9).
//!
//! Owner: queues-search (P05.01–P05.05). Contract: master. Internal types (`LimitTreeMap`,
//! `Intersperser`, gatherers) are the owner's to design.

// Consumed by sorting/mixing and the session (P05.03/P05.04); unused outside tests until then.
mod counts;
#[cfg_attr(not(test), allow(dead_code))]
pub(crate) mod gather;
pub(crate) mod limits;

use serde::{Deserialize, Serialize};

use crate::cards::Card;
use crate::collection::Collection;
use crate::error::Result;
use crate::ids::DeckId;
use crate::scheduler::states::SchedulingStates;
use crate::time::TimestampSecs;

/// Which sub-queue a card came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum QueueEntryKind {
    New,
    Learning,
    Review,
}

/// New / learning / review counts (blue / red / green).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct QueueCounts {
    pub new: u32,
    pub learning: u32,
    pub review: u32,
}

/// A card ready to study, with its precomputed outcomes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct QueuedCard {
    pub card: Card,
    pub kind: QueueEntryKind,
    pub states: SchedulingStates,
    /// Seconds until due again for Again/Hard/Good/Easy (button labels).
    pub button_intervals_secs: [u32; 4],
}

/// The next cards of the session plus counts.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct QueuedCards {
    pub cards: Vec<QueuedCard>,
    pub counts: QueueCounts,
}

/// The built queues for the current deck and day (P05.03). Cached on the collection.
#[derive(Debug, Clone, Default)]
pub struct CardQueues {
    _private: (),
}

/// A deck-list row with counts (P05.05).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DeckTreeNodeWithCounts {
    pub deck_id: DeckId,
    pub name: String,
    pub level: u32,
    pub collapsed: bool,
    pub filtered: bool,
    pub new_count: u32,
    pub learn_count: u32,
    pub review_count: u32,
    /// Estimated seconds to finish today's cards, from the average answer times of the last
    /// 30 days. `None` when there is no answer history or nothing is due (the UI shows
    /// nothing); the UI formats "< 1 min" / "about N min" (A-P05.05).
    pub estimated_secs: Option<u32>,
    /// Every card in the deck and its subtree, in any queue (suspended and buried included).
    pub total_cards: u32,
    pub children: Vec<DeckTreeNodeWithCounts>,
}

/// What the overview shows when there is nothing left to study (P05.05).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct CongratsInfo {
    /// Learning cards due later today.
    pub learn_remaining: u32,
    /// Seconds until the next learning card is due (0 = none).
    pub secs_until_next_learn: u32,
    pub review_remaining: bool,
    pub new_remaining: bool,
    pub have_sched_buried: bool,
    pub have_user_buried: bool,
    pub is_filtered_deck: bool,
    /// When the next study day begins.
    pub next_day_at: TimestampSecs,
}

impl Collection {
    /// The next `fetch_limit` cards of the current deck's session, building the queues if
    /// needed (ANALYSIS §9.5 order: learning now → main → learn-ahead).
    pub fn get_queued_cards(
        &mut self,
        fetch_limit: u32,
        intraday_learning_only: bool,
    ) -> Result<QueuedCards> {
        crate::stub!("P05.04", fetch_limit, intraday_learning_only)
    }

    /// Current counts without fetching cards.
    pub fn queue_counts(&mut self) -> Result<QueueCounts> {
        crate::stub!("P05.04")
    }

    /// Drops the cached queues (day rollover, settings change, undo, sync).
    pub fn clear_study_queues(&mut self) {
        self.state.card_queues = None;
    }

    /// Every deck with counts, honouring the limit tree (one pass; < 100 ms for 500 decks).
    pub fn deck_tree_with_counts(&mut self) -> Result<DeckTreeNodeWithCounts> {
        self.deck_tree_with_counts_inner()
    }

    /// Congrats-screen info for `deck_id`, or the current deck for `None`. Never changes the
    /// current deck.
    pub fn congrats_info(&mut self, deck_id: Option<DeckId>) -> Result<CongratsInfo> {
        self.congrats_info_inner(deck_id)
    }
}
