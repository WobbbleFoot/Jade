//! A-FIX-IMPORT-1: a full restore is refused unless the current collection has a backup.

use super::import_colpkg_guarded;
use super::package::test_writer::TestDir;
use crate::collection::CollectionBuilder;
use crate::error::AppErrorKind;
use crate::progress::JobContext;

fn colpkg() -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../testkit/fixtures/parity/packages/latest.colpkg")
}

#[test]
fn restore_without_a_verified_backup_is_refused_and_leaves_the_collection_alone() {
    let dir = TestDir::new();
    let target = dir.file("col.anki2");
    CollectionBuilder::new(&target)
        .build()
        .unwrap()
        .close(false)
        .unwrap();
    let before = std::fs::read(&target).unwrap();
    let backups = dir.file("backups");

    for prepare in [0, 1] {
        // 0: no backup folder at all; 1: a file named like a backup that is not a package.
        if prepare == 1 {
            std::fs::create_dir_all(&backups).unwrap();
            std::fs::write(backups.join("backup-2026-11-26-12.00.00.colpkg"), b"junk").unwrap();
        }
        let err = import_colpkg_guarded(
            &colpkg(),
            &target,
            &dir.file("media"),
            &backups,
            &JobContext::none(),
        )
        .unwrap_err();
        assert_eq!(err.kind, AppErrorKind::Conflict, "{prepare}");
        assert_eq!(err.details.as_ref().unwrap()["reason"], "noVerifiedBackup");
        assert!(err.message.contains("backup"), "{}", err.message);
        assert_eq!(std::fs::read(&target).unwrap(), before, "{prepare}");
    }
}

#[test]
fn restore_proceeds_with_a_readable_backup() {
    let dir = TestDir::new();
    let target = dir.file("col.anki2");
    CollectionBuilder::new(&target)
        .build()
        .unwrap()
        .close(false)
        .unwrap();
    let backups = dir.file("backups");
    std::fs::create_dir_all(&backups).unwrap();
    // The fixture package doubles as a readable backup.
    std::fs::copy(colpkg(), backups.join("backup-2026-11-26-12.00.00.colpkg")).unwrap();
    import_colpkg_guarded(
        &colpkg(),
        &target,
        &dir.file("media"),
        &backups,
        &JobContext::none(),
    )
    .unwrap();
}
