//! A-FIX-IMPORT-1: a full restore is refused unless the backup of the current collection was
//! written for this restore.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use super::colpkg::{NEW_COLLECTION_SUFFIX, OnDisk, move_aside, replace_file};
use super::package::tempfile::TempFile;
use super::package::test_writer::TestDir;
use super::{import_colpkg, undo_interrupted_restore};
use crate::backup::keep_closed_copy;
use crate::collection::CollectionBuilder;
use crate::error::AppErrorKind;
use crate::progress::JobContext;
use crate::storage::sidecar;
use crate::time::TimestampSecs;

fn colpkg() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../testkit/fixtures/parity/packages/latest.colpkg")
}

/// The restore "starts" here; backup files get explicit mtimes around it (no wall clock).
const STARTED: i64 = 1_900_000_000;

fn set_mtime(path: &Path, secs: i64) {
    let at = SystemTime::UNIX_EPOCH + Duration::from_secs(u64::try_from(secs).unwrap());
    std::fs::File::options()
        .write(true)
        .open(path)
        .unwrap()
        .set_modified(at)
        .unwrap();
}

fn existing_collection(dir: &TestDir) -> (PathBuf, Vec<u8>) {
    let target = dir.file("col.anki2");
    CollectionBuilder::new(&target)
        .build()
        .unwrap()
        .close()
        .unwrap();
    let bytes = std::fs::read(&target).unwrap();
    (target, bytes)
}

fn restore(
    dir: &TestDir,
    target: &Path,
    backup: &Path,
    not_before: TimestampSecs,
) -> crate::error::Result<super::RestoredPackage> {
    import_colpkg(
        &colpkg(),
        target,
        &dir.file("media"),
        backup,
        not_before,
        &JobContext::none(),
    )
}

fn assert_refused(err: &crate::error::AppError, target: &Path, before: &[u8]) {
    assert_eq!(err.kind, AppErrorKind::Conflict);
    assert_eq!(err.details.as_ref().unwrap()["reason"], "noVerifiedBackup");
    assert!(err.message.contains("backup"), "{}", err.message);
    assert_eq!(std::fs::read(target).unwrap(), before);
}

#[test]
fn missing_or_unreadable_backup_is_refused_and_the_collection_is_untouched() {
    let dir = TestDir::new();
    let (target, before) = existing_collection(&dir);
    // The forced backup wrote nothing.
    let err = restore(
        &dir,
        &target,
        &dir.file("backups/none.colpkg"),
        TimestampSecs(0),
    )
    .unwrap_err();
    assert_refused(&err, &target, &before);
    // The backup file is not a package.
    let junk = dir.file("junk.colpkg");
    std::fs::write(&junk, b"junk").unwrap();
    let err = restore(&dir, &target, &junk, TimestampSecs(0)).unwrap_err();
    assert_refused(&err, &target, &before);
}

#[test]
fn an_old_valid_backup_does_not_count_when_the_forced_backup_failed() {
    let dir = TestDir::new();
    let (target, before) = existing_collection(&dir);
    // A valid backup from two days ago sits in the folder; this run's backup was not written.
    let old = dir.file("backups/backup-2026-11-24-12.00.00.colpkg");
    std::fs::create_dir_all(old.parent().unwrap()).unwrap();
    std::fs::copy(colpkg(), &old).unwrap();
    set_mtime(&old, STARTED - 2 * 86_400);
    let started = TimestampSecs(STARTED);
    // Handing over the stale file itself is refused (older than this restore) ...
    let err = restore(&dir, &target, &old, started).unwrap_err();
    assert_refused(&err, &target, &before);
    // ... and so is handing over the path the failed backup should have written.
    let err = restore(
        &dir,
        &target,
        &dir.file("backups/backup-new.colpkg"),
        started,
    )
    .unwrap_err();
    assert_refused(&err, &target, &before);
}

#[test]
fn restore_proceeds_with_a_backup_written_in_this_run() {
    let dir = TestDir::new();
    let (target, _) = existing_collection(&dir);
    let started = TimestampSecs(STARTED);
    let backup = dir.file("backups/backup-2026-11-26-12.00.00.colpkg");
    std::fs::create_dir_all(backup.parent().unwrap()).unwrap();
    // The fixture package doubles as a readable backup.
    std::fs::copy(colpkg(), &backup).unwrap();
    set_mtime(&backup, STARTED + 5);
    restore(&dir, &target, &backup, started).unwrap();
}

/// SEC-IMPORT-HARDEN round 1: the restored file becomes the live collection, so it is created
/// 0600 like the extracted one (Anki's `NamedTempFile`), whatever the umask lets through.
#[cfg(unix)]
#[test]
fn the_restored_collection_is_private_to_the_user() {
    use std::os::unix::fs::PermissionsExt;
    let dir = TestDir::new();
    let target = dir.file("col.anki2");
    std::fs::create_dir_all(dir.file("media")).unwrap();
    super::colpkg::restore_colpkg(
        &colpkg(),
        &target,
        &OnDisk::of(&target).unwrap(),
        &dir.file("media"),
        &JobContext::none(),
    )
    .unwrap();
    let mode = std::fs::metadata(&target).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode, 0o600, "mode {mode:o}");
}

/// DAMAGED-WAY-OUT, part B: a collection that doesn't open can only be copied as it is. That copy,
/// written in this run, lets the restore go on, and the old file is still in it afterwards.
#[test]
fn a_damaged_collection_is_restored_over_with_a_raw_copy_of_this_run() {
    let dir = TestDir::new();
    let target = dir.file("col.anki2");
    std::fs::write(&target, "not a database").unwrap();
    std::fs::write(sidecar(&target, "-wal"), "old rows").unwrap();
    let folder = dir.file("backups");
    let copy = keep_closed_copy(&target, &folder, TimestampSecs(STARTED))
        .unwrap()
        .unwrap();
    set_mtime(&copy, STARTED + 5);
    restore(&dir, &target, &copy, TimestampSecs(STARTED)).unwrap();

    let mut col = CollectionBuilder::new(&target).build().unwrap();
    let out = col.check_database(&JobContext::none()).unwrap().output;
    assert!(out.integrity_ok);
    assert_eq!(std::fs::read(&copy).unwrap(), b"not a database");
    let wal = std::fs::read(sidecar(&copy, "-wal")).unwrap();
    assert_eq!(wal, b"old rows");
}

#[test]
fn a_raw_copy_that_is_old_empty_or_not_a_file_is_refused() {
    let dir = TestDir::new();
    let (target, before) = existing_collection(&dir);
    let started = TimestampSecs(STARTED);
    let folder = dir.file("backups");
    let copy = keep_closed_copy(&target, &folder, started)
        .unwrap()
        .unwrap();
    // From an earlier run.
    set_mtime(&copy, STARTED - 60);
    let err = restore(&dir, &target, &copy, started).unwrap_err();
    assert_refused(&err, &target, &before);
    // Empty, though the collection is not.
    std::fs::write(&copy, "").unwrap();
    set_mtime(&copy, STARTED + 5);
    let err = restore(&dir, &target, &copy, started).unwrap_err();
    assert_refused(&err, &target, &before);
    // Not a copy: only its sibling, another name, or no regular file.
    let wal = sidecar(&copy, "-wal");
    let other = dir.file("copy.db");
    let as_folder = folder.join("unrepaired-2030-03-17-17.46.41.db");
    std::fs::create_dir(&as_folder).unwrap();
    for file in [&wal, &other] {
        std::fs::write(file, "x").unwrap();
        set_mtime(file, STARTED + 5);
    }
    for backup in [&wal, &other, &as_folder] {
        let err = restore(&dir, &target, backup, TimestampSecs(0)).unwrap_err();
        assert_refused(&err, &target, &before);
    }
}

/// A file emptied from outside: its copy is as empty, and that is fine. A missing file with rows
/// left in its `-wal` still needs its copy.
#[test]
fn an_empty_or_missing_collection_needs_the_copy_of_what_is_left() {
    for main in [Some(""), None] {
        let dir = TestDir::new();
        let target = dir.file("col.anki2");
        if let Some(main) = main {
            std::fs::write(&target, main).unwrap();
        }
        std::fs::write(sidecar(&target, "-wal"), "old rows").unwrap();
        let none = dir.file("backups/none.colpkg");
        let err = restore(&dir, &target, &none, TimestampSecs(0)).unwrap_err();
        assert_eq!(err.details.as_ref().unwrap()["reason"], "noVerifiedBackup");
        assert!(sidecar(&target, "-wal").exists());

        let started = TimestampSecs(STARTED);
        let copy = keep_closed_copy(&target, &dir.file("backups"), started)
            .unwrap()
            .unwrap();
        set_mtime(&copy, STARTED + 5);
        restore(&dir, &target, &copy, started).unwrap();
        CollectionBuilder::new(&target).build().unwrap();
    }
}

/// The profile's lock binds nobody else: a sync tool may deliver the real file while the new one is
/// being built. That file is not in the safety copy.
#[test]
fn a_file_that_arrives_or_changes_during_the_restore_is_not_replaced() {
    for main in [None, Some("broken")] {
        let dir = TestDir::new();
        let target = dir.file("col.anki2");
        let started = TimestampSecs(STARTED);
        let mut backup = dir.file("backups/none.colpkg");
        if let Some(main) = main {
            std::fs::write(&target, main).unwrap();
            backup = keep_closed_copy(&target, &dir.file("backups"), started)
                .unwrap()
                .unwrap();
            set_mtime(&backup, STARTED + 5);
        }
        std::fs::create_dir_all(dir.file("media")).unwrap();
        let arrives = target.clone();
        let deliver = move |_: &crate::progress::Progress| {
            std::fs::write(&arrives, "the real collection").unwrap();
        };
        let job = JobContext::new(crate::progress::CancellationToken::new(), deliver);
        let result = import_colpkg(
            &colpkg(),
            &target,
            &dir.file("media"),
            &backup,
            started,
            &job,
        );
        let now = std::fs::read(&target).unwrap();
        assert_eq!(now, b"the real collection", "before: {main:?}");
        let details = result.unwrap_err().details.unwrap();
        assert_eq!(details["reason"], "changedMeanwhile");
        // The file, the media folder and the folder of the copy.
        assert_eq!(
            dir.entries(),
            2 + usize::from(main.is_some()),
            "a temporary is left"
        );
    }
}

/// Between the copy and the restore, too.
#[test]
fn a_raw_copy_of_another_file_is_no_safety_copy() {
    let dir = TestDir::new();
    let (target, _) = existing_collection(&dir);
    let started = TimestampSecs(STARTED);
    let copy = keep_closed_copy(&target, &dir.file("backups"), started)
        .unwrap()
        .unwrap();
    set_mtime(&copy, STARTED + 5);
    std::fs::write(&target, "another file").unwrap();
    let err = restore(&dir, &target, &copy, started).unwrap_err();
    assert_eq!(err.details.unwrap()["reason"], "changedMeanwhile");
    assert_eq!(std::fs::read(&target).unwrap(), b"another file");
}

/// The rename can fail (a full disk, a lock on Windows): the old file still has its siblings.
#[test]
fn a_failed_replacement_puts_the_old_siblings_back() {
    let dir = TestDir::new();
    // A folder with something in it can't be replaced by a file.
    let target = dir.file("col.anki2");
    std::fs::create_dir_all(target.join("x")).unwrap();
    let siblings = ["-wal", "-shm", "-journal"].map(|s| sidecar(&target, s));
    for (i, file) in siblings.iter().enumerate() {
        std::fs::write(file, i.to_string()).unwrap();
    }
    std::fs::create_dir_all(dir.file("media")).unwrap();
    let entries = dir.entries();
    super::colpkg::restore_colpkg(
        &colpkg(),
        &target,
        &OnDisk::of(&target).unwrap(),
        &dir.file("media"),
        &JobContext::none(),
    )
    .unwrap_err();
    for (i, file) in siblings.iter().enumerate() {
        assert_eq!(std::fs::read_to_string(file).unwrap(), i.to_string());
    }
    assert!(target.join("x").exists());
    assert_eq!(dir.entries(), entries, "no temporary left");
}

/// An old collection with rows only in its `-wal`, and the new file that is to replace it.
fn about_to_replace(dir: &TestDir) -> (PathBuf, TempFile) {
    let target = dir.file("col.anki2");
    std::fs::write(&target, "old").unwrap();
    std::fs::write(sidecar(&target, "-wal"), "old rows").unwrap();
    let (new, file) =
        TempFile::create_private_in(target.parent().unwrap(), NEW_COLLECTION_SUFFIX).unwrap();
    drop(file);
    (target, new)
}

/// Windows refuses both renames while another program looks at the files. The rows must neither be
/// forgotten nor swept: the next lock of the profile puts them back.
#[test]
fn old_rows_that_cannot_be_put_back_are_not_forgotten() {
    let dir = TestDir::new();
    let (target, new) = about_to_replace(&dir);
    let err = replace_file(new, &target, &|_, _| Err(std::io::Error::other("in use"))).unwrap_err();
    assert!(!sidecar(&target, "-wal").exists());
    undo_interrupted_restore(&target).unwrap();
    let wal = std::fs::read(sidecar(&target, "-wal")).unwrap_or_default();
    assert_eq!(wal, b"old rows");
    assert_eq!(err.kind, AppErrorKind::Io);
    assert_eq!(err.details.unwrap()["reason"], "notPutBack");
}

#[test]
fn putting_the_old_rows_back_is_tried_again() {
    let dir = TestDir::new();
    let (target, new) = about_to_replace(&dir);
    let left = std::cell::Cell::new(2);
    let err = replace_file(new, &target, &|from, to| {
        if left.get() == 0 {
            return std::fs::rename(from, to);
        }
        left.set(left.get() - 1);
        Err(std::io::Error::other("in use"))
    })
    .unwrap_err();
    let wal = std::fs::read(sidecar(&target, "-wal")).unwrap_or_default();
    assert_eq!(wal, b"old rows");
    assert_eq!(err.details, None, "nothing is left to do");
    assert_eq!(dir.entries(), 2, "no temporary left");
}

/// The collection `col.anki2` as a power failure leaves it when it hits a restore just before the
/// final rename: the new file under its temporary name (returned), the old siblings moved aside.
fn cut_off_restore(target: &Path) -> PathBuf {
    let (temp, file) =
        TempFile::create_private_in(target.parent().unwrap(), NEW_COLLECTION_SUFFIX).unwrap();
    drop(file);
    let new = temp.path().to_path_buf();
    move_aside(&new, target, &mut Vec::new()).unwrap();
    // A crash runs no destructor.
    std::mem::forget(temp);
    assert!(!sidecar(target, "-wal").exists());
    new
}

/// RESTORE-FIX: at the next start the old collection has all its rows again.
#[test]
fn a_restore_cut_off_before_the_rename_is_undone() {
    let dir = TestDir::new();
    let target = dir.file("col.anki2");
    let mut col = CollectionBuilder::new(&target).build().unwrap();
    col.add_deck("Only in the WAL").unwrap();
    col.close_without_checkpoint().unwrap();
    let wal = std::fs::read(sidecar(&target, "-wal")).unwrap();
    cut_off_restore(&target);

    undo_interrupted_restore(&target).unwrap();
    assert_eq!(std::fs::read(sidecar(&target, "-wal")).unwrap(), wal);
    // Once more changes nothing.
    undo_interrupted_restore(&target).unwrap();
    let col = CollectionBuilder::new(&target).build().unwrap();
    assert!(col.get_deck_by_name("Only in the WAL").unwrap().is_some());
}

/// Every sibling comes back, also when only some had been moved, and beside a file that was
/// already missing.
#[test]
fn an_undone_restore_brings_back_every_sibling() {
    for main in [Some("old"), None] {
        let dir = TestDir::new();
        let target = dir.file("col.anki2");
        if let Some(main) = main {
            std::fs::write(&target, main).unwrap();
        }
        for sibling in ["-wal", "-shm"] {
            std::fs::write(sidecar(&target, sibling), sibling).unwrap();
        }
        cut_off_restore(&target);
        std::fs::write(sidecar(&target, "-journal"), "-journal").unwrap();
        undo_interrupted_restore(&target).unwrap();
        for sibling in ["-wal", "-shm", "-journal"] {
            let file = sidecar(&target, sibling);
            assert_eq!(std::fs::read_to_string(file).unwrap(), sibling);
        }
        assert_eq!(target.exists(), main.is_some());
    }
}

/// Old rows must not meet a file they don't belong to: SQLite would write old pages over it.
#[test]
fn siblings_stay_aside_when_the_file_is_not_the_one_they_belong_to() {
    let old = |dir: &TestDir| {
        let target = dir.file("col.anki2");
        std::fs::write(&target, "old").unwrap();
        std::fs::write(sidecar(&target, "-wal"), "old rows").unwrap();
        target
    };
    // The rename had happened.
    let dir = TestDir::new();
    let target = old(&dir);
    let new = cut_off_restore(&target);
    std::fs::rename(&new, &target).unwrap();
    undo_interrupted_restore(&target).unwrap();
    assert!(!sidecar(&target, "-wal").exists());

    // Another program changed the old file since.
    let dir = TestDir::new();
    let target = old(&dir);
    let new = cut_off_restore(&target);
    set_mtime(&new, STARTED);
    set_mtime(&target, STARTED + 1);
    undo_interrupted_restore(&target).unwrap();
    assert!(!sidecar(&target, "-wal").exists());

    // Or left rows of its own beside it.
    let dir = TestDir::new();
    let target = old(&dir);
    cut_off_restore(&target);
    std::fs::write(sidecar(&target, "-wal"), "new rows").unwrap();
    undo_interrupted_restore(&target).unwrap();
    let wal = std::fs::read(sidecar(&target, "-wal")).unwrap();
    assert_eq!(wal, b"new rows");
}

#[test]
fn a_restore_that_cannot_be_undone_is_an_error_and_loses_nothing() {
    let dir = TestDir::new();
    let target = dir.file("col.anki2");
    std::fs::write(&target, "old").unwrap();
    std::fs::write(sidecar(&target, "-wal"), "old rows").unwrap();
    let new = cut_off_restore(&target);
    // A folder with something in it is in the way.
    std::fs::create_dir_all(sidecar(&target, "-wal").join("x")).unwrap();
    let err = undo_interrupted_restore(&target).unwrap_err();
    assert_eq!(err.details.unwrap()["reason"], "unreadable");
    let aside = std::fs::read(sidecar(&new, ".old-wal")).unwrap();
    assert_eq!(aside, b"old rows");
}

/// Nothing to do for a new profile, whose folder may not be there yet.
#[test]
fn undoing_without_a_restore_does_nothing() {
    let dir = TestDir::new();
    let (target, before) = existing_collection(&dir);
    let entries = dir.entries();
    undo_interrupted_restore(&target).unwrap();
    undo_interrupted_restore(&dir.file("none/col.anki2")).unwrap();
    assert_eq!(std::fs::read(&target).unwrap(), before);
    assert_eq!(dir.entries(), entries);
}
