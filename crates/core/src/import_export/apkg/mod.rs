//! Applying an `.apkg` to our collection (P08.03, ANALYSIS §20.1 import semantics).
//!
//! The package is read into an [`ImportSet`] (P08.02), media is copied first (files are not
//! transactional), then everything else is merged in one `transact(Op::Import)`:
//! note types → presets → decks → notes → cards → revlog. Foreign ids are kept when free and
//! remapped otherwise. Behaviour was checked against Anki 26.09.4 importing the same fixtures.
//!
//! Like Anki's importer (`rslib/src/import_export/package/apkg/import/`), this
//! never touches the `nextPos` counter; only Check Database raises it (A-NEXTPOS-IMPORT).

#[cfg(test)]
mod answers_tests;
#[cfg(test)]
mod card_ord_tests;
#[cfg(test)]
mod field_id_kept_tests;
#[cfg(test)]
mod field_id_tests;
#[cfg(test)]
mod merge_tests;
#[cfg(test)]
mod mtime_tests;
#[cfg(test)]
mod other_tests;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod update_tests;

use std::collections::{HashMap, HashSet};
use std::path::Path;

use super::foreign::{ImportSet, OtherKind};
use super::package::PackageReader;
use super::{ImportAnkiPackageOptions, ImportFixKind, ImportLog, LogNote, UpdateCondition};
use crate::cards::{Card, CardData, CardQueue, CardType};
use crate::collection::Collection;
use crate::decks::{Deck, DeckKind, NativeDeckName};
use crate::error::{AppError, Result};
use crate::ids::{CardId, DeckConfigId, DeckId, NoteId, NotetypeId, Usn};
use crate::notetype::Notetype;
use crate::ops::{Op, OpOutput};
use crate::progress::JobContext;
use crate::revlog::RevlogEntry;
use crate::text::rewrite_media_refs;
use crate::time::TimestampSecs;

/// Characters of the first field kept in an import-log preview.
const LOG_PREVIEW_CHARS: usize = 80;
/// `due` values above this are unix timestamps (Anki `is_unix_epoch_timestamp`).
const UNIX_TIMESTAMP_THRESHOLD: i32 = 1_000_000_000;

impl Collection {
    pub(super) fn import_apkg_file(
        &mut self,
        path: &Path,
        options: ImportAnkiPackageOptions,
        job: &JobContext,
    ) -> Result<OpOutput<ImportLog>> {
        let mut reader = PackageReader::open(path)?;
        let set = ImportSet::read_package(&mut reader)?;
        job.check_cancelled()?;
        if options.merge_notetypes {
            // Before any media is copied, so a refused merge leaves no files behind.
            check_merge_kinds(self, &set)?;
        }
        let renamed = self.import_package_media(&mut reader, &set, job)?;
        self.transact(Op::Import, |col| {
            Merger::new(col, &set, options, renamed)?.run(col, job)
        })
    }

    /// Copies package media into the media folder (dedupe by content; a clashing name gets a
    /// hash suffix). Returns `original name → stored name` for every renamed file.
    fn import_package_media(
        &mut self,
        reader: &mut PackageReader,
        set: &ImportSet,
        job: &JobContext,
    ) -> Result<HashMap<String, String>> {
        let mut renamed = HashMap::new();
        if set.media.is_empty() {
            return Ok(renamed);
        }
        let total = u32::try_from(set.media.len()).unwrap_or(u32::MAX);
        for (i, entry) in set.media.iter().enumerate() {
            job.check_cancelled()?;
            job.report(
                "importing.media",
                u32::try_from(i).unwrap_or(u32::MAX),
                Some(total),
            );
            // Entries missing from the zip are skipped, as in Anki.
            let Some(data) = reader.read_media(entry)? else {
                continue;
            };
            // `add_media_file` applies P07.01's `normalize_filename` (NFC etc.) and dedupes by
            // content; a name that normalises to nothing is skipped.
            let stored = match self.add_media_file(&entry.name, &data) {
                Ok(stored) => stored,
                Err(e) if e.kind == crate::error::AppErrorKind::InvalidInput => continue,
                Err(e) => return Err(e),
            };
            if stored != entry.name {
                renamed.insert(entry.name.clone(), stored);
            }
        }
        Ok(renamed)
    }
}

fn is_newer(condition: UpdateCondition, foreign: TimestampSecs, ours: TimestampSecs) -> bool {
    match condition {
        UpdateCondition::Always => true,
        UpdateCondition::Never => false,
        UpdateCondition::IfNewer => foreign > ours,
    }
}

/// Anki's rule for a note whose guid exists (`should_update`, `notes.rs:521-531`; its use in
/// `maybe_update_existing_note`, `:416-428`): the mtimes decide, never the content. `Always`
/// writes whenever they differ, so an older incoming note lowers the stored mtime, and an equal
/// mtime is a duplicate. A write takes the incoming note whole (`update_note`, `:461-482`),
/// mtime included, and logs it as updated even when nothing in it changed.
fn should_update_note(
    condition: UpdateCondition,
    existing: TimestampSecs,
    incoming: TimestampSecs,
) -> bool {
    match condition {
        UpdateCondition::IfNewer => existing < incoming,
        UpdateCondition::Always => existing != incoming,
        UpdateCondition::Never => false,
    }
}

/// Anki `equal_schema` (rslib/src/import_export/package/apkg/import/notes.rs:594-607): as many
/// fields and templates, matching pairwise by position. Two note types with the same id are
/// interchangeable only then (otherwise notes would land in the wrong fields).
fn equal_schema(a: &Notetype, b: &Notetype) -> bool {
    a.fields.len() == b.fields.len()
        && a.templates.len() == b.templates.len()
        && a.fields.iter().zip(&b.fields).all(|(x, y)| x.is_match(y))
        && a.templates
            .iter()
            .zip(&b.templates)
            .all(|(x, y)| x.is_match(y))
}

/// Anki `ImportError::NotetypeKindMergeConflict` (apkg/import/notes.rs:233-236): with merging
/// on, a package note type that notes use and that we have under the same id must be cloze on
/// both sides or on neither.
fn check_merge_kinds(col: &Collection, set: &ImportSet) -> Result<()> {
    let used: HashSet<NotetypeId> = set.notes.iter().map(|n| n.notetype_id).collect();
    for foreign in set.notetypes.iter().filter(|nt| used.contains(&nt.id)) {
        if let Some(ours) = col.storage.get_notetype(foreign.id)?
            && ours.is_cloze() != foreign.is_cloze()
        {
            return Err(AppError::import_failed(format!(
                "note type {} is a cloze type on one side only and can't be merged",
                ours.id
            ))
            .with_details(serde_json::json!({ "reason": "notetypeKindMergeConflict" })));
        }
    }
    Ok(())
}

/// Anki stores FSRS memory state rounded: stability to 4 decimals, difficulty to 3.
fn round_memory_state(data: &mut CardData) {
    fn round(v: f32, places: i32) -> f32 {
        let factor = 10f64.powi(places);
        ((f64::from(v) * factor).round() / factor) as f32
    }
    data.fsrs_stability = data.fsrs_stability.map(|s| round(s, 4));
    data.fsrs_difficulty = data.fsrs_difficulty.map(|d| round(d, 3));
}

fn log_note(id: NoteId, fields: &[String]) -> LogNote {
    LogNote {
        id,
        preview: crate::text::html_to_text_line(fields.first().map_or("", String::as_str))
            .chars()
            .take(LOG_PREVIEW_CHARS)
            .collect(),
    }
}

struct Merger<'a> {
    set: &'a ImportSet,
    /// Values fixed while reading and merging (A-P08.02), reported in the log.
    fixes: std::collections::BTreeMap<ImportFixKind, u32>,
    options: ImportAnkiPackageOptions,
    renamed: HashMap<String, String>,
    /// Review-day shift: our `days_elapsed` minus the source's at the same instant.
    day_delta: i32,
    notetypes: HashMap<NotetypeId, NotetypeId>,
    presets: HashMap<DeckConfigId, DeckConfigId>,
    decks: HashMap<DeckId, DeckId>,
    notes: HashMap<NoteId, NoteId>,
    cards: HashMap<CardId, CardId>,
    /// Foreign note index → new-card position when scheduling is dropped.
    note_positions: HashMap<NoteId, i32>,
    /// Merged note types (foreign id): for each field position of the merged type, the field
    /// of the package's note it takes (Anki `remapped_fields`, apkg/import/notes.rs:30, :302-308).
    remapped_fields: HashMap<NotetypeId, Vec<Option<u32>>>,
    /// Merged note types (foreign id): package template ord → merged ord (Anki
    /// `remapped_templates`, notes.rs:45, :309-321).
    remapped_templates: HashMap<NotetypeId, HashMap<u16, u16>>,
    log: ImportLog,
}

impl<'a> Merger<'a> {
    fn new(
        col: &Collection,
        set: &'a ImportSet,
        options: ImportAnkiPackageOptions,
        renamed: HashMap<String, String>,
    ) -> Result<Self> {
        let ours = col.timing_today()?;
        let theirs = crate::scheduler::timing::sched_timing(
            set.crt,
            col.get_config::<i32>(crate::config::ConfigKey::CreationOffset)?,
            ours.now,
            col.clock().local_offset_mins_at(ours.now),
            col.rollover_hour()?,
        )?;
        let day_delta = i64::from(ours.days_elapsed) - i64::from(theirs.days_elapsed);
        Ok(Self {
            set,
            options,
            renamed,
            day_delta: i32::try_from(day_delta).unwrap_or(0),
            notetypes: HashMap::new(),
            presets: HashMap::new(),
            decks: HashMap::new(),
            notes: HashMap::new(),
            cards: HashMap::new(),
            note_positions: HashMap::new(),
            remapped_fields: HashMap::new(),
            remapped_templates: HashMap::new(),
            log: ImportLog::default(),
            fixes: set.fixes.clone(),
        })
    }

    fn fix(&mut self, kind: ImportFixKind) {
        let n = self.fixes.entry(kind).or_default();
        *n = n.saturating_add(1);
    }

    fn run(mut self, col: &mut Collection, job: &JobContext) -> Result<ImportLog> {
        self.import_notetypes(col)?;
        job.check_cancelled()?;
        if self.options.with_deck_configs {
            self.import_presets(col)?;
        }
        self.import_decks(col)?;
        job.check_cancelled()?;
        self.import_notes(col, job)?;
        self.import_cards(col, job)?;
        if self.options.with_scheduling {
            self.import_revlog(col)?;
        }
        self.log.found_notes = u32::try_from(self.set.notes.len()).unwrap_or(u32::MAX);
        self.log.add_fixes(&self.fixes);
        Ok(self.log)
    }

    /// Anki `import_notetypes` without merging (rslib/src/import_export/package/apkg/import/
    /// notes.rs:138-180): every incoming note type records its own id as `original_id`. Same id
    /// and an equal schema → reuse (updated per option). A different schema → the copy an
    /// earlier import made (`original_id` = this id, equal schema; `get_previously_duplicated_
    /// notetype`, notes.rs:183-192) is reused and updated per option; with none, a copy under
    /// a new id. Our note types are read once, before this import adds any (Anki's
    /// `target_notetypes`).
    fn import_notetypes(&mut self, col: &mut Collection) -> Result<()> {
        // Only note types that notes use, like Anki's exporter/importer.
        let used: HashSet<NotetypeId> = self.set.notes.iter().map(|n| n.notetype_id).collect();
        let mut ours_before = Vec::new();
        for entry in col.get_notetype_names()? {
            if let Some(nt) = col.storage.get_notetype(entry.id)? {
                ours_before.push(nt);
            }
        }
        // Id order, as Anki's `get_all_notetypes`, so the earlier-copy search finds the same one.
        ours_before.sort_by_key(|nt: &Notetype| nt.id.0);
        for foreign in self.set.notetypes.iter().filter(|nt| used.contains(&nt.id)) {
            let mut incoming = foreign.clone();
            incoming.config.original_id = Some(foreign.id);
            let same_id = ours_before.iter().find(|nt| nt.id == foreign.id);
            let reuse = match same_id {
                Some(ours) if equal_schema(ours, &incoming) => Some(ours),
                Some(_) => ours_before.iter().find(|nt| {
                    nt.id != foreign.id
                        && nt.config.original_id == Some(foreign.id)
                        && equal_schema(nt, &incoming)
                }),
                None => None,
            };
            // An earlier non-merge import's copy of this type (original_id = its id) is folded
            // in by MERGE-NOTETYPES-b; until then such a type imports as without merging, so
            // the copy's notes are still updated.
            let has_copy = ours_before
                .iter()
                .any(|nt| nt.id != foreign.id && nt.config.original_id == Some(foreign.id));
            if self.options.merge_notetypes
                && !has_copy
                && let Some(ours) = same_id
            {
                let written = self.update_or_merge(col, incoming, ours.clone())?;
                if written {
                    // A-P08.04: the package's add-on data replaces ours with the note type.
                    let blob = self.set.others.get(OtherKind::Notetype, foreign.id.0);
                    col.set_other_blob(OtherKind::Notetype, foreign.id.0, blob)?;
                }
                self.notetypes.insert(foreign.id, foreign.id);
                continue;
            }
            let (target, written) = match (reuse, same_id) {
                (Some(ours), _) => {
                    let update =
                        is_newer(self.options.update_notetypes, incoming.mtime, ours.mtime);
                    if update {
                        let mut updated = incoming.clone();
                        updated.id = ours.id;
                        updated.name.clone_from(&ours.name);
                        col.update_notetype_inner(&updated)?;
                    }
                    (ours.id, update)
                }
                (None, Some(_)) => {
                    let mut copy = incoming.clone();
                    copy.id = NotetypeId(0);
                    col.add_notetype_inner(&mut copy)?;
                    (copy.id, true)
                }
                (None, None) => {
                    let mut copy = incoming.clone();
                    // A copy made earlier in this import may have taken this id (copies take the
                    // next id from the clock, as Anki's `add_notetype_with_remapped_id`,
                    // notes.rs:324-331). Anki's add then goes through
                    // `add_or_update_notetype_with_existing_id` (notetype/undo.rs:46-54) and
                    // overwrites that copy; we add under a fresh id instead, so neither is lost.
                    if col.storage.notetype_exists(copy.id.0)? {
                        copy.id = NotetypeId(0);
                    }
                    col.add_notetype_inner(&mut copy)?;
                    (copy.id, true)
                }
            };
            if written {
                // A-P08.04: the package's add-on data replaces ours with the note type.
                let blob = self.set.others.get(OtherKind::Notetype, foreign.id.0);
                col.set_other_blob(OtherKind::Notetype, target.0, blob)?;
            }
            self.notetypes.insert(foreign.id, target);
        }
        Ok(())
    }

    /// Anki `update_or_merge_notetype` (apkg/import/notes.rs:229-254), without the sibling
    /// folding (MERGE-NOTETYPES-b): each side gains the other's missing fields and templates
    /// (nothing is removed), the package's notes and cards are remapped to the merged layout,
    /// and the merged type is saved through the schema remap, so our notes and cards follow
    /// and the schema is marked modified (a full sync, as Anki). Returns whether the package's
    /// version was written (update per option) rather than ours merged.
    fn update_or_merge(
        &mut self,
        col: &mut Collection,
        mut incoming: Notetype,
        mut existing: Notetype,
    ) -> Result<bool> {
        // The cloze/normal conflict was refused before the import began (`check_merge_kinds`).
        incoming.merge(&existing);
        existing.merge(&incoming);
        self.record_remapped_ords(&incoming);
        let update = is_newer(
            self.options.update_notetypes,
            incoming.mtime,
            existing.mtime,
        );
        let write = if update {
            // Ords must be ours: they remap our notes' fields and cards' template ords.
            // The package's name, made unique on save, as Anki (`update_notetype` ->
            // `ensure_notetype_name_unique`, notes.rs:213-227, notetype/mod.rs:753-765).
            incoming.copy_ords(&existing);
            incoming
        } else {
            existing
        };
        // Same id on both sides (only same-id note types merge here).
        col.update_notetype_schema(&write, crate::notetype::SchemaSave::Import)?;
        Ok(update)
    }

    /// Anki `record_remapped_ords` (notes.rs:302-321) for one call per note type; the chaining
    /// of repeated calls (`combine_*_ords_maps`) comes with the sibling folding.
    fn record_remapped_ords(&mut self, incoming: &Notetype) {
        self.remapped_fields
            .insert(incoming.id, incoming.fields.iter().map(|f| f.ord).collect());
        let templates = incoming
            .templates
            .iter()
            .enumerate()
            .filter_map(|(new, t)| {
                let old = u16::try_from(t.ord?).ok()?;
                Some((old, u16::try_from(new).ok()?))
            })
            .collect();
        self.remapped_templates.insert(incoming.id, templates);
    }

    /// Presets keep their id; an existing one is replaced only when the foreign copy is newer.
    fn import_presets(&mut self, col: &mut Collection) -> Result<()> {
        for foreign in &self.set.presets {
            match col.get_deck_config(foreign.id)? {
                Some(ours) => {
                    if foreign.mtime > ours.mtime {
                        let mut updated = foreign.clone();
                        updated.usn = Usn::PENDING;
                        col.storage.put_deck_config(&updated)?;
                        let blob = self.set.others.get(OtherKind::Preset, foreign.id.0);
                        col.set_other_blob(OtherKind::Preset, foreign.id.0, blob)?;
                    }
                }
                None => {
                    let mut added = foreign.clone();
                    added.usn = Usn::PENDING;
                    col.storage.put_deck_config(&added)?;
                    let blob = self.set.others.get(OtherKind::Preset, foreign.id.0);
                    col.set_other_blob(OtherKind::Preset, foreign.id.0, blob)?;
                }
            }
            self.presets.insert(foreign.id, foreign.id);
        }
        Ok(())
    }

    /// Decks map by (normalised) name; missing ones are created with the foreign settings.
    /// Filtered decks stay filtered only when scheduling is imported.
    fn import_decks(&mut self, col: &mut Collection) -> Result<()> {
        let mut decks: Vec<&Deck> = self.set.decks.iter().collect();
        // Parents before children.
        decks.sort_by_key(|d| d.name.matches("::").count());
        for foreign in decks {
            let name = NativeDeckName::from_human_name(&foreign.name)
                .or_else(|_| NativeDeckName::from_human_name("Imported"))?;
            let human = name.human_name();
            // A-Q20: `A::::B` becomes `A::B` (empty parts dropped, parts trimmed).
            if human != foreign.name {
                self.fix(ImportFixKind::DeckNameNormalized);
            }
            let want_filtered = foreign.is_filtered() && self.options.with_scheduling;
            if let Some(existing) = col.get_deck_by_name(&human)?
                && existing.is_filtered() == want_filtered
            {
                self.decks.insert(foreign.id, existing.id);
                continue;
            }
            let id = self.add_deck(col, foreign, &human, want_filtered)?;
            let blob = self.set.others.get(OtherKind::Deck, foreign.id.0);
            col.set_other_blob(OtherKind::Deck, id.0, blob)?;
            self.decks.insert(foreign.id, id);
        }
        Ok(())
    }

    fn add_deck(
        &self,
        col: &mut Collection,
        foreign: &Deck,
        human: &str,
        filtered: bool,
    ) -> Result<DeckId> {
        // A same-named deck of the other kind: find a free name like Anki (`+` suffix).
        let mut name = human.to_owned();
        while col.get_deck_by_name(&name)?.is_some() {
            name.push('+');
        }
        let native = NativeDeckName::from_human_name(&name)?;
        if let Some(parent) = native.parent() {
            col.get_or_create_normal_deck(&parent.human_name())?;
        }
        let id = if filtered {
            let Collection {
                state,
                storage,
                clock,
                ..
            } = col;
            let id: DeckId = state
                .ids
                .next(clock.as_ref(), |candidate| storage.deck_exists(candidate))?;
            id
        } else {
            col.get_or_create_normal_deck(&name)?
        };
        let mut deck = foreign.clone();
        deck.id = id;
        deck.name = native.human_name();
        deck.mtime = col.now_secs();
        deck.usn = Usn::PENDING;
        deck.kind = match (&foreign.kind, filtered) {
            (DeckKind::Filtered(f), true) => DeckKind::Filtered(f.clone()),
            (DeckKind::Normal(n), _) => {
                let mut normal = n.clone();
                normal.config_id = self
                    .presets
                    .get(&n.config_id)
                    .copied()
                    .unwrap_or(DeckConfigId(1));
                DeckKind::Normal(normal)
            }
            (DeckKind::Filtered(_), false) => match col.get_deck(id)? {
                Some(created) => created.kind,
                None => return Err(AppError::not_found(format!("deck {id} not found"))),
            },
        };
        col.storage.put_deck(&native, &deck)?;
        Ok(id)
    }

    fn mapped_deck(&self, col: &Collection, foreign: DeckId) -> Result<DeckId> {
        match self.decks.get(&foreign) {
            Some(&id) => Ok(id),
            None => col.current_deck_id(),
        }
    }

    /// Notes match by GUID; new notes keep their id when free.
    fn import_notes(&mut self, col: &mut Collection, job: &JobContext) -> Result<()> {
        let total = u32::try_from(self.set.notes.len()).unwrap_or(u32::MAX);
        let mut position = 0i32;
        let existing_guids = col.note_guid_map()?;
        for (i, foreign) in self.set.notes.iter().enumerate() {
            job.check_cancelled()?;
            job.report(
                "importing.notes",
                u32::try_from(i).unwrap_or(u32::MAX),
                Some(total),
            );
            let mut note = foreign.clone();
            for field in &mut note.fields {
                if let Some(rewritten) = rewrite_media_refs(field, &self.renamed) {
                    *field = rewritten;
                }
            }
            // Anki `remap_notetype_and_fields` (notes.rs:406-413): a merged type's package note
            // takes its fields in the merged order (`reorder_fields`, schemachange.rs:187-196).
            if let Some(map) = self.remapped_fields.get(&foreign.notetype_id) {
                note.fields = map
                    .iter()
                    .map(|ord| {
                        ord.and_then(|o| note.fields.get(o as usize))
                            .cloned()
                            .unwrap_or_default()
                    })
                    .collect();
            }
            let Some(&notetype_id) = self.notetypes.get(&foreign.notetype_id) else {
                self.log
                    .missing_notetype
                    .push(log_note(NoteId(0), &note.fields));
                continue;
            };
            note.notetype_id = notetype_id;
            if let Some(nt) = col.get_notetype(notetype_id)? {
                let wanted = nt.fields.len().max(1);
                if note.fields.len() != wanted {
                    self.fix(ImportFixKind::NoteFieldCountFixed);
                }
                // Like Anki's `fix_field_count`: extra fields are appended to the last one.
                while note.fields.len() > wanted {
                    if let Some(extra) = note.fields.pop()
                        && let Some(last) = note.fields.last_mut()
                    {
                        last.push_str(&extra);
                    }
                }
                note.fields.resize(wanted, String::new());
            }
            match existing_guids.get(&note.guid) {
                Some(&GuidMeta {
                    id: existing_id,
                    mtime: existing_mtime,
                    notetype_id: existing_notetype,
                }) => {
                    let existing = col.get_note(existing_id)?.ok_or_else(|| {
                        AppError::not_found(format!("note {existing_id} not found"))
                    })?;
                    // Anki decides from the frozen map's notetype and mtime
                    // (`maybe_update_existing_note`, `notes.rs:422-433`), not from the note as
                    // an earlier row of this same package left it.
                    if existing_notetype != notetype_id {
                        self.log
                            .conflicting
                            .push(log_note(existing.id, &note.fields));
                        continue;
                    }
                    self.notes.insert(foreign.id, existing.id);
                    if should_update_note(self.options.update_notes, existing_mtime, note.mtime) {
                        note.id = existing.id;
                        note.tags = col.register_tags(&note.tags)?;
                        note.usn = Usn::PENDING;
                        col.update_note_only(&note)?;
                        self.log.updated.push(log_note(existing.id, &note.fields));
                    } else {
                        self.log
                            .duplicate
                            .push(log_note(existing.id, &existing.fields));
                    }
                }
                None => {
                    if col.storage.note_exists(note.id.0)? {
                        note.id = NoteId(0);
                    }
                    note.tags = col.register_tags(&note.tags)?;
                    note.usn = Usn::PENDING;
                    col.add_note_only(&mut note)?;
                    self.notes.insert(foreign.id, note.id);
                    self.log.new.push(log_note(note.id, &note.fields));
                }
            }
            position += 1;
            self.note_positions.insert(foreign.id, position);
        }
        Ok(())
    }

    /// Cards of imported notes that we don't have yet (same note + template).
    fn import_cards(&mut self, col: &mut Collection, job: &JobContext) -> Result<()> {
        let mut existing: HashMap<NoteId, HashSet<u16>> = HashMap::new();
        // Package note → package note type, for merged types' template remap.
        let note_types: HashMap<NoteId, NotetypeId> = if self.remapped_templates.is_empty() {
            HashMap::new()
        } else {
            self.set
                .notes
                .iter()
                .map(|n| (n.id, n.notetype_id))
                .collect()
        };
        for foreign in &self.set.cards {
            job.check_cancelled()?;
            let Some(&note_id) = self.notes.get(&foreign.note_id) else {
                continue;
            };
            // Anki `remap_template_index` (cards.rs:166-174).
            let template_idx = note_types
                .get(&foreign.note_id)
                .and_then(|ntid| self.remapped_templates.get(ntid))
                .and_then(|map| map.get(&foreign.template_idx))
                .copied()
                .unwrap_or(foreign.template_idx);
            let ords = match existing.entry(note_id) {
                std::collections::hash_map::Entry::Occupied(e) => e.into_mut(),
                std::collections::hash_map::Entry::Vacant(e) => e.insert(
                    col.get_cards_of_note(note_id)?
                        .iter()
                        .map(|c| c.template_idx)
                        .collect(),
                ),
            };
            if !ords.insert(template_idx) {
                continue;
            }
            let mut card = foreign.clone();
            card.note_id = note_id;
            card.template_idx = template_idx;
            card.deck_id = self.mapped_deck(col, foreign.deck_id)?;
            if self.options.with_scheduling {
                self.rebase_scheduling(col, &mut card)?;
            } else {
                let position = self
                    .note_positions
                    .get(&foreign.note_id)
                    .copied()
                    .unwrap_or(0);
                reset_to_new(&mut card, position);
            }
            if col.storage.card_exists(card.id.0)? {
                card.id = CardId(0);
            }
            col.add_card(&mut card)?;
            self.cards.insert(foreign.id, card.id);
        }
        Ok(())
    }

    fn rebase_scheduling(&self, col: &Collection, card: &mut Card) -> Result<()> {
        if card.original_deck_id.0 != 0 {
            card.original_deck_id = self.mapped_deck(col, card.original_deck_id)?;
        }
        // Day-number dues move to our day count; timestamps (intraday learning) and new-card
        // positions stay. Anki 26.09.4 also shifts filtered-deck review dues.
        let day_due = match card.queue {
            CardQueue::Review | CardQueue::DayLearn => true,
            CardQueue::New | CardQueue::Learn | CardQueue::PreviewRepeat => false,
            _ => card.ctype != CardType::New && card.due < UNIX_TIMESTAMP_THRESHOLD,
        };
        if day_due {
            card.due = card.due.saturating_add(self.day_delta);
        }
        if card.original_deck_id.0 != 0 && card.ctype == CardType::Review {
            card.original_due = card.original_due.saturating_add(self.day_delta);
        }
        round_memory_state(&mut card.data);
        Ok(())
    }

    /// Revlog rows of imported cards, deduplicated by id.
    fn import_revlog(&mut self, col: &mut Collection) -> Result<()> {
        for foreign in &self.set.revlog {
            let Some(&card_id) = self.cards.get(&foreign.card_id) else {
                continue;
            };
            if col.storage.revlog_exists(foreign.id.0)? {
                continue;
            }
            let entry = RevlogEntry {
                card_id,
                usn: Usn::PENDING,
                ..foreign.clone()
            };
            col.storage.put_revlog(&entry)?;
        }
        Ok(())
    }
}

/// Anki's import without scheduling: the card becomes new at the note's position.
fn reset_to_new(card: &mut Card, position: i32) {
    if card.original_deck_id.0 != 0 {
        // Out of a filtered deck: the home deck mapping already happened via `deck_id` when
        // the filtered deck became normal; keep the card where it is (Anki 26.09.4).
        card.original_deck_id = DeckId(0);
    }
    card.ctype = CardType::New;
    card.queue = CardQueue::New;
    card.due = position;
    card.interval = 0;
    card.ease_factor = 0;
    card.reps = 0;
    card.lapses = 0;
    card.remaining_steps = 0;
    card.original_due = 0;
    card.data = CardData::default();
}

/// What the import needs of a note already in the collection, read once up front.
#[derive(Debug, Clone, Copy)]
pub(super) struct GuidMeta {
    pub id: NoteId,
    pub mtime: TimestampSecs,
    pub notetype_id: NotetypeId,
}

impl Collection {
    /// Guid -> note, read once before an import's row loop, like Anki's `note_guid_map()`
    /// (`rslib/src/storage/note/mod.rs:358-363`, used at
    /// `rslib/src/import_export/package/apkg/import/notes.rs:338,347`; the CSV importer's
    /// `all_notes_by_guid()` is the same idea, `text/import.rs:205,331`). The map is NOT updated
    /// while the import runs: two incoming notes with one new guid are both added, and two
    /// incoming notes with a guid the collection holds both match the same target note.
    ///
    /// Anki collects `SELECT ... FROM notes` into a HashMap in rowid order, so a guid that the
    /// collection holds more than once resolves to the row scanned last. `ORDER BY id` makes
    /// that order explicit; later rows overwrite earlier ones on insert.
    pub(super) fn note_guid_map(&self) -> Result<HashMap<String, GuidMeta>> {
        #[cfg(test)]
        probe::map_built();
        let mut stmt = self
            .storage
            .db()
            .prepare("SELECT guid, id, mod, mid FROM notes ORDER BY id")?;
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                GuidMeta {
                    id: NoteId(row.get(1)?),
                    mtime: TimestampSecs(row.get(2)?),
                    notetype_id: NotetypeId(row.get(3)?),
                },
            ))
        })?;
        let mut map = HashMap::new();
        for row in rows {
            let (guid, meta) = row?;
            map.insert(guid, meta);
        }
        Ok(map)
    }

    /// One query per call: tests only (imports use [`Self::note_guid_map`]).
    #[cfg(test)]
    pub(super) fn note_id_by_guid(&self, guid: &str) -> Result<Option<NoteId>> {
        probe::point_lookup();
        Ok(
            rusqlite::OptionalExtension::optional(self.storage.db().query_row(
                "SELECT id FROM notes WHERE guid = ?1",
                [guid],
                |row| row.get::<_, i64>(0),
            ))?
            .map(NoteId),
        )
    }
}

/// Test-only counters pinning that imports build the guid map once and never query per note.
#[cfg(test)]
pub(super) mod probe {
    use std::cell::Cell;

    thread_local! {
        static MAPS: Cell<u32> = const { Cell::new(0) };
        static POINT: Cell<u32> = const { Cell::new(0) };
    }

    pub(crate) fn reset() {
        MAPS.set(0);
        POINT.set(0);
    }
    pub(super) fn map_built() {
        MAPS.set(MAPS.get() + 1);
    }
    pub(super) fn point_lookup() {
        POINT.set(POINT.get() + 1);
    }
    pub(crate) fn maps_built() -> u32 {
        MAPS.get()
    }
    pub(crate) fn point_lookups() -> u32 {
        POINT.get()
    }
}
