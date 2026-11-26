//! `.apkg`, `.colpkg` and CSV/TSV (ANALYSIS §20 RULE). Protobuf decoding lives only here.
//!
//! Owner: interop-parity (P08.01–P08.06). Contract: master.

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::collection::Collection;
use crate::error::Result;
use crate::ids::{DeckId, NoteId, NotetypeId};
use crate::ops::OpOutput;
use crate::progress::JobContext;

mod apkg;
mod colpkg;
mod export;
mod foreign;
pub(crate) mod package;
mod text;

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
    pub empty_first_field: Vec<LogNote>,
    pub found_notes: u32,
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
        package::PackageReader::open(path).map(|reader| reader.version())
    }

    /// Imports an `.apkg` (automatic backup first; progress + cancel).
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

    /// Exports the whole collection (+ media) as `.colpkg`.
    pub fn export_colpkg(
        &mut self,
        out_path: &Path,
        include_media: bool,
        legacy: bool,
        job: &JobContext,
    ) -> Result<()> {
        self.export_colpkg_file(out_path, include_media, legacy, job)
    }

    /// Reads a CSV's header and preview and proposes a mapping (ANALYSIS §20.2).
    ///
    /// `delimiter`/`notetype_id` override the header and auto-detection. Column numbers are
    /// 1-based. Reads only; nothing is created.
    pub fn get_csv_metadata(
        &mut self,
        path: &Path,
        delimiter: Option<CsvDelimiter>,
        notetype_id: Option<NotetypeId>,
    ) -> Result<CsvMetadata> {
        self.csv_metadata(path, delimiter, notetype_id)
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
    pub fn export_note_csv(
        &mut self,
        out_path: &Path,
        options: ExportNoteCsvOptions,
    ) -> Result<u32> {
        self.export_notes_csv(out_path, &options)
    }
}

/// Replaces the collection at `col_path` with the `.colpkg` at `colpkg` (the caller closes the
/// collection first and has backed it up). Returns the media files restored.
pub fn import_colpkg(
    colpkg: &Path,
    col_path: &Path,
    media_folder: &Path,
    job: &JobContext,
) -> Result<u32> {
    colpkg::restore_colpkg(colpkg, col_path, media_folder, job)
}
