//! Conversions between storage rows (schema 18, `storage::Table` column order) and the wire rows
//! of `athena-sync-types` (SYNC_PROTOCOL §4.4). Pure functions; no SQL.

use athena_sync_types::{
    CardRow, ConfigRow, DeckConfigRow, DeckRow, NoteRow, NotetypeFieldRow, NotetypeTemplateRow,
    RevlogRow,
};
use rusqlite::types::Value;

use crate::error::{AppError, Result};
use crate::notes::FIELD_SEPARATOR;

pub(crate) type Row = Vec<Value>;

fn bad(table: &str, column: &str) -> AppError {
    AppError::db(format!("sync: {table}.{column} has an unexpected type"))
}

fn int(row: &Row, i: usize, table: &str, column: &str) -> Result<i64> {
    match row.get(i) {
        Some(Value::Integer(v)) => Ok(*v),
        _ => Err(bad(table, column)),
    }
}

fn narrow<T: TryFrom<i64>>(row: &Row, i: usize, table: &str, column: &str) -> Result<T> {
    T::try_from(int(row, i, table, column)?).map_err(|_| bad(table, column))
}

fn text(row: &Row, i: usize, table: &str, column: &str) -> Result<String> {
    match row.get(i) {
        Some(Value::Text(t)) => Ok(t.clone()),
        Some(Value::Blob(b)) => String::from_utf8(b.clone()).map_err(|_| bad(table, column)),
        Some(Value::Null) => Ok(String::new()),
        _ => Err(bad(table, column)),
    }
}

/// A JSON column; empty text reads as `null`.
fn json(row: &Row, i: usize, table: &str, column: &str) -> Result<serde_json::Value> {
    let t = text(row, i, table, column)?;
    if t.is_empty() {
        return Ok(serde_json::Value::Null);
    }
    serde_json::from_str(&t).map_err(|_| bad(table, column))
}

fn json_text(value: &serde_json::Value) -> Result<Value> {
    Ok(Value::Text(if value.is_null() {
        String::new()
    } else {
        serde_json::to_string(value)?
    }))
}

fn i(v: impl Into<i64>) -> Value {
    Value::Integer(v.into())
}

// cards: id nid did ord mod usn type queue due ivl factor reps lapses left odue odid flags data
pub(crate) fn card_from_row(r: &Row) -> Result<CardRow> {
    const T: &str = "cards";
    Ok(CardRow {
        id: int(r, 0, T, "id")?,
        note_id: int(r, 1, T, "nid")?,
        deck_id: int(r, 2, T, "did")?,
        template_idx: narrow(r, 3, T, "ord")?,
        mtime: int(r, 4, T, "mod")?,
        usn: narrow(r, 5, T, "usn")?,
        ctype: narrow(r, 6, T, "type")?,
        queue: narrow(r, 7, T, "queue")?,
        due: narrow(r, 8, T, "due")?,
        interval: narrow(r, 9, T, "ivl")?,
        ease_factor: narrow(r, 10, T, "factor")?,
        reps: narrow(r, 11, T, "reps")?,
        lapses: narrow(r, 12, T, "lapses")?,
        remaining_steps: narrow(r, 13, T, "left")?,
        original_due: narrow(r, 14, T, "odue")?,
        original_deck_id: int(r, 15, T, "odid")?,
        flags: narrow(r, 16, T, "flags")?,
        data: text(r, 17, T, "data")?,
    })
}

pub(crate) fn card_to_row(c: &CardRow) -> Row {
    vec![
        i(c.id),
        i(c.note_id),
        i(c.deck_id),
        i(c.template_idx),
        i(c.mtime),
        i(c.usn),
        i(c.ctype),
        i(c.queue),
        i(c.due),
        i(c.interval),
        i(c.ease_factor),
        i(c.reps),
        i(c.lapses),
        i(c.remaining_steps),
        i(c.original_due),
        i(c.original_deck_id),
        i(c.flags),
        Value::Text(c.data.clone()),
    ]
}

// notes: id guid mid mod usn tags flds sfld csum flags data
pub(crate) fn note_from_row(r: &Row) -> Result<NoteRow> {
    const T: &str = "notes";
    let tags = text(r, 5, T, "tags")?;
    let fields = text(r, 6, T, "flds")?;
    Ok(NoteRow {
        id: int(r, 0, T, "id")?,
        guid: text(r, 1, T, "guid")?,
        notetype_id: int(r, 2, T, "mid")?,
        mtime: int(r, 3, T, "mod")?,
        usn: narrow(r, 4, T, "usn")?,
        tags: tags.split_whitespace().map(str::to_owned).collect(),
        fields: fields.split(FIELD_SEPARATOR).map(str::to_owned).collect(),
    })
}

// revlog: id cid usn ease ivl lastIvl factor time type
pub(crate) fn revlog_from_row(r: &Row) -> Result<RevlogRow> {
    const T: &str = "revlog";
    Ok(RevlogRow {
        id: int(r, 0, T, "id")?,
        card_id: int(r, 1, T, "cid")?,
        usn: narrow(r, 2, T, "usn")?,
        button_chosen: narrow(r, 3, T, "ease")?,
        interval: narrow(r, 4, T, "ivl")?,
        last_interval: narrow(r, 5, T, "lastIvl")?,
        ease_factor: narrow(r, 6, T, "factor")?,
        taken_millis: narrow(r, 7, T, "time")?,
        kind: narrow(r, 8, T, "type")?,
    })
}

pub(crate) fn revlog_to_row(e: &RevlogRow) -> Row {
    vec![
        i(e.id),
        i(e.card_id),
        i(e.usn),
        i(e.button_chosen),
        i(e.interval),
        i(e.last_interval),
        i(e.ease_factor),
        i(e.taken_millis),
        i(e.kind),
    ]
}

// decks: id name mtime_secs usn common kind
pub(crate) fn deck_from_row(r: &Row) -> Result<DeckRow> {
    const T: &str = "decks";
    Ok(DeckRow {
        id: int(r, 0, T, "id")?,
        name: text(r, 1, T, "name")?,
        mtime: int(r, 2, T, "mtime_secs")?,
        usn: narrow(r, 3, T, "usn")?,
        common: json(r, 4, T, "common")?,
        kind: json(r, 5, T, "kind")?,
    })
}

pub(crate) fn deck_to_row(d: &DeckRow) -> Result<Row> {
    Ok(vec![
        i(d.id),
        Value::Text(d.name.clone()),
        i(d.mtime),
        i(d.usn),
        json_text(&d.common)?,
        json_text(&d.kind)?,
    ])
}

// deck_config: id name mtime_secs usn config
pub(crate) fn deck_config_from_row(r: &Row) -> Result<DeckConfigRow> {
    const T: &str = "deck_config";
    Ok(DeckConfigRow {
        id: int(r, 0, T, "id")?,
        name: text(r, 1, T, "name")?,
        mtime: int(r, 2, T, "mtime_secs")?,
        usn: narrow(r, 3, T, "usn")?,
        config: json(r, 4, T, "config")?,
    })
}

pub(crate) fn deck_config_to_row(d: &DeckConfigRow) -> Result<Row> {
    Ok(vec![
        i(d.id),
        Value::Text(d.name.clone()),
        i(d.mtime),
        i(d.usn),
        json_text(&d.config)?,
    ])
}

// config: KEY usn mtime_secs val
pub(crate) fn config_from_row(r: &Row) -> Result<ConfigRow> {
    const T: &str = "config";
    Ok(ConfigRow {
        key: text(r, 0, T, "KEY")?,
        usn: narrow(r, 1, T, "usn")?,
        mtime: int(r, 2, T, "mtime_secs")?,
        value: json(r, 3, T, "val")?,
    })
}

pub(crate) fn config_to_row(c: &ConfigRow) -> Result<Row> {
    Ok(vec![
        Value::Text(c.key.clone()),
        i(c.usn),
        i(c.mtime),
        json_text(&c.value)?,
    ])
}

// notetypes: id name mtime_secs usn config (fields/templates attached by the caller)
pub(crate) fn notetype_head_to_row(
    id: i64,
    name: &str,
    mtime: i64,
    usn: i32,
    config: &serde_json::Value,
) -> Result<Row> {
    Ok(vec![
        i(id),
        Value::Text(name.to_owned()),
        i(mtime),
        i(usn),
        json_text(config)?,
    ])
}

// fields: ntid ord name config
pub(crate) fn field_from_row(r: &Row) -> Result<NotetypeFieldRow> {
    const T: &str = "fields";
    Ok(NotetypeFieldRow {
        ord: narrow(r, 1, T, "ord")?,
        name: text(r, 2, T, "name")?,
        config: json(r, 3, T, "config")?,
    })
}

pub(crate) fn field_to_row(ntid: i64, f: &NotetypeFieldRow) -> Result<Row> {
    Ok(vec![
        i(ntid),
        i(f.ord),
        Value::Text(f.name.clone()),
        json_text(&f.config)?,
    ])
}

// templates: ntid ord name mtime_secs usn config
pub(crate) fn template_from_row(r: &Row) -> Result<NotetypeTemplateRow> {
    const T: &str = "templates";
    Ok(NotetypeTemplateRow {
        ord: narrow(r, 1, T, "ord")?,
        name: text(r, 2, T, "name")?,
        mtime: int(r, 3, T, "mtime_secs")?,
        usn: narrow(r, 4, T, "usn")?,
        config: json(r, 5, T, "config")?,
    })
}

pub(crate) fn template_to_row(ntid: i64, t: &NotetypeTemplateRow) -> Result<Row> {
    Ok(vec![
        i(ntid),
        i(t.ord),
        Value::Text(t.name.clone()),
        i(t.mtime),
        i(t.usn),
        json_text(&t.config)?,
    ])
}

/// Position of the `usn` column, for restamping raw rows.
pub(crate) fn set_usn(row: &mut Row, index: usize, usn: i32) {
    if let Some(slot) = row.get_mut(index) {
        *slot = Value::Integer(i64::from(usn));
    }
}
