//! Restoring a `.colpkg` (P08.05, ANALYSIS §20.1, §21): the package's collection replaces ours.
//!
//! The new collection is built beside the target in a temp file (our schema, every row with its
//! original id, mtime and usn), closed with a `FULL` checkpoint, then renamed over the target,
//! so a failure leaves the old collection untouched. The caller has closed the old collection
//! and backed it up (ADR-0008).

use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::time::SystemTime;

use serde_json::json;
use unicase::UniCase;

use super::foreign::{CollectionExtras, ImportSet};
use super::package::PackageReader;
use super::package::error::PackageFailure;
use super::package::media::PackageMediaEntry;
use super::package::tempfile::{MEDIA_TEMP_SUFFIX, TEMP_PREFIX, TempFile, is_restore_media_temp};
use super::{ImportFixKind, ImportLog, NOT_PUT_BACK, RestoredPackage, progress_label};
use crate::backup::{has_content_beside, is_raw_copy, same_bytes};
use crate::collection::{CollectionBuilder, CollectionPaths};
use crate::config::{BoolKey, ConfigKey};
use crate::deckconfig::fsrs_pending::{PENDING_KEY, restored_marker};
use crate::decks::NativeDeckName;
use crate::error::{AppError, Result};
use crate::ids::Usn;
use crate::limits::flatten_levels;
use crate::media::{
    add_hash_suffix_to_file_stem, file_sha1, normalize_filename, nth_hashed_name, sha1_digest_hex,
    sha1_hex, validate_filename, windows_device_safe_name,
};
use crate::progress::JobContext;
use crate::storage::sidecar;
use crate::tags::TAG_LEVEL_SEPARATOR;
use crate::text::rewrite_media_refs;
use crate::time::{SystemClock, TimestampSecs};

/// What is in the collection's place: length and time of the file and of what SQLite keeps rows in
/// beside it.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct OnDisk([Option<(u64, SystemTime)>; 3]);

impl OnDisk {
    pub(crate) fn of(col_path: &Path) -> std::io::Result<Self> {
        let mut found = [None; 3];
        for (found, sibling) in found.iter_mut().zip(["", "-wal", "-journal"]) {
            match std::fs::metadata(sidecar(col_path, sibling)) {
                Ok(meta) => *found = Some((meta.len(), meta.modified()?)),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(e),
            }
        }
        Ok(Self(found))
    }
}

/// A sync tool or the user put another file there: it is in no safety copy.
fn changed_meanwhile() -> AppError {
    AppError::conflict("another program changed the collection file during the restore")
        .with_details(json!({ "reason": "changedMeanwhile" }))
}

/// Replaces `col_path` with the collection in `colpkg`, unless it isn't as `before` any more;
/// restores its media into `media_folder`.
pub(crate) fn restore_colpkg(
    colpkg: &Path,
    col_path: &Path,
    before: &OnDisk,
    media_folder: &Path,
    job: &JobContext,
) -> Result<RestoredPackage> {
    // The safety copy is made: the screen says "Restoring…" from here on.
    job.report(progress_label::IMPORTING_CARDS, 0, None);
    let mut reader = PackageReader::open_colpkg(colpkg)?;
    let mut set = ImportSet::read_package(&mut reader, job)?;
    // Anki restores a scheduler v1 collection as it is and won't schedule until the user runs this
    // upgrade (`SchedulerUpgradeRequired`); Jade has no v1, so it runs here. Jade's own packages
    // hold v2 answers whatever their `schedVer` says (see `export_colpkg_file`): they restore as
    // they are.
    if set.sched_v1 && reader.written_by_jade() {
        set.sched_v1 = false;
    }
    set.upgrade_to_v2_scheduler();
    // Every media name is decided before anything is built or written, so a refused package
    // leaves the collection and the media folder untouched.
    let media = plan_media(&mut reader, &set, media_folder)?;
    job.check_cancelled()?;
    let dir = folder_of(col_path);
    // Becomes the live collection: 0600 on Unix, as Anki's `NamedTempFile`.
    let (temp, file) = TempFile::create_private_in(dir, NEW_COLLECTION_SUFFIX)?;
    drop(file);
    let renamed_decks = build_collection(temp.path(), media_folder, &set, &media.renamed, job)?;
    let media_files = restore_media(&mut reader, &media.targets, media_folder, job)?;
    set.add_fix(ImportFixKind::DeckNameNormalized, renamed_decks);
    let mut log = ImportLog::default();
    log.add_fixes(&set.fixes);
    job.check_cancelled()?;
    // The last look, just before anything is moved.
    if OnDisk::of(col_path).ok().as_ref() != Some(before) {
        return Err(changed_meanwhile());
    }
    replace_file(temp, col_path, &|from, to| std::fs::rename(from, to))?;
    Ok(RestoredPackage {
        media_files,
        fixed_values: log.fixed_values,
        dropped_other: log.dropped_other,
    })
}

/// The new collection's temporary name ends with this until it replaces the old one.
pub(super) const NEW_COLLECTION_SUFFIX: &str = ".restore.anki2";

const SIBLINGS: [&str; 3] = ["-wal", "-shm", "-journal"];

/// Follows the new collection's temporary name in the name of an old sibling moved aside.
const ASIDE: &str = ".old";

fn folder_of(col_path: &Path) -> &Path {
    col_path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."))
}

/// Renames `new` over the database `target`. The old file's siblings go first, or SQLite would
/// read them with the new file. They are only moved aside until the rename has worked, and put
/// back if it fails: the old `-wal` can hold rows the old file alone doesn't have. After a crash
/// in between, or if they can't be put back now ([`NOT_PUT_BACK`]), [`undo_interrupted_restore`]
/// does it.
///
/// `rename` is `std::fs::rename`, except in tests.
pub(super) fn replace_file(
    new: TempFile,
    target: &Path,
    rename: &dyn Fn(&Path, &Path) -> std::io::Result<()>,
) -> Result<()> {
    let mut aside: Vec<(PathBuf, PathBuf)> = Vec::new();
    let replaced = move_aside(new.path(), target, &mut aside).and_then(|()| {
        // On disk in this order: the new file must never be there with the old siblings, nor the
        // old siblings gone before the new file is there.
        sync_dir(folder_of(target));
        rename(new.path(), target)?;
        sync_dir(folder_of(target));
        Ok(())
    });
    let Err(err) = replaced else {
        for (_, old) in aside {
            // Best effort: one that stays is swept as a stale temporary.
            let _ = std::fs::remove_file(old);
        }
        return Ok(());
    };
    let mut put_back = true;
    for (from, to) in &aside {
        put_back &= try_a_few_times(|| rename(to, from)).is_ok();
    }
    if put_back {
        return Err(err.into());
    }
    // While the new file is there, `undo_interrupted_restore` knows whose rows those are.
    new.keep();
    Err(AppError::io(format!(
        "the old collection's files are not all in place: {err}"
    ))
    .with_details(json!({ "reason": NOT_PUT_BACK })))
}

/// A virus scanner or a backup tool holds a file it has just seen renamed, but not for long.
fn try_a_few_times(step: impl Fn() -> std::io::Result<()>) -> std::io::Result<()> {
    for _ in 0..3 {
        if step().is_ok() {
            return Ok(());
        }
        std::thread::sleep(std::time::Duration::from_millis(200));
    }
    step()
}

/// Moves the siblings of `target` aside, each noted in `aside` as (old name, new name).
pub(super) fn move_aside(
    new: &Path,
    target: &Path,
    aside: &mut Vec<(PathBuf, PathBuf)>,
) -> std::io::Result<()> {
    for sibling in SIBLINGS {
        let from = sidecar(target, sibling);
        // Named after the temp file: undone while that is there, swept as its leftover later.
        let to = sidecar(new, &format!("{ASIDE}{sibling}"));
        match std::fs::rename(&from, &to) {
            Ok(()) => aside.push((from, to)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
    }
    Ok(())
}

/// See [`super::undo_interrupted_restore`].
pub(super) fn undo_interrupted_restore(col_path: &Path) -> Result<()> {
    let undo = || -> std::io::Result<()> {
        let folder = folder_of(col_path);
        let names: Vec<PathBuf> = match std::fs::read_dir(folder) {
            Ok(entries) => entries
                .map(|entry| Ok(entry?.path()))
                .collect::<std::io::Result<_>>()?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(e),
        };
        let mut undone = false;
        for aside in &names {
            let Some((new, sibling)) = moved_aside(aside) else {
                continue;
            };
            let to = sidecar(col_path, sibling);
            let in_use = std::fs::symlink_metadata(&to).is_ok_and(|m| m.is_file() && m.len() > 0);
            if in_use || !belongs_to_old_file(&new, col_path)? {
                continue;
            }
            std::fs::rename(aside, to)?;
            undone = true;
        }
        if undone {
            sync_dir(folder);
        }
        Ok(())
    };
    undo().map_err(|e| AppError::from(e).with_details(json!({ "reason": "unreadable" })))
}

/// For the name [`move_aside`] gives a sibling: the new collection's temporary name and which
/// sibling it was.
fn moved_aside(path: &Path) -> Option<(PathBuf, &'static str)> {
    let name = path.file_name()?.to_str()?;
    SIBLINGS.into_iter().find_map(|sibling| {
        let new = name.strip_suffix(sibling)?.strip_suffix(ASIDE)?;
        (new.starts_with(TEMP_PREFIX) && new.ends_with(NEW_COLLECTION_SUFFIX))
            .then(|| (path.with_file_name(new), sibling))
    })
}

/// Whether siblings moved aside for `new` still belong to `target`: `new` was not renamed over
/// it, and nothing has written to `target` since `new` was built. SQLite would put the old pages
/// of a `-wal` over newer ones.
fn belongs_to_old_file(new: &Path, target: &Path) -> std::io::Result<bool> {
    let modified = |path: &Path| match std::fs::metadata(path) {
        Ok(m) => m.modified().map(Some),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    };
    // A missing `target` was missing before the restore too: only its siblings were left.
    Ok(match (modified(new)?, modified(target)?) {
        (Some(new), Some(target)) => target <= new,
        (new, _) => new.is_some(),
    })
}

/// A-FIX-IMPORT-1: `backup` must exist and be written at or after `not_before` (an older file is
/// not a backup of the current collection). It must open as a package, or be a raw copy
/// (`backup::keep_closed_copy`): the only safety copy a damaged collection can have. A raw copy
/// can't be judged by its content, so it must be a regular file with the bytes of the collection.
///
/// Returns what the backup is of, for [`restore_colpkg`] to compare with.
pub(crate) fn verify_fresh_backup(
    col_path: &Path,
    backup: &Path,
    not_before: TimestampSecs,
) -> Result<OnDisk> {
    let refuse = |why: String| {
        AppError::conflict(format!(
            "refusing to replace the collection: {why}; back it up first"
        ))
        .with_details(serde_json::json!({ "reason": "noVerifiedBackup" }))
    };
    // Before anything else, so that a change from here on shows.
    let before =
        OnDisk::of(col_path).map_err(|e| refuse(format!("the collection can't be read ({e})")))?;
    let exists = before.0[0].is_some();
    if !exists && !has_content_beside(col_path) {
        return Ok(before);
    }
    let written = std::fs::metadata(backup)
        .and_then(|m| m.modified())
        .map_err(|_| refuse("the backup was not written".into()))?;
    let secs = written
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_secs()).unwrap_or(i64::MAX));
    if secs < not_before.0 {
        return Err(refuse("the backup is older than this restore".into()));
    }
    if is_raw_copy(backup) {
        let regular = std::fs::symlink_metadata(backup).is_ok_and(|m| m.is_file());
        let empty = std::fs::metadata(backup).is_ok_and(|m| m.len() == 0);
        let was_empty = match std::fs::metadata(col_path) {
            Ok(m) => m.len() == 0,
            Err(e) => e.kind() == std::io::ErrorKind::NotFound,
        };
        if !regular || (empty && !was_empty) {
            return Err(refuse("the raw backup copy is empty or not a file".into()));
        }
        return if exists && !same_bytes(backup, col_path)? {
            Err(changed_meanwhile())
        } else {
            Ok(before)
        };
    }
    PackageReader::open_colpkg(backup)
        .map(|_| before)
        .map_err(|e| refuse(format!("the backup is unreadable ({})", e.message)))
}

/// Builds the restored collection at `path`. Notes referencing a media file the restore
/// renamed (`renamed`: package name → stored name, see [`plan_media`]) get the new name in their fields,
/// mtime now, usn -1 and a recomputed sort field and checksum. Deck names and tags with too many
/// levels (`limits::MAX_NESTING`) are flattened, with mtime now and usn -1. Every other row is
/// copied as it is. Returns how many decks got another name than they have in the package, which an
/// `.apkg` import counts too.
fn build_collection(
    path: &Path,
    media_folder: &Path,
    set: &ImportSet,
    renamed: &HashMap<String, String>,
    job: &JobContext,
) -> Result<u32> {
    let mut renamed_decks = 0;
    let mut paths = CollectionPaths::beside(path);
    paths.media_folder = media_folder.to_path_buf();
    // Creation uses the system clock (this is the app's restore path, not scheduling).
    let mut col = CollectionBuilder::new(path)
        .paths(paths)
        .clock(Arc::new(SystemClock))
        .build()?;
    col.transact_no_undo(|col| {
        let db = col.storage.db();
        db.execute_batch(
            "DELETE FROM notetypes; DELETE FROM fields; DELETE FROM templates; \
             DELETE FROM decks; DELETE FROM deck_config;",
        )?;
        db.execute("UPDATE col SET crt = ?1", [set.crt.0])?;
        for nt in &set.notetypes {
            col.storage.put_notetype(nt)?;
        }
        for preset in &set.presets {
            col.storage.put_deck_config(preset)?;
        }
        let mut deep_decks = Vec::new();
        for deck in &set.decks {
            let name = NativeDeckName::from_human_name(&deck.name)?;
            let flat = name.flattened();
            if flat.is_some() || name.human_name() != deck.name {
                renamed_decks += 1;
            }
            match flat {
                Some(flat) => deep_decks.push((flat, deck)),
                None => col.storage.put_deck(&name, deck)?,
            }
        }
        // Names with too many levels are flattened, a local change. Last, so that every other
        // deck keeps its name.
        for (flat, deck) in deep_decks {
            let flat = col.unique_deck_name(flat, Some(deck.id))?;
            let mut deck = deck.clone();
            deck.mtime = col.now_secs();
            deck.usn = Usn::PENDING;
            col.storage.put_deck(&flat, &deck)?;
        }
        if set.decks.iter().all(|d| d.id.0 != 1) {
            col.storage.ensure_default_deck(col.now_secs())?;
        }
        let extras = &set.extras;
        for (i, note) in set.notes.iter().enumerate() {
            if i % 256 == 0 {
                job.check_cancelled()?;
            }
            let mut note = Cow::Borrowed(note);
            if extras.tags.is_empty() {
                // A package without a tag list: rebuild it from the notes.
                let note = note.to_mut();
                note.tags = col.register_tags(&note.tags)?;
                note.usn = set.notes[i].usn;
            }
            if note.tags.iter().any(|tag| flat_tag(tag).is_some()) {
                let now = col.now_secs();
                let note = note.to_mut();
                for tag in &mut note.tags {
                    if let Some(flat) = flat_tag(tag) {
                        *tag = flat;
                    }
                }
                note.mtime = now;
                note.usn = Usn::PENDING;
            }
            if let Some(fields) = rewritten_fields(&note.fields, renamed) {
                let now = col.now_secs();
                let note = note.to_mut();
                note.fields = fields;
                note.mtime = now;
                note.usn = Usn::PENDING;
                // A note whose type is missing from the package (a broken package) keeps the
                // stored sort field and checksum.
                if let Some(nt) = set.notetypes.iter().find(|nt| nt.id == note.notetype_id) {
                    crate::storage::fill_sort_field_and_checksum(note, nt);
                }
            }
            col.storage.put_note(&note)?;
        }
        for card in &set.cards {
            col.storage.put_card(card)?;
        }
        for entry in &set.revlog {
            col.storage.put_revlog(entry)?;
        }
        Ok(())
    })?;
    // Rows outside the model, written raw after the transaction so nothing (e.g. `col.mod`
    // bumping) overwrites them.
    restore_extras(&col, set)?;
    // Add-on data (A-P08.04): our own backups carry it in the config rows restored above;
    // packages from Anki carry it on the objects.
    for (&(kind, id), blob) in &set.others.blobs {
        if col.other_blob(kind, id)?.is_none() {
            col.transact_no_undo(|col| col.set_other_blob(kind, id, Some(blob)))?;
        }
    }
    col.close()?;
    Ok(renamed_decks)
}

/// The flat form of a tag with too many levels (`limits::MAX_NESTING`).
fn flat_tag(tag: &str) -> Option<String> {
    flatten_levels(tag, TAG_LEVEL_SEPARATOR)
}

/// The stored JSON text of a config key.
fn config_value<'a>(extras: &'a CollectionExtras, key: &str) -> Option<&'a str> {
    let row = extras.config.iter().find(|(k, ..)| k == key)?;
    Some(&row.3)
}

fn restore_extras(col: &crate::collection::Collection, set: &ImportSet) -> Result<()> {
    let extras = &set.extras;
    let db = col.storage.db();
    let tx = db.unchecked_transaction()?;
    if !extras.config.is_empty() {
        tx.execute("DELETE FROM config", [])?;
        for (key, usn, mtime, value) in &extras.config {
            let marker;
            let value = if key == PENDING_KEY {
                let Some(all) = restored_marker(value)? else {
                    continue;
                };
                marker = all;
                &marker
            } else {
                value
            };
            tx.execute(
                "INSERT INTO config VALUES (?1, ?2, ?3, ?4)",
                rusqlite::params![key, usn, mtime, value],
            )?;
        }
    }
    let put_config = |key: &str, value: &str| {
        tx.execute(
            "INSERT OR REPLACE INTO config VALUES (?1, 0, 0, ?2)",
            [key, value],
        )
    };
    // Anki stores `fsrs` only once the user has switched it and reads a missing key as off
    // (`config/bool.rs` `get_config_bool`); Jade reads it as on, so an SM-2 user's is written out.
    if config_value(extras, BoolKey::Fsrs.as_str()).is_none() {
        put_config(BoolKey::Fsrs.as_str(), "false")?;
    }
    if set.sched_v1 {
        // The rest of Anki's upgrade (`scheduler/upgrade.rs:115-125`).
        put_config(ConfigKey::SchedulerVersion.as_str(), "2")?;
        if set.creation_offset.is_none() {
            let offset = col.clock().local_offset_mins_at(set.crt);
            put_config(ConfigKey::CreationOffset.as_str(), &offset.to_string())?;
        }
    }
    if !extras.tags.is_empty() {
        tx.execute("DELETE FROM tags", [])?;
        let mut deep_tags = Vec::new();
        // Schema 11 holds tags that differ only in case and repeated deletion records; Anki
        // keeps the first (`storage/tag/mod.rs:150-155`, `schema18_upgrade.sql`).
        for (tag, usn, collapsed, config) in &extras.tags {
            if let Some(flat) = flat_tag(tag) {
                deep_tags.push(flat);
                continue;
            }
            tx.execute(
                "INSERT OR IGNORE INTO tags VALUES (?1, ?2, ?3, ?4)",
                rusqlite::params![tag, usn, collapsed, config],
            )?;
        }
        for flat in deep_tags {
            tx.execute(
                "INSERT OR IGNORE INTO tags VALUES (?1, ?2, 0, NULL)",
                rusqlite::params![flat, Usn::PENDING.0],
            )?;
        }
    } else {
        // Tags rebuilt from notes are not local changes in a restored collection.
        tx.execute("UPDATE tags SET usn = 0", [])?;
    }
    tx.execute("DELETE FROM graves", [])?;
    for (oid, kind, usn) in &extras.graves {
        tx.execute(
            "INSERT OR IGNORE INTO graves VALUES (?1, ?2, ?3)",
            rusqlite::params![oid, kind, usn],
        )?;
    }
    for (id, flags, data) in &extras.note_extras {
        tx.execute(
            "UPDATE notes SET flags = ?2, data = ?3 WHERE id = ?1",
            rusqlite::params![id, flags, data],
        )?;
    }
    if let Some([_, _, dty, usn, ls]) = extras.col_row {
        // `mod` and `scm` are now, as in Anki (`check_collection_and_mod_schema`, anki-ref
        // `rslib/src/import_export/package/colpkg/import.rs:59-78`): the next sync has to be a
        // full one and asks. An ordinary one would bring back what the restore undid.
        let now = col.clock().now_millis().0;
        tx.execute(
            "UPDATE col SET mod = ?1, scm = ?1, dty = ?2, usn = ?3, ls = ?4",
            rusqlite::params![now, dty, usn, ls],
        )?;
    }
    tx.commit()?;
    Ok(())
}

/// Each field with renamed media references rewritten, or `None` if no field changed.
fn rewritten_fields(fields: &[String], renamed: &HashMap<String, String>) -> Option<Vec<String>> {
    if renamed.is_empty() {
        return None;
    }
    let mut out: Option<Vec<String>> = None;
    for (i, field) in fields.iter().enumerate() {
        if let Some(new) = rewrite_media_refs(field, renamed) {
            out.get_or_insert_with(|| fields.to_vec())[i] = new;
        }
    }
    out
}

/// Where the package's media goes, decided before anything is written.
struct MediaPlan<'a> {
    /// Each media entry with the path it is written to; those with a clean name first.
    targets: Vec<(&'a PackageMediaEntry, PathBuf)>,
    /// Package name → stored name, for the files that got another name than their cleaned-up one.
    renamed: HashMap<String, String>,
}

/// Decides every media name before anything is written (SEC-COLPKG-MEDIA-NAME). A package name
/// must be one plain path component (Anki `filename_is_safe`, anki-ref `rslib/io/src/lib.rs:
/// 313-321`) and is normalised as Anki does (A-COLPKG-MEDIA-ANKI-NAMES; A-P08.02: fix the value
/// rather than reject the file, as Anki does for legacy packages, `package/media.rs:81-94`). On
/// an OS that reads the name as a device (Windows 10: `con .png`) the device fallback is used
/// and the notes follow (see [`device_fallback_target`]). Two entries that would be one file, the
/// same name once cleaned up or, where the folder ignores case, but for that, are both kept: one
/// gets another name ([`clash_target`]) and the notes that use it follow. A name with nothing
/// usable refuses the whole restore.
fn plan_media<'a>(
    reader: &mut PackageReader,
    set: &'a ImportSet,
    media_folder: &Path,
) -> Result<MediaPlan<'a>> {
    let names = set
        .media
        .iter()
        .map(|entry| {
            is_one_plain_component(&entry.name)
                .then(|| restore_media_name(&entry.name))
                .flatten()
                .ok_or_else(|| unsafe_media_name(&entry.zip_name))
        })
        .collect::<Result<Vec<String>>>()?;
    // A name is probed (which opens nothing) before any file of that name is read. Names are
    // compared case-folded: NTFS and APFS ignore case, so `CON_.png` and `con_.png` are one file.
    let mut taken: HashSet<String> = names.iter().map(|name| name.to_lowercase()).collect();
    // The folder is asked only if the package has two names that differ in nothing but case.
    let mut by_case: HashMap<UniCase<&str>, &str> = HashMap::new();
    let differ_in_case = names
        .iter()
        .any(|name| *by_case.entry(UniCase::new(name)).or_insert(name) != name);
    let one_case = differ_in_case && ignores_case(media_folder)?;
    let file_key = |name: &str| match one_case {
        true => UniCase::new(name).to_folded_case(),
        false => name.to_owned(),
    };
    // The entry each file in the folder will hold, and the name it has there.
    let mut files: HashMap<String, (&PackageMediaEntry, String)> = HashMap::new();
    let mut entries: Vec<_> = set.media.iter().zip(names).collect();
    // A file whose name had to be cleaned up gives way to the one that has the name.
    entries.sort_by_key(|(entry, name)| entry.name != *name);
    let mut plan = MediaPlan {
        targets: Vec::with_capacity(entries.len()),
        renamed: HashMap::new(),
    };
    for (entry, name) in entries {
        let safe = windows_device_safe_name(media_folder, &name)
            .ok_or_else(|| unsafe_media_name(&entry.zip_name))?;
        if !reader.has_entry(&entry.zip_name) {
            // Listed but absent: nothing is restored, so it has no name to keep from the others.
            continue;
        }
        let stored = if safe == name {
            match files.get(&file_key(&name)) {
                Some((other, theirs)) if !same_content(reader, other, entry)? => {
                    if other.name != *theirs {
                        // Its name was cleaned up too: the notes follow both.
                        let from = plan.renamed.entry(other.name.clone());
                        from.or_insert_with(|| theirs.clone());
                    }
                    let stored = clash_target(reader, entry, media_folder, &name, &taken)?;
                    taken.insert(stored.to_lowercase());
                    plan.renamed.insert(entry.name.clone(), stored.clone());
                    stored
                }
                _ => name,
            }
        } else {
            let Some(stored) = device_fallback_target(reader, entry, media_folder, safe, &taken)?
            else {
                // Listed but absent from the zip: nothing is restored and no note is rewritten.
                continue;
            };
            taken.insert(stored.to_lowercase());
            // The entry that has this name comes first and keeps the references to it.
            let from = plan.renamed.entry(name);
            from.or_insert_with(|| stored.clone());
            plan.renamed.insert(entry.name.clone(), stored.clone());
            stored
        };
        let file = files.entry(file_key(&stored));
        file.or_insert_with(|| (entry, stored.clone()));
        let target = media_target(media_folder, &stored, &entry.zip_name)?;
        plan.targets.push((entry, target));
    }
    Ok(plan)
}

/// Whether two names that differ only in case are one file in `folder` (NTFS, APFS). Asks the
/// folder, or the closest one there is when it is not made yet, with a temp file.
pub(super) fn ignores_case(folder: &Path) -> Result<bool> {
    #[cfg(test)]
    if let Some(fake) = fake_case::get() {
        return Ok(fake);
    }
    let there = folder.ancestors().find(|dir| dir.is_dir());
    let there = there.unwrap_or_else(|| Path::new("."));
    let (temp, _file) = TempFile::create_in(there, MEDIA_TEMP_SUFFIX)?;
    let name = temp.path().file_name().unwrap_or_default();
    Ok(there.join(name.to_ascii_uppercase()).exists())
}

/// Test seam: what [`ignores_case`] answers on this thread.
#[cfg(test)]
pub(super) mod fake_case {
    use std::cell::Cell;

    thread_local! {
        static FAKE: Cell<Option<bool>> = const { Cell::new(None) };
    }

    pub(in crate::import_export) fn set(ignores: Option<bool>) {
        FAKE.set(ignores);
    }

    pub(super) fn get() -> Option<bool> {
        FAKE.get()
    }
}

/// The name for a media file whose own name is a device on this OS: the `fallback`
/// (`con_.png`) when it is free, else `con_-<sha1>.png` (Anki's `add_hash_suffix_to_file_stem`,
/// which cuts a long name to fit). Free = no other package entry is stored under it (case
/// ignored, as NTFS does; `taken` holds lowercased names), and the media folder has no file of
/// that name or one with the same bytes. Neither free (or the hashed name a device too) refuses
/// the restore; a file there that cannot be read is an I/O error. `None` if the entry is listed
/// but absent from the zip (Legacy). The entry's bytes are read only to compare or hash;
/// nothing is written.
fn device_fallback_target(
    reader: &mut PackageReader,
    entry: &PackageMediaEntry,
    media_folder: &Path,
    fallback: String,
    taken: &HashSet<String>,
) -> Result<Option<String>> {
    let Some(hash) = content_hash(reader, entry)? else {
        return Ok(None);
    };
    let hashed = add_hash_suffix_to_file_stem(&fallback, &hash);
    for name in [fallback, hashed] {
        // Probed before the file is read: reading a device could block.
        if taken.contains(&name.to_lowercase())
            || windows_device_safe_name(media_folder, &name).as_deref() != Some(name.as_str())
        {
            continue;
        }
        match file_sha1(&media_folder.join(&name))? {
            None => return Ok(Some(name)),
            Some(existing) if existing == hash => return Ok(Some(name)),
            Some(_) => {}
        }
    }
    Err(unsafe_media_name(&entry.zip_name))
}

/// The SHA-1 of an entry's file; `None` if it is listed but absent from the zip (Legacy).
fn content_hash(reader: &mut PackageReader, entry: &PackageMediaEntry) -> Result<Option<String>> {
    Ok(match entry.sha1 {
        Some(sha1) => Some(sha1_digest_hex(&sha1)),
        None => reader.read_media(entry)?.map(|data| sha1_hex(&data)),
    })
}

/// Whether two entries may share a file: the same bytes, or one of them has none.
fn same_content(
    reader: &mut PackageReader,
    a: &PackageMediaEntry,
    b: &PackageMediaEntry,
) -> Result<bool> {
    Ok(match (content_hash(reader, a)?, content_hash(reader, b)?) {
        (Some(a), Some(b)) => a == b,
        _ => true,
    })
}

/// The name for a media file whose own `name` another file of the package has: as when a file is
/// added under a taken name (`stem-<sha1>.ext`), one that no entry and no other file in the
/// folder has. Refuses the restore if there is none, which takes a package made for that.
fn clash_target(
    reader: &mut PackageReader,
    entry: &PackageMediaEntry,
    media_folder: &Path,
    name: &str,
    taken: &HashSet<String>,
) -> Result<String> {
    let hash = content_hash(reader, entry)?.unwrap_or_default();
    for nth in 1..=100 {
        let name = nth_hashed_name(name, &hash, nth);
        if taken.contains(&name.to_lowercase())
            || windows_device_safe_name(media_folder, &name).as_deref() != Some(name.as_str())
        {
            continue;
        }
        let existing = file_sha1(&media_folder.join(&name))?;
        if existing.is_none_or(|existing| existing == hash) {
            return Ok(name);
        }
    }
    Err(unsafe_media_name(&entry.zip_name))
}

/// One plain path component: Anki's `filename_is_safe` (`rslib/io/src/lib.rs:313-321`).
fn is_one_plain_component(name: &str) -> bool {
    let mut components = Path::new(name).components();
    matches!(components.next(), Some(Component::Normal(_))) && components.next().is_none()
}

/// The name a package media file is restored under: `normalize_filename` (Anki's rules) applied
/// until the name stops changing, so the result passes `validate_filename`. One pass is not
/// always final (a removed character can leave a letter and its accent to compose, and Anki's
/// own `filename_if_normalized` would then refuse the name). `None` if nothing usable is left.
pub(super) fn restore_media_name(name: &str) -> Option<String> {
    // The second pass only recomposes (NFC after a removal); its output contains no character
    // the normaliser removes, no device prefix, no trailing space or dot and fits in 120 bytes,
    // so a third pass changes nothing. The bound keeps the loop finite: a name still changing
    // after it is refused, never written.
    let mut name = normalize_filename(name)?;
    for _ in 0..2 {
        let next = normalize_filename(&name)?;
        if next == name {
            return Some(name);
        }
        name = next;
    }
    None
}

fn restore_media(
    reader: &mut PackageReader,
    targets: &[(&PackageMediaEntry, PathBuf)],
    media_folder: &Path,
    job: &JobContext,
) -> Result<u32> {
    if targets.is_empty() {
        return Ok(0);
    }
    std::fs::create_dir_all(media_folder)?;
    sweep_media_temps(media_folder);
    let mut written = 0u32;
    let total = u32::try_from(targets.len()).unwrap_or(u32::MAX);
    for (i, (entry, target)) in targets.iter().enumerate() {
        job.check_cancelled()?;
        job.report(
            progress_label::IMPORTING_MEDIA,
            u32::try_from(i).unwrap_or(u32::MAX),
            Some(total),
        );
        let Some(data) = reader.read_media(entry)? else {
            continue;
        };
        if !std::fs::read(target).is_ok_and(|existing| existing == data) {
            write_restored_media(target, &data)?;
        }
        written += 1;
    }
    sync_dir(media_folder);
    Ok(written)
}

/// Removes temp files a killed restore left in the media folder: regular files (never a
/// directory or symlink) named exactly like [`TempFile`]'s media temps. No age threshold is
/// needed: a restore runs alone (the collection is closed and the profile is held), so no other
/// writer has a temp file in this folder. Best effort: a file that cannot be removed stays and
/// media check skips it.
fn sweep_media_temps(media_folder: &Path) {
    let Ok(entries) = std::fs::read_dir(media_folder) else {
        return;
    };
    for entry in entries.flatten() {
        let is_file = entry.file_type().is_ok_and(|t| t.is_file());
        let is_temp = entry
            .file_name()
            .to_str()
            .is_some_and(is_restore_media_temp);
        if is_file && is_temp {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// Best-effort fsync of the media folder after the renames (Unix only; Windows cannot open a
/// directory this way). Files are not synced one by one, as in Anki (`atomic_rename(_, _,
/// false)`): the rename alone guarantees no partial file under a final name.
fn sync_dir(dir: &Path) {
    #[cfg(unix)]
    {
        let _ = std::fs::File::open(dir).and_then(|d| d.sync_all());
    }
    #[cfg(not(unix))]
    let _ = dir;
}

/// Writes one restored media file to `target` atomically: the bytes go to a temp file in the
/// same folder, which is then renamed over `target`. A failure leaves `target` as it was (absent
/// or with its old bytes) and removes the temp file, as Anki's `restore_media_file` (anki-ref
/// `rslib/src/import_export/package/colpkg/import.rs:127-135`).
fn write_restored_media(target: &Path, data: &[u8]) -> Result<()> {
    let dir = target.parent().unwrap_or_else(|| Path::new("."));
    let (temp, mut file) = TempFile::create_in(dir, MEDIA_TEMP_SUFFIX)?;
    write_media_bytes(&mut file, data)?;
    drop(file);
    temp.persist(target, false)
}

/// `write_all`, with a test-only fault injected by [`fail_after`].
fn write_media_bytes(file: &mut std::fs::File, data: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    #[cfg(test)]
    if let Some(bytes) = fail_after::take() {
        file.write_all(&data[..bytes.min(data.len())])?;
        return Err(std::io::Error::other("injected media write failure"));
    }
    file.write_all(data)
}

/// The path a media file named `name` is written to: `media_folder/name`, only if `name` is a
/// usable file name as it stands (not empty, `.` or `..`; already normalised; exactly one plain
/// path component, Anki's `filename_is_safe`, anki-ref `rslib/io/src/lib.rs:313-321`) and the
/// joined path's parent is `media_folder` itself. Anything else is
/// [`PackageFailure::UnsafeMediaName`] naming the package entry (`zip_name`), never a panic.
pub(super) fn media_target(media_folder: &Path, name: &str, zip_name: &str) -> Result<PathBuf> {
    let usable = !name.is_empty()
        && name != "."
        && name != ".."
        && is_one_plain_component(name)
        && validate_filename(name).is_ok();
    let target = media_folder.join(name);
    if usable && target.parent() == Some(media_folder) {
        Ok(target)
    } else {
        Err(unsafe_media_name(zip_name))
    }
}

/// The error for a package media file with no usable name. It names the package entry, not the
/// file name (A-Q6; no card content in errors, ADR-0010).
fn unsafe_media_name(zip_name: &str) -> AppError {
    PackageFailure::UnsafeMediaName.error_with(
        "a media file in the package has no usable file name",
        json!({ "zipName": zip_name }),
    )
}

/// Test-only fault injection: the next media file write on this thread writes `bytes` bytes
/// and then fails, as a full disk or an I/O error mid-file would.
#[cfg(test)]
pub(super) mod fail_after {
    use std::cell::Cell;

    thread_local! {
        static FAIL_AFTER: Cell<Option<usize>> = const { Cell::new(None) };
    }

    pub(in crate::import_export) fn set(bytes: usize) {
        FAIL_AFTER.with(|f| f.set(Some(bytes)));
    }

    pub(super) fn take() -> Option<usize> {
        FAIL_AFTER.with(Cell::take)
    }
}
