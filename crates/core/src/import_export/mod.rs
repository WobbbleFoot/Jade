//! `.apkg`, `.colpkg` and CSV/TSV (ANALYSIS §20 RULE). Protobuf decoding lives only here.
//!
//! Owner: interop-parity (P08.01–P08.06). Contract: master.

use std::collections::HashSet;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::Result;
use crate::ids::{DeckId, NoteId, NotetypeId};
use crate::ops::OpOutput;
use crate::progress::JobContext;

mod apkg;
mod colpkg;
#[cfg(test)]
mod colpkg_atomic_tests;
#[cfg(test)]
mod colpkg_device_tests;
#[cfg(test)]
mod colpkg_guard_tests;
#[cfg(test)]
mod colpkg_media_name_tests;
mod export;
pub(crate) mod foreign;
#[cfg(test)]
mod media_name_parity_tests;
#[cfg(test)]
mod old_packages_tests;
mod other_store;
pub(crate) mod package;
#[cfg(test)]
mod progress_label_tests;
mod text;

/// The progress labels imports and exports report (IMPORT-PROGRESS-LABELS). Each is a key of
/// the import sheet's `PROGRESS` map (app/src/features/import/strings.ts); a label it doesn't
/// know shows a generic sentence. `IMPORTING_CARDS` is reported by an import's card generation
/// (`notetype::card_generation_tick`).
pub(crate) mod progress_label {
    pub(crate) const IMPORTING_NOTES: &str = "progress.importingNotes";
    pub(crate) const IMPORTING_CARDS: &str = "progress.importingCards";
    pub(crate) const IMPORTING_MEDIA: &str = "progress.importingMedia";
    pub(crate) const EXPORTING_NOTES: &str = "progress.exportingNotes";
    pub(crate) const EXPORTING_MEDIA: &str = "progress.exportingMedia";
}

/// `.apkg` package versions (ANALYSIS §20.1).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum PackageVersion {
    /// `collection.anki2`, schema 11, JSON media map.
    Legacy1,
    /// `collection.anki21`, schema 11, JSON media map.
    Legacy2,
    /// `collection.anki21b`, schema 18, zstd, protobuf media map.
    Latest,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum UpdateCondition {
    IfNewer,
    Always,
    Never,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ImportAnkiPackageOptions {
    pub merge_notetypes: bool,
    pub update_notes: UpdateCondition,
    pub update_notetypes: UpdateCondition,
    pub with_scheduling: bool,
    pub with_deck_configs: bool,
}

impl Default for ImportAnkiPackageOptions {
    fn default() -> Self {
        Self {
            merge_notetypes: false,
            update_notes: UpdateCondition::IfNewer,
            update_notetypes: UpdateCondition::IfNewer,
            with_scheduling: true,
            with_deck_configs: true,
        }
    }
}

/// One note in the import log, with a short first-field preview.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct LogNote {
    pub id: NoteId,
    pub preview: String,
}

/// What an import did (shown on the import result screen).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ImportLog {
    pub new: Vec<LogNote>,
    pub updated: Vec<LogNote>,
    pub duplicate: Vec<LogNote>,
    pub conflicting: Vec<LogNote>,
    pub first_field_match: Vec<LogNote>,
    pub missing_notetype: Vec<LogNote>,
    /// Text rows naming a deck id that isn't a normal deck: skipped, like Anki's
    /// `missing_deck` (`rslib/src/import_export/text/import.rs:257-267`).
    pub missing_deck: Vec<LogNote>,
    pub empty_first_field: Vec<LogNote>,
    pub found_notes: u32,
    /// Values normalised while reading, so nothing changes silently (A-P08.02, CCR-17):
    /// negative counters clamped, fractional and out-of-range values replaced, Easy Days lists reset, deck names cleaned up (A-Q20), note
    /// field counts fixed.
    pub fixed_values: u32,
    /// Add-on data (`other`) blobs dropped for being over 64 KiB (A-P08.04, CCR-17).
    pub dropped_other: u32,
    /// The backup taken before this import (CCR-17). Core can't take it (no backup folder in
    /// the import API); the app layer runs `maybe_backup(.., true)` first and fills this in.
    // In commands/import.rs `after_backup`, which builds it off the collection lock with
    // `start_backup(.., true)`. (`///` lines here are copied into the TypeScript bindings.)
    pub backup_path: Option<String>,
}

/// A kind of value the importer fixed or dropped (counted into [`ImportLog`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub(crate) enum ImportFixKind {
    /// A negative interval, ease, review/lapse count, step count or answer time set to 0.
    NegativeValueClamped,
    /// A fractional interval or time stamp cut to a whole number, or a due, answer time or review
    /// type that can't be read set to 0.
    OddValueReplaced,
    /// An Easy Days list without 7 entries reset to all 100%.
    EasyDaysReset,
    /// A preset option holding NaN or an infinity reset to its default (a list counts as one).
    PresetValueReset,
    /// A deck name with empty `::` parts or extra spaces cleaned up (A-Q20).
    DeckNameNormalized,
    /// A name of more than 1,000 characters shortened (NAME-CAP).
    NameShortened,
    /// A note's field count adjusted to its note type.
    NoteFieldCountFixed,
    /// Add-on data (`other`) over the 64 KiB cap dropped (A-P08.04).
    AddonDataDropped,
}

impl ImportLog {
    /// Adds per-kind fix counts to `fixed_values` / `dropped_other`.
    pub(crate) fn add_fixes<'a>(
        &mut self,
        fixes: impl IntoIterator<Item = (&'a ImportFixKind, &'a u32)>,
    ) {
        for (kind, &n) in fixes {
            let total = if *kind == ImportFixKind::AddonDataDropped {
                &mut self.dropped_other
            } else {
                &mut self.fixed_values
            };
            *total = total.saturating_add(n);
        }
    }
}

/// Export scope.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum ExportScope {
    WholeCollection,
    /// A deck and its children.
    Deck(DeckId),
    Notes(Vec<NoteId>),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ExportAnkiPackageOptions {
    pub scope: ExportScope,
    pub with_scheduling: bool,
    pub with_deck_configs: bool,
    pub with_media: bool,
    /// Legacy (schema 11) format for old clients.
    pub legacy: bool,
}

/// CSV/TSV delimiter.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum CsvDelimiter {
    Tab,
    Comma,
    Semicolon,
    Pipe,
    Colon,
    Space,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum CsvDupeResolution {
    Update,
    Preserve,
    Duplicate,
}

/// Which existing notes a CSV row can match as a duplicate (`#match scope:`, CCR-6).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum CsvMatchScope {
    /// Notes of the same note type (Anki's default).
    #[default]
    Notetype,
    /// Notes of the same note type with a card in the row's deck.
    NotetypeAndDeck,
}

/// Parsed header + preview of a CSV file, with editable mapping (P08.06).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct CsvMetadata {
    pub delimiter: CsvDelimiter,
    pub is_html: bool,
    pub column_labels: Vec<String>,
    /// First rows for the preview.
    pub preview: Vec<Vec<String>>,
    pub notetype_id: Option<NotetypeId>,
    pub notetype_column: Option<u32>,
    pub deck_id: Option<DeckId>,
    pub deck_column: Option<u32>,
    pub tags_column: Option<u32>,
    pub guid_column: Option<u32>,
    /// For each notetype field, the source column (`None` = empty).
    pub field_columns: Vec<Option<u32>>,
    pub global_tags: Vec<String>,
    pub dupe_resolution: CsvDupeResolution,
    /// Duplicate matching scope (`#match scope:`).
    pub match_scope: CsvMatchScope,
    /// Deck to create for rows without a deck column when `deck_id` is `None` (a `#deck:` name
    /// that doesn't exist yet).
    pub deck_name: Option<String>,
}

/// The special columns of a CSV import, counted from 1 (`None`: no such column). Given to
/// `get_csv_metadata` they replace the header's.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct CsvRoleColumns {
    pub tags_column: Option<u32>,
    pub deck_column: Option<u32>,
    pub notetype_column: Option<u32>,
    pub guid_column: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ExportNoteCsvOptions {
    pub scope: ExportScope,
    pub with_html: bool,
    pub with_tags: bool,
    pub with_deck: bool,
    pub with_notetype: bool,
    pub with_guid: bool,
}

impl Collection {
    /// Detects the package version without importing.
    ///
    /// Opens the zip with the zip-slip and size checks of the full reader, then applies the
    /// ANALYSIS §20.1 detection order (`meta`, else `collection.anki21`, else
    /// `collection.anki2`) and checks that the matching collection file exists. Failures are
    /// [`AppErrorKind::ImportFailed`](crate::error::AppErrorKind::ImportFailed) with
    /// `details.reason` (`notAPackage`, `unsafePath`, `tooManyEntries`, `tooLarge`, `tooNew`,
    /// `missingCollection`, `corrupt`).
    pub fn inspect_package(path: &Path) -> Result<PackageVersion> {
        // Either kind of package: the import itself applies the `.apkg` limit.
        package::PackageReader::open_colpkg(path).map(|reader| reader.version())
    }

    /// Imports an `.apkg` (progress + cancel). Makes no backup: the caller takes one first (see
    /// [`ImportLog::backup_path`]).
    pub fn import_apkg(
        &mut self,
        path: &Path,
        options: ImportAnkiPackageOptions,
        job: &JobContext,
    ) -> Result<OpOutput<ImportLog>> {
        self.import_apkg_file(path, options, job)
    }

    /// Exports an `.apkg`; returns notes exported.
    pub fn export_apkg(
        &mut self,
        out_path: &Path,
        options: ExportAnkiPackageOptions,
        job: &JobContext,
    ) -> Result<u32> {
        self.export_apkg_file(out_path, &options, job)
    }

    /// Exports the whole collection (+ media) as `.colpkg`. Returns the media files left out
    /// because a package can't carry their names; Check Media renames most of them.
    pub fn export_colpkg(
        &mut self,
        out_path: &Path,
        include_media: bool,
        legacy: bool,
        job: &JobContext,
    ) -> Result<Vec<String>> {
        self.export_colpkg_file(out_path, include_media, legacy, job)
    }

    /// Reads a CSV's header and preview and proposes a mapping (ANALYSIS §20.2).
    ///
    /// `delimiter`/`notetype_id`/`columns` override the header and auto-detection; the fields are
    /// mapped around the special columns. Column numbers are 1-based. Reads only; nothing is
    /// created.
    pub fn get_csv_metadata(
        &mut self,
        path: &Path,
        delimiter: Option<CsvDelimiter>,
        notetype_id: Option<NotetypeId>,
        columns: Option<CsvRoleColumns>,
    ) -> Result<CsvMetadata> {
        self.csv_metadata(path, delimiter, notetype_id, columns)
    }

    /// Imports a CSV with the given mapping as one undoable op. Duplicates match existing
    /// notes by GUID (guid column) or first field within the note type.
    pub fn import_csv(
        &mut self,
        path: &Path,
        metadata: CsvMetadata,
        job: &JobContext,
    ) -> Result<OpOutput<ImportLog>> {
        self.import_csv_file(path, metadata, job)
    }

    /// Exports notes as TSV with Anki's header lines; returns notes written.
    ///
    /// Reports progress and honours cancellation through `job` (CCR-17); pass
    /// [`JobContext::none`] when there is no job.
    pub fn export_note_csv(
        &mut self,
        out_path: &Path,
        options: ExportNoteCsvOptions,
        job: &JobContext,
    ) -> Result<u32> {
        self.export_notes_csv(out_path, &options, job)
    }
}

impl Collection {
    /// The notes a deck-scoped export takes: one meaning of "this deck" for the `.apkg` and the
    /// CSV note export (EXPORT-SCOPE-MEANINGS, master option A). A note counts when one of its
    /// cards has its current deck (`did`) or its home deck (`odid`) in `deck_id` or a child,
    /// children matched unicase like the reference's `deck_id_with_children`
    /// (anki-ref rslib/src/storage/deck/mod.rs:245-254). Anki selects by `did` only; the `odid`
    /// side is Jade's documented superset (OPEN_QUESTIONS.md EXPORT-DECK-ODID).
    fn deck_scope_note_ids(&self, deck_id: DeckId) -> Result<HashSet<NoteId>> {
        let decks: HashSet<i64> = self
            .deck_and_child_ids(deck_id)?
            .into_iter()
            .map(|d| d.0)
            .collect();
        let mut stmt = self
            .storage
            .db()
            .prepare("SELECT nid, did, odid FROM cards")?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, i64>(2)?,
            ))
        })?;
        let mut out = HashSet::new();
        for row in rows {
            let (nid, did, odid) = row?;
            if decks.contains(&did) || decks.contains(&odid) {
                out.insert(NoteId(nid));
            }
        }
        Ok(out)
    }
}

/// `details.reason` of an [`import_colpkg`] that failed and could not put the old collection's
/// `-wal` back either: don't open the collection before [`undo_interrupted_restore`] has.
pub const NOT_PUT_BACK: &str = "notPutBack";

/// Undoes a restore that a crash or a power failure stopped just before the new collection got
/// its name: the old file's `-wal` and `-journal`, moved aside by then, can hold rows the old
/// file alone doesn't have. Also after [`NOT_PUT_BACK`]. Does nothing after any other end of a
/// restore.
///
/// Call it under the profile's lock, before anything opens or copies `col_path`; no connection
/// may be open on it. On an error (`details.reason = "unreadable"`) don't open the collection: it
/// would open without those rows.
pub fn undo_interrupted_restore(col_path: &Path) -> Result<()> {
    colpkg::undo_interrupted_restore(col_path)
}

/// What [`import_colpkg`] did.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct RestoredPackage {
    /// Media files restored.
    pub media_files: u32,
    /// As [`ImportLog::fixed_values`] (A-P08.02).
    pub fixed_values: u32,
    /// As [`ImportLog::dropped_other`] (A-P08.04).
    pub dropped_other: u32,
}

/// Replaces the collection at `col_path` with the `.colpkg` at `colpkg` (the caller closes the
/// collection first).
///
/// A-FIX-IMPORT-1: refuses (`AppErrorKind::Conflict`, details `{reason: "noVerifiedBackup"}`)
/// unless `backup` is the file the caller just wrote: its forced backup, or the raw copy
/// ([`crate::backup::keep_closed_copy`]) of a collection that can't be backed up. It must exist,
/// open as a package unless it is a raw copy, and have been written at or after `not_before`. The
/// existing collection is then left untouched. A `col_path` that does not exist yet, with nothing
/// beside it, has nothing to protect and skips the check.
///
/// The caller's lock doesn't bind other programs. If the file at `col_path` isn't the one that was
/// copied, or changes or appears before the new collection is in place, it is left as it is
/// (`Conflict`, `{reason: "changedMeanwhile"}`). Media may be restored by then.
pub fn import_colpkg(
    colpkg: &Path,
    col_path: &Path,
    media_folder: &Path,
    backup: &Path,
    not_before: crate::time::TimestampSecs,
    job: &JobContext,
) -> Result<RestoredPackage> {
    let before = colpkg::verify_fresh_backup(col_path, backup, not_before)?;
    colpkg::restore_colpkg(colpkg, col_path, &before, media_folder, job)
}
