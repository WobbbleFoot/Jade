//! Empty Cards (ANALYSIS §21, §11.5): cards whose question no longer renders.
//!
//! A card is empty when card generation (P02.05 `CardGenContext::cards_required`) would not
//! create its ord for the note today. Removing them goes through `remove_cards`, so a note
//! loses all its cards only when every one of them is empty, and then the note goes too.

use std::collections::HashSet;

use super::EmptyCardsNote;
use crate::cardgen::CardGenContext;
use crate::collection::Collection;
use crate::error::Result;
use crate::ids::{CardId, NoteId, NotetypeId};
use crate::ops::{Op, OpOutput};

impl Collection {
    /// Body of [`Collection::empty_cards_report`].
    pub(crate) fn empty_cards_report_inner(&self) -> Result<Vec<EmptyCardsNote>> {
        let mut out = Vec::new();
        let notetypes: Vec<i64> = {
            let mut stmt = self
                .storage
                .db()
                .prepare("SELECT id FROM notetypes ORDER BY id")?;
            stmt.query_map([], |row| row.get(0))?
                .collect::<rusqlite::Result<_>>()?
        };
        for ntid in notetypes {
            let Some(notetype) = self.storage.get_notetype(NotetypeId(ntid))? else {
                continue;
            };
            let ctx = CardGenContext::new(&notetype);
            let notes: Vec<i64> = {
                let mut stmt = self
                    .storage
                    .db()
                    .prepare("SELECT id FROM notes WHERE mid = ?1 ORDER BY id")?;
                stmt.query_map([ntid], |row| row.get(0))?
                    .collect::<rusqlite::Result<_>>()?
            };
            for nid in notes {
                let Some(note) = self.storage.get_note(NoteId(nid))? else {
                    continue;
                };
                let required: HashSet<u16> =
                    ctx.cards_required(&note).iter().map(|c| c.ord).collect();
                let cards = self.storage.get_cards_of_note(note.id)?;
                let empty: Vec<CardId> = cards
                    .iter()
                    .filter(|card| !required.contains(&card.template_idx))
                    .map(|card| card.id)
                    .collect();
                if !empty.is_empty() {
                    out.push(EmptyCardsNote {
                        note_id: note.id,
                        will_delete_note: empty.len() == cards.len(),
                        card_ids: empty,
                    });
                }
            }
        }
        Ok(out)
    }

    /// Body of [`Collection::remove_empty_cards`]: only ids that are empty right now are
    /// removed (stale or non-empty ids are ignored), so a note keeps every card that still
    /// renders and is deleted only when all of its cards were empty.
    pub(crate) fn remove_empty_cards_inner(
        &mut self,
        card_ids: &[CardId],
    ) -> Result<OpOutput<u32>> {
        let requested: HashSet<CardId> = card_ids.iter().copied().collect();
        self.transact(Op::EmptyCards, |col| {
            let to_remove: Vec<CardId> = col
                .empty_cards_report_inner()?
                .into_iter()
                .flat_map(|note| note.card_ids)
                .filter(|id| requested.contains(id))
                .collect();
            col.remove_cards(&to_remove)?;
            Ok(u32::try_from(to_remove.len()).unwrap_or(u32::MAX))
        })
    }
}
