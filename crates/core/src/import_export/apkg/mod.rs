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
mod cloze_templates_tests;
#[cfg(test)]
mod deck_clash_tests;
#[cfg(test)]
mod deck_update_tests;
#[cfg(test)]
mod field_id_kept_tests;
#[cfg(test)]
mod field_id_tests;
#[cfg(test)]
mod kind_flip_tests;
#[cfg(test)]
mod merge_tests;
#[cfg(test)]
mod mtime_tests;
#[cfg(test)]
mod nosched_import_tests;
#[cfg(test)]
mod other_tests;
#[cfg(test)]
mod preset_tests;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod timing_tests;
#[cfg(test)]
mod update_tests;

use std::collections::{HashMap, HashSet};
use std::path::Path;

use super::export::{SYSTEM_TAGS, reset_card};
use super::foreign::{ImportSet, OtherKind};
use super::package::PackageReader;
use super::{ImportAnkiPackageOptions, ImportFixKind, ImportLog, LogNote, UpdateCondition};
use crate::cards::{Card, CardData, CardQueue, CardType};
use crate::collection::Collection;
use crate::decks::{DayLimit, Deck, DeckCommon, DeckKind, NativeDeckName, NormalDeck};
use crate::error::{AppError, Result};
use crate::ids::{CardId, DeckConfigId, DeckId, NoteId, NotetypeId, Usn};
use crate::notetype::{ChangeNotetypeRequest, Notetype, SaveMtime, SchemaSave};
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
        let mut set = ImportSet::read_package(&mut reader, job)?;
        // Anki `maybe_upgrade_scheduler` (apkg/import/mod.rs:161-176).
        if set.cards.iter().any(|c| c.queue != CardQueue::New) {
            set.upgrade_to_v2_scheduler();
        }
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
                crate::import_export::progress_label::IMPORTING_MEDIA,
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

/// The merge-mode rule (Anki `should_update_notetype`, notes.rs:196-202): `Always` writes even
/// when the mtimes are equal.
fn is_newer(condition: UpdateCondition, foreign: TimestampSecs, ours: TimestampSecs) -> bool {
    match condition {
        UpdateCondition::Always => true,
        UpdateCondition::Never => false,
        UpdateCondition::IfNewer => foreign > ours,
    }
}

/// Anki `should_update` (`notes.rs:521-531`), for a note whose guid exists (its use in
/// `maybe_update_existing_note`, `:416-428`) and for a same-id note type in a non-merge import
/// (`update_or_duplicate_notetype`, `:174-178`): the mtimes decide, never the content. `Always`
/// writes whenever they differ, so an older incoming one lowers the stored mtime, and an equal
/// mtime is left alone. A note write takes the incoming note whole (`update_note`, `:461-482`),
/// mtime included, and logs it as updated even when nothing in it changed; a note type write
/// keeps the package's mtimes too (`SaveMtime::Package`).
fn should_update(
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
///
/// The kind (cloze or normal) is deliberately not compared, as in Anki (its `equal_schema`
/// ignores `config.kind`): without merging, a package type with our id and matching ids is
/// updated in place even when its kind differs (`update_or_duplicate_notetype`,
/// notes.rs:159-181; pinned by `kind_flip_tests.rs`). The user's own save refuses a kind change
/// (`notetype/check.rs:222` `ord_changes`); the import doesn't. With merging on, a kind
/// difference is refused before the import (`check_merge_kinds`).
fn equal_schema(a: &Notetype, b: &Notetype) -> bool {
    a.fields.len() == b.fields.len()
        && a.templates.len() == b.templates.len()
        && a.fields.iter().zip(&b.fields).all(|(x, y)| x.is_match(y))
        && a.templates
            .iter()
            .zip(&b.templates)
            .all(|(x, y)| x.is_match(y))
}

/// Anki `ImportError::NotetypeKindMergeConflict` (apkg/import/notes.rs:233-236, :375-377): with
/// merging on, a package note type that notes use and that we have under the same id must be
/// cloze on both sides or on neither, and so must the two types of a guid conflict (our note's,
/// the package note's), unless ours is a copy of the package's that gets folded into it first.
fn check_merge_kinds(col: &Collection, set: &ImportSet) -> Result<()> {
    let used: HashSet<NotetypeId> = set.notes.iter().map(|n| n.notetype_id).collect();
    for foreign in set.notetypes.iter().filter(|nt| used.contains(&nt.id)) {
        if let Some(ours) = col.storage.get_notetype(foreign.id)?
            && ours.is_cloze() != foreign.is_cloze()
        {
            return Err(kind_conflict(ours.id));
        }
    }
    let guids = col.note_guid_map()?;
    for (meta, foreign) in first_package_rows(set, &guids) {
        if meta.notetype_id == foreign.notetype_id {
            continue;
        }
        let (Some(ours), Some(theirs)) = (
            col.storage.get_notetype(meta.notetype_id)?,
            set.notetypes.iter().find(|nt| nt.id == foreign.notetype_id),
        ) else {
            continue;
        };
        let folded = ours.config.original_id == Some(theirs.id)
            && col.storage.notetype_exists(theirs.id.0)?;
        if !folded && ours.is_cloze() != theirs.is_cloze() {
            return Err(kind_conflict(ours.id));
        }
    }
    Ok(())
}

/// Each note of ours whose guid the package has, with the first package note that has it: that
/// row decides where our note goes when merging (Anki keys `notetype_conflicts` by type pair in
/// a HashMap, notes.rs:556-575, so with one guid on two package types its choice is unspecified;
/// Jade takes the import loop's order, :341-351). Later rows on another type are conflicts.
fn first_package_rows<'s>(
    set: &'s ImportSet,
    guids: &HashMap<String, GuidMeta>,
) -> Vec<(GuidMeta, &'s crate::notes::Note)> {
    let mut seen = HashSet::new();
    set.notes
        .iter()
        .filter_map(|note| {
            let meta = guids.get(&note.guid)?;
            seen.insert(meta.id).then_some((*meta, note))
        })
        .collect()
}

fn kind_conflict(id: NotetypeId) -> AppError {
    AppError::import_failed(format!(
        "note type {id} is a cloze type on one side only and can't be merged"
    ))
    .with_details(serde_json::json!({ "reason": "notetypeKindMergeConflict" }))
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
    /// Our study day and the source collection's at the same instant (day-limit correction).
    today: u32,
    source_today: u32,
    notetypes: HashMap<NotetypeId, NotetypeId>,
    presets: HashMap<DeckConfigId, DeckConfigId>,
    decks: HashMap<DeckId, DeckId>,
    notes: HashMap<NoteId, NoteId>,
    cards: HashMap<CardId, CardId>,
    /// Merged note types (foreign id): for each field position of the merged type, the field
    /// of the package's note it takes (Anki `remapped_fields`, apkg/import/notes.rs:30, :302-308).
    remapped_fields: HashMap<NotetypeId, Vec<Option<u32>>>,
    /// Merged note types (foreign id): package template ord → merged ord (Anki
    /// `remapped_templates`, notes.rs:45, :309-321).
    remapped_templates: HashMap<NotetypeId, HashMap<u16, u16>>,
    /// Our note types merged into another one, removed at the end if no note uses them (Anki
    /// `merged_notetypes`, notes.rs:38, `delete_merged_unused_notetypes` :509-517).
    merged_notetypes: std::collections::BTreeSet<NotetypeId>,
    /// Anki `unique_suffix` (decks.rs:28): the import's time in whole seconds, from our clock.
    deck_suffix: String,
    /// Anki `renamed_parents` (decks.rs:15): native "old\x1f" → "new\x1f" prefixes.
    renamed_parents: Vec<(String, String)>,
    log: ImportLog,
}

impl<'a> Merger<'a> {
    fn new(
        col: &Collection,
        set: &'a ImportSet,
        options: ImportAnkiPackageOptions,
        renamed: HashMap<String, String>,
    ) -> Result<Self> {
        // The package collection's own day, as Anki computes it on the opened package
        // (`gather.rs:42`, `scheduler/mod.rs:58-108`): its crt, creationOffset and rollover
        // (missing: 4), with our local offset now. A v1 package with scheduled cards is first
        // upgraded to v2, which sets a missing creationOffset to the local offset at crt
        // (`apkg/import/mod.rs:161-176`, `scheduler/upgrade.rs:110-122`). Gap: a v1 package
        // without scheduled cards keeps v1 timing (whole days since crt) in Anki; it is treated
        // as upgraded here (READ-SOURCE-TIMING, apkg_timing.json t7).
        let ours = col.timing_today()?;
        let creation_offset = match set.creation_offset {
            None if set.sched_v1 => Some(col.clock().local_offset_mins_at(set.crt)),
            offset => offset,
        };
        let theirs = crate::scheduler::timing::sched_timing(
            set.crt,
            creation_offset,
            ours.now,
            col.clock().local_offset_mins_at(ours.now),
            set.rollover.unwrap_or(crate::config::DEFAULT_ROLLOVER_HOUR),
        )?;
        let day_delta = i64::from(ours.days_elapsed) - i64::from(theirs.days_elapsed);
        Ok(Self {
            set,
            options,
            renamed,
            day_delta: i32::try_from(day_delta).unwrap_or(0),
            today: ours.days_elapsed,
            source_today: theirs.days_elapsed,
            notetypes: HashMap::new(),
            presets: HashMap::new(),
            decks: HashMap::new(),
            notes: HashMap::new(),
            cards: HashMap::new(),
            remapped_fields: HashMap::new(),
            remapped_templates: HashMap::new(),
            merged_notetypes: std::collections::BTreeSet::new(),
            deck_suffix: col.now_secs().0.to_string(),
            renamed_parents: Vec::new(),
            log: ImportLog::default(),
            fixes: set.fixes.clone(),
        })
    }

    fn fix(&mut self, kind: ImportFixKind) {
        let n = self.fixes.entry(kind).or_default();
        *n = n.saturating_add(1);
    }

    fn run(mut self, col: &mut Collection, job: &JobContext) -> Result<ImportLog> {
        self.import_notetypes(col, job)?;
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
    fn import_notetypes(&mut self, col: &mut Collection, job: &JobContext) -> Result<()> {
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
            if self.options.merge_notetypes
                && let Some(ours) = same_id
            {
                // Anki `get_sibling_notetypes` (notes.rs:257-263): the copies earlier non-merge
                // imports made of this type, in id order.
                let siblings = ours_before
                    .iter()
                    .filter(|nt| nt.id != foreign.id && nt.config.original_id == Some(foreign.id))
                    .map(|nt| nt.id)
                    .collect();
                let written = self.update_or_merge(col, incoming, ours.clone(), siblings, job)?;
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
                        should_update(self.options.update_notetypes, ours.mtime, incoming.mtime);
                    if update {
                        // The package's name, made unique on save, as Anki (`update_notetype`
                        // -> `ensure_notetype_name_unique`, notes.rs:213-227,
                        // notetype/mod.rs:721-738): a later deck version can undo a local rename.
                        let mut updated = incoming.clone();
                        updated.id = ours.id;
                        col.update_notetype_inner_with(&updated, job, SaveMtime::Package)?;
                    }
                    (ours.id, update)
                }
                (None, Some(_)) => {
                    let mut copy = incoming.clone();
                    copy.id = NotetypeId(0);
                    col.add_notetype_imported(&mut copy)?;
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
                    col.add_notetype_imported(&mut copy)?;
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

    /// Anki `update_or_merge_notetype` (apkg/import/notes.rs:229-254): our type first takes in
    /// the copies earlier non-merge imports made of it (`siblings`, `merge_all`; their kind is
    /// not checked, as Anki), then each side gains the other's missing fields and templates
    /// (nothing is removed), the package's notes and cards are remapped to the merged layout,
    /// and the merged type is saved through the schema remap, so our notes and cards follow
    /// and the schema is marked modified (a full sync, as Anki). Last, the siblings' notes move
    /// to it (`merge_sibling_notetypes`, :268-293). Returns whether the package's version was
    /// written (update per option) rather than ours merged.
    fn update_or_merge(
        &mut self,
        col: &mut Collection,
        mut incoming: Notetype,
        mut existing: Notetype,
        sibling_ids: Vec<NotetypeId>,
        job: &JobContext,
    ) -> Result<bool> {
        // As saved now: a sibling the package also holds may have been merged earlier in this
        // loop. (Deviation: Anki reads them from its snapshot taken before the import,
        // `target_notetypes`, notes.rs:257-263, and misses what that merge added.)
        let mut siblings = Vec::with_capacity(sibling_ids.len());
        for id in sibling_ids {
            siblings.extend(col.get_notetype(id)?);
        }
        // The cloze/normal conflict was refused before the import began (`check_merge_kinds`).
        for sibling in &siblings {
            existing.merge(sibling);
        }
        incoming.merge(&existing);
        existing.merge(&incoming);
        self.record_remapped_ords(incoming.id, &incoming);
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
        col.update_notetype_schema(&write, SchemaSave::Import, job)?;
        for mut sibling in siblings {
            sibling.merge(&write);
            let note_ids = col.note_ids_of_notetype(sibling.id)?;
            self.move_notes(col, &sibling, note_ids, write.id, job)?;
        }
        Ok(update)
    }

    /// Moves `note_ids` from our note type `from` (already merged with the target, so its ords
    /// say where each field and template goes) to `to`, and marks `from` for deletion if it ends
    /// up unused (Anki `change_notetype_of_notes_inner` as notes.rs:268-293 and :391-400 call it).
    fn move_notes(
        &mut self,
        col: &mut Collection,
        from: &Notetype,
        note_ids: Vec<NoteId>,
        to: NotetypeId,
        job: &JobContext,
    ) -> Result<()> {
        let request = ChangeNotetypeRequest {
            current_schema: col.schema_modified()?,
            note_ids,
            old_notetype_id: from.id,
            new_notetype_id: to,
            new_fields: from.fields.iter().map(|f| f.ord).collect(),
            new_templates: Some(from.templates.iter().map(|t| t.ord).collect()),
        };
        col.change_notetype_inner(&request, SchemaSave::Import, job)?;
        self.merged_notetypes.insert(from.id);
        Ok(())
    }

    /// Anki `record_remapped_ords` (notes.rs:302-321): package note type `key` (its foreign id)
    /// → for each position of `merged`, the package field it takes, and package template ord →
    /// merged ord. A second call for the same type chains onto the first
    /// (`combine_field_ords_maps` / `combine_template_ords_maps`, :533-555): `merged`'s ords are
    /// then positions in the type the first call produced.
    fn record_remapped_ords(&mut self, key: NotetypeId, merged: &Notetype) {
        let fields: Vec<Option<u32>> = merged.fields.iter().map(|f| f.ord).collect();
        match self.remapped_fields.get_mut(&key) {
            Some(old) => {
                *old = fields
                    .iter()
                    .map(|new| new.and_then(|o| old.get(o as usize).copied().flatten()))
                    .collect();
            }
            None => {
                self.remapped_fields.insert(key, fields);
            }
        }
        let new_ord_of = |old: u16| {
            merged
                .templates
                .iter()
                .position(|t| t.ord == Some(u32::from(old)))
                .and_then(|new| u16::try_from(new).ok())
        };
        match self.remapped_templates.get_mut(&key) {
            Some(old_map) => {
                for to in old_map.values_mut() {
                    *to = new_ord_of(*to).unwrap_or(*to);
                }
            }
            None => {
                let map = merged
                    .templates
                    .iter()
                    .enumerate()
                    .filter_map(|(new, t)| {
                        let old = u16::try_from(t.ord?).ok()?;
                        Some((old, u16::try_from(new).ok()?))
                    })
                    .collect();
                self.remapped_templates.insert(key, map);
            }
        }
    }

    /// Anki `resolve_notetype_conflicts` (notes.rs:356-403), before any note is imported: for
    /// every note of ours whose guid a package note has, on another note type than that note's,
    /// the two types are merged into the package's (as stored now), our notes move to it, and
    /// ours is marked for deletion. Only with merging on.
    fn resolve_notetype_conflicts(
        &mut self,
        col: &mut Collection,
        existing_guids: &HashMap<String, GuidMeta>,
        job: &JobContext,
    ) -> Result<()> {
        // (our type, package type's foreign id) -> our notes, in a fixed order; each note once.
        let mut conflicts: std::collections::BTreeMap<(NotetypeId, NotetypeId), Vec<NoteId>> =
            std::collections::BTreeMap::new();
        for (meta, foreign) in first_package_rows(self.set, existing_guids) {
            let Some(&target) = self.notetypes.get(&foreign.notetype_id) else {
                continue;
            };
            if meta.notetype_id != target {
                conflicts
                    .entry((meta.notetype_id, foreign.notetype_id))
                    .or_default()
                    .push(meta.id);
            }
        }
        for ((ours_id, foreign_id), note_ids) in conflicts {
            let Some(&target) = self.notetypes.get(&foreign_id) else {
                continue;
            };
            let missing = |id: NotetypeId| AppError::not_found(format!("note type {id} not found"));
            let mut existing = col.get_notetype(ours_id)?.ok_or_else(|| missing(ours_id))?;
            let mut incoming = col.get_notetype(target)?.ok_or_else(|| missing(target))?;
            if existing.is_cloze() != incoming.is_cloze() {
                return Err(kind_conflict(ours_id));
            }
            existing.merge(&incoming);
            incoming.merge(&existing);
            self.record_remapped_ords(foreign_id, &incoming);
            // Deviation: Anki saves `incoming` with `existing`'s ords against `existing` as the
            // original (:381-384), so the incoming type's own notes aren't remapped when the
            // merge adds a field, and real Anki then fails the import (InvalidInput;
            // gen_apkg_merge.py). Saved against itself, its notes follow its new layout.
            col.update_notetype_schema(&incoming, SchemaSave::Import, job)?;
            self.move_notes(col, &existing, note_ids, target, job)?;
        }
        Ok(())
    }

    /// Presets keep their id, and an existing one is never changed, however new the package's
    /// copy: Anki adds presets with INSERT OR IGNORE (rslib/src/import_export/package/apkg/import/
    /// decks.rs:44-50, storage/deckconfig/add_if_unique.sql). Ours keeps its add-on blob too.
    fn import_presets(&mut self, col: &mut Collection) -> Result<()> {
        for foreign in &self.set.presets {
            if col.get_deck_config(foreign.id)?.is_none() {
                let mut added = foreign.clone();
                added.usn = Usn::PENDING;
                col.storage.put_deck_config(&added)?;
                let blob = self.set.others.get(OtherKind::Preset, foreign.id.0);
                col.set_other_blob(OtherKind::Preset, foreign.id.0, blob)?;
            }
            self.presets.insert(foreign.id, foreign.id);
        }
        Ok(())
    }

    /// Decks map by (normalised) name: one of ours of the same kind is updated, a missing one is
    /// created with the foreign settings; today-limits are corrected first (Anki
    /// apkg/import/decks.rs:52-73). Filtered decks stay filtered only when scheduling is imported.
    /// A name taken by a deck of the other kind becomes "<name> <suffix>" and its subdecks
    /// follow; a deck under a filtered ancestor goes under a new normal "<ancestor> <suffix>"
    /// (decks.rs:75-88, :119-124, :148-166).
    fn import_decks(&mut self, col: &mut Collection) -> Result<()> {
        let mut decks = self.decks_to_import();
        // Parents before children.
        decks.sort_by_key(|d| d.name.matches("::").count());
        for foreign in decks {
            // Levels are limited before the lookup, so importing again finds the same deck.
            let mut name = NativeDeckName::from_human_name(&foreign.name)
                .or_else(|_| NativeDeckName::from_human_name("Imported"))?
                .limit_levels();
            // A-Q20: `A::::B` becomes `A::B` (empty parts dropped, parts trimmed).
            if name.human_name() != foreign.name {
                self.fix(ImportFixKind::DeckNameNormalized);
            }
            self.maybe_reparent(&mut name);
            let want_filtered = foreign.is_filtered() && self.options.with_scheduling;
            let mut incoming = foreign.clone();
            if !self.options.with_scheduling {
                // Anki `reset_decks` (import_export/gather.rs:113-136) clears every package deck's
                // study info, a filtered one's too; it only reaches a deck the import adds
                // (update_deck keeps ours).
                incoming.common = DeckCommon::default();
            }
            if let DeckKind::Normal(n) = &mut incoming.kind {
                if !self.options.with_scheduling {
                    // gather.rs:119-130.
                    n.extend_new = 0;
                    n.extend_review = 0;
                    (n.review_limit, n.new_limit) = (None, None);
                    (n.review_limit_today, n.new_limit_today) = (None, None);
                }
                self.correct_day_limits(n);
            }
            if let Some(existing) = col.get_deck_by_name(&name.human_name())? {
                if existing.is_filtered() == want_filtered {
                    self.decks.insert(foreign.id, existing.id);
                    self.update_deck(col, existing, &incoming)?;
                    continue;
                }
                self.uniquify(&mut name);
            }
            self.ensure_valid_first_existing_parent(col, &mut name)?;
            let id = self.add_deck(col, &incoming, name, want_filtered)?;
            // Without scheduling the add-on data is part of the cleared study info (`common.other`).
            let blob = if self.options.with_scheduling {
                self.set.others.get(OtherKind::Deck, foreign.id.0)
            } else {
                None
            };
            col.set_other_blob(OtherKind::Deck, id.0, blob)?;
            self.decks.insert(foreign.id, id);
        }
        Ok(())
    }

    /// Anki reads only the package decks holding its cards (with scheduling also each card's
    /// original deck) and their parents, and without scheduling never its Default (id 1)
    /// (`gather_decks(with_original = with_scheduling, skip_default = !with_scheduling)`,
    /// import_export/gather.rs:48, :261-300): an empty package deck is never imported. A parent
    /// missing from the package ends the walk up.
    fn decks_to_import(&self) -> Vec<&'a Deck> {
        let set = self.set;
        let with_scheduling = self.options.with_scheduling;
        let by_name: HashMap<unicase::UniCase<&str>, DeckId> = set
            .decks
            .iter()
            .map(|d| (unicase::UniCase::new(d.name.as_str()), d.id))
            .collect();
        let mut card_decks: HashSet<DeckId> = set.cards.iter().map(|c| c.deck_id).collect();
        if with_scheduling {
            card_decks.extend(
                set.cards
                    .iter()
                    .map(|c| c.original_deck_id)
                    .filter(|d| d.0 != 0),
            );
        }
        let mut keep = HashSet::new();
        for deck in set.decks.iter().filter(|d| card_decks.contains(&d.id)) {
            keep.insert(deck.id);
            let mut name = deck.name.as_str();
            while let Some((parent, _)) = name.rsplit_once("::") {
                match by_name.get(&unicase::UniCase::new(parent)) {
                    Some(&id) if keep.insert(id) => name = parent,
                    _ => break,
                }
            }
        }
        set.decks
            .iter()
            .filter(|d| (with_scheduling || d.id != DeckId::DEFAULT) && keep.contains(&d.id))
            .collect()
    }

    /// Anki `maybe_reparent` (decks.rs:75-88): the first renamed parent prefixing the name.
    fn maybe_reparent(&self, name: &mut NativeDeckName) {
        if let Some(new) = self.renamed_parents.iter().find_map(|(old, new)| {
            name.0
                .starts_with(old.as_str())
                .then(|| name.0.replacen(old.as_str(), new, 1))
        }) {
            name.0 = new;
        }
    }

    /// Anki `uniquify_name` (decks.rs:119-124, :170-173): "<name> <suffix>", children follow.
    fn uniquify(&mut self, name: &mut NativeDeckName) {
        let old = format!("{}\x1f", name.0);
        name.0 = format!("{} {}", name.0, self.deck_suffix);
        self.renamed_parents.push((old, format!("{}\x1f", name.0)));
    }

    /// Anki `ensure_valid_first_existing_parent` (decks.rs:148-166): when the closest existing
    /// ancestor is filtered, a normal "<ancestor> <suffix>" is added and the name moves under it.
    fn ensure_valid_first_existing_parent(
        &mut self,
        col: &mut Collection,
        name: &mut NativeDeckName,
    ) -> Result<()> {
        let mut ancestor = name.parent();
        while let Some(candidate) = ancestor {
            if let Some(id) = col.storage.get_deck_id(&candidate)? {
                if let Some((mut stored, deck)) = col.storage.get_deck(id)?
                    && deck.is_filtered()
                {
                    self.uniquify(&mut stored);
                    col.add_normal_deck_inner(stored)?;
                    self.maybe_reparent(name);
                }
                return Ok(());
            }
            ancestor = candidate.parent();
        }
        Ok(())
    }

    /// Anki `maybe_correct_day_limits` (apkg/import/decks.rs:88-107): a today-limit set on the
    /// source's today moves to ours; an older one stays in our past; on our day 0 it is dropped.
    fn correct_day_limits(&self, normal: &mut NormalDeck) {
        let fix = |limit: Option<DayLimit>| {
            let mut limit = limit?;
            if limit.today == self.source_today {
                limit.today = self.today;
            } else if self.today > 0 {
                limit.today = limit.today.min(self.today - 1);
            } else {
                return None;
            }
            Some(limit)
        };
        normal.new_limit_today = fix(normal.new_limit_today);
        normal.review_limit_today = fix(normal.review_limit_today);
    }

    /// Anki `update_deck` (apkg/import/decks.rs:126-138), whatever the update options: a normal
    /// deck takes the package's description (+ Markdown flag) when it has one, its preset when
    /// not the default, and each limit it sets (`update_normal_with_other` :186-197); a
    /// filtered deck takes the package's filtered settings whole. Saved like a deck edit
    /// (mtime now, usn pending) unless nothing changed.
    fn update_deck(&self, col: &mut Collection, existing: Deck, incoming: &Deck) -> Result<()> {
        let mut deck = existing.clone();
        match (&mut deck.kind, &incoming.kind) {
            (DeckKind::Normal(ours), DeckKind::Normal(theirs)) => {
                if !theirs.description.is_empty() {
                    ours.markdown_description = theirs.markdown_description;
                    ours.description.clone_from(&theirs.description);
                }
                let preset = self.presets.get(&theirs.config_id).copied();
                if let Some(preset) = preset.filter(|&p| p != DeckConfigId::DEFAULT) {
                    ours.config_id = preset;
                }
                ours.review_limit = theirs.review_limit.or(ours.review_limit);
                ours.new_limit = theirs.new_limit.or(ours.new_limit);
                ours.review_limit_today = theirs.review_limit_today.or(ours.review_limit_today);
                ours.new_limit_today = theirs.new_limit_today.or(ours.new_limit_today);
            }
            (DeckKind::Filtered(ours), DeckKind::Filtered(theirs)) => ours.clone_from(theirs),
            // A filtered package deck imported without scheduling is a blank normal deck in
            // Anki (gather.rs:132-137): nothing to take.
            _ => return Ok(()),
        }
        let name = NativeDeckName::from_human_name(&existing.name)?;
        col.update_deck_inner(&name, &existing, deck, name.clone())?;
        Ok(())
    }

    /// Anki `add_deck_inner` (decks/addupdate.rs:46-52): a taken name gets `+`, parents are
    /// matched (their stored case) or created; the deck then takes the package's settings.
    fn add_deck(
        &self,
        col: &mut Collection,
        foreign: &Deck,
        name: NativeDeckName,
        filtered: bool,
    ) -> Result<DeckId> {
        let id = col.add_normal_deck_inner(name)?;
        let Some((native, created)) = col.storage.get_deck(id)? else {
            return Err(AppError::not_found(format!("deck {id} not found")));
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
            (DeckKind::Filtered(_), false) => created.kind,
        };
        col.storage.put_deck(&native, &deck)?;
        Ok(id)
    }

    fn mapped_deck(&self, col: &Collection, foreign: DeckId) -> Result<DeckId> {
        match self.decks.get(&foreign) {
            Some(&id) => Ok(id),
            // Anki keeps an unmapped deck id (`remap_deck_ids`, apkg/import/cards.rs:157-163):
            // the package's Default, not imported without scheduling, is our Default.
            None if foreign == DeckId::DEFAULT => Ok(DeckId::DEFAULT),
            None => col.current_deck_id(),
        }
    }

    /// Notes match by GUID; new notes keep their id when free.
    fn import_notes(&mut self, col: &mut Collection, job: &JobContext) -> Result<()> {
        let total = u32::try_from(self.set.notes.len()).unwrap_or(u32::MAX);
        let existing_guids = col.note_guid_map()?;
        if self.options.merge_notetypes {
            self.resolve_notetype_conflicts(col, &existing_guids, job)?;
        }
        for (i, foreign) in self.set.notes.iter().enumerate() {
            job.check_cancelled()?;
            job.report(
                crate::import_export::progress_label::IMPORTING_NOTES,
                u32::try_from(i).unwrap_or(u32::MAX),
                Some(total),
            );
            let mut note = foreign.clone();
            if !self.options.with_scheduling {
                // Anki `remove_system_tags` on the package's notes (gather.rs:93-106).
                note.tags
                    .retain(|tag| !SYSTEM_TAGS.iter().any(|s| tag.eq_ignore_ascii_case(s)));
            }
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
                    // (`maybe_update_existing_note`, `notes.rs:415-427`), not from the note as
                    // an earlier row of this same package left it. Merging, the first row's note
                    // is already on its type (`resolve_notetype_conflicts`); a later row on
                    // another type is a conflict (Anki would write it over the note without
                    // remapping its cards).
                    let on_other_type = if self.options.merge_notetypes {
                        existing.notetype_id != notetype_id
                    } else {
                        existing_notetype != notetype_id
                    };
                    if on_other_type {
                        self.log
                            .conflicting
                            .push(log_note(existing.id, &note.fields));
                        continue;
                    }
                    self.notes.insert(foreign.id, existing.id);
                    if should_update(self.options.update_notes, existing_mtime, note.mtime) {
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
        }
        // Anki `delete_merged_unused_notetypes` (notes.rs:509-517).
        for &id in &self.merged_notetypes {
            if col.note_ids_of_notetype(id)?.is_empty() {
                col.remove_notetype_inner(id)?;
            }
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
        // Without scheduling, Anki resets the package's whole card set before importing any
        // (`gather_data(with_scheduling=false)`, apkg/import/mod.rs:126-145; `reset_cards`,
        // gather.rs:170-182): in id order (`set.cards` is read `ORDER BY id`, as
        // storage/card/mod.rs:593-601), a skipped card included, counting from the package's
        // nextPos (a missing or invalid one is 0, `get_config_default`, config/mod.rs:124-130,
        // :196-198). The target's nextPos is neither added nor raised (cards.rs:96-150).
        let cards: std::borrow::Cow<'a, [Card]> = if self.options.with_scheduling {
            let set: &'a ImportSet = self.set;
            std::borrow::Cow::Borrowed(&set.cards)
        } else {
            let mut position = self.package_next_pos();
            let mut cards = self.set.cards.clone();
            for card in &mut cards {
                if reset_card(card, position) {
                    position = position.wrapping_add(1);
                }
            }
            std::borrow::Cow::Owned(cards)
        };
        for foreign in cards.iter() {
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
            }
            if col.storage.card_exists(card.id.0)? {
                card.id = CardId(0);
            }
            col.add_card(&mut card)?;
            self.cards.insert(foreign.id, card.id);
        }
        Ok(())
    }

    /// The package collection's `nextPos` (`get_next_card_position`, config/mod.rs:196-198).
    fn package_next_pos(&self) -> u32 {
        self.set
            .extras
            .config
            .iter()
            .find(|(k, ..)| k == "nextPos")
            .and_then(|(.., v)| serde_json::from_str(v).ok())
            .unwrap_or(0)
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
