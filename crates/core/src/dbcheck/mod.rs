//! Check Database and Empty Cards (ANALYSIS §21).
//!
//! Owner: core-storage (P12.07a). Contract: master.

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::Result;
use crate::ids::{CardId, NoteId};
use crate::ops::OpOutput;
use crate::progress::JobContext;

mod check;
mod empty;

/// What Check Database fixed (i18n keys + counts, shown as a list).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct CheckDatabaseOutput {
    /// `(i18n key, count)` for each kind of problem fixed.
    pub problems: Vec<(String, u32)>,
    /// `PRAGMA integrity_check` passed.
    pub integrity_ok: bool,
    /// The copy of the collection from before the check, when no normal backup could be made.
    pub raw_copy_path: Option<String>,
}

/// One note with cards whose question now renders empty.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct EmptyCardsNote {
    pub note_id: NoteId,
    pub card_ids: Vec<CardId>,
    /// Every card of the note would be removed.
    pub will_delete_note: bool,
}

impl Collection {
    /// Repairs invalid rows, rebuilds the tag registry, checks integrity, optimises. Makes no
    /// backup: the caller makes one first, or a [`Collection::keep_raw_copy`], and fills in
    /// [`CheckDatabaseOutput::raw_copy_path`].
    pub fn check_database(&mut self, job: &JobContext) -> Result<OpOutput<CheckDatabaseOutput>> {
        self.check_database_inner(job)
    }

    /// Cards whose template now renders an empty question (uses P02.05).
    pub fn empty_cards_report(&self) -> Result<Vec<EmptyCardsNote>> {
        self.empty_cards_report_inner()
    }

    /// Deletes the given empty cards (keeping at least one card per note unless the note goes).
    pub fn remove_empty_cards(&mut self, card_ids: &[CardId]) -> Result<OpOutput<u32>> {
        self.remove_empty_cards_inner(card_ids)
    }
}

#[cfg(test)]
mod tests;
