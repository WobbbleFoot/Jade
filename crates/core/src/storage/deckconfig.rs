//! Rows of the `deck_config` table (`id, name, mtime_secs, usn, config`; ANALYSIS §3.6).
//!
//! `config` is the preset's `DeckConfigInner` as JSON text (ADR-0002; Anki stores protobuf).
//! Reading is tolerant: keys missing from the stored JSON take their §3.6 default, so presets
//! written before a field existed still load, and numbers out of range read as their default, as
//! in Anki. The row keeps what it holds until the preset is saved. All writes go through the row helpers (undo, P01.10).

use rusqlite::types::Value;

use super::SqliteStorage;
use super::rows::{Row, Table};
use crate::deckconfig::{DeckConfig, DeckConfigInner};
use crate::error::{AppError, Result};
use crate::ids::{DeckConfigId, Usn};
use crate::time::TimestampSecs;

impl SqliteStorage {
    /// The preset `id`, if present.
    pub(crate) fn get_deck_config(&self, id: DeckConfigId) -> Result<Option<DeckConfig>> {
        self.get_row(Table::DeckConfig, &[Value::Integer(id.0)])?
            .map(deck_config_from_row)
            .transpose()
    }

    /// Every preset, ordered by name (unicase) then id.
    pub(crate) fn get_all_deck_configs(&self) -> Result<Vec<DeckConfig>> {
        let mut stmt = self.db().prepare_cached(
            "SELECT id, name, mtime_secs, usn, config FROM deck_config ORDER BY name, id",
        )?;
        let rows = stmt
            .query_map([], |row| {
                (0..Table::DeckConfig.columns().len())
                    .map(|i| row.get::<_, Value>(i))
                    .collect::<rusqlite::Result<Row>>()
            })?
            .collect::<rusqlite::Result<Vec<Row>>>()?;
        rows.into_iter().map(deck_config_from_row).collect()
    }

    /// Inserts or updates `config` exactly as given (callers set `mtime`/`usn`).
    pub(crate) fn put_deck_config(&self, config: &DeckConfig) -> Result<()> {
        let row: Row = vec![
            Value::Integer(config.id.0),
            Value::Text(config.name.clone()),
            Value::Integer(config.mtime.0),
            Value::Integer(i64::from(config.usn.0)),
            Value::Text(serde_json::to_string(&config.inner)?),
        ];
        self.put_row(Table::DeckConfig, &row)?;
        Ok(())
    }

    /// Deletes the preset row. Returns true if it existed.
    pub(crate) fn remove_deck_config(&self, id: DeckConfigId) -> Result<bool> {
        Ok(self
            .delete_row(Table::DeckConfig, &[Value::Integer(id.0)])?
            .is_some())
    }
}

fn deck_config_from_row(row: Row) -> Result<DeckConfig> {
    let mut values = row.into_iter();
    let mut next = || values.next().unwrap_or(Value::Null);
    let id = int(next(), "id")?;
    let name = text(next(), id, "name")?;
    let mtime = int(next(), "mtime_secs")?;
    let usn = int(next(), "usn")?;
    let usn =
        i32::try_from(usn).map_err(|_| AppError::db(format!("preset {id}: bad usn {usn}")))?;
    let mut inner = parse_inner(&text(next(), id, "config")?)
        .map_err(|err| AppError::db(format!("preset {id}: invalid config JSON: {err}")))?;
    inner.ensure_values_valid();
    Ok(DeckConfig {
        id: DeckConfigId(id),
        name,
        mtime: TimestampSecs(mtime),
        usn: Usn(usn),
        inner,
    })
}

/// Parses stored preset JSON, filling missing keys from the defaults (forward compatibility).
/// A present key with the wrong type is still an error: silently resetting it could change
/// scheduling without the user noticing (Check Database repairs it, P12.07a).
fn parse_inner(raw: &str) -> serde_json::Result<DeckConfigInner> {
    let stored: serde_json::Value = serde_json::from_str(raw)?;
    let mut merged = serde_json::to_value(DeckConfigInner::default())?;
    if let (Some(base), serde_json::Value::Object(stored)) = (merged.as_object_mut(), stored) {
        base.extend(stored);
    } else {
        return Err(serde::de::Error::custom(
            "preset config is not a JSON object",
        ));
    }
    serde_json::from_value(merged)
}

fn int(value: Value, column: &str) -> Result<i64> {
    match value {
        Value::Integer(v) => Ok(v),
        other => Err(AppError::db(format!(
            "deck_config.{column} is not an integer: {other:?}"
        ))),
    }
}

/// Text or (Anki-style) UTF-8 blob.
fn text(value: Value, id: i64, column: &str) -> Result<String> {
    match value {
        Value::Text(text) => Ok(text),
        Value::Blob(bytes) => String::from_utf8(bytes)
            .map_err(|_| AppError::db(format!("preset {id}: {column} is not UTF-8"))),
        _ => Err(AppError::db(format!("preset {id}: {column} is not text"))),
    }
}
