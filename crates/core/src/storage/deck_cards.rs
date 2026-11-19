//! Interim card/note row helpers needed by deck removal (P01.04).
//!
//! P01.07 (typed `Card`/`Note` storage) should absorb these into `storage/card.rs` and
//! `storage/note.rs`. They work on raw rows through the row helpers, so undo (P01.10) still
//! sees every write.

use rusqlite::types::Value;

use super::rows::Table;
use super::{GraveKind, SqliteStorage};
use crate::error::Result;
use crate::ids::{CardId, DeckId, NoteId, Usn};
use crate::time::TimestampSecs;

/// Column indices in `cards` (see `Table::Cards.columns()`).
const CARD_NID: usize = 1;
const CARD_DID: usize = 2;
const CARD_MOD: usize = 4;
const CARD_USN: usize = 5;
const CARD_ODID: usize = 15;

/// Which deck column of a card to match or change.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum CardDeckColumn {
    /// `cards.did`: the deck the card is in now.
    Current,
    /// `cards.odid`: the home deck of a card borrowed by a filtered deck.
    Original,
}

impl CardDeckColumn {
    const fn index(self) -> usize {
        match self {
            Self::Current => CARD_DID,
            Self::Original => CARD_ODID,
        }
    }
}

impl SqliteStorage {
    /// Ids of cards whose `did` (or `odid`) is `deck`, in id order.
    pub(crate) fn card_ids_by_deck(
        &self,
        deck: DeckId,
        column: CardDeckColumn,
    ) -> Result<Vec<CardId>> {
        let sql = match column {
            CardDeckColumn::Current => "SELECT id FROM cards WHERE did = ?1 ORDER BY id",
            CardDeckColumn::Original => "SELECT id FROM cards WHERE odid = ?1 ORDER BY id",
        };
        let mut stmt = self.db().prepare_cached(sql)?;
        let ids = stmt
            .query_map([deck.0], |row| row.get(0).map(CardId))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(ids)
    }

    /// Points the card's `did` (or `odid`) at `deck`, marking it modified. False if missing.
    pub(crate) fn set_card_deck_column(
        &self,
        card: CardId,
        column: CardDeckColumn,
        deck: DeckId,
        mtime: TimestampSecs,
        usn: Usn,
    ) -> Result<bool> {
        let Some(mut row) = self.get_row(Table::Cards, &[Value::Integer(card.0)])? else {
            return Ok(false);
        };
        row[column.index()] = Value::Integer(deck.0);
        row[CARD_MOD] = Value::Integer(mtime.0);
        row[CARD_USN] = Value::Integer(i64::from(usn.0));
        self.put_row(Table::Cards, &row)?;
        Ok(true)
    }

    /// Deletes a card and writes its grave. Returns its note id (`None` if it did not exist).
    pub(crate) fn remove_card_with_grave(&self, card: CardId, usn: Usn) -> Result<Option<NoteId>> {
        let Some(row) = self.delete_row(Table::Cards, &[Value::Integer(card.0)])? else {
            return Ok(None);
        };
        self.add_grave(card.0, GraveKind::Card, usn)?;
        Ok(match row.get(CARD_NID) {
            Some(Value::Integer(nid)) => Some(NoteId(*nid)),
            _ => None,
        })
    }

    /// Deletes the note (with a grave) if no card refers to it any more. True if deleted.
    pub(crate) fn remove_note_if_orphaned(&self, note: NoteId, usn: Usn) -> Result<bool> {
        let has_cards: bool = self.db().query_row(
            "SELECT EXISTS (SELECT 1 FROM cards WHERE nid = ?1)",
            [note.0],
            |row| row.get(0),
        )?;
        if has_cards {
            return Ok(false);
        }
        if self
            .delete_row(Table::Notes, &[Value::Integer(note.0)])?
            .is_none()
        {
            return Ok(false);
        }
        self.add_grave(note.0, GraveKind::Note, usn)?;
        Ok(true)
    }
}
