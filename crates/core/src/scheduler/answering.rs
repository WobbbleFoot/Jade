//! Applying an answer (ANALYSIS §6.6 RULE).
//!
//! Owner: scheduler (P03.07). Contract: master.

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::Result;
use crate::ids::CardId;
use crate::ops::OpOutput;
use crate::scheduler::states::{CardState, Rating};
use crate::time::TimestampMillis;

/// An answer as chosen in the reviewer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct CardAnswer {
    pub card_id: CardId,
    /// Must still match the card (else `Conflict`).
    pub current_state: CardState,
    /// The chosen outcome from `SchedulingStates`.
    pub new_state: CardState,
    pub rating: Rating,
    pub answered_at: TimestampMillis,
    pub milliseconds_taken: u32,
    /// Custom scheduling data to persist in `cards.data.cd` (P14.02).
    pub custom_data: Option<String>,
}

impl Collection {
    /// Writes the card, appends revlog, updates deck counters, handles leeches and sibling
    /// burying; one undoable "Answer Card" op.
    pub fn answer_card(&mut self, answer: &CardAnswer) -> Result<OpOutput<()>> {
        crate::stub!("P03.07", answer)
    }
}
