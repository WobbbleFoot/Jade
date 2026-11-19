//! Notes: the facts cards are generated from (ANALYSIS §2, §3.2).
//!
//! Owners: model + raw storage helpers core-storage (P01.07); operations templates (P02.07).
//! Contract: master.

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::Result;
use crate::ids::{CardId, DeckId, NoteId, NotetypeId, Usn};
use crate::ops::OpOutput;
use crate::time::TimestampSecs;

/// Field separator in `notes.flds`.
pub const FIELD_SEPARATOR: char = '\x1f';

/// A note row (ANALYSIS §3.2).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: NoteId,
    /// Base-91 random GUID; matches notes across collections on import.
    pub guid: String,
    pub notetype_id: NotetypeId,
    pub mtime: TimestampSecs,
    pub usn: Usn,
    /// Tags without padding, in stored order.
    pub tags: Vec<String>,
    /// Field HTML in notetype field order.
    pub fields: Vec<String>,
    /// `sfld`: sort field with HTML stripped (recomputed on save).
    pub sort_field: Option<String>,
    /// `csum`: first-field checksum (recomputed on save).
    pub checksum: Option<u32>,
}

/// The base-91 alphabet for GUIDs (ANALYSIS §3.2).
pub const GUID_ALPHABET: &str =
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!#$%&()*+,-./:;<=>?@[]^_`{|}~";

/// A fresh random base-91 GUID (random u64, ANALYSIS §3.2).
pub fn new_guid() -> String {
    String::new() // STUB(P01.07)
}

/// First-field checksum: SHA-1 of the HTML-stripped field (media names kept), first 4 bytes BE.
pub fn field_checksum(text: &str) -> u32 {
    // `text` is the raw first-field HTML (already normalised); stripping happens here, so do
    // not pre-strip it (stripping twice can decode entities twice). ANALYSIS §3.2.
    crate::text::checksum_of_stripped(&crate::text::strip_html_preserving_media_filenames(text))
}

/// Joins fields with `\x1f`.
pub fn join_fields(fields: &[String]) -> String {
    fields.join(&FIELD_SEPARATOR.to_string())
}

/// Splits `flds` on `\x1f`.
pub fn split_fields(flds: &str) -> Vec<String> {
    flds.split(FIELD_SEPARATOR).map(str::to_owned).collect()
}

/// Tags as stored: `" a b "`, or `""` when empty.
pub fn join_tags(tags: &[String]) -> String {
    if tags.is_empty() {
        String::new()
    } else {
        format!(" {} ", tags.join(" "))
    }
}

/// Parses stored tags (whitespace separated, padding ignored).
pub fn split_tags(tags: &str) -> Vec<String> {
    tags.split_whitespace().map(str::to_owned).collect()
}

/// Result of checking a note before adding/saving (editor warnings).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum NoteFieldsState {
    Normal,
    /// The first field is empty.
    Empty,
    /// Another note of the same type has the same first field.
    Duplicate,
    /// A cloze note type but no cloze deletions.
    MissingCloze,
    /// Cloze deletions in a non-cloze note type.
    NotetypeNotCloze,
    /// Cloze deletions in a field not used by a `{{cloze:…}}` replacement.
    FieldNotCloze,
}

/// A group of duplicate notes (browser "Find Duplicates").
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DuplicateGroup {
    /// The shared (stripped) field text.
    pub text: String,
    pub note_ids: Vec<NoteId>,
}

/// A note plus where its new cards go (Add screen, bulk add).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct AddNoteRequest {
    pub note: Note,
    pub deck_id: DeckId,
}

// Raw storage helpers (core-storage, P01.07). Call inside `transact`.
impl Collection {
    /// A note by id.
    pub fn get_note(&self, id: NoteId) -> Result<Option<Note>> {
        crate::stub!("P01.07", id)
    }

    /// Card ids of a note.
    pub fn card_ids_of_note(&self, id: NoteId) -> Result<Vec<CardId>> {
        crate::stub!("P01.07", id)
    }

    /// Inserts a note row as-is (no normalisation, no cards). Prefer `add_note`.
    pub fn add_note_only(&mut self, note: &mut Note) -> Result<()> {
        crate::stub!("P01.07", note)
    }

    /// Writes a note row as-is. Prefer `update_note`.
    pub fn update_note_only(&mut self, note: &Note) -> Result<()> {
        crate::stub!("P01.07", note)
    }
}

// Note operations (templates, P02.07). Each is one undoable op.
impl Collection {
    /// A new, empty note of `notetype_id` (fields sized to the note type; sticky values kept).
    pub fn new_note(&self, notetype_id: NotetypeId) -> Result<Note> {
        crate::stub!("P02.07", notetype_id)
    }

    /// Normalises fields, computes `sfld`/`csum`, registers tags, adds the note and generates
    /// its cards into `deck_id` (template overrides win).
    pub fn add_note(&mut self, note: &mut Note, deck_id: DeckId) -> Result<OpOutput<NoteId>> {
        crate::stub!("P02.07", note, deck_id)
    }

    /// Adds many notes in one op.
    pub fn add_notes(&mut self, requests: &mut [AddNoteRequest]) -> Result<OpOutput<Vec<NoteId>>> {
        crate::stub!("P02.07", requests)
    }

    /// Saves an edited note; generates new cards additively; unchanged → no-op (empty changes).
    pub fn update_note(&mut self, note: &mut Note) -> Result<OpOutput<()>> {
        crate::stub!("P02.07", note)
    }

    /// Deletes notes and their cards (graves). Returns cards removed.
    pub fn remove_notes(&mut self, ids: &[NoteId]) -> Result<OpOutput<u32>> {
        crate::stub!("P02.07", ids)
    }

    /// Editor/Add-screen check (duplicate = same notetype, csum then exact stripped compare).
    pub fn note_fields_check(&self, note: &Note) -> Result<NoteFieldsState> {
        crate::stub!("P02.07", note)
    }

    /// Duplicate groups of `field_name` within `notetype_id`, optionally limited by `search`.
    pub fn find_duplicates(
        &self,
        notetype_id: NotetypeId,
        field_name: &str,
        search: &str,
    ) -> Result<Vec<DuplicateGroup>> {
        crate::stub!("P02.07", notetype_id, field_name, search)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tags_are_padded_and_fields_use_unit_separator() {
        assert_eq!(join_tags(&["a".into(), "b".into()]), " a b ");
        assert_eq!(join_tags(&[]), "");
        assert_eq!(split_tags(" a  b "), vec!["a", "b"]);
        assert_eq!(join_fields(&["x".into(), "y".into()]), "x\x1fy");
        assert_eq!(split_fields("x\x1fy"), vec!["x", "y"]);
        assert_eq!(GUID_ALPHABET.chars().count(), 91);
    }
}
