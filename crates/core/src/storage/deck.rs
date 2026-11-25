//! Rows of the `decks` table (`id, name, mtime_secs, usn, common, kind`; ANALYSIS §3.7).
//!
//! `name` is the native form (components joined by `\x1f`, compared with `unicase`); `common`
//! and `kind` are JSON text (ADR-0002). All writes go through the row helpers (undo, P01.10).

use rusqlite::types::Value;

use super::SqliteStorage;
use super::rows::{Row, Table};
use crate::decks::{Deck, DeckCommon, DeckKind, NativeDeckName};
use crate::error::{AppError, Result};
use crate::ids::{DeckConfigId, DeckId, Usn};
use crate::time::TimestampSecs;

const SELECT_DECKS: &str = "SELECT id, name, mtime_secs, usn, common, kind FROM decks";

impl SqliteStorage {
    /// The deck `id` with its native name, if present.
    pub(crate) fn get_deck(&self, id: DeckId) -> Result<Option<(NativeDeckName, Deck)>> {
        self.get_row(Table::Decks, &[Value::Integer(id.0)])?
            .map(deck_from_row)
            .transpose()
    }

    /// The id of the deck whose native name equals `name` (unicase).
    pub(crate) fn get_deck_id(&self, name: &NativeDeckName) -> Result<Option<DeckId>> {
        let mut stmt = self
            .db()
            .prepare_cached("SELECT id FROM decks WHERE name = ?1")?;
        let mut rows = stmt.query([name.0.as_str()])?;
        Ok(match rows.next()? {
            Some(row) => Some(DeckId(row.get(0)?)),
            None => None,
        })
    }

    /// Every deck, ordered by native name (unicase), which is also tree order.
    pub(crate) fn get_all_decks(&self) -> Result<Vec<(NativeDeckName, Deck)>> {
        self.query_decks(&format!("{SELECT_DECKS} ORDER BY name"), &[])
    }

    /// All descendants of the deck named `parent`, ordered by name (unicase).
    ///
    /// Like Anki, a range query: descendants sort between `parent\x1f` and `parent\x20`.
    pub(crate) fn child_decks(
        &self,
        parent: &NativeDeckName,
    ) -> Result<Vec<(NativeDeckName, Deck)>> {
        let lower = format!("{}\x1f", parent.0);
        let upper = format!("{}\x20", parent.0);
        self.query_decks(
            &format!("{SELECT_DECKS} WHERE name > ?1 AND name < ?2 ORDER BY name"),
            &[Value::Text(lower), Value::Text(upper)],
        )
    }

    /// True if a deck with this id exists (id generation).
    pub(crate) fn deck_exists(&self, id: i64) -> Result<bool> {
        Ok(self.get_row(Table::Decks, &[Value::Integer(id)])?.is_some())
    }

    /// Inserts or updates `deck`, stored under the native `name` (`deck.name` is ignored, so
    /// human-form round trips can never alter a stored name).
    pub(crate) fn put_deck(&self, name: &NativeDeckName, deck: &Deck) -> Result<()> {
        let row: Row = vec![
            Value::Integer(deck.id.0),
            Value::Text(name.0.clone()),
            Value::Integer(deck.mtime.0),
            Value::Integer(i64::from(deck.usn.0)),
            Value::Text(serde_json::to_string(&deck.common)?),
            Value::Text(serde_json::to_string(&deck.kind)?),
        ];
        self.put_row(Table::Decks, &row)?;
        Ok(())
    }

    /// True if the options preset `id` exists (a normal deck's `config_id` must point at one).
    pub(crate) fn deck_config_exists(&self, id: DeckConfigId) -> Result<bool> {
        Ok(self
            .get_row(Table::DeckConfig, &[Value::Integer(id.0)])?
            .is_some())
    }

    /// Deletes the deck row. Returns true if it existed. Graves are the caller's job.
    pub(crate) fn remove_deck(&self, id: DeckId) -> Result<bool> {
        Ok(self
            .delete_row(Table::Decks, &[Value::Integer(id.0)])?
            .is_some())
    }

    fn query_decks(&self, sql: &str, params: &[Value]) -> Result<Vec<(NativeDeckName, Deck)>> {
        let mut stmt = self.db().prepare_cached(sql)?;
        let rows = stmt
            .query_map(rusqlite::params_from_iter(params), |row| {
                (0..Table::Decks.columns().len())
                    .map(|i| row.get::<_, Value>(i))
                    .collect::<rusqlite::Result<Row>>()
            })?
            .collect::<rusqlite::Result<Vec<Row>>>()?;
        rows.into_iter().map(deck_from_row).collect()
    }
}

fn deck_from_row(row: Row) -> Result<(NativeDeckName, Deck)> {
    let mut values = row.into_iter();
    let mut next = || values.next().unwrap_or(Value::Null);
    let id = int(next(), "id")?;
    let name = NativeDeckName(text(next(), id, "name")?);
    let mtime = int(next(), "mtime_secs")?;
    let usn = int(next(), "usn")?;
    let common: DeckCommon = json(next(), id, "common")?;
    let kind: DeckKind = json(next(), id, "kind")?;
    let usn = i32::try_from(usn).map_err(|_| AppError::db(format!("deck {id}: bad usn {usn}")))?;
    let deck = Deck {
        id: DeckId(id),
        name: name.human_name(),
        mtime: TimestampSecs(mtime),
        usn: Usn(usn),
        common,
        kind,
    };
    Ok((name, deck))
}

fn int(value: Value, column: &str) -> Result<i64> {
    match value {
        Value::Integer(v) => Ok(v),
        other => Err(AppError::db(format!(
            "decks.{column} is not an integer: {other:?}"
        ))),
    }
}

/// Text or (Anki-style) UTF-8 blob.
fn text(value: Value, id: i64, column: &str) -> Result<String> {
    match value {
        Value::Text(text) => Ok(text),
        Value::Blob(bytes) => String::from_utf8(bytes)
            .map_err(|_| AppError::db(format!("deck {id}: {column} is not UTF-8"))),
        _ => Err(AppError::db(format!("deck {id}: {column} is not text"))),
    }
}

fn json<T: serde::de::DeserializeOwned>(value: Value, id: i64, column: &str) -> Result<T> {
    let raw = text(value, id, column)?;
    serde_json::from_str(&raw)
        .map_err(|err| AppError::db(format!("deck {id}: invalid {column} JSON: {err}")))
}
