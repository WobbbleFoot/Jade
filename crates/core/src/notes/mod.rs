//! Notes: the facts cards are generated from (ANALYSIS §2, §3.2).
//!
//! Owners: model + raw storage helpers core-storage (P01.07); operations templates (P02.07).
//! Contract: master.

use std::borrow::Cow;
use std::collections::{HashMap, HashSet};

use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};

use crate::cloze::contains_cloze;
use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::ids::{CardId, DeckId, NoteId, NotetypeId, Usn};
use crate::notetype::Notetype;
use crate::ops::{Op, OpOutput};
use crate::template::ParsedTemplate;
use crate::time::TimestampSecs;

mod adding;
mod base;
mod draft;
pub use adding::DeckAndNotetype;
pub use base::NoteContent;
pub use draft::{AddDraft, DraftFile};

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
    // Non-scheduling randomness: the thread RNG, not the injected clock or the fuzz RNG.
    to_base91(rand::Rng::random(&mut rand::rng()))
}

/// Anki's `to_custom_base` with the base-91 table: most significant digit first, no padding
/// (`0` → `"a"`), so a GUID is 1–10 characters long.
fn to_base91(mut n: u64) -> String {
    let table = GUID_ALPHABET.as_bytes();
    let base = table.len() as u64;
    let mut digits = Vec::with_capacity(10);
    loop {
        // `n % base < 91`, a valid index into the 91-byte ASCII table.
        digits.push(char::from(table[(n % base) as usize]));
        n /= base;
        if n == 0 {
            break;
        }
    }
    digits.iter().rev().collect()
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
        self.storage.get_note(id)
    }

    /// Card ids of a note.
    pub fn card_ids_of_note(&self, id: NoteId) -> Result<Vec<CardId>> {
        self.storage.card_ids_of_note(id)
    }

    /// Inserts a note row as-is (no normalisation, no cards). Prefer `add_note`.
    ///
    /// `mtime`/`usn`/fields/tags are written as given. Filled in (also on `note`): the id if 0
    /// (an explicit id already taken is a `Conflict`), a fresh GUID if empty, and `sfld`/`csum`
    /// from the note type (`NotFound` if it doesn't exist).
    pub fn add_note_only(&mut self, note: &mut Note) -> Result<()> {
        let mut prepared = note.clone();
        self.fill_derived_note_columns(&mut prepared)?;
        if prepared.guid.is_empty() {
            prepared.guid = new_guid();
        }
        if prepared.id.0 == 0 {
            let Collection {
                state,
                storage,
                clock,
                ..
            } = self;
            prepared.id = state
                .ids
                .next(clock.as_ref(), |candidate| storage.note_exists(candidate))?;
        } else if self.storage.note_exists(prepared.id.0)? {
            return Err(AppError::conflict(format!(
                "note {} already exists",
                prepared.id
            )));
        }
        self.storage.put_note(&prepared)?;
        *note = prepared;
        Ok(())
    }

    /// Writes a note row as-is. Prefer `update_note`.
    ///
    /// The note must exist (`NotFound` otherwise). `sfld`/`csum` are recomputed from the note
    /// type; everything else is written as given.
    pub fn update_note_only(&mut self, note: &Note) -> Result<()> {
        if !self.storage.note_exists(note.id.0)? {
            return Err(AppError::not_found(format!("note {} not found", note.id)));
        }
        let mut prepared = note.clone();
        self.fill_derived_note_columns(&mut prepared)?;
        self.storage.put_note(&prepared)
    }

    /// Computes `sfld`/`csum` with the note's note type (ANALYSIS §3.2).
    fn fill_derived_note_columns(&self, note: &mut Note) -> Result<()> {
        let notetype = self
            .storage
            .get_notetype(note.notetype_id)?
            .ok_or_else(|| {
                AppError::not_found(format!("note type {} not found", note.notetype_id))
            })?;
        crate::storage::fill_sort_field_and_checksum(note, &notetype);
        Ok(())
    }
}

// Note operations (templates, P02.07). Each is one undoable op.
impl Collection {
    /// A new, empty note of `notetype_id` (fields sized to the note type; sticky values kept).
    ///
    /// Sticky fields are copied from the most recently added note of the note type, so the Add
    /// screen keeps them across sessions (Anki keeps them in the editor only).
    pub fn new_note(&self, notetype_id: NotetypeId) -> Result<Note> {
        let notetype = self.require_notetype(notetype_id)?;
        let mut fields = vec![String::new(); notetype.fields.len()];
        if notetype.fields.iter().any(|f| f.config.sticky)
            && let Some(last) = self.last_note_of_notetype(notetype_id)?
        {
            for (i, field) in notetype.fields.iter().enumerate() {
                if field.config.sticky
                    && let (Some(slot), Some(value)) = (fields.get_mut(i), last.fields.get(i))
                {
                    slot.clone_from(value);
                }
            }
        }
        Ok(Note {
            guid: new_guid(),
            notetype_id,
            fields,
            ..Note::default()
        })
    }

    /// Normalises fields, computes `sfld`/`csum`, registers tags, adds the note and generates
    /// its cards into `deck_id` (template overrides win).
    pub fn add_note(&mut self, note: &mut Note, deck_id: DeckId) -> Result<OpOutput<NoteId>> {
        self.transact(Op::AddNote, |col| col.add_note_inner(note, deck_id))
    }

    /// [`Collection::add_note`] for a screen where the user typed the note against `field_names`
    /// (the note type's field names, in order, when the note was started). A stale layout is
    /// refused as in [`Collection::update_note_checked`]: `Conflict`, before any write. Anki
    /// checks the count only here too (rslib/src/notes/mod.rs:194-201, 377-387)
    /// (NOTE-ADD-LAYOUT-GUARD). Rust callers that build the note themselves keep using `add_note`.
    pub fn add_note_checked(
        &mut self,
        note: &mut Note,
        deck_id: DeckId,
        field_names: &[String],
    ) -> Result<OpOutput<NoteId>> {
        self.transact(Op::AddNote, |col| {
            col.require_field_layout(note.notetype_id, field_names)?;
            col.add_note_inner(note, deck_id)
        })
    }

    /// Adds many notes in one op.
    pub fn add_notes(&mut self, requests: &mut [AddNoteRequest]) -> Result<OpOutput<Vec<NoteId>>> {
        self.transact(Op::AddNote, |col| {
            requests
                .iter_mut()
                .map(|request| col.add_note_inner(&mut request.note, request.deck_id))
                .collect()
        })
    }

    /// Saves an edited note; generates new cards additively; unchanged → no-op (empty changes).
    /// Doesn't check the field layout: an editor that shows the note to the user saves through
    /// [`Collection::update_note_checked`].
    pub fn update_note(&mut self, note: &mut Note) -> Result<OpOutput<()>> {
        self.transact(Op::UpdateNote, |col| col.update_note_inner(note))
    }

    /// [`Collection::update_note`] for an editor that rendered the note against `field_names`
    /// (the note type's field names, in order, when the note was opened). If the note type's
    /// fields were reordered, renamed, removed or added since, the values would land in the
    /// wrong fields, so the save is refused with `Conflict` before anything is written (no undo
    /// entry). Only the layout (names) is compared: a note whose field count differs from its
    /// note type (synced/legacy, before Check Database) saves through `fix_field_count` as with
    /// `update_note`; Anki's count refusal is UPDATE-FIELD-COUNT-PARITY. Anki checks the count
    /// only (rslib/src/notes/mod.rs:194-201), so the layout check goes beyond it
    /// (NOTE-UPDATE-LAYOUT-GUARD). Unrelated note type edits (templates, CSS) don't refuse.
    ///
    /// With `base`, what the editor last read or saved, only what was edited since is saved, on top
    /// of the note as it is stored now: per field and per tag. In a field that changed on both
    /// sides the editor's text wins. Without it the whole note is written, as in Anki.
    /// Rust callers that build the note themselves keep using `update_note`.
    pub fn update_note_checked(
        &mut self,
        note: &mut Note,
        field_names: &[String],
        base: Option<&NoteContent>,
    ) -> Result<OpOutput<()>> {
        self.transact(Op::UpdateNote, |col| {
            col.require_field_layout(note.notetype_id, field_names)?;
            if let Some(base) = base {
                col.put_edits_on_stored(note, base)?;
            }
            col.update_note_inner(note)
        })
    }

    /// Deletes notes and their cards (graves). Returns cards removed.
    pub fn remove_notes(&mut self, ids: &[NoteId]) -> Result<OpOutput<u32>> {
        self.transact(Op::RemoveNotes, |col| {
            let mut removed = 0u32;
            for &id in ids {
                let cards = col.storage.remove_note_with_cards(id, Usn::PENDING)?;
                removed = removed.saturating_add(cards);
            }
            Ok(removed)
        })
    }

    /// Editor/Add-screen check (duplicate = same notetype, csum then exact stripped compare).
    ///
    /// Order as in Anki `note_fields_check`: empty first field → cloze problems → duplicate.
    pub fn note_fields_check(&self, note: &Note) -> Result<NoteFieldsState> {
        let Some(first) = note.fields.first() else {
            return Ok(NoteFieldsState::Empty);
        };
        let first = crate::text::normalize_field(first);
        let stripped = crate::text::strip_html_preserving_media_filenames(&first);
        if stripped.trim().is_empty() {
            return Ok(NoteFieldsState::Empty);
        }
        let notetype = self.require_notetype(note.notetype_id)?;
        let cloze_state = field_cloze_check(&notetype, note);
        if cloze_state != NoteFieldsState::Normal {
            return Ok(cloze_state);
        }
        if self.is_duplicate(&stripped, note)? {
            return Ok(NoteFieldsState::Duplicate);
        }
        Ok(NoteFieldsState::Normal)
    }

    /// Duplicate groups of `field_name` within `notetype_id`, optionally limited by `search`.
    ///
    /// Groups key on the field with HTML stripped (media names kept) and trimmed; empty values
    /// are ignored. Largest groups first, then by text. A non-empty `search` needs P06.02.
    pub fn find_duplicates(
        &mut self,
        notetype_id: NotetypeId,
        field_name: &str,
        search: &str,
    ) -> Result<Vec<DuplicateGroup>> {
        // A search limits the candidates (FIX-P06.04); empty = the whole note type.
        let allowed: Option<HashSet<NoteId>> = if search.trim().is_empty() {
            None
        } else {
            Some(
                self.search_notes(search, crate::search::SearchOrder::None)?
                    .into_iter()
                    .collect(),
            )
        };
        let notetype = self.require_notetype(notetype_id)?;
        let idx = notetype
            .fields
            .iter()
            .position(|f| f.name == field_name)
            .ok_or_else(|| AppError::not_found(format!("field {field_name:?} not found")))?;
        let mut groups: HashMap<String, Vec<NoteId>> = HashMap::new();
        let mut stmt = self
            .storage
            .db()
            .prepare("SELECT id, flds FROM notes WHERE mid = ?1 ORDER BY id")?;
        let rows = stmt.query_map([notetype_id.0], |row| {
            Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
        })?;
        for row in rows {
            let (id, flds) = row?;
            if allowed
                .as_ref()
                .is_some_and(|ids| !ids.contains(&NoteId(id)))
            {
                continue;
            }
            let Some(field) = flds.split(FIELD_SEPARATOR).nth(idx) else {
                continue;
            };
            let field = crate::text::normalize_field(field);
            let text = crate::text::strip_html_preserving_media_filenames(&field);
            let text = text.trim();
            if !text.is_empty() {
                groups.entry(text.to_owned()).or_default().push(NoteId(id));
            }
        }
        let mut out: Vec<DuplicateGroup> = groups
            .into_iter()
            .filter(|(_, ids)| ids.len() > 1)
            .map(|(text, note_ids)| DuplicateGroup { text, note_ids })
            .collect();
        out.sort_by(|a, b| {
            b.note_ids
                .len()
                .cmp(&a.note_ids.len())
                .then_with(|| a.text.cmp(&b.text))
        });
        Ok(out)
    }

    fn require_notetype(&self, id: NotetypeId) -> Result<Notetype> {
        self.get_notetype(id)?
            .ok_or_else(|| AppError::not_found(format!("note type {id} not found")))
    }

    /// `Conflict` unless `field_names` are the note type's current field names, in order.
    fn require_field_layout(&self, id: NotetypeId, field_names: &[String]) -> Result<()> {
        let notetype = self.require_notetype(id)?;
        let current = notetype.fields.iter().map(|f| f.name.as_str());
        if !current.eq(field_names.iter().map(String::as_str)) {
            return Err(AppError::conflict(
                "the note type's fields changed after this note was opened; reload the note",
            ));
        }
        Ok(())
    }

    fn last_note_of_notetype(&self, id: NotetypeId) -> Result<Option<Note>> {
        let last: Option<i64> = self
            .storage
            .db()
            .query_row(
                "SELECT id FROM notes WHERE mid = ?1 ORDER BY id DESC LIMIT 1",
                [id.0],
                |row| row.get(0),
            )
            .optional()?;
        match last {
            Some(nid) => self.get_note(NoteId(nid)),
            None => Ok(None),
        }
    }

    /// Fixes the field count, normalises fields and canonicalises tags (Anki
    /// `canonify_note_tags` + `prepare_for_update`).
    fn prepare_note_for_save(&mut self, note: &mut Note) -> Result<()> {
        let notetype = self.require_notetype(note.notetype_id)?;
        fix_field_count(&mut note.fields, notetype.fields.len());
        for field in &mut note.fields {
            if let Cow::Owned(normalised) = crate::text::normalize_field(field) {
                *field = normalised;
            }
        }
        note.tags = self.register_tags(&note.tags)?;
        Ok(())
    }

    pub(crate) fn add_note_inner(&mut self, note: &mut Note, deck_id: DeckId) -> Result<NoteId> {
        note.tags = self.typed_tags(&note.tags, None)?;
        self.add_note_with_cards(note, deck_id)?;
        self.record_note_added(note.notetype_id, deck_id)?;
        Ok(note.id)
    }

    /// [`Collection::add_note_inner`] without recording the add in the config: Anki's text
    /// import adds its notes so (rslib/src/import_export/text/import.rs:372-379). Call inside
    /// `transact`.
    pub(crate) fn add_note_with_cards(&mut self, note: &mut Note, deck_id: DeckId) -> Result<()> {
        self.prepare_note_for_save(note)?;
        note.mtime = self.now_secs();
        note.usn = Usn::PENDING;
        self.add_note_only(note)?;
        self.generate_cards_for_note(note, deck_id)?;
        Ok(())
    }

    pub(crate) fn update_note_inner(&mut self, note: &mut Note) -> Result<()> {
        note.tags = self.typed_tags(&note.tags, Some(note.id))?;
        if !self.write_note_update(note)? {
            return Ok(());
        }
        // Anki `update_note_inner` (rslib/src/notes/mod.rs:441-442): a new card with no deck
        // override or shared sibling deck goes to the note type's last deck, else Default.
        let deck_id = self
            .last_deck_added_to_for_notetype(note.notetype_id)?
            .unwrap_or(DeckId::DEFAULT);
        self.generate_cards_for_note(note, deck_id)?;
        Ok(())
    }

    /// Anki's text import update (rslib/src/import_export/text/import.rs:401-428): writes the
    /// note only if it changed, then ALWAYS generates its missing cards into `deck_id` (the
    /// row's deck); an unchanged note is not written. Returns whether it changed. Call in
    /// `transact`.
    pub(crate) fn update_note_with_cards(
        &mut self,
        note: &mut Note,
        deck_id: DeckId,
    ) -> Result<bool> {
        let changed = self.write_note_update(note)?;
        self.generate_cards_for_note(note, deck_id)?;
        Ok(changed)
    }

    /// Saves an edited note when its fields or tags changed (no card generation); unchanged →
    /// `note` becomes the stored row and nothing is written. Returns whether it was written.
    fn write_note_update(&mut self, note: &mut Note) -> Result<bool> {
        let existing = self
            .get_note(note.id)?
            .ok_or_else(|| AppError::not_found(format!("note {} not found", note.id)))?;
        if existing.notetype_id != note.notetype_id {
            return Err(AppError::invalid_input(
                "a note's type can't be changed by saving it; use change_notetype",
            ));
        }
        self.prepare_note_for_save(note)?;
        if existing.fields == note.fields && existing.tags == note.tags {
            // Nothing to save: report the stored row back, write nothing.
            *note = existing;
            return Ok(false);
        }
        note.guid.clone_from(&existing.guid);
        note.mtime = self.now_secs();
        note.usn = Usn::PENDING;
        let notetype = self.require_notetype(note.notetype_id)?;
        crate::storage::fill_sort_field_and_checksum(note, &notetype);
        self.update_note_only(note)?;
        Ok(true)
    }

    /// Another note of the same type with the same stripped first field (csum, then exact).
    fn is_duplicate(&self, stripped_first: &str, note: &Note) -> Result<bool> {
        let csum = crate::text::checksum_of_stripped(stripped_first);
        let mut stmt = self
            .storage
            .db()
            .prepare("SELECT flds FROM notes WHERE csum = ?1 AND mid = ?2 AND id != ?3")?;
        let rows = stmt.query_map(
            rusqlite::params![i64::from(csum), note.notetype_id.0, note.id.0],
            |row| row.get::<_, String>(0),
        )?;
        for row in rows {
            let flds = row?;
            let first = flds.split(FIELD_SEPARATOR).next().unwrap_or("");
            if crate::text::strip_html_preserving_media_filenames(first) == stripped_first {
                return Ok(true);
            }
        }
        Ok(false)
    }
}

/// Anki `fix_field_count`: pads with empty fields; extra fields are appended to the last one.
fn fix_field_count(fields: &mut Vec<String>, wanted: usize) {
    while fields.len() < wanted {
        fields.push(String::new());
    }
    while fields.len() > wanted.max(1) {
        if let Some(extra) = fields.pop()
            && let Some(last) = fields.last_mut()
        {
            last.push_str(&extra);
        }
    }
}

/// Anki `field_cloze_check`: missing clozes first, then a cloze in the wrong place. The cloze
/// fields are those of the first template only (Anki `Notetype::cloze_fields`,
/// rslib/src/notetype/mod.rs:660-672), the one cloze cards render with.
fn field_cloze_check(notetype: &Notetype, note: &Note) -> NoteFieldsState {
    let is_cloze = notetype.is_cloze();
    let mut cloze_fields = HashSet::new();
    if is_cloze {
        let mut names = HashSet::new();
        for template in notetype.templates.iter().take(1) {
            if let Ok(parsed) = ParsedTemplate::from_text(&template.config.q_format) {
                names.extend(parsed.cloze_field_names().into_iter().map(str::to_owned));
            }
        }
        cloze_fields.extend(
            notetype
                .fields
                .iter()
                .enumerate()
                .filter(|(_, f)| names.contains(&f.name))
                .map(|(i, _)| i),
        );
    }
    let mut has_cloze = false;
    let mut extraneous = None;
    for (i, field) in note.fields.iter().enumerate() {
        if !contains_cloze(field) {
            continue;
        }
        if !is_cloze {
            extraneous.get_or_insert(NoteFieldsState::NotetypeNotCloze);
        } else if cloze_fields.contains(&i) {
            has_cloze = true;
        } else {
            extraneous.get_or_insert(NoteFieldsState::FieldNotCloze);
        }
    }
    if is_cloze && !has_cloze {
        NoteFieldsState::MissingCloze
    } else {
        extraneous.unwrap_or(NoteFieldsState::Normal)
    }
}

#[cfg(test)]
mod ops_tests;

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

    #[test]
    fn base91_matches_anki_to_custom_base() {
        assert_eq!(to_base91(0), "a");
        assert_eq!(to_base91(90), "~");
        assert_eq!(to_base91(91), "ba");
        assert_eq!(to_base91(91 * 91 + 2), "bac");
        assert_eq!(to_base91(u64::MAX).len(), 10);
        let guid = new_guid();
        assert!((1..=10).contains(&guid.len()));
        assert!(guid.chars().all(|c| GUID_ALPHABET.contains(c)));
    }
}
