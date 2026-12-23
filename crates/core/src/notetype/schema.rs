//! Note type schema operations (P02.08; ANALYSIS §11, §23).
//!
//! A port of Anki's rslib/src/notetype/schemachange.rs and notetypechange.rs. Incoming field and
//! template `ord`s are the item's position in the stored note type (`None` = new), exactly like
//! Anki's `NoteField.ord` / `CardTemplate.ord` on save:
//! - fields added/removed/reordered → every note's `flds` is rewritten (and `sfld`/`csum`);
//! - a renamed or removed field is renamed/removed in every template and browser format, which
//!   are re-serialised, and a side left without a field gets the first one (Anki, §11.7);
//! - templates removed → their cards are deleted; reordered → card ords are remapped (normal
//!   note types only; cloze ords are cloze numbers);
//! - `config.sort_field_idx` is the sort field's position in the incoming note type (what the
//!   manager sends), not its original `ord`; a changed sort field recomputes `sfld`;
//! - any field/template add/remove/reorder bumps `col.scm` (full sync, ANALYSIS §23).
//!
//! Afterwards missing cards are generated for every note (additive, ANALYSIS §11.5).

use std::collections::HashMap;

use crate::collection::Collection;
use crate::error::{AppError, Result};
use crate::ids::{CardId, DeckId, NoteId, NotetypeId, Usn};
use crate::notes::Note;
use crate::progress::JobContext;
use crate::template::ParsedTemplate;
use crate::time::TimestampSecs;

use super::check::{OrdChanges, checked_ords, ord_changes, saved_sort_idx};
use super::{ChangeNotetypeRequest, Notetype, NotetypeChangeDefaults};

/// Who saves a note type through [`Collection::update_notetype_schema`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SchemaSave {
    /// The user's own edit: template checks run; cards for every note into the current deck.
    UserOp,
    /// An `.apkg` import merging note types: no checks; cards only when a front changed.
    Import,
}

/// Anki's `default_field_map` / `default_template_map` (rslib/src/notetype/notetypechange.rs:
/// 122-210): for each new name the old item of the same name (exact, case-sensitive); the new
/// items left over take the unused old ones in order.
fn default_map(old: &[&str], new: &[&str]) -> Vec<Option<u32>> {
    let mut map: Vec<Option<usize>> = new
        .iter()
        .map(|name| old.iter().position(|o| o == name))
        .collect();
    let unused: Vec<usize> = (0..old.len())
        .filter(|&i| !map.contains(&Some(i)))
        .collect();
    for (gap, i) in map.iter_mut().filter(|o| o.is_none()).zip(unused) {
        *gap = Some(i);
    }
    map.into_iter()
        .map(|o| o.and_then(|i| u32::try_from(i).ok()))
        .collect()
}

/// Old field values rearranged into the new layout (`None` → empty).
fn remap_fields(old: &[String], map: &[Option<usize>]) -> Vec<String> {
    map.iter()
        .map(|o| o.and_then(|i| old.get(i)).cloned().unwrap_or_default())
        .collect()
}

/// Anki's `renamed_and_removed_fields` (rslib/src/notetype/mod.rs:530-556): old field name →
/// new name (`Some`, renamed) or `None` (removed). `stored` is the normalised incoming note type
/// whose field `i` was the original's field `field_map[i]` (`None` = new).
fn renamed_and_removed_fields(
    original: &Notetype,
    stored: &Notetype,
    field_map: &[Option<usize>],
) -> HashMap<String, Option<String>> {
    let mut fields = HashMap::new();
    for (i, old) in original.fields.iter().enumerate() {
        match field_map.iter().position(|o| *o == Some(i)) {
            None => {
                fields.insert(old.name.clone(), None);
            }
            Some(new_idx) => {
                if let Some(new) = stored.fields.get(new_idx)
                    && new.name != old.name
                {
                    fields.insert(old.name.clone(), Some(new.name.clone()));
                }
            }
        }
    }
    fields
}

/// Anki's `update_templates_for_renamed_and_removed_fields` (rslib/src/notetype/mod.rs:558-608),
/// run when some field was renamed or removed. Every side that parses, card templates and
/// browser formats alike, is renamed/pruned and re-serialised in standard `{{ }}` syntax; a
/// side that doesn't parse is left for the checks to refuse. Repair, with the first remaining
/// field: a front with no `{{…}}` replacement left (or, for cloze, no cloze) gets `{{first}}`
/// (`{{cloze:first}}`); a cloze back with no cloze gets `{{cloze:first}}`.
///
/// Deviation (ANALYSIS §11.7): an empty browser format means "use the card template", so it is
/// left empty; Anki parses "" as an empty template and appends the first field to it.
///
/// A template whose text changes is stamped `mtime = now`, `usn = -1`, like any edited one.
///
/// `Repair::No` (the draft lint) only renames and prunes, so a side left without a field or
/// cloze keeps that issue where the user can see it.
fn update_templates_for_renamed_and_removed_fields(
    notetype: &mut Notetype,
    fields: &HashMap<String, Option<String>>,
    now: TimestampSecs,
    repair: Repair,
) {
    let Some(first) = notetype.fields.first().map(|f| f.name.clone()) else {
        return;
    };
    let is_cloze = notetype.is_cloze();
    let rewrite = |text: &mut String, side: Side| {
        let Ok(mut parsed) = ParsedTemplate::from_text(text) else {
            return;
        };
        parsed.rename_and_remove_fields(fields);
        let missing_cloze = is_cloze && !parsed.contains_cloze_replacement();
        let missing = match side {
            Side::Front => missing_cloze || !parsed.contains_field_replacement(),
            Side::Back => missing_cloze,
        };
        if missing && repair == Repair::Yes {
            parsed.add_missing_field_replacement(&first, is_cloze);
        }
        *text = parsed.template_to_string();
    };
    for template in &mut notetype.templates {
        let before = template.config.clone();
        let config = &mut template.config;
        rewrite(&mut config.q_format, Side::Front);
        rewrite(&mut config.a_format, Side::Back);
        if !config.q_format_browser.is_empty() {
            rewrite(&mut config.q_format_browser, Side::Front);
        }
        if !config.a_format_browser.is_empty() {
            rewrite(&mut config.a_format_browser, Side::Back);
        }
        if template.config != before {
            template.mtime = now;
            template.usn = Usn::PENDING;
        }
    }
}

/// The note type `update_notetype` would check and write for `draft` over the saved `original`
/// (`field_map` = `ord_changes(original, draft)?.field_map`). Anki's `prepare_for_update` order:
/// normalise names/ords, take the sort field from the draft position, then rewrite the templates
/// for renamed/removed fields (with `Repair::Yes`, as save). Not yet checked (`check_templates`)
/// nor made unique by name. The draft check lints this copy with `Repair::No`
/// (LINT-SAVE-NORMALIZE), so it can't drift from save.
pub(super) fn prepared_for_save(
    original: &Notetype,
    draft: Notetype,
    field_map: &[Option<usize>],
    now: TimestampSecs,
    repair: Repair,
) -> Result<Notetype> {
    // The user op's sort field is a draft position, not storage's ord (SORTFIELD-REORDER-IDX).
    // Normalising keeps the field order, so the position still names the same field.
    let sort_field_idx = saved_sort_idx(&draft);
    let mut stored = draft;
    crate::storage::normalize_notetype_for_save(&mut stored, Some(original), now)?;
    stored.config.sort_field_idx = sort_field_idx;
    let renames = renamed_and_removed_fields(original, &stored, field_map);
    if !renames.is_empty() {
        update_templates_for_renamed_and_removed_fields(&mut stored, &renames, now, repair);
    }
    Ok(stored)
}

/// The user op's draft with a cloze type's templates past the first as stored: only the first
/// renders (Anki rslib/src/notetype/render.rs:62) and Anki's card layout edits no other, so the
/// user can neither add, change nor drop one (CLOZE-TEMPLATE-TRUNCATE). Not for the merge
/// import: Anki saves the package's type with all its templates there
/// (`update_or_merge_notetype`, rslib/src/import_export/package/apkg/import/notes.rs:244-252).
pub(super) fn with_stored_cloze_extras(original: &Notetype, mut draft: Notetype) -> Notetype {
    if original.is_cloze() && draft.is_cloze() {
        draft.templates.truncate(1);
        draft
            .templates
            .extend(original.templates.iter().skip(1).cloned());
    }
    draft
}

/// Whether the template rewrite adds the first field to a side a removed field left without a
/// field or cloze. Save does; the draft lint doesn't, so it can report the gap.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Repair {
    Yes,
    No,
}

/// Which side of a card type a template is (the repair differs).
#[derive(Clone, Copy)]
enum Side {
    Front,
    Back,
}

impl Collection {
    pub(crate) fn note_ids_of_notetype(&self, id: NotetypeId) -> Result<Vec<NoteId>> {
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

    pub(super) fn change_defaults_inner(
        &self,
        old: NotetypeId,
        new: NotetypeId,
    ) -> Result<NotetypeChangeDefaults> {
        let (old, new) = (self.require_nt(old)?, self.require_nt(new)?);
        let old_fields: Vec<&str> = old.fields.iter().map(|f| f.name.as_str()).collect();
        let new_fields: Vec<&str> = new.fields.iter().map(|f| f.name.as_str()).collect();
        let old_templates: Vec<&str> = old.templates.iter().map(|t| t.name.as_str()).collect();
        let new_templates: Vec<&str> = new.templates.iter().map(|t| t.name.as_str()).collect();
        Ok(NotetypeChangeDefaults {
            current_schema: self.schema_modified()?,
            new_fields: default_map(&old_fields, &new_fields),
            // Cloze ords are cloze numbers: nothing to map (notetypechange.rs:126-130).
            new_templates: (!old.is_cloze() && !new.is_cloze())
                .then(|| default_map(&old_templates, &new_templates)),
        })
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

    /// Saves `notetype` (incoming `ord` = the item's previous position, `None` = new), remapping
    /// notes' fields and cards' template ords. `mode` picks the user op's checks and card
    /// generation, or an import's (MERGE-NOTETYPES): Anki's importer saves with the checks
    /// skipped (`prepare_for_update(.., true)`, apkg/import/notes.rs:213-227) and generates
    /// missing cards only when a front changed, with no deck (`update_cards_for_changed_
    /// templates`, schemachange.rs:155-183). The import's card generation reports to `job` and
    /// stops when it is cancelled (the user op passes [`JobContext::none`]).
    pub(crate) fn update_notetype_schema(
        &mut self,
        notetype: &Notetype,
        mode: SchemaSave,
        job: &JobContext,
    ) -> Result<()> {
        let original = self.require_nt(notetype.id)?;
        // Anki's `prepare_for_update` order: normalise names/ords, rewrite the templates for
        // renamed/removed fields, check, and only then make the name unique and write. An Err
        // rolls the whole op back. Shared with the manager's draft check, so its full-sync
        // warning and template lint match what this does.
        let changes = ord_changes(&original, notetype)?;
        let now = self.now_secs();
        let draft = match mode {
            SchemaSave::UserOp => with_stored_cloze_extras(&original, notetype.clone()),
            SchemaSave::Import => notetype.clone(),
        };
        let stored = prepared_for_save(&original, draft, &changes.field_map, now, Repair::Yes)?;
        let schema_change = changes.schema_change();
        let OrdChanges {
            field_map,
            template_map,
            fields_changed,
            templates_changed,
            ..
        } = changes;
        if mode == SchemaSave::UserOp {
            super::validate::check_templates(&stored)?;
        }
        // Anki `should_generate_cards` (schemachange.rs:162-183): a front or the count changed.
        let fronts_changed = !stored
            .templates
            .iter()
            .map(|t| &t.config.q_format)
            .eq(original.templates.iter().map(|t| &t.config.q_format));
        let for_cardgen = (mode == SchemaSave::Import && fronts_changed).then(|| stored.clone());
        let sort_field_idx = stored.config.sort_field_idx;
        // The user op skips an unchanged type; the merge import always rewrites it
        // (`SaveMtime::Merged`, APKG-MERGE-NOTETYPE-REWRITE).
        let mtime = match mode {
            SchemaSave::UserOp => super::SaveMtime::Now,
            SchemaSave::Import => super::SaveMtime::Merged,
        };
        self.put_normalized_notetype(stored, &original, now, mtime, notetype)?;

        let sort_changed = field_map
            .get(usize::try_from(sort_field_idx).unwrap_or(usize::MAX))
            .copied()
            .flatten()
            != usize::try_from(original.config.sort_field_idx).ok();
        let note_ids = self.note_ids_of_notetype(notetype.id)?;
        if schema_change {
            self.set_schema_modified()?;
        }
        // Anki returns early when no field, sort field or template ord changed
        // (`update_notes_for_changed_fields`, schemachange.rs:76-94; `update_cards_for_changed_
        // templates`, :115-153): nothing per note to rewrite then.
        let per_note = fields_changed || sort_changed || templates_changed;
        for &nid in note_ids.iter().filter(|_| per_note) {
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
                        // No card type had this ord (an import can leave such a card): kept, and a
                        // card type added at its ord takes it over, as in Anki, which removes only
                        // ords `0..previous_len` (schemachange.rs:37).
                        None if old >= original.templates.len() => {}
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
        match mode {
            SchemaSave::UserOp => {
                // Anki passes no target deck here (rslib/src/notetype/cardgen.rs:286, from
                // schemachange.rs:158-161): no override or shared deck means Default.
                let deck_id = DeckId::DEFAULT;
                for nid in note_ids {
                    let note = self.require_note(nid)?;
                    self.generate_cards_for_note(&note, deck_id)?;
                }
            }
            SchemaSave::Import => {
                if let Some(held) = for_cardgen {
                    self.generate_cards_for_notetype_import(&held, job)?;
                }
            }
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
        self.add_notetype_with(
            &mut notetype,
            super::TemplateChecks::Run,
            super::SaveMtime::Now,
        )?;
        Ok(notetype.id)
    }

    pub(crate) fn remove_notetype_inner(&mut self, id: NotetypeId) -> Result<()> {
        self.require_nt(id)?;
        for nid in self.note_ids_of_notetype(id)? {
            self.storage.remove_note_with_cards(nid, Usn::PENDING)?;
        }
        self.storage.remove_notetype(id)?;
        self.clear_aux_config_for_notetype(id)?;
        self.set_schema_modified()?;
        // As Anki (rslib/src/notetype/mod.rs:806-812): none left -> stock Basic (template
        // checks skipped, as `skip_checks = true`); current is always reset to the first.
        let current = match self.storage.first_notetype_id()? {
            Some(first) => first,
            None => {
                let mut basic = super::stock::stock_notetype(super::StockNotetypeKind::Basic);
                self.add_notetype_inner(&mut basic)?;
                basic.id
            }
        };
        self.set_config(crate::config::ConfigKey::CurrentNotetypeId, &current)
    }

    /// Changes the note type of `request.note_ids`. `mode` picks the user op's rules or an
    /// import's (MERGE-NOTETYPES-b), which folds note types with Anki's
    /// `change_notetype_of_notes_inner` (rslib/src/notetype/notetypechange.rs:212-279):
    /// - template map: the user op refuses one with a cloze side; the import takes Anki's
    ///   `TemplateMap` (:46-70): a card whose ord the map names moves, one with an old ord the
    ///   map leaves out is deleted, any other (a cloze number, an orphan) stays as it is;
    /// - new cards: in both, to the new note type's "last deck added to", else Default
    ///   (`get_last_deck_added_to_for_notetype`, :265);
    /// - the schema is marked modified in both, as Anki (:222).
    ///
    /// The per-note loop (it generates cards) reports to `job` and stops when it is cancelled
    /// (the user op passes [`JobContext::none`]).
    pub(crate) fn change_notetype_inner(
        &mut self,
        request: &ChangeNotetypeRequest,
        mode: SchemaSave,
        job: &JobContext,
    ) -> Result<()> {
        if request.current_schema != self.schema_modified()? {
            return Err(super::notetype_changed());
        }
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
                // Anki's `TemplateMap::new` checks neither (a sibling of the other kind is folded
                // too, ANALYSIS §20.1); the user op refuses both.
                let user_op = mode == SchemaSave::UserOp;
                if user_op && (old.is_cloze() || new.is_cloze() || map.len() != new.templates.len())
                {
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
        let deck_id = self
            .last_deck_added_to_for_notetype(new.id)?
            .unwrap_or(DeckId::DEFAULT);
        for (i, &nid) in request.note_ids.iter().enumerate() {
            super::card_generation_tick(job, i, request.note_ids.len())?;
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
                    Some(map) => match map.iter().position(|o| *o == Some(card.template_idx)) {
                        Some(i) => u16::try_from(i).ok(),
                        // Anki keeps an ord its map doesn't cover (`TemplateMap.removed` is
                        // `0..old_template_count` minus the mapped ones).
                        None if mode == SchemaSave::Import
                            && usize::from(card.template_idx) >= old.templates.len() =>
                        {
                            Some(card.template_idx)
                        }
                        None => None,
                    },
                    None => Some(card.template_idx).filter(|&o| usize::from(o) < new_len),
                };
                match target {
                    None => {
                        self.storage.remove_card_with_grave(card.id, Usn::PENDING)?;
                    }
                    // Anki rewrites only the remapped cards (`rewrite_remapped_cards`, :313-334).
                    Some(ord) if mode == SchemaSave::Import && ord == card.template_idx => {}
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
