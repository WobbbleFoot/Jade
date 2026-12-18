//! A-FIX-IMPORT-1: a full restore is refused unless the backup of the current collection was
//! written for this restore.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use super::import_colpkg;
use super::package::test_writer::TestDir;
use crate::collection::CollectionBuilder;
use crate::error::AppErrorKind;
use crate::progress::JobContext;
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
