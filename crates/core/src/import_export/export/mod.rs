//! `.apkg` export (P08.04, ANALYSIS §20.1 RULE).
//!
//! Latest: `meta` (version 3), zstd `collection.anki21b` (schema 18 with protobuf config
//! blobs), zstd protobuf `media` map, zstd media files under `0..n`, all stored; plus the
//! dummy `collection.anki2`. Legacy: `meta` (version 2), deflated `collection.anki21`
//! (schema 11 JSON), JSON media map, media stored uncompressed; plus the dummy.
//!
//! Protobuf `other` bytes (unknown legacy JSON keys, tag 255) are **not** round-tripped: the
//! P08.02 reader drops them and our model has nowhere to keep them. Anki treats a missing
//! `other` as "no extra keys", so exports stay valid; only add-on data stored there is lost.

#[cfg(test)]
mod cardless_tests;
mod encode;
#[cfg(test)]
mod io_tests;
#[cfg(test)]
mod scratch_tests;
#[cfg(test)]
mod tests;

use std::collections::{BTreeSet, HashMap, HashSet};
use std::io::Write;
use std::path::Path;

use prost::Message;
use rusqlite::{Connection, params};
use zip::CompressionMethod;
use zip::write::{SimpleFileOptions, ZipWriter};

use super::foreign::{CollectionExtras, OtherBlobs, OtherKind};
use super::package::proto::{MediaEntries, MediaEntry, PackageMetadata, package_metadata};
use super::package::tempfile::{MEDIA_TEMP_SUFFIX, TempFile};
use super::{ExportAnkiPackageOptions, ExportScope};
use crate::cards::{Card, CardData, CardQueue, CardType};
use crate::collection::Collection;
use crate::config::{BoolKey, ConfigKey};
use crate::deckconfig::DeckConfig;
use crate::decks::{Deck, DeckKind, NativeDeckName};
use crate::error::{AppError, Result};
use crate::ids::{CardId, DeckConfigId, DeckId, NoteId, NotetypeId};
use crate::notes::{Note, join_fields, join_tags};
use crate::notetype::Notetype;
use crate::progress::JobContext;
use crate::revlog::RevlogEntry;
use crate::scheduler::manual::position_as_due;
use crate::text::normalize_to_nfc;

/// Anki's schema 18 tables (our storage mirrors them; config columns get protobuf blobs).
const SCHEMA_18: &str = include_str!("../../storage/migrations/0001_initial.sql");

/// Anki's `schema11.sql`.
const SCHEMA_11: &str = "
CREATE TABLE col (id integer PRIMARY KEY, crt integer NOT NULL, mod integer NOT NULL,
  scm integer NOT NULL, ver integer NOT NULL, dty integer NOT NULL, usn integer NOT NULL,
  ls integer NOT NULL, conf text NOT NULL, models text NOT NULL, decks text NOT NULL,
  dconf text NOT NULL, tags text NOT NULL);
CREATE TABLE notes (id integer PRIMARY KEY, guid text NOT NULL, mid integer NOT NULL,
  mod integer NOT NULL, usn integer NOT NULL, tags text NOT NULL, flds text NOT NULL,
  sfld integer NOT NULL, csum integer NOT NULL, flags integer NOT NULL, data text NOT NULL);
CREATE TABLE cards (id integer PRIMARY KEY, nid integer NOT NULL, did integer NOT NULL,
  ord integer NOT NULL, mod integer NOT NULL, usn integer NOT NULL, type integer NOT NULL,
  queue integer NOT NULL, due integer NOT NULL, ivl integer NOT NULL, factor integer NOT NULL,
  reps integer NOT NULL, lapses integer NOT NULL, left integer NOT NULL, odue integer NOT NULL,
  odid integer NOT NULL, flags integer NOT NULL, data text NOT NULL);
CREATE TABLE revlog (id integer PRIMARY KEY, cid integer NOT NULL, usn integer NOT NULL,
  ease integer NOT NULL, ivl integer NOT NULL, lastIvl integer NOT NULL, factor integer NOT NULL,
  time integer NOT NULL, type integer NOT NULL);
CREATE TABLE graves (usn integer NOT NULL, oid integer NOT NULL, type integer NOT NULL);
CREATE INDEX ix_notes_usn ON notes (usn);
CREATE INDEX ix_cards_usn ON cards (usn);
CREATE INDEX ix_revlog_usn ON revlog (usn);
CREATE INDEX ix_cards_nid ON cards (nid);
CREATE INDEX ix_cards_sched ON cards (did, queue, due);
CREATE INDEX ix_revlog_cid ON revlog (cid);
CREATE INDEX ix_notes_csum ON notes (csum);
";

/// What goes into the package, already in export form.
struct ExportSet {
    crt: i64,
    /// Objects whose stored add-on data stays behind (no-scheduling decks, a fresh preset 1).
    no_others: Vec<(OtherKind, i64)>,
    /// Full-collection data (`.colpkg` only; `None` for `.apkg`, like Anki).
    extras: Option<CollectionExtras>,
    /// Collection config written with the package (Anki treats a collection without
    /// `schedVer = 2` as a v1 collection and resets learning cards in filtered decks).
    config: Vec<(&'static str, serde_json::Value)>,
    notetypes: Vec<Notetype>,
    decks: Vec<Deck>,
    presets: Vec<DeckConfig>,
    notes: Vec<Note>,
    cards: Vec<Card>,
    revlog: Vec<RevlogEntry>,
    media: Vec<String>,
}

/// The media folder's files, for a full export.
#[derive(Default)]
struct FolderMedia {
    /// Names a package can carry.
    names: Vec<String>,
    /// Files whose name can't go into a package; a name that isn't text is shown as close as
    /// possible.
    left_out: Vec<String>,
}

impl Collection {
    pub(super) fn export_apkg_file(
        &mut self,
        out_path: &Path,
        options: &ExportAnkiPackageOptions,
        job: &JobContext,
    ) -> Result<u32> {
        let set = self.gather_export(options, job)?;
        self.write_package(out_path, &set, options.legacy, job)?;
        Ok(u32::try_from(set.notes.len()).unwrap_or(u32::MAX))
    }

    /// The whole collection as a `.colpkg` (same layout as an `.apkg`; ANALYSIS §20.1): every
    /// note type, deck and preset, scheduling and revlog, and with `include_media` every file
    /// in the media folder. Returns the media files left out ([`FolderMedia::left_out`]).
    pub(crate) fn export_colpkg_file(
        &mut self,
        out_path: &Path,
        include_media: bool,
        legacy: bool,
        job: &JobContext,
    ) -> Result<Vec<String>> {
        let options = ExportAnkiPackageOptions {
            scope: ExportScope::WholeCollection,
            with_scheduling: true,
            with_deck_configs: true,
            with_media: false,
            legacy,
        };
        // Notes need no override: the whole scope already gathers every note, cardless ones too.
        let mut set = self.gather_export(&options, job)?;
        // Every deck, the source's Default included, with its add-on data.
        set.decks = self.get_all_decks()?;
        set.no_others = Vec::new();
        set.notetypes = self
            .get_notetype_names()?
            .into_iter()
            .map(|n| self.get_notetype(n.id))
            .collect::<Result<Vec<_>>>()?
            .into_iter()
            .flatten()
            .collect();
        set.presets = self
            .get_deck_configs()?
            .into_iter()
            .map(|p| p.config)
            .collect();
        set.revlog = self.all_revlog()?;
        let mut extras = super::foreign::read_own_extras(self.storage.db())?;
        // Collections restored from Anki before OLD-PACKAGES can lack the key and run with FSRS on;
        // in the package a missing key means off, as in Anki.
        let fsrs = BoolKey::Fsrs;
        if !extras.config.iter().any(|(key, ..)| key == fsrs.as_str()) {
            let on = self.get_bool(fsrs)?;
            extras
                .config
                .push((fsrs.as_str().into(), 0, 0, on.to_string()));
        }
        // The same collections can still say scheduler v1, though Jade has scheduled them as v2
        // since. A restore (or Anki) would convert the answers given in Jade as if they were v1's.
        let sched_ver = ConfigKey::SchedulerVersion.as_str();
        match extras.config.iter_mut().find(|(key, ..)| key == sched_ver) {
            // An odd value that is no number stays as stored, like any other.
            Some((.., value)) if serde_json::from_str::<f64>(value).is_err() => {}
            Some((.., value)) => *value = "2".into(),
            None => extras.config.push((sched_ver.into(), 0, 0, "2".into())),
        }
        set.extras = Some(extras);
        let media = if include_media {
            self.folder_media()?
        } else {
            FolderMedia::default()
        };
        set.media = media.names;
        self.write_package(out_path, &set, legacy, job)?;
        Ok(media.left_out)
    }

    /// The stored `other` blobs of every exported note type, deck and preset.
    fn collect_others(&self, set: &ExportSet) -> Result<OtherBlobs> {
        let mut others = OtherBlobs::default();
        let ids = set
            .notetypes
            .iter()
            .map(|n| (OtherKind::Notetype, n.id.0))
            .chain(set.decks.iter().map(|d| (OtherKind::Deck, d.id.0)))
            .chain(set.presets.iter().map(|p| (OtherKind::Preset, p.id.0)))
            .filter(|key| !set.no_others.contains(key));
        for (kind, id) in ids {
            if let Some(blob) = self.other_blob(kind, id)? {
                others.keep(kind, id, blob);
            }
        }
        Ok(others)
    }

    fn all_revlog(&self) -> Result<Vec<RevlogEntry>> {
        let mut stmt = self
            .storage
            .db()
            .prepare("SELECT DISTINCT cid FROM revlog ORDER BY cid")?;
        let cards: Vec<i64> = stmt
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        let mut out = Vec::new();
        for cid in cards {
            out.extend(self.get_revlog_for_card(CardId(cid))?);
        }
        out.sort_by_key(|e| e.id);
        Ok(out)
    }

    /// The files in the media folder (none for media-less collections), without Jade's own
    /// temporaries. A name that is not in normal form can't go into a package. Anki stops there
    /// and asks for a media check (`import_export/package/media.rs:217-225, :237-240`), which
    /// renames every such file. Jade's check keeps one that a template, the CSS or a field still
    /// names (ANALYSIS §15), so a stop could last for good: the export goes on and says which
    /// files it left out.
    fn folder_media(&self) -> Result<FolderMedia> {
        let mut media = FolderMedia::default();
        let Ok(folder) = self.media_folder() else {
            return Ok(media);
        };
        let entries = match std::fs::read_dir(&folder) {
            Ok(entries) => entries,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(media),
            Err(e) => return Err(e.into()),
        };
        for entry in entries {
            let entry = entry?;
            if !entry.file_type()?.is_file() {
                continue;
            }
            let file_name = entry.file_name();
            let Some(name) = file_name.to_str() else {
                media
                    .left_out
                    .push(file_name.to_string_lossy().into_owned());
                continue;
            };
            if name.ends_with(MEDIA_TEMP_SUFFIX) {
                continue;
            }
            // Apple systems may store a name decomposed and open it composed (Anki
            // `filename_if_normalized`, `media/files.rs:131-163`).
            let name = if cfg!(target_vendor = "apple") {
                normalize_to_nfc(name)
            } else {
                name.into()
            };
            let list = if self.media_file_path(&name).is_ok() {
                &mut media.names
            } else {
                &mut media.left_out
            };
            list.push(name.into_owned());
        }
        media.names.sort();
        media.left_out.sort();
        Ok(media)
    }

    fn write_package(
        &self,
        out_path: &Path,
        set: &ExportSet,
        legacy: bool,
        job: &JobContext,
    ) -> Result<()> {
        job.check_cancelled()?;
        let dir = out_path
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
        let (collection_file, _) = TempFile::create_in(dir, ".export-col")?;
        // Read next to the set, not into a copy of it (BACKUP-PEAK-MEMORY).
        let others = self.collect_others(set)?;
        write_collection(collection_file.path(), set, &others, legacy)?;
        let collection = std::fs::read(collection_file.path())?;
        let (dummy_file, _) = TempFile::create_in(dir, ".export-dummy")?;
        let basic = self.stock_notetype(crate::notetype::StockNotetypeKind::Basic)?;
        write_dummy(dummy_file.path(), set, basic)?;
        let dummy = std::fs::read(dummy_file.path())?;

        // Write next to the target, then rename, so a failed export leaves nothing half-done.
        let (zip_file, file) = TempFile::create_in(dir, ".export-apkg")?;
        let mut zip = ZipWriter::new(file);
        let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        let version = if legacy {
            package_metadata::Version::Legacy2
        } else {
            package_metadata::Version::Latest
        };
        let meta = PackageMetadata {
            version: version as i32,
        }
        .encode_to_vec();
        zip_entry(&mut zip, "meta", &meta, stored)?;
        if legacy {
            zip_entry(&mut zip, "collection.anki21", &collection, deflated)?;
        } else {
            zip_entry(
                &mut zip,
                "collection.anki21b",
                &zstd_encode(&collection)?,
                stored,
            )?;
        }
        zip_entry(&mut zip, "collection.anki2", &dummy, stored)?;
        self.write_media(&mut zip, &set.media, legacy, job)?;
        zip.finish().map_err(zip_err)?;
        // Flushed first: this is the file people keep as their backup.
        zip_file.persist(out_path, true)
    }

    fn write_media(
        &self,
        zip: &mut ZipWriter<std::fs::File>,
        names: &[String],
        legacy: bool,
        job: &JobContext,
    ) -> Result<()> {
        let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        let mut entries = Vec::new();
        let mut legacy_map = serde_json::Map::new();
        for (i, name) in names.iter().enumerate() {
            job.check_cancelled()?;
            let data = std::fs::read(self.media_file_path(name)?)?;
            let index = entries.len();
            if legacy {
                zip_entry(zip, &index.to_string(), &data, stored)?;
                legacy_map.insert(index.to_string(), serde_json::Value::String(name.clone()));
            } else {
                zip_entry(zip, &index.to_string(), &zstd_encode(&data)?, stored)?;
            }
            entries.push(MediaEntry {
                name: name.clone(),
                size: u32::try_from(data.len()).unwrap_or(u32::MAX),
                sha1: sha1_bytes(&data),
                legacy_zip_filename: None,
            });
            job.report(
                crate::import_export::progress_label::EXPORTING_MEDIA,
                u32::try_from(i).unwrap_or(u32::MAX),
                Some(u32::try_from(names.len()).unwrap_or(u32::MAX)),
            );
        }
        if legacy {
            let map = serde_json::to_vec(&serde_json::Value::Object(legacy_map))?;
            zip_entry(zip, "media", &map, stored)
        } else {
            let map = MediaEntries { entries }.encode_to_vec();
            zip_entry(zip, "media", &zstd_encode(&map)?, stored)
        }
    }

    fn gather_export(
        &mut self,
        options: &ExportAnkiPackageOptions,
        job: &JobContext,
    ) -> Result<ExportSet> {
        let card_ids = self.export_card_ids(&options.scope)?;
        let mut cards = Vec::with_capacity(card_ids.len());
        // Notes come from the scope's note search, not from the cards, so a note without
        // cards travels in the whole and notes scopes (rslib/src/import_export/gather.rs:236-246,
        // then its cards :248-256); a deck's `deck:` search finds notes through their cards
        // (import_export/service.rs:116-119).
        let mut note_ids: BTreeSet<NoteId> = match &options.scope {
            ExportScope::WholeCollection => {
                let mut stmt = self
                    .storage
                    .db()
                    .prepare("SELECT id FROM notes ORDER BY id")?;
                stmt.query_map([], |r| r.get(0).map(NoteId))?
                    .collect::<rusqlite::Result<_>>()?
            }
            ExportScope::Notes(ids) => ids.iter().copied().collect(),
            ExportScope::Deck(_) => BTreeSet::new(),
        };
        for id in card_ids {
            job.check_cancelled()?;
            if let Some(card) = self.get_card(id)? {
                note_ids.insert(card.note_id);
                cards.push(card);
            }
        }
        let mut notes = Vec::with_capacity(note_ids.len());
        for id in &note_ids {
            if let Some(note) = self.get_note(*id)? {
                notes.push(note);
            }
        }
        let notetype_ids: BTreeSet<NotetypeId> = notes.iter().map(|n| n.notetype_id).collect();
        let mut notetypes = Vec::new();
        for id in notetype_ids {
            if let Some(nt) = self.get_notetype(id)? {
                notetypes.push(nt);
            }
        }

        if options.with_scheduling {
            let card_set: HashSet<CardId> = cards.iter().map(|c| c.id).collect();
            let revlog = self.export_revlog(&card_set)?;
            // No study-data reset and no FSRS clear with scheduling (gather.rs:61-66).
            let decks = self.export_decks(&options.scope, &cards, true)?;
            let (presets, fresh_preset_1) =
                self.package_presets(&decks, options.with_deck_configs, false)?;
            let mut decks = relink_presets(decks, options.with_deck_configs);
            let mut no_others = Vec::new();
            if !decks.iter().any(|d| d.id == DeckId(1)) {
                decks.push(blank_default_deck());
                no_others.push((OtherKind::Deck, 1));
            }
            if fresh_preset_1 {
                no_others.push((OtherKind::Preset, 1));
            }
            let media = self.export_media_names(options.with_media, &notes, &notetypes)?;
            return Ok(ExportSet {
                crt: self.creation_stamp()?.0,
                extras: None,
                no_others,
                config: self.export_config()?,
                notetypes,
                decks,
                presets,
                notes,
                cards,
                revlog,
                media,
            });
        }
        // Without scheduling, like Anki's `reset_cards_and_notes` (rslib
        // import_export/gather.rs:93-106, :170-182): the system tags go, and each card (in id
        // order) becomes new at its last position, else at the next one counted from the
        // collection's `nextPos`, which is only read (`get_next_card_position`,
        // config/mod.rs:196-198), never written back; a missing `nextPos` reads as 0
        // (`get_config_default`, config/mod.rs:124-130).
        for note in &mut notes {
            note.tags
                .retain(|tag| !SYSTEM_TAGS.iter().any(|s| tag.eq_ignore_ascii_case(s)));
        }
        let mut position: u32 = self
            .get_config(crate::config::ConfigKey::NextNewCardPosition)?
            .unwrap_or(0);
        for card in &mut cards {
            if reset_card(card, position) {
                position = position.wrapping_add(1);
            }
        }
        let decks = self.export_decks(&options.scope, &cards, false)?;
        let (presets, fresh_preset_1) =
            self.package_presets(&decks, options.with_deck_configs, true)?;
        let mut decks = relink_presets(reset_decks(decks), options.with_deck_configs);
        decks.push(blank_default_deck());
        // The reset common drops the decks' add-on data (decks.proto Common.other); a fresh
        // preset 1 has none.
        let mut no_others: Vec<(OtherKind, i64)> =
            decks.iter().map(|d| (OtherKind::Deck, d.id.0)).collect();
        if fresh_preset_1 {
            no_others.push((OtherKind::Preset, 1));
        }
        let media = self.export_media_names(options.with_media, &notes, &notetypes)?;
        Ok(ExportSet {
            crt: self.creation_stamp()?.0,
            extras: None,
            no_others,
            config: self.export_config()?,
            notetypes,
            decks,
            presets,
            notes,
            cards,
            revlog: Vec::new(),
            media,
        })
    }

    fn export_config(&self) -> Result<Vec<(&'static str, serde_json::Value)>> {
        use serde_json::json;
        let mut config = vec![
            ("schedVer", json!(2)),
            ("sched2021", json!(true)),
            ("curDeck", json!(1)),
            ("activeDecks", json!([1])),
            ("nextPos", json!(1)),
        ];
        if let Some(offset) = self.get_config::<i32>(crate::config::ConfigKey::CreationOffset)? {
            config.push(("creationOffset", json!(offset)));
        }
        Ok(config)
    }

    pub(super) fn export_card_ids(&self, scope: &ExportScope) -> Result<Vec<CardId>> {
        let db = self.storage.db();
        let ids: Vec<i64> = match scope {
            ExportScope::WholeCollection => {
                let mut stmt = db.prepare("SELECT id FROM cards ORDER BY id")?;
                stmt.query_map([], |r| r.get(0))?
                    .collect::<rusqlite::Result<_>>()?
            }
            ExportScope::Deck(deck_id) => {
                // Whole notes, like Anki's deck export (gather.rs:35-70,
                // search_cards_of_notes_into_table.sql): every note in the deck scope, then all
                // of its cards, wherever they sit.
                let notes = self.deck_scope_note_ids(*deck_id)?;
                let mut stmt = db.prepare("SELECT id, nid FROM cards ORDER BY id")?;
                let rows = stmt
                    .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)))?
                    .collect::<rusqlite::Result<Vec<_>>>()?;
                rows.into_iter()
                    .filter(|(_, nid)| notes.contains(&NoteId(*nid)))
                    .map(|(id, _)| id)
                    .collect()
            }
            ExportScope::Notes(note_ids) => {
                let mut out = Vec::new();
                let mut stmt = db.prepare("SELECT id FROM cards WHERE nid = ?1 ORDER BY id")?;
                for nid in note_ids {
                    for row in stmt.query_map([nid.0], |r| r.get::<_, i64>(0))? {
                        out.push(row?);
                    }
                }
                out.sort_unstable();
                out.dedup();
                out
            }
        };
        Ok(ids.into_iter().map(CardId).collect())
    }

    fn export_revlog(&self, cards: &HashSet<CardId>) -> Result<Vec<RevlogEntry>> {
        let mut ids: Vec<CardId> = cards.iter().copied().collect();
        ids.sort();
        let mut out = Vec::new();
        for id in ids {
            out.extend(self.get_revlog_for_card(id)?);
        }
        out.sort_by_key(|e| e.id);
        Ok(out)
    }

    /// The decks the cards use plus their parents, and with scheduling the home decks of cards
    /// in filtered decks too (`gather_decks`, rslib import_export/gather.rs:258-273). With
    /// scheduling the whole collection also takes every other deck, empty ones included
    /// (EXPORT-WHOLE-EMPTY-DECKS, a Jade difference). The source's Default only comes when
    /// gathered, and only with scheduling (`skip_default`, gather.rs:268-271); otherwise the
    /// caller adds the package's own blank one.
    fn export_decks(
        &self,
        scope: &ExportScope,
        cards: &[Card],
        with_scheduling: bool,
    ) -> Result<Vec<Deck>> {
        let all = self.get_all_decks()?;
        let mut wanted: HashSet<DeckId> = HashSet::new();
        for card in cards {
            wanted.insert(card.deck_id);
            if with_scheduling && card.original_deck_id.0 != 0 {
                wanted.insert(card.original_deck_id);
            }
        }
        let names: HashSet<String> = all
            .iter()
            .filter(|d| wanted.contains(&d.id))
            .filter_map(|d| NativeDeckName::from_human_name(&d.name).ok())
            .flat_map(|n| {
                let mut parents = Vec::new();
                let mut current = n.parent();
                while let Some(p) = current {
                    current = p.parent();
                    parents.push(p.human_name());
                }
                parents
            })
            .collect();
        wanted.extend(all.iter().filter(|d| names.contains(&d.name)).map(|d| d.id));
        if !with_scheduling {
            wanted.remove(&DeckId(1));
        } else if matches!(scope, ExportScope::WholeCollection) {
            wanted.extend(all.iter().map(|d| d.id).filter(|id| *id != DeckId(1)));
        }
        Ok(all.into_iter().filter(|d| wanted.contains(&d.id)).collect())
    }

    /// Anki's `gather_deck_configs` (gather.rs:61-65, :312-331): with deck configs, the presets
    /// the exported decks use (filtered decks use none), FSRS params cleared without scheduling
    /// (`clear_fsrs`; `clear_fsrs_params`, deckconfig/mod.rs:123-127); without deck configs,
    /// none. Unless gathered, preset 1 is the package's own fresh one (apkg/export.rs:88-102,
    /// insert.rs:9-17); the flag tells whether it is.
    fn package_presets(
        &self,
        decks: &[Deck],
        with_deck_configs: bool,
        clear_fsrs: bool,
    ) -> Result<(Vec<DeckConfig>, bool)> {
        let ids: BTreeSet<DeckConfigId> = decks
            .iter()
            .filter(|_| with_deck_configs)
            .filter_map(|d| match &d.kind {
                DeckKind::Normal(n) => Some(n.config_id),
                DeckKind::Filtered(_) => None,
            })
            .collect();
        let mut out = Vec::new();
        let fresh = !ids.contains(&DeckConfigId(1));
        if fresh {
            out.push(fresh_default_preset());
        }
        for id in ids {
            if let Some(mut preset) = self.get_deck_config(id)? {
                if clear_fsrs {
                    preset.inner.fsrs_params_4.clear();
                    preset.inner.fsrs_params_5.clear();
                    preset.inner.fsrs_params_6.clear();
                }
                out.push(preset);
            }
        }
        Ok((out, fresh))
    }

    /// Files the export carries, those that exist locally: what the notes' fields reference
    /// plus their LaTeX images (rslib import_export/gather.rs:211-225), the note types'
    /// underscore files (rslib notetype/mod.rs:675-686) and, as a superset
    /// (EXPORT-MEDIA-SUPERSET), every other file their templates/CSS reference.
    fn export_media_names(
        &self,
        with_media: bool,
        notes: &[Note],
        notetypes: &[Notetype],
    ) -> Result<Vec<String>> {
        if !with_media {
            return Ok(Vec::new());
        }
        let mut names = BTreeSet::new();
        let scan = |names: &mut BTreeSet<String>, html: &str| {
            for media in crate::text::extract_media_refs(html) {
                // The file the page opens too, which the note can spell another way.
                if media.kind != crate::text::MediaRefKind::Sound {
                    names.extend(crate::text::opened_name(&media.fname));
                }
                names.insert(media.fname);
            }
        };
        let svg: HashMap<NotetypeId, bool> = notetypes
            .iter()
            .map(|nt| (nt.id, nt.config.latex_svg))
            .collect();
        for note in notes {
            let svg = svg.get(&note.notetype_id).copied().unwrap_or_default();
            for field in &note.fields {
                scan(&mut names, field);
                let latex = crate::latex::extract_latex(field, svg).1;
                names.extend(latex.into_iter().map(|l| l.fname));
            }
        }
        for nt in notetypes {
            scan(&mut names, &nt.config.css);
            let css = crate::text::extract_underscored_css_imports(&nt.config.css);
            names.extend(css.into_iter().map(String::from));
            for t in &nt.templates {
                for side in [&t.config.q_format, &t.config.a_format] {
                    scan(&mut names, side);
                    let refs = crate::text::extract_underscored_references(side);
                    names.extend(refs.into_iter().map(String::from));
                }
            }
        }
        let mut out = Vec::new();
        for name in names {
            match self.media_file_path(&name) {
                Ok(path) if path.is_file() => out.push(name),
                // Missing files, invalid names and media-less collections are skipped.
                _ => {}
            }
        }
        Ok(out)
    }
}

/// Without presets every normal deck points at the Default preset.
fn relink_presets(mut decks: Vec<Deck>, with_deck_configs: bool) -> Vec<Deck> {
    if !with_deck_configs {
        for deck in &mut decks {
            if let DeckKind::Normal(n) = &mut deck.kind {
                n.config_id = DeckConfigId(1);
            }
        }
    }
    decks
}

/// Anki's `reset_decks(reset_study_info = true)` (gather.rs:108-141): every deck's common is
/// reset; a normal deck loses its extend amounts and limits but keeps its description; a
/// filtered deck becomes a normal one on preset 1 with its name.
fn reset_decks(mut decks: Vec<Deck>) -> Vec<Deck> {
    for deck in &mut decks {
        deck.common = crate::decks::DeckCommon::default();
        match &mut deck.kind {
            DeckKind::Normal(n) => {
                *n = crate::decks::NormalDeck {
                    config_id: n.config_id,
                    description: std::mem::take(&mut n.description),
                    markdown_description: n.markdown_description,
                    desired_retention: n.desired_retention,
                    ..Default::default()
                };
            }
            DeckKind::Filtered(_) => {
                deck.kind = DeckKind::Normal(crate::decks::NormalDeck {
                    config_id: DeckConfigId(1),
                    ..Default::default()
                });
            }
        }
    }
    decks
}

/// The package's own Default when the source's does not travel, and the dummy's: a fresh
/// collection's, `Deck::new_normal()` (decks/mod.rs:64-80), both collapsed, preset 1.
fn blank_default_deck() -> Deck {
    Deck {
        id: DeckId(1),
        name: "Default".to_owned(),
        mtime: crate::time::TimestampSecs(0),
        usn: crate::ids::Usn(0),
        common: crate::decks::DeckCommon {
            study_collapsed: true,
            browser_collapsed: true,
            ..Default::default()
        },
        kind: DeckKind::Normal(crate::decks::NormalDeck {
            config_id: DeckConfigId(1),
            ..Default::default()
        }),
    }
}

/// A fresh collection's preset 1 (mtime 0, usn 0, default settings).
fn fresh_default_preset() -> DeckConfig {
    DeckConfig {
        id: DeckConfigId(1),
        name: "Default".to_owned(),
        mtime: crate::time::TimestampSecs(0),
        usn: crate::ids::Usn(0),
        inner: crate::deckconfig::DeckConfigInner::default(),
    }
}

/// Tags a no-scheduling export removes, in any case (rslib import_export/gather.rs:98-106).
pub(super) const SYSTEM_TAGS: [&str; 2] = ["marked", "leech"];

/// Anki's `schedule_as_new(position, true, true)` as its exporter calls it (rslib
/// scheduler/new.rs:24-63; import_export/gather.rs:170-182): the card becomes new at its last
/// position (a new card's due, its original due in a filtered deck; else the remembered
/// `pos`), or at `position`. Counts, memory state, the remembered position and flags are
/// cleared; remaining steps and the other data stay. A card in a filtered deck loses its
/// original deck and due (filtered/card.rs:52-58) but stays in the filtered deck, which the
/// export turns into a normal one. Returns true if `position` was used.
pub(super) fn reset_card(card: &mut Card, position: u32) -> bool {
    let last_position = card.last_position();
    if card.original_deck_id.0 != 0 {
        card.original_deck_id = DeckId(0);
        card.original_due = 0;
    }
    card.due = position_as_due(last_position.unwrap_or(position));
    card.ctype = CardType::New;
    card.queue = CardQueue::New;
    card.interval = 0;
    card.ease_factor = 0;
    card.reps = 0;
    card.lapses = 0;
    card.flags = 0;
    card.data = CardData {
        original_position: None,
        fsrs_stability: None,
        fsrs_difficulty: None,
        ..std::mem::take(&mut card.data)
    };
    last_position.is_none()
}

/// Kind and details stay: whoever made the package has to know a full disk from a damaged
/// collection.
fn while_writing(what: &str, mut err: AppError) -> AppError {
    err.message = format!("writing the {what} failed: {}", err.message);
    err
}

fn zip_err(err: zip::result::ZipError) -> AppError {
    let err = match err {
        zip::result::ZipError::Io(err) => err.into(),
        err => AppError::internal(err.to_string()),
    };
    while_writing("package", err)
}

fn zip_entry(
    zip: &mut ZipWriter<std::fs::File>,
    name: &str,
    data: &[u8],
    options: SimpleFileOptions,
) -> Result<()> {
    let options = options.large_file(data.len() > u32::MAX as usize);
    zip.start_file(name, options).map_err(zip_err)?;
    zip.write_all(data)?;
    Ok(())
}

fn zstd_encode(data: &[u8]) -> Result<Vec<u8>> {
    Ok(zstd::encode_all(data, 0)?)
}

fn sha1_bytes(data: &[u8]) -> Vec<u8> {
    use sha1::Digest;
    sha1::Sha1::digest(data).to_vec()
}

fn sqlite_err(err: rusqlite::Error) -> AppError {
    while_writing("package collection", err.into())
}

fn open_new_db(path: &Path) -> Result<Connection> {
    let db = Connection::open(path).map_err(sqlite_err)?;
    db.create_collation("unicase", |a: &str, b: &str| {
        unicase::UniCase::new(a).cmp(&unicase::UniCase::new(b))
    })
    .map_err(sqlite_err)?;
    db.execute_batch("PRAGMA journal_mode = DELETE; PRAGMA page_size = 4096;")
        .map_err(sqlite_err)?;
    Ok(db)
}

/// The note of the dummy `collection.anki2`: factual compatibility text copied from the
/// reference (`tr.exporting_colpkg_too_new`, rslib import_export/package/colpkg/export.rs:201).
/// Only an old Anki that opens the package's legacy collection shows it; Jade's UI never
/// displays it, so it is not routed through i18n.
pub(crate) const DUMMY_NOTE_TEXT: &str =
    "Please update to the latest Anki version, then import the .colpkg/.apkg file again.";

/// The schema 11 collection for clients that only know `collection.anki2`, like the reference
/// (colpkg/export.rs:173-205): one note on Basic asking to update, its new card in Default,
/// page size 512. Ids come from `crt` (no clock read); Anki's are time-based too.
fn write_dummy(path: &Path, set: &ExportSet, mut basic: Notetype) -> Result<()> {
    let id = set.crt.max(1).saturating_mul(1000);
    basic.id = NotetypeId(id);
    let mut note = Note {
        id: NoteId(id),
        guid: crate::notes::new_guid(),
        notetype_id: basic.id,
        fields: vec![DUMMY_NOTE_TEXT.to_owned(), String::new()],
        ..Note::default()
    };
    crate::storage::fill_sort_field_and_checksum(&mut note, &basic);
    let card = Card {
        id: CardId(id),
        note_id: note.id,
        deck_id: DeckId(1),
        due: 1,
        ..Card::default()
    };
    let dummy = ExportSet {
        crt: set.crt,
        no_others: Vec::new(),
        extras: None,
        config: set.config.clone(),
        notetypes: vec![basic],
        decks: vec![blank_default_deck()],
        presets: vec![fresh_default_preset()],
        notes: vec![note],
        cards: vec![card],
        revlog: Vec::new(),
        media: Vec::new(),
    };
    write_collection(path, &dummy, &OtherBlobs::default(), true)?;
    let db = Connection::open(path).map_err(sqlite_err)?;
    db.execute_batch("PRAGMA page_size = 512; VACUUM;")
        .map_err(sqlite_err)?;
    Ok(())
}

fn write_collection(path: &Path, set: &ExportSet, others: &OtherBlobs, legacy: bool) -> Result<()> {
    // Add-on data written back unchanged (A-P08.04).
    let other = |kind: OtherKind, id: i64| others.get(kind, id);
    let mut db = open_new_db(path)?;
    let tx = db.transaction().map_err(sqlite_err)?;
    // `.colpkg` keeps sync state (usn) and the `col` counters; `.apkg` zeroes them like Anki.
    let extras = set.extras.as_ref();
    let usn = |value: i32| -> i64 {
        if extras.is_some() {
            i64::from(value)
        } else {
            0
        }
    };
    let [col_mod, col_scm, col_dty, col_usn, col_ls] =
        extras.and_then(|e| e.col_row).unwrap_or([0; 5]);
    if legacy {
        tx.execute_batch(SCHEMA_11).map_err(sqlite_err)?;
        let models: serde_json::Map<String, serde_json::Value> = set
            .notetypes
            .iter()
            .map(|nt| {
                (
                    nt.id.0.to_string(),
                    encode::notetype_json(nt, other(OtherKind::Notetype, nt.id.0)),
                )
            })
            .collect();
        let decks: serde_json::Map<String, serde_json::Value> = set
            .decks
            .iter()
            .map(|d| {
                (
                    d.id.0.to_string(),
                    encode::deck_json(d, other(OtherKind::Deck, d.id.0)),
                )
            })
            .collect();
        let dconf: serde_json::Map<String, serde_json::Value> = set
            .presets
            .iter()
            .map(|p| {
                (
                    p.id.0.to_string(),
                    encode::preset_json(p, other(OtherKind::Preset, p.id.0)),
                )
            })
            .collect();
        let conf: serde_json::Map<String, serde_json::Value> = match extras {
            Some(e) => e
                .config
                .iter()
                .map(|(k, _, _, v)| {
                    let value = serde_json::from_str(v)
                        .unwrap_or_else(|_| serde_json::Value::String(v.clone()));
                    (k.clone(), value)
                })
                .collect(),
            None => set
                .config
                .iter()
                .map(|(k, v)| ((*k).to_owned(), v.clone()))
                .collect(),
        };
        // Schema 11 keeps tags as `{tag: usn}`; collapsed state has no place there.
        let tags: serde_json::Map<String, serde_json::Value> = extras
            .map(|e| {
                e.tags
                    .iter()
                    .map(|(tag, usn, _, _)| (tag.clone(), serde_json::json!(usn)))
                    .collect()
            })
            .unwrap_or_default();
        tx.execute(
            "INSERT INTO col VALUES (1, ?1, ?6, ?7, 11, ?8, ?9, ?10, ?5, ?2, ?3, ?4, ?11)",
            params![
                set.crt,
                serde_json::Value::Object(models).to_string(),
                serde_json::Value::Object(decks).to_string(),
                serde_json::Value::Object(dconf).to_string(),
                serde_json::Value::Object(conf).to_string(),
                col_mod,
                col_scm,
                col_dty,
                col_usn,
                col_ls,
                serde_json::Value::Object(tags).to_string(),
            ],
        )
        .map_err(sqlite_err)?;
        for (oid, kind, grave_usn) in extras.map(|e| e.graves.as_slice()).unwrap_or_default() {
            tx.execute(
                "INSERT INTO graves VALUES (?1, ?2, ?3)",
                params![grave_usn, oid, kind],
            )
            .map_err(sqlite_err)?;
        }
    } else {
        tx.execute_batch(SCHEMA_18).map_err(sqlite_err)?;
        tx.execute(
            "INSERT INTO col VALUES (1, ?1, ?2, ?3, 18, ?4, ?5, ?6, '', '', '', '', '')",
            params![set.crt, col_mod, col_scm, col_dty, col_usn, col_ls],
        )
        .map_err(sqlite_err)?;
        match extras {
            Some(e) => {
                // Anki stores config values as JSON blobs.
                for (key, key_usn, mtime, value) in &e.config {
                    tx.execute(
                        "INSERT INTO config VALUES (?1, ?2, ?3, ?4)",
                        params![key, key_usn, mtime, value.as_bytes()],
                    )
                    .map_err(sqlite_err)?;
                }
                for (tag, tag_usn, collapsed, config) in &e.tags {
                    tx.execute(
                        "INSERT INTO tags VALUES (?1, ?2, ?3, ?4)",
                        params![tag, tag_usn, collapsed, config],
                    )
                    .map_err(sqlite_err)?;
                }
                for (oid, kind, grave_usn) in &e.graves {
                    tx.execute(
                        "INSERT INTO graves VALUES (?1, ?2, ?3)",
                        params![oid, kind, grave_usn],
                    )
                    .map_err(sqlite_err)?;
                }
            }
            None => {
                for (key, value) in &set.config {
                    tx.execute(
                        "INSERT INTO config VALUES (?1, 0, 0, ?2)",
                        params![key, serde_json::to_vec(value)?],
                    )
                    .map_err(sqlite_err)?;
                }
            }
        }
        for nt in &set.notetypes {
            tx.execute(
                "INSERT INTO notetypes VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    nt.id.0,
                    nt.name,
                    nt.mtime.0,
                    usn(nt.usn.0),
                    encode::notetype_config(nt, other(OtherKind::Notetype, nt.id.0))
                ],
            )
            .map_err(sqlite_err)?;
            for (ord, f) in nt.fields.iter().enumerate() {
                tx.execute(
                    "INSERT INTO fields VALUES (?1, ?2, ?3, ?4)",
                    params![nt.id.0, ord as i64, f.name, encode::field_config(f)],
                )
                .map_err(sqlite_err)?;
            }
            for (ord, t) in nt.templates.iter().enumerate() {
                tx.execute(
                    "INSERT INTO templates VALUES (?1, ?2, ?3, ?4, ?6, ?5)",
                    params![
                        nt.id.0,
                        ord as i64,
                        t.name,
                        t.mtime.0,
                        encode::template_config(t),
                        usn(t.usn.0)
                    ],
                )
                .map_err(sqlite_err)?;
            }
        }
        for deck in &set.decks {
            let native = NativeDeckName::from_human_name(&deck.name)?;
            tx.execute(
                "INSERT INTO decks VALUES (?1, ?2, ?3, ?6, ?4, ?5)",
                params![
                    deck.id.0,
                    native.0,
                    deck.mtime.0,
                    encode::deck_common(deck, other(OtherKind::Deck, deck.id.0)),
                    encode::deck_kind(deck),
                    usn(deck.usn.0)
                ],
            )
            .map_err(sqlite_err)?;
        }
        for preset in &set.presets {
            tx.execute(
                "INSERT INTO deck_config VALUES (?1, ?2, ?3, ?5, ?4)",
                params![
                    preset.id.0,
                    preset.name,
                    preset.mtime.0,
                    encode::preset_config(preset, other(OtherKind::Preset, preset.id.0)),
                    usn(preset.usn.0)
                ],
            )
            .map_err(sqlite_err)?;
        }
    }
    let note_extras: HashMap<i64, (i64, &str)> = extras
        .map(|e| {
            e.note_extras
                .iter()
                .map(|(id, flags, data)| (*id, (*flags, data.as_str())))
                .collect()
        })
        .unwrap_or_default();
    for n in &set.notes {
        let (flags, data) = note_extras.get(&n.id.0).copied().unwrap_or((0, ""));
        tx.execute(
            "INSERT INTO notes VALUES (?1, ?2, ?3, ?4, ?9, ?5, ?6, ?7, ?8, ?10, ?11)",
            params![
                n.id.0,
                n.guid,
                n.notetype_id.0,
                n.mtime.0,
                join_tags(&n.tags),
                join_fields(&n.fields),
                n.sort_field.clone().unwrap_or_default(),
                i64::from(n.checksum.unwrap_or(0)),
                usn(n.usn.0),
                flags,
                data,
            ],
        )
        .map_err(sqlite_err)?;
    }
    for c in &set.cards {
        tx.execute(
            "INSERT INTO cards VALUES (?1, ?2, ?3, ?4, ?5, ?18, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, \
             ?14, ?15, ?16, ?17)",
            params![
                c.id.0,
                c.note_id.0,
                c.deck_id.0,
                c.template_idx,
                c.mtime.0,
                c.ctype as i64,
                c.queue as i64,
                c.due,
                c.interval,
                c.ease_factor,
                c.reps,
                c.lapses,
                c.remaining_steps,
                c.original_due,
                c.original_deck_id.0,
                c.flags,
                c.data.to_json(),
                usn(c.usn.0),
            ],
        )
        .map_err(sqlite_err)?;
    }
    for r in &set.revlog {
        tx.execute(
            "INSERT INTO revlog VALUES (?1, ?2, ?9, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                r.id.0,
                r.card_id.0,
                r.button_chosen,
                r.interval,
                r.last_interval,
                r.ease_factor,
                r.taken_millis,
                revlog_kind_number(r),
                usn(r.usn.0),
            ],
        )
        .map_err(sqlite_err)?;
    }
    tx.commit().map_err(sqlite_err)?;
    Ok(())
}

fn revlog_kind_number(entry: &RevlogEntry) -> i64 {
    use crate::revlog::RevlogReviewKind as K;
    match entry.review_kind {
        K::Learning => 0,
        K::Review => 1,
        K::Relearning => 2,
        K::Filtered => 3,
        K::Manual => 4,
        K::Rescheduled => 5,
    }
}
