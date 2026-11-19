//! Rows of the `notes` table (ANALYSIS §3.2).
//!
//! `flds` joins fields with `\x1f`; `tags` are stored padded (`" a b "`); `sfld` is bound as
//! text into an `integer`-affinity column, so numeric sort fields are stored (and sort) as
//! numbers, exactly like Anki. Reads `CAST(sfld AS TEXT)` back. `flags`/`data` are unused
//! (`0`/`""` on insert, preserved on update). All writes go through the row helpers (P01.10).

use rusqlite::OptionalExtension;
use rusqlite::types::Value;

use super::rows::{Row, Table};
use super::{GraveKind, SqliteStorage};
use crate::error::{AppError, Result};
use crate::ids::{NoteId, NotetypeId, Usn};
use crate::notes::{Note, field_checksum, join_fields, join_tags, split_fields, split_tags};
use crate::notetype::Notetype;
use crate::time::TimestampSecs;

/// Column indices of `notes.flags` / `notes.data` (see `Table::Notes.columns()`).
const NOTE_FLAGS: usize = 9;
const NOTE_DATA: usize = 10;

impl SqliteStorage {
    /// The note `id`, if present.
    pub(crate) fn get_note(&self, id: NoteId) -> Result<Option<Note>> {
        let mut stmt = self.db().prepare_cached(
            "SELECT id, guid, mid, mod, usn, tags, flds, CAST(sfld AS TEXT), csum FROM notes \
             WHERE id = ?1",
        )?;
        let note = stmt
            .query_row([id.0], |row| {
                Ok(RawNote {
                    id: row.get(0)?,
                    guid: row.get(1)?,
                    mid: row.get(2)?,
                    mtime: row.get(3)?,
                    usn: row.get(4)?,
                    tags: row.get(5)?,
                    flds: row.get(6)?,
                    sfld: row.get(7)?,
                    csum: row.get(8)?,
                })
            })
            .optional()?;
        note.map(RawNote::into_note).transpose()
    }

    /// True if a note with this id exists (id generation).
    pub(crate) fn note_exists(&self, id: i64) -> Result<bool> {
        Ok(self.get_row(Table::Notes, &[Value::Integer(id)])?.is_some())
    }

    /// Inserts or updates `note` as given. `sort_field` and `checksum` must already be set
    /// (see [`fill_sort_field_and_checksum`]). An update keeps the row's `flags`/`data`.
    pub(crate) fn put_note(&self, note: &Note) -> Result<()> {
        let (Some(sort_field), Some(checksum)) = (&note.sort_field, note.checksum) else {
            return Err(AppError::internal(format!(
                "note {}: sort field/checksum not computed",
                note.id
            )));
        };
        let (flags, data) = match self.get_row(Table::Notes, &[Value::Integer(note.id.0)])? {
            Some(mut old) => (
                std::mem::replace(&mut old[NOTE_FLAGS], Value::Null),
                std::mem::replace(&mut old[NOTE_DATA], Value::Null),
            ),
            None => (Value::Integer(0), Value::Text(String::new())),
        };
        let row: Row = vec![
            Value::Integer(note.id.0),
            Value::Text(note.guid.clone()),
            Value::Integer(note.notetype_id.0),
            Value::Integer(note.mtime.0),
            Value::Integer(i64::from(note.usn.0)),
            Value::Text(join_tags(&note.tags)),
            Value::Text(join_fields(&note.fields)),
            Value::Text(sort_field.clone()),
            Value::Integer(i64::from(checksum)),
            flags,
            data,
        ];
        self.put_row(Table::Notes, &row)?;
        Ok(())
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

    /// Deletes a note and all its cards, writing a grave for each (Anki `remove_notes_inner`:
    /// cards first, then the note). Returns the number of cards removed; a missing note is a
    /// no-op that still removes stray cards pointing at it. Revlog rows are kept (Anki).
    #[allow(dead_code)] // Consumed by P02.07 (`remove_notes`).
    pub(crate) fn remove_note_with_cards(&self, note: NoteId, usn: Usn) -> Result<u32> {
        let mut removed = 0u32;
        for card in self.card_ids_of_note(note)? {
            if self.remove_card_with_grave(card, usn)?.is_some() {
                removed = removed.saturating_add(1);
            }
        }
        self.remove_note_if_orphaned(note, usn)?;
        Ok(removed)
    }
}

/// Anki's `Note::prepare_for_update` derived columns: `sfld` = the note type's sort field with
/// HTML stripped (media filenames kept), `csum` = checksum of the first field (ANALYSIS §3.2).
/// Missing fields count as empty.
pub(crate) fn fill_sort_field_and_checksum(note: &mut Note, notetype: &Notetype) {
    let first = note.fields.first().map(String::as_str).unwrap_or("");
    let sort_idx = usize::try_from(notetype.config.sort_field_idx).unwrap_or(usize::MAX);
    let sort = note.fields.get(sort_idx).map(String::as_str).unwrap_or("");
    note.checksum = Some(field_checksum(first));
    note.sort_field = Some(crate::text::strip_html_preserving_media_filenames(sort).into_owned());
}

struct RawNote {
    id: i64,
    guid: String,
    mid: i64,
    mtime: i64,
    usn: i64,
    tags: String,
    flds: String,
    sfld: Option<String>,
    csum: i64,
}

impl RawNote {
    fn into_note(self) -> Result<Note> {
        let id = self.id;
        let usn = i32::try_from(self.usn)
            .map_err(|_| AppError::db(format!("note {id}: usn out of range: {}", self.usn)))?;
        let checksum = u32::try_from(self.csum)
            .map_err(|_| AppError::db(format!("note {id}: csum out of range: {}", self.csum)))?;
        Ok(Note {
            id: NoteId(id),
            guid: self.guid,
            notetype_id: NotetypeId(self.mid),
            mtime: TimestampSecs(self.mtime),
            usn: Usn(usn),
            tags: split_tags(&self.tags),
            fields: split_fields(&self.flds),
            sort_field: Some(self.sfld.unwrap_or_default()),
            checksum: Some(checksum),
        })
    }
}
