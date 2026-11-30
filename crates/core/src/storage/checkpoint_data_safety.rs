//! PERF-CHECKPOINT tests: commits never checkpoint, the background PASSIVE checkpointer keeps the
//! WAL small, and neither costs a commit, a reader or a backup anything (audit §2.3).
//!
//! No test sleeps: the trigger rules run on synthetic `Instant`s, passes are driven through
//! `run_once` / `poll_once`, and the one real-thread test waits on a channel.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::time::{Duration, Instant, SystemTime};

use super::checkpointer::{
    Checkpointer, JOURNAL_SIZE_LIMIT_BYTES, NoCheckpointer, Policy, Trigger,
    WAL_AUTOCHECKPOINT_PAGES, WalSig, poll_once, poll_once_with, run_once, wal_signature,
};
use crate::collection::{Collection, CollectionBuilder};
use crate::time::FixedClock;

const NOW: i64 = 1_710_084_600;
/// One WAL frame with the default 4 KiB page.
const FRAME: u64 = 4096 + 24;

/// A unique, self-deleting directory under the system temp dir.
struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        static COUNTER: AtomicU32 = AtomicU32::new(0);
        let n = COUNTER.fetch_add(1, Ordering::SeqCst);
        let dir =
            std::env::temp_dir().join(format!("athena-ckpt-{tag}-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn path(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn open(path: &Path) -> Collection {
    CollectionBuilder::new(path)
        .clock(Arc::new(FixedClock::at_secs(NOW)))
        .build()
        .unwrap()
}

fn len(path: &Path) -> u64 {
    std::fs::metadata(path).map_or(0, |m| m.len())
}

fn wal(db: &Path) -> PathBuf {
    let mut name = db.as_os_str().to_os_string();
    name.push("-wal");
    PathBuf::from(name)
}

fn pragma(col: &Collection, sql: &str) -> i64 {
    col.storage.db().query_row(sql, [], |r| r.get(0)).unwrap()
}

/// One committed write of about 3 KB (a scratch row), through the same `in_trx` the ops use.
fn scratch_commit(col: &Collection) {
    col.storage
        .in_trx(|s| {
            s.db()
                .execute("INSERT INTO scratch (x) VALUES (zeroblob(3000))", [])?;
            Ok(())
        })
        .unwrap();
}

fn make_scratch(col: &Collection) {
    col.storage
        .db()
        .execute_batch("CREATE TABLE scratch (x blob)")
        .unwrap();
}

/// Commits until the WAL file holds at least `bytes` (bounded, so a regression fails, not hangs).
fn grow_wal_to(col: &Collection, db: &Path, bytes: u64) {
    for _ in 0..20_000 {
        if len(&wal(db)) >= bytes {
            return;
        }
        scratch_commit(col);
    }
    panic!("the WAL never reached {bytes} bytes");
}

fn tick(base: Instant, secs_x10: u64) -> Instant {
    base + Duration::from_millis(secs_x10 * 100)
}

fn sig(len: u64, modified_secs: u64) -> Option<WalSig> {
    Some(WalSig {
        len,
        modified: Some(SystemTime::UNIX_EPOCH + Duration::from_secs(modified_secs)),
    })
}

// 1. PERF-CHECKPOINT: a commit never checkpoints (audit §2.3: the default 1000-page autocheckpoint
// ran inside an answer's COMMIT, 56-67 ms every ~65 answers). With the thread off, the main file
// stays exactly as it was while the WAL grows far past 1000 pages.
#[test]
fn commits_never_checkpoint_even_past_a_thousand_pages() {
    let dir = TempDir::new("never");
    let path = dir.path("collection.db");
    let _off = NoCheckpointer::new();
    let col = open(&path);
    assert!(col.storage.checkpointer.is_none());
    make_scratch(&col);
    let main_before = len(&path);
    grow_wal_to(&col, &path, 1_500 * FRAME);
    assert_eq!(
        len(&path),
        main_before,
        "a commit wrote into the main file, so it checkpointed"
    );
    col.close(false).unwrap();
}

// 2. The session pragmas: a backstop far above the checkpointer's reach, and a size limit so a
// grown WAL file shrinks once a checkpoint has caught up.
#[test]
fn file_connection_sets_the_checkpoint_pragmas() {
    let dir = TempDir::new("pragmas");
    let col = open(&dir.path("collection.db"));
    assert_eq!(WAL_AUTOCHECKPOINT_PAGES, 10_000);
    assert_eq!(JOURNAL_SIZE_LIMIT_BYTES, 4 * 1024 * 1024);
    assert_eq!(pragma(&col, "PRAGMA wal_autocheckpoint"), 10_000);
    assert_eq!(pragma(&col, "PRAGMA journal_size_limit"), 4 * 1024 * 1024);
    col.close(false).unwrap();
}

// 3. One pass moves every committed page into the main file without a lock the writer notices,
// and the next commit trims the grown WAL file back to the size limit.
#[test]
fn run_once_flushes_the_wal_and_the_next_commit_trims_the_file() {
    let dir = TempDir::new("flush");
    let path = dir.path("collection.db");
    let _off = NoCheckpointer::new();
    let col = open(&path);
    make_scratch(&col);
    let main_before = len(&path);
    let limit = u64::try_from(JOURNAL_SIZE_LIMIT_BYTES).unwrap();
    grow_wal_to(&col, &path, limit + 2_000 * FRAME);
    let pass = run_once(&path).unwrap();
    assert!(pass.complete(), "{pass:?}");
    assert!(pass.log > 1_000, "{pass:?}");
    assert!(len(&path) > main_before, "the pages reached the main file");
    scratch_commit(&col);
    assert!(
        len(&wal(&path)) <= limit,
        "the WAL file kept {} bytes after the reset",
        len(&wal(&path))
    );
    col.close(false).unwrap();
}

// 4. The trigger rules, on synthetic time.
#[test]
fn trigger_ignores_a_missing_or_empty_wal() {
    let t0 = Instant::now();
    let mut trigger = Trigger::new(Policy::default(), t0);
    assert!(!trigger.decide(None, t0));
    assert!(!trigger.decide(sig(0, 1), tick(t0, 100)));
    assert!(!trigger.decide(sig(0, 1), tick(t0, 900)));
}

#[test]
fn trigger_fires_at_once_when_the_wal_outgrows_a_reset_file() {
    let t0 = Instant::now();
    let policy = Policy::default();
    let mut trigger = Trigger::new(policy, t0);
    assert!(
        !trigger.decide(sig(policy.size_bytes, 1), t0),
        "at the limit is not past it"
    );
    assert!(trigger.decide(sig(policy.size_bytes + 1, 2), t0));
}

#[test]
fn trigger_fires_after_two_idle_seconds_and_a_change_restarts_the_wait() {
    let t0 = Instant::now();
    let mut trigger = Trigger::new(Policy::default(), t0);
    assert!(!trigger.decide(sig(8_000, 1), t0));
    assert!(!trigger.decide(sig(8_000, 1), tick(t0, 19)));
    // A new commit (same length, new mtime: the WAL is reused in place) restarts the wait.
    assert!(!trigger.decide(sig(8_000, 2), tick(t0, 20)));
    assert!(!trigger.decide(sig(8_000, 2), tick(t0, 39)));
    assert!(trigger.decide(sig(8_000, 2), tick(t0, 40)));
}

#[test]
fn trigger_does_not_repeat_on_an_unchanged_wal() {
    let t0 = Instant::now();
    let mut trigger = Trigger::new(Policy::default(), t0);
    assert!(!trigger.decide(sig(8_000, 1), t0));
    assert!(trigger.decide(sig(8_000, 1), tick(t0, 20)));
    trigger.record(sig(8_000, 1), true, tick(t0, 20));
    for secs in [21, 30, 100, 10_000] {
        assert!(!trigger.decide(sig(8_000, 1), tick(t0, secs)), "{secs}");
    }
    // The next commit makes it dirty again, and it waits for idle again.
    assert!(!trigger.decide(sig(8_000, 5), tick(t0, 10_001)));
    assert!(trigger.decide(sig(8_000, 5), tick(t0, 10_021)));
}

#[test]
fn trigger_retries_an_incomplete_pass_only_after_the_pause() {
    let t0 = Instant::now();
    let policy = Policy::default();
    let mut trigger = Trigger::new(policy, t0);
    let big = policy.size_bytes + 10;
    assert!(trigger.decide(sig(big, 1), t0));
    // A pinned reader held part of the log back: not complete, so try again, but not at once.
    trigger.record(sig(big, 1), false, t0);
    assert!(!trigger.decide(sig(big, 1), tick(t0, 5)));
    assert!(!trigger.decide(sig(big, 1), tick(t0, 19)));
    assert!(trigger.decide(sig(big, 1), tick(t0, 20)));
}

#[test]
fn poll_once_reads_the_real_wal_and_runs_a_pass_only_when_the_trigger_fires() {
    let dir = TempDir::new("poll");
    let path = dir.path("collection.db");
    let _off = NoCheckpointer::new();
    let col = open(&path);
    make_scratch(&col);
    scratch_commit(&col);
    assert!(wal_signature(&path).is_some_and(|s| s.len > 0));
    let t0 = Instant::now();
    let mut trigger = Trigger::new(Policy::default(), t0);
    assert!(poll_once(&path, &mut trigger, t0).is_none(), "not idle yet");
    let pass = poll_once(&path, &mut trigger, tick(t0, 20))
        .unwrap()
        .unwrap();
    assert!(pass.complete(), "{pass:?}");
    assert!(
        poll_once(&path, &mut trigger, tick(t0, 600)).is_none(),
        "an unchanged WAL is left alone"
    );
    scratch_commit(&col);
    assert!(poll_once(&path, &mut trigger, tick(t0, 601)).is_none());
    assert!(poll_once(&path, &mut trigger, tick(t0, 622)).is_some());
    col.close(false).unwrap();
}

// 5. A pass racing real writes, undo and a reopen loses nothing and corrupts nothing.
#[test]
fn concurrent_passes_keep_every_commit_and_the_file_intact() {
    let dir = TempDir::new("stress");
    let path = dir.path("collection.db");
    let _off = NoCheckpointer::new();
    let mut col = open(&path);
    let stop = AtomicBool::new(false);
    let failures = std::thread::scope(|scope| {
        let passes = scope.spawn(|| {
            let mut failures = Vec::new();
            let mut done = 0_u32;
            while !stop.load(Ordering::Relaxed) {
                match run_once(&path) {
                    Ok(_) => done += 1,
                    Err(err) => failures.push(err.to_string()),
                }
                std::thread::yield_now();
            }
            (failures, done)
        });
        for i in 0..150 {
            col.add_deck(&format!("Stress::{i}")).unwrap();
            if i % 25 == 24 {
                col.undo().unwrap();
            }
        }
        stop.store(true, Ordering::Relaxed);
        passes.join().unwrap()
    });
    assert!(failures.0.is_empty(), "{:?}", failures.0);
    // 150 decks added and 6 of them undone: well over a hundred remain.
    let decks = pragma(&col, "SELECT count(*) FROM decks");
    assert!(decks > 100, "{decks}");
    let integrity: String = col
        .storage
        .db()
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .unwrap();
    assert_eq!(integrity, "ok");
    col.undo().unwrap(); // undo still works after the passes
    let decks = pragma(&col, "SELECT count(*) FROM decks");
    col.close(false).unwrap();

    let col = open(&path);
    assert_eq!(pragma(&col, "SELECT count(*) FROM decks"), decks);
    let integrity: String = col
        .storage
        .db()
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .unwrap();
    assert_eq!(integrity, "ok");
    col.close(false).unwrap();
}

// 6. A reader that pins an old WAL state holds part of the log back, but the pass neither blocks
// nor fails, and commits keep working; once the reader is gone the next pass finishes the job.
#[test]
fn a_pinning_reader_does_not_block_the_pass_or_the_writer() {
    let dir = TempDir::new("pinned");
    let path = dir.path("collection.db");
    let _off = NoCheckpointer::new();
    let col = open(&path);
    make_scratch(&col);
    scratch_commit(&col);
    let reader = rusqlite::Connection::open(&path).unwrap();
    reader.execute_batch("BEGIN").unwrap();
    let _: i64 = reader
        .query_row("SELECT count(*) FROM scratch", [], |r| r.get(0))
        .unwrap();
    for _ in 0..60 {
        scratch_commit(&col);
    }
    let started = Instant::now();
    let pass = run_once(&path).unwrap();
    assert!(
        started.elapsed() < Duration::from_secs(2),
        "a pass must not wait for the reader"
    );
    assert_eq!(pass.busy, 0, "{pass:?}");
    assert!(!pass.complete(), "the reader pins the tail: {pass:?}");
    scratch_commit(&col);
    reader.execute_batch("COMMIT").unwrap();
    let pass = run_once(&path).unwrap();
    assert!(pass.complete(), "{pass:?}");
    col.close(false).unwrap();
}

// 7. After a pass has caught up, the backup's TRUNCATE finds nothing in its way: it succeeds on
// the first attempt with no busy timeout at all.
#[test]
fn backup_truncate_succeeds_on_the_first_attempt_after_a_pass() {
    let dir = TempDir::new("truncate");
    let path = dir.path("collection.db");
    let _off = NoCheckpointer::new();
    let col = open(&path);
    make_scratch(&col);
    for _ in 0..200 {
        scratch_commit(&col);
    }
    assert!(run_once(&path).unwrap().complete());
    col.storage
        .db()
        .busy_timeout(Duration::from_millis(0))
        .unwrap();
    let busy: i64 = col
        .storage
        .db()
        .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| r.get(0))
        .unwrap();
    assert_eq!(busy, 0);
    assert_eq!(len(&wal(&path)), 0);
    scratch_commit(&col);
    col.storage.checkpoint_truncate().unwrap();
    col.close(false).unwrap();
}

// 8. Lifecycle: the thread exists for a file collection only, and `close` and `drop` both join it
// before the file is closed or deleted (Windows refuses to delete a file with an open handle).
#[test]
fn a_file_collection_runs_a_checkpointer_and_close_joins_it() {
    let dir = TempDir::new("close");
    let path = dir.path("collection.db");
    let col = open(&path);
    let checkpointer = col.storage.checkpointer.as_ref().unwrap();
    assert!(checkpointer.is_running());
    let weak = checkpointer.weak();
    col.close(false).unwrap();
    assert!(weak.upgrade().is_none(), "the thread still holds its state");
    assert!(
        !wal(&path).exists() || len(&wal(&path)) == 0,
        "close left WAL content"
    );
    std::fs::remove_dir_all(&dir.0).unwrap();
}

#[test]
fn dropping_a_collection_joins_the_checkpointer_and_frees_the_files() {
    let dir = TempDir::new("drop");
    let path = dir.path("collection.db");
    let mut col = open(&path);
    col.add_deck("Kept").unwrap();
    let weak = col.storage.checkpointer.as_ref().unwrap().weak();
    drop(col);
    assert!(weak.upgrade().is_none());
    // The sync full-swap closes and reopens the same path: nothing may still hold it.
    let col = open(&path);
    assert!(col.get_deck_by_name("Kept").unwrap().is_some());
    let weak = col.storage.checkpointer.as_ref().unwrap().weak();
    col.close(false).unwrap();
    assert!(weak.upgrade().is_none());
    std::fs::remove_dir_all(&dir.0).unwrap();
}

#[test]
fn an_in_memory_collection_has_no_checkpointer() {
    let col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    assert!(col.storage.checkpointer.is_none());
}

#[test]
fn the_thread_runs_a_pass_by_itself_and_stop_is_idempotent() {
    let dir = TempDir::new("thread");
    let path = dir.path("collection.db");
    let _off = NoCheckpointer::new();
    let col = open(&path);
    make_scratch(&col);
    for _ in 0..50 {
        scratch_commit(&col);
    }
    let main_before = len(&path);
    let fast = Policy {
        poll: Duration::from_millis(1),
        idle: Duration::from_millis(1),
        retry_pause: Duration::from_millis(1),
        ..Policy::default()
    };
    let (tx, rx) = std::sync::mpsc::channel();
    let mut checkpointer = Checkpointer::spawn_observed(path.clone(), fast, tx).unwrap();
    let pass = rx.recv_timeout(Duration::from_secs(30)).unwrap();
    assert!(pass.complete(), "{pass:?}");
    assert!(
        len(&path) > main_before,
        "the pass moved pages to the main file"
    );
    checkpointer.stop();
    assert!(!checkpointer.is_running());
    checkpointer.stop();
    col.close(false).unwrap();
}

// 9. A pass opens its own connection and closes it for good: `close` reports unfinalized
// statements, so many passes in a row must all succeed, and the files must stay deletable.
#[test]
fn passes_leak_neither_statements_nor_handles() {
    let dir = TempDir::new("leak");
    let path = dir.path("collection.db");
    let _off = NoCheckpointer::new();
    let col = open(&path);
    make_scratch(&col);
    for i in 0..300 {
        if i % 3 == 0 {
            scratch_commit(&col);
        }
        run_once(&path).unwrap();
    }
    col.close(false).unwrap();
    std::fs::remove_dir_all(&dir.0).unwrap();
}

// ---- Review round 1: a backup pauses the checkpointer instead of losing to its pass. ----------

/// A checkpointer that never acts by itself (an hour between polls), for tests that drive it.
fn idle_checkpointer(path: &Path) -> Checkpointer {
    let policy = Policy {
        poll: Duration::from_secs(3_600),
        ..Policy::default()
    };
    let (tx, _rx) = std::sync::mpsc::channel();
    Checkpointer::spawn_observed(path.to_path_buf(), policy, tx).unwrap()
}

// R1(a): the pause reaches a statement that is running on the pass's connection, interrupts it,
// and waits for the pass to end, so the backup that follows finds the checkpoint lock free. The
// "pass" is an endless query: only an interrupt ends it (a safety deadline stops it otherwise,
// and the test then fails).
#[test]
fn pause_interrupts_an_in_flight_pass_and_waits_for_it_to_end() {
    let dir = TempDir::new("pause-interrupt");
    let path = dir.path("collection.db");
    let _off = NoCheckpointer::new();
    let col = open(&path);
    let checkpointer = idle_checkpointer(&path);
    let (started_tx, started_rx) = std::sync::mpsc::channel();
    let gave_up = AtomicBool::new(false);
    let (done_tx, done_rx) = std::sync::mpsc::channel::<()>();
    let done_rx = std::sync::Mutex::new(done_rx);
    std::thread::scope(|scope| {
        let pass = scope.spawn(|| {
            let conn = rusqlite::Connection::open(&path).unwrap();
            let guard = checkpointer
                .register_pass(conn.get_interrupt_handle())
                .unwrap();
            // The safety net: if the pause never interrupts, this ends the statement after 20 s.
            let watchdog = conn.get_interrupt_handle();
            let (gave_up, done_rx) = (&gave_up, &done_rx);
            scope.spawn(move || {
                if done_rx
                    .lock()
                    .unwrap()
                    .recv_timeout(Duration::from_secs(20))
                    .is_err()
                {
                    gave_up.store(true, Ordering::SeqCst);
                    watchdog.interrupt();
                }
            });
            started_tx.send(()).unwrap();
            let outcome: rusqlite::Result<i64> = conn.query_row(
                "WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) \
                 SELECT count(*) FROM c",
                [],
                |r| r.get(0),
            );
            let _ = done_tx.send(());
            drop(guard);
            outcome.is_err()
        });
        started_rx.recv().unwrap();
        let started = Instant::now();
        let pause = checkpointer.pause();
        assert!(
            started.elapsed() < Duration::from_millis(1_800),
            "the pause did not interrupt the pass"
        );
        assert!(checkpointer.is_paused());
        assert!(
            pass.join().unwrap(),
            "the endless statement was interrupted"
        );
        drop(pause);
    });
    assert!(!gave_up.load(Ordering::SeqCst));
    assert!(!checkpointer.is_paused());
    col.close(false).unwrap();
}

// R1(a): with the real thread and a real pass in flight, a backup's TRUNCATE needs one attempt.
#[test]
fn a_backup_during_a_real_pass_needs_one_truncate_attempt() {
    let dir = TempDir::new("pause-real");
    let path = dir.path("collection.db");
    let col = open(&path);
    make_scratch(&col);
    let (tx, rx) = std::sync::mpsc::channel();
    col.storage.checkpointer.as_ref().unwrap().on_pass_start(tx);
    let limit = u64::try_from(JOURNAL_SIZE_LIMIT_BYTES).unwrap();
    grow_wal_to(&col, &path, limit + 3_000 * FRAME);
    rx.recv_timeout(Duration::from_secs(30)).unwrap();
    assert_eq!(col.storage.checkpoint_truncate_counted().unwrap(), 1);
    assert_eq!(len(&wal(&path)), 0);
    col.close(false).unwrap();
}

// R1: a paused checkpointer runs no pass; pauses nest; the last drop resumes it.
#[test]
fn a_paused_checkpointer_runs_no_pass_and_pauses_nest() {
    let dir = TempDir::new("pause-skip");
    let path = dir.path("collection.db");
    let _off = NoCheckpointer::new();
    let col = open(&path);
    make_scratch(&col);
    scratch_commit(&col);
    let checkpointer = idle_checkpointer(&path);
    let t0 = Instant::now();
    let mut trigger = Trigger::new(Policy::default(), t0);
    let shared = Some(checkpointer.shared());
    // The trigger sees the WAL at t0 (not idle yet), then the pauses start.
    assert!(poll_once_with(&path, &mut trigger, t0, shared).is_none());
    let first = checkpointer.pause();
    let second = checkpointer.pause();
    assert!(checkpointer.is_paused());
    assert!(
        poll_once_with(&path, &mut trigger, tick(t0, 20), shared).is_none(),
        "paused: no pass even when the trigger would fire"
    );
    drop(first);
    assert!(checkpointer.is_paused(), "one pause is still held");
    drop(second);
    assert!(!checkpointer.is_paused());
    assert!(
        poll_once_with(&path, &mut trigger, tick(t0, 21), shared).is_some(),
        "resumed: the pass the trigger wanted runs"
    );
    col.close(false).unwrap();
}

// R1(b): every way a backup's checkpoint can end, the checkpointer is resumed.
#[test]
fn the_checkpointer_resumes_after_every_backup_outcome() {
    let dir = TempDir::new("pause-resume");
    let path = dir.path("collection.db");
    let mut col = open(&path);
    col.add_deck("One").unwrap();
    let paused = |col: &Collection| col.storage.checkpointer.as_ref().unwrap().is_paused();

    // Success.
    col.storage.checkpoint_truncate().unwrap();
    assert!(!paused(&col));
    // Refused inside a transaction.
    col.storage.begin_trx().unwrap();
    assert!(col.storage.checkpoint_truncate().is_err());
    col.storage.rollback_trx().unwrap();
    assert!(!paused(&col));
    // Busy: a reader pins the WAL (bounded retries, then Conflict).
    let reader = rusqlite::Connection::open(&path).unwrap();
    reader.execute_batch("BEGIN").unwrap();
    let _: i64 = reader
        .query_row("SELECT count(*) FROM col", [], |r| r.get(0))
        .unwrap();
    col.add_deck("Two").unwrap();
    assert!(col.storage.checkpoint_truncate().is_err());
    assert!(!paused(&col));
    reader.execute_batch("COMMIT").unwrap();
    col.storage.checkpoint_truncate().unwrap();
    assert!(!paused(&col));
    col.close(false).unwrap();
}

// R1(c): pausing, stopping, closing and dropping in any order cannot deadlock (the guard owns
// its state, a stop wins over a pause, a pause only waits a bounded time).
#[test]
fn pause_stop_close_and_drop_cannot_deadlock() {
    let dir = TempDir::new("pause-close");
    let path = dir.path("collection.db");

    let col = open(&path);
    let pause = col.storage.checkpointer.as_ref().unwrap().pause();
    col.close(false).unwrap();
    drop(pause);

    let col = open(&path);
    let pause = col.storage.checkpointer.as_ref().unwrap().pause();
    drop(col);
    drop(pause);

    let mut checkpointer = idle_checkpointer(&path);
    let pause = checkpointer.pause();
    checkpointer.stop();
    assert!(!checkpointer.is_running());
    let again = checkpointer.pause();
    drop(pause);
    drop(again);
    std::fs::remove_dir_all(&dir.0).unwrap();
}

// ---- Review round 2: a backup lets a running pass finish; it interrupts only after a bound. -----
// (The round-1 tests above are unchanged. `pause()` stays round 1's interrupt-at-once; the backup
// goes through `pause_for_backup`.)

use super::checkpointer::{FINISH_WAIT, wal_frames};

/// An "endless" pass: registers on `checkpointer` and runs a query only an interrupt can end (a
/// safety deadline interrupts it after 20 s, and `gave_up` records that). Sends on `started` when
/// the pass is registered. Returns whether the statement was interrupted.
fn run_endless_pass(
    checkpointer: &Checkpointer,
    path: &Path,
    started: &std::sync::mpsc::Sender<()>,
    gave_up: &AtomicBool,
) -> bool {
    let conn = rusqlite::Connection::open(path).unwrap();
    let guard = checkpointer
        .register_pass(conn.get_interrupt_handle())
        .unwrap();
    let watchdog = conn.get_interrupt_handle();
    let (done_tx, done_rx) = std::sync::mpsc::channel::<()>();
    std::thread::scope(|scope| {
        scope.spawn(move || {
            if done_rx.recv_timeout(Duration::from_secs(20)).is_err() {
                gave_up.store(true, Ordering::SeqCst);
                watchdog.interrupt();
            }
        });
        started.send(()).unwrap();
        let outcome: rusqlite::Result<i64> = conn.query_row(
            "WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) \
             SELECT count(*) FROM c",
            [],
            |r| r.get(0),
        );
        let _ = done_tx.send(());
        drop(guard);
        outcome.is_err()
    })
}

// R2(1): a pass that is running is not interrupted: the backup's pause waits for it. The "pass" is
// registered by hand and idle (no statement), so any interrupt would be counted but could not
// end it; the pause returns only when the pass ends by itself.
#[test]
fn a_backup_waits_for_a_running_pass_and_never_interrupts_it() {
    let dir = TempDir::new("finish-wait");
    let path = dir.path("collection.db");
    let _off = NoCheckpointer::new();
    let col = open(&path);
    let checkpointer = idle_checkpointer(&path);
    let shared = checkpointer.shared_arc();
    let (waiting_tx, waiting_rx) = std::sync::mpsc::channel();
    shared.on_pause_waiting(waiting_tx);
    let conn = rusqlite::Connection::open(&path).unwrap();
    std::thread::scope(|scope| {
        // Inside the scope, so a failed assertion drops it before the scope waits for the pause.
        let guard = checkpointer
            .register_pass(conn.get_interrupt_handle())
            .unwrap();
        let pause = scope.spawn(|| checkpointer.pause_for_backup(FINISH_WAIT));
        waiting_rx.recv_timeout(Duration::from_secs(30)).unwrap();
        assert_eq!(
            shared.interrupts_sent(),
            0,
            "the backup interrupted a pass that had time to finish"
        );
        drop(guard);
        let pause = pause.join().unwrap();
        assert_eq!(shared.interrupts_sent(), 0);
        let report = pause.report();
        assert!(
            report.pass_was_running && !report.deadline_hit,
            "{report:?}"
        );
        assert!(checkpointer.is_paused());
        drop(pause);
    });
    assert!(!checkpointer.is_paused());
    drop(conn);
    col.close(false).unwrap();
}

// R2(2): the real thread's pass, held just after it registers, is waited for by the backup and
// completes: the observer gets a complete `Pass`, the backup's TRUNCATE needs one attempt, and
// the WAL is empty afterwards.
#[test]
fn a_held_real_pass_completes_when_the_backup_pauses() {
    let dir = TempDir::new("finish-real");
    let path = dir.path("collection.db");
    let off = NoCheckpointer::new();
    let mut col = open(&path);
    drop(off);
    make_scratch(&col);
    let (observed_tx, observed_rx) = std::sync::mpsc::channel();
    // Only the size trigger can fire (no idle trigger inside this test's time).
    let policy = Policy {
        idle: Duration::from_secs(3_600),
        ..Policy::default()
    };
    let absolute = std::path::absolute(&path).unwrap();
    col.storage.checkpointer = Checkpointer::spawn_observed(absolute, policy, observed_tx);
    let checkpointer = col.storage.checkpointer.as_ref().unwrap();
    let shared = checkpointer.shared_arc();
    let (start_tx, start_rx) = std::sync::mpsc::channel();
    checkpointer.on_pass_start(start_tx);
    let (waiting_tx, waiting_rx) = std::sync::mpsc::channel();
    shared.on_pause_waiting(waiting_tx);
    let gate = shared.hold_next_pass();
    let limit = u64::try_from(JOURNAL_SIZE_LIMIT_BYTES).unwrap();
    grow_wal_to(&col, &path, limit + 3_000 * FRAME);
    start_rx.recv_timeout(Duration::from_secs(30)).unwrap();
    let col = std::thread::scope(|scope| {
        // Inside the scope: a failed assertion opens the gate before the scope waits.
        let gate = gate;
        let backup = scope.spawn(move || {
            let attempts = col.storage.checkpoint_truncate_counted();
            (col, attempts)
        });
        waiting_rx.recv_timeout(Duration::from_secs(30)).unwrap();
        assert_eq!(
            shared.interrupts_sent(),
            0,
            "the backup interrupted the pass it should have waited for"
        );
        gate.send(()).unwrap();
        let (col, attempts) = backup.join().unwrap();
        assert_eq!(attempts.unwrap(), 1);
        col
    });
    let pass = observed_rx.recv_timeout(Duration::from_secs(30)).unwrap();
    assert!(pass.complete(), "{pass:?}");
    assert_eq!(len(&wal(&path)), 0);
    col.close(false).unwrap();
}

// R2(3): the round-1 guarantee stays as the fallback: a pass that outlasts the bound is
// interrupted after it, and the pause returns.
#[test]
fn a_pass_that_outlasts_the_finish_wait_is_interrupted_after_it() {
    let dir = TempDir::new("finish-bound");
    let path = dir.path("collection.db");
    let _off = NoCheckpointer::new();
    let col = open(&path);
    let checkpointer = idle_checkpointer(&path);
    let shared = checkpointer.shared_arc();
    let (started_tx, started_rx) = std::sync::mpsc::channel();
    let gave_up = AtomicBool::new(false);
    std::thread::scope(|scope| {
        let pass = scope.spawn(|| run_endless_pass(&checkpointer, &path, &started_tx, &gave_up));
        started_rx.recv().unwrap();
        let began = Instant::now();
        let pause = checkpointer.pause_for_backup(Duration::from_millis(1));
        assert!(
            began.elapsed() < Duration::from_millis(1_800),
            "the pause did not interrupt the pass after the bound"
        );
        assert!(shared.interrupts_sent() >= 1);
        assert!(pause.report().pass_was_running);
        assert!(
            pass.join().unwrap(),
            "the endless statement was interrupted"
        );
        drop(pause);
    });
    assert!(!gave_up.load(Ordering::SeqCst));
    assert!(!checkpointer.is_paused());
    col.close(false).unwrap();
}

// R2(4): through the new entry point, the checkpointer resumes after every outcome and
// pausing, stopping, closing and dropping in any order cannot deadlock.
#[test]
fn pause_for_backup_resumes_on_every_path_and_cannot_deadlock_with_stop_close_drop() {
    let dir = TempDir::new("finish-resume");
    let path = dir.path("collection.db");
    let mut col = open(&path);
    col.add_deck("One").unwrap();
    let paused = |col: &Collection| col.storage.checkpointer.as_ref().unwrap().is_paused();

    // `checkpoint_truncate` is the backup's way in: success, refused in a transaction, busy.
    col.storage.checkpoint_truncate().unwrap();
    assert!(!paused(&col));
    col.storage.begin_trx().unwrap();
    assert!(col.storage.checkpoint_truncate().is_err());
    col.storage.rollback_trx().unwrap();
    assert!(!paused(&col));
    let reader = rusqlite::Connection::open(&path).unwrap();
    reader.execute_batch("BEGIN").unwrap();
    let _: i64 = reader
        .query_row("SELECT count(*) FROM col", [], |r| r.get(0))
        .unwrap();
    col.add_deck("Two").unwrap();
    assert!(col.storage.checkpoint_truncate().is_err());
    assert!(!paused(&col));
    reader.execute_batch("COMMIT").unwrap();
    col.storage.checkpoint_truncate().unwrap();
    assert!(!paused(&col));

    // The two kinds of pause nest; the last drop resumes.
    let checkpointer = col.storage.checkpointer.as_ref().unwrap();
    let backup = checkpointer.pause_for_backup(FINISH_WAIT);
    let plain = checkpointer.pause();
    drop(plain);
    assert!(checkpointer.is_paused());
    drop(backup);
    assert!(!checkpointer.is_paused());

    // A pause held across close and across drop (the guard owns its state).
    let backup = checkpointer.pause_for_backup(FINISH_WAIT);
    col.close(false).unwrap();
    drop(backup);

    let col = open(&path);
    let backup = col
        .storage
        .checkpointer
        .as_ref()
        .unwrap()
        .pause_for_backup(FINISH_WAIT);
    drop(col);
    drop(backup);

    // A stopped checkpointer can still be paused (a stop wins over a pause).
    let mut checkpointer = idle_checkpointer(&path);
    let backup = checkpointer.pause_for_backup(FINISH_WAIT);
    checkpointer.stop();
    assert!(!checkpointer.is_running());
    let again = checkpointer.pause_for_backup(FINISH_WAIT);
    drop(backup);
    drop(again);
    std::fs::remove_dir_all(&dir.0).unwrap();
}

// R2(5): the measurement code reads SQLite's own counters. Guards the byte offsets in
// `wal_frames` against the bundled SQLite.
#[test]
fn wal_frames_reads_the_shm_header() {
    let dir = TempDir::new("frames");
    let path = dir.path("collection.db");
    let _off = NoCheckpointer::new();
    let col = open(&path);
    make_scratch(&col);
    for _ in 0..40 {
        scratch_commit(&col);
    }
    let before = wal_frames(&path).unwrap();
    assert!(before.mx_frame > 40, "{before:?}");
    assert_eq!(before.n_backfill, 0, "{before:?}");
    assert!(run_once(&path).unwrap().complete());
    let flushed = wal_frames(&path).unwrap();
    assert_eq!(flushed.mx_frame, before.mx_frame);
    assert_eq!(flushed.n_backfill, flushed.mx_frame, "{flushed:?}");
    assert_eq!(
        flushed.n_backfill_attempted, flushed.mx_frame,
        "{flushed:?}"
    );
    let busy: i64 = col
        .storage
        .db()
        .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| r.get(0))
        .unwrap();
    assert_eq!(busy, 0);
    let restarted = wal_frames(&path).unwrap();
    assert_eq!(restarted.mx_frame, 0, "{restarted:?}");
    assert!(wal_frames(&dir.path("missing.db")).is_none());
    col.close(false).unwrap();
}
