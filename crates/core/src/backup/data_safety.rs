//! PERF-BACKUP data-safety tests (gate G3 runs every `data_safety` test): a backup taken off the
//! collection lock is exactly the snapshot, never races another backup, refuses unsafe
//! snapshots, and (with the stale sweep) leaves nothing behind after a crash.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::mpsc;

use rusqlite::types::Value;

use super::job::{Hook, Stage};
use super::*;
use crate::collection::{Collection, CollectionBuilder};
use crate::error::AppErrorKind;
use crate::import_export::package::test_writer::TestDir;
use crate::import_export::{ImportAnkiPackageOptions, import_colpkg};
use crate::progress::CancellationToken;
use crate::time::FixedClock;

/// 2026-11-26 12:00:00 UTC.
const NOW: i64 = 1_795_694_400;

fn fixture() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../testkit/fixtures/parity/packages/latest.apkg")
}

fn open_at(path: &Path, clock: &Arc<FixedClock>) -> Collection {
    CollectionBuilder::new(path)
        .clock(clock.clone())
        .build()
        .unwrap()
}

/// A file collection with real content (the parity fixture) plus an extra deck.
fn seeded(dir: &TestDir, clock: &Arc<FixedClock>) -> Collection {
    let mut col = open_at(&dir.file("col.anki2"), clock);
    col.import_apkg(
        &fixture(),
        ImportAnkiPackageOptions::default(),
        &JobContext::none(),
    )
    .unwrap();
    col.add_deck("Seeded::Child").unwrap();
    col
}

fn count(col: &Collection, table: &str) -> i64 {
    col.storage
        .db()
        .query_row(&format!("SELECT count() FROM {table}"), [], |r| r.get(0))
        .unwrap()
}

/// Every row of the tables a backup carries, in a stable order.
fn dump(col: &Collection) -> Vec<(&'static str, Vec<Vec<Value>>)> {
    [
        "notes",
        "cards",
        "revlog",
        "decks",
        "notetypes",
        "fields",
        "templates",
        "deck_config",
        "config",
        "tags",
        "graves",
    ]
    .into_iter()
    .map(|table| {
        let mut stmt = col
            .storage
            .db()
            .prepare(&format!("SELECT * FROM {table} ORDER BY 1, 2, 3"))
            .unwrap();
        let width = stmt.column_count();
        let rows = stmt
            .query_map([], |r| (0..width).map(|i| r.get::<_, Value>(i)).collect())
            .unwrap()
            .collect::<rusqlite::Result<Vec<Vec<Value>>>>()
            .unwrap();
        (table, rows)
    })
    .collect()
}

/// Restores `backup` into a new collection of its own and opens it.
fn restore(dir: &TestDir, tag: &str, backup: &Path, clock: &Arc<FixedClock>) -> Collection {
    let target = dir.file(&format!("{tag}.anki2"));
    let media = dir.file(&format!("{tag}.media"));
    import_colpkg(
        backup,
        &target,
        &media,
        backup,
        TimestampSecs(0),
        &JobContext::none(),
    )
    .unwrap();
    open_at(&target, clock)
}

/// SQLite integrity passes and Check Database has nothing to repair.
fn assert_healthy(col: &mut Collection) {
    let out = col.check_database(&JobContext::none()).unwrap().output;
    assert!(out.integrity_ok, "{:?}", out.problems);
    assert!(
        out.problems.is_empty(),
        "unexpected repairs: {:?}",
        out.problems
    );
}

/// Names of the dot-file temporaries in `dir`.
fn temp_files(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|n| n.starts_with(".athena-"))
        .collect();
    names.sort();
    names
}

fn error_reason(err: &crate::error::AppError) -> Option<&str> {
    err.details.as_ref()?.get("reason")?.as_str()
}

// 1. Writes that land after the snapshot are not in the backup: it equals the state at
// `start_backup` row for row, restores, and the restored collection and the live one are clean.
#[test]
fn data_safety_backup_with_writes_in_flight_equals_the_snapshot_state() {
    let dir = TestDir::new();
    let clock = Arc::new(FixedClock::at_secs(NOW));
    let mut col = seeded(&dir, &clock);
    let notes_at_snapshot = count(&col, "notes");
    let decks_at_snapshot = count(&col, "decks");

    // Reference: the synchronous backup of the same state.
    let reference = col
        .maybe_backup(&dir.file("reference"), true)
        .unwrap()
        .unwrap();
    let job = col
        .start_backup(&dir.file("backups"), true)
        .unwrap()
        .expect("a forced backup starts");

    // The collection keeps changing while the job has not run yet, and while it runs.
    col.add_deck("Late::Deck").unwrap();
    let nt = col.get_notetype_by_name("Basic").unwrap().unwrap();
    let deck = col.current_deck_id().unwrap();
    let mut note = col.new_note(nt.id).unwrap();
    note.fields = vec!["late front".into(), "late back".into()];
    col.add_note(&mut note, deck).unwrap();
    let path = job.run(&JobContext::none()).unwrap();
    col.add_deck("Later::Deck").unwrap();

    let mut restored = restore(&dir, "job", &path, &clock);
    let from_reference = restore(&dir, "ref", &reference, &clock);
    assert_eq!(
        dump(&restored),
        dump(&from_reference),
        "snapshot-time state"
    );
    assert_eq!(count(&restored, "notes"), notes_at_snapshot);
    assert_eq!(count(&restored, "decks"), decks_at_snapshot);
    assert!(restored.get_deck_by_name("Late::Deck").unwrap().is_none());
    assert_healthy(&mut restored);

    // The live collection is untouched by all of it.
    assert!(col.get_deck_by_name("Late::Deck").unwrap().is_some());
    assert!(col.get_deck_by_name("Later::Deck").unwrap().is_some());
    assert_healthy(&mut col);
    assert!(
        temp_files(dir.path()).is_empty(),
        "{:?}",
        temp_files(dir.path())
    );
    assert!(temp_files(&dir.file("backups")).is_empty());
}

// 2. The job runs off the lock: with it parked in the middle of the run, the collection takes
// writes and answers queries, a second backup is refused, and the parked job still finishes.
// (No timing: the barrier proves the order. The 1 s budget is asserted by `perf_bench` at 200k.)
#[test]
fn data_safety_job_runs_without_the_collection() {
    let dir = TestDir::new();
    let clock = Arc::new(FixedClock::at_secs(NOW));
    let mut col = seeded(&dir, &clock);
    let folder = dir.file("backups");
    let job = col.start_backup(&folder, true).unwrap().unwrap();

    let (parked_tx, parked_rx) = mpsc::channel();
    let (go_tx, go_rx) = mpsc::channel::<()>();
    let handle = std::thread::Builder::new()
        .name("backup".into())
        .spawn(move || {
            job.run_hooked(&JobContext::none(), &mut |stage| {
                if stage == Stage::Snapshot {
                    parked_tx.send(()).unwrap();
                    go_rx.recv().unwrap();
                }
                Hook::Continue
            })
        })
        .unwrap();
    parked_rx.recv().unwrap();
    assert!(!handle.is_finished());

    // The collection is free: reads, writes and an undo all complete while the job is parked.
    assert!(col.get_deck_by_name("Seeded::Child").unwrap().is_some());
    col.add_deck("While::Parked").unwrap();
    assert!(col.get_deck_by_name("While::Parked").unwrap().is_some());
    col.undo().unwrap();
    assert!(col.get_deck_by_name("While::Parked").unwrap().is_none());
    assert!(
        col.start_backup(&folder, true).unwrap().is_none(),
        "a second backup into the same folder does not start"
    );
    assert!(!handle.is_finished());

    go_tx.send(()).unwrap();
    let path = handle.join().unwrap().unwrap();
    assert!(path.exists());
    // The guard is released: the next backup starts.
    assert!(col.start_backup(&folder, true).unwrap().is_some());
}

// 4. Names and retention are those of the synchronous backup, and the periodic path keeps
// Anki's thinning: the new file is kept, old ones are thinned, nothing newer is touched.
#[test]
fn data_safety_job_names_and_thins_like_the_synchronous_backup() {
    let dir = TestDir::new();
    let clock = Arc::new(FixedClock::at_secs(NOW));
    let mut col = seeded(&dir, &clock);
    let folder = dir.file("backups");
    let tight = BackupLimits {
        daily: 1,
        weekly: 0,
        monthly: 0,
        ..BackupLimits::default()
    };

    // Four old backups, one per day, written by the synchronous path itself.
    for days_ago in (1..=4).rev() {
        clock.set(TimestampSecs(NOW - days_ago * 86_400).as_millis());
        col.maybe_backup_with(&folder, true, BackupLimits::default())
            .unwrap()
            .unwrap();
    }
    clock.set(TimestampSecs(NOW).as_millis());
    assert_eq!(list_backups(&folder).unwrap().len(), 4);

    let first = col
        .start_backup_with(&folder, true, tight)
        .unwrap()
        .unwrap()
        .run(&JobContext::none())
        .unwrap();
    assert_eq!(first, folder.join("backup-2026-11-26-12.00.00.colpkg"));
    // Forced again in the same second: a new name, nothing overwritten.
    let second = col
        .start_backup_with(&folder, true, tight)
        .unwrap()
        .unwrap()
        .run(&JobContext::none())
        .unwrap();
    assert_eq!(second, folder.join("backup-2026-11-26-12.00.01.colpkg"));
    let kept: Vec<i64> = list_backups(&folder)
        .unwrap()
        .iter()
        .map(|b| b.created.0)
        .collect();
    // Today's two and yesterday's stay, the day before is the one daily slot; the two older are
    // thinned.
    assert_eq!(kept, [NOW + 1, NOW, NOW - 86_400, NOW - 2 * 86_400]);
    assert!(
        list_backups(&folder)
            .unwrap()
            .iter()
            .all(|b| b.size_bytes > 0)
    );

    // The due rules are the old ones: too soon / unchanged return None for both paths.
    assert!(col.start_backup(&folder, false).unwrap().is_none());
    clock.advance_secs(MINIMUM_BACKUP_INTERVAL_SECS + 5);
    assert!(
        col.start_backup(&folder, false).unwrap().is_none(),
        "unchanged"
    );
    col.add_deck("Changed").unwrap();
    let job = col.start_backup(&folder, false).unwrap().expect("due");
    drop(job);
}

// 5. Backups into one folder never race: a second start returns None, the guard is released on
// error or drop (and the snapshot goes with the job), concurrent synchronous backups from
// several collections give one valid file each, and reopening the collection does not bypass it.
#[test]
fn data_safety_concurrent_backups_cannot_race() {
    let dir = TestDir::new();
    let clock = Arc::new(FixedClock::at_secs(NOW));
    let mut col = seeded(&dir, &clock);
    let folder = dir.file("backups");

    let job = col.start_backup(&folder, true).unwrap().unwrap();
    assert!(col.start_backup(&folder, true).unwrap().is_none());
    assert!(!temp_files(dir.path()).is_empty(), "the snapshot exists");
    drop(job);
    assert!(
        temp_files(dir.path()).is_empty(),
        "dropping the job removes the snapshot"
    );

    // An error in the job releases the guard and leaves nothing behind.
    let token = CancellationToken::new();
    token.cancel();
    let cancelled = JobContext::new(token, |_| {});
    let job = col.start_backup(&folder, true).unwrap().unwrap();
    assert_eq!(
        job.run(&cancelled).unwrap_err().kind,
        AppErrorKind::Interrupted
    );
    assert!(temp_files(dir.path()).is_empty());
    assert!(temp_files(&folder).is_empty());
    assert!(
        list_backups(&folder).unwrap().is_empty(),
        "no partial backup"
    );

    // A reopened collection (same file) is held back by the same guard.
    let job = col.start_backup(&folder, true).unwrap().unwrap();
    col.close().unwrap();
    let mut reopened = open_at(&dir.file("col.anki2"), &clock);
    assert!(reopened.start_backup(&folder, true).unwrap().is_none());
    job.run(&JobContext::none()).unwrap();
    assert!(reopened.start_backup(&folder, true).unwrap().is_some());
    drop(reopened);

    // Four collections back up into one folder at once (same fixed second): four valid files.
    let shared = dir.file("shared");
    let handles: Vec<_> = (0..4)
        .map(|i| {
            let shared = shared.clone();
            let path = dir.file(&format!("many{i}.anki2"));
            let clock = clock.clone();
            std::thread::spawn(move || {
                let mut col = open_at(&path, &clock);
                col.add_deck(&format!("Deck {i}")).unwrap();
                col.maybe_backup(&shared, true).unwrap().unwrap()
            })
        })
        .collect();
    let mut paths: Vec<PathBuf> = handles.into_iter().map(|h| h.join().unwrap()).collect();
    paths.sort();
    paths.dedup();
    assert_eq!(paths.len(), 4, "every backup has its own name");
    assert_eq!(list_backups(&shared).unwrap().len(), 4);
    for path in &paths {
        crate::import_export::package::PackageReader::open(path).unwrap();
    }
    assert!(temp_files(&shared).is_empty());
}

// 6. No snapshot is taken in an unsafe state: inside a transaction (refused), with a checkpoint
// another connection keeps busy (Conflict; the synchronous call still backs up, live), and for
// an in-memory collection. Each failure releases the folder guard.
#[test]
fn data_safety_unsafe_snapshots_are_refused() {
    let dir = TestDir::new();
    let clock = Arc::new(FixedClock::at_secs(NOW));
    let mut col = seeded(&dir, &clock);
    let folder = dir.file("backups");

    col.storage.begin_trx().unwrap();
    let err = col.start_backup(&folder, true).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Conflict);
    assert_eq!(error_reason(&err), Some("transactionOpen"));
    col.storage.rollback_trx().unwrap();

    // A reader on an older WAL state keeps the TRUNCATE checkpoint from finishing.
    let reader = rusqlite::Connection::open(dir.file("col.anki2")).unwrap();
    reader.execute_batch("BEGIN").unwrap();
    let _: i64 = reader
        .query_row("SELECT count(*) FROM col", [], |r| r.get(0))
        .unwrap();
    col.add_deck("After::Reader").unwrap();
    let err = col.start_backup(&folder, true).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Conflict);
    assert_eq!(error_reason(&err), Some("checkpointBusy"));
    assert!(list_backups(&folder).unwrap().is_empty());
    assert!(temp_files(dir.path()).is_empty() && temp_files(&folder).is_empty());

    // The synchronous backup does not fail for it: it exports the live collection instead.
    let live = col.maybe_backup(&folder, true).unwrap().unwrap();
    let mut restored = restore(&dir, "live", &live, &clock);
    assert!(
        restored
            .get_deck_by_name("After::Reader")
            .unwrap()
            .is_some()
    );
    assert_healthy(&mut restored);

    // With the reader gone the guard was free all along and a snapshot works.
    reader.execute_batch("COMMIT").unwrap();
    assert!(col.start_backup(&folder, true).unwrap().is_some());

    let mut memory = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    let err = memory.start_backup(&dir.file("mem"), true).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    // ... while the synchronous call still backs an in-memory collection up.
    assert!(
        memory
            .maybe_backup(&dir.file("mem"), true)
            .unwrap()
            .is_some()
    );
}

/// Sets a file's modification time far in the past (what a crash an hour ago looks like).
fn make_stale(path: &Path) {
    std::fs::OpenOptions::new()
        .write(true)
        .open(path)
        .unwrap()
        .set_modified(std::time::UNIX_EPOCH)
        .unwrap();
}

// 3. A crash at each stage (snapshot, build, before publish, before thinning) leaves no partial
// `backup-*` file and deletes nothing. The next backup sweeps the old leftovers (and only those)
// and succeeds. A truncated file under a backup name is refused as the pre-restore backup.
#[test]
fn data_safety_crash_at_every_stage_leaves_no_partial_backup() {
    let clock = Arc::new(FixedClock::at_secs(NOW));
    // Thinning that would delete everything older than yesterday, so "nothing deleted" is visible.
    let ruthless = BackupLimits {
        daily: 0,
        weekly: 0,
        monthly: 0,
        ..BackupLimits::default()
    };
    for stage in [
        Stage::Snapshot,
        Stage::Built,
        Stage::BeforePublish,
        Stage::BeforeThin,
    ] {
        let dir = TestDir::new();
        let mut col = seeded(&dir, &clock);
        let folder = dir.file("backups");
        clock.set(TimestampSecs(NOW - 3 * 86_400).as_millis());
        let old = col.maybe_backup(&folder, true).unwrap().unwrap();
        clock.set(TimestampSecs(NOW).as_millis());

        let job = col
            .start_backup_with(&folder, true, ruthless)
            .unwrap()
            .unwrap();
        let err = job
            .run_hooked(&JobContext::none(), &mut |at| {
                if at == stage {
                    Hook::Crash
                } else {
                    Hook::Continue
                }
            })
            .unwrap_err();
        assert_eq!(err.kind, AppErrorKind::Interrupted, "{stage:?}");

        // The temporaries a killed process leaves behind are there (and only dot-files).
        let leftovers = [temp_files(dir.path()), temp_files(&folder)].concat();
        assert_eq!(leftovers.len(), 1, "{stage:?}: {leftovers:?}");
        // Every `backup-*` file is whole, and the old one is still there until thinning ran.
        let listed = list_backups(&folder).unwrap();
        for backup in &listed {
            crate::import_export::package::PackageReader::open(Path::new(&backup.path)).unwrap();
        }
        let expect = if stage == Stage::BeforeThin { 2 } else { 1 };
        assert_eq!(listed.len(), expect, "{stage:?}");
        assert!(old.exists(), "{stage:?}: nothing was deleted");

        // Leftovers younger than an hour are not touched by the next backup ...
        let young = folder.join(".athena-backup-build-young.colpkg");
        std::fs::write(&young, b"in flight elsewhere").unwrap();
        clock.advance_secs(120);
        col.maybe_backup_with(&folder, true, ruthless)
            .unwrap()
            .unwrap();
        assert!(young.exists(), "{stage:?}: a young temp file is kept");
        assert_eq!(
            [temp_files(dir.path()), temp_files(&folder)].concat().len(),
            2,
            "{stage:?}: the young file and the crash leftover (also young here)"
        );
        // ... but ones older than that are swept, from both folders, with their siblings.
        for scanned in [dir.path().to_path_buf(), folder.clone()] {
            for name in temp_files(&scanned) {
                make_stale(&scanned.join(name));
            }
        }
        clock.advance_secs(60);
        let healed = col
            .maybe_backup_with(&folder, true, ruthless)
            .unwrap()
            .unwrap();
        assert!(healed.exists());
        assert!(temp_files(dir.path()).is_empty(), "{stage:?}");
        assert!(temp_files(&folder).is_empty(), "{stage:?}");
        assert!(!old.exists(), "{stage:?}: thinning works again");
        let mut restored = restore(&dir, "healed", &healed, &clock);
        assert_healthy(&mut restored);
    }

    // A truncated file under a backup name opens as nothing and is refused as the safety copy.
    let dir = TestDir::new();
    let mut col = seeded(&dir, &clock);
    let folder = dir.file("backups");
    let good = col.maybe_backup(&folder, true).unwrap().unwrap();
    let bytes = std::fs::read(&good).unwrap();
    let truncated = folder.join("backup-2026-11-26-13.00.00.colpkg");
    std::fs::write(&truncated, &bytes[..bytes.len() / 2]).unwrap();
    col.close().unwrap();
    let target = dir.file("col.anki2");
    let err = import_colpkg(
        &good,
        &target,
        &dir.file("col.media"),
        &truncated,
        TimestampSecs(0),
        &JobContext::none(),
    )
    .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Conflict);
    assert_eq!(error_reason(&err), Some("noVerifiedBackup"));
    // The refusal left the collection as it was.
    let mut col = open_at(&target, &clock);
    assert_healthy(&mut col);
}

// STORAGE-FD-LOCKS: the snapshot is read through SQLite, never through a second descriptor on
// the live file. Closing any descriptor drops every POSIX lock the process holds on the file, and
// in WAL mode SQLite never re-takes its SHARED lock, so another process could then checkpoint
// and delete the `-wal`/`-shm` under the open collection.
#[cfg(target_os = "linux")]
#[test]
fn data_safety_a_backup_keeps_sqlites_lock_on_the_collection_file() {
    use crate::storage::lock_observer::posix_locks_held_here;
    let dir = TestDir::new();
    let clock = Arc::new(FixedClock::at_secs(NOW));
    let path = dir.file("col.anki2");
    let mut col = open_at(&path, &clock);
    col.add_deck("Locked").unwrap();
    let held = posix_locks_held_here(&path);
    assert!(
        held >= 1,
        "SQLite holds no lock on the collection file here"
    );

    let job = col
        .start_backup(&dir.file("backups"), true)
        .unwrap()
        .unwrap();
    assert_eq!(
        posix_locks_held_here(&path),
        held,
        "taking the snapshot dropped SQLite's locks on the collection file"
    );
    let backup = job.run(&JobContext::none()).unwrap();
    assert!(temp_files(path.parent().unwrap()).is_empty());
    let mut restored = restore(&dir, "locked", &backup, &clock);
    assert!(restored.get_deck_by_name("Locked").unwrap().is_some());
    assert_healthy(&mut restored);
}
