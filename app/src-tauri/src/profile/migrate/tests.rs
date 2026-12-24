//! Tests for the app-id data migration (BRAND-JADE-b1). Temp dirs only: nothing here ever
//! touches a real user folder, and every case also proves that no file was deleted or changed.

use super::*;
use crate::profile::lock::CollectionLock;
use crate::profile::store::tests::TempDir;
use jade_core::AppErrorKind;
use jade_core::time::{FixedClock, TimestampMillis};
use std::cell::RefCell;
use std::collections::BTreeMap;
use std::fs;

const OLD_ID: &str = "io.github.wobbblefoot.athena";
const NEW_ID: &str = "io.github.wobbblefoot.jade";
const SQLITE_MAGIC: &[u8] = b"SQLite format 3\0";

// ---------------------------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------------------------

struct World {
    tmp: TempDir,
    base: BaseDirs,
}

impl World {
    /// Linux-shaped base folders under a temp dir.
    fn new() -> Self {
        let tmp = TempDir::new("migrate");
        let home = tmp.path().join("home");
        let base = BaseDirs {
            data: home.join(".local/share"),
            config: home.join(".config"),
            data_local: home.join(".local/share"),
            home,
        };
        Self { tmp, base }
    }

    fn old_data(&self) -> PathBuf {
        self.base.data.join(OLD_ID)
    }
    fn new_data(&self) -> PathBuf {
        self.base.data.join(NEW_ID)
    }
    fn old_config(&self) -> PathBuf {
        self.base.config.join(OLD_ID)
    }
    fn new_config(&self) -> PathBuf {
        self.base.config.join(NEW_ID)
    }

    /// A typical old install: two profiles, media, a backup, a sync fallback file, window state.
    fn seed_old(&self) {
        let data = self.old_data();
        let one = data.join("profiles/User 1");
        put(&one.join("collection.db"), &sqlite_bytes(40_000, 1));
        put(&one.join("collection.db-wal"), &[7u8; 4096]);
        put(&one.join("collection.lock"), b"4242");
        put(&one.join("collection.media/a.jpg"), &[1u8; 300]);
        put(&one.join("collection.media/sub/b.mp3"), &[2u8; 17]);
        put(&one.join("backups/backup-1.colpkg"), &[3u8; 999]);
        put(
            &data.join("profiles/Bob/collection.db"),
            &sqlite_bytes(9_000, 2),
        );
        put(&data.join("profiles/Bob/collection.lock"), b"");
        put(&data.join("profiles.json"), br#"{"lastUsed":"User 1"}"#);
        put(&data.join("sync-session.json"), b"secret");
        fs::create_dir_all(data.join("profiles/Bob/collection.media")).unwrap();
        put(
            &self.old_config().join(".window-state.json"),
            br#"{"main":{"width":900}}"#,
        );
    }

    fn roots(&self) -> Vec<Root> {
        roots(Os::Linux, &self.base, NEW_ID)
    }

    /// Runs the migration with snapshots before and after, and checks the data-safety rules
    /// that hold in every case: nothing deleted, nothing under an old root modified or added.
    fn run(&self, hooks: &Hooks<'_>) -> Result<Report, AppError> {
        self.run_roots(&self.roots(), hooks, &[])
    }

    fn run_roots(
        &self,
        roots: &[Root],
        hooks: &Hooks<'_>,
        removable: &[PathBuf],
    ) -> Result<Report, AppError> {
        let before = snapshot(self.tmp.path());
        let clock = FixedClock::new(TimestampMillis(1_700_000_000_000));
        let result = migrate_roots(roots, &clock, hooks);
        let after = snapshot(self.tmp.path());
        assert_nothing_deleted(&before, &after, removable);
        for root in roots {
            assert_unchanged_under(&before, &after, &root.old);
        }
        result
    }
}

fn put(path: &Path, bytes: &[u8]) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, bytes).unwrap();
}

/// A fake SQLite file: the real magic, then deterministic filler.
fn sqlite_bytes(len: usize, seed: u8) -> Vec<u8> {
    let mut bytes = SQLITE_MAGIC.to_vec();
    bytes.extend((0..len).map(|i| (i as u8).wrapping_mul(31).wrapping_add(seed)));
    bytes
}

/// A real, valid collection, closed cleanly.
fn real_collection(path: &Path) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    let clock = FixedClock::new(TimestampMillis(1_700_000_000_000));
    let col = jade_core::Collection::open(path, std::sync::Arc::new(clock)).unwrap();
    col.close().unwrap();
}

/// Runs `body` with hooks that pass the integrity check and re-key nothing.
fn with_ok_hooks<R>(body: impl FnOnce(&Hooks<'_>) -> R) -> R {
    let integrity = |_: &Path| Ok(true);
    let commit = || Ok(());
    body(&Hooks {
        integrity: &integrity,
        before_commit: &commit,
    })
}

fn migrate_ok(world: &World) -> Report {
    with_ok_hooks(|hooks| world.run(hooks)).unwrap()
}

/// What a path holds: bytes (files), a marker (dirs) or the link target (symlinks), plus the
/// unix mode.
type Snap = BTreeMap<PathBuf, (Vec<u8>, u32)>;

fn snapshot(root: &Path) -> Snap {
    fn walk(dir: &Path, out: &mut Snap) {
        let Ok(read) = fs::read_dir(dir) else { return };
        for entry in read.flatten() {
            let path = entry.path();
            let meta = fs::symlink_metadata(&path).unwrap();
            let ty = meta.file_type();
            let mode = mode_of(&meta);
            if ty.is_symlink() {
                let target = fs::read_link(&path).unwrap();
                out.insert(
                    path,
                    (format!("-> {}", target.display()).into_bytes(), mode),
                );
            } else if ty.is_dir() {
                out.insert(path.clone(), (b"<dir>".to_vec(), mode));
                walk(&path, out);
            } else if ty.is_file() {
                let bytes = fs::read(&path).unwrap_or_else(|_| b"<unreadable>".to_vec());
                out.insert(path.clone(), (bytes, mode));
            } else {
                out.insert(path, (b"<special>".to_vec(), mode));
            }
        }
    }
    let mut out = Snap::new();
    walk(root, &mut out);
    out
}

#[cfg(unix)]
fn mode_of(meta: &fs::Metadata) -> u32 {
    use std::os::unix::fs::PermissionsExt;
    meta.permissions().mode()
}
#[cfg(not(unix))]
fn mode_of(_: &fs::Metadata) -> u32 {
    0
}

/// The data-safety rule: every path that existed before still exists, with the same content.
fn assert_nothing_deleted(before: &Snap, after: &Snap, removable: &[PathBuf]) {
    for (path, value) in before {
        if removable.iter().any(|r| path.starts_with(r)) {
            continue;
        }
        assert_eq!(
            after.get(path),
            Some(value),
            "{} was deleted or changed",
            path.display()
        );
    }
}

/// Nothing under `old` was added, removed or modified.
fn assert_unchanged_under(before: &Snap, after: &Snap, old: &Path) {
    let pick = |snap: &Snap| -> Snap {
        snap.iter()
            .filter(|(p, _)| p.starts_with(old))
            .map(|(p, v)| (p.clone(), v.clone()))
            .collect()
    };
    assert_eq!(pick(before), pick(after), "{} changed", old.display());
}

fn leftover_staging(root: &Path) -> Vec<PathBuf> {
    snapshot(root)
        .into_keys()
        .filter(|p| p.to_string_lossy().ends_with(STAGING_SUFFIX))
        .collect()
}

fn migrated(report: &Report, kind: RootKind) -> (&u64, &u64, &Vec<Skipped>, &Vec<String>) {
    let root = report.roots.iter().find(|r| r.kind == kind).unwrap();
    match &root.outcome {
        Outcome::Migrated {
            files,
            bytes,
            skipped,
            warnings,
        } => (files, bytes, skipped, warnings),
        other => panic!("{kind:?} not migrated: {other:?}"),
    }
}

fn outcome(report: &Report, kind: RootKind) -> &Outcome {
    &report
        .roots
        .iter()
        .find(|r| r.kind == kind)
        .unwrap()
        .outcome
}

/// Files and folders under `root`, as relative paths, minus `ignore` names.
fn relative_tree(root: &Path, ignore: &[&str]) -> BTreeMap<PathBuf, Vec<u8>> {
    snapshot(root)
        .into_iter()
        .filter_map(|(p, (bytes, _))| {
            let rel = p.strip_prefix(root).unwrap().to_path_buf();
            let skip = rel
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| ignore.contains(&n));
            (!skip).then_some((rel, bytes))
        })
        .collect()
}

// ---------------------------------------------------------------------------------------------
// 1. Fresh install and the no-op cases
// ---------------------------------------------------------------------------------------------

#[test]
fn t01_fresh_install_creates_and_touches_nothing() {
    let world = World::new();
    fs::create_dir_all(&world.base.data).unwrap();
    let before = snapshot(world.tmp.path());
    let report = migrate_ok(&world);
    assert_eq!(snapshot(world.tmp.path()), before);
    for root in &report.roots {
        assert_eq!(root.outcome, Outcome::Absent);
    }
    assert!(!report.roots.is_empty());
}

#[test]
fn t01_same_id_is_a_noop_with_no_roots() {
    let world = World::new();
    world.seed_old();
    assert!(roots(Os::Linux, &world.base, OLD_ID).is_empty());
}

// ---------------------------------------------------------------------------------------------
// 2. The happy path
// ---------------------------------------------------------------------------------------------

#[test]
fn t02_old_only_is_copied_verified_and_marked_and_old_stays() {
    let world = World::new();
    world.seed_old();
    let old_before = relative_tree(&world.old_data(), &[]);

    let report = migrate_ok(&world);

    let (files, bytes, skipped, warnings) = migrated(&report, RootKind::Data);
    assert!(warnings.is_empty(), "{warnings:?}");
    // 2 collections + wal + 3 media/backups + profiles.json + sync-session = 8 files.
    assert_eq!(*files, 8);
    assert_eq!(*bytes, 40_016 + 4096 + 300 + 17 + 999 + 9_016 + 21 + 6);
    // The two lock files are the only things left out.
    assert_eq!(skipped.len(), 2);

    // The new folder is the old one minus the lock files, plus the marker.
    let new = world.new_data();
    let mut expected = old_before.clone();
    expected.retain(|p, _| p.file_name().and_then(|n| n.to_str()) != Some("collection.lock"));
    assert_eq!(relative_tree(&new, &[MARKER_FILE]), expected);
    assert!(new.join(MARKER_FILE).is_file());
    // The config root moved too.
    assert_eq!(
        fs::read(world.new_config().join(".window-state.json")).unwrap(),
        br#"{"main":{"width":900}}"#
    );
    // Old is still complete, lock files included.
    assert_eq!(relative_tree(&world.old_data(), &[]), old_before);
    assert!(leftover_staging(world.tmp.path()).is_empty());
}

#[test]
fn t02_marker_records_origin_counts_skips_and_warnings() {
    let world = World::new();
    world.seed_old();
    let report = migrate_ok(&world);
    let marker: serde_json::Value =
        serde_json::from_slice(&fs::read(world.new_data().join(MARKER_FILE)).unwrap()).unwrap();
    assert_eq!(marker["version"], 1);
    assert_eq!(marker["fromId"], OLD_ID);
    assert_eq!(marker["from"], world.old_data().display().to_string());
    assert_eq!(marker["kind"], "data");
    assert_eq!(marker["migratedAt"], 1_700_000_000);
    let (files, bytes, ..) = migrated(&report, RootKind::Data);
    assert_eq!(marker["files"], *files);
    assert_eq!(marker["bytes"], *bytes);
    assert_eq!(marker["skipped"].as_array().unwrap().len(), 2);
    assert_eq!(marker["warnings"].as_array().unwrap().len(), 0);
}

#[test]
fn t02_second_run_finds_both_folders_and_changes_nothing() {
    let world = World::new();
    world.seed_old();
    migrate_ok(&world);
    let before = snapshot(world.tmp.path());
    let report = migrate_ok(&world);
    assert_eq!(snapshot(world.tmp.path()), before);
    assert_eq!(outcome(&report, RootKind::Data), &Outcome::BothExist);
    assert_eq!(outcome(&report, RootKind::Config), &Outcome::BothExist);
}

#[test]
fn t02_the_shared_lock_is_released_afterwards() {
    let world = World::new();
    world.seed_old();
    migrate_ok(&world);
    CollectionLock::acquire(&world.old_data().join("profiles/User 1")).unwrap();
}

// ---------------------------------------------------------------------------------------------
// 3. New already exists: never touch either
// ---------------------------------------------------------------------------------------------

#[test]
fn t03_new_present_means_neither_side_is_touched() {
    let world = World::new();
    world.seed_old();
    put(
        &world.new_data().join("profiles/Alice/collection.db"),
        b"mine",
    );
    let before_new = relative_tree(&world.new_data(), &[]);

    let report = migrate_ok(&world);

    assert_eq!(outcome(&report, RootKind::Data), &Outcome::BothExist);
    assert_eq!(relative_tree(&world.new_data(), &[]), before_new);
    // The config root was independent: it still migrated.
    migrated(&report, RootKind::Config);
}

#[test]
fn t03_an_empty_new_folder_still_counts_as_present() {
    // Never start by merging into, or replacing, anything at the new path (A-NAME-JADE).
    let world = World::new();
    world.seed_old();
    fs::create_dir_all(world.new_data()).unwrap();
    let report = migrate_ok(&world);
    assert_eq!(outcome(&report, RootKind::Data), &Outcome::BothExist);
    assert!(relative_tree(&world.new_data(), &[]).is_empty());
}

#[cfg(unix)]
#[test]
fn t03_a_dangling_symlink_at_the_new_path_counts_as_present() {
    let world = World::new();
    world.seed_old();
    fs::create_dir_all(&world.base.data).unwrap();
    std::os::unix::fs::symlink(world.tmp.path().join("nowhere"), world.new_data()).unwrap();
    let report = migrate_ok(&world);
    assert_eq!(outcome(&report, RootKind::Data), &Outcome::BothExist);
}

// ---------------------------------------------------------------------------------------------
// 4. Old profile still open in the previous version
// ---------------------------------------------------------------------------------------------

#[test]
fn t04_a_locked_old_profile_aborts_before_anything_is_written() {
    let world = World::new();
    world.seed_old();
    let _held = CollectionLock::acquire(&world.old_data().join("profiles/User 1")).unwrap();

    let err = with_ok_hooks(|hooks| world.run(hooks)).unwrap_err();

    assert_eq!(err.kind, AppErrorKind::Conflict);
    assert!(err.message.contains("close the previous version"), "{err}");
    let details = err.details.unwrap();
    assert_eq!(details["oldPath"], world.old_data().display().to_string());
    assert!(!world.new_data().exists());
    assert!(leftover_staging(world.tmp.path()).is_empty());
}

// ---------------------------------------------------------------------------------------------
// 5. What the copy leaves out
// ---------------------------------------------------------------------------------------------

#[test]
fn t05_lock_and_shm_files_are_not_copied_but_the_wal_is() {
    let world = World::new();
    world.seed_old();
    put(
        &world.old_data().join("profiles/User 1/collection.db-shm"),
        &[9u8; 32768],
    );
    put(&world.old_data().join("webview/x.shm"), &[9u8; 10]);
    let report = migrate_ok(&world);
    let (_, _, skipped, _) = migrated(&report, RootKind::Data);
    let reasons: Vec<_> = skipped.iter().map(|s| s.reason.as_str()).collect();
    assert_eq!(reasons.iter().filter(|r| **r == "lock file").count(), 2);
    assert_eq!(reasons.iter().filter(|r| **r == "shm file").count(), 2);
    let new = world.new_data();
    assert!(!new.join("profiles/User 1/collection.lock").exists());
    assert!(!new.join("profiles/User 1/collection.db-shm").exists());
    assert!(!new.join("webview/x.shm").exists());
    assert!(new.join("profiles/User 1/collection.db-wal").is_file());
}

#[cfg(unix)]
#[test]
fn t05_symlinks_and_special_files_are_skipped_and_never_followed() {
    use std::os::unix::net::UnixListener;
    let world = World::new();
    world.seed_old();
    let outside = world.tmp.path().join("outside");
    put(&outside.join("secret.txt"), b"not ours");
    let old = world.old_data();
    std::os::unix::fs::symlink(&outside, old.join("link-to-dir")).unwrap();
    std::os::unix::fs::symlink(outside.join("secret.txt"), old.join("link-to-file")).unwrap();
    // `sun_path` is capped (104 bytes on macOS, 108 on Linux) and macOS temp dirs are deeper than
    // that. Bind through a short symlink in `/tmp` that points at the old root: the kernel
    // resolves it, so the socket file is created inside the old root, and the bound path stays
    // short on every OS. The guard removes the link (never the old root) when the test ends.
    struct ShortLink(PathBuf);
    impl Drop for ShortLink {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.0);
        }
    }
    let short = PathBuf::from(format!("/tmp/jn{}", std::process::id()));
    let _ = fs::remove_file(&short);
    std::os::unix::fs::symlink(&old, &short).unwrap();
    let _link = ShortLink(short.clone());
    let socket_path = short.join("a.sock");
    assert!(
        socket_path.as_os_str().len() < 104,
        "socket path too long for sun_path: {socket_path:?}"
    );
    let _socket = UnixListener::bind(&socket_path).unwrap();
    assert!(
        !fs::symlink_metadata(old.join("a.sock"))
            .unwrap()
            .file_type()
            .is_file(),
        "the socket must be a special file inside the old root"
    );

    let report = migrate_ok(&world);

    let (_, _, skipped, _) = migrated(&report, RootKind::Data);
    let reason_of = |name: &str| {
        skipped
            .iter()
            .find(|s| s.path == name)
            .unwrap_or_else(|| panic!("{name} not listed in {skipped:?}"))
            .reason
            .clone()
    };
    assert_eq!(reason_of("link-to-dir"), "symlink");
    assert_eq!(reason_of("link-to-file"), "symlink");
    assert_eq!(reason_of("a.sock"), "special file");
    let new = world.new_data();
    for name in ["link-to-dir", "link-to-file", "a.sock", "secret.txt"] {
        assert!(
            fs::symlink_metadata(new.join(name)).is_err(),
            "{name} copied"
        );
    }
    assert_eq!(fs::read(outside.join("secret.txt")).unwrap(), b"not ours");
}

#[cfg(unix)]
#[test]
fn t05_copies_are_owner_writable_and_keep_private_modes() {
    use std::os::unix::fs::PermissionsExt;
    let world = World::new();
    world.seed_old();
    let old = world.old_data();
    fs::set_permissions(
        old.join("sync-session.json"),
        fs::Permissions::from_mode(0o600),
    )
    .unwrap();
    fs::set_permissions(old.join("profiles.json"), fs::Permissions::from_mode(0o444)).unwrap();

    migrate_ok(&world);

    let mode = |p: PathBuf| fs::metadata(p).unwrap().permissions().mode() & 0o777;
    let new = world.new_data();
    // Private stays private (never widened)...
    assert_eq!(mode(new.join("sync-session.json")), 0o600);
    // ...and a read-only source becomes writable for the owner, so the app can update it.
    assert_ne!(mode(new.join("profiles.json")) & 0o200, 0);
    // The old file keeps its mode (the snapshot also pins this).
    assert_eq!(mode(old.join("profiles.json")), 0o444);
}

// ---------------------------------------------------------------------------------------------
// 6. Stale staging
// ---------------------------------------------------------------------------------------------

#[test]
fn t06_a_stale_staging_folder_is_wiped_and_never_merged() {
    let world = World::new();
    world.seed_old();
    let stale = world.base.data.join(format!("{NEW_ID}{STAGING_SUFFIX}"));
    put(&stale.join("junk.txt"), b"from a crashed run");
    put(&stale.join("profiles/Ghost/collection.db"), b"half");

    let report =
        with_ok_hooks(|hooks| world.run_roots(&world.roots(), hooks, std::slice::from_ref(&stale)))
            .unwrap();

    migrated(&report, RootKind::Data);
    assert!(!stale.exists());
    let new = relative_tree(&world.new_data(), &[]);
    assert!(!new.contains_key(Path::new("junk.txt")));
    assert!(!new.contains_key(Path::new("profiles/Ghost")));
}

// ---------------------------------------------------------------------------------------------
// 7. Verification (the copy is compared with the original before it is committed)
// ---------------------------------------------------------------------------------------------

/// Old and a faithful copy of it, scanned, for the corruption tests.
fn verified_pair() -> (World, PathBuf, PathBuf, Tree) {
    let world = World::new();
    world.seed_old();
    let old = world.old_data();
    let staging = world.tmp.path().join("staging");
    let tree = scan(&old).unwrap();
    for (rel, node) in &tree.entries {
        match node {
            Node::Dir => fs::create_dir_all(staging.join(rel)).unwrap(),
            Node::File(_) => {
                put(&staging.join(rel), &fs::read(old.join(rel)).unwrap());
            }
        }
    }
    (world, old, staging, tree)
}

fn ok_integrity(_: &Path) -> Result<bool, AppError> {
    Ok(true)
}

#[test]
fn t07_a_faithful_copy_verifies_with_no_warnings() {
    let (_w, old, staging, tree) = verified_pair();
    assert!(
        verify(&old, &staging, &tree, &ok_integrity)
            .unwrap()
            .is_empty()
    );
}

#[test]
fn t07_a_missing_file_fails_verification_and_names_it() {
    let (_w, old, staging, tree) = verified_pair();
    fs::remove_file(staging.join("profiles/User 1/collection.media/a.jpg")).unwrap();
    let err = verify(&old, &staging, &tree, &ok_integrity).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Io);
    assert!(err.message.contains("a.jpg"), "{err}");
}

#[test]
fn t07_an_extra_file_fails_verification() {
    let (_w, old, staging, tree) = verified_pair();
    put(&staging.join("extra.bin"), b"x");
    let err = verify(&old, &staging, &tree, &ok_integrity).unwrap_err();
    assert!(err.message.contains("extra.bin"), "{err}");
}

#[test]
fn t07_a_size_difference_fails_verification() {
    let (_w, old, staging, tree) = verified_pair();
    put(
        &staging.join("profiles/User 1/backups/backup-1.colpkg"),
        &[3u8; 998],
    );
    let err = verify(&old, &staging, &tree, &ok_integrity).unwrap_err();
    assert!(err.message.contains("backup-1.colpkg"), "{err}");
}

#[test]
fn t07_one_flipped_byte_in_a_sqlite_file_fails_the_byte_comparison() {
    let (_w, old, staging, tree) = verified_pair();
    let db = staging.join("profiles/User 1/collection.db");
    let mut bytes = fs::read(&db).unwrap();
    let last = bytes.len() - 1;
    bytes[last] ^= 0x01; // same size, so only a byte comparison can see it
    fs::write(&db, bytes).unwrap();
    let err = verify(&old, &staging, &tree, &ok_integrity).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Io);
    assert!(err.message.contains("collection.db"), "{err}");
}

#[test]
fn t07_a_flipped_byte_in_the_wal_fails_too() {
    let (_w, old, staging, tree) = verified_pair();
    let wal = staging.join("profiles/User 1/collection.db-wal");
    let mut bytes = fs::read(&wal).unwrap();
    bytes[100] ^= 0x80;
    fs::write(&wal, bytes).unwrap();
    assert!(verify(&old, &staging, &tree, &ok_integrity).is_err());
}

#[cfg(unix)]
#[test]
fn t09_an_unreadable_source_file_aborts_the_copy_and_leaves_no_trace() {
    use std::os::unix::fs::PermissionsExt;
    let world = World::new();
    world.seed_old();
    let victim = world
        .old_data()
        .join("profiles/User 1/collection.media/a.jpg");
    fs::set_permissions(&victim, fs::Permissions::from_mode(0o000)).unwrap();
    if fs::read(&victim).is_ok() {
        return; // running as root: permissions do not apply, so the fault cannot be injected
    }

    let err = with_ok_hooks(|hooks| world.run(hooks)).unwrap_err();

    fs::set_permissions(&victim, fs::Permissions::from_mode(0o644)).unwrap();
    assert_eq!(err.kind, AppErrorKind::Io);
    let details = err.details.unwrap();
    assert_eq!(details["oldPath"], world.old_data().display().to_string());
    assert_eq!(details["step"], "copy");
    assert!(!world.new_data().exists());
    assert!(!world.new_config().exists());
    assert!(leftover_staging(world.tmp.path()).is_empty());
}

// ---------------------------------------------------------------------------------------------
// 8. Integrity check on a byte-identical copy: a warning, not a block
// ---------------------------------------------------------------------------------------------

#[test]
fn t08_integrity_is_checked_on_the_staged_collection_only() {
    let world = World::new();
    world.seed_old();
    put(
        &world.old_data().join("webview/Local Storage/ls.sqlite"),
        &sqlite_bytes(500, 3),
    );
    let seen = RefCell::new(Vec::new());
    let integrity = |path: &Path| {
        seen.borrow_mut().push(path.to_path_buf());
        Ok(true)
    };
    let commit = || Ok(());
    world
        .run(&Hooks {
            integrity: &integrity,
            before_commit: &commit,
        })
        .unwrap();
    let seen = seen.into_inner();
    // The two collection.db files, in staging; the webview's own SQLite file is not a collection.
    assert_eq!(seen.len(), 2, "{seen:?}");
    for path in &seen {
        assert!(path.to_string_lossy().contains(STAGING_SUFFIX), "{path:?}");
        assert!(path.ends_with("collection.db"));
    }
}

#[test]
fn t08_a_failed_integrity_check_on_an_identical_copy_is_a_warning_in_the_marker() {
    let world = World::new();
    world.seed_old();
    let integrity = |path: &Path| Ok(!path.to_string_lossy().contains("User 1"));
    let commit = || Ok(());
    let report = world
        .run(&Hooks {
            integrity: &integrity,
            before_commit: &commit,
        })
        .unwrap();

    let (_, _, _, warnings) = migrated(&report, RootKind::Data);
    assert_eq!(warnings.len(), 1, "{warnings:?}");
    assert!(warnings[0].contains("User 1/collection.db"), "{warnings:?}");
    assert!(warnings[0].contains("identical"), "{warnings:?}");
    // It still committed, and the marker carries the warning.
    let marker: serde_json::Value =
        serde_json::from_slice(&fs::read(world.new_data().join(MARKER_FILE)).unwrap()).unwrap();
    assert_eq!(marker["warnings"].as_array().unwrap().len(), 1);
    assert!(
        world
            .new_data()
            .join("profiles/User 1/collection.db")
            .is_file()
    );
}

#[test]
fn t08_an_integrity_check_that_errors_is_also_a_warning() {
    let world = World::new();
    world.seed_old();
    let integrity = |_: &Path| Err(AppError::db("file is not a database"));
    let commit = || Ok(());
    let report = world
        .run(&Hooks {
            integrity: &integrity,
            before_commit: &commit,
        })
        .unwrap();
    let (_, _, _, warnings) = migrated(&report, RootKind::Data);
    assert_eq!(warnings.len(), 2);
    assert!(warnings[0].contains("file is not a database"));
}

// ---------------------------------------------------------------------------------------------
// 9. Failure leaves old untouched and new absent
// ---------------------------------------------------------------------------------------------

#[test]
fn t09_a_failing_before_commit_hook_removes_staging_and_commits_nothing() {
    let world = World::new();
    world.seed_old();
    let integrity = |_: &Path| Ok(true);
    let commit = || Err(AppError::internal("keychain refused"));

    let err = world
        .run(&Hooks {
            integrity: &integrity,
            before_commit: &commit,
        })
        .unwrap_err();

    assert_eq!(err.kind, AppErrorKind::Internal);
    assert!(!world.new_data().exists());
    assert!(!world.new_config().exists());
    assert!(leftover_staging(world.tmp.path()).is_empty());
}

#[test]
fn t09_before_commit_runs_once_after_every_root_is_staged_and_before_any_commit() {
    let world = World::new();
    world.seed_old();
    let calls = RefCell::new(0);
    let integrity = |_: &Path| Ok(true);
    let commit = || {
        *calls.borrow_mut() += 1;
        assert!(!world.new_data().exists(), "committed before the hook");
        assert!(!world.new_config().exists(), "committed before the hook");
        let staged = [&world.base.data, &world.base.config]
            .iter()
            .any(|dir| dir.join(format!("{NEW_ID}{STAGING_SUFFIX}")).is_dir());
        assert!(staged, "nothing staged when the hook ran");
        Ok(())
    };
    world
        .run(&Hooks {
            integrity: &integrity,
            before_commit: &commit,
        })
        .unwrap();
    assert_eq!(*calls.borrow(), 1);
}

#[test]
fn t09_the_hook_is_not_called_when_nothing_migrates() {
    let world = World::new();
    let integrity = |_: &Path| Ok(true);
    let commit = || -> Result<(), AppError> { panic!("hook called with nothing staged") };
    world
        .run(&Hooks {
            integrity: &integrity,
            before_commit: &commit,
        })
        .unwrap();
}

#[test]
fn t09_the_error_names_the_old_path_and_the_step() {
    let world = World::new();
    world.seed_old();
    let integrity = |_: &Path| Ok(true);
    let commit = || Err(AppError::internal("boom"));
    let err = world
        .run(&Hooks {
            integrity: &integrity,
            before_commit: &commit,
        })
        .unwrap_err();
    let details = err.details.unwrap();
    assert_eq!(details["oldPath"], world.old_data().display().to_string());
    assert_eq!(details["step"], "before-commit");
}

// ---------------------------------------------------------------------------------------------
// 10. Roots per OS
// ---------------------------------------------------------------------------------------------

fn fake_base(data: &str, config: &str, local: &str) -> BaseDirs {
    BaseDirs {
        data: PathBuf::from(data),
        config: PathBuf::from(config),
        data_local: PathBuf::from(local),
        home: PathBuf::from("/h"),
    }
}

fn root(kind: RootKind, old: &str, new: &str, essential: bool) -> Root {
    Root {
        kind,
        old: PathBuf::from(old),
        new: PathBuf::from(new),
        essential,
    }
}

#[test]
fn t10_linux_roots_are_data_and_config() {
    let base = fake_base("/h/.local/share", "/h/.config", "/h/.local/share");
    assert_eq!(
        roots(Os::Linux, &base, NEW_ID),
        [
            root(
                RootKind::Data,
                "/h/.local/share/io.github.wobbblefoot.athena",
                "/h/.local/share/io.github.wobbblefoot.jade",
                true
            ),
            root(
                RootKind::Config,
                "/h/.config/io.github.wobbblefoot.athena",
                "/h/.config/io.github.wobbblefoot.jade",
                false
            ),
        ]
    );
}

#[test]
fn t10_macos_roots_are_application_support_and_the_webkit_store() {
    let support = "/h/Library/Application Support";
    let base = fake_base(support, support, support);
    assert_eq!(
        roots(Os::MacOs, &base, NEW_ID),
        [
            root(
                RootKind::Data,
                "/h/Library/Application Support/io.github.wobbblefoot.athena",
                "/h/Library/Application Support/io.github.wobbblefoot.jade",
                true
            ),
            root(
                RootKind::WebKitStore,
                "/h/Library/WebKit/io.github.wobbblefoot.athena/WebsiteData",
                "/h/Library/WebKit/io.github.wobbblefoot.jade/WebsiteData",
                false
            ),
        ]
    );
}

#[test]
fn t10_windows_roots_are_roaming_and_local() {
    let base = fake_base(
        "C:/U/AppData/Roaming",
        "C:/U/AppData/Roaming",
        "C:/U/AppData/Local",
    );
    assert_eq!(
        roots(Os::Windows, &base, NEW_ID),
        [
            root(
                RootKind::Data,
                "C:/U/AppData/Roaming/io.github.wobbblefoot.athena",
                "C:/U/AppData/Roaming/io.github.wobbblefoot.jade",
                true
            ),
            root(
                RootKind::LocalData,
                "C:/U/AppData/Local/io.github.wobbblefoot.athena",
                "C:/U/AppData/Local/io.github.wobbblefoot.jade",
                false
            ),
        ]
    );
}

#[test]
fn t10_only_the_data_root_is_essential_and_no_root_repeats() {
    for (os, base) in [
        (Os::Linux, fake_base("/d", "/c", "/d")),
        (Os::MacOs, fake_base("/s", "/s", "/s")),
        (Os::Windows, fake_base("/r", "/r", "/l")),
        (Os::Linux, fake_base("/same", "/same", "/same")),
    ] {
        let roots = roots(os, &base, NEW_ID);
        let essentials: Vec<_> = roots.iter().filter(|r| r.essential).collect();
        assert_eq!(essentials.len(), 1);
        assert_eq!(essentials[0].kind, RootKind::Data);
        let mut olds: Vec<_> = roots.iter().map(|r| r.old.clone()).collect();
        olds.sort();
        olds.dedup();
        assert_eq!(olds.len(), roots.len(), "{os:?} repeats a root");
        for r in &roots {
            assert_ne!(r.old, r.new);
        }
    }
}

#[test]
fn t10_the_current_os_matches_the_build_target() {
    let expected = if cfg!(target_os = "macos") {
        Os::MacOs
    } else if cfg!(windows) {
        Os::Windows
    } else {
        Os::Linux
    };
    assert_eq!(Os::current(), expected);
}

// ---------------------------------------------------------------------------------------------
// 11. Best-effort roots versus the essential one; all-or-nothing commit
// ---------------------------------------------------------------------------------------------

#[test]
fn t11_a_failing_best_effort_root_is_reported_and_the_data_root_still_migrates() {
    let world = World::new();
    world.seed_old();
    // The config "folder" is a regular file: it cannot be scanned as a root.
    fs::remove_dir_all(world.old_config()).unwrap();
    put(&world.old_config(), b"not a folder");

    let report = migrate_ok(&world);

    migrated(&report, RootKind::Data);
    assert!(
        matches!(outcome(&report, RootKind::Config), Outcome::Failed(e) if e.kind == AppErrorKind::InvalidInput)
    );
    assert!(!world.new_config().exists());
    assert!(leftover_staging(world.tmp.path()).is_empty());
}

#[test]
fn t11_an_essential_root_that_cannot_be_read_aborts_with_the_old_path() {
    let world = World::new();
    world.seed_old();
    fs::remove_dir_all(world.old_data()).unwrap();
    put(&world.old_data(), b"not a folder");

    let err = with_ok_hooks(|hooks| world.run(hooks)).unwrap_err();

    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    assert_eq!(
        err.details.unwrap()["oldPath"],
        world.old_data().display().to_string()
    );
    assert!(!world.new_data().exists());
    // Nothing is committed, not even the independent config root.
    assert!(!world.new_config().exists());
    assert!(leftover_staging(world.tmp.path()).is_empty());
}

#[test]
fn t11_a_later_essential_failure_commits_none_of_the_earlier_roots() {
    let world = World::new();
    world.seed_old();
    let broken_old = world.tmp.path().join("broken-old");
    put(&broken_old, b"file, not folder");
    let roots = vec![
        Root {
            kind: RootKind::Data,
            old: world.old_data(),
            new: world.new_data(),
            essential: true,
        },
        Root {
            kind: RootKind::LocalData,
            old: broken_old,
            new: world.tmp.path().join("broken-new"),
            essential: true,
        },
    ];
    let err = with_ok_hooks(|hooks| world.run_roots(&roots, hooks, &[])).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    assert!(!world.new_data().exists(), "the first root was committed");
    assert!(leftover_staging(world.tmp.path()).is_empty());
}

#[test]
fn t11_a_new_folder_that_cannot_be_created_aborts_cleanly() {
    let world = World::new();
    world.seed_old();
    // The new data folder's parent is a file, so neither the staging folder nor the rename can work.
    fs::create_dir_all(&world.base.config).unwrap();
    let blocked = world.tmp.path().join("blocked");
    put(&blocked, b"a file where a folder must be");
    let roots = vec![Root {
        kind: RootKind::Data,
        old: world.old_data(),
        new: blocked.join("child"),
        essential: true,
    }];
    let err = with_ok_hooks(|hooks| world.run_roots(&roots, hooks, &[])).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Io);
    assert!(leftover_staging(world.tmp.path()).is_empty());
}

// ---------------------------------------------------------------------------------------------
// 12. Core's integrity check, for real
// ---------------------------------------------------------------------------------------------

#[test]
fn t12_core_integrity_check_passes_a_real_collection_without_touching_it() {
    let tmp = TempDir::new("migrate-core");
    let db = tmp.path().join("profile/collection.db");
    real_collection(&db);
    let before = snapshot(tmp.path());
    assert!(core_integrity_check(&db).unwrap());
    assert_eq!(snapshot(tmp.path()), before, "the check changed the folder");
}

#[test]
fn t12_core_integrity_check_does_not_pass_a_damaged_file() {
    let tmp = TempDir::new("migrate-core");
    let db = tmp.path().join("collection.db");
    put(&db, &sqlite_bytes(8000, 5));
    assert!(!matches!(core_integrity_check(&db), Ok(true)));
}

#[test]
fn t12_a_real_collection_migrates_through_core_with_no_warnings() {
    let world = World::new();
    real_collection(&world.old_data().join("profiles/User 1/collection.db"));
    put(
        &world.old_data().join("profiles/User 1/collection.lock"),
        b"1",
    );

    let report = world.run(&Hooks::core()).unwrap();

    let (_, _, _, warnings) = migrated(&report, RootKind::Data);
    assert!(warnings.is_empty(), "{warnings:?}");
    // The new collection opens.
    let col = jade_core::Collection::open(
        world.new_data().join("profiles/User 1/collection.db"),
        std::sync::Arc::new(FixedClock::new(TimestampMillis(1_700_000_000_000))),
    )
    .unwrap();
    assert!(col.sync_integrity_ok().unwrap());
}

#[test]
fn t12_a_damaged_collection_migrates_with_a_warning_not_a_block() {
    let world = World::new();
    put(
        &world.old_data().join("profiles/User 1/collection.db"),
        &sqlite_bytes(8000, 9),
    );
    let report = world.run(&Hooks::core()).unwrap();
    let (_, _, _, warnings) = migrated(&report, RootKind::Data);
    assert_eq!(warnings.len(), 1, "{warnings:?}");
    assert!(
        world
            .new_data()
            .join("profiles/User 1/collection.db")
            .is_file()
    );
}

// ---------------------------------------------------------------------------------------------
// Scan rules (the unit under the copy)
// ---------------------------------------------------------------------------------------------

#[test]
fn scan_lists_dirs_and_files_with_sizes_and_collects_locks() {
    let world = World::new();
    world.seed_old();
    let tree = scan(&world.old_data()).unwrap();
    assert_eq!(tree.entries.get(Path::new("profiles")), Some(&Node::Dir));
    assert_eq!(
        tree.entries
            .get(Path::new("profiles/User 1/collection.media/a.jpg")),
        Some(&Node::File(300))
    );
    assert_eq!(tree.locks.len(), 2);
    assert!(!tree.entries.keys().any(|p| p.ends_with("collection.lock")));
}

#[test]
fn scan_of_a_missing_or_file_root_is_an_error_not_an_empty_tree() {
    let tmp = TempDir::new("migrate-scan");
    assert!(scan(&tmp.path().join("missing")).is_err());
    put(&tmp.path().join("f"), b"x");
    assert_eq!(
        scan(&tmp.path().join("f")).unwrap_err().kind,
        AppErrorKind::InvalidInput
    );
}

// ---------------------------------------------------------------------------------------------
// 13. BRAND-JADE-b2: what the first review of the engine found
// ---------------------------------------------------------------------------------------------

/// (a) The guard is a real check, not a debug assertion.
#[test]
fn t13_only_a_staging_folder_can_be_removed() {
    let world = World::new();
    world.seed_old();
    let old = world.old_data();
    let before = snapshot(world.tmp.path());
    let refused = std::panic::catch_unwind(|| remove_path(&old));
    assert!(matches!(refused, Ok(Err(_))), "{refused:?}");
    assert_eq!(snapshot(world.tmp.path()), before);
}

/// (b) Media on another disk: the pictures are there after the move, through the same link, and
/// the other disk is untouched.
#[cfg(unix)]
#[test]
fn t13_a_linked_media_folder_stays_a_link_to_the_same_place() {
    let world = World::new();
    world.seed_old();
    let disk = world.tmp.path().join("disk/media");
    put(&disk.join("cat.jpg"), b"a cat");
    let bob = Path::new("profiles/Bob/collection.media");
    fs::remove_dir(world.old_data().join(bob)).unwrap();
    std::os::unix::fs::symlink(&disk, world.old_data().join(bob)).unwrap();

    migrate_ok(&world);

    let new = world.new_data().join(bob);
    assert_eq!(fs::read(new.join("cat.jpg")).unwrap(), b"a cat");
    assert_eq!(fs::read_link(&new).unwrap(), disk);
}

/// (b) A linked profile folder: the new version must not write in the old one's collection, so the
/// profile becomes a folder of its own with everything in it.
#[cfg(unix)]
#[test]
fn t13_a_linked_profile_is_copied_with_everything_in_it() {
    let world = World::new();
    world.seed_old();
    let disk = world.tmp.path().join("disk/Ann");
    put(&disk.join("collection.db"), &sqlite_bytes(5000, 4));
    put(&disk.join("collection.media/dog.jpg"), b"a dog");
    std::os::unix::fs::symlink(&disk, world.old_data().join("profiles/Ann")).unwrap();

    migrate_ok(&world);

    let ann = world.new_data().join("profiles/Ann");
    assert!(fs::symlink_metadata(&ann).unwrap().is_dir(), "not a link");
    assert_eq!(
        relative_tree(&ann, &[]),
        relative_tree(&disk, &[]),
        "the profile is complete"
    );
}

/// (c) A new folder without a profile never stands in the way of the old one's profiles.
#[test]
fn t13_a_new_folder_without_a_profile_does_not_stop_the_move() {
    for files in [&[][..], &["localstorage/x", "profiles/User 1/collection.lock"]] {
        let world = World::new();
        world.seed_old();
        fs::create_dir_all(world.new_data().join("profiles")).unwrap();
        for file in files {
            put(&world.new_data().join(file), b"");
        }
        let hooks = Hooks::core();
        let clock = FixedClock::new(TimestampMillis(1_700_000_000_000));
        let report = migrate_roots(&world.roots(), &clock, &hooks).unwrap();
        migrated(&report, RootKind::Data);
        assert!(world.new_data().join("profiles/Bob/collection.db").is_file());
    }
}

/// (d) Nobody else can enter a folder of the copy, whatever the old one allowed.
#[cfg(unix)]
#[test]
fn t13_every_folder_of_the_copy_is_private() {
    let world = World::new();
    world.seed_old();
    migrate_ok(&world);
    for root in [world.new_data(), world.new_config()] {
        let dirs = snapshot(&root)
            .into_iter()
            .filter(|(_, (what, _))| what == b"<dir>")
            .map(|(path, (_, mode))| (path, mode))
            .chain([(root.clone(), mode_of(&fs::metadata(&root).unwrap()))]);
        for (dir, mode) in dirs {
            assert_eq!(mode & 0o777, 0o700, "{}", dir.display());
        }
    }
}

/// (e) The profiles are in place: a window size that can't follow is no reason to stop.
#[test]
fn t13_a_best_effort_root_that_fails_at_the_last_step_is_only_reported() {
    let world = World::new();
    world.seed_old();
    let integrity = |_: &Path| Ok(true);
    // Something creates the new config folder in the middle of the move.
    let commit = || {
        put(&world.new_config().join("other"), b"x");
        Ok(())
    };
    let report = world
        .run(&Hooks {
            integrity: &integrity,
            before_commit: &commit,
        })
        .unwrap();
    migrated(&report, RootKind::Data);
    assert!(matches!(
        outcome(&report, RootKind::Config),
        Outcome::Failed(_)
    ));
    assert_eq!(fs::read(world.new_config().join("other")).unwrap(), b"x");
    assert!(leftover_staging(world.tmp.path()).is_empty());
}
