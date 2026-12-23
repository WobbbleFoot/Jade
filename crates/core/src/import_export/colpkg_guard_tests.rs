//! A-FIX-IMPORT-1: a full restore is refused unless the backup of the current collection was
//! written for this restore.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use super::import_colpkg;
use super::package::test_writer::TestDir;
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
) -> crate::error::Result<u32> {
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
    super::colpkg::restore_colpkg(&colpkg(), &target, &dir.file("media"), &JobContext::none())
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
    super::colpkg::restore_colpkg(&colpkg(), &target, &dir.file("media"), &JobContext::none())
        .unwrap_err();
    for (i, file) in siblings.iter().enumerate() {
        assert_eq!(std::fs::read_to_string(file).unwrap(), i.to_string());
    }
    assert!(target.join("x").exists());
    assert_eq!(dir.entries(), entries, "no temporary left");
}
