//! PERF-CHECKPOINT tests: commits never checkpoint, the background PASSIVE checkpointer keeps the
//! WAL small, and neither costs a commit, a reader or a backup anything (audit §2.3).
//!
//! No test sleeps: the trigger rules run on synthetic `Instant`s, passes are driven through
//! `run_once` / `poll_once`, and the one real-thread test waits on a channel.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::time::{Duration, Instant, SystemTime};

use super::checkpointer::busy_wait_counter::{busy_waits, last_applied_timeout_ms};
use super::checkpointer::{
    Checkpointer, JOURNAL_SIZE_LIMIT_BYTES, NoCheckpointer, PASS_BUSY_TIMEOUT, Policy, Trigger,
    WAL_AUTOCHECKPOINT_PAGES, WalSig, poll_once, poll_once_with, run_once, run_once_full,
    wal_signature,
};
use crate::collection::{Collection, CollectionBuilder};
use crate::time::FixedClock;

const NOW: i64 = 1_710_084_600;
/// A pass that runs longer than this hangs (see test 6 for why it is this loose).
const PASS_BACKSTOP: Duration = Duration::from_secs(30);
/// One WAL frame with the default 4 KiB page.
const FRAME: u64 = 4096 + 24;

/// A unique, self-deleting directory under the system temp dir.
struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        static COUNTER: AtomicU32 = AtomicU32::new(0);
        let n = COUNTER.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!("jade-ckpt-{tag}-{}-{n}", std::process::id()));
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
    col.close().unwrap();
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
    col.close().unwrap();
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
    col.close().unwrap();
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
    col.close().unwrap();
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
    col.close().unwrap();

    let col = open(&path);
    assert_eq!(pragma(&col, "SELECT count(*) FROM decks"), decks);
    let integrity: String = col
        .storage
        .db()
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .unwrap();
    assert_eq!(integrity, "ok");
    col.close().unwrap();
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
    // What each check proves (FLAKE-PINNING-READER; a 2 s budget here failed on a slow runner's
    // I/O):
    // - `last_applied_timeout_ms() == Some(0)`: the production setting reached SQLite, so the
    //   pass's connection gives up at once on any lock that goes through the busy handler.
    // - zero busy-handler calls: the pass asked for no such lock. It holds for PASSIVE by
    //   construction (PASSIVE never calls the handler); it goes red if the pass's mode becomes a
    //   waiting one (see the FULL control below).
    // - the loose wall-clock backstop: neither check sees SQLite's own retry sleeps while it
    //   begins the read transaction the pragma needs (`walTryBeginRead`, up to about 10 s), so a
    //   real multi-second wait must still fail somewhere. 30 s is far above any I/O stall seen on
    //   CI and far above that retry limit, so only a pass that truly hangs trips it.
    let waits = busy_waits();
    let started = Instant::now();
    let pass = run_once(&path).unwrap();
    assert!(
        started.elapsed() < PASS_BACKSTOP,
        "the pass hung: {:?}",
        started.elapsed()
    );
    assert_eq!(
        last_applied_timeout_ms(),
        Some(0),
        "the pass's busy timeout"
    );
    assert_eq!(
        busy_waits() - waits,
        0,
        "a pass must not wait for the reader"
    );
    assert_eq!(pass.busy, 0, "{pass:?}");
    assert!(!pass.complete(), "the reader pins the tail: {pass:?}");
    scratch_commit(&col);
    reader.execute_batch("COMMIT").unwrap();
    let waits = busy_waits();
    let started = Instant::now();
    let pass = run_once(&path).unwrap();
    assert!(
        started.elapsed() < PASS_BACKSTOP,
        "the pass hung: {:?}",
        started.elapsed()
    );
    assert_eq!(
        busy_waits() - waits,
        0,
        "the second pass must not wait either"
    );
    assert!(pass.complete(), "{pass:?}");
    col.close().unwrap();
}

// 6b. The constant the pass's connection is opened with is zero (6 checks it reached SQLite).
#[test]
fn the_pass_never_busy_waits_by_construction() {
    assert_eq!(PASS_BUSY_TIMEOUT, Duration::ZERO);
}

// 6c. Positive control for 6: through the same pass path, the counter does see a checkpoint
// that waits for a pinning reader. FULL calls the busy handler for the reader's old snapshot;
// the handler gives up, so FULL reports busy.
#[test]
fn the_busy_wait_counter_sees_a_checkpoint_that_waits_for_a_pinned_reader() {
    let dir = TempDir::new("pinned-full");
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
    let waits = busy_waits();
    let pass = run_once_full(&path).unwrap();
    assert!(busy_waits() - waits > 0, "FULL must wait for the reader");
    assert_eq!(pass.busy, 1, "{pass:?}");
    reader.execute_batch("COMMIT").unwrap();
    col.close().unwrap();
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
    col.close().unwrap();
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
    col.close().unwrap();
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
    col.close().unwrap();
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
    col.close().unwrap();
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
    col.close().unwrap();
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
//
// No wall clock (FLAKE-PAUSE-CLOCK): the test used to require the pause to return within 1.8 s,
// which a loaded machine can miss. Each property is now checked structurally instead, from the
// pause's own report:
// - "the pause interrupted the pass": `interrupts >= 1` and the endless statement ended in an
//   error, while the 20 s watchdog did not fire (`gave_up` stays false). Without the pause's
//   interrupt only the watchdog could end the statement.
// - "the pause waited for the pass to end": `!deadline_hit`, i.e. the pause returned with no
//   work registered. The pause's wait is raised to 30 s here (above the watchdog's 20 s), so on
//   a slow machine the pause still waits for the pass rather than timing out at the production
//   2 s; a pause that returned before the pass ended would report `deadline_hit`.
// - `pass_was_running` proves the pause met a pass in flight, so the test is not vacuous.
#[test]
fn pause_interrupts_an_in_flight_pass_and_waits_for_it_to_end() {
    let dir = TempDir::new("pause-interrupt");
    let path = dir.path("collection.db");
    let _off = NoCheckpointer::new();
    let col = open(&path);
    let checkpointer = idle_checkpointer(&path);
    checkpointer
        .shared()
        .set_pause_wait(Duration::from_secs(30));
    let (started_tx, started_rx) = std::sync::mpsc::channel();
    let gave_up = AtomicBool::new(false);
    let (done_tx, done_rx) = std::sync::mpsc::channel::<()>();
    let done_rx = std::sync::Mutex::new(done_rx);
    std::thread::scope(|scope| {
        let pass = scope.spawn(|| {
            let conn = rusqlite::Connection::open(&path).unwrap();
            let guard = checkpointer
                .shared()
                .begin_work(conn.get_interrupt_handle())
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
        let pause = checkpointer.pause();
        let report = pause.report();
        assert!(
            report.pass_was_running,
            "the pause did not meet the pass: {report:?}"
        );
        assert!(
            report.interrupts >= 1,
            "the pause did not interrupt the pass: {report:?}"
        );
        assert!(
            !report.deadline_hit,
            "the pause returned before the pass ended: {report:?}"
        );
        assert!(checkpointer.is_paused());
        assert!(
            pass.join().unwrap(),
            "the pause did not interrupt the endless statement: {report:?}"
        );
        drop(pause);
    });
    assert!(
        !gave_up.load(Ordering::SeqCst),
        "the watchdog, not the pause, ended the statement"
    );
    assert!(!checkpointer.is_paused());
    col.close().unwrap();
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
    col.close().unwrap();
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
    col.close().unwrap();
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
    col.close().unwrap();
}

// R1(c): pausing, stopping, closing and dropping in any order cannot deadlock (the guard owns
// its state, a stop wins over a pause, a pause only waits a bounded time).
#[test]
fn pause_stop_close_and_drop_cannot_deadlock() {
    let dir = TempDir::new("pause-close");
    let path = dir.path("collection.db");

    let col = open(&path);
    let pause = col.storage.checkpointer.as_ref().unwrap().pause();
    col.close().unwrap();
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

// ---- Review round 2 (P1): the size trigger needs a committed backlog. ---------------------------
// Measured (PERF-CHECKPOINT R2): the size rule fired in the middle of one huge transaction, when
// 46 frames were committed; that pointless pass held the checkpoint lock, the transaction's own
// COMMIT skipped its backstop autocheckpoint, and the backup's TRUNCATE flushed the whole WAL
// under the collection lock (408-692 ms for 55 MiB). The round-1 tests above are unchanged.

use super::checkpointer::{MIN_BACKLOG_FRAMES, WalFrames, wal_backlog, wal_frames};

/// What a test says when it needs SQLite's WAL counters and cannot read them.
const UNREADABLE: &str =
    "SQLite's WAL counters could not be read, so this test cannot check what it is for";

/// SQLite's WAL counters of a live database. A test that needs them fails loudly here instead of
/// passing without checking anything (PERF-CHECKPOINT-FOLLOW T1).
fn frames(db: &Path) -> WalFrames {
    wal_frames(db).expect(UNREADABLE)
}

/// The committed backlog of a live database; fails loudly like [`frames`].
fn backlog(db: &Path) -> u32 {
    wal_backlog(db).expect(UNREADABLE)
}

fn big(policy: &Policy) -> u64 {
    policy.size_bytes + 10
}

// R2(a): a large WAL file with a small committed backlog does not fire the size rule.
#[test]
fn a_large_wal_file_with_a_small_committed_backlog_does_not_fire() {
    let t0 = Instant::now();
    let policy = Policy::default();
    let mut trigger = Trigger::new(policy, t0);
    let len = big(&policy);
    assert!(!trigger.decide_with_backlog(sig(len, 1), Some(0), t0));
    assert!(!trigger.decide_with_backlog(sig(len, 1), Some(46), t0));
    assert!(!trigger.decide_with_backlog(sig(len, 1), Some(MIN_BACKLOG_FRAMES - 1), t0));
}

// R2(b): with a large committed backlog the size rule fires at once, as in round 1.
#[test]
fn a_large_wal_file_with_a_large_committed_backlog_fires_at_once() {
    let t0 = Instant::now();
    let policy = Policy::default();
    let len = big(&policy);
    let mut trigger = Trigger::new(policy, t0);
    assert!(trigger.decide_with_backlog(sig(len, 1), Some(MIN_BACKLOG_FRAMES), t0));
    let mut trigger = Trigger::new(policy, t0);
    assert!(trigger.decide_with_backlog(sig(len, 1), Some(50_000), t0));
    // A small file never fires the size rule, whatever the backlog.
    let mut trigger = Trigger::new(policy, t0);
    assert!(!trigger.decide_with_backlog(sig(policy.size_bytes, 1), Some(50_000), t0));
    // The named threshold is about the size a reset keeps (4 MiB of 4120-byte frames).
    assert!(u64::from(MIN_BACKLOG_FRAMES) * FRAME <= policy.size_bytes + FRAME);
}

// R2(c): the idle rule does not look at the backlog: a changed WAL that has been quiet for 2 s is
// flushed whatever it holds, and a change restarts the wait.
#[test]
fn the_idle_rule_ignores_the_backlog() {
    let t0 = Instant::now();
    let policy = Policy::default();
    for backlog in [Some(0), Some(1), None] {
        let mut trigger = Trigger::new(policy, t0);
        assert!(!trigger.decide_with_backlog(sig(8_000, 1), backlog, t0));
        assert!(!trigger.decide_with_backlog(sig(8_000, 1), backlog, tick(t0, 19)));
        assert!(trigger.decide_with_backlog(sig(8_000, 1), backlog, tick(t0, 20)));
    }
    // A large file with a small backlog still gets its pass once the WAL has been quiet.
    let mut trigger = Trigger::new(policy, t0);
    let len = big(&policy);
    assert!(!trigger.decide_with_backlog(sig(len, 1), Some(3), t0));
    assert!(!trigger.decide_with_backlog(sig(len, 1), Some(3), tick(t0, 19)));
    assert!(trigger.decide_with_backlog(sig(len, 1), Some(3), tick(t0, 20)));
    // `decide` (the round-1 rule) and an unknown backlog agree.
    let mut a = Trigger::new(policy, t0);
    let mut b = Trigger::new(policy, t0);
    for (s, at) in [(sig(len, 1), 0), (sig(8_000, 2), 5), (sig(8_000, 2), 25)] {
        assert_eq!(
            a.decide(s, tick(t0, at)),
            b.decide_with_backlog(s, None, tick(t0, at))
        );
    }
}

// R2(d): every way the backlog cannot be read falls back to "unknown" (None), and unknown means
// the size rule alone, as in round 1. Since PERF-CHECKPOINT-d the backlog is asked of SQLite (a
// NOOP checkpoint), so the cases are about the database, not hand-made `-shm` bytes; the real
// counters are checked against the wal-index in the next test.
fn shm_of(db: &Path) -> PathBuf {
    let mut name = db.as_os_str().to_os_string();
    name.push("-shm");
    PathBuf::from(name)
}

#[test]
fn an_unreadable_wal_index_means_an_unknown_backlog_and_the_size_rule_alone() {
    let dir = TempDir::new("backlog-fallback");
    // No database at all; nothing is created.
    let missing = dir.path("collection.db");
    assert_eq!(wal_backlog(&missing), None);
    assert!(!missing.exists() && !wal(&missing).exists() && !shm_of(&missing).exists());
    // A stray `-shm` beside a missing database is not read.
    std::fs::write(shm_of(&missing), vec![1_u8; 136]).unwrap();
    assert_eq!(wal_backlog(&missing), None);
    // Not a database.
    let junk = dir.path("junk.db");
    std::fs::write(&junk, vec![7_u8; 8_192]).unwrap();
    assert_eq!(wal_backlog(&junk), None);
    // A database that is not in WAL mode (SQLite reports -1 frames).
    let rollback = dir.path("rollback.db");
    let conn = rusqlite::Connection::open(&rollback).unwrap();
    conn.execute_batch("PRAGMA journal_mode = DELETE; CREATE TABLE t (x);")
        .unwrap();
    conn.close().unwrap();
    assert_eq!(wal_backlog(&rollback), None);
    // A directory.
    assert_eq!(wal_backlog(&dir.0), None);

    // And unknown means round 1's rule: a large file fires at once, a small one waits for idle.
    let t0 = Instant::now();
    let policy = Policy::default();
    let mut trigger = Trigger::new(policy, t0);
    assert!(trigger.decide_with_backlog(sig(big(&policy), 1), wal_backlog(&missing), t0));
}

// R2(d), real thing: on a live database the backlog is mxFrame - nBackfill as SQLite keeps it.
// Since PERF-CHECKPOINT-FOLLOW a platform that cannot read the counters fails here (it used to
// skip; the fallback test above covers the unreadable case on purpose).
#[test]
fn the_backlog_follows_the_real_wal_index() {
    let dir = TempDir::new("backlog-real");
    let path = dir.path("collection.db");
    let _off = NoCheckpointer::new();
    let col = open(&path);
    make_scratch(&col);
    for _ in 0..30 {
        scratch_commit(&col);
    }
    let frames = frames(&path);
    // A count that does not come from SQLite: nothing has been checkpointed yet, so the WAL file
    // is its 32-byte header and exactly mxFrame frames of (page size + 24) bytes, no remainder.
    let page: i64 = col
        .storage
        .db()
        .query_row("PRAGMA page_size", [], |r| r.get(0))
        .unwrap();
    let frame = u64::try_from(page).unwrap() + 24;
    let wal_len = len(&wal(&path));
    assert_eq!(frames.n_backfill, 0, "{frames:?}");
    assert_eq!(
        (wal_len - 32) % frame,
        0,
        "the WAL file is not a header plus whole frames: {wal_len} bytes"
    );
    assert_eq!(
        u64::from(frames.mx_frame),
        (wal_len - 32) / frame,
        "{frames:?}"
    );
    assert_eq!(
        wal_backlog(&path),
        Some(frames.mx_frame - frames.n_backfill)
    );
    assert!(frames.mx_frame - frames.n_backfill > 30);
    assert!(run_once(&path).unwrap().complete());
    assert_eq!(wal_backlog(&path), Some(0));
    scratch_commit(&col);
    assert!(wal_backlog(&path).is_some_and(|n| n > 0));
    col.close().unwrap();
}

/// What one huge transaction against a live checkpointer thread did.
struct HugeCommit {
    /// Passes the thread had started while the transaction was still open.
    passes_before_commit: u32,
    /// Passes the thread had finished before the COMMIT.
    passes_logged_before_commit: usize,
    /// The wal-index right after the COMMIT returned.
    frames: WalFrames,
}

/// One transaction that writes a few thousand pages through a tiny page cache (so its frames
/// reach the WAL file before the COMMIT, like an import) while the real thread polls every
/// millisecond. The backstop is lowered to 500 pages so that a transaction this small crosses it.
/// Fails loudly when this platform cannot read the WAL counters (it used to return `None` and the
/// callers passed without checking anything).
fn one_huge_transaction(policy: Policy) -> HugeCommit {
    let dir = TempDir::new("huge");
    let path = dir.path("collection.db");
    let off = NoCheckpointer::new();
    let mut col = open(&path);
    drop(off);
    make_scratch(&col);
    // An empty WAL: nothing is committed when the transaction starts.
    let _: i64 = col
        .storage
        .db()
        .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| r.get(0))
        .unwrap();
    assert_eq!(
        backlog(&path),
        0,
        "the TRUNCATE left committed frames waiting"
    );
    col.storage
        .db()
        .execute_batch("PRAGMA wal_autocheckpoint = 500; PRAGMA cache_size = 50;")
        .unwrap();
    let (observer, _observed) = std::sync::mpsc::channel();
    let absolute = std::path::absolute(&path).unwrap();
    col.storage.checkpointer = Checkpointer::spawn_observed(absolute, policy, observer);
    let shared = col.storage.checkpointer.as_ref().unwrap().shared_arc();

    col.storage.db().execute_batch("BEGIN IMMEDIATE").unwrap();
    let limit = u64::try_from(JOURNAL_SIZE_LIMIT_BYTES).unwrap();
    let mut rows = 0;
    while len(&wal(&path)) <= limit + 50 * FRAME {
        col.storage
            .db()
            .execute("INSERT INTO scratch (x) VALUES (zeroblob(3000))", [])
            .unwrap();
        rows += 1;
        assert!(
            rows < 20_000,
            "the open transaction never reached the WAL file"
        );
    }
    // The WAL file is big and nothing of it is committed. Two whole polls that began after this
    // point have looked at it (a poll ends with `note_poll`; a condvar wait, no sleeping).
    let polled = shared.polls();
    assert!(
        shared.wait_for_polls(polled + 2),
        "the thread stopped polling"
    );
    let passes_before_commit = shared.passes_started();
    let passes_logged_before_commit = shared.pass_log().len();
    // The thread polls every millisecond here and the COMMIT makes a real backlog visible for an
    // instant, so a legitimate pass can start right then and skip the backstop (the known limit,
    // see the module doc). Pausing the thread across the COMMIT keeps this test about the
    // mechanism it is for: nothing was in the way before the COMMIT.
    let pause = col.storage.checkpointer.as_ref().map(Checkpointer::pause);
    col.storage.db().execute_batch("COMMIT").unwrap();
    let frames = frames(&path);
    drop(pause);
    col.close().unwrap();
    HugeCommit {
        passes_before_commit,
        passes_logged_before_commit,
        frames,
    }
}

fn polling_every_millisecond(min_backlog_frames: u32) -> Policy {
    Policy {
        poll: Duration::from_millis(1),
        // Only the size rule can fire inside this test.
        idle: Duration::from_secs(3_600),
        min_backlog_frames,
        ..Policy::default()
    }
}

// R2(e): the mechanism behind the 408-692 ms backup lock. While one huge transaction is open the
// thread starts no pass (nothing is committed), so the COMMIT's own backstop autocheckpoint runs
// and leaves nothing for a backup: nBackfill == mxFrame right after the COMMIT.
#[test]
fn no_pass_is_in_flight_at_the_commit_of_one_huge_transaction_and_the_commit_flushes_itself() {
    let done = one_huge_transaction(polling_every_millisecond(MIN_BACKLOG_FRAMES));
    assert_eq!(
        done.passes_before_commit, 0,
        "a pass started while the transaction had nothing committed"
    );
    assert_eq!(done.passes_logged_before_commit, 0);
    assert!(
        done.frames.mx_frame > 500,
        "the transaction was too small to cross the backstop: {:?}",
        done.frames
    );
    assert_eq!(
        done.frames.n_backfill, done.frames.mx_frame,
        "the COMMIT's autocheckpoint left frames behind: {:?}",
        done.frames
    );
}

// R2(e), the control: with round 1's rule (no backlog needed) the same transaction does get a
// pass in the middle of it. This is the mechanism the test above rules out; it also proves the
// harness can see such a pass.
#[test]
fn the_round_one_rule_starts_a_pass_in_the_middle_of_a_huge_transaction() {
    let done = one_huge_transaction(polling_every_millisecond(0));
    assert!(
        done.passes_before_commit >= 1,
        "the size rule should have fired while the transaction was open"
    );
}

// R2: the measurement code reads SQLite's own counters (`wal_frames`, tests and benches only;
// since PERF-CHECKPOINT-d r1 through a NOOP checkpoint, not the `-shm` bytes). A platform that
// cannot read the counters fails here (since PERF-CHECKPOINT-FOLLOW; it used to skip).
#[test]
fn wal_frames_reads_sqlites_counters() {
    let dir = TempDir::new("frames");
    let path = dir.path("collection.db");
    let _off = NoCheckpointer::new();
    let col = open(&path);
    make_scratch(&col);
    for _ in 0..40 {
        scratch_commit(&col);
    }
    let before = frames(&path);
    assert!(before.mx_frame > 40, "{before:?}");
    assert_eq!(before.n_backfill, 0, "{before:?}");
    assert!(run_once(&path).unwrap().complete());
    let flushed = frames(&path);
    assert_eq!(flushed.mx_frame, before.mx_frame);
    assert_eq!(flushed.n_backfill, flushed.mx_frame, "{flushed:?}");
    let busy: i64 = col
        .storage
        .db()
        .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| r.get(0))
        .unwrap();
    assert_eq!(busy, 0);
    let restarted = frames(&path);
    assert_eq!(restarted.mx_frame, 0, "{restarted:?}");
    assert!(wal_frames(&dir.path("missing.db")).is_none());
    col.close().unwrap();
}

// ---- PERF-CHECKPOINT-c: a full upload during a pass does not fail busy. ------------------------
// `full_upload` ran `wal_checkpoint(FULL)` on the collection connection while our own pass could
// hold the checkpoint lock. SQLite takes that lock without calling a busy handler (sqlite3.c
// 71291-71300, `sqlite3WalCheckpoint`), so the FULL returned busy at once and the user saw
// "collection busy; try again". PERF-CHECKPOINT-c paused the pass around the FULL; since
// STORAGE-FD-LOCKS the upload copies through SQLite's backup API with no checkpoint, so it needs
// only a read transaction and leaves the pass alone.

use std::sync::{Condvar, Mutex};

use crate::progress::JobContext;
use crate::sync_client::{FullSyncDirection, SyncAuth, SyncRequest, SyncResponse, SyncTransport};

/// The stand-in pass holds the checkpoint lock until the test releases it.
static HOLD_RELEASED: AtomicBool = AtomicBool::new(false);
/// Set (and signalled) once the stand-in pass holds the checkpoint lock.
static HOLDING: Mutex<bool> = Mutex::new(false);
static HOLDING_CV: Condvar = Condvar::new();

/// Busy handler of the stand-in pass. A PASSIVE pass cannot be held open from a test (it never
/// calls a busy handler), so the stand-in is a FULL checkpoint: it takes the checkpoint lock
/// first, then waits here for the writer lock, holding the checkpoint lock exactly as a long
/// PASSIVE pass does. Gives up after about 20 s so a regression fails instead of hanging.
fn hold_checkpoint_lock(waits: i32) -> bool {
    if waits == 0 {
        *HOLDING.lock().unwrap() = true;
        HOLDING_CV.notify_all();
    }
    if HOLD_RELEASED.load(Ordering::SeqCst) || waits > 20_000 {
        return false;
    }
    std::thread::sleep(Duration::from_millis(1));
    true
}

/// A sync server that accepts one full upload and keeps its body.
#[derive(Default)]
struct UploadRecorder(Mutex<Option<Vec<u8>>>);

impl SyncTransport for UploadRecorder {
    fn send(&self, request: SyncRequest) -> crate::error::Result<SyncResponse> {
        assert_eq!(request.path, jade_sync_types::endpoints::SYNC_UPLOAD);
        *self.0.lock().unwrap() = Some(request.body);
        Ok(SyncResponse {
            status: 200,
            content_encoding: None,
            body: br#"{"server_usn":1,"scm":1710084600000,"mod":1710084600000}"#.to_vec(),
        })
    }
}

#[test]
fn a_full_upload_during_a_pass_neither_fails_busy_nor_interrupts_it() {
    let dir = TempDir::new("upload");
    let path = dir.path("collection.db");
    let _off = NoCheckpointer::new();
    let mut col = open(&path);
    // An idle thread: the test registers the pass itself (a real pass of the default thread
    // could start and end at any moment and clear the registration).
    col.storage.checkpointer = Some(idle_checkpointer(&path));
    let shared = col.storage.checkpointer.as_ref().unwrap().shared_arc();
    col.add_deck("Uploaded").unwrap();
    let writer = rusqlite::Connection::open(&path).unwrap();
    writer.execute_batch("BEGIN IMMEDIATE").unwrap();
    let upload_done = AtomicBool::new(false);
    let transport = UploadRecorder::default();
    let auth = SyncAuth {
        endpoint: "http://sync.invalid".into(),
        access_token: "token".into(),
        refresh_token: "refresh".into(),
    };
    let outcome = std::thread::scope(|scope| {
        let pass_shared = Arc::clone(&shared);
        let pass_path = path.clone();
        let pass = scope.spawn(move || {
            let mut conn = rusqlite::Connection::open(&pass_path).unwrap();
            conn.busy_handler(Some(hold_checkpoint_lock)).unwrap();
            let guard = pass_shared.begin_work(conn.get_interrupt_handle()).unwrap();
            let _ = conn.query_row("PRAGMA wal_checkpoint(FULL)", [], |r| r.get::<_, i64>(0));
            drop(guard);
        });
        {
            let held = HOLDING.lock().unwrap();
            let (held, _) = HOLDING_CV
                .wait_timeout_while(held, Duration::from_secs(30), |h| !*h)
                .unwrap();
            assert!(*held, "the stand-in pass never took the checkpoint lock");
        }
        // Lets the pass and the writer go once the server has the upload: the collection was read
        // while both held their locks. (Also on a pause's interrupt, or when the upload gave up.)
        // The upload writes its sync stamps afterwards, which waits for the writer.
        let upload_done = &upload_done;
        let watch_shared = Arc::clone(&shared);
        let received = &transport.0;
        scope.spawn(move || {
            let deadline = Instant::now() + Duration::from_secs(30);
            while watch_shared.interrupts_sent() == 0
                && received.lock().unwrap().is_none()
                && !upload_done.load(Ordering::SeqCst)
                && Instant::now() < deadline
            {
                std::thread::sleep(Duration::from_millis(1));
            }
            writer.execute_batch("ROLLBACK").unwrap();
            HOLD_RELEASED.store(true, Ordering::SeqCst);
        });
        let outcome = col.full_sync_with(
            &transport,
            &auth,
            FullSyncDirection::Upload,
            &JobContext::none(),
        );
        upload_done.store(true, Ordering::SeqCst);
        pass.join().unwrap();
        outcome
    });
    outcome.unwrap();
    assert_eq!(
        shared.interrupts_sent(),
        0,
        "the upload interrupted the pass"
    );
    assert!(
        !col.storage.checkpointer.as_ref().unwrap().is_paused(),
        "the upload left the checkpointer paused"
    );
    // The upload carried the whole collection, WAL pages included.
    let body = transport.0.lock().unwrap().take().unwrap();
    let raw = jade_sync_types::codec::decompress_bounded(&body, 1 << 30).unwrap();
    let uploaded = dir.path("uploaded.db");
    std::fs::write(&uploaded, raw).unwrap();
    col.close().unwrap();
    let copy = open(&uploaded);
    assert!(copy.get_deck_by_name("Uploaded").unwrap().is_some());
    copy.close().unwrap();
}

// ---- STORAGE-FD-LOCKS: a full upload reads the collection through SQLite. --------------------
// The upload used to `std::fs::read` the live main file. Closing that descriptor drops every
// POSIX lock the process holds on the file, and in WAL mode SQLite never re-takes its SHARED
// lock (`pager_unlock` leaves it alone), so another process could then checkpoint and delete the
// `-wal`/`-shm` under the open collection. The upload now copies the collection with SQLite's
// online backup API into a private temporary file and sends that file.

/// Runs a full upload of `col` against `transport` and writes the uploaded collection to `dest`.
fn upload_to(col: &mut Collection, transport: &UploadRecorder, dest: &Path) {
    let auth = SyncAuth {
        endpoint: "http://sync.invalid".into(),
        access_token: "token".into(),
        refresh_token: "refresh".into(),
    };
    col.full_sync_with(
        transport,
        &auth,
        FullSyncDirection::Upload,
        &JobContext::none(),
    )
    .unwrap();
    let body = transport.0.lock().unwrap().take().unwrap();
    let raw = jade_sync_types::codec::decompress_bounded(&body, 1 << 30).unwrap();
    std::fs::write(dest, raw).unwrap();
}

#[cfg(target_os = "linux")]
#[test]
fn a_full_upload_keeps_sqlites_lock_on_the_collection_file() {
    let dir = TempDir::new("upload-locks");
    let path = dir.path("collection.db");
    let _off = NoCheckpointer::new();
    let mut col = open(&path);
    col.add_deck("Uploaded").unwrap();
    let held = super::lock_observer::posix_locks_held_here(&path);
    assert!(
        held >= 1,
        "SQLite holds no lock on the collection file here"
    );

    upload_to(
        &mut col,
        &UploadRecorder::default(),
        &dir.path("uploaded.db"),
    );
    assert_eq!(
        super::lock_observer::posix_locks_held_here(&path),
        held,
        "the full upload dropped SQLite's locks on the collection file"
    );
    col.close().unwrap();
}

#[test]
fn a_full_upload_carries_commits_that_are_still_only_in_the_wal() {
    let dir = TempDir::new("upload-wal");
    let path = dir.path("collection.db");
    let _off = NoCheckpointer::new();
    let mut col = open(&path);
    col.storage.checkpoint_truncate().unwrap();
    col.add_deck("Only in the WAL").unwrap();
    let frames = frames(&path);
    assert!(
        frames.mx_frame > frames.n_backfill,
        "the commit is not in the WAL: {frames:?}"
    );

    let uploaded = dir.path("uploaded.db");
    upload_to(&mut col, &UploadRecorder::default(), &uploaded);
    let leftovers: Vec<_> = std::fs::read_dir(dir.path(""))
        .unwrap()
        .filter_map(Result::ok)
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|name| name.starts_with(".athena-"))
        .collect();
    assert!(leftovers.is_empty(), "the upload left {leftovers:?} behind");
    col.close().unwrap();
    let copy = open(&uploaded);
    assert!(
        copy.get_deck_by_name("Only in the WAL").unwrap().is_some(),
        "the upload left out a commit that was only in the WAL"
    );
    copy.close().unwrap();
}

// ---- PERF-CHECKPOINT-c item 3: stop interrupts a pass in flight before it joins. ---------------
// `close` stops the thread before its final FULL checkpoint; a multi-second pass after a huge
// write would otherwise hold the close up until it ends. The "pass" is an endless query that
// only an interrupt ends (a watchdog ends it after 10 s, and the test then fails).
#[test]
fn stop_interrupts_a_pass_in_flight() {
    let dir = TempDir::new("stop-interrupt");
    let path = dir.path("collection.db");
    let _off = NoCheckpointer::new();
    let col = open(&path);
    let mut checkpointer = idle_checkpointer(&path);
    let shared = checkpointer.shared_arc();
    let (started_tx, started_rx) = std::sync::mpsc::channel();
    let gave_up = AtomicBool::new(false);
    let (done_tx, done_rx) = std::sync::mpsc::channel::<()>();
    std::thread::scope(|scope| {
        let gave_up = &gave_up;
        let pass = scope.spawn(move || {
            let conn = rusqlite::Connection::open(&path).unwrap();
            let guard = shared.begin_work(conn.get_interrupt_handle()).unwrap();
            let watchdog = conn.get_interrupt_handle();
            scope.spawn(move || {
                if done_rx.recv_timeout(Duration::from_secs(10)).is_err() {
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
        checkpointer.stop();
        assert!(
            pass.join().unwrap(),
            "stop did not interrupt the endless statement"
        );
    });
    assert!(
        !gave_up.load(Ordering::SeqCst),
        "stop did not interrupt the pass"
    );
    assert!(!checkpointer.is_running());
    col.close().unwrap();
}

// ---- PERF-CHECKPOINT-c item 2: a commit that lands during a pass is not marked done. -----------
// The trigger used to record the signature read after the pass as "done", so a commit that
// landed while the pass ran (after its copy) was never checkpointed by the idle rule: nothing
// changed after it, and the signature matched "done" forever.

use super::checkpointer::Pass;

#[test]
fn a_commit_during_a_pass_is_flushed_by_a_later_pass() {
    let dir = TempDir::new("race");
    let path = dir.path("collection.db");
    let _off = NoCheckpointer::new();
    let col = open(&path);
    make_scratch(&col);
    scratch_commit(&col);
    let checkpointer = idle_checkpointer(&path);
    // Once, right after the first pass's statement: one more commit on another connection.
    let hook_path = path.clone();
    let mut fired = false;
    checkpointer.shared().set_after_pass_hook(move || {
        if !fired {
            fired = true;
            let conn = rusqlite::Connection::open(&hook_path).unwrap();
            conn.execute("INSERT INTO scratch (x) VALUES (zeroblob(3000))", [])
                .unwrap();
            conn.close().unwrap();
        }
    });
    let shared = Some(checkpointer.shared());
    let t0 = Instant::now();
    let mut trigger = Trigger::new(Policy::default(), t0);
    assert!(poll_once_with(&path, &mut trigger, t0, shared).is_none());
    let first = poll_once_with(&path, &mut trigger, tick(t0, 20), shared)
        .unwrap()
        .unwrap();
    assert!(first.complete(), "{first:?}");
    assert!(backlog(&path) > 0, "the hook's commit is waiting");
    // The idle rule must flush it (within one more idle period), and then rest.
    let later = (21..=60)
        .filter_map(|t| poll_once_with(&path, &mut trigger, tick(t0, t), shared))
        .collect::<Vec<_>>();
    assert!(
        !later.is_empty(),
        "the commit made during the pass was never flushed"
    );
    assert!(
        later.iter().all(|p| p.as_ref().is_ok_and(Pass::complete)),
        "{later:?}"
    );
    assert_eq!(backlog(&path), 0, "the later pass left the commit waiting");
    assert!(
        poll_once_with(&path, &mut trigger, tick(t0, 600), shared).is_none(),
        "a settled WAL is left alone"
    );
    drop(checkpointer);
    col.close().unwrap();
}

// ---- PERF-CHECKPOINT-d item 1: a poll keeps SQLite's locks on the wal-index. --------------------
// SQLite guards `<db>-shm` with POSIX fcntl locks, among them a shared "dead man switch" byte
// that tells any other opener the wal-index is live. POSIX drops every lock a process holds on a
// file when the process closes any descriptor to it (sqlite.org/howtocorrupt.html §2.2), so the
// checkpointer must only ever reach the file through SQLite, which shares one descriptor per file
// within the process. The test counts the locks the kernel lists on SQLite's descriptor.

/// POSIX locks this process holds on `<db>-shm` (fdinfo, never `/proc/locks`: see
/// `lock_observer`).
#[cfg(target_os = "linux")]
fn shm_locks_held_here(db: &Path) -> usize {
    super::lock_observer::posix_locks_held_here(&shm_of(db))
}

#[cfg(target_os = "linux")]
#[test]
fn reading_the_backlog_and_a_whole_poll_keep_sqlites_wal_index_locks() {
    let dir = TempDir::new("shm-locks");
    let path = dir.path("collection.db");
    let _off = NoCheckpointer::new();
    let col = open(&path);
    make_scratch(&col);
    scratch_commit(&col);
    let held = shm_locks_held_here(&path);
    assert!(held >= 1, "SQLite holds no lock on its wal-index here");

    let _ = wal_backlog(&path);
    assert_eq!(
        shm_locks_held_here(&path),
        held,
        "reading the backlog dropped SQLite's locks on the wal-index"
    );
    // A poll that runs a pass and then checks what is left (`settled_signature`).
    scratch_commit(&col);
    let idle_now = Policy {
        idle: Duration::ZERO,
        ..Policy::default()
    };
    let t0 = Instant::now();
    let mut trigger = Trigger::new(idle_now, t0);
    assert!(
        poll_once(&path, &mut trigger, t0).is_some_and(|r| r.as_ref().is_ok_and(Pass::complete)),
        "the poll did not run a complete pass, so it checked nothing"
    );
    assert_eq!(
        shm_locks_held_here(&path),
        held,
        "a poll dropped SQLite's locks on the wal-index"
    );
    col.close().unwrap();
}

// PERF-CHECKPOINT-d r1: test builds keep the locks too. A backup's checkpoint records the WAL
// counters in its trace (cfg(test)), and tests read them with `wal_frames`; both ask SQLite, so a
// test that runs a backup sees the same locking as the shipped app.
#[cfg(target_os = "linux")]
#[test]
fn the_backup_checkpoint_and_its_frame_trace_keep_sqlites_wal_index_locks() {
    let dir = TempDir::new("shm-locks-trace");
    let path = dir.path("collection.db");
    let _off = NoCheckpointer::new();
    let col = open(&path);
    make_scratch(&col);
    scratch_commit(&col);
    let held = shm_locks_held_here(&path);
    assert!(held >= 1, "SQLite holds no lock on its wal-index here");

    assert!(wal_frames(&path).is_some());
    assert_eq!(
        shm_locks_held_here(&path),
        held,
        "reading the WAL counters dropped SQLite's locks on the wal-index"
    );
    scratch_commit(&col);
    col.storage.checkpoint_truncate().unwrap();
    assert_eq!(
        shm_locks_held_here(&path),
        held,
        "a backup's checkpoint dropped SQLite's locks on the wal-index"
    );
    col.close().unwrap();
}

// ---- PERF-CHECKPOINT-d item 2: the thread watches the file SQLite writes. ----------------------
// SQLite resolves a symlinked database path and keeps `-wal`/`-shm` beside the real file; a
// thread watching `<link>-wal` never sees a WAL and never runs a pass.
#[cfg(unix)]
#[test]
fn a_collection_opened_through_a_symlink_is_watched_at_its_real_file() {
    let dir = TempDir::new("symlink");
    std::fs::create_dir_all(dir.path("real")).unwrap();
    std::fs::create_dir_all(dir.path("link")).unwrap();
    let real = dir.path("real").join("collection.db");
    let link = dir.path("link").join("collection.db");
    drop(open(&real));
    std::os::unix::fs::symlink(&real, &link).unwrap();
    let col = open(&link);
    make_scratch(&col);
    scratch_commit(&col);
    let watched = col.storage.checkpointer.as_ref().unwrap().watched();
    assert!(
        wal_signature(watched).is_some_and(|s| s.len > 0),
        "the checkpointer watches {watched:?}, where no WAL is written"
    );
    col.close().unwrap();
}

// ---- PERF-CHECKPOINT-d item 3: a backlog means "not done", whatever the signature says. --------
// On a file system with a coarse mtime, a commit that reuses the WAL in place at the same length
// within one tick leaves the signature unchanged; a readable backlog still shows the commit.
#[test]
fn a_waiting_backlog_is_not_done_even_with_an_unchanged_signature() {
    let t0 = Instant::now();
    let mut trigger = Trigger::new(Policy::default(), t0);
    assert!(!trigger.decide_with_backlog(sig(8_000, 1), Some(3), t0));
    assert!(trigger.decide_with_backlog(sig(8_000, 1), Some(3), tick(t0, 20)));
    trigger.record(sig(8_000, 1), true, tick(t0, 20));
    // Done and nothing waiting (or unknown): left alone.
    assert!(!trigger.decide_with_backlog(sig(8_000, 1), Some(0), tick(t0, 100)));
    assert!(!trigger.decide_with_backlog(sig(8_000, 1), None, tick(t0, 100)));
    // Same signature, but a commit is waiting: no longer done, and the idle rule counts its quiet
    // time from the moment the backlog showed the commit (PERF-CHECKPOINT-FOLLOW (5), approved
    // behaviour change: it used to fire at once here, before the WAL had been seen quiet).
    assert!(!trigger.decide_with_backlog(sig(8_000, 1), Some(3), tick(t0, 100)));
    assert!(!trigger.decide_with_backlog(sig(8_000, 1), None, tick(t0, 119)));
    assert!(
        trigger.decide_with_backlog(sig(8_000, 1), None, tick(t0, 120)),
        "a commit hidden by an unchanged signature is never flushed"
    );
}

// ---- PERF-CHECKPOINT-FOLLOW. ------------------------------------------------------------------

use super::checkpointer::{UnreadableWalCounters, probes_on_this_thread};

/// A live collection with one committed scratch write, its thread off.
fn live_wal(dir: &TempDir) -> (PathBuf, Collection) {
    let path = dir.path("collection.db");
    let col = {
        let _off = NoCheckpointer::new();
        open(&path)
    };
    make_scratch(&col);
    scratch_commit(&col);
    (path, col)
}

// T1: the helpers the tests above use fail loudly when the counters cannot be read; before, the
// tests returned early and passed without checking anything.
#[test]
#[should_panic(expected = "SQLite's WAL counters could not be read")]
fn the_frames_helper_fails_loudly_when_the_counters_cannot_be_read() {
    let dir = TempDir::new("unreadable-frames");
    let (path, _col) = live_wal(&dir);
    let _unreadable = UnreadableWalCounters::new();
    frames(&path);
}

#[test]
#[should_panic(expected = "SQLite's WAL counters could not be read")]
fn the_backlog_helper_fails_loudly_when_the_counters_cannot_be_read() {
    let dir = TempDir::new("unreadable-backlog");
    let (path, _col) = live_wal(&dir);
    let _unreadable = UnreadableWalCounters::new();
    backlog(&path);
}

// (5): a backlog behind a signature marked done still fires the size rule at once when it is
// large; only the idle rule waits for quiet.
#[test]
fn a_large_backlog_behind_an_unchanged_signature_fires_the_size_rule_at_once() {
    let t0 = Instant::now();
    let policy = Policy::default();
    let len = big(&policy);
    let mut trigger = Trigger::new(policy, t0);
    assert!(trigger.decide_with_backlog(sig(len, 1), Some(MIN_BACKLOG_FRAMES), t0));
    trigger.record(sig(len, 1), true, t0);
    assert!(!trigger.decide_with_backlog(sig(len, 1), Some(0), tick(t0, 1)));
    assert!(
        trigger.decide_with_backlog(sig(len, 1), Some(MIN_BACKLOG_FRAMES), tick(t0, 2)),
        "a large hidden backlog waited for the idle rule"
    );
}

// (1): a pass that did not finish is not followed by a backlog probe (`record` ignores the
// signature then, and each probe opens a connection). A pinned reader keeps the pass incomplete.
#[test]
fn an_incomplete_pass_is_not_followed_by_a_backlog_probe() {
    let dir = TempDir::new("no-probe-after-incomplete");
    let (path, col) = live_wal(&dir);
    let reader = rusqlite::Connection::open(&path).unwrap();
    reader.execute_batch("BEGIN").unwrap();
    let _: i64 = reader
        .query_row("SELECT count(*) FROM scratch", [], |r| r.get(0))
        .unwrap();
    for _ in 0..60 {
        scratch_commit(&col);
    }
    let t0 = Instant::now();
    let mut trigger = Trigger::new(Policy::default(), t0);
    assert!(poll_once(&path, &mut trigger, t0).is_none(), "not idle yet");
    let before = probes_on_this_thread();
    let pass = poll_once(&path, &mut trigger, tick(t0, 20))
        .unwrap()
        .unwrap();
    assert!(!pass.complete(), "the reader pins the tail: {pass:?}");
    assert_eq!(
        probes_on_this_thread() - before,
        0,
        "an incomplete pass was followed by a backlog probe"
    );
    reader.execute_batch("COMMIT").unwrap();
    col.close().unwrap();
}

// (4): once a WAL is flushed and nothing changes, the backlog probe backs off: 0.5 s, 1, 2, 4 ...
// up to one every 30 s, and starts over when the signature or the done mark changes.
#[test]
fn the_backlog_probe_backs_off_on_a_flushed_wal_and_starts_over_when_it_changes() {
    let t0 = Instant::now();
    let mut trigger = Trigger::new(Policy::default(), t0);
    let flushed = sig(8_000, 1);
    trigger.record(flushed, true, t0);
    // Polls every 0.5 s for 20 minutes; times in tenths of a second.
    let asked: Vec<u64> = (0..=12_000)
        .step_by(5)
        .filter(|&at| probe_answered(&mut trigger, flushed, tick(t0, at)))
        .collect();
    let first = &asked[..asked.len().min(8)];
    assert_eq!(first, &[0, 5, 15, 35, 75, 155, 315, 615]);
    assert!(
        asked.windows(2).skip(7).all(|w| w[1] - w[0] == 300),
        "the back-off is not capped at 30 s: {} probes",
        asked.len()
    );
    // A new done mark starts over.
    let next = sig(8_000, 2);
    trigger.record(next, true, tick(t0, 12_001));
    assert!(probe_answered(&mut trigger, next, tick(t0, 12_001)));
    assert!(!probe_answered(&mut trigger, next, tick(t0, 12_005)));
    assert!(probe_answered(&mut trigger, next, tick(t0, 12_006)));
    // A file that changed is not done: no probe unless the size rule needs one.
    assert!(!probe_answered(
        &mut trigger,
        sig(8_000, 3),
        tick(t0, 12_007)
    ));
}

/// One poll's probe as `poll_once_with` makes it, the probe returning the counters: whether it
/// was due, and if so the back-off moves on.
fn probe_answered(trigger: &mut Trigger, sig: Option<WalSig>, at: Instant) -> bool {
    let due = trigger.backlog_probe_due(sig, at);
    if due {
        trigger.note_backlog_probe(sig, at);
    }
    due
}

// (4), on a real file: ten idle minutes of polls every 0.5 s after a pass ask SQLite at most 30
// times (each probe opens a connection; it was every poll, 1200).
#[test]
fn an_idle_flushed_wal_is_probed_at_most_thirty_times_in_ten_minutes() {
    let dir = TempDir::new("probe-backoff");
    let (path, col) = live_wal(&dir);
    let t0 = Instant::now();
    let mut trigger = Trigger::new(Policy::default(), t0);
    assert!(poll_once(&path, &mut trigger, t0).is_none(), "not idle yet");
    assert!(
        poll_once(&path, &mut trigger, tick(t0, 20))
            .is_some_and(|r| r.as_ref().is_ok_and(Pass::complete))
    );
    let before = probes_on_this_thread();
    for step in 1..=1_200 {
        assert!(
            poll_once(&path, &mut trigger, tick(t0, 20 + 5 * step)).is_none(),
            "an unchanged, flushed WAL got a pass at step {step}"
        );
    }
    let probes = probes_on_this_thread() - before;
    assert!(probes <= 30, "{probes} backlog probes in ten idle minutes");
    assert!(probes >= 20, "the back-off stopped probing: {probes}");
    col.close().unwrap();
}

// ---- PERF-CHECKPOINT-FOLLOW round 1: a probe under a pause, and the probe back-off. ----------

use super::checkpointer::{PauseReport, Shared};

/// A WAL the size rule wants flushed at once: every non-empty file counts as large, one committed
/// frame is backlog enough, and the idle rule never fires. Any poll that reads the counters, or
/// that cannot read them (the size rule alone), runs a pass here; only a poll that skips does not.
fn size_rule_at_once() -> Policy {
    Policy {
        size_bytes: 0,
        min_backlog_frames: 1,
        idle: Duration::from_secs(3_600),
        ..Policy::default()
    }
}

/// When the test lets the pause go while a poll's interrupted probe is in flight.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Resume {
    /// After the poll returned: the poll ends under the pause.
    AfterThePoll,
    /// Right after the probe dropped its registration, before its result is classified: a
    /// backup quick enough to TRUNCATE and resume in that gap.
    BeforeTheProbeIsClassified,
}

/// Runs one `poll_once_with` on another thread whose first registered probe a pause interrupts
/// for sure (the hook holds the probe until the pause is held, and the interrupt is sticky).
/// Returns what the pause saw, what the poll returned (`Some(ok)` when it ran a pass) and how
/// many probe NOOPs SQLite interrupted.
fn poll_with_an_interrupted_probe(
    checkpointer: &Checkpointer,
    path: &Path,
    trigger: &mut Trigger,
    at: Instant,
    resume: Resume,
) -> (PauseReport, Option<bool>, u32) {
    let shared = checkpointer.shared_arc();
    let interrupted_before = shared.probes_interrupted();
    let (entered_tx, entered_rx) = std::sync::mpsc::channel();
    // Only the first probe of the poll is held and interrupted.
    let armed = Arc::new(AtomicBool::new(true));
    let (hook_shared, hook_armed) = (Arc::clone(&shared), Arc::clone(&armed));
    shared.set_probe_start_hook(move || {
        if hook_armed.load(Ordering::SeqCst) {
            let _ = entered_tx.send(());
            hook_shared.wait_until_paused();
        }
    });
    if resume == Resume::BeforeTheProbeIsClassified {
        let (hook_shared, hook_armed) = (Arc::clone(&shared), Arc::clone(&armed));
        shared.set_after_probe_hook(move || {
            if hook_armed.swap(false, Ordering::SeqCst) {
                hook_shared.wait_until_resumed();
            }
        });
    }
    shared.set_sticky_interrupt(true);
    let (report, polled) = std::thread::scope(|scope| {
        let poll_shared = Arc::clone(&shared);
        let poller = scope.spawn(move || {
            poll_once_with(path, trigger, at, Some(&poll_shared)).map(|r| r.is_ok())
        });
        let entered = entered_rx.recv_timeout(Duration::from_secs(30));
        let pause = checkpointer.pause();
        let report = pause.report();
        let polled = if resume == Resume::AfterThePoll {
            let polled = poller.join();
            drop(pause);
            polled
        } else {
            drop(pause);
            poller.join()
        };
        entered.expect("the poll never probed the backlog");
        (report, polled.expect("the poll panicked"))
    });
    shared.clear_probe_hooks();
    (
        report,
        polled,
        shared.probes_interrupted() - interrupted_before,
    )
}

/// The pause saw the probe running, interrupted it, and did not give up on it.
fn assert_the_pause_interrupted_the_probe(report: &PauseReport, interrupted: u32) {
    assert!(
        report.pass_was_running,
        "the pause did not see the probe: {report:?}"
    );
    assert!(!report.deadline_hit, "{report:?}");
    assert_eq!(interrupted, 1, "the probe's NOOP was not interrupted");
}

// (2), review round 1 finding 2: the thread's backlog probe is registered like a pass: a pause
// interrupts it and waits for it (its schema read is a read transaction that would pin the WAL
// against the backup's TRUNCATE), and the poll it belonged to then does nothing. The WAL is one
// the size rule flushes at once, so a poll that went on after the probe (with the counters or
// without them) would run a pass: the end of the test shows the next poll doing exactly that.
#[test]
fn a_pause_waits_for_a_backlog_probe_and_the_poll_then_does_nothing() {
    let dir = TempDir::new("probe-pause");
    let (path, col) = live_wal(&dir);
    assert!(backlog(&path) >= 1, "nothing is waiting in the WAL");
    let checkpointer = idle_checkpointer(&path);
    let shared = checkpointer.shared_arc();
    let t0 = Instant::now();
    let mut trigger = Trigger::new(size_rule_at_once(), t0);
    let passes = shared.passes_started();
    let (report, polled, interrupted) = poll_with_an_interrupted_probe(
        &checkpointer,
        &path,
        &mut trigger,
        t0,
        Resume::AfterThePoll,
    );
    assert_the_pause_interrupted_the_probe(&report, interrupted);
    assert_eq!(
        polled, None,
        "a poll whose probe a pause interrupted did something"
    );
    assert_eq!(
        shared.passes_started(),
        passes,
        "work was registered after the pause"
    );
    // Resumed: the pass the size rule wanted runs at the next poll.
    assert!(
        poll_once_with(&path, &mut trigger, tick(t0, 1), Some(&shared))
            .is_some_and(|r| r.as_ref().is_ok_and(Pass::complete)),
        "the WAL was not one an unpaused poll flushes"
    );
    assert_eq!(shared.passes_started(), passes + 1);
    drop(checkpointer);
    col.close().unwrap();
}

// Review round 1 finding 1: a backup can TRUNCATE and drop its pause between the moment the
// interrupted probe lets go of its registration and the moment its error is classified. The
// error must still count as the pause's interrupt: classified "unknown", the poll would go on
// with the size rule alone and start a pass, the R2 case (a pass in the middle of a transaction).
#[test]
fn a_backup_that_resumes_before_the_probe_is_classified_still_makes_the_poll_skip() {
    let dir = TempDir::new("probe-pause-gap");
    let (path, col) = live_wal(&dir);
    assert!(backlog(&path) >= 1, "nothing is waiting in the WAL");
    let checkpointer = idle_checkpointer(&path);
    let shared = checkpointer.shared_arc();
    let t0 = Instant::now();
    let mut trigger = Trigger::new(size_rule_at_once(), t0);
    let passes = shared.passes_started();
    let (report, polled, interrupted) = poll_with_an_interrupted_probe(
        &checkpointer,
        &path,
        &mut trigger,
        t0,
        Resume::BeforeTheProbeIsClassified,
    );
    assert_the_pause_interrupted_the_probe(&report, interrupted);
    assert_eq!(
        polled, None,
        "the interrupted probe was taken for an unreadable backlog and the poll ran a pass"
    );
    assert_eq!(shared.passes_started(), passes, "a pass started");
    drop(checkpointer);
    col.close().unwrap();
}

// Review round 1 finding 2: after a complete pass, a settle probe a pause interrupted says
// nothing, so nothing is marked done and the WAL is flushed again later. (Marked done on the
// unchanged signature, the next poll would find a done WAL with nothing waiting and do nothing.)
#[test]
fn a_pause_during_the_settle_probe_marks_nothing_done() {
    let dir = TempDir::new("settle-pause");
    let (path, col) = live_wal(&dir);
    let checkpointer = idle_checkpointer(&path);
    let shared = checkpointer.shared_arc();
    let idle_now = Policy {
        idle: Duration::ZERO,
        ..Policy::default()
    };
    let t0 = Instant::now();
    let mut trigger = Trigger::new(idle_now, t0);
    // A small WAL not marked done: no backlog probe before the pass, so the probe the pause
    // interrupts is the one after it.
    let (report, polled, interrupted) = poll_with_an_interrupted_probe(
        &checkpointer,
        &path,
        &mut trigger,
        t0,
        Resume::AfterThePoll,
    );
    assert_the_pause_interrupted_the_probe(&report, interrupted);
    assert_eq!(polled, Some(true), "the poll did not run its pass");
    assert!(
        poll_once_with(&path, &mut trigger, tick(t0, 1), Some(&shared)).is_some_and(|r| r.is_ok()),
        "a settle probe a pause interrupted marked the WAL done"
    );
    drop(checkpointer);
    col.close().unwrap();
}

/// The WAL file's mtime set back to `to`, as a file system with a coarse mtime leaves it after a
/// commit within one tick. Only the `-wal` file is opened: SQLite holds no POSIX lock on it (its
/// locks are on the database and `-shm`), so closing this descriptor drops none of them.
fn set_wal_mtime(db: &Path, to: SystemTime) {
    std::fs::File::options()
        .write(true)
        .open(wal(db))
        .unwrap()
        .set_modified(to)
        .unwrap();
}

// Review round 1 finding 3: in the shipped poll path, a large file marked done is probed at every
// poll, so a backlog a commit hides behind its signature fires the size rule at the next poll (the
// back-off would have made it wait for its slot).
#[test]
fn a_large_backlog_hidden_behind_a_done_signature_is_flushed_at_the_next_poll() {
    let dir = TempDir::new("hidden-large");
    let (path, col) = live_wal(&dir);
    let t0 = Instant::now();
    let mut trigger = Trigger::new(size_rule_at_once(), t0);
    assert!(
        poll_once(&path, &mut trigger, t0).is_some_and(|r| r.as_ref().is_ok_and(Pass::complete)),
        "the size rule did not flush the WAL"
    );
    assert!(poll_once(&path, &mut trigger, tick(t0, 1)).is_none());
    // A commit reuses the flushed WAL in place, and its mtime hides it.
    let done = wal_signature(&path).unwrap();
    scratch_commit(&col);
    set_wal_mtime(&path, done.modified.unwrap());
    assert_eq!(
        wal_signature(&path),
        Some(done),
        "the commit did not reuse the WAL in place"
    );
    assert!(backlog(&path) >= 1);
    assert!(
        poll_once(&path, &mut trigger, tick(t0, 2))
            .is_some_and(|r| r.as_ref().is_ok_and(Pass::complete)),
        "a large backlog behind a done signature waited for the probe back-off"
    );
    col.close().unwrap();
}

/// A small WAL marked done by one pass at `t0` (`poll_once_with`, registered when `shared` is
/// given).
fn flushed_and_done(path: &Path, t0: Instant, shared: Option<&Shared>) -> Trigger {
    let idle_now = Policy {
        idle: Duration::ZERO,
        ..Policy::default()
    };
    let mut trigger = Trigger::new(idle_now, t0);
    assert!(
        poll_once_with(path, &mut trigger, t0, shared)
            .is_some_and(|r| r.as_ref().is_ok_and(Pass::complete))
    );
    trigger
}

/// Backlog probes this thread made during `poll`, which must do nothing.
fn probes_during(poll: impl FnOnce() -> Option<crate::error::Result<Pass>>) -> u32 {
    let before = probes_on_this_thread();
    assert!(poll().is_none(), "a poll of a flushed WAL did something");
    probes_on_this_thread() - before
}

// Review round 1 finding 4: a probe that could not read the counters uses up no back-off slot:
// the next poll asks again. A probe that read them does.
#[test]
fn an_unreadable_probe_does_not_use_up_its_back_off_slot() {
    let dir = TempDir::new("backoff-unknown");
    let (path, col) = live_wal(&dir);
    let t0 = Instant::now();
    let mut trigger = flushed_and_done(&path, t0, None);
    {
        let _unreadable = UnreadableWalCounters::new();
        assert_eq!(
            probes_during(|| poll_once(&path, &mut trigger, tick(t0, 1))),
            1
        );
        assert_eq!(
            probes_during(|| poll_once(&path, &mut trigger, tick(t0, 2))),
            1,
            "an unreadable probe used up the back-off slot"
        );
    }
    assert_eq!(
        probes_during(|| poll_once(&path, &mut trigger, tick(t0, 3))),
        1
    );
    assert_eq!(
        probes_during(|| poll_once(&path, &mut trigger, tick(t0, 4))),
        0,
        "a probe that read the counters did not start the back-off"
    );
    col.close().unwrap();
}

// Review round 1 finding 4: a probe a pause interrupted uses up no back-off slot either.
#[test]
fn a_probe_a_pause_interrupted_does_not_use_up_its_back_off_slot() {
    let dir = TempDir::new("backoff-paused");
    let (path, col) = live_wal(&dir);
    let checkpointer = idle_checkpointer(&path);
    let shared = checkpointer.shared_arc();
    let t0 = Instant::now();
    let mut trigger = flushed_and_done(&path, t0, Some(&shared));
    let (report, polled, interrupted) = poll_with_an_interrupted_probe(
        &checkpointer,
        &path,
        &mut trigger,
        tick(t0, 1),
        Resume::AfterThePoll,
    );
    assert_the_pause_interrupted_the_probe(&report, interrupted);
    assert_eq!(polled, None);
    assert_eq!(
        probes_during(|| poll_once_with(&path, &mut trigger, tick(t0, 2), Some(&shared))),
        1,
        "a probe a pause interrupted used up the back-off slot"
    );
    drop(checkpointer);
    col.close().unwrap();
}

// Review round 1 finding 5, a measurement: whether a commit that reuses the WAL in place changes
// its signature depends on the platform (Windows may not update the mtime of a file SQLite holds
// open; Linux stamps it with a coarse clock tick). The test prints which it saw (`WAL-SIG-MEASURE`)
// and asserts what must hold either way: the commit is flushed one idle period after the trigger
// first sees it, through the signature or through the backlog behind the done one.
#[test]
fn an_in_place_commit_is_flushed_whether_or_not_it_changes_the_signature() {
    let dir = TempDir::new("in-place-measure");
    let (path, col) = live_wal(&dir);
    assert!(run_once(&path).unwrap().complete());
    let done = wal_signature(&path).unwrap();
    scratch_commit(&col);
    let after = wal_signature(&path).unwrap();
    assert_eq!(
        after.len, done.len,
        "the commit did not reuse the WAL in place"
    );
    assert!(backlog(&path) >= 1);
    eprintln!(
        "WAL-SIG-MEASURE ({}): an in-place commit {} the WAL signature",
        std::env::consts::OS,
        if after == done { "kept" } else { "changed" }
    );
    let t0 = Instant::now();
    let mut trigger = Trigger::new(Policy::default(), t0);
    trigger.record(Some(done), true, t0);
    assert!(poll_once(&path, &mut trigger, t0).is_none(), "not idle yet");
    assert!(
        poll_once(&path, &mut trigger, tick(t0, 20))
            .is_some_and(|r| r.as_ref().is_ok_and(Pass::complete)),
        "an in-place commit was not flushed"
    );
    col.close().unwrap();
}

// (6): the watched file is resolved like SQLite resolves it, also when SQLite reports no path.
#[cfg(unix)]
#[test]
fn the_watched_file_resolves_a_symlink_even_without_sqlites_path() {
    use super::sqlite::watched_file;
    let dir = TempDir::new("watched");
    std::fs::create_dir_all(dir.path("real")).unwrap();
    std::fs::create_dir_all(dir.path("link")).unwrap();
    let real = dir.path("real").join("collection.db");
    let link = dir.path("link").join("collection.db");
    drop(open(&real));
    std::os::unix::fs::symlink(&real, &link).unwrap();
    let real = std::fs::canonicalize(&real).unwrap();
    assert_eq!(watched_file(None, &link), real);
    assert_eq!(watched_file(Some(""), &link), real);
    assert_eq!(watched_file(link.to_str(), &link), real);
    // Nothing to resolve: absolute, as given.
    let missing = Path::new("missing-dir/collection.db");
    assert_eq!(
        watched_file(None, missing),
        std::path::absolute(missing).unwrap()
    );
}

// ---- PAUSE-DEADLINE-TEST: a pause whose pass never ends. ---------------------------------------
// The pause tests above all see the pass end in time. This one covers the production path where
// it does not: the pause gives up at its deadline, stays held anyway (no pass may start), and the
// backup's TRUNCATE after it stays bounded (4 attempts, then `checkpointBusy`) instead of hanging.
//
// The "pass" is a second connection the test registers itself, holding a read transaction that
// pins the WAL. An interrupt cannot end it (no statement is running), so while its registration is
// held the deadline is certain to be hit; the pause wait is cut to 50 ms so the test is quick.
// No duration is asserted (a loaded machine may take any time), and neither is `interrupts >= 1`:
// the deadline is computed before the pause takes the lock, so on a slow machine the first loop
// check may already be past it and no interrupt is sent, which is correct behaviour.
//
// Removing the deadline `break` in `Pause::new` makes this test hang (the pause waits forever for
// a registration only the test thread can drop), not fail; nextest's slow-test timeout catches it.

use super::checkpointer::trace;
use crate::error::AppErrorKind;

#[test]
fn a_pause_that_times_out_stays_held_and_the_backup_is_bounded() {
    let dir = TempDir::new("pause-deadline");
    let path = dir.path("collection.db");
    let _off = NoCheckpointer::new();
    let mut col = open(&path);
    col.storage.checkpointer = Some(idle_checkpointer(&path));
    let checkpointer = col.storage.checkpointer.as_ref().unwrap();
    let shared = checkpointer.shared_arc();
    shared.set_pause_wait(Duration::from_millis(50));
    make_scratch(&col);
    scratch_commit(&col);

    // The stuck pass: a reader pinned to the current WAL state, registered as running work.
    let stuck = rusqlite::Connection::open(&path).unwrap();
    stuck.execute_batch("BEGIN").unwrap();
    let _: i64 = stuck
        .query_row("SELECT count(*) FROM col", [], |r| r.get(0))
        .unwrap();
    let guard = shared.begin_work(stuck.get_interrupt_handle()).unwrap();
    // A frame past the reader's snapshot, so the TRUNCATE has something it cannot reset.
    scratch_commit(&col);

    // Part 1: the pause itself.
    let pause = checkpointer.pause();
    let report = pause.report();
    assert!(
        report.pass_was_running,
        "the pause did not see the registered pass: {report:?}"
    );
    assert!(
        report.deadline_hit,
        "the pause did not report its deadline: {report:?}"
    );
    assert!(checkpointer.is_paused(), "a timed-out pause is not held");
    let other = rusqlite::Connection::open(&path).unwrap();
    assert!(
        shared.begin_work(other.get_interrupt_handle()).is_none(),
        "a pass could start under a timed-out pause"
    );
    drop(pause);
    assert!(
        !checkpointer.is_paused(),
        "dropping the pause did not resume"
    );

    // Part 2: the backup's TRUNCATE behind the same stuck pass is bounded and fails busy.
    let _ = trace::take();
    let err = col.storage.checkpoint_truncate_counted().unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Conflict, "{err:?}");
    assert_eq!(
        err.details,
        Some(serde_json::json!({ "reason": "checkpointBusy" })),
        "{err:?}"
    );
    let t = trace::take();
    assert_eq!(t.attempts, 4, "the TRUNCATE is not bounded: {t:?}");
    assert!(
        t.pause.pass_was_running,
        "the backup's pause missed the pass: {t:?}"
    );
    assert!(
        t.pause.deadline_hit,
        "the backup's pause did not time out: {t:?}"
    );
    assert!(
        !checkpointer.is_paused(),
        "the backup left the checkpointer paused"
    );

    // Part 3: once the pass ends, the next backup needs one attempt and empties the WAL.
    stuck.execute_batch("COMMIT").unwrap();
    drop(guard);
    drop(stuck);
    assert_eq!(col.storage.checkpoint_truncate_counted().unwrap(), 1);
    let t = trace::take();
    assert!(
        !t.pause.pass_was_running,
        "a pass is still registered: {t:?}"
    );
    assert!(
        !t.pause.deadline_hit,
        "the pause timed out with no pass: {t:?}"
    );
    assert_eq!(len(&wal(&path)), 0);
    drop(other);
    col.close().unwrap();
}
