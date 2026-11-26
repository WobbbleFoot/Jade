//! Restoring a `.colpkg` (P08.05, ANALYSIS §20.1, §21): the package's collection replaces ours.
//!
//! The new collection is built beside the target in a temp file (our schema, every row with its
//! original id, mtime and usn), closed with a `FULL` checkpoint, then renamed over the target,
//! so a failure leaves the old collection untouched. The caller has closed the old collection
//! and backed it up (ADR-0008).

use std::path::Path;
use std::sync::Arc;

use super::foreign::ImportSet;
use super::package::PackageReader;
use super::package::tempfile::TempFile;
use crate::collection::{CollectionBuilder, CollectionPaths};
use crate::decks::NativeDeckName;
use crate::error::Result;
use crate::ids::Usn;
use crate::progress::JobContext;
use crate::time::SystemClock;

/// Replaces `col_path` with the collection in `colpkg`; restores its media into
/// `media_folder`. Returns the media files restored.
pub(crate) fn restore_colpkg(
    colpkg: &Path,
    col_path: &Path,
    media_folder: &Path,
    job: &JobContext,
) -> Result<u32> {
    let mut reader = PackageReader::open(colpkg)?;
    let set = ImportSet::read_package(&mut reader)?;
    job.check_cancelled()?;
    let dir = col_path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let (temp, file) = TempFile::create_in(dir, ".restore.anki2")?;
    drop(file);
    build_collection(temp.path(), media_folder, &set, job)?;
    let restored = restore_media(&mut reader, &set, media_folder, job)?;
    job.check_cancelled()?;
    for sibling in ["-wal", "-shm", "-journal"] {
        let mut name = col_path.as_os_str().to_owned();
        name.push(sibling);
        match std::fs::remove_file(&name) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
            _ => {}
        }
    }
    std::fs::rename(temp.path(), col_path)?;
    Ok(restored)
}

fn build_collection(
    path: &Path,
    media_folder: &Path,
    set: &ImportSet,
    job: &JobContext,
) -> Result<()> {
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
        for deck in &set.decks {
            let name = NativeDeckName::from_human_name(&deck.name)?;
            col.storage.put_deck(&name, deck)?;
        }
        if set.decks.iter().all(|d| d.id.0 != 1) {
            col.storage.ensure_default_deck(col.now_secs())?;
        }
        for (i, note) in set.notes.iter().enumerate() {
            if i % 256 == 0 {
                job.check_cancelled()?;
            }
            let mut note = note.clone();
            let usn = note.usn;
            note.tags = col.register_tags(&note.tags)?;
            note.usn = usn;
            col.storage.put_note(&note)?;
        }
        for card in &set.cards {
            col.storage.put_card(card)?;
        }
        for entry in &set.revlog {
            col.storage.put_revlog(entry)?;
        }
        // Tags registered above are local changes; a restored collection starts clean.
        col.storage
            .db()
            .execute("UPDATE tags SET usn = ?1", [Usn(0).0])?;
        Ok(())
    })?;
    col.close(false)
}

fn restore_media(
    reader: &mut PackageReader,
    set: &ImportSet,
    media_folder: &Path,
    job: &JobContext,
) -> Result<u32> {
    if set.media.is_empty() {
        return Ok(0);
    }
    std::fs::create_dir_all(media_folder)?;
    let mut written = 0u32;
    let total = u32::try_from(set.media.len()).unwrap_or(u32::MAX);
    for (i, entry) in set.media.iter().enumerate() {
        job.check_cancelled()?;
        job.report(
            "importing.media",
            u32::try_from(i).unwrap_or(u32::MAX),
            Some(total),
        );
        let Some(data) = reader.read_media(entry)? else {
            continue;
        };
        // The reader already rejects separators, `.`, `..` and NUL; this is defence in depth.
        if entry.name.contains(['/', '\\']) {
            continue;
        }
        let target = media_folder.join(&entry.name);
        if !std::fs::read(&target).is_ok_and(|existing| existing == data) {
            std::fs::write(&target, &data)?;
        }
        written += 1;
    }
    Ok(written)
}
