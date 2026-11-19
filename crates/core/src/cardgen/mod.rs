//! Card generation (ANALYSIS §11.5 RULE). Additive only; Empty Cards is separate (P12.07a).
//!
//! Owner: templates (P02.05). Contract: master.

use crate::collection::Collection;
use crate::error::Result;
use crate::ids::DeckId;
use crate::notes::Note;
use crate::notetype::Notetype;

/// A card that should exist for a note.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CardToGenerate {
    /// 0-based template index (cloze: number − 1).
    pub ord: u16,
    /// Template deck override, if any.
    pub target_deck_id: Option<DeckId>,
}

impl Collection {
    /// Cards `note` needs under `notetype` (normal: front renders non-empty; cloze: per number).
    pub fn cards_required(&self, notetype: &Notetype, note: &Note) -> Result<Vec<CardToGenerate>> {
        crate::stub!("P02.05", notetype, note)
    }

    /// Creates missing cards for a saved note into `deck_id` (overrides win; filtered → Default);
    /// new-card due from `nextPos` or random per preset. Returns cards added. Call in `transact`.
    pub fn generate_cards_for_note(&mut self, note: &Note, deck_id: DeckId) -> Result<u32> {
        crate::stub!("P02.05", note, deck_id)
    }
}
