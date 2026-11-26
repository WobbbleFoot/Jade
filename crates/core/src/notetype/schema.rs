//! Note type schema operations (P02.08; ANALYSIS §11, §23).
//!
//! A port of Anki's rslib/src/notetype/schemachange.rs and notetypechange.rs. Incoming field and
//! template `ord`s are the item's position in the stored note type (`None` = new), exactly like
//! Anki's `NoteField.ord` / `CardTemplate.ord` on save:
//! - fields added/removed/reordered → every note's `flds` is rewritten (and `sfld`/`csum`);
//! - a renamed or removed field is renamed/removed in every template (`{{Field}}` references);
//! - templates removed → their cards are deleted; reordered → card ords are remapped (normal
//!   note types only; cloze ords are cloze numbers);
//! - a changed sort field recomputes `sfld`;
//! - any field/template add/remove/reorder bumps `col.scm` (full sync, ANALYSIS §23).
//!
//! Afterwards missing cards are generated for every note (additive, ANALYSIS §11.5).

use std::collections::HashMap;

use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::ids::{CardId, NoteId, NotetypeId, Usn};
use crate::notes::Note;
use crate::template::ParsedTemplate;

use super::{ChangeNotetypeRequest, Notetype};

/// Incoming `ord`s validated against the stored note type: each `Some(o)` is `< old_len` and
/// used once.
fn checked_ords(ords: &[Option<u32>], old_len: usize, what: &str) -> Result<Vec<Option<usize>>> {
    let mut seen = vec![false; old_len];
    ords.iter()
        .map(|ord| match ord {
            None => Ok(None),
            Some(o) => {
                let idx = usize::try_from(*o).unwrap_or(usize::MAX);
                match seen.get_mut(idx) {
                    Some(slot) if !*slot => {
                        *slot = true;
                        Ok(Some(idx))
                    }
                    _ => Err(AppError::invalid_input(format!("bad {what} ord {o}"))),
                }
            }
        })
        .collect()
}

/// True unless `ords` is exactly `0..old_len` (nothing added, removed or moved).
fn ords_changed(ords: &[Option<usize>], old_len: usize) -> bool {
    ords.len() != old_len || ords.iter().enumerate().any(|(i, o)| *o != Some(i))
}

/// Old field values rearranged into the new layout (`None` → empty).
fn remap_fields(old: &[String], map: &[Option<usize>]) -> Vec<String> {
    map.iter()
        .map(|o| o.and_then(|i| old.get(i)).cloned().unwrap_or_default())
        .collect()
}

impl Collection {
    pub(super) fn note_ids_of_notetype(&self, id: NotetypeId) -> Result<Vec<NoteId>> {
        let mut stmt = self
            .storage
            .db()
            .prepare("SELECT id FROM notes WHERE mid = ?1 ORDER BY id")?;
        let ids = stmt
            .query_map([id.0], |row| row.get::<_, i64>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(ids.into_iter().map(NoteId).collect())
    }

    fn require_nt(&self, id: NotetypeId) -> Result<Notetype> {
        self.get_notetype(id)?
            .ok_or_else(|| AppError::not_found(format!("note type {id} not found")))
    }

    fn require_note(&self, id: NoteId) -> Result<Note> {
        self.get_note(id)?
            .ok_or_else(|| AppError::not_found(format!("note {id} not found")))
    }

    /// Template ords of `notetype` that no longer exist after saving (normal note types only).
    fn removed_template_ords(notetype: &Notetype, original: &Notetype) -> Result<Vec<u16>> {
        if original.is_cloze() {
            return Ok(Vec::new());
        }
        let incoming: Vec<_> = notetype.templates.iter().map(|t| t.ord).collect();
        let map = checked_ords(&incoming, original.templates.len(), "template")?;
        Ok((0..original.templates.len())
            .filter(|i| !map.contains(&Some(*i)))
            .filter_map(|i| u16::try_from(i).ok())
            .collect())
    }

    pub(super) fn card_removals_inner(&self, notetype: &Notetype) -> Result<u32> {
        let original = self.require_nt(notetype.id)?;
        let removed = Self::removed_template_ords(notetype, &original)?;
        let mut count = 0u32;
        for nid in self.note_ids_of_notetype(notetype.id)? {
            for card in self.get_cards_of_note(nid)? {
                if removed.contains(&card.template_idx) {
                    count = count.saturating_add(1);
                }
            }
        }
        Ok(count)
    }

    pub(super) fn update_notetype_schema(&mut self, notetype: &Notetype) -> Result<()> {
        let original = self.require_nt(notetype.id)?;
        if notetype.config.kind != original.config.kind {
            return Err(AppError::invalid_input(
                "a note type's kind (normal/cloze) can't be changed",
            ));
        }
        let field_ords: Vec<_> = notetype.fields.iter().map(|f| f.ord).collect();
        let field_map = checked_ords(&field_ords, original.fields.len(), "field")?;
        let mut template_ords: Vec<_> = notetype.templates.iter().map(|t| t.ord).collect();
        if notetype.is_cloze() {
            template_ords.truncate(1);
        }
        let template_map = checked_ords(&template_ords, original.templates.len(), "template")?;
        let fields_changed = ords_changed(&field_map, original.fields.len());
        let templates_changed =
            !original.is_cloze() && ords_changed(&template_map, original.templates.len());

        // First save normalises names/ords; then fix template references to renamed fields.
        self.update_notetype_inner(notetype)?;
        let mut stored = self.require_nt(notetype.id)?;
        let mut renames: HashMap<String, Option<String>> = HashMap::new();
        for (i, old) in original.fields.iter().enumerate() {
            match field_map.iter().position(|o| *o == Some(i)) {
                None => {
                    renames.insert(old.name.clone(), None);
                }
                Some(new_idx) => {
                    if let Some(new) = stored.fields.get(new_idx)
                        && new.name != old.name
                    {
                        renames.insert(old.name.clone(), Some(new.name.clone()));
                    }
                }
            }
        }
        if !renames.is_empty() {
            for template in &mut stored.templates {
                let config = &mut template.config;
                for text in [
                    &mut config.q_format,
                    &mut config.a_format,
                    &mut config.q_format_browser,
                    &mut config.a_format_browser,
                ] {
                    if let Ok(parsed) = ParsedTemplate::from_text(text)
                        && let Some(new) = parsed.rename_and_remove_fields(&renames)
                    {
                        *text = new;
                    }
                }
            }
            self.update_notetype_inner(&stored)?;
            stored = self.require_nt(notetype.id)?;
        }

        let sort_changed = field_map
            .get(usize::try_from(stored.config.sort_field_idx).unwrap_or(usize::MAX))
            .copied()
            .flatten()
            != usize::try_from(original.config.sort_field_idx).ok();
        let note_ids = self.note_ids_of_notetype(notetype.id)?;
        if fields_changed || templates_changed {
            self.set_schema_modified()?;
        }
        let now = self.now_secs();
        for &nid in &note_ids {
            let mut note = self.require_note(nid)?;
            if fields_changed {
                note.fields = remap_fields(&note.fields, &field_map);
                note.mtime = now;
                note.usn = Usn::PENDING;
                self.update_note_only(&note)?;
            } else if sort_changed {
                // sfld only: the note itself is unchanged.
                self.update_note_only(&note)?;
            }
            if templates_changed {
                let mut removed: Vec<CardId> = Vec::new();
                for mut card in self.get_cards_of_note(nid)? {
                    let old = usize::from(card.template_idx);
                    match template_map.iter().position(|o| *o == Some(old)) {
                        None => removed.push(card.id),
                        Some(new_idx) => {
                            let new_ord = u16::try_from(new_idx)
                                .map_err(|_| AppError::invalid_input("too many card templates"))?;
                            if new_ord != card.template_idx {
                                card.template_idx = new_ord;
                                self.update_card(&card)?;
                            }
                        }
                    }
                }
                // Not `remove_cards`: the note is kept even if it lost every card; card
                // generation below gives it one back.
                for cid in removed {
                    self.storage.remove_card_with_grave(cid, Usn::PENDING)?;
                }
            }
        }
        let deck_id = self.current_deck_id()?;
        for nid in note_ids {
            let note = self.require_note(nid)?;
            self.generate_cards_for_note(&note, deck_id)?;
        }
        Ok(())
    }

    pub(super) fn clone_notetype_inner(
        &mut self,
        id: NotetypeId,
        new_name: &str,
    ) -> Result<NotetypeId> {
        let mut notetype = self.require_nt(id)?;
        notetype.id = NotetypeId(0);
        new_name.clone_into(&mut notetype.name);
        self.add_notetype_inner(&mut notetype)?;
        Ok(notetype.id)
    }

    pub(super) fn remove_notetype_inner(&mut self, id: NotetypeId) -> Result<()> {
        self.require_nt(id)?;
        for nid in self.note_ids_of_notetype(id)? {
            self.storage.remove_note_with_cards(nid, Usn::PENDING)?;
        }
        self.storage.remove_notetype(id)?;
        self.set_schema_modified()?;
        if self.current_notetype_id()? == Some(id) {
            let next = self.get_notetype_names()?.first().map(|nt| nt.id);
            if let Some(next) = next {
                self.set_config(crate::config::ConfigKey::CurrentNotetypeId, &next)?;
            }
        }
        Ok(())
    }

    pub(super) fn change_notetype_inner(&mut self, request: &ChangeNotetypeRequest) -> Result<()> {
        let old = self.require_nt(request.old_notetype_id)?;
        let new = self.require_nt(request.new_notetype_id)?;
        if request.new_fields.len() != new.fields.len() {
            return Err(AppError::invalid_input(
                "field mapping doesn't match the note type",
            ));
        }
        let field_map: Vec<Option<usize>> = request
            .new_fields
            .iter()
            .map(|o| match o {
                None => Ok(None),
                Some(o) => usize::try_from(*o)
                    .ok()
                    .filter(|&i| i < old.fields.len())
                    .map(Some)
                    .ok_or_else(|| AppError::invalid_input(format!("bad field index {o}"))),
            })
            .collect::<Result<_>>()?;
        let template_map: Option<Vec<Option<u16>>> = match &request.new_templates {
            None => None,
            Some(map) => {
                if old.is_cloze() || new.is_cloze() || map.len() != new.templates.len() {
                    return Err(AppError::invalid_input(
                        "template mapping doesn't match the note types",
                    ));
                }
                Some(
                    map.iter()
                        .map(|o| match o {
                            None => Ok(None),
                            Some(o) => u16::try_from(*o)
                                .ok()
                                .filter(|&i| usize::from(i) < old.templates.len())
                                .map(Some)
                                .ok_or_else(|| {
                                    AppError::invalid_input(format!("bad template index {o}"))
                                }),
                        })
                        .collect::<Result<_>>()?,
                )
            }
        };
        // Without a mapping, ords are kept where the new note type has them (cloze targets keep
        // every ord: they are cloze numbers); the rest are deleted.
        self.set_schema_modified()?;
        let now = self.now_secs();
        let deck_id = self.current_deck_id()?;
        for &nid in &request.note_ids {
            let mut note = self.require_note(nid)?;
            if note.notetype_id != old.id {
                return Err(AppError::invalid_input(format!(
                    "note {nid} is not of note type {}",
                    old.id
                )));
            }
            note.fields = remap_fields(&note.fields, &field_map);
            note.notetype_id = new.id;
            note.mtime = now;
            note.usn = Usn::PENDING;
            self.update_note_only(&note)?;

            let new_len = if new.is_cloze() {
                usize::MAX
            } else {
                new.templates.len()
            };
            for mut card in self.get_cards_of_note(nid)? {
                let target = match &template_map {
                    Some(map) => map
                        .iter()
                        .position(|o| *o == Some(card.template_idx))
                        .and_then(|i| u16::try_from(i).ok()),
                    None => Some(card.template_idx).filter(|&o| usize::from(o) < new_len),
                };
                match target {
                    None => {
                        self.storage.remove_card_with_grave(card.id, Usn::PENDING)?;
                    }
                    Some(ord) => {
                        card.template_idx = ord;
                        self.update_card(&card)?;
                    }
                }
            }
            self.generate_cards_for_note(&note, deck_id)?;
        }
        Ok(())
    }
}
