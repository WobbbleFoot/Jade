//! Rows of the `notetypes`, `fields` and `templates` tables (ANALYSIS §3.1, §11.1–11.3).
//!
//! A [`Notetype`] is stored as one `notetypes` row (`id, name, mtime_secs, usn, config`) plus one
//! `fields` row (`ntid, ord, name, config`) per field and one `templates` row (`ntid, ord, name,
//! mtime_secs, usn, config`) per template. Every `config` column is camelCase JSON text
//! (ADR-0002; Anki stores protobuf). Reading is tolerant: keys missing from stored JSON take
//! their default. All writes go through the row helpers (undo, P01.10), and unchanged rows are
//! not rewritten.
//!
//! The second half of this file is the save normalization the `Collection` storage helpers
//! (`add_notetype_inner` / `update_notetype_inner`) apply before writing: Anki's
//! `prepare_for_update` subset that keeps the stored rows valid (names, uniqueness, contiguous
//! ords, sort field, template mtimes).

use std::collections::HashSet;

use rusqlite::types::Value;
use serde::Serialize;
use serde::de::DeserializeOwned;
use unicase::UniCase;

use super::SqliteStorage;
use super::rows::{Row, Table};
use crate::error::{AppError, Result};
use crate::ids::{NotetypeId, Usn};
use crate::notetype::{CardTemplate, NoteField, Notetype, NotetypeNameIdUse};
use crate::text::normalize_to_nfc;
use crate::time::TimestampSecs;

impl SqliteStorage {
    /// The note type `id` with its fields and templates (ord order), if present.
    pub(crate) fn get_notetype(&self, id: NotetypeId) -> Result<Option<Notetype>> {
        let Some(row) = self.get_row(Table::Notetypes, &[Value::Integer(id.0)])? else {
            return Ok(None);
        };
        let mut notetype = notetype_from_row(row)?;
        notetype.fields = self
            .child_rows(Table::Fields, id)?
            .into_iter()
            .map(|row| field_from_row(row, id))
            .collect::<Result<_>>()?;
        notetype.templates = self
            .child_rows(Table::Templates, id)?
            .into_iter()
            .map(|row| template_from_row(row, id))
            .collect::<Result<_>>()?;
        Ok(Some(notetype))
    }

    /// The id of the note type named `name` (unicase column collation).
    pub(crate) fn get_notetype_id(&self, name: &str) -> Result<Option<NotetypeId>> {
        let mut stmt = self
            .db()
            .prepare_cached("SELECT id FROM notetypes WHERE name = ?1")?;
        let mut rows = stmt.query([name])?;
        Ok(match rows.next()? {
            Some(row) => Some(NotetypeId(row.get(0)?)),
            None => None,
        })
    }

    /// True if a note type row with this id exists (id generator table check).
    pub(crate) fn notetype_exists(&self, id: i64) -> Result<bool> {
        Ok(self
            .get_row(Table::Notetypes, &[Value::Integer(id)])?
            .is_some())
    }

    /// The first note type by name (unicase), as Anki's `get_all_notetype_names()[0]`
    /// (NOTETYPE-FIRST-BY-NAME). rslib/src/storage/notetype/get_notetype_names.sql has no ORDER
    /// BY, but SQLite answers it from the covering index `idx_notetypes_name`
    /// (storage/upgrades/schema15_upgrade.sql:27), so real Anki gets name order (real Anki
    /// 26.09.4, cached package: 'SCAN notetypes USING COVERING INDEX idx_notetypes_name').
    /// Names are unique,
    /// and `name` is COLLATE unicase here too; the order is written out so it doesn't depend on
    /// the query plan.
    pub(crate) fn first_notetype_id(&self) -> Result<Option<NotetypeId>> {
        let mut stmt = self
            .db()
            .prepare_cached("SELECT id FROM notetypes ORDER BY name, id LIMIT 1")?;
        let mut rows = stmt.query_map([], |row| row.get::<_, i64>(0))?;
        Ok(rows.next().transpose()?.map(NotetypeId))
    }

    /// Every note type with its note count, ordered by name (unicase) then id.
    pub(crate) fn get_notetype_names_with_use(&self) -> Result<Vec<NotetypeNameIdUse>> {
        let mut stmt = self.db().prepare_cached(
            "SELECT nt.id, nt.name, (SELECT count() FROM notes WHERE notes.mid = nt.id) \
             FROM notetypes nt ORDER BY nt.name, nt.id",
        )?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, i64>(2)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        rows.into_iter()
            .map(|(id, name, count)| {
                let use_count = u32::try_from(count)
                    .map_err(|_| AppError::db(format!("note type {id}: bad use count {count}")))?;
                Ok(NotetypeNameIdUse {
                    id: NotetypeId(id),
                    name,
                    use_count,
                })
            })
            .collect()
    }

    /// Writes `notetype` exactly as given (callers normalize it and set `mtime`/`usn`): the
    /// `notetypes` row plus its `fields`/`templates` rows. Only rows that differ are written;
    /// rows beyond the new field/template count are deleted. Ords must be `Some(index)`.
    pub(crate) fn put_notetype(&self, notetype: &Notetype) -> Result<()> {
        let id = notetype.id;
        let row: Row = vec![
            Value::Integer(id.0),
            Value::Text(notetype.name.clone()),
            Value::Integer(notetype.mtime.0),
            Value::Integer(i64::from(notetype.usn.0)),
            Value::Text(serde_json::to_string(&notetype.config)?),
        ];
        if self.get_row(Table::Notetypes, &row[..1])?.as_ref() != Some(&row) {
            self.put_row(Table::Notetypes, &row)?;
        }
        let fields = notetype
            .fields
            .iter()
            .enumerate()
            .map(|(i, field)| field_row(id, i, field))
            .collect::<Result<Vec<_>>>()?;
        self.replace_child_rows(Table::Fields, id, &fields)?;
        let templates = notetype
            .templates
            .iter()
            .enumerate()
            .map(|(i, template)| template_row(id, i, template))
            .collect::<Result<Vec<_>>>()?;
        self.replace_child_rows(Table::Templates, id, &templates)
    }

    /// Deletes the note type row and its field/template rows. Returns true if it existed.
    /// Notes and cards are the caller's job (P02.08 `remove_notetype`).
    pub(crate) fn remove_notetype(&self, id: NotetypeId) -> Result<bool> {
        self.replace_child_rows(Table::Fields, id, &[])?;
        self.replace_child_rows(Table::Templates, id, &[])?;
        Ok(self
            .delete_row(Table::Notetypes, &[Value::Integer(id.0)])?
            .is_some())
    }

    /// The `fields` or `templates` rows of note type `ntid`, in ord order.
    fn child_rows(&self, table: Table, ntid: NotetypeId) -> Result<Vec<Row>> {
        let columns = table
            .columns()
            .iter()
            .map(|c| format!("\"{c}\""))
            .collect::<Vec<_>>()
            .join(", ");
        let sql = format!(
            "SELECT {columns} FROM {} WHERE ntid = ?1 ORDER BY ord",
            table.name()
        );
        let width = table.columns().len();
        let mut stmt = self.db().prepare_cached(&sql)?;
        let rows = stmt
            .query_map([ntid.0], |row| {
                (0..width)
                    .map(|i| row.get::<_, Value>(i))
                    .collect::<rusqlite::Result<Row>>()
            })?
            .collect::<rusqlite::Result<Vec<Row>>>()?;
        Ok(rows)
    }

    /// Makes the child rows of `ntid` equal `new` (row `i` has ord `i`). Stale rows are deleted
    /// before any insert/update, so swapping names between ords can't trip the unique
    /// `(name, ntid)` index (new names are unique among themselves).
    fn replace_child_rows(&self, table: Table, ntid: NotetypeId, new: &[Row]) -> Result<()> {
        let existing = self.child_rows(table, ntid)?;
        for old in &existing {
            let ord = ord_of(old);
            let kept = usize::try_from(ord)
                .ok()
                .and_then(|i| new.get(i))
                .is_some_and(|row| row == old);
            if !kept {
                self.delete_row(table, &old[..2])?;
            }
        }
        for row in new {
            if !existing.contains(row) {
                self.put_row(table, row)?;
            }
        }
        Ok(())
    }
}

fn ord_of(row: &Row) -> i64 {
    match row.get(1) {
        Some(Value::Integer(ord)) => *ord,
        _ => -1,
    }
}

fn ord_value(ntid: NotetypeId, index: usize) -> Result<Value> {
    i64::try_from(index)
        .map(Value::Integer)
        .map_err(|_| AppError::internal(format!("note type {ntid}: ord {index} out of range")))
}

fn field_row(ntid: NotetypeId, index: usize, field: &NoteField) -> Result<Row> {
    Ok(vec![
        Value::Integer(ntid.0),
        ord_value(ntid, index)?,
        Value::Text(field.name.clone()),
        Value::Text(serde_json::to_string(&field.config)?),
    ])
}

fn template_row(ntid: NotetypeId, index: usize, template: &CardTemplate) -> Result<Row> {
    Ok(vec![
        Value::Integer(ntid.0),
        ord_value(ntid, index)?,
        Value::Text(template.name.clone()),
        Value::Integer(template.mtime.0),
        Value::Integer(i64::from(template.usn.0)),
        Value::Text(serde_json::to_string(&template.config)?),
    ])
}

fn notetype_from_row(row: Row) -> Result<Notetype> {
    let mut values = row.into_iter();
    let mut next = || values.next().unwrap_or(Value::Null);
    let id = int(next(), "notetypes", "id")?;
    let ctx = format!("note type {id}");
    let name = text(next(), &ctx, "name")?;
    let mtime = int(next(), "notetypes", "mtime_secs")?;
    let usn = usn(next(), &ctx)?;
    let config = json_with_defaults(next(), &ctx, "config")?;
    Ok(Notetype {
        id: NotetypeId(id),
        name,
        mtime: TimestampSecs(mtime),
        usn,
        config,
        fields: Vec::new(),
        templates: Vec::new(),
    })
}

fn field_from_row(row: Row, ntid: NotetypeId) -> Result<NoteField> {
    let mut values = row.into_iter().skip(1);
    let mut next = || values.next().unwrap_or(Value::Null);
    let ord = stored_ord(next(), "fields")?;
    let ctx = format!("note type {ntid} field {ord}");
    Ok(NoteField {
        ord: Some(ord),
        name: text(next(), &ctx, "name")?,
        config: json_with_defaults(next(), &ctx, "config")?,
    })
}

fn template_from_row(row: Row, ntid: NotetypeId) -> Result<CardTemplate> {
    let mut values = row.into_iter().skip(1);
    let mut next = || values.next().unwrap_or(Value::Null);
    let ord = stored_ord(next(), "templates")?;
    let ctx = format!("note type {ntid} template {ord}");
    Ok(CardTemplate {
        ord: Some(ord),
        name: text(next(), &ctx, "name")?,
        mtime: TimestampSecs(int(next(), "templates", "mtime_secs")?),
        usn: usn(next(), &ctx)?,
        config: json_with_defaults(next(), &ctx, "config")?,
    })
}

fn stored_ord(value: Value, table: &str) -> Result<u32> {
    let ord = int(value, table, "ord")?;
    u32::try_from(ord).map_err(|_| AppError::db(format!("{table}.ord out of range: {ord}")))
}

fn usn(value: Value, ctx: &str) -> Result<Usn> {
    match value {
        Value::Integer(v) => i32::try_from(v)
            .map(Usn)
            .map_err(|_| AppError::db(format!("{ctx}: bad usn {v}"))),
        other => Err(AppError::db(format!(
            "{ctx}: usn is not an integer: {other:?}"
        ))),
    }
}

fn int(value: Value, table: &str, column: &str) -> Result<i64> {
    match value {
        Value::Integer(v) => Ok(v),
        other => Err(AppError::db(format!(
            "{table}.{column} is not an integer: {other:?}"
        ))),
    }
}

/// Text or (Anki-style) UTF-8 blob.
fn text(value: Value, ctx: &str, column: &str) -> Result<String> {
    match value {
        Value::Text(text) => Ok(text),
        Value::Blob(bytes) => String::from_utf8(bytes)
            .map_err(|_| AppError::db(format!("{ctx}: {column} is not UTF-8"))),
        _ => Err(AppError::db(format!("{ctx}: {column} is not text"))),
    }
}

/// Parses a JSON object, filling keys missing from the stored text with `T::default()`'s values
/// (forward compatibility). A present key with the wrong type is a `Db` error (Check Database
/// repairs it, P12.07a).
fn json_with_defaults<T: Default + Serialize + DeserializeOwned>(
    value: Value,
    ctx: &str,
    column: &str,
) -> Result<T> {
    let raw = text(value, ctx, column)?;
    let invalid = |err: String| AppError::db(format!("{ctx}: invalid {column} JSON: {err}"));
    let stored: serde_json::Value =
        serde_json::from_str(&raw).map_err(|e| invalid(e.to_string()))?;
    let mut merged = serde_json::to_value(T::default())?;
    match (merged.as_object_mut(), stored) {
        (Some(base), serde_json::Value::Object(stored)) => base.extend(stored),
        _ => return Err(invalid("not a JSON object".into())),
    }
    serde_json::from_value(merged).map_err(|e| invalid(e.to_string()))
}

// --- Save normalization (Anki `Notetype::prepare_for_update` subset) -------------------------

/// Validates and normalizes `notetype` for saving, given the stored `original` (if updating):
/// - names: NFC, non-empty (note type/template names lose `"`, untrimmed); field names lose `:{}"` and leading `#/^` (Anki
///   `NoteField::fix_name`); duplicate field/template names (unicase) get `+` appended;
/// - at least one field and one template; a cloze note type keeps every template (only the first
///   renders, Anki rslib/src/notetype/render.rs:62);
/// - the sort field follows its field when fields move (Anki `reposition_sort_idx`); an index
///   that matches no field's ord is clamped to the last field;
/// - field/template ords are renumbered `0..n` (incoming `ord` = the item's previous position);
/// - a template that is new, renamed, reconfigured or moved gets `mtime = now`, `usn = -1`;
///   others keep the stored `mtime`/`usn`.
///
/// The note type's own name uniqueness, `mtime` and `usn` are the caller's job.
pub(crate) fn normalize_notetype_for_save(
    notetype: &mut Notetype,
    original: Option<&Notetype>,
    now: TimestampSecs,
) -> Result<()> {
    // Anki `prepare_for_update` order (ANALYSIS §11.6): quotes out of the name (not trimmed),
    // non-empty, then NFC.
    notetype.name = notetype.name.replace('"', "");
    if notetype.name.is_empty() {
        return Err(AppError::invalid_input("Empty notetype name"));
    }
    notetype.name = normalize_to_nfc(&notetype.name).into_owned();
    if notetype.fields.is_empty() {
        return Err(AppError::invalid_input(format!(
            "note type '{}' has no fields",
            notetype.name
        )));
    }
    if notetype.templates.is_empty() {
        return Err(AppError::invalid_input(format!(
            "note type '{}' has no card templates",
            notetype.name
        )));
    }
    for field in &mut notetype.fields {
        if field.name.is_empty() {
            return Err(AppError::invalid_input("Field name is empty"));
        }
        field.name = fixed_field_name(&field.name);
        if field.name.is_empty() {
            return Err(AppError::invalid_input(
                "Field name contains only reserved characters (: { } \" or leading # / ^)",
            ));
        }
    }
    for template in &mut notetype.templates {
        if template.name.is_empty() {
            return Err(AppError::invalid_input("Card template name is empty"));
        }
        template.name = normalize_to_nfc(&template.name.replace('"', "")).into_owned();
        if template.name.is_empty() {
            return Err(AppError::invalid_input(
                "Card template name contains only quotes",
            ));
        }
    }
    make_names_unique(notetype.fields.iter_mut().map(|f| &mut f.name));
    make_names_unique(notetype.templates.iter_mut().map(|t| &mut t.name));

    reposition_sort_field(notetype);
    stamp_templates(notetype, original, now);

    for (i, field) in notetype.fields.iter_mut().enumerate() {
        field.ord = Some(index_to_ord(i)?);
    }
    for (i, template) in notetype.templates.iter_mut().enumerate() {
        template.ord = Some(index_to_ord(i)?);
    }
    Ok(())
}

/// True if `a` and `b` would store the same rows apart from the note type's own `mtime`/`usn`.
pub(crate) fn same_content(a: &Notetype, b: &Notetype) -> bool {
    a.id == b.id
        && a.name == b.name
        && a.config == b.config
        && a.fields == b.fields
        && a.templates == b.templates
}

fn index_to_ord(index: usize) -> Result<u32> {
    u32::try_from(index).map_err(|_| AppError::invalid_input("too many fields or templates"))
}

/// Anki `NoteField::fix_name`: drop `:{}"`, leading `#/^`/whitespace and trailing whitespace.
pub(crate) fn fixed_field_name(name: &str) -> String {
    let name = normalize_to_nfc(name);
    let cleaned: String = name
        .chars()
        .filter(|c| !matches!(c, ':' | '{' | '}' | '"'))
        .collect();
    cleaned
        .trim_start_matches(|c: char| matches!(c, '#' | '/' | '^') || c.is_whitespace())
        .trim_end()
        .to_string()
}

/// Appends `+` to a name until it's unique (unicase) among the names before it (Anki
/// `ensure_names_unique`).
fn make_names_unique<'a>(names: impl Iterator<Item = &'a mut String>) {
    let mut seen = HashSet::new();
    for name in names {
        while !seen.insert(UniCase::new(name.clone())) {
            name.push('+');
        }
    }
}

/// Anki `reposition_sort_idx` (rslib/src/notetype/mod.rs:347-366): the field whose `ord` is the
/// sort index gives its new position; if no field has that ord (new note type, removed field),
/// the raw index is clamped to the last field.
fn reposition_sort_field(notetype: &mut Notetype) {
    let sort_idx = notetype.config.sort_field_idx;
    let last = u32::try_from(notetype.fields.len().saturating_sub(1)).unwrap_or(u32::MAX);
    notetype.config.sort_field_idx = notetype
        .fields
        .iter()
        .position(|f| f.ord == Some(sort_idx))
        .and_then(|i| u32::try_from(i).ok())
        .unwrap_or_else(|| sort_idx.min(last));
}

fn stamp_templates(notetype: &mut Notetype, original: Option<&Notetype>, now: TimestampSecs) {
    for (i, template) in notetype.templates.iter_mut().enumerate() {
        let previous = original.and_then(|orig| {
            let ord = template.ord?;
            orig.templates.iter().find(|t| t.ord == Some(ord))
        });
        match previous {
            Some(prev)
                if prev.name == template.name
                    && prev.config == template.config
                    && prev.ord.and_then(|o| usize::try_from(o).ok()) == Some(i) =>
            {
                template.mtime = prev.mtime;
                template.usn = prev.usn;
            }
            _ => {
                template.mtime = now;
                template.usn = Usn::PENDING;
            }
        }
    }
}
