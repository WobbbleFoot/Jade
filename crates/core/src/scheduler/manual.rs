//! Manual scheduling: bury, suspend, set due date, forget, reposition, flags
//! (ANALYSIS §10, §17). All undoable; `u32` outputs are cards affected.
//!
//! Owner: scheduler (P03.08). Contract: master.

use serde::{Deserialize, Serialize};

use crate::cards::Flag;
use crate::collection::Collection;
use crate::error::Result;
use crate::ids::{CardId, DeckId, NoteId};
use crate::ops::OpOutput;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum BuryOrSuspendMode {
    /// Queue −2.
    BurySched,
    /// Queue −3.
    BuryUser,
    /// Queue −1.
    Suspend,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum UnburyDeckMode {
    All,
    SchedOnly,
    UserOnly,
}

/// "Forget" options.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ForgetOptions {
    /// Put cards back at their original new position when known.
    pub restore_position: bool,
    /// Reset reps and lapses.
    pub reset_counts: bool,
}

/// "Reposition new cards" options.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RepositionOptions {
    pub start: u32,
    pub step: u32,
    pub randomize: bool,
    pub shift_existing: bool,
}

impl Collection {
    /// Buries or suspends cards.
    pub fn bury_or_suspend_cards(
        &mut self,
        ids: &[CardId],
        mode: BuryOrSuspendMode,
    ) -> Result<OpOutput<u32>> {
        crate::stub!("P03.08", ids, mode)
    }

    /// Buries all cards of notes (queue −3).
    pub fn bury_notes(&mut self, ids: &[NoteId]) -> Result<OpOutput<u32>> {
        crate::stub!("P03.08", ids)
    }

    /// Unsuspends cards, restoring the queue from the type.
    pub fn unsuspend_cards(&mut self, ids: &[CardId]) -> Result<OpOutput<u32>> {
        crate::stub!("P03.08", ids)
    }

    /// Unburies cards of a deck and its children.
    pub fn unbury_deck(&mut self, deck_id: DeckId, mode: UnburyDeckMode) -> Result<OpOutput<u32>> {
        crate::stub!("P03.08", deck_id, mode)
    }

    /// Unburies everything if the day rolled over since `lastUnburied` (or it is > 7 days ahead).
    /// Returns true if anything ran. Called by the day-rollover task and before queue building.
    pub fn unbury_if_day_rolled_over(&mut self) -> Result<bool> {
        crate::stub!("P03.08")
    }

    /// Sets due dates: `"0"`, `"1-7"`, `"5!"` (`!` also sets the interval). Revlog Manual.
    pub fn set_due_date(&mut self, ids: &[CardId], days: &str) -> Result<OpOutput<u32>> {
        crate::stub!("P03.08", ids, days)
    }

    /// Resets cards to new.
    pub fn forget_cards(
        &mut self,
        ids: &[CardId],
        options: ForgetOptions,
    ) -> Result<OpOutput<u32>> {
        crate::stub!("P03.08", ids, options)
    }

    /// Repositions new cards.
    pub fn reposition_new_cards(
        &mut self,
        ids: &[CardId],
        options: RepositionOptions,
    ) -> Result<OpOutput<u32>> {
        crate::stub!("P03.08", ids, options)
    }

    /// Sets the flag colour.
    pub fn set_card_flag(&mut self, ids: &[CardId], flag: Flag) -> Result<OpOutput<u32>> {
        crate::stub!("P03.08", ids, flag)
    }
}
