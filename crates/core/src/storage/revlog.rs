//! Rows of the `revlog` table (ANALYSIS §3.4). Append-only answer history.
//!
//! `type` holds the exact `RevlogReviewKind` integer. Like Anki's `row_to_revlog_entry`, an
//! unreadable `time` or `type` falls back to the default (0 / Learning) instead of failing the
//! whole history; other out-of-range values are a `Db` error. All writes go through the row
//! helpers (undo, P01.10).

use rusqlite::OptionalExtension;
use rusqlite::types::Value;

use super::SqliteStorage;
use super::rows::{Row, Table};
use crate::error::{AppError, Result};
use crate::ids::{CardId, RevlogId, Usn};
use crate::revlog::{RevlogEntry, RevlogReviewKind};
use crate::time::TimestampSecs;

const SELECT_REVLOG: &str =
    "SELECT id, cid, usn, ease, ivl, lastIvl, factor, time, type FROM revlog";

impl SqliteStorage {
    /// True if a revlog row with this id exists (id generation).
    pub(crate) fn revlog_exists(&self, id: i64) -> Result<bool> {
        Ok(self
            .get_row(Table::Revlog, &[Value::Integer(id)])?
            .is_some())
    }

    /// The largest revlog id, `None` on an empty table (Anki add.sql `SELECT max(id)`).
    pub(crate) fn revlog_max_id(&self) -> Result<Option<i64>> {
        Ok(self
            .db()
            .query_row("SELECT max(id) FROM revlog", [], |row| row.get(0))?)
    }

    /// Writes `entry` exactly as given (insert, or overwrite a row with the same id).
    pub(crate) fn put_revlog(&self, entry: &RevlogEntry) -> Result<()> {
        self.put_row(Table::Revlog, &revlog_to_row(entry))?;
        Ok(())
    }

    /// The revlog row `id`, if present. Mirrors anki-ref rslib/src/storage/revlog/mod.rs:89,
    /// which serves only Anki's sync; our sync differs, so it is test-only here.
    #[cfg(test)]
    pub(crate) fn get_revlog_entry(&self, id: RevlogId) -> Result<Option<RevlogEntry>> {
        self.get_row(Table::Revlog, &[Value::Integer(id.0)])?
            .map(revlog_from_row)
            .transpose()
    }

    /// The ids of a card's revlog rows.
    pub(crate) fn revlog_ids_for_card(&self, card: CardId) -> Result<Vec<i64>> {
        let mut stmt = self
            .db()
            .prepare_cached("SELECT id FROM revlog WHERE cid = ?1")?;
        let ids = stmt
            .query_map([card.0], |row| row.get::<_, i64>(0))?
            .collect::<rusqlite::Result<Vec<i64>>>()?;
        Ok(ids)
    }

    /// A card's revlog rows, oldest (smallest id) first.
    pub(crate) fn get_revlog_for_card(&self, card: CardId) -> Result<Vec<RevlogEntry>> {
        let mut stmt = self
            .db()
            .prepare_cached(&format!("{SELECT_REVLOG} WHERE cid = ?1 ORDER BY id"))?;
        let rows = stmt
            .query_map([card.0], |row| {
                (0..Table::Revlog.columns().len())
                    .map(|i| row.get::<_, Value>(i))
                    .collect::<rusqlite::Result<Row>>()
            })?
            .collect::<rusqlite::Result<Vec<Row>>>()?;
        rows.into_iter().map(revlog_from_row).collect()
    }

    /// When the card was last really answered: a button, and not cram, i.e. a filtered deck
    /// answer that didn't reschedule (Anki time_of_last_review.sql). Manual and Rescheduled rows
    /// have no button; one that has is malformed and doesn't count, as in `reviews_for_fsrs`.
    pub(crate) fn time_of_last_review(&self, card: CardId) -> Result<Option<TimestampSecs>> {
        Ok(self
            .db()
            .prepare_cached(
                "SELECT id / 1000 FROM revlog WHERE cid = ?1 AND ease BETWEEN 1 AND 4 \
                 AND type NOT IN (4, 5) AND (type != 3 OR factor != 0) ORDER BY id DESC LIMIT 1",
            )?
            .query_row([card.0], |row| row.get(0))
            .optional()?
            .map(TimestampSecs))
    }
}

/// The integer stored in `revlog.type`.
pub(crate) const fn revlog_kind_to_i64(kind: RevlogReviewKind) -> i64 {
    kind as i64
}

/// The `RevlogReviewKind` for a stored `revlog.type` value.
pub(crate) fn revlog_kind_from_i64(value: i64) -> Option<RevlogReviewKind> {
    Some(match value {
        0 => RevlogReviewKind::Learning,
        1 => RevlogReviewKind::Review,
        2 => RevlogReviewKind::Relearning,
        3 => RevlogReviewKind::Filtered,
        4 => RevlogReviewKind::Manual,
        5 => RevlogReviewKind::Rescheduled,
        _ => return None,
    })
}

fn revlog_to_row(entry: &RevlogEntry) -> Row {
    vec![
        Value::Integer(entry.id.0),
        Value::Integer(entry.card_id.0),
        Value::Integer(i64::from(entry.usn.0)),
        Value::Integer(i64::from(entry.button_chosen)),
        Value::Integer(i64::from(entry.interval)),
        Value::Integer(i64::from(entry.last_interval)),
        Value::Integer(i64::from(entry.ease_factor)),
        Value::Integer(i64::from(entry.taken_millis)),
        Value::Integer(revlog_kind_to_i64(entry.review_kind)),
    ]
}

fn revlog_from_row(row: Row) -> Result<RevlogEntry> {
    let mut values = row.into_iter();
    let mut next = || values.next().unwrap_or(Value::Null);
    let id = int(next(), 0, "id")?;
    let mut column = |name: &str| int(next(), id, name);
    let card_id = CardId(column("cid")?);
    let usn = Usn(narrow(column("usn")?, id, "usn")?);
    let button_chosen = narrow(column("ease")?, id, "ease")?;
    let interval = narrow(column("ivl")?, id, "ivl")?;
    let last_interval = narrow(column("lastIvl")?, id, "lastIvl")?;
    let ease_factor = narrow(column("factor")?, id, "factor")?;
    // Anki: `row.get(7).unwrap_or_default()` / `row.get(8).unwrap_or_default()`.
    let taken_millis = match next() {
        Value::Integer(v) => u32::try_from(v).unwrap_or_default(),
        _ => 0,
    };
    let review_kind = match next() {
        Value::Integer(v) => revlog_kind_from_i64(v).unwrap_or_default(),
        _ => RevlogReviewKind::default(),
    };
    Ok(RevlogEntry {
        id: RevlogId(id),
        card_id,
        usn,
        button_chosen,
        interval,
        last_interval,
        ease_factor,
        taken_millis,
        review_kind,
    })
}

fn int(value: Value, id: i64, column: &str) -> Result<i64> {
    match value {
        Value::Integer(v) => Ok(v),
        other => Err(AppError::db(format!(
            "revlog {id}: {column} is not an integer: {other:?}"
        ))),
    }
}

fn narrow<T: TryFrom<i64>>(value: i64, id: i64, column: &str) -> Result<T> {
    T::try_from(value)
        .map_err(|_| AppError::db(format!("revlog {id}: {column} out of range: {value}")))
}
