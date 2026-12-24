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
        ..Hooks::core()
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
    assert_eq!(marker["told"], false);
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

/// Nothing is merged: an empty new folder goes, one that holds something is kept under another
/// name, and the old folder's copy takes the place.
#[test]
fn t03_a_new_folder_without_a_profile_goes_aside_with_all_it_has() {
    let world = World::new();
    world.seed_old();
    put(&world.new_data().join("localstorage/x"), b"prefs");
    put(&world.new_data().join("profiles/A/collection.lock"), b"1");
    let aside = world.base.data.join(format!("{NEW_ID}{ASIDE_SUFFIX}"));
    put(&aside.join("earlier"), b"one more");
    let before_new = relative_tree(&world.new_data(), &[]);

    let new = [world.new_data()];
    let report = with_ok_hooks(|hooks| world.run_roots(&world.roots(), hooks, &new)).unwrap();

    migrated(&report, RootKind::Data);
    assert!(!world.new_data().join("localstorage/x").exists());
    let second = world.base.data.join(format!("{NEW_ID}{ASIDE_SUFFIX}-1"));
    assert_eq!(report.roots[0].set_aside.as_ref(), Some(&second));
    assert_eq!(relative_tree(&second, &[]), before_new);
    assert_eq!(fs::read(aside.join("earlier")).unwrap(), b"one more");
}

/// Only profiles are worth it: without one in the old folder, neither side is touched.
#[test]
fn t03_a_new_folder_stays_when_the_old_one_has_no_profile_either() {
    let world = World::new();
    put(&world.old_data().join("localstorage/x"), b"old prefs");
    put(&world.new_data().join("localstorage/x"), b"new prefs");
    let report = migrate_ok(&world);
    assert_eq!(outcome(&report, RootKind::Data), &Outcome::BothExist);
}

/// A link at the new path was made by someone, for a reason: say so instead of replacing it. One
/// that leads nowhere is a disk that is away, and removing it would be the wrong advice.
#[cfg(unix)]
#[test]
fn t03_a_link_at_the_new_path_that_leads_to_no_profile_stops_the_start() {
    let elsewhere = |world: &World| world.tmp.path().join("elsewhere");
    for exists in [false, true] {
        let world = World::new();
        world.seed_old();
        if exists {
            fs::create_dir_all(elsewhere(&world)).unwrap();
        }
        std::os::unix::fs::symlink(elsewhere(&world), world.new_data()).unwrap();
        let err = with_ok_hooks(|hooks| world.run(hooks)).unwrap_err();
        let details = err.details.unwrap();
        assert_eq!(details["path"], world.new_data().display().to_string());
        if exists {
            assert_eq!(details["reason"], reason::NEW_IS_LINK);
            assert_eq!(details["oldPath"], world.old_data().display().to_string());
        } else {
            assert_eq!(details["reason"], reason::NOT_CONNECTED);
        }
    }
    // One that leads to profiles is the user's own arrangement.
    let world = World::new();
    world.seed_old();
    put(&elsewhere(&world).join("profiles/A/collection.db"), b"x");
    std::os::unix::fs::symlink(elsewhere(&world), world.new_data()).unwrap();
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
    let web = world.old_data().join("webview/ls.sqlite3");
    put(&web, &sqlite_bytes(500, 3));
    put(&web.with_file_name("ls.sqlite3-shm"), &[9u8; 10]);
    let report = migrate_ok(&world);
    let (_, _, skipped, _) = migrated(&report, RootKind::Data);
    let reasons: Vec<_> = skipped.iter().map(|s| s.reason.as_str()).collect();
    assert_eq!(reasons.iter().filter(|r| **r == "lock file").count(), 2);
    assert_eq!(reasons.iter().filter(|r| **r == "shm file").count(), 2);
    let new = world.new_data();
    assert!(!new.join("profiles/User 1/collection.lock").exists());
    assert!(!new.join("profiles/User 1/collection.db-shm").exists());
    assert!(!new.join("webview/ls.sqlite3-shm").exists());
    assert!(new.join("webview/ls.sqlite3").is_file());
    assert!(new.join("profiles/User 1/collection.db-wal").is_file());
}

#[cfg(unix)]
#[test]
fn t05_links_stay_links_and_special_files_are_skipped() {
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
    assert_eq!(reason_of("a.sock"), "special file");
    let new = world.new_data();
    for name in ["a.sock", "secret.txt"] {
        assert!(
            fs::symlink_metadata(new.join(name)).is_err(),
            "{name} copied"
        );
    }
    let target = |name: &str| fs::read_link(new.join(name)).unwrap();
    assert_eq!(target("link-to-dir"), outside);
    assert_eq!(target("link-to-file"), outside.join("secret.txt"));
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
            Node::Link { .. } => unreachable!("there is none"),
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
            ..Hooks::core()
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
            ..Hooks::core()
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
            ..Hooks::core()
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
            ..Hooks::core()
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
            ..Hooks::core()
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
            ..Hooks::core()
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
            ..Hooks::core()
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
    for files in [
        &[][..],
        &["localstorage/x", "profiles/User 1/collection.lock"],
    ] {
        let world = World::new();
        world.seed_old();
        fs::create_dir_all(world.new_data().join("profiles")).unwrap();
        for file in files {
            put(&world.new_data().join(file), b"");
        }
        let new = [world.new_data()];
        let report = with_ok_hooks(|hooks| world.run_roots(&world.roots(), hooks, &new)).unwrap();
        migrated(&report, RootKind::Data);
        assert!(
            world
                .new_data()
                .join("profiles/Bob/collection.db")
                .is_file()
        );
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
            ..Hooks::core()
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

// ---------------------------------------------------------------------------------------------
// 14. Links, by where they are and where they lead
// ---------------------------------------------------------------------------------------------

#[cfg(unix)]
fn link(target: impl AsRef<Path>, at: &Path) {
    fs::create_dir_all(at.parent().unwrap()).unwrap();
    std::os::unix::fs::symlink(target, at).unwrap();
}

#[test]
fn t14_only_links_to_a_collection_are_followed() {
    for (path, want) in [
        ("profiles", Through::Follow),
        ("profiles/Ann", Through::Follow),
        ("profiles/Ann/collection.db", Through::Refuse),
        ("profiles/Ann/collection.db-wal", Through::Refuse),
        ("profiles/Ann/collection.media", Through::Keep),
        ("profiles/Ann/collection.media/cat.jpg", Through::Keep),
        ("profiles/Ann/backups", Through::Keep),
        ("localstorage", Through::Keep),
    ] {
        assert_eq!(through_link(Path::new(path)), want, "{path}");
    }
}

/// The new version must not need the old folder: what a link leads to inside it, the copy has too.
#[cfg(unix)]
#[test]
fn t14_a_link_into_the_old_folder_leads_to_the_copy_and_any_other_to_the_same_place() {
    let world = World::new();
    world.seed_old();
    let old = world.old_data();
    let disk = world.tmp.path().join("disk");
    put(&disk.join("a.png"), b"on a disk");
    let media = old.join("profiles/Bob/collection.media");
    let shared = old.join("profiles/User 1/collection.media");
    let name = old.file_name().unwrap();
    link(shared.join("a.jpg"), &media.join("absolute.jpg"));
    link("../../User 1/collection.media/a.jpg", &media.join("up.jpg"));
    let by_name = Path::new("../../../..").join(name);
    let by_name = by_name.join("profiles/User 1/collection.media/a.jpg");
    link(by_name, &media.join("by-name.jpg"));
    // home/.local/share/<id>/profiles/Bob/collection.media: seven folders down.
    link("../../../../../../../disk/a.png", &media.join("out.png"));
    link(disk.join("a.png"), &media.join("out-absolute.png"));
    link("/not/connected/b.png", &media.join("away.png"));
    link("gone.png", &media.join("gone.png.lnk"));

    migrate_ok(&world);

    let new = world.new_data().join("profiles/Bob/collection.media");
    let copied = world
        .new_data()
        .join("profiles/User 1/collection.media/a.jpg");
    let target = |name: &str| fs::read_link(new.join(name)).unwrap();
    for name in ["absolute.jpg", "up.jpg", "by-name.jpg"] {
        assert_eq!(target(name), copied, "{name}");
        assert_eq!(fs::read(new.join(name)).unwrap(), [1u8; 300], "{name}");
    }
    for name in ["out.png", "out-absolute.png"] {
        assert_eq!(fs::read(new.join(name)).unwrap(), b"on a disk", "{name}");
    }
    // Links that lead nowhere now: as they were, for when the disk is back.
    assert_eq!(target("away.png"), Path::new("/not/connected/b.png"));
    assert_eq!(target("gone.png.lnk"), new.join("gone.png"));
    for path in relative_tree(&world.new_data(), &[]).keys() {
        if let Ok(target) = fs::read_link(world.new_data().join(path)) {
            assert!(!target.starts_with(&old), "{}", path.display());
        }
    }
}

/// A profile on a disk that isn't connected can't be copied. Without a word it would be missing.
#[cfg(unix)]
#[test]
fn t14_a_profile_that_can_not_be_reached_stops_the_move() {
    for (at, what) in [
        ("profiles/Ann", reason::NOT_CONNECTED),
        ("profiles/Bob/collection.db-journal", reason::LINK),
    ] {
        let world = World::new();
        world.seed_old();
        let at = world.old_data().join(at);
        link("/not/connected", &at);
        let err = with_ok_hooks(|hooks| world.run(hooks)).unwrap_err();
        let details = err.details.unwrap();
        assert_eq!(details["reason"], what, "{}", at.display());
        assert_eq!(details["path"], at.display().to_string());
        assert_eq!(details["oldPath"], world.old_data().display().to_string());
        assert!(!world.new_data().exists());
    }
}

/// The whole old folder on another disk, as a link.
#[cfg(unix)]
#[test]
fn t14_a_linked_data_folder_is_copied_whole_or_reported() {
    let world = World::new();
    world.seed_old();
    let disk = world.tmp.path().join("disk");
    fs::rename(world.old_data(), &disk).unwrap();
    link(&disk, &world.old_data());
    link(
        "../User 1/collection.media/a.jpg",
        &disk.join("profiles/Bob/x.jpg"),
    );
    let report = migrate_ok(&world);
    migrated(&report, RootKind::Data);
    let new = world.new_data();
    assert!(new.join("profiles/User 1/collection.db").is_file());
    let copied = new.join("profiles/User 1/collection.media/a.jpg");
    assert_eq!(
        fs::read_link(new.join("profiles/Bob/x.jpg")).unwrap(),
        copied
    );

    let world = World::new();
    link("/not/connected", &world.old_data());
    let err = with_ok_hooks(|hooks| world.run(hooks)).unwrap_err();
    assert_eq!(err.details.unwrap()["reason"], reason::NOT_CONNECTED);
    assert!(!world.new_data().exists());
}

// ---------------------------------------------------------------------------------------------
// 15. The copy: times, room, an original that changes
// ---------------------------------------------------------------------------------------------

/// The media scan compares file times: with new ones it would read every picture again.
#[test]
fn t15_files_keep_their_times() {
    let world = World::new();
    world.seed_old();
    let picture = Path::new("profiles/User 1/collection.media/a.jpg");
    let taken = SystemTime::UNIX_EPOCH + std::time::Duration::from_millis(1_234_567_891_250);
    set_modified(&world.old_data().join(picture), taken).unwrap();
    migrate_ok(&world);
    let copied = fs::metadata(world.new_data().join(picture)).unwrap();
    assert_eq!(copied.modified().unwrap(), taken);
}

#[test]
fn t15_a_disk_without_room_is_refused_before_anything_is_copied() {
    let world = World::new();
    world.seed_old();
    let asked = RefCell::new(0);
    let steps = RefCell::new(Vec::new());
    let err = world
        .run(&Hooks {
            room: &|dir, needed| {
                assert!(dir.is_dir());
                *asked.borrow_mut() = needed;
                Ok(false)
            },
            at: &|_, step| {
                steps.borrow_mut().push(step);
                Ok(())
            },
            ..Hooks::core()
        })
        .unwrap_err();
    // All files and the larger collection a second time, for its check.
    let bytes = 40_016 + 4096 + 300 + 17 + 999 + 9_016 + 21 + 6;
    assert!(*asked.borrow() > bytes + 40_016 + 4096 + SPARE_BYTES);
    let details = err.details.unwrap();
    assert_eq!(details["reason"], reason::NO_SPACE);
    assert_eq!(details["needed"], *asked.borrow());
    assert_eq!(*steps.borrow(), [Step::Staging]);
    assert!(!world.new_data().exists());
    assert!(leftover_staging(world.tmp.path()).is_empty());
}

#[cfg(target_os = "linux")]
#[test]
fn t15_the_real_disk_answers() {
    let tmp = TempDir::new("migrate-room");
    assert!(has_room(tmp.path(), 1).unwrap());
    assert!(!has_room(tmp.path(), u64::MAX).unwrap());
    assert!(has_room(&tmp.path().join("not there"), 1).unwrap());
}

/// Something still writes in the old folder. Its lock can't show that when no profile is open.
#[test]
fn t15_an_old_folder_that_changes_during_the_copy_is_not_taken() {
    let world = World::new();
    world.seed_old();
    let late = world
        .old_data()
        .join("profiles/Bob/collection.media/late.jpg");
    let clock = FixedClock::new(TimestampMillis(1_700_000_000_000));
    let err = with_ok_hooks(|hooks| {
        migrate_roots(
            &world.roots(),
            &clock,
            &Hooks {
                at: &|kind, step| {
                    if (kind, step) == (RootKind::Data, Step::Verifying) {
                        put(&late, b"new");
                    }
                    Ok(())
                },
                ..*hooks
            },
        )
    })
    .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Conflict);
    assert!(!world.new_data().exists());
    assert_eq!(fs::read(&late).unwrap(), b"new");
}

/// A disk that nobody may write to. The path is the one the user has to look at.
#[cfg(unix)]
#[test]
fn t15_a_folder_that_can_not_be_written_says_so() {
    use std::os::unix::fs::PermissionsExt;
    let world = World::new();
    world.seed_old();
    let mode = |mode| {
        fs::set_permissions(&world.base.data, fs::Permissions::from_mode(mode)).unwrap();
    };
    mode(0o555);
    if File::create(world.base.data.join("probe")).is_ok() {
        return; // root may write anywhere
    }
    let err = start_ok(&world).unwrap_err();
    mode(0o755);
    let details = err.details.unwrap();
    assert_eq!(details["reason"], reason::NO_ACCESS);
    assert_eq!(details["path"], world.base.data.display().to_string());
    assert_eq!(details["oldPath"], world.old_data().display().to_string());
    assert!(!world.new_data().exists());
}

/// What a virus scanner does to a rename on Windows.
#[test]
fn t15_a_refused_rename_is_tried_again_for_a_while() {
    let refusals = |mut left: u32, tries: u32| {
        patiently(tries, || {
            if left == 0 {
                return Ok(());
            }
            left -= 1;
            Err(std::io::Error::from(ErrorKind::PermissionDenied))
        })
    };
    refusals(2, 2).unwrap();
    assert!(refusals(2, 1).is_err());
    let mut calls = 0;
    let other = patiently(5, || {
        calls += 1;
        Err::<(), _>(std::io::Error::from(ErrorKind::NotFound))
    });
    assert!(other.is_err());
    assert_eq!(calls, 1, "only a refusal can pass");
}

// ---------------------------------------------------------------------------------------------
// 16. The start of the app
// ---------------------------------------------------------------------------------------------

/// Later than anything these tests write, so nobody has worked with the old folder since.
const MOVED_AT: i64 = 4_000_000_000;

fn start_with(world: &World, hooks: &Hooks<'_>) -> Result<Report, AppError> {
    let clock = FixedClock::new(TimestampMillis(MOVED_AT * 1000));
    at_start(Os::Linux, &world.base, NEW_ID, &clock, hooks, || ())
}

fn start_ok(world: &World) -> Result<Report, AppError> {
    with_ok_hooks(|hooks| start_with(world, hooks))
}

fn lock_file(world: &World) -> PathBuf {
    let name = format!("{NEW_ID}{}", start::LOCK_SUFFIX);
    world.base.data.join(name)
}

/// The new folders are the old ones, and nothing else is left behind.
fn assert_moved(world: &World, old: &Snap) {
    let kept = |root: PathBuf| -> BTreeMap<PathBuf, Vec<u8>> {
        relative_tree(&root, &["collection.lock", MARKER_FILE])
    };
    assert_eq!(kept(world.new_data()), kept(world.old_data()));
    assert_eq!(kept(world.new_config()), kept(world.old_config()));
    assert!(world.new_data().join(MARKER_FILE).is_file());
    assert!(leftover_staging(world.tmp.path()).is_empty());
    assert!(!lock_file(world).exists());
    let now = snapshot(world.tmp.path());
    assert_unchanged_under(old, &now, &world.old_data());
    assert_unchanged_under(old, &now, &world.old_config());
}

#[test]
fn t16_a_first_start_without_old_data_creates_nothing() {
    let world = World::new();
    assert_eq!(start_ok(&world).unwrap(), Report::default());
    assert!(snapshot(world.tmp.path()).is_empty());
}

#[test]
fn t16_the_first_start_moves_and_the_second_does_nothing() {
    let world = World::new();
    world.seed_old();
    let old = snapshot(world.tmp.path());
    let report = start_ok(&world).unwrap();
    migrated(&report, RootKind::Data);
    migrated(&report, RootKind::Config);
    assert_moved(&world, &old);

    // The user goes on in the new folder. It is never looked at again.
    put(
        &world.new_data().join("profiles/User 1/collection.db"),
        b"later",
    );
    let before = snapshot(world.tmp.path());
    let clock = FixedClock::new(TimestampMillis(1_700_000_000_000));
    let report = at_start(
        Os::Linux,
        &world.base,
        NEW_ID,
        &clock,
        &Hooks {
            at: &|_, step| panic!("{step:?}"),
            ..Hooks::core()
        },
        || panic!("nothing moves"),
    );
    assert_eq!(report.unwrap(), Report::default());
    assert_eq!(snapshot(world.tmp.path()), before);
}

/// The previous version is open: nothing happens until it is closed.
#[test]
fn t16_a_start_while_the_old_version_runs_is_refused_and_the_next_one_moves() {
    let world = World::new();
    world.seed_old();
    let old = snapshot(world.tmp.path());
    let bob = world.old_data().join("profiles/Bob");
    let held = CollectionLock::acquire(&bob).unwrap();
    let err = start_ok(&world).unwrap_err();
    let details = err.details.unwrap();
    assert_eq!(details["reason"], reason::IN_USE);
    assert_eq!(details["oldPath"], world.old_data().display().to_string());
    assert!(!world.new_data().exists() && !lock_file(&world).exists());
    drop(held);
    // What the lock wrote in its own file.
    fs::write(bob.join("collection.lock"), b"").unwrap();
    start_ok(&world).unwrap();
    assert_moved(&world, &old);
}

/// Two starts at once: the second one waits for the first, then finds everything in place.
#[test]
fn t16_a_second_start_waits_until_the_first_has_moved_everything() {
    use std::sync::mpsc::channel;
    let world = World::new();
    world.seed_old();
    let old = snapshot(world.tmp.path());
    let (moving, begun) = channel();
    let (go, gate) = channel::<()>();
    std::thread::scope(|scope| {
        // Dropped when an assertion below fails, so that the first start ends too.
        let go = go;
        let first = scope.spawn(|| {
            let (moving, gate) = (moving, gate);
            start_with(
                &world,
                &Hooks {
                    integrity: &|_| Ok(true),
                    at: &|kind, step| {
                        if (kind, step) == (RootKind::Data, Step::Renaming) {
                            moving.send(()).unwrap();
                            gate.recv().unwrap();
                        }
                        Ok(())
                    },
                    ..Hooks::core()
                },
            )
        });
        begun.recv().unwrap();
        let second = scope.spawn(|| start_ok(&world));
        std::thread::sleep(std::time::Duration::from_millis(300));
        assert!(!second.is_finished(), "it did not wait");
        go.send(()).unwrap();
        migrated(&first.join().unwrap().unwrap(), RootKind::Data);
        let second = second.join().unwrap().unwrap();
        assert_eq!(outcome(&second, RootKind::Data), &Outcome::BothExist);
    });
    assert_moved(&world, &old);
}

/// The start before removes its lock file when it is done. One that waited for that file must not
/// take its lock for the one a third start holds by now.
#[cfg(unix)]
#[test]
fn t16_the_lock_of_a_removed_file_counts_for_nothing() {
    let tmp = TempDir::new("migrate-lock");
    let path = tmp.path().join("x.moving.lock");
    let first = start::StartLock::take(&path).unwrap();
    std::thread::scope(|scope| {
        let waiting = scope.spawn(|| start::StartLock::take(&path).unwrap());
        std::thread::sleep(std::time::Duration::from_millis(200));
        fs::remove_file(&path).unwrap();
        let third = start::StartLock::take(&path).unwrap();
        // Drops the lock only: the file is the third one's now.
        first.release_only();
        std::thread::sleep(std::time::Duration::from_millis(200));
        assert!(!waiting.is_finished(), "two starts hold the lock");
        drop(third);
        waiting.join().unwrap();
    });
}

#[test]
fn t16_of_many_starts_at_once_exactly_one_moves() {
    for _ in 0..10 {
        let world = World::new();
        world.seed_old();
        let old = snapshot(world.tmp.path());
        let barrier = std::sync::Barrier::new(6);
        let moved: usize = std::thread::scope(|scope| {
            let starts: Vec<_> = (0..6)
                .map(|_| {
                    scope.spawn(|| {
                        barrier.wait();
                        start_ok(&world).unwrap()
                    })
                })
                .collect();
            let reports = starts.into_iter().map(|start| start.join().unwrap());
            reports
                .filter(|report| {
                    let mut roots = report.roots.iter();
                    roots.any(|r| matches!(r.outcome, Outcome::Migrated { .. }))
                })
                .count()
        });
        assert_eq!(moved, 1);
        assert_moved(&world, &old);
    }
}

/// The first of several starts fails and lets the lock go: only one of the others may work on the
/// half-made folder at a time.
#[test]
fn t16_after_a_failed_start_only_one_of_the_waiting_ones_moves() {
    for _ in 0..10 {
        let world = World::new();
        world.seed_old();
        let old = snapshot(world.tmp.path());
        let barrier = std::sync::Barrier::new(4);
        let (first, inside) = (AtomicUsize::new(0), AtomicUsize::new(0));
        let results: Vec<_> = std::thread::scope(|scope| {
            let start = || {
                barrier.wait();
                let fails = std::cell::Cell::new(false);
                let at = |kind, step| match (kind, step) {
                    (RootKind::Data, Step::Staging) => {
                        assert_eq!(inside.fetch_add(1, Ordering::SeqCst), 0, "two at once");
                        fails.set(first.fetch_add(1, Ordering::SeqCst) == 0);
                        Ok(())
                    }
                    (RootKind::Data, Step::Flushing) => {
                        inside.fetch_sub(1, Ordering::SeqCst);
                        if fails.get() {
                            return Err(AppError::io("the first one fails"));
                        }
                        Ok(())
                    }
                    _ => Ok(()),
                };
                let integrity = |_: &Path| Ok(true);
                start_with(
                    &world,
                    &Hooks {
                        integrity: &integrity,
                        at: &at,
                        ..Hooks::core()
                    },
                )
            };
            let starts: Vec<_> = (0..4).map(|_| scope.spawn(start)).collect();
            starts.into_iter().map(|s| s.join().unwrap()).collect()
        });
        assert_eq!(results.iter().filter(|r| r.is_err()).count(), 1);
        assert_moved(&world, &old);
    }
}

/// Every step of a move of both roots, as `(root, step)`, with something in the way or not.
fn steps(in_the_way: bool) -> Vec<(RootKind, Step)> {
    let world = World::new();
    world.seed_old();
    if in_the_way {
        put(&world.new_data().join("localstorage/x"), b"prefs");
    }
    let seen = RefCell::new(Vec::new());
    start_with(
        &world,
        &Hooks {
            at: &|kind, step| {
                seen.borrow_mut().push((kind, step));
                Ok(())
            },
            ..Hooks::core()
        },
    )
    .unwrap();
    seen.into_inner()
}

/// The disk fills up (or goes away) at any step: the profiles are moved whole or not at all, and
/// what was in the way is back in its place.
#[test]
fn t17_a_failure_at_any_step_changes_nothing() {
    for in_the_way in [false, true] {
        let steps = steps(in_the_way);
        assert!(steps.len() > 20, "{steps:?}");
        for (n, (kind, step)) in steps.iter().enumerate() {
            let world = World::new();
            world.seed_old();
            if in_the_way {
                put(&world.new_data().join("localstorage/x"), b"prefs");
            }
            let before = snapshot(world.tmp.path());
            let calls = RefCell::new(0);
            let result = start_with(
                &world,
                &Hooks {
                    integrity: &|_| Ok(true),
                    at: &|_, _| {
                        let call = calls.replace_with(|n| *n + 1);
                        if call == n {
                            let full = std::io::Error::from(ErrorKind::StorageFull);
                            return Err(io_err("could not write", Path::new("/x"), full));
                        }
                        Ok(())
                    },
                    ..Hooks::core()
                },
            );
            let at = format!("{kind:?} {step:?}, in the way: {in_the_way}");
            assert!(leftover_staging(world.tmp.path()).is_empty(), "{at}");
            assert!(!lock_file(&world).exists(), "{at}");
            if *step == Step::Done {
                result.unwrap();
                assert_moved(&world, &before);
            } else if *kind == RootKind::Data {
                let details = result.unwrap_err().details.unwrap();
                assert_eq!(details["reason"], reason::NO_SPACE, "{at}");
                let old = world.old_data().display().to_string();
                assert_eq!(details["oldPath"], old, "{at}");
                assert_eq!(snapshot(world.tmp.path()), before, "{at}");
            } else {
                let report = result.unwrap();
                migrated(&report, RootKind::Data);
                let failed = outcome(&report, *kind);
                assert!(matches!(failed, Outcome::Failed(_)), "{at}: {failed:?}");
                assert!(!world.new_config().exists(), "{at}");
            }
        }
    }
}

/// The variables that make [`t18_a_start_that_is_killed`] a real start in a process of its own.
const KILL_WORLD: &str = "JADE_TEST_MOVE_WORLD";
const KILL_STEP: &str = "JADE_TEST_MOVE_STEP";

/// Only does something in the process that the next test starts.
#[test]
fn t18_a_start_that_is_killed() {
    let (Some(home), Ok(step)) = (std::env::var_os(KILL_WORLD), std::env::var(KILL_STEP)) else {
        return;
    };
    let home = PathBuf::from(home);
    let base = BaseDirs {
        data: home.join(".local/share"),
        config: home.join(".config"),
        data_local: home.join(".local/share"),
        home,
    };
    let last: usize = step.parse().unwrap();
    let calls = RefCell::new(0);
    let clock = FixedClock::new(TimestampMillis(1_700_000_000_000));
    let hooks = Hooks {
        integrity: &|_| Ok(true),
        at: &|_, _| {
            if calls.replace_with(|n| *n + 1) == last {
                // Nothing is cleaned up: no destructor runs.
                std::process::exit(87);
            }
            Ok(())
        },
        ..Hooks::core()
    };
    let _ = at_start(Os::Linux, &base, NEW_ID, &clock, &hooks, || ());
    std::process::exit(1);
}

/// The process ends at any step: the new folder is not there or whole, and the next start brings
/// everything to its end.
#[test]
fn t18_the_next_start_finishes_what_a_killed_one_began() {
    for in_the_way in [false, true] {
        for (n, (kind, step)) in steps(in_the_way).iter().enumerate() {
            let world = World::new();
            world.seed_old();
            if in_the_way {
                put(&world.new_data().join("localstorage/x"), b"prefs");
            }
            let before = snapshot(world.tmp.path());
            let killed = std::process::Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    "profile::migrate::tests::t18_a_start_that_is_killed",
                ])
                .env(KILL_WORLD, &world.base.home)
                .env(KILL_STEP, n.to_string())
                .output()
                .unwrap();
            let at = format!("{kind:?} {step:?}, in the way: {in_the_way}");
            assert_eq!(killed.status.code(), Some(87), "{at}: {killed:?}");

            let now = snapshot(world.tmp.path());
            assert_unchanged_under(&before, &now, &world.old_data());
            assert_unchanged_under(&before, &now, &world.old_config());
            let ignore = ["collection.lock", MARKER_FILE];
            if world.new_data().join(MARKER_FILE).exists() {
                let (new, old) = (world.new_data(), world.old_data());
                assert_eq!(relative_tree(&new, &ignore), relative_tree(&old, &ignore));
            } else {
                assert!(!holds_profiles(&world.new_data()).unwrap_or(false), "{at}");
            }

            start_ok(&world).unwrap();
            assert_moved(&world, &before);
            if in_the_way {
                let kept = snapshot(&world.base.data);
                let prefs = kept.iter().filter(|(path, (bytes, _))| {
                    path.ends_with("localstorage/x") && bytes == b"prefs"
                });
                assert_eq!(prefs.count(), 1, "{at}: what was in the way is gone");
            }
        }
    }
}

/// The user hears once where the old data still is: after a move, and when both versions have
/// profiles and the new ones are not copies.
#[test]
fn t19_what_the_user_must_hear_is_said_once() {
    let news = |world: &World| news(Os::Linux, &world.base, NEW_ID);
    let world = World::new();
    assert_eq!(news(&world), None, "a fresh install");
    world.seed_old();
    start_ok(&world).unwrap();
    let told = News::Moved(Moved {
        data: world.roots()[0].clone(),
        others: vec![world.old_config()],
        not_found: Vec::new(),
        no_cards: false,
        shares_folders: false,
    });
    // Every start says it until the user has seen it.
    for _ in 0..2 {
        assert_eq!(news(&world), Some(told.clone()));
        assert_eq!(start_ok(&world).unwrap(), Report::default());
    }
    let before = snapshot(world.tmp.path());
    settle(&told).unwrap();
    assert_eq!(news(&world), None, "said again");
    let marker = world.new_data().join(MARKER_FILE);
    let after = snapshot(world.tmp.path());
    assert_nothing_deleted(&before, &after, std::slice::from_ref(&marker));
    let marker: serde_json::Value = serde_json::from_slice(&fs::read(marker).unwrap()).unwrap();
    assert_eq!(marker["fromId"], OLD_ID, "the rest of the marker stays");

    // The previous version was used again before the user heard of the move. The old folder is no
    // copy any more, and nobody may say that it can be deleted.
    let world = World::new();
    world.seed_old();
    start_ok(&world).unwrap();
    let after = |ms| SystemTime::UNIX_EPOCH + Duration::from_millis(MOVED_AT as u64 * 1000 + ms);
    let wal = world.old_data().join("profiles/User 1/collection.db-wal");
    // Closed just before the move: the marker has whole seconds.
    set_modified(&wal, after(900)).unwrap();
    assert!(matches!(news(&world), Some(News::Moved(_))));
    set_modified(&wal, after(1100)).unwrap();
    let left = News::LeftAlone(world.roots()[0].clone());
    assert_eq!(news(&world), Some(left.clone()));
    settle(&left).unwrap();
    assert_eq!(news(&world), None, "said again");

    // The new profiles are gone: "all your cards are here" would be wrong.
    let world = World::new();
    world.seed_old();
    start_ok(&world).unwrap();
    fs::remove_dir_all(world.new_data().join("profiles")).unwrap();
    assert_eq!(news(&world), None);

    // The user deleted the old folder first: nothing to say.
    let world = World::new();
    world.seed_old();
    start_ok(&world).unwrap();
    fs::remove_dir_all(world.old_data()).unwrap();
    assert_eq!(news(&world), None);

    let world = World::new();
    world.seed_old();
    let own = world.new_data().join("profiles/User 1/collection.db");
    put(&own, b"empty");
    let before = snapshot(world.tmp.path());
    assert_eq!(start_ok(&world).unwrap(), Report::default());
    let left = News::LeftAlone(world.roots()[0].clone());
    assert_eq!(news(&world), Some(left.clone()));
    let mut after = snapshot(world.tmp.path());
    let (used, _) = after.remove(&used_path(&world.new_data())).unwrap();
    assert_eq!(after, before);
    let used = String::from_utf8(used).unwrap();
    assert!(used.contains(OLD_ID) && used.contains(NEW_ID), "{used}");
    settle(&left).unwrap();
    assert_eq!(news(&world), None, "said again");
}

// ---------------------------------------------------------------------------------------------
// 20. After the move the old copy never comes in again over newer work
// ---------------------------------------------------------------------------------------------

/// Moved and told, then the user studied on.
#[cfg(unix)]
fn moved_and_used() -> World {
    let world = World::new();
    world.seed_old();
    start_ok(&world).unwrap();
    settle(&news(Os::Linux, &world.base, NEW_ID).unwrap()).unwrap();
    let one = world.new_data().join("profiles/User 1");
    put(&one.join("collection.db"), b"newer work");
    world
}

/// A start in this state copies nothing and sets nothing aside. Returns what it said.
#[cfg(unix)]
fn start_changes_nothing(world: &World) -> Result<Report, AppError> {
    let before = snapshot(world.tmp.path());
    let result = start_ok(world);
    assert_eq!(snapshot(world.tmp.path()), before);
    result
}

/// A: the profiles were put on another disk afterwards, and that disk is away. With and without
/// the marker of the move.
#[cfg(unix)]
#[test]
fn t20_profiles_on_a_disk_that_is_away_are_not_replaced_by_the_old_ones() {
    for marker in [true, false] {
        let world = moved_and_used();
        let profiles = world.new_data().join("profiles");
        fs::rename(&profiles, world.tmp.path().join("away")).unwrap();
        link("/not/connected/profiles", &profiles);
        if !marker {
            fs::remove_file(world.new_data().join(MARKER_FILE)).unwrap();
        }
        let details = start_changes_nothing(&world).unwrap_err().details.unwrap();
        assert_eq!(details["reason"], reason::NOT_CONNECTED, "marker: {marker}");
        assert_eq!(details["path"], profiles.display().to_string());
        // The newer cards are not in the old folder: it must not be named as their place.
        assert_eq!(details["oldPath"], serde_json::Value::Null);
    }
}

/// J: the profiles were removed by hand. The app says itself that the profile is missing.
#[cfg(unix)]
#[test]
fn t20_profiles_removed_by_hand_do_not_come_back_from_the_old_copy() {
    let world = moved_and_used();
    fs::remove_dir_all(world.new_data().join("profiles")).unwrap();
    assert_eq!(start_changes_nothing(&world).unwrap(), Report::default());
}

/// B: the whole new folder was put on another disk, and that disk is away.
#[cfg(unix)]
#[test]
fn t20_a_new_folder_on_a_disk_that_is_away_is_not_replaced() {
    let world = moved_and_used();
    fs::rename(world.new_data(), world.tmp.path().join("away")).unwrap();
    link("/not/connected/jade", &world.new_data());
    let details = start_changes_nothing(&world).unwrap_err().details.unwrap();
    assert_eq!(details["reason"], reason::NOT_CONNECTED);
    assert_eq!(details["path"], world.new_data().display().to_string());
    assert_eq!(details["oldPath"], serde_json::Value::Null);
}

/// A disk mounted on the new folder is away: the folder is there and empty, or a link leads to such
/// a folder. The marker is on that disk too, so only the file next to the folder tells.
#[cfg(unix)]
#[test]
fn t20_an_empty_new_folder_that_was_in_use_is_not_replaced() {
    let empty = |world: &World| fs::create_dir(world.new_data()).unwrap();
    let web_view = |world: &World| put(&world.new_data().join("localstorage/x"), b"x");
    let mount = |world: &World| {
        let disk = world.tmp.path().join("mnt");
        fs::create_dir(&disk).unwrap();
        link(&disk, &world.new_data());
    };
    let states: [&dyn Fn(&World); 3] = [&empty, &web_view, &mount];
    for (n, state) in states.iter().enumerate() {
        // Moved, or started on its own while the old profiles stayed where they were.
        for moved in [true, false] {
            let world = if moved {
                moved_and_used()
            } else {
                let world = World::new();
                world.seed_old();
                put(
                    &world.new_data().join("profiles/A/collection.db"),
                    b"newer work",
                );
                assert_eq!(start_ok(&world).unwrap(), Report::default());
                world
            };
            fs::rename(world.new_data(), world.tmp.path().join("away")).unwrap();
            state(&world);
            let details = start_changes_nothing(&world).unwrap_err().details.unwrap();
            assert_eq!(details["reason"], reason::EMPTIED, "{n}, moved: {moved}");
            assert_eq!(details["path"], world.new_data().display().to_string());
            assert_eq!(details["olderPath"], world.old_data().display().to_string());
            // The disk is back.
            if fs::remove_dir_all(world.new_data()).is_err() {
                fs::remove_file(world.new_data()).unwrap();
            }
            fs::rename(world.tmp.path().join("away"), world.new_data()).unwrap();
            assert_eq!(start_changes_nothing(&world).unwrap(), Report::default());
        }
    }
}

/// What the dialogs tell the user to do for the older cards: rename the new folder. They come in,
/// the renamed one stays, and nobody says that all cards are here now.
#[cfg(unix)]
#[test]
fn t20_the_old_copy_comes_in_again_only_when_the_user_takes_the_new_folder_away() {
    let world = moved_and_used();
    let renamed = world.tmp.path().join("renamed");
    fs::rename(world.new_data(), &renamed).unwrap();
    let report = start_ok(&world).unwrap();
    migrated(&report, RootKind::Data);
    assert_eq!(report.roots[0].set_aside, None);
    let said = News::BroughtBack(world.roots()[0].clone());
    assert_eq!(news(Os::Linux, &world.base, NEW_ID), Some(said.clone()));
    settle(&said).unwrap();
    assert_eq!(news(Os::Linux, &world.base, NEW_ID), None, "said again");
    assert_eq!(
        fs::read(renamed.join("profiles/User 1/collection.db")).unwrap(),
        b"newer work"
    );
}

/// A network folder that doesn't answer is there, though it can't be looked at.
#[test]
fn t20_a_folder_that_does_not_answer_is_not_connected() {
    for kind in [ErrorKind::NotConnected, ErrorKind::StaleNetworkFileHandle] {
        let err = io_err("could not read", Path::new("/x"), kind.into());
        assert_eq!(err.details.unwrap()["reason"], reason::NOT_CONNECTED);
    }
}

// ---------------------------------------------------------------------------------------------
// 21. Links where the move keeps its own files
// ---------------------------------------------------------------------------------------------

/// A link instead of the lock file: nobody can hold that lock, so the start says so.
#[cfg(unix)]
#[test]
fn t21_a_link_instead_of_the_lock_file_is_refused() {
    let world = World::new();
    world.seed_old();
    let target = world.tmp.path().join("elsewhere.lock");
    link(&target, &lock_file(&world));
    let at = lock_file(&world).display().to_string();
    let (said, answer) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let result = start_ok(&world);
        let _ = said.send((result, world));
    });
    let answer = answer.recv_timeout(std::time::Duration::from_secs(10));
    let (result, _world) = answer.expect("it never ends");
    let details = result.unwrap_err().details.unwrap();
    assert_eq!(details["reason"], reason::STRAY_LINK);
    assert_eq!(details["path"], at);
    assert!(!target.exists(), "written through it");
}

/// The old folder has a link where the marker goes. The marker is a file of the new folder.
#[cfg(unix)]
#[test]
fn t21_the_marker_is_never_written_through_a_link() {
    let world = World::new();
    world.seed_old();
    let target = world.tmp.path().join("notes.json");
    put(&target, b"the user's");
    link(&target, &world.old_data().join(MARKER_FILE));
    let report = start_ok(&world).unwrap();
    migrated(&report, RootKind::Data);
    settle(&news(Os::Linux, &world.base, NEW_ID).unwrap()).unwrap();
    assert_eq!(fs::read(&target).unwrap(), b"the user's");
    let marker = fs::symlink_metadata(world.new_data().join(MARKER_FILE)).unwrap();
    assert!(marker.is_file());
}

/// A rename that changes only the case keeps the profile in `profiles/.renaming` for a moment. A
/// linked profile that was left there is one more collection the new version must not share.
#[test]
fn t21_a_linked_profile_in_the_middle_of_a_rename_is_followed() {
    for (path, want) in [
        ("profiles/.renaming/Ann", Through::Follow),
        ("profiles/.renaming/collection.db", Through::Follow),
        ("profiles/.renaming/Ann/collection.db", Through::Refuse),
        ("profiles/.renaming/Ann/collection.db-wal", Through::Refuse),
        ("profiles/.renaming/Ann/collection.media", Through::Keep),
    ] {
        assert_eq!(through_link(Path::new(path)), want, "{path}");
    }
}

// ---------------------------------------------------------------------------------------------
// 22. What the second review of the move found
// ---------------------------------------------------------------------------------------------

/// D1: the list of profiles shows that the new folder was in use, even with no other sign: the
/// marker and the file next to the folder are gone, and `profiles` is an unmounted mount point.
#[test]
fn t22_a_new_folder_with_a_used_profile_in_its_list_is_not_replaced() {
    for index in [
        r#"{"lastUsed":"Ann","lastOpened":{}}"#,
        r#"{"lastUsed":null,"lastOpened":{"Ann":7}}"#,
    ] {
        let world = World::new();
        world.seed_old();
        put(&world.new_data().join("profiles.json"), index.as_bytes());
        fs::create_dir(world.new_data().join("profiles")).unwrap();
        let report = migrate_ok(&world);
        assert_eq!(outcome(&report, RootKind::Data), &Outcome::BothExist);
    }
    // A list of nothing is no use.
    let world = World::new();
    world.seed_old();
    put(&world.new_data().join("profiles.json"), b"{}");
    let new = [world.new_data()];
    let report = with_ok_hooks(|hooks| world.run_roots(&world.roots(), hooks, &new)).unwrap();
    migrated(&report, RootKind::Data);
}

/// D3: the old profiles are on a disk that is away, and a new folder without one is there. The
/// start must not go on with an empty app.
#[cfg(unix)]
#[test]
fn t22_old_profiles_on_a_disk_that_is_away_stop_the_start() {
    for new_exists in [true, false] {
        let world = World::new();
        put(&world.old_data().join("profiles.json"), b"{}");
        let profiles = world.old_data().join("profiles");
        link("/not/connected/profiles", &profiles);
        if new_exists {
            put(&world.new_data().join("localstorage/x"), b"x");
        }
        let details = start_changes_nothing(&world).unwrap_err().details.unwrap();
        assert_eq!(details["reason"], reason::NOT_CONNECTED, "{new_exists}");
        assert_eq!(details["path"], profiles.display().to_string());
    }
}

/// D4: a profile whose disk was not mounted is an empty folder in the old data. It is no reason to
/// refuse the move (the user may have deleted it by hand), but it must not go unsaid.
#[test]
fn t22_a_listed_profile_without_a_collection_is_a_warning() {
    let world = World::new();
    world.seed_old();
    fs::create_dir_all(world.old_data().join("profiles/Ann")).unwrap();
    let index = r#"{"lastUsed":"User 1","lastOpened":{"Ann":5,"User 1":7,"bob":6,"Zoe":4}}"#;
    put(&world.old_data().join("profiles.json"), index.as_bytes());
    let report = migrate_ok(&world);
    let (.., warnings) = migrated(&report, RootKind::Data);
    assert_eq!(warnings.len(), 2, "{warnings:?}");
    assert!(
        warnings[0].contains("Ann") && warnings[1].contains("Zoe"),
        "{warnings:?}"
    );
    let marker = fs::read(world.new_data().join(MARKER_FILE)).unwrap();
    let marker: serde_json::Value = serde_json::from_slice(&marker).unwrap();
    assert_eq!(marker["notFound"], serde_json::json!(["Ann", "Zoe"]));
    assert_eq!(marker["sharesFolders"], false);
}

/// What the dialog says depends on what the move found: a used profile that is not in the old
/// folder, and a folder that both versions use now, are no reason to call it a copy or to delete it.
#[cfg(unix)]
#[test]
fn t22_what_the_move_found_reaches_the_user() {
    let world = World::new();
    world.seed_old();
    let index = r#"{"lastUsed":"Ann","lastOpened":{"User 1":7}}"#;
    put(&world.old_data().join("profiles.json"), index.as_bytes());
    let media = world.old_data().join("profiles/Bob/collection.media");
    fs::remove_dir(&media).unwrap();
    // Into the old folder: the new version has its own.
    link("../User 1/collection.media", &media);
    let found = |world: &World| match news(Os::Linux, &world.base, NEW_ID) {
        Some(News::Moved(moved)) => (moved.not_found, moved.shares_folders),
        other => panic!("{other:?}"),
    };
    start_ok(&world).unwrap();
    assert_eq!(found(&world), (vec!["Ann".to_owned()], false));

    let world = World::new();
    world.seed_old();
    let backups = world.old_data().join("profiles/Bob/backups");
    let disk = world.tmp.path().join("disk");
    fs::create_dir(&disk).unwrap();
    link(&disk, &backups);
    start_ok(&world).unwrap();
    assert_eq!(found(&world), (Vec::new(), true));
}

/// D5: a folder that can't be looked at is not a folder that isn't there.
#[cfg(unix)]
#[test]
fn t22_an_error_is_not_the_same_as_nothing_there() {
    let world = World::new();
    world.seed_old();
    let loop_ = world.tmp.path().join("loop");
    link(&loop_, &loop_);
    let roots = |old: PathBuf, new: PathBuf| {
        [Root {
            kind: RootKind::Data,
            old,
            new,
            essential: true,
        }]
    };
    let unreadable = loop_.join("io.github.x");
    for roots in [
        roots(unreadable.clone(), world.new_data()),
        roots(world.old_data(), unreadable.clone()),
    ] {
        with_ok_hooks(|hooks| world.run_roots(&roots, hooks, &[])).unwrap_err();
        assert!(!world.new_data().exists());
    }
    // After the move the old folder may break: the app has its own.
    start_ok(&world).unwrap();
    let roots = roots(unreadable, world.new_data());
    let report = with_ok_hooks(|hooks| world.run_roots(&roots, hooks, &[])).unwrap();
    assert_eq!(outcome(&report, RootKind::Data), &Outcome::BothExist);
}

/// The new cards are not there (yet): "all your cards are here" must not be said.
#[test]
fn t22_nothing_is_said_about_cards_that_are_not_there() {
    let world = World::new();
    world.seed_old();
    start_ok(&world).unwrap();
    assert!(news(Os::Linux, &world.base, NEW_ID).is_some());
    fs::remove_dir_all(world.new_data().join("profiles")).unwrap();
    assert_eq!(news(Os::Linux, &world.base, NEW_ID), None);
}

/// D6: the copy is only taken when all of it is on the disk, its folders too.
#[cfg(unix)]
#[test]
fn t22_a_folder_that_can_not_be_flushed_stops_the_move() {
    use std::os::unix::fs::PermissionsExt;
    let world = World::new();
    world.seed_old();
    let staged = world.base.data.join(format!("{NEW_ID}{STAGING_SUFFIX}"));
    let empty = staged.join("profiles/Bob/collection.media");
    let mode = |mode| fs::set_permissions(&empty, fs::Permissions::from_mode(mode));
    let result = start_with(
        &world,
        &Hooks {
            integrity: &|_| Ok(true),
            at: &|kind, step| {
                if (kind, step) == (RootKind::Data, Step::Flushing) {
                    mode(0o000).unwrap();
                }
                Ok(())
            },
            ..Hooks::core()
        },
    );
    let readable = fs::read_dir(&empty).is_ok();
    let _ = mode(0o700);
    if readable {
        return; // root may read anything, so the fault cannot be injected
    }
    let details = result.unwrap_err().details.unwrap();
    assert_eq!(details["step"], "flush");
    assert!(!world.new_data().exists());
}

/// D7: only SQLite's own shared-memory files are left out. A picture may be called anything.
#[test]
fn t22_a_media_file_is_copied_whatever_its_name_is() {
    let world = World::new();
    world.seed_old();
    let media = world.old_data().join("profiles/User 1/collection.media");
    put(&media.join("diagram.shm"), b"1");
    put(&media.join("scan-shm"), b"2");
    put(&media.join("notes.db"), &sqlite_bytes(100, 1));
    put(&media.join("notes.db-shm"), b"3");
    put(&world.old_data().join("web/plain.txt"), b"no database");
    put(&world.old_data().join("web/plain.txt-shm"), b"4");
    let report = migrate_ok(&world);
    let (_, _, skipped, _) = migrated(&report, RootKind::Data);
    assert!(
        skipped.iter().all(|s| s.reason == "lock file"),
        "{skipped:?}"
    );
    let new = world.new_data();
    let copied = new.join("profiles/User 1/collection.media");
    for name in ["diagram.shm", "scan-shm", "notes.db-shm"] {
        assert!(copied.join(name).is_file(), "{name}");
    }
    assert!(new.join("web/plain.txt-shm").is_file());
}

// ---------------------------------------------------------------------------------------------
// 23. A move that would bring no cards is no move
// ---------------------------------------------------------------------------------------------

/// Takes the old data (or a part of it) away, as when its disk is not mounted: the folder is there,
/// empty. Gives what brings it back, with its file times.
fn unmounted(world: &World, part: PathBuf) -> impl FnOnce() + use<> {
    let disk = world.tmp.path().join("disk");
    fs::rename(&part, &disk).unwrap();
    fs::create_dir(&part).unwrap();
    move || {
        fs::remove_dir(&part).unwrap();
        fs::rename(&disk, &part).unwrap();
    }
}

fn no_change<T>(world: &World, act: impl FnOnce() -> T) -> T {
    let before = snapshot(world.tmp.path());
    let result = act();
    assert_eq!(snapshot(world.tmp.path()), before);
    result
}

/// The whole old folder is an unmounted disk at the first start. Nothing is taken for a finished
/// move, so the cards come in when the disk is there.
#[test]
fn t23_an_empty_old_folder_is_moved_when_its_disk_is_back() {
    let world = World::new();
    world.seed_old();
    let mount = unmounted(&world, world.old_data());
    for _ in 0..2 {
        let report = no_change(&world, || start_ok(&world));
        assert_eq!(report.unwrap(), Report::default());
    }
    mount();
    let old = snapshot(world.tmp.path());
    migrated(&start_ok(&world).unwrap(), RootKind::Data);
    assert_moved(&world, &old);

    // The app has made a profile meanwhile: both stay, and nobody says that the old ones are a
    // copy that can be deleted.
    let world = World::new();
    world.seed_old();
    let mount = unmounted(&world, world.old_data());
    start_ok(&world).unwrap();
    put(
        &world.new_data().join("profiles/User 1/collection.db"),
        b"new and empty",
    );
    mount();
    start_ok(&world).unwrap();
    assert_eq!(
        news(Os::Linux, &world.base, NEW_ID),
        Some(News::LeftAlone(world.roots()[0].clone()))
    );
}

/// The list names a used profile, and no collection is there: the disk of the profiles, or of the
/// only one, is away. The start says so and leaves everything for the next one.
#[test]
fn t23_used_profiles_without_any_collection_stop_the_start_until_they_are_back() {
    for part in ["profiles", "profiles/User 1"] {
        for new_exists in [false, true] {
            let world = World::new();
            world.seed_old();
            fs::remove_dir_all(world.old_data().join("profiles/Bob")).unwrap();
            let index = r#"{"lastUsed":"User 1","lastOpened":{"User 1":7}}"#;
            put(&world.old_data().join("profiles.json"), index.as_bytes());
            if new_exists {
                fs::create_dir(world.new_data()).unwrap();
            }
            let mount = unmounted(&world, world.old_data().join(part));
            for _ in 0..2 {
                let err = no_change(&world, || start_ok(&world)).unwrap_err();
                let details = err.details.unwrap();
                assert_eq!(details["reason"], reason::NO_CARDS, "{part}");
                let profiles = world.old_data().join("profiles");
                assert_eq!(details["path"], profiles.display().to_string());
                assert_eq!(details["olderPath"], world.old_data().display().to_string());
                assert_eq!(details["oldPath"], serde_json::Value::Null);
            }
            mount();
            let old = snapshot(world.tmp.path());
            migrated(&start_ok(&world).unwrap(), RootKind::Data);
            assert_moved(&world, &old);
        }
    }
}

/// What a cut-off deletion left behind is no profile, so it doesn't make a move complete.
#[test]
fn t23_a_deleted_profile_does_not_count_as_moved_cards() {
    let world = World::new();
    let old = world.old_data();
    put(
        &old.join("profiles.json"),
        br#"{"lastUsed":"Bob","lastOpened":{"Bob":7}}"#,
    );
    put(&old.join("profiles/.removed-1/collection.db"), b"left over");
    let err = no_change(&world, || start_ok(&world)).unwrap_err();
    assert_eq!(err.details.unwrap()["reason"], reason::NO_CARDS);
}

/// A profile whose collection is gone but has backups: the app offers them, so they have to come
/// along, listed or not, in their folder or on another disk.
#[test]
fn t23_a_profile_with_only_its_backups_is_moved() {
    const BACKUP: &str = "backup-2026-01-02-03.04.05.colpkg";
    for (index, linked) in [("{}", false), (r#"{"lastOpened":{"Ann":7}}"#, true)] {
        let world = World::new();
        let ann = world.old_data().join("profiles/Ann");
        put(&world.old_data().join("profiles.json"), index.as_bytes());
        put(&ann.join("collection.db"), b"");
        let backups = ann.join("backups");
        if linked && cfg!(unix) {
            let disk = world.tmp.path().join("disk");
            put(&disk.join(BACKUP), b"x");
            #[cfg(unix)]
            link(&disk, &backups);
        } else {
            put(&backups.join(BACKUP), b"x");
        }
        migrated(&start_ok(&world).unwrap(), RootKind::Data);
        let copy = world.new_data().join("profiles/Ann/backups").join(BACKUP);
        assert_eq!(fs::read(copy).unwrap(), b"x");
        // The user hears what is missing, and nobody calls the old folder a copy of the cards.
        match news(Os::Linux, &world.base, NEW_ID) {
            Some(News::Moved(moved)) => {
                assert_eq!(moved.not_found, ["Ann"]);
                assert!(moved.no_cards);
            }
            other => panic!("{other:?}"),
        }
    }
}

/// Neither a collection nor a backup of a used profile. An empty backup is none, and neither is one
/// that a cut-off deletion left behind.
#[test]
fn t23_a_used_profile_without_a_collection_and_backups_stops_the_start() {
    const BACKUP: &str = "backups/backup-2026-01-02-03.04.05.colpkg";
    let world = World::new();
    let profiles = world.old_data().join("profiles");
    let index = br#"{"lastOpened":{"Ann":7}}"#;
    put(&world.old_data().join("profiles.json"), index);
    put(&profiles.join("Ann/collection.db"), b"");
    put(&profiles.join("Ann").join(BACKUP), b"");
    put(&profiles.join(".removed-0").join(BACKUP), b"x");
    let err = no_change(&world, || start_ok(&world)).unwrap_err();
    assert_eq!(err.details.unwrap()["reason"], reason::NO_CARDS);
}

/// The first launch of the previous version was cut off right after SQLite made the file: nobody
/// ever had cards there.
#[test]
fn t23_a_profile_that_was_never_used_is_no_profile() {
    let world = World::new();
    put(&world.old_data().join("profiles/User 1/collection.db"), b"");
    put(
        &world.old_data().join("profiles/User 1/collection.lock"),
        b"1",
    );
    let report = no_change(&world, || start_ok(&world));
    assert_eq!(report.unwrap(), Report::default());
}

/// An old folder without a profile is nothing to move, whatever else is in it.
#[test]
fn t23_an_old_folder_without_a_profile_is_left_as_it_is() {
    let world = World::new();
    put(&world.old_data().join("localstorage/x"), b"prefs");
    put(
        &world.old_data().join("profiles/.directory"),
        b"a file manager's",
    );
    fs::create_dir(world.old_data().join("profiles/empty")).unwrap();
    let report = no_change(&world, || start_ok(&world));
    assert_eq!(report.unwrap(), Report::default());
}

/// The user deleted the old folder, as the dialog allows. A disk mounted on the new one is away:
/// the app must not start empty in the bare folder.
#[test]
fn t23_an_empty_new_folder_is_noticed_without_an_old_one() {
    let world = World::new();
    world.seed_old();
    start_ok(&world).unwrap();
    fs::remove_dir_all(world.old_data()).unwrap();
    let mount = unmounted(&world, world.new_data());
    let details = no_change(&world, || start_ok(&world))
        .unwrap_err()
        .details
        .unwrap();
    assert_eq!(details["reason"], reason::EMPTIED);
    assert_eq!(details["path"], world.new_data().display().to_string());
    assert_eq!(details["olderPath"], serde_json::Value::Null);
    mount();
    assert_eq!(start_ok(&world).unwrap(), Report::default());
}

/// A marker that says nothing of a collection (an earlier build could write one for an empty old
/// folder) proves no copy: nobody may say that the old folder can be deleted.
#[test]
fn t23_a_marker_without_a_collection_never_calls_the_old_folder_a_copy() {
    for collections in [serde_json::Value::Null, 0.into()] {
        let world = World::new();
        world.seed_old();
        put(
            &world.new_data().join("profiles/User 1/collection.db"),
            b"new",
        );
        let marker = serde_json::json!({
            "migratedAt": MOVED_AT, "told": false, "files": 0, "collections": collections,
        });
        put(
            &world.new_data().join(MARKER_FILE),
            marker.to_string().as_bytes(),
        );
        assert_eq!(
            news(Os::Linux, &world.base, NEW_ID),
            Some(News::LeftAlone(world.roots()[0].clone()))
        );
    }
}
