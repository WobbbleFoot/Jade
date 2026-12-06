//! P15.02 kill-during-write (gate G3). A child process (this test binary, re-executed) writes to
//! a collection and prints `ACK n` after each committed operation; the parent SIGKILLs it at
//! varied points, reopens the file and proves: SQLite integrity passes, Check Database finds
//! nothing, every acknowledged write is durable, and an in-flight operation is all-or-nothing.
//!
//! Unix only: the kill is `Child::kill` (SIGKILL), the harshest thing a crash can do short of
//! power loss. Power loss itself is covered by WAL + `synchronous` settings (ADR-0008).
#![cfg(unix)]
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

use jade_core::Collection;
use jade_core::collection::CollectionBuilder;
use jade_core::import_export::ImportAnkiPackageOptions;
use jade_core::notes::Note;
use jade_core::progress::{CancellationToken, JobContext};
use jade_core::scheduler::answering::CardAnswer;
use jade_core::scheduler::states::Rating;

const MODE_ENV: &str = "JADE_KILL_MODE";
const PATH_ENV: &str = "JADE_KILL_PATH";
const ABORT_ENV: &str = "JADE_KILL_ABORT_AT";

/// Libtest name of the worker, as `--exact` needs it: the module path inside the one `it`
/// binary (crate segment stripped) plus the function name. Tracks file moves automatically.
fn worker() -> String {
    let path = module_path!();
    let inner = path.split_once("::").map_or("", |(_, rest)| rest);
    format!("{inner}::data_safety_kill_worker")
}
const SEED_NOTES: usize = 40;

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../testkit/fixtures/parity/packages")
        .join(name)
}

fn scratch(tag: &str) -> PathBuf {
    let dir =
        Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("kill-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn open(path: &Path) -> Collection {
    CollectionBuilder::new(path).build().unwrap()
}

fn add_basic_note(col: &mut Collection, i: usize) {
    let nt = col.get_notetype_by_name("Basic").unwrap().unwrap();
    let deck = col.current_deck_id().unwrap();
    let mut note: Note = col.new_note(nt.id).unwrap();
    note.fields = vec![format!("front {i}"), format!("back {i}")];
    col.add_note(&mut note, deck).unwrap();
}

/// The child. Does nothing unless the parent set the environment, so a plain `cargo test` run
/// passes it trivially.
#[test]
fn data_safety_kill_worker() {
    let Ok(mode) = std::env::var(MODE_ENV) else {
        return;
    };
    let path = PathBuf::from(std::env::var(PATH_ENV).unwrap());
    let mut col = open(&path);
    match mode.as_str() {
        "add" => {
            println!("READY");
            let mut i = 0;
            loop {
                add_basic_note(&mut col, i);
                i += 1;
                println!("ACK {i}");
            }
        }
        "answer" => {
            println!("READY");
            let mut n = 0;
            let mut prev: Option<i64> = None;
            loop {
                let queued = col.get_queued_cards(1, false).unwrap();
                let Some(q) = queued.cards.first() else {
                    break;
                };
                // Strictly increasing answer times (FLAKE-KILL-LASTREVIEW). Two answers in the
                // same millisecond share a revlog id, so the second is bumped (Anki
                // `storage/revlog/add.sql`: `max(id) + 1`); when that crosses a second boundary,
                // its revlog id and `last_review_time` disagree and Check Database repairs the
                // card from the revlog (Anki `scheduler/fsrs/memory_state.rs:490`). That is
                // parity (pinned in `revlog_id_collision_parity.rs`), not damage from the kill.
                let now = col.now_millis().0;
                let at = prev.map_or(now, |p| now.max(p + 1));
                prev = Some(at);
                let answer = CardAnswer {
                    card_id: q.card.id,
                    current_state: q.states.current,
                    new_state: q.states.good,
                    rating: Rating::Good,
                    answered_at: jade_core::time::TimestampMillis(at),
                    milliseconds_taken: 1000,
                    custom_data: None,
                };
                col.answer_card(&answer).unwrap();
                n += 1;
                println!("ACK {n}");
            }
            println!("DONE");
        }
        "import" => {
            println!("READY");
            col.import_apkg(
                &fixture("latest.apkg"),
                ImportAnkiPackageOptions::default(),
                &JobContext::none(),
            )
            .unwrap();
            println!("DONE");
        }
        // Deterministic kill: abort (no unwinding, no rollback code runs) at the Nth progress
        // report the merge emits from inside its transaction.
        "import-abort" => {
            let at: u32 = std::env::var(ABORT_ENV).unwrap().parse().unwrap();
            let job = JobContext::new(CancellationToken::new(), move |p| {
                if p.label == "progress.importingNotes" && p.current == at {
                    println!("ABORTING");
                    std::process::abort();
                }
            });
            println!("READY");
            col.import_apkg(
                &fixture("latest.apkg"),
                ImportAnkiPackageOptions::default(),
                &job,
            )
            .unwrap();
            println!("DONE");
        }
        // PERF-BACKUP: forced backups back to back (snapshot under the lock, build and publish off
        // it), each acknowledged once its file is published.
        "backup" => {
            let folder = backup_folder(&path);
            println!("READY");
            let mut n = 0;
            loop {
                let job = col.start_backup(&folder, true).unwrap().unwrap();
                job.run(&JobContext::none()).unwrap();
                n += 1;
                println!("ACK {n}");
            }
        }
        other => panic!("unknown mode {other}"),
    }
}

/// Where the `backup` mode writes (beside the collection, one folder per collection file).
fn backup_folder(path: &Path) -> PathBuf {
    path.with_extension("backups")
}

struct Run {
    acked: usize,
    finished: bool,
}

/// Spawns the worker, waits for `READY`, lets it run until `acks` acknowledgements plus
/// `extra` of wall time, then kills it.
fn run_and_kill(mode: &str, path: &Path, acks: usize, extra: Duration) -> Run {
    let mut child = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", &worker(), "--nocapture", "--test-threads=1"])
        .env(MODE_ENV, mode)
        .env(PATH_ENV, path)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let (mut acked, mut ready, mut finished) = (0, false, false);
    for line in lines.by_ref() {
        let line = line.unwrap();
        if line.ends_with("READY") {
            ready = true;
            if acks == 0 {
                break;
            }
        } else if let Some(n) = line.strip_prefix("ACK ") {
            acked = n.parse().unwrap();
            if acked >= acks {
                break;
            }
        } else if line == "DONE" {
            finished = true;
            break;
        }
    }
    assert!(ready, "worker never became ready");
    std::thread::sleep(extra);
    let _ = child.kill();
    // Anything the child acknowledged between our last read and the kill still counts.
    for line in lines.by_ref().map_while(Result::ok) {
        if let Some(n) = line.strip_prefix("ACK ") {
            acked = n.parse().unwrap();
        } else if line == "DONE" {
            finished = true;
        }
    }
    child.wait().unwrap();
    Run { acked, finished }
}

/// Counts through a plain second connection (no core collations needed for counts).
fn count(path: &Path, sql: &str) -> i64 {
    rusqlite::Connection::open(path)
        .unwrap()
        .query_row(sql, [], |r| r.get(0))
        .unwrap()
}

/// Integrity as the app checks it at startup, plus Check Database finding nothing to repair.
///
/// The repair list must be empty: Anki's importer never touches `nextPos`, and Check Database
/// sets it silently (`dbcheck.rs` `update_next_new_position`; owner answer A-DBCHECK).
fn assert_healthy(path: &Path) -> &Path {
    let mut col = open(path);
    let out = col.check_database(&JobContext::none()).unwrap().output;
    assert!(out.integrity_ok, "{:?}", out.problems);
    assert_eq!(
        out.problems,
        Vec::<(String, u32)>::new(),
        "unexpected repairs"
    );
    drop(col);
    path
}

#[test]
fn data_safety_kill_during_add_note_keeps_every_acknowledged_note() {
    let dir = scratch("add");
    for (round, (acks, extra_ms)) in [(0, 0), (1, 0), (3, 2), (10, 0), (25, 1), (60, 3)]
        .into_iter()
        .enumerate()
    {
        let path = dir.join(format!("c{round}.anki2"));
        drop(open(&path));
        let base = count(&path, "SELECT count() FROM notes");
        let run = run_and_kill("add", &path, acks, Duration::from_millis(extra_ms));
        let path_h = assert_healthy(&path);
        let notes = count(path_h, "SELECT count() FROM notes") - base;
        let cards = count(path_h, "SELECT count() FROM cards");
        let acked = i64::try_from(run.acked).unwrap();
        // Durable: nothing acknowledged is lost. Atomic: at most one write was in flight.
        assert!(
            notes >= acked,
            "round {round}: lost writes ({notes} < {acked})"
        );
        assert!(notes <= acked + 1, "round {round}: implausible {notes}");
        assert_eq!(
            cards, notes,
            "round {round}: a note without its card, or the reverse"
        );
    }
}

#[test]
fn data_safety_kill_during_answer_keeps_revlog_and_cards_consistent() {
    let dir = scratch("answer");
    for (round, (acks, extra_ms)) in [(0, 0), (1, 0), (5, 1), (20, 0)].into_iter().enumerate() {
        let path = dir.join(format!("c{round}.anki2"));
        {
            let mut col = open(&path);
            for i in 0..SEED_NOTES {
                add_basic_note(&mut col, i);
            }
        }
        let run = run_and_kill("answer", &path, acks, Duration::from_millis(extra_ms));
        let path_h = assert_healthy(&path);
        let revlog = count(path_h, "SELECT count() FROM revlog");
        let reps = count(path_h, "SELECT coalesce(sum(reps), 0) FROM cards");
        let acked = i64::try_from(run.acked).unwrap();
        assert!(
            revlog >= acked,
            "round {round}: lost answers ({revlog} < {acked})"
        );
        // An answer writes the card and its revlog row in one transaction: they agree exactly.
        assert_eq!(
            revlog, reps,
            "round {round}: revlog and card reps disagree after the kill"
        );
    }
}

/// PERF-BACKUP: SIGKILL at varied moments of a backup (snapshot, build, fsync, link, thinning)
/// never leaves a `backup-*.colpkg` that does not restore, never harms the live collection, and
/// the next backup still works. The delay of round `i` is a fixed function of `i`, so a reduced
/// run is a prefix of the full one.
#[test]
fn data_safety_kill_during_backup_never_leaves_a_broken_backup() {
    let dir = scratch("backup");
    let rounds = crate::heavy::scale(60, 6);
    let seeded = i64::try_from(SEED_NOTES).unwrap();
    let mut acknowledged = 0;
    for round in 0..rounds {
        let path = dir.join(format!("c{round}.anki2"));
        {
            let mut col = open(&path);
            for i in 0..SEED_NOTES {
                add_basic_note(&mut col, i);
            }
        }
        let folder = backup_folder(&path);
        let delay_ms = (round * 53) % 320;
        let run = run_and_kill("backup", &path, 0, Duration::from_millis(delay_ms));
        acknowledged += run.acked;

        // The live collection is healthy and complete.
        assert_healthy(&path);
        assert_eq!(count(&path, "SELECT count() FROM notes"), seeded);

        // Every published backup is whole: it restores and the restored collection is clean.
        let published = jade_core::backup::list_backups(&folder).unwrap();
        assert!(
            published.len() >= run.acked,
            "round {round}: {} backups for {} acknowledged",
            published.len(),
            run.acked
        );
        for (i, backup) in published.iter().enumerate() {
            let target = dir.join(format!("r{round}-{i}.anki2"));
            let media = dir.join(format!("r{round}-{i}.media"));
            let backup_path = Path::new(&backup.path);
            jade_core::import_export::import_colpkg(
                backup_path,
                &target,
                &media,
                backup_path,
                jade_core::time::TimestampSecs(0),
                &JobContext::none(),
            )
            .unwrap_or_else(|e| panic!("round {round}: backup {} unusable: {e:?}", backup.path));
            assert_healthy(&target);
            assert_eq!(
                count(&target, "SELECT count() FROM notes"),
                seeded,
                "round {round}: backup {} is incomplete",
                backup.path
            );
        }

        // The next backup (a new process) works and sweeps nothing it should keep.
        let mut col = open(&path);
        let next = col.maybe_backup(&folder, true).unwrap().unwrap();
        assert!(next.exists());
        assert_eq!(
            jade_core::backup::list_backups(&folder).unwrap().len(),
            published.len() + 1
        );
    }
    eprintln!("backup kill: {rounds} rounds, {acknowledged} backups acknowledged before a kill");
}

#[test]
fn data_safety_kill_during_import_is_all_or_nothing() {
    let dir = scratch("import");
    // Reference: what a completed import leaves behind.
    let full = {
        let path = dir.join("full.anki2");
        let mut col = open(&path);
        let before = count(&path, "SELECT count() FROM notes");
        col.import_apkg(
            &fixture("latest.apkg"),
            ImportAnkiPackageOptions::default(),
            &JobContext::none(),
        )
        .unwrap();
        (before, count(&path, "SELECT count() FROM notes"))
    };
    assert!(full.1 > full.0, "fixture imports notes");
    let mut saw_unfinished = false;
    for (round, delay_ms) in [0u64, 1, 2, 4, 8, 16, 32, 64, 2000].into_iter().enumerate() {
        let path = dir.join(format!("c{round}.anki2"));
        drop(open(&path));
        let run = run_and_kill("import", &path, 0, Duration::from_millis(delay_ms));
        // The 2000 ms round lets the import finish (committed) before the kill.
        // Committed or rolled back, Check Database finds nothing to repair.
        let path_h = assert_healthy(&path);
        let notes = count(path_h, "SELECT count() FROM notes");
        assert!(
            notes == full.0 || notes == full.1,
            "round {round}: half-imported collection ({notes} notes; empty {}, full {})",
            full.0,
            full.1
        );
        saw_unfinished |= !run.finished;
        let cards = count(path_h, "SELECT count() FROM cards");
        let orphans = count(
            path_h,
            "SELECT count() FROM cards WHERE nid NOT IN (SELECT id FROM notes)",
        );
        assert_eq!(
            orphans, 0,
            "round {round}: {cards} cards, orphans after kill"
        );
    }
    // Not a hard requirement of the product, but the test is only meaningful if we really
    // killed something mid-flight at least once on this machine.
    eprintln!("import kill: interrupted at least once = {saw_unfinished}");
}

/// A finished import leaves what Anki leaves (`nextPos` untouched, filtered cards with their
/// negative dues); Check Database then reports no repair at all.
#[test]
fn data_safety_completed_import_needs_no_repair() {
    let path = scratch("complete").join("c.anki2");
    let mut col = open(&path);
    col.import_apkg(
        &fixture("latest.apkg"),
        ImportAnkiPackageOptions::default(),
        &JobContext::none(),
    )
    .unwrap();
    drop(col);
    assert_healthy(&path);
}

/// Process death at every note boundary inside the import transaction leaves the collection
/// exactly as it was before the import: no notes, cards, revlog rows or config changes.
#[test]
fn data_safety_abort_at_each_import_step_rolls_everything_back() {
    let dir = scratch("abort");
    let tables = ["notes", "cards", "revlog", "config"];
    for at in 0..5u32 {
        let path = dir.join(format!("c{at}.anki2"));
        drop(open(&path));
        let counts = |p: &Path| -> Vec<i64> {
            tables
                .iter()
                .map(|t| count(p, &format!("SELECT count() FROM {t}")))
                .collect()
        };
        let before = counts(&path);
        let out = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", &worker(), "--nocapture", "--test-threads=1"])
            .env(MODE_ENV, "import-abort")
            .env(PATH_ENV, &path)
            .env(ABORT_ENV, at.to_string())
            .output()
            .unwrap();
        let stdout = String::from_utf8_lossy(&out.stdout);
        assert!(
            stdout.contains("ABORTING"),
            "step {at} never reached: {stdout}"
        );
        assert!(!out.status.success());
        assert_healthy(&path);
        assert_eq!(
            before,
            counts(&path),
            "abort at note {at} left a partial import"
        );
    }
}

/// Proof that the harness really kills a real worker: `--exact` matched exactly one test (an ack
/// arrived), the child died by SIGKILL, and its pid is gone. Red with a wrong worker name.
#[test]
fn data_safety_kill_really_kills_a_child_process() {
    use std::os::unix::process::ExitStatusExt;
    let path = scratch("proof").join("c.anki2");
    drop(open(&path));
    let mut child = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", &worker(), "--nocapture", "--test-threads=1"])
        .env(MODE_ENV, "add")
        .env(PATH_ENV, &path)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let pid = child.id();
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let mut acked = 0;
    for line in lines.by_ref() {
        if line.unwrap().starts_with("ACK ") {
            acked += 1;
            break;
        }
    }
    assert!(
        acked >= 1,
        "no ack: worker name {:?} matched no test",
        worker()
    );
    child.kill().unwrap();
    let status = child.wait().unwrap();
    assert_eq!(
        status.signal(),
        Some(9),
        "not killed by SIGKILL: {status:?}"
    );
    assert!(
        !Path::new(&format!("/proc/{pid}")).exists() || cfg!(not(target_os = "linux")),
        "child pid {pid} still exists"
    );
}
