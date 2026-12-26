//! The v3 study queue: limit tree, gathering, sorting, mixing, session, deck counts (ANALYSIS §9).
//!
//! Owner: queues-search (P05.01–P05.05). Contract: master. Internal types (`LimitTreeMap`,
//! `Intersperser`, gatherers) are the owner's to design.

pub(crate) mod builder;
pub(crate) mod counts;
mod day;
pub(crate) mod gather;
pub(crate) mod limits;
mod session;

pub(crate) use session::AnswerQueues;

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
    /// Whether `answer_card` accepts an answer to this card now: true for an intraday learning
    /// card wherever it is and for the head of the main queue, false for a main-queue card
    /// further down, which is refused with "not at top of queue" (Anki `pop_entry`,
    /// scheduler/queue/mod.rs:164-177; CCR-STUDY-ANSWERABLE). As of this fetch: once the cards
    /// before it are answered, a prefetched card is at the top and may be answered.
    pub answerable: bool,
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
#[derive(Debug, Clone, Default, PartialEq)]
pub struct CardQueues {
    /// Interday learning, reviews and new cards, mixed (ANALYSIS §9.4).
    pub(crate) main: std::collections::VecDeque<builder::MainQueueEntry>,
    /// Intraday learning sorted by `(reps == 0, due)`; shown when due or within learn-ahead.
    pub(crate) intraday_learning: std::collections::VecDeque<builder::LearningQueueEntry>,
    pub(crate) counts: QueueCounts,
    pub(crate) learn_ahead_secs: i64,
    /// The study day the queues were built for (rebuild when it changes).
    pub(crate) current_day: u32,
    pub(crate) build_time: TimestampSecs,
    pub(crate) selected_deck: DeckId,
    /// Preset/config modification stamp when built; a change rebuilds (session.rs).
    pub(crate) settings_stamp: (i64, i64),
    /// Answers committed since the queues last synced, in answer order (PERF-LEARN-QUEUE). The
    /// next call handles exactly these, as Anki's `update_queues_after_answering_card` does.
    ///
    /// Recorded after the answer's op commits (QUEUE-ANSWER-NOT-AT-TOP), with the answer time
    /// (Anki moves its learning cutoff to it, LEARN-QUEUE-PARITY) and whether it finished a
    /// preview (never requeued).
    pub(crate) answered: Vec<session::AnsweredCard>,
    /// Answered cards found missing by calls that rebuilt the queues instead of failing (the
    /// counts, the answer's top check), oldest first; each fetch of this session reports one,
    /// once (A-QUEUE-MISSING-CARD). Carried over to queues rebuilt for the same deck and scope;
    /// a rebuild for another, or an op that clears the queues, drops them (the rebuild reads
    /// storage, where the cards are gone, NOT-AT-TOP-FOLLOW, NOT-AT-TOP-FOLLOW-2).
    pub(crate) missing_answered: std::collections::VecDeque<crate::ids::CardId>,
    /// Anki's `current_learning_cutoff` (`scheduler/queue/mod.rs:37-40`): "now" for the intraday
    /// learning queue. Set at build, moved to the answer time by every answer, and to the clock
    /// when all counts are zero. Time passing alone does not move it.
    pub(crate) learning_cutoff: TimestampSecs,
    /// Scheduler-owned per-session data (e.g. the load balancer, P04.05).
    pub(crate) scheduler_slot: session::SchedulerSlot,
}

/// What a study session covers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum StudyScope {
    /// The current deck and its children (the default).
    CurrentDeck,
    /// The whole collection ("Study All", A-P11.01): every top-level deck with its own limits.
    Collection,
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
    /// Whether `next_day_at` falls on today's local calendar date or tomorrow's, at the UTC
    /// offset really in effect at each instant, so the word agrees with the time the UI shows
    /// (DAY-FROM-CORE, ANALYSIS §4).
    pub next_day_when: NextDayWhen,
}

/// The calendar day on which the next study day starts, relative to now (the completion
/// screen's "the next day starts today/tomorrow at …"). It is never more than 24 h away.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum NextDayWhen {
    Today,
    Tomorrow,
}

impl Collection {
    /// The next `fetch_limit` cards of the current deck's session, building the queues if
    /// needed (ANALYSIS §9.5 order: learning now → main → learn-ahead).
    /// `fetch_limit` is ignored when `intraday_learning_only` (all now and ahead entries are
    /// returned, no main entries; Anki `queue/mod.rs:97-102`).
    pub fn get_queued_cards(
        &mut self,
        fetch_limit: u32,
        intraday_learning_only: bool,
    ) -> Result<QueuedCards> {
        self.get_queued_cards_inner(StudyScope::CurrentDeck, fetch_limit, intraday_learning_only)
    }

    /// Current counts without fetching cards.
    pub fn queue_counts(&mut self) -> Result<QueueCounts> {
        self.queue_counts_inner(StudyScope::CurrentDeck)
    }

    /// Like `get_queued_cards` for a scope; `StudyScope::Collection` is "Study All" (P06.06).
    /// `fetch_limit` is ignored when `intraday_learning_only`, as there.
    pub fn get_queued_cards_in(
        &mut self,
        scope: StudyScope,
        fetch_limit: u32,
        intraday_learning_only: bool,
    ) -> Result<QueuedCards> {
        self.get_queued_cards_inner(scope, fetch_limit, intraday_learning_only)
    }

    /// Like `queue_counts` for a scope (P06.06).
    pub fn queue_counts_in(&mut self, scope: StudyScope) -> Result<QueueCounts> {
        self.queue_counts_inner(scope)
    }

    /// Drops the cached queues (day rollover, settings change, undo, sync).
    pub fn clear_study_queues(&mut self) {
        self.state.card_queues = None;
    }

    /// Every deck with counts, honouring the limit tree (one pass; < 100 ms for 500 decks).
    /// Cards buried on an earlier day are unburied first, so they count today (Anki
    /// `decks/tree.rs:264-267`; ANALYSIS §10).
    pub fn deck_tree_with_counts(&mut self) -> Result<DeckTreeNodeWithCounts> {
        self.unbury_if_day_rolled_over()?;
        self.deck_tree_with_counts_inner()
    }

    /// Congrats-screen info for `deck_id`, or the current deck for `None`. Never changes the
    /// current deck. Unburies on a new day like the tree, because the deck page reads both.
    pub fn congrats_info(&mut self, deck_id: Option<DeckId>) -> Result<CongratsInfo> {
        self.unbury_if_day_rolled_over()?;
        self.congrats_info_inner(deck_id)
    }
}
