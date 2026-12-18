//! Rows of the `cards` table (ANALYSIS §3.3).
//!
//! `type`/`queue` hold the exact `CardType`/`CardQueue` integers; `data` is the `CardData` JSON
//! (`""` when nothing is set). All writes go through the row helpers (undo, P01.10).

use rusqlite::types::Value;

use super::rows::{Row, Table};
use super::{GraveKind, SqliteStorage};
use crate::cards::{Card, CardData, CardQueue, CardType};
use crate::error::{AppError, Result};
use crate::ids::{CardId, DeckId, NoteId, Usn};
use crate::time::TimestampSecs;

const SELECT_CARDS: &str = "SELECT id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, \
                            reps, lapses, left, odue, odid, flags, data FROM cards";

/// Column indices in `cards` (see `Table::Cards.columns()`).
const CARD_NID: usize = 1;

/// Which deck column of a card to match or change.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum CardDeckColumn {
    /// `cards.did`: the deck the card is in now.
    Current,
    /// `cards.odid`: the home deck of a card borrowed by a filtered deck.
    Original,
}

impl SqliteStorage {
    /// The card `id`, if present.
    pub(crate) fn get_card(&self, id: CardId) -> Result<Option<Card>> {
        self.get_row(Table::Cards, &[Value::Integer(id.0)])?
            .map(card_from_row)
            .transpose()
    }

    /// Cards of `note`, ordered by template index (then id).
    pub(crate) fn get_cards_of_note(&self, note: NoteId) -> Result<Vec<Card>> {
        let mut stmt = self
            .db()
            .prepare_cached(&format!("{SELECT_CARDS} WHERE nid = ?1 ORDER BY ord, id"))?;
        let rows = stmt
            .query_map([note.0], |row| {
                (0..Table::Cards.columns().len())
                    .map(|i| row.get::<_, Value>(i))
                    .collect::<rusqlite::Result<Row>>()
            })?
            .collect::<rusqlite::Result<Vec<Row>>>()?;
        rows.into_iter().map(card_from_row).collect()
    }

    /// Ids of the cards of `note`, ordered by template index (then id).
    pub(crate) fn card_ids_of_note(&self, note: NoteId) -> Result<Vec<CardId>> {
        let mut stmt = self
            .db()
            .prepare_cached("SELECT id FROM cards WHERE nid = ?1 ORDER BY ord, id")?;
        let ids = stmt
            .query_map([note.0], |row| row.get(0).map(CardId))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(ids)
    }

    /// Ids of the cards of `notes`, note by note in the given order, each note's cards by id.
    ///
    /// As Anki's `card_ids_of_notes` (rslib/src/storage/card/mod.rs:516-526): repeats are kept
    /// and unknown notes give nothing.
    pub(crate) fn card_ids_of_notes(&self, notes: &[NoteId]) -> Result<Vec<CardId>> {
        let mut stmt = self
            .db()
            .prepare_cached("SELECT id FROM cards WHERE nid = ?1 ORDER BY id")?;
        let mut ids = Vec::new();
        for note in notes {
            let rows = stmt.query_map([note.0], |row| row.get(0).map(CardId))?;
            for id in rows {
                ids.push(id?);
            }
        }
        Ok(ids)
    }

    /// True if a card with this id exists (id generation).
    pub(crate) fn card_exists(&self, id: i64) -> Result<bool> {
        Ok(self.get_row(Table::Cards, &[Value::Integer(id)])?.is_some())
    }

    /// Inserts or updates `card` exactly as given.
    pub(crate) fn put_card(&self, card: &Card) -> Result<()> {
        self.put_row(Table::Cards, &card_to_row(card))?;
        Ok(())
    }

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
        let Some(mut card) = self.get_card(card)? else {
            return Ok(false);
        };
        match column {
            CardDeckColumn::Current => card.deck_id = deck,
            CardDeckColumn::Original => card.original_deck_id = deck,
        }
        card.mtime = mtime;
        card.usn = usn;
        self.put_card(&card)?;
        Ok(true)
    }

    /// Deletes a card, its revlog rows and writes its grave. Returns its note id (`None` if it
    /// did not exist).
    ///
    /// Jade departs from Anki here (owner, 2026-11-29): a card's statistics live and die with
    /// the card. The revlog rows go through `delete_row`, so they are recorded and one undo brings
    /// them back. Revlog has no graves: sync inserts revlog by id and never deletes it.
    pub(crate) fn remove_card_with_grave(&self, card: CardId, usn: Usn) -> Result<Option<NoteId>> {
        let Some(row) = self.delete_row(Table::Cards, &[Value::Integer(card.0)])? else {
            return Ok(None);
        };
        for id in self.revlog_ids_for_card(card)? {
            self.delete_row(Table::Revlog, &[Value::Integer(id)])?;
        }
        self.add_grave(card.0, GraveKind::Card, usn)?;
        Ok(match row.get(CARD_NID) {
            Some(Value::Integer(nid)) => Some(NoteId(*nid)),
            _ => None,
        })
    }
}

/// The integer stored in `cards.type`.
pub(crate) const fn card_type_to_i64(ctype: CardType) -> i64 {
    ctype as i64
}

/// The `CardType` for a stored `cards.type` value.
pub(crate) fn card_type_from_i64(value: i64) -> Option<CardType> {
    Some(match value {
        0 => CardType::New,
        1 => CardType::Learn,
        2 => CardType::Review,
        3 => CardType::Relearn,
        _ => return None,
    })
}

/// The integer stored in `cards.queue`.
pub(crate) const fn card_queue_to_i64(queue: CardQueue) -> i64 {
    queue as i64
}

/// The `CardQueue` for a stored `cards.queue` value.
pub(crate) fn card_queue_from_i64(value: i64) -> Option<CardQueue> {
    Some(match value {
        0 => CardQueue::New,
        1 => CardQueue::Learn,
        2 => CardQueue::Review,
        3 => CardQueue::DayLearn,
        4 => CardQueue::PreviewRepeat,
        -1 => CardQueue::Suspended,
        -2 => CardQueue::SchedBuried,
        -3 => CardQueue::UserBuried,
        _ => return None,
    })
}

fn card_to_row(card: &Card) -> Row {
    vec![
        Value::Integer(card.id.0),
        Value::Integer(card.note_id.0),
        Value::Integer(card.deck_id.0),
        Value::Integer(i64::from(card.template_idx)),
        Value::Integer(card.mtime.0),
        Value::Integer(i64::from(card.usn.0)),
        Value::Integer(card_type_to_i64(card.ctype)),
        Value::Integer(card_queue_to_i64(card.queue)),
        Value::Integer(i64::from(card.due)),
        Value::Integer(i64::from(card.interval)),
        Value::Integer(i64::from(card.ease_factor)),
        Value::Integer(i64::from(card.reps)),
        Value::Integer(i64::from(card.lapses)),
        Value::Integer(i64::from(card.remaining_steps)),
        Value::Integer(i64::from(card.original_due)),
        Value::Integer(card.original_deck_id.0),
        Value::Integer(i64::from(card.flags)),
        Value::Text(card.data.to_json()),
    ]
}

fn card_from_row(row: Row) -> Result<Card> {
    let mut values = row.into_iter();
    let mut next = || values.next().unwrap_or(Value::Null);
    let id = int(next(), 0, "id")?;
    let mut column = |name: &str| int(next(), id, name);
    let note_id = NoteId(column("nid")?);
    let deck_id = DeckId(column("did")?);
    let template_idx = narrow(column("ord")?, id, "ord")?;
    let mtime = TimestampSecs(column("mod")?);
    let usn = Usn(narrow(column("usn")?, id, "usn")?);
    let ctype = column("type")?;
    let ctype = card_type_from_i64(ctype)
        .ok_or_else(|| AppError::db(format!("card {id}: invalid type {ctype}")))?;
    let queue = column("queue")?;
    let queue = card_queue_from_i64(queue)
        .ok_or_else(|| AppError::db(format!("card {id}: invalid queue {queue}")))?;
    let due = narrow(column("due")?, id, "due")?;
    let interval = narrow(column("ivl")?, id, "ivl")?;
    let ease_factor = narrow(column("factor")?, id, "factor")?;
    let reps = narrow(column("reps")?, id, "reps")?;
    let lapses = narrow(column("lapses")?, id, "lapses")?;
    let remaining_steps = narrow(column("left")?, id, "left")?;
    let original_due = narrow(column("odue")?, id, "odue")?;
    let original_deck_id = DeckId(column("odid")?);
    let flags = narrow(column("flags")?, id, "flags")?;
    let data = match next() {
        Value::Text(text) => CardData::from_json(&text),
        Value::Blob(bytes) => CardData::from_json(&String::from_utf8_lossy(&bytes)),
        _ => CardData::default(),
    };
    Ok(Card {
        id: CardId(id),
        note_id,
        deck_id,
        template_idx,
        mtime,
        usn,
        ctype,
        queue,
        due,
        interval,
        ease_factor,
        reps,
        lapses,
        remaining_steps,
        original_due,
        original_deck_id,
        flags,
        data,
    })
}

fn int(value: Value, id: i64, column: &str) -> Result<i64> {
    match value {
        Value::Integer(v) => Ok(v),
        other => Err(AppError::db(format!(
            "card {id}: {column} is not an integer: {other:?}"
        ))),
    }
}

fn narrow<T: TryFrom<i64>>(value: i64, id: i64, column: &str) -> Result<T> {
    T::try_from(value)
        .map_err(|_| AppError::db(format!("card {id}: {column} out of range: {value}")))
}
