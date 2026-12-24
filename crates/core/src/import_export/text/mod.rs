//! CSV/TSV import and export (ANALYSIS §20.2, P08.06).
//!
//! Ported from Anki 26.09.4's text importer; expected outputs were checked with the official
//! `anki` Python package. Column numbers in [`CsvMetadata`] are 1-based, like Anki's header
//! directives (`#tags column:3`).

mod parse;

#[cfg(test)]
mod tests;

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::LazyLock;

use regex::Regex;

use super::{
    CsvDelimiter, CsvDupeResolution, CsvMetadata, CsvRoleColumns, ExportNoteCsvOptions,
    ExportScope, ImportLog, LogNote,
};
use crate::collection::Collection;
use crate::decks::Deck;
use crate::error::{AppError, Result};
use crate::ids::{DeckId, NoteId, NotetypeId};
use crate::limits::cut_name;
use crate::notes::{FIELD_SEPARATOR, Note};
use crate::notetype::Notetype;
use crate::ops::{Op, OpOutput};
use crate::progress::JobContext;
use parse::{Header, MatchScope};

use super::foreign::validate::in_range;
use super::package::tempfile::TempFile;

/// Rows shown in the import preview.
const PREVIEW_ROWS: usize = 5;
/// Characters of the first field kept in an import-log preview.
const LOG_PREVIEW_CHARS: usize = 80;

static HTML_TAG: LazyLock<Regex> =
    LazyLock::new(|| crate::text::regex(r"(?is)<!--.*?-->|</?[a-z][^>]*>"));
static MEDIA_TAG: LazyLock<Regex> = LazyLock::new(|| {
    crate::text::regex(r"(?i)<(?:img|audio|video|object)\b[^>]*>|\[sound:[^\]]*\]")
});

fn read_text(path: &Path) -> Result<String> {
    let bytes = std::fs::read(path)?;
    String::from_utf8(bytes).map_err(|_| {
        AppError::import_failed("the file is not UTF-8 text")
            .with_details(serde_json::json!({ "reason": "notUtf8" }))
    })
}

/// Header + body records with the delimiter resolved.
struct ParsedFile {
    header: Header,
    delimiter: CsvDelimiter,
    records: Vec<Vec<String>>,
}

fn parse_file(path: &Path, delimiter: Option<CsvDelimiter>) -> Result<ParsedFile> {
    let text = read_text(path)?;
    let (header, body) = parse::split_header(&text);
    let delimiter = delimiter.or(header.separator).unwrap_or_else(|| {
        let first = body
            .lines()
            .find(|l| !l.trim().is_empty() && !l.starts_with('#'))
            .unwrap_or("");
        parse::detect_delimiter(first)
    });
    let records = parse::parse_records(body, delimiter);
    Ok(ParsedFile {
        header,
        delimiter,
        records,
    })
}

/// Anki `htmlescape::encode_minimal` + newline → `<br>` for plain-text imports.
fn escape_plain(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#x27;"),
            _ => out.push(c),
        }
    }
    out.replace("\r\n", "<br>").replace('\n', "<br>")
}

/// Anki `html_to_text_line(html, preserve_media_filenames = false)`.
fn html_to_plain_line(html: &str) -> String {
    let without_media = MEDIA_TAG.replace_all(html, "");
    crate::text::html_to_text_line(&without_media).into_owned()
}

fn preview_of(first_field: &str) -> String {
    crate::text::html_to_text_line(first_field)
        .chars()
        .take(LOG_PREVIEW_CHARS)
        .collect()
}

fn log_note(id: NoteId, fields: &[String]) -> LogNote {
    LogNote {
        id,
        preview: preview_of(fields.first().map_or("", String::as_str)),
    }
}

/// 1-based column → 0-based index.
fn column_index(column: Option<u32>) -> Option<usize> {
    column
        .and_then(|c| usize::try_from(c).ok())
        .and_then(|c| c.checked_sub(1))
}

fn cell(record: &[String], column: Option<u32>) -> Option<&str> {
    column_index(column)
        .and_then(|i| record.get(i))
        .map(String::as_str)
}

/// Columns that hold note fields: everything but the notetype/deck/tags/guid columns.
fn data_columns(meta: &CsvMetadata, column_count: usize) -> Vec<u32> {
    let special: HashSet<u32> = [
        meta.notetype_column,
        meta.deck_column,
        meta.tags_column,
        meta.guid_column,
    ]
    .into_iter()
    .flatten()
    .collect();
    (1..=u32::try_from(column_count).unwrap_or(u32::MAX))
        .filter(|c| !special.contains(c))
        .collect()
}

/// Default field mapping: by label when any label names a field (case-insensitive), else
/// the data columns in order.
fn default_field_columns(
    notetype: &Notetype,
    meta: &CsvMetadata,
    column_count: usize,
) -> Vec<Option<u32>> {
    let data = data_columns(meta, column_count);
    let by_label = |name: &str| {
        data.iter().copied().find(|&c| {
            column_index(Some(c))
                .and_then(|i| meta.column_labels.get(i))
                .is_some_and(|label| unicase::eq(label.trim(), name))
        })
    };
    if notetype.fields.iter().any(|f| by_label(&f.name).is_some()) {
        notetype.fields.iter().map(|f| by_label(&f.name)).collect()
    } else {
        (0..notetype.fields.len())
            .map(|i| data.get(i).copied())
            .collect()
    }
}

impl Collection {
    fn notetype_by_name_or_id(&self, value: &str) -> Result<Option<Notetype>> {
        if let Some(nt) = self.get_notetype_by_name(value)? {
            return Ok(Some(nt));
        }
        match value.parse::<i64>() {
            Ok(id) => {
                // A-Q6: an id the UI can't hold exactly is an error, not a silent miss.
                in_range(|| format!("note type {value:?} in the CSV"), "id", id)?;
                self.get_notetype(NotetypeId(id))
            }
            Err(_) => Ok(None),
        }
    }

    /// Anki's `DeckIdsByNameOrId::get` (`rslib/src/import_export/text/import.rs:174-184`): normal
    /// decks only (`:149-160`); a number is an id first, then a deck named that number.
    fn deck_id_by_name_or_id(&self, value: &str) -> Result<Option<DeckId>> {
        let normal = |deck: Option<Deck>| deck.filter(|d| !d.is_filtered()).map(|d| d.id);
        match value.parse::<i64>() {
            Ok(id) => {
                in_range(|| format!("deck {value:?} in the CSV"), "id", id)?;
                match normal(self.get_deck(DeckId(id))?) {
                    Some(found) => Ok(Some(found)),
                    None => Ok(normal(self.get_deck_by_name(&id.to_string())?)),
                }
            }
            Err(_) => Ok(normal(self.get_deck_by_name(value)?)),
        }
    }

    fn default_notetype_id(&self) -> Result<Option<NotetypeId>> {
        if let Some(id) = self.current_notetype_id()?
            && self.get_notetype(id)?.is_some()
        {
            return Ok(Some(id));
        }
        Ok(self.get_notetype_names()?.first().map(|n| n.id))
    }

    pub(super) fn csv_metadata(
        &self,
        path: &Path,
        delimiter: Option<CsvDelimiter>,
        notetype_id: Option<NotetypeId>,
        columns: Option<CsvRoleColumns>,
    ) -> Result<CsvMetadata> {
        let ParsedFile {
            header,
            delimiter,
            records,
        } = parse_file(path, delimiter)?;
        let mut column_labels = header.column_labels(delimiter);
        let column_count = records
            .iter()
            .map(Vec::len)
            .max()
            .unwrap_or(0)
            .max(column_labels.len());
        column_labels.resize(column_count, String::new());
        // Rows padded to the column count, like Anki's preview.
        let preview: Vec<Vec<String>> = records
            .iter()
            .take(PREVIEW_ROWS)
            .map(|row| {
                let mut row = row.clone();
                row.resize(column_count.max(row.len()), String::new());
                row
            })
            .collect();
        let is_html = header.html.unwrap_or_else(|| {
            records
                .iter()
                .flatten()
                .any(|field| HTML_TAG.is_match(field))
        });
        let mut columns = columns.unwrap_or(CsvRoleColumns {
            tags_column: header.tags_column,
            deck_column: header.deck_column,
            notetype_column: header.notetype_column,
            guid_column: header.guid_column,
        });
        // A picked note type is for every row: it replaces the header's column, as in Anki
        // (`csv/metadata.rs:223-227`), so that column is a plain data column.
        if notetype_id.is_some() {
            columns.notetype_column = None;
        }
        let notetype_id = match notetype_id {
            Some(id) => Some(id),
            None if columns.notetype_column.is_some() => None,
            None => match header.notetype.as_deref() {
                Some(value) => match self.notetype_by_name_or_id(value)? {
                    Some(nt) => Some(nt.id),
                    None => self.default_notetype_id()?,
                },
                None => self.default_notetype_id()?,
            },
        };
        let deck_id = match (&header.deck, columns.deck_column) {
            (Some(value), _) => self.deck_id_by_name_or_id(value)?,
            (None, Some(_)) => None,
            // Never a filtered deck, which takes no new cards (csv/metadata.rs:222-229).
            (None, None) => Some(self.defaults_for_adding(None)?.deck_id),
        };
        let mut meta = CsvMetadata {
            delimiter,
            is_html,
            column_labels,
            preview,
            notetype_id,
            notetype_column: columns.notetype_column,
            deck_id,
            deck_column: columns.deck_column,
            tags_column: columns.tags_column,
            guid_column: columns.guid_column,
            field_columns: Vec::new(),
            global_tags: header.tags.clone(),
            dupe_resolution: header.dupe_resolution.unwrap_or(CsvDupeResolution::Update),
            match_scope: header.match_scope,
            deck_name: if deck_id.is_none() {
                header.deck.clone().filter(|name| !name.is_empty())
            } else {
                None
            },
        };
        if let Some(id) = notetype_id {
            let notetype = self.require_csv_notetype(id)?;
            meta.field_columns = default_field_columns(&notetype, &meta, column_count);
        }
        Ok(meta)
    }

    fn require_csv_notetype(&self, id: NotetypeId) -> Result<Notetype> {
        self.get_notetype(id)?
            .ok_or_else(|| AppError::not_found(format!("note type {id} not found")))
    }

    pub(super) fn import_csv_file(
        &mut self,
        path: &Path,
        meta: CsvMetadata,
        job: &JobContext,
    ) -> Result<OpOutput<ImportLog>> {
        // The header was read by `get_csv_metadata`; the (possibly edited) metadata wins.
        let ParsedFile { records, .. } = parse_file(path, Some(meta.delimiter))?;
        if let Some(id) = meta.notetype_id {
            self.require_csv_notetype(id)?;
        } else if meta.notetype_column.is_none() {
            return Err(AppError::invalid_input("choose a note type for the import"));
        }
        self.transact(Op::Import, |col| {
            let mut importer = CsvImporter {
                meta: &meta,
                existing_guids: col.note_guid_map()?,
                added: HashSet::new(),
                notetypes: HashMap::new(),
                decks: HashMap::new(),
                renamed_decks: 0,
                cut_tags: HashSet::new(),
                log: ImportLog::default(),
            };
            let total = u32::try_from(records.len()).unwrap_or(u32::MAX);
            for (i, record) in records.iter().enumerate() {
                job.check_cancelled()?;
                job.report(
                    crate::import_export::progress_label::IMPORTING_NOTES,
                    u32::try_from(i).unwrap_or(u32::MAX),
                    Some(total),
                );
                importer.import_record(col, record)?;
            }
            importer.log.found_notes = total;
            let cut_tags = u32::try_from(importer.cut_tags.len()).unwrap_or(u32::MAX);
            importer.log.fixed_values = importer.renamed_decks.saturating_add(cut_tags);
            Ok(importer.log)
        })
    }

    pub(super) fn export_notes_csv(
        &mut self,
        out_path: &Path,
        options: &ExportNoteCsvOptions,
        job: &JobContext,
    ) -> Result<u32> {
        let note_ids = self.note_ids_in_scope(&options.scope)?;
        let mut notes = Vec::with_capacity(note_ids.len());
        let mut notetypes: HashMap<NotetypeId, Notetype> = HashMap::new();
        for id in note_ids {
            let Some(note) = self.get_note(id)? else {
                continue;
            };
            if !notetypes.contains_key(&note.notetype_id) {
                let nt = self.require_csv_notetype(note.notetype_id)?;
                notetypes.insert(nt.id, nt);
            }
            notes.push(note);
        }
        let max_fields = notes.iter().map(|n| n.fields.len()).max().unwrap_or(0);

        let mut out = String::new();
        out.push_str("#separator:tab\n");
        out.push_str(&format!("#html:{}\n", options.with_html));
        let mut column = 0usize;
        for (enabled, name) in [
            (options.with_guid, "guid"),
            (options.with_notetype, "notetype"),
            (options.with_deck, "deck"),
        ] {
            if enabled {
                column += 1;
                out.push_str(&format!("#{name} column:{column}\n"));
            }
        }
        if options.with_tags {
            out.push_str(&format!("#tags column:{}\n", column + max_fields + 1));
        }
        let total = u32::try_from(notes.len()).unwrap_or(u32::MAX);
        for (i, note) in notes.iter().enumerate() {
            job.check_cancelled()?;
            job.report(
                crate::import_export::progress_label::EXPORTING_NOTES,
                u32::try_from(i).unwrap_or(u32::MAX),
                Some(total),
            );
            let mut row = Vec::new();
            if options.with_guid {
                row.push(note.guid.clone());
            }
            if options.with_notetype {
                row.push(
                    notetypes
                        .get(&note.notetype_id)
                        .map(|nt| nt.name.clone())
                        .unwrap_or_default(),
                );
            }
            if options.with_deck {
                row.push(self.deck_name_of_note(note.id)?);
            }
            for i in 0..max_fields {
                let field = note.fields.get(i).map_or("", String::as_str);
                row.push(if options.with_html {
                    field.to_owned()
                } else {
                    html_to_plain_line(field)
                });
            }
            if options.with_tags {
                row.push(note.tags.join(" "));
            }
            parse::write_record(&mut out, &row, CsvDelimiter::Tab);
        }
        // Written beside the target, then renamed over it, as a package: a full disk leaves an
        // older export as it was.
        let dir = out_path
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
        let (temp, mut file) = TempFile::create_in(dir, ".export-text")?;
        std::io::Write::write_all(&mut file, out.as_bytes())?;
        drop(file);
        temp.persist(out_path, true)?;
        Ok(u32::try_from(notes.len()).unwrap_or(u32::MAX))
    }

    fn note_ids_in_scope(&self, scope: &ExportScope) -> Result<Vec<NoteId>> {
        let db = self.storage.db();
        let ids: Vec<i64> = match scope {
            ExportScope::WholeCollection => {
                let mut stmt = db.prepare("SELECT id FROM notes ORDER BY id")?;
                stmt.query_map([], |row| row.get(0))?
                    .collect::<rusqlite::Result<_>>()?
            }
            ExportScope::Deck(deck_id) => {
                let mut nids: Vec<i64> = self
                    .deck_scope_note_ids(*deck_id)?
                    .into_iter()
                    .map(|n| n.0)
                    .collect();
                nids.sort_unstable();
                nids
            }
            ExportScope::Notes(ids) => ids.iter().map(|id| id.0).collect(),
        };
        Ok(ids.into_iter().map(NoteId).collect())
    }

    /// Home deck of the note's first card (lowest ordinal).
    fn deck_name_of_note(&self, id: NoteId) -> Result<String> {
        let did: Option<i64> = rusqlite::OptionalExtension::optional(self.storage.db().query_row(
            "SELECT CASE WHEN odid != 0 THEN odid ELSE did END FROM cards WHERE nid = ?1 \
             ORDER BY ord LIMIT 1",
            [id.0],
            |row| row.get(0),
        ))?;
        Ok(match did {
            Some(did) => self
                .get_deck(DeckId(did))?
                .map(|d| d.name)
                .unwrap_or_default(),
            None => String::new(),
        })
    }

    /// Existing notes of `notetype_id` whose stripped first field equals `stripped`.
    fn first_field_matches(
        &self,
        notetype_id: NotetypeId,
        stripped: &str,
        deck: Option<DeckId>,
    ) -> Result<Vec<NoteId>> {
        let csum = crate::text::checksum_of_stripped(stripped);
        let db = self.storage.db();
        let mut stmt =
            db.prepare("SELECT id, flds FROM notes WHERE csum = ?1 AND mid = ?2 ORDER BY id")?;
        let rows = stmt.query_map(rusqlite::params![i64::from(csum), notetype_id.0], |row| {
            Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
        })?;
        let mut out = Vec::new();
        for row in rows {
            let (id, flds) = row?;
            let first = flds.split(FIELD_SEPARATOR).next().unwrap_or("");
            if crate::text::strip_html_preserving_media_filenames(first) != stripped {
                continue;
            }
            if let Some(did) = deck {
                let in_deck: bool = db.query_row(
                    "SELECT EXISTS(SELECT 1 FROM cards WHERE nid = ?1 AND (did = ?2 OR odid = ?2))",
                    rusqlite::params![id, did.0],
                    |row| row.get(0),
                )?;
                if !in_deck {
                    continue;
                }
            }
            out.push(NoteId(id));
        }
        Ok(out)
    }
}

struct CsvImporter<'a> {
    meta: &'a CsvMetadata,
    /// Guid map read once before the first row and never updated (Anki `text/import.rs:205,331`).
    existing_guids: HashMap<String, super::apkg::GuidMeta>,
    /// Notes added by this import; duplicates only match notes that existed before.
    added: HashSet<NoteId>,
    notetypes: HashMap<String, Option<Notetype>>,
    decks: HashMap<String, Option<DeckId>>,
    /// Deck names cleaned up on creation (A-Q20, reported per A-P08.02).
    renamed_decks: u32,
    /// Tags that were too long, as shortened (NAME-CAP; reported with the deck names).
    cut_tags: HashSet<String>,
    log: ImportLog,
}

impl CsvImporter<'_> {
    fn notetype_for(&mut self, col: &Collection, record: &[String]) -> Result<Option<Notetype>> {
        if let Some(value) = cell(record, self.meta.notetype_column) {
            let value = value.trim().to_owned();
            if let Some(cached) = self.notetypes.get(&value) {
                return Ok(cached.clone());
            }
            let found = col.notetype_by_name_or_id(&value)?;
            self.notetypes.insert(value, found.clone());
            return Ok(found);
        }
        match self.meta.notetype_id {
            Some(id) => col.get_notetype(id),
            None => Ok(None),
        }
    }

    /// The row's deck, like Anki's `get_or_create_deck_id` (`text/import.rs:276-290`): an unknown
    /// name is created; an unknown id (a row cell only) is `None`, so the row is skipped.
    fn deck_for(&mut self, col: &mut Collection, record: &[String]) -> Result<Option<DeckId>> {
        let (name, from_row) = match cell(record, self.meta.deck_column).map(str::trim) {
            Some(value) if !value.is_empty() => (value.to_owned(), true),
            _ => match (self.meta.deck_id, &self.meta.deck_name) {
                (Some(id), _) => return Ok(Some(id)),
                (None, Some(name)) if !name.is_empty() => (name.clone(), false),
                _ => return col.current_deck_id().map(Some),
            },
        };
        if let Some(&id) = self.decks.get(&name) {
            return Ok(id);
        }
        let id = match col.deck_id_by_name_or_id(&name)? {
            Some(id) => Some(id),
            // The `#deck:` header creates even a number (`:161-167`); a row id doesn't.
            None if from_row && name.parse::<i64>().is_ok() => None,
            None => {
                // A-Q20: `A::::B` is created as `A::B`; report the cleanup. A filtered deck's
                // name gets a new normal deck made unique with `+`, as Anki's `add_deck_inner`.
                let native = crate::decks::NativeDeckName::from_human_name(&name)?.for_import()?;
                let stored = native.human_name();
                let mut known = None;
                if stored != name {
                    self.renamed_decks = self.renamed_decks.saturating_add(1);
                    // A name that is too long or has too many levels: an earlier import may have
                    // made the deck. By name only: `1::` is the deck `1`, not the id of Default.
                    let deck = col.get_deck_by_name(&stored)?;
                    known = deck.filter(|d| !d.is_filtered()).map(|d| d.id);
                }
                match known {
                    Some(id) => Some(id),
                    None => Some(col.add_normal_deck_inner(native)?),
                }
            }
        };
        self.decks.insert(name, id);
        Ok(id)
    }

    /// One entry per field: `None` when the field has no mapped column or the row ends before
    /// it, else the cell ("" included), as Anki's `gather_note_fields` (csv/import.rs:172-186).
    fn fields_for(&self, notetype: &Notetype, record: &[String]) -> Vec<Option<String>> {
        let mapping: Vec<Option<u32>> = if self.meta.notetype_column.is_some()
            || self.meta.field_columns.is_empty()
            || Some(notetype.id) != self.meta.notetype_id
        {
            let data = data_columns(self.meta, record.len());
            (0..notetype.fields.len())
                .map(|i| data.get(i).copied())
                .collect()
        } else {
            self.meta.field_columns.clone()
        };
        let mut fields: Vec<Option<String>> = mapping
            .iter()
            .map(|&column| {
                cell(record, column).map(|raw| {
                    if self.meta.is_html {
                        raw.to_owned()
                    } else {
                        escape_plain(raw)
                    }
                })
            })
            .collect();
        fields.resize(notetype.fields.len(), None);
        fields
    }

    /// The row's tags and the global ones, shortened if too long.
    fn tags_for(&mut self, record: &[String]) -> Vec<String> {
        let mut tags = self.meta.global_tags.clone();
        if let Some(value) = cell(record, self.meta.tags_column) {
            tags.extend(value.split_whitespace().map(str::to_owned));
        }
        for tag in &mut tags {
            if let Some(cut) = cut_name(tag) {
                self.cut_tags.insert(cut.clone());
                *tag = cut;
            }
        }
        tags
    }

    fn import_record(&mut self, col: &mut Collection, record: &[String]) -> Result<()> {
        let Some(notetype) = self.notetype_for(col, record)? else {
            let fields: Vec<String> = data_columns(self.meta, record.len())
                .into_iter()
                .filter_map(|c| cell(record, Some(c)).map(str::to_owned))
                .collect();
            // Like Anki, a present, literally empty first cell is reported before the note type
            // lookup (`text/import.rs:251-254` before `:255-256`).
            // (`fields` holds only cells the row has, so its first is the first data cell.)
            if fields.first().is_some_and(String::is_empty) {
                self.log
                    .empty_first_field
                    .push(log_note(NoteId(0), &fields));
            } else {
                self.log.missing_notetype.push(log_note(NoteId(0), &fields));
            }
            return Ok(());
        };
        let cells = self.fields_for(&notetype, record);
        // A new note (and the checks and logs) take "" for a field the row doesn't fill.
        let fields: Vec<String> = cells
            .iter()
            .map(|c| c.clone().unwrap_or_default())
            .collect();
        let first =
            crate::text::normalize_field(fields.first().map_or("", String::as_str)).into_owned();
        let stripped = crate::text::strip_html_preserving_media_filenames(&first).into_owned();
        let guid = cell(record, self.meta.guid_column)
            .map(str::trim)
            .filter(|g| !g.is_empty())
            .map(str::to_owned);
        // Like Anki, only a present, literally empty first cell (raw, before normalising) is
        // skipped (`text/import.rs:251-254`, `:602-604`). An unmapped or missing first field and a
        // whitespace- or HTML-only one go down the normal path below and may be added.
        let has_first = matches!(cells.first(), Some(Some(_)));
        if matches!(cells.first(), Some(Some(s)) if s.is_empty()) {
            self.log
                .empty_first_field
                .push(log_note(NoteId(0), &fields));
            return Ok(());
        }
        let Some(deck_id) = self.deck_for(col, record)? else {
            self.log.missing_deck.push(log_note(NoteId(0), &fields));
            return Ok(());
        };
        let tags = self.tags_for(record);

        // Like Anki (`text/import.rs:318-335` find_duplicates): a row with a guid is looked up by
        // that guid ONLY. The first field is matched only when the guid is empty, so an unknown
        // guid is a new note, even if another note has the same first field.
        if let Some(guid) = guid {
            let Some(existing_id) = self.existing_guids.get(&guid).map(|meta| meta.id) else {
                let id = self.add(col, &notetype, fields.clone(), tags, Some(guid), deck_id)?;
                self.log.new.push(log_note(id, &fields));
                return Ok(());
            };
            let existing = col
                .get_note(existing_id)?
                .ok_or_else(|| AppError::not_found(format!("note {existing_id} not found")))?;
            // Every log entry shows the existing note (before the update), as Anki's
            // `dupe.note.into_log_note()` (`:354-370`, `:401-428`, `:486-499`).
            let logged = log_note(existing.id, &existing.fields);
            match self.meta.dupe_resolution {
                CsvDupeResolution::Update if existing.notetype_id != notetype.id => {
                    self.log.conflicting.push(logged);
                }
                CsvDupeResolution::Update => {
                    let changed = self.update(col, existing, cells, tags, deck_id)?;
                    let target = if changed {
                        &mut self.log.updated
                    } else {
                        &mut self.log.duplicate
                    };
                    target.push(logged);
                }
                CsvDupeResolution::Preserve => self.log.first_field_match.push(logged),
                CsvDupeResolution::Duplicate => self.log.duplicate.push(logged),
            }
            return Ok(());
        }

        let scope_deck = (self.meta.match_scope == MatchScope::NotetypeAndDeck).then_some(deck_id);
        // A `None` first field has no checksum, so it matches nothing and is added
        // (`text/import.rs:318-335`, `:633-638`).
        let matched = if has_first {
            col.first_field_matches(notetype.id, &stripped, scope_deck)?
                .into_iter()
                .find(|id| !self.added.contains(id))
        } else {
            None
        };
        if let Some(existing_id) = matched {
            let existing = col
                .get_note(existing_id)?
                .ok_or_else(|| AppError::not_found(format!("note {existing_id} not found")))?;
            match self.meta.dupe_resolution {
                CsvDupeResolution::Update => {
                    let logged = log_note(existing.id, &existing.fields);
                    if self.update(col, existing, cells, tags, deck_id)? {
                        self.log.first_field_match.push(logged);
                    } else {
                        self.log.duplicate.push(logged);
                    }
                }
                CsvDupeResolution::Preserve => {
                    self.log
                        .first_field_match
                        .push(log_note(existing.id, &existing.fields));
                }
                CsvDupeResolution::Duplicate => {
                    let id = self.add(col, &notetype, fields.clone(), tags, None, deck_id)?;
                    self.log.first_field_match.push(log_note(id, &fields));
                }
            }
            return Ok(());
        }
        let id = self.add(col, &notetype, fields.clone(), tags, None, deck_id)?;
        self.log.new.push(log_note(id, &fields));
        Ok(())
    }

    fn add(
        &mut self,
        col: &mut Collection,
        notetype: &Notetype,
        fields: Vec<String>,
        tags: Vec<String>,
        guid: Option<String>,
        deck_id: DeckId,
    ) -> Result<NoteId> {
        let mut note = Note {
            guid: guid.unwrap_or_else(crate::notes::new_guid),
            notetype_id: notetype.id,
            fields,
            tags,
            ..Note::default()
        };
        // Nested op: joins the import's transaction and undo entry. Like Anki's text import, it
        // doesn't record the note type's last deck or the current note type.
        col.transact(Op::AddNote, |col| {
            col.add_note_with_cards(&mut note, deck_id)
        })?;
        let id = note.id;
        self.added.insert(id);
        Ok(id)
    }

    /// Overwrites only the fields the row fills (`Some`), keeping the others, as Anki's
    /// `ForeignNote::into_native` (text/import.rs:587-594). Tags become the row's tags when the
    /// file has a tags column, else the existing tags plus the global ones. Missing cards go to
    /// the row's deck even when nothing changed (Anki `update_with_note`, `:401-428`). Returns
    /// whether the note changed.
    fn update(
        &mut self,
        col: &mut Collection,
        mut note: Note,
        cells: Vec<Option<String>>,
        tags: Vec<String>,
        deck_id: DeckId,
    ) -> Result<bool> {
        for (field, cell) in note.fields.iter_mut().zip(cells) {
            if let Some(value) = cell {
                *field = value;
            }
        }
        if self.meta.tags_column.is_some() {
            note.tags = tags;
        } else {
            for tag in tags {
                if !note
                    .tags
                    .iter()
                    .any(|t| unicase::eq(t.as_str(), tag.as_str()))
                {
                    note.tags.push(tag);
                }
            }
        }
        // Nested op: joins the import's transaction and undo entry, as `add`.
        Ok(col
            .transact(Op::UpdateNote, |col| {
                col.update_note_with_cards(&mut note, deck_id)
            })?
            .output)
    }
}
