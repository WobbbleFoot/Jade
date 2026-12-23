//! PERF-BACKUP probe (ignored): how long a backup holds the collection, at 200k cards.
//!
//! ```text
//! JADE_HEAVY_CASES=full cargo test -p jade-core --release --lib perf_bench -- --ignored --nocapture
//! ```
//!
//! Without `JADE_HEAVY_CASES=full` the collection has a tenth of the cards and nothing is
//! asserted. It prints `lock_ms` (the part under the collection lock: `start_backup`), `job_ms`
//! (the off-lock part), and for comparison `live_ms` (the old way: export from the live
//! collection, all of it under the lock). Peak RSS comes from `/proc/self/status` (Linux).
//!
//! PERF-CHECKPOINT R2: every backup also prints a `perf_bench trace` line (plan, pause, TRUNCATE
//! and copy times, the WAL counters before and after the pause, every pass the checkpointer
//! finished, the load and the I/O pressure). `JADE_BENCH_UNAIDED=1` adds a second arm in the
//! same run: the same fill with the checkpointer stopped, then one TRUNCATE alone (`t0`);
//! `JADE_BENCH_UNAIDED_FIRST=1` runs that arm first, so disk noise cancels across paired runs.

use std::time::{Duration, Instant};

use super::*;
use crate::collection::CollectionBuilder;
use crate::import_export::package::test_writer::TestDir;
use crate::time::FixedClock;

const FULL_CARDS: u64 = 200_000;

/// Peak resident set in MiB since the last [`reset_peak`] (0 where /proc is missing).
fn peak_rss_mib() -> u64 {
    std::fs::read_to_string("/proc/self/status")
        .ok()
        .and_then(|s| {
            s.lines()
                .find_map(|l| l.strip_prefix("VmHWM:"))
                .and_then(|l| l.trim().trim_end_matches("kB").trim().parse::<u64>().ok())
        })
        .map_or(0, |kib| kib / 1024)
}

fn reset_peak() {
    // "5" resets the high-water mark (Linux >= 4.0); ignored elsewhere.
    let _ = std::fs::write("/proc/self/clear_refs", "5");
}

/// `load1=<1-minute load> psi_io_some_avg10=<share of 10 s with a task stalled on I/O>` (Linux).
fn sys_snapshot() -> String {
    let load = std::fs::read_to_string("/proc/loadavg")
        .ok()
        .and_then(|s| s.split_whitespace().next().map(str::to_owned))
        .unwrap_or_else(|| "n/a".into());
    let psi = std::fs::read_to_string("/proc/pressure/io")
        .ok()
        .and_then(|s| {
            s.lines()
                .find(|l| l.starts_with("some"))
                .and_then(|l| l.split_whitespace().find_map(|w| w.strip_prefix("avg10=")))
                .map(str::to_owned)
        })
        .unwrap_or_else(|| "n/a".into());
    format!("load1={load} psi_io_some_avg10={psi}")
}

fn fmt_frames(frames: Option<crate::storage::WalFrames>) -> String {
    frames.map_or_else(
        || "n/a".into(),
        |f| format!("{}/{}", f.mx_frame, f.n_backfill),
    )
}

/// One `perf_bench trace` line from the trace the last `start_backup` left on this thread.
fn print_trace(arm: &str, lock_ms: u128, sys_before: &str, sys_after: &str) {
    let t = crate::storage::checkpointer_trace::take();
    let passes: Vec<String> = t
        .passes
        .iter()
        .map(|p| {
            format!(
                "{:.0}:{}:{}",
                ms(p.duration),
                u8::from(p.ok),
                u8::from(p.complete)
            )
        })
        .collect();
    println!(
        "perf_bench trace arm={arm} lock_ms={lock_ms} plan_ms={:.1} pause_ms={:.1} \
         pass_was_running={} interrupts={} deadline_hit={} frames_before_pause(mx/backfill)={} \
         frames_after_pause={} truncate_ms={:.1} attempts={} copy_ms={:.1} passes(ms:ok:complete)=[{}] \
         interrupts_total={} before: {sys_before} after: {sys_after}",
        ms(t.plan),
        ms(t.pause.waited),
        t.pause.pass_was_running,
        t.pause.interrupts,
        t.pause.deadline_hit,
        fmt_frames(t.frames_before_pause),
        fmt_frames(t.frames_after_pause),
        ms(t.truncate),
        t.attempts,
        ms(t.copy),
        passes.join(","),
        t.interrupts_sent_total,
    );
}

/// `cards` cards (two per note), 1.6 revlog rows per card, written with plain SQL. Returns how
/// long the final COMMIT took: with the backstop autocheckpoint on, that is where the flush of a
/// big write lands (PERF-CHECKPOINT R2).
fn fill(col: &Collection, cards: u64) -> Duration {
    let cards = i64::try_from(cards).unwrap();
    let notes = cards / 2;
    let mid = col
        .get_notetype_by_name("Basic (and reversed card)")
        .unwrap()
        .unwrap()
        .id
        .0;
    let revlog = cards * 8 / 5;
    let db = col.storage.db();
    db.execute_batch("BEGIN").unwrap();
    db.execute(
        "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?1) \
         INSERT INTO notes (id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data) \
         SELECT 1600000000000 + i, 'g' || i, ?2, 1700000000, 0, '', \
         'front ' || i || char(31) || 'back ' || i, 'front ' || i, i, 0, '' FROM n",
        rusqlite::params![notes, mid],
    )
    .unwrap();
    db.execute(
        "INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, \
         lapses, left, odue, odid, flags, data) \
         SELECT notes.id * 4 + o.ord, notes.id, 1, o.ord, 1700000000, 0, 2, 2, 1 + notes.id % 90, \
         10, 2500, 5, 0, 0, 0, 0, 0, '{}' \
         FROM notes, (SELECT 0 AS ord UNION ALL SELECT 1) AS o",
        [],
    )
    .unwrap();
    db.execute(
        "WITH RECURSIVE r(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM r WHERE i < ?1) \
         INSERT INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) \
         SELECT 1650000000000 + i, (1600000000001 + i % ?2) * 4 + i % 2, 0, 3, 10, 5, 2500, \
         4000, 1 FROM r",
        rusqlite::params![revlog - 1, notes],
    )
    .unwrap();
    let committing = Instant::now();
    db.execute_batch("COMMIT").unwrap();
    committing.elapsed()
}

// Not timed: the generator writes the shape the audit measured (2 cards per note, 1.6 revlog
// rows per card), and a backup of it restores.
#[test]
fn perf_bench_fill_builds_the_expected_rows() {
    let dir = TestDir::new();
    let mut col = CollectionBuilder::new(dir.file("col.anki2"))
        .clock(std::sync::Arc::new(FixedClock::at_secs(1_795_694_400)))
        .build()
        .unwrap();
    fill(&col, 1_000);
    let count = |table: &str| -> i64 {
        col.storage
            .db()
            .query_row(&format!("SELECT count() FROM {table}"), [], |r| r.get(0))
            .unwrap()
    };
    assert_eq!(count("notes"), 500);
    assert_eq!(count("cards"), 1_000);
    assert_eq!(count("revlog"), 1_600);
    let orphans: i64 = col
        .storage
        .db()
        .query_row(
            "SELECT count() FROM revlog WHERE cid NOT IN (SELECT id FROM cards)",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(orphans, 0, "every revlog row belongs to a card");
    let job = col
        .start_backup(&dir.file("backups"), true)
        .unwrap()
        .unwrap();
    assert!(job.run(&JobContext::none()).unwrap().exists());
}

/// The arm that is under test: the shipped settings (the checkpointer thread runs), one fill, then
/// a backup straight away. Returns `lock_ms`.
fn aided_arm(cards: u64) -> u128 {
    let dir = TestDir::new();
    let clock = std::sync::Arc::new(FixedClock::at_secs(1_795_694_400));
    let mut col = CollectionBuilder::new(dir.file("col.anki2"))
        .clock(clock)
        .build()
        .unwrap();
    let fill_ms = ms(fill(&col, cards));
    let folder = dir.file("backups");
    let frames_after_fill = col.storage.trace_wal_frames();
    let wal_after_fill = wal_mib(&dir.file("col.anki2"));

    reset_peak();
    let sys_before = sys_snapshot();
    let started = Instant::now();
    let job = col.start_backup(&folder, true).unwrap().unwrap();
    let lock_ms = started.elapsed().as_millis();
    let sys_after = sys_snapshot();
    println!(
        "perf_bench trace arm=aided after_fill fill_commit_ms={fill_ms:.0} frames(mx/backfill)={} wal_mib={wal_after_fill:.1}",
        fmt_frames(frames_after_fill)
    );
    print_trace("aided", lock_ms, &sys_before, &sys_after);
    let started = Instant::now();
    let path = job.run(&JobContext::none()).unwrap();
    let job_ms = started.elapsed().as_millis();
    let job_rss = peak_rss_mib();
    let size_mib = std::fs::metadata(&path).unwrap().len() / (1024 * 1024);

    // The old way: the same pipeline, but exporting from the live collection under the lock.
    reset_peak();
    let started = Instant::now();
    let plan = col
        .plan_backup(&folder, true, BackupLimits::default(), false)
        .unwrap()
        .unwrap();
    col.backup_live(plan).unwrap();
    let live_ms = started.elapsed().as_millis();
    let live_rss = peak_rss_mib();

    println!(
        "perf_bench backup cards={cards} lock_ms={lock_ms} job_ms={job_ms} job_peak_rss_mib={job_rss} \
         live_ms={live_ms} live_peak_rss_mib={live_rss} colpkg_mib={size_mib}"
    );
    lock_ms
}

/// The comparison arm (`JADE_BENCH_UNAIDED=1`): the same fill with no checkpointer thread, then
/// one TRUNCATE alone. This is what a single unaided flush costs on this disk right now.
fn unaided_arm(cards: u64) -> u128 {
    let dir = TestDir::new();
    let clock = std::sync::Arc::new(FixedClock::at_secs(1_795_694_400));
    let mut col = CollectionBuilder::new(dir.file("col.anki2"))
        .clock(clock)
        .build()
        .unwrap();
    col.storage.stop_checkpointer_for_bench();
    // No commit-time autocheckpoint either (the 10 000-page backstop would flush the fill inside
    // its own COMMIT and leave the TRUNCATE nothing to do): the TRUNCATE below is one whole flush.
    col.storage
        .db()
        .execute_batch("PRAGMA wal_autocheckpoint = 0")
        .unwrap();
    let fill_ms = ms(fill(&col, cards));
    let frames_after_fill = col.storage.trace_wal_frames();
    let wal_after_fill = wal_mib(&dir.file("col.anki2"));
    let sys_before = sys_snapshot();
    let started = Instant::now();
    let attempts = col.storage.checkpoint_truncate_counted().unwrap();
    let t0_ms = started.elapsed().as_millis();
    let sys_after = sys_snapshot();
    println!(
        "perf_bench trace arm=unaided cards={cards} t0_ms={t0_ms} fill_commit_ms={fill_ms:.0} attempts={attempts} \
         frames_after_fill(mx/backfill)={} wal_mib={wal_after_fill:.1} before: {sys_before} after: {sys_after}",
        fmt_frames(frames_after_fill)
    );
    t0_ms
}

#[test]
#[ignore = "benchmark: run with --release --ignored --nocapture (see the module doc)"]
fn perf_bench_backup_lock_time() {
    let cards = crate::heavy_cases::scale(FULL_CARDS, 2_000);
    let flag = |name: &str| std::env::var(name).is_ok_and(|v| v == "1");
    let (unaided, unaided_first) = (flag("JADE_BENCH_UNAIDED"), flag("JADE_BENCH_UNAIDED_FIRST"));
    println!("perf_bench trace start {}", sys_snapshot());
    let mut t0_ms = None;
    if unaided && unaided_first {
        t0_ms = Some(unaided_arm(cards));
    }
    let lock_ms = aided_arm(cards);
    if unaided && !unaided_first {
        t0_ms = Some(unaided_arm(cards));
    }
    if let Some(t0_ms) = t0_ms {
        let allowed = t0_ms as f64 * 1.3 + 50.0;
        println!(
            "perf_bench trace pair order={} lock_ms={lock_ms} t0_ms={t0_ms} allowed_ms={allowed:.0} within={}",
            if unaided_first {
                "unaided-first"
            } else {
                "aided-first"
            },
            (lock_ms as f64) <= allowed
        );
    }
    if crate::heavy_cases::is_full(FULL_CARDS) {
        assert!(lock_ms <= 1_000, "lock held {lock_ms} ms at {cards} cards");
    }
}

// BACKUP-PEAK-MEMORY probe: the peak RSS of a `.colpkg` export (the backup path) of `N` cards
// (`JADE_BENCH_EXPORT_CARDS`, default 20 000), and the output's sha256, whole and per zip entry
// (the dummy `collection.anki2` has a random guid, so the whole file differs between runs; with
// `JADE_BENCH_EXPORT_SRC` the other entries are comparable across builds).
//
// ```text
// TMPDIR=<dir on a real disk> JADE_BENCH_EXPORT_CARDS=20000 JADE_BENCH_EXPORT_SRC=<file> \
//   cargo test -p jade-core --release --lib export_peak_rss -- --ignored --nocapture
// ```

/// `sha256sum` of `bytes` (Linux coreutils; "n/a" where it is missing).
fn sha256_hex(bytes: &[u8]) -> String {
    use std::io::Write as _;
    let Ok(mut child) = std::process::Command::new("sha256sum")
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .spawn()
    else {
        return "n/a".into();
    };
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(bytes).unwrap();
    }
    let out = child.wait_with_output().unwrap();
    String::from_utf8_lossy(&out.stdout)
        .split_whitespace()
        .next()
        .unwrap_or("n/a")
        .to_owned()
}

#[test]
#[ignore = "benchmark: run with --release --ignored --nocapture (see the comment above)"]
fn export_peak_rss() {
    let cards = std::env::var("JADE_BENCH_EXPORT_CARDS")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(20_000);
    let dir = TestDir::new();
    let db = dir.file("col.anki2");
    let open = || {
        CollectionBuilder::new(&db)
            .clock(std::sync::Arc::new(FixedClock::at_secs(1_795_694_400)))
            .build()
            .unwrap()
    };
    // `JADE_BENCH_EXPORT_SRC`: a saved source collection, so two builds export the same rows
    // (a fresh collection's stock note types get random field and template ids). Missing, it
    // is filled and saved there; measure only the runs that copy it.
    let src = std::env::var_os("JADE_BENCH_EXPORT_SRC").map(PathBuf::from);
    let mut col = match &src {
        Some(src) if src.exists() => {
            std::fs::copy(src, &db).unwrap();
            println!("export_peak_rss source=copied {}", src.display());
            open()
        }
        _ => {
            let col = open();
            fill(&col, cards);
            if let Some(src) = &src {
                col.close().unwrap();
                std::fs::copy(&db, src).unwrap();
                println!(
                    "export_peak_rss source=filled+saved {} (don't compare this run's peak)",
                    src.display()
                );
                open()
            } else {
                println!("export_peak_rss source=filled");
                col
            }
        }
    };
    let out = dir.file("export.colpkg");

    reset_peak();
    let started = Instant::now();
    col.export_colpkg(&out, false, false, &JobContext::none())
        .unwrap();
    let export_ms = started.elapsed().as_millis();
    let peak = peak_rss_mib();

    let bytes = std::fs::read(&out).unwrap();
    println!(
        "export_peak_rss cards={cards} peak_rss_mib={peak} export_ms={export_ms} bytes={} sha256={}",
        bytes.len(),
        sha256_hex(&bytes)
    );
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).unwrap();
        let mut data = Vec::new();
        std::io::Read::read_to_end(&mut entry, &mut data).unwrap();
        println!(
            "export_peak_rss entry name={} bytes={} sha256={}",
            entry.name().unwrap(),
            data.len(),
            sha256_hex(&data)
        );
    }
    col.close().unwrap();
    // `dir` (collection and package) is removed on drop.
}

// PERF-CHECKPOINT probe: what an answer costs while the WAL fills, before (SQLite's default
// 1000-page autocheckpoint inside COMMIT, no size limit, no thread) and after (the background
// PASSIVE checkpointer), on the same 200k-card file. Also the WAL size when a backup starts,
// the backup's lock time, and the first answer after one big write.
//
// ```text
// JADE_HEAVY_CASES=full cargo test -p jade-core --release --lib perf_bench_answer -- --ignored --nocapture
// ```
//
// `JADE_BENCH_PACE_MS` (default 0) sleeps between answers: 2100 lets the idle trigger fire
// between answers the way real use does (it is also an adversarial alignment with the 2 s idle
// trigger: a known limit); 0 is the worst case (the size trigger alone). `JADE_BENCH_ANSWERS`
// sets the answer count (default 500) and `JADE_BENCH_SETTLE_MS` the wait between the big
// write and the backup (default 0).
//
// TIMING NEEDS A REAL DISK: run with `TMPDIR` on one (for example under `$HOME`). `/tmp` is often
// tmpfs, where fsync is free and no checkpoint stall shows at all.

/// What one measured session reports.
struct AnswerStats {
    label: &'static str,
    answers: usize,
    max_ms: f64,
    p99_ms: f64,
    mean_ms: f64,
    over_10ms: usize,
    big_write_ms: f64,
    first_after_big_ms: f64,
    wal_before_backup_mib: f64,
    backup_lock_ms: u128,
    backup_busy: bool,
    /// Passes the checkpointer thread started while the answers ran (0 with the thread off).
    passes_in_window: u32,
}

fn ms(d: Duration) -> f64 {
    d.as_secs_f64() * 1000.0
}

fn wal_mib(db: &Path) -> f64 {
    let mut name = db.as_os_str().to_os_string();
    name.push("-wal");
    std::fs::metadata(PathBuf::from(name)).map_or(0.0, |m| m.len() as f64 / (1024.0 * 1024.0))
}

/// Opens the file at `db`, answers `answers` cards (timing each `answer_card`), does one big
/// write, answers once more, then starts a backup. `baseline` restores the old settings.
fn measure(db: &Path, backups: &Path, answers: usize, baseline: bool) -> AnswerStats {
    let pace = std::env::var("JADE_BENCH_PACE_MS")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(0);
    let clock = std::sync::Arc::new(FixedClock::at_secs(1_795_694_400));
    let mut col = CollectionBuilder::new(db)
        .clock(clock.clone())
        .build()
        .unwrap();
    if baseline {
        col.storage.stop_checkpointer_for_bench();
        col.storage
            .db()
            .execute_batch("PRAGMA wal_autocheckpoint = 1000; PRAGMA journal_size_limit = -1;")
            .unwrap();
    }
    let ids: Vec<i64> = col
        .storage
        .db()
        // Scattered cards, like real study: neighbouring ids would share b-tree pages, and a
        // checkpoint of a WAL that rewrote the same few pages is cheap and hides the stall.
        .prepare(
            "SELECT id FROM cards WHERE type = 2 ORDER BY (id / 4 * 7919) % 100003, id LIMIT ?1",
        )
        .unwrap()
        .query_map([i64::try_from(answers + 1).unwrap()], |r| r.get(0))
        .unwrap()
        .collect::<std::result::Result<_, _>>()
        .unwrap();
    // `answers` timed answers plus the one after the big write, each on its own review card.
    assert!(
        ids.len() > answers,
        "JADE_BENCH_ANSWERS={answers} needs {} review cards, the collection has {}",
        answers + 1,
        ids.len()
    );
    let answer_one = |col: &mut Collection, id: i64| -> Duration {
        clock.advance_secs(1);
        let card_id = crate::ids::CardId(id);
        let states = col.get_scheduling_states(card_id).unwrap();
        let answer = crate::scheduler::answering::CardAnswer {
            card_id,
            current_state: states.current,
            new_state: states.good,
            rating: crate::scheduler::states::Rating::Good,
            answered_at: col.now_millis(),
            milliseconds_taken: 3_000,
            custom_data: None,
        };
        let started = Instant::now();
        col.answer_card(&answer).unwrap();
        started.elapsed()
    };
    let mut times: Vec<Duration> = Vec::with_capacity(answers);
    let sys_start = sys_snapshot();
    let passes_before = col.storage.trace_passes_started();
    for id in ids.iter().take(answers) {
        times.push(answer_one(&mut col, *id));
        if pace > 0 {
            std::thread::sleep(Duration::from_millis(pace));
        }
    }
    let passes_in_window = col.storage.trace_passes_started() - passes_before;
    println!(
        "perf_bench trace answers={} passes_started_in_window={passes_in_window} start: {sys_start} end: {}",
        if baseline { "before" } else { "after" },
        sys_snapshot()
    );
    times.sort();
    let at = |q: f64| -> f64 {
        let idx = ((times.len() as f64 * q).ceil() as usize).clamp(1, times.len()) - 1;
        ms(times[idx])
    };
    let mean = times.iter().map(|d| ms(*d)).sum::<f64>() / times.len() as f64;
    let over_10ms = times
        .iter()
        .filter(|d| **d > Duration::from_millis(10))
        .count();

    // One big write (what an import or a bulk edit leaves), then the next answer.
    let started = Instant::now();
    col.storage
        .db()
        .execute_batch("UPDATE cards SET mod = mod + 1")
        .unwrap();
    let big_write_ms = ms(started.elapsed());
    let first_after_big_ms = ms(answer_one(&mut col, ids[answers]));

    // `JADE_BENCH_SETTLE_MS` (default 0): time between the big write and the backup. The
    // periodic backup runs minutes after a write; 0 is the worst case (no pass could run yet).
    let settle = std::env::var("JADE_BENCH_SETTLE_MS")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(0);
    if settle > 0 {
        std::thread::sleep(Duration::from_millis(settle));
    }
    let wal_before_backup_mib = wal_mib(db);
    let sys_before = sys_snapshot();
    let started = Instant::now();
    let (backup_busy, backup_lock_ms) = match col.start_backup(backups, true) {
        Ok(_job) => (false, started.elapsed().as_millis()),
        Err(err) => (
            err.details
                .as_ref()
                .is_some_and(|d| d["reason"] == "checkpointBusy"),
            started.elapsed().as_millis(),
        ),
    };
    print_trace(
        if baseline {
            "answer-before"
        } else {
            "answer-after"
        },
        backup_lock_ms,
        &sys_before,
        &sys_snapshot(),
    );
    let stats = AnswerStats {
        label: if baseline { "before" } else { "after" },
        answers,
        max_ms: ms(*times.last().unwrap()),
        p99_ms: at(0.99),
        mean_ms: mean,
        over_10ms,
        big_write_ms,
        first_after_big_ms,
        wal_before_backup_mib,
        backup_lock_ms,
        backup_busy,
        passes_in_window,
    };
    col.close().unwrap();
    stats
}

fn print_stats(s: &AnswerStats) {
    println!(
        "perf_bench checkpoint {} answers={} max_ms={:.2} p99_ms={:.2} mean_ms={:.3} over_10ms={} \
         big_write_ms={:.1} first_after_big_ms={:.2} wal_before_backup_mib={:.2} \
         backup_lock_ms={} checkpoint_busy={} passes_in_answer_window={}",
        s.label,
        s.answers,
        s.max_ms,
        s.p99_ms,
        s.mean_ms,
        s.over_10ms,
        s.big_write_ms,
        s.first_after_big_ms,
        s.wal_before_backup_mib,
        s.backup_lock_ms,
        s.backup_busy,
        s.passes_in_window
    );
}

/// Builds the collection once, closes it (FULL checkpoint: a clean file), copies it, and measures
/// the old settings on one copy and the new on the other.
fn run_answer_probe(cards: u64, answers: usize) -> (AnswerStats, AnswerStats) {
    // Checked before the (long) fill: no timed answer has no statistics, and every answer needs
    // its own card (`measure` checks the exact review-card count).
    assert!(
        answers >= 1 && u64::try_from(answers).is_ok_and(|n| n < cards),
        "JADE_BENCH_ANSWERS={answers} must be at least 1 and below the card count ({cards})"
    );
    let dir = TestDir::new();
    let base = dir.file("base.anki2");
    let col = CollectionBuilder::new(&base)
        .clock(std::sync::Arc::new(FixedClock::at_secs(1_795_694_400)))
        .build()
        .unwrap();
    fill(&col, cards);
    col.close().unwrap();
    let before_db = dir.file("before.anki2");
    let after_db = dir.file("after.anki2");
    std::fs::copy(&base, &before_db).unwrap();
    std::fs::copy(&base, &after_db).unwrap();
    let before = measure(&before_db, &dir.file("b-before"), answers, true);
    let after = measure(&after_db, &dir.file("b-after"), answers, false);
    (before, after)
}

// Not timed: the probe runs end to end on a small collection.
// A bad `JADE_BENCH_ANSWERS` stops with a clear message before the fill, not an index panic
// after it.
#[test]
#[should_panic(expected = "JADE_BENCH_ANSWERS=0 must be at least 1")]
fn perf_bench_answer_probe_refuses_zero_answers() {
    let _ = run_answer_probe(1_000, 0);
}

#[test]
#[should_panic(expected = "JADE_BENCH_ANSWERS=1000 must be at least 1 and below the card count")]
fn perf_bench_answer_probe_refuses_more_answers_than_cards() {
    let _ = run_answer_probe(1_000, 1_000);
}

#[test]
fn perf_bench_answer_probe_runs_at_small_scale() {
    let (before, after) = run_answer_probe(1_000, 20);
    assert_eq!(before.answers, 20);
    assert_eq!(after.answers, 20);
}

#[test]
#[ignore = "benchmark: run with --release --ignored --nocapture (see the comment above)"]
fn perf_bench_answer_latency_wal_and_backup_lock() {
    let cards = crate::heavy_cases::scale(FULL_CARDS, 2_000);
    // `JADE_BENCH_ANSWERS` overrides the count (the paced variant needs far fewer).
    let answers = std::env::var("JADE_BENCH_ANSWERS")
        .ok()
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(if crate::heavy_cases::is_full(FULL_CARDS) {
            500
        } else {
            50
        });
    let (before, after) = run_answer_probe(cards, answers);
    println!("perf_bench checkpoint cards={cards}");
    print_stats(&before);
    print_stats(&after);
}

// CHECK-DB-BACKUP: how long Check Database holds the collection, part by part. Same command as
// above, filter `perf_bench_check_database_hold`.
#[test]
#[ignore = "benchmark: run with --release --ignored --nocapture (see the module doc)"]
fn perf_bench_check_database_hold() {
    let cards = crate::heavy_cases::scale(FULL_CARDS, 2_000);
    let dir = TestDir::new();
    let mut col = CollectionBuilder::new(dir.file("col.anki2"))
        .clock(std::sync::Arc::new(FixedClock::at_secs(1_795_694_400)))
        .build()
        .unwrap();
    fill(&col, cards);
    let folder = dir.file("backups");
    let job = JobContext::none();
    let time = |what: &str, started: Instant| {
        println!(
            "perf_bench hold cards={cards} {what}_ms={:.0}",
            ms(started.elapsed())
        );
    };
    println!("perf_bench hold before: {}", sys_snapshot());
    let started = Instant::now();
    assert!(col.file_is_intact().unwrap());
    time("integrity", started);
    let started = Instant::now();
    col.maybe_backup(&folder, true).unwrap().unwrap();
    time("backup", started);
    let started = Instant::now();
    col.keep_raw_copy(&folder).unwrap();
    time("raw_copy", started);
    let started = Instant::now();
    let out = col.repair_database(true, &job).unwrap().output;
    time("repairs_and_vacuum", started);
    let started = Instant::now();
    col.storage.db().execute_batch("VACUUM; REINDEX;").unwrap();
    time("rebuild", started);
    let mib = std::fs::metadata(dir.file("col.anki2")).unwrap().len() / (1024 * 1024);
    println!(
        "perf_bench hold file_mib={mib} problems={:?} after: {}",
        out.problems,
        sys_snapshot()
    );
}
