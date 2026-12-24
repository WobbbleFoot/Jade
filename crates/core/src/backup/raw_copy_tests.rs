//! CHECK-DB-BACKUP: damage that stops a normal backup still leaves a way back, and Check Database
//! still repairs what it repaired before.

use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use rusqlite::Connection;
use rusqlite::types::Value;

use super::raw_copy::{keep_closed_copy_hooked, thin_raw_copies};
use super::*;
use crate::collection::{Collection, CollectionBuilder};
use crate::error::{AppError, AppErrorKind};
use crate::ids::DeckId;
use crate::import_export::ImportAnkiPackageOptions;
use crate::import_export::package::test_writer::TestDir;
use crate::notes::Note;
use crate::progress::CancellationToken;
use crate::storage::sidecar;
use crate::time::FixedClock;

/// 2026-11-26 12:00:00 UTC.
const NOW: i64 = 1_795_694_400;

fn clock() -> Arc<FixedClock> {
    Arc::new(FixedClock::at_secs(NOW))
}

fn open(dir: &TestDir, clock: &Arc<FixedClock>) -> Collection {
    CollectionBuilder::new(dir.file("col.anki2"))
        .clock(clock.clone())
        .build()
        .unwrap()
}

/// A file collection with real notes, cards and review history.
fn seeded(dir: &TestDir, clock: &Arc<FixedClock>) -> Collection {
    let mut col = open(dir, clock);
    let package = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../testkit/fixtures/parity/packages/latest.apkg");
    col.import_apkg(
        &package,
        ImportAnkiPackageOptions::default(),
        &JobContext::none(),
    )
    .unwrap();
    // The newest note, with one card of a plain note type.
    let basic = col.get_notetype_by_name("Basic").unwrap().unwrap();
    let mut note = Note {
        notetype_id: basic.id,
        fields: vec!["q".into(), "a".into()],
        ..Note::default()
    };
    col.add_note(&mut note, DeckId::DEFAULT).unwrap();
    col
}

/// Every row of every table, as stored.
fn rows(db: &Connection) -> Vec<(String, Vec<Vec<Value>>)> {
    let names: Vec<String> = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap();
    names
        .into_iter()
        .map(|table| {
            let mut stmt = db
                .prepare(&format!("SELECT * FROM {table} NOT INDEXED"))
                .unwrap();
            let width = stmt.column_count();
            let rows = stmt
                .query_map([], |r| (0..width).map(|i| r.get(i)).collect())
                .unwrap()
                .collect::<rusqlite::Result<_>>()
                .unwrap();
            (table, rows)
        })
        .collect()
}

fn rows_in(copy: &Path) -> Vec<(String, Vec<Vec<Value>>)> {
    let db = Connection::open(copy).unwrap();
    // The schema names Jade's collation; reading rows in stored order never compares with it.
    db.create_collation("unicase", |a, b| a.cmp(b)).unwrap();
    rows(&db)
}

fn detail<'a>(err: &'a AppError, key: &str) -> Option<&'a str> {
    err.details.as_ref()?.get(key)?.as_str()
}

fn leftovers(folder: &Path) -> usize {
    std::fs::read_dir(folder)
        .unwrap()
        .filter(|e| {
            let name = e.as_ref().unwrap().file_name();
            name.to_string_lossy().starts_with('.')
        })
        .count()
}

/// A card's columns after `id` and `nid`.
const CARD_REST: &str = "did, ord, mod, usn, type, queue, due, ivl, factor, reps, lapses, left, \
                         odue, odid, flags, data";

// 15 kinds of damage. For each one the raw copy holds every row as it was, and the check repairs
// (or skips past) it as it always did. The first seven stop a normal backup.
#[test]
fn data_safety_raw_copy_keeps_every_kind_of_damage() {
    const CARD: &str = "WHERE nid = (SELECT max(id) FROM notes)";
    const NOTE: &str = "WHERE id = (SELECT max(id) FROM notes)";
    let copied_card = |id_and_nid: &str| {
        format!("INSERT INTO cards SELECT {id_and_nid}, {CARD_REST} FROM cards {CARD}")
    };
    let stops = [
        (
            format!("UPDATE cards SET ivl = -3 {CARD}"),
            "invalidInterval",
        ),
        (format!("UPDATE cards SET due = 1.5 {CARD}"), "invalidDue"),
        (
            format!("UPDATE cards SET type = 9, queue = 9 {CARD}"),
            "invalidCardType",
        ),
        (
            "UPDATE decks SET common = x'FFFFFF', kind = x'FFFFFF' WHERE id = 1".into(),
            "decksFixed",
        ),
        (
            "UPDATE deck_config SET config = x'FFFFFF'".into(),
            "presetsFixed",
        ),
        (
            "UPDATE notetypes SET config = x'FFFFFF'".into(),
            "notetypesSkipped",
        ),
        (
            "UPDATE templates SET config = x'FFFFFF'".into(),
            "notetypesSkipped",
        ),
    ];
    let passes = [
        (copied_card("id + 1000, 999"), "cardsWithoutNotes"),
        (format!("DELETE FROM cards {CARD}"), "notesWithoutCards"),
        (
            format!("UPDATE cards SET did = 4242 {CARD}"),
            "missingDecks",
        ),
        (
            format!("UPDATE cards SET ord = 7 {CARD}"),
            "cardsWithMissingTemplate",
        ),
        (
            format!("UPDATE notes SET flds = 'a' || char(31) || 'b' || char(31) || 'c' {NOTE}"),
            "fieldCountFixed",
        ),
        (
            format!("UPDATE notes SET mid = 777 {NOTE}"),
            "missingNotetypes",
        ),
        (
            "UPDATE config SET val = 'oops' WHERE key = 'nextPos'".into(),
            "configFixed",
        ),
        (copied_card("id + 1000, nid"), "duplicateOrds"),
    ];
    let cases = stops
        .into_iter()
        .map(|c| (c, false))
        .chain(passes.into_iter().map(|c| (c, true)));
    for ((sql, problem), backs_up) in cases {
        let dir = TestDir::new();
        let folder = dir.file("backups");
        let mut col = seeded(&dir, &clock());
        let undamaged = rows(col.storage.db());
        col.storage.db().execute_batch(&sql).unwrap();
        let before = rows(col.storage.db());
        assert_ne!(before, undamaged, "{sql}: nothing damaged");

        let backup = col.maybe_backup(&folder, true);
        assert_eq!(backup.is_ok(), backs_up, "{sql}: {backup:?}");
        let copy = col.keep_raw_copy(&folder).unwrap();
        assert_eq!(rows_in(&copy), before, "{sql}");

        let out = col.check_database(&JobContext::none()).unwrap().output;
        assert!(out.integrity_ok, "{sql}");
        let key = format!("dbcheck.{problem}");
        assert!(
            out.problems.iter().any(|(k, _)| *k == key),
            "{sql}: {:?}",
            out.problems
        );
        assert_eq!(rows_in(&copy), before, "{sql}: the check left the copy");
        assert_eq!(leftovers(&folder), 0, "{sql}");
    }
}

// Rows still in the `-wal` are in the copy, even while another reader keeps SQLite from moving
// them into the main file (when a normal backup's checkpoint gives up).
#[test]
fn data_safety_raw_copy_includes_the_wal() {
    let dir = TestDir::new();
    let mut col = seeded(&dir, &clock());
    let reader = Connection::open(dir.file("col.anki2")).unwrap();
    reader.execute_batch("BEGIN").unwrap();
    let _: i64 = reader
        .query_row("SELECT count(*) FROM col", [], |r| r.get(0))
        .unwrap();
    col.add_deck("Only in the WAL").unwrap();
    let err = col.storage.checkpoint_truncate().unwrap_err();
    assert_eq!(detail(&err, "reason"), Some("checkpointBusy"));

    let copy = col.keep_raw_copy(&dir.file("backups")).unwrap();
    assert_eq!(rows_in(&copy), rows(col.storage.db()));
    reader.execute_batch("COMMIT").unwrap();
}

// The first copy (from before any repair) and the newest stay. After a normal backup the oldest of
// the last 30 days still stays: a backup of a rebuilt file lacks what the rebuild lost.
#[test]
fn data_safety_raw_copies_keep_the_first_and_the_newest() {
    let dir = TestDir::new();
    let folder = dir.file("backups");
    let clock = clock();
    let mut col = seeded(&dir, &clock);
    let copy = |col: &Collection| {
        clock.advance_secs(60);
        col.keep_raw_copy(&folder).unwrap()
    };
    let existing = |all: &[&PathBuf]| -> Vec<bool> { all.iter().map(|p| p.exists()).collect() };

    let (a, b, c) = (copy(&col), copy(&col), copy(&col));
    assert_eq!(existing(&[&a, &b, &c]), [true, false, true]);
    assert_eq!(
        a.file_name().unwrap(),
        "unrepaired-2026-11-26-12.01.00.db",
        "the copy's name"
    );

    // Not a backup: never listed (nor offered for restore), thinned or counted.
    assert!(list_backups(&folder).unwrap().is_empty());
    clock.advance_secs(60);
    let backup = col.maybe_backup(&folder, true).unwrap().unwrap();
    let listed = list_backups(&folder).unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(Path::new(&listed[0].path), backup);
    assert_eq!(existing(&[&a, &c]), [true, true]);

    // A copy that can't be made deletes nothing and leaves nothing behind.
    col.storage.begin_trx().unwrap();
    let err = col.keep_raw_copy(&folder).unwrap_err();
    assert_eq!(detail(&err, "reason"), Some("noCopy"));
    assert_eq!(detail(&err, "cause"), Some("other"));
    col.storage.rollback_trx().unwrap();
    assert_eq!(existing(&[&a, &c]), [true, true]);
    assert_eq!(leftovers(&folder), 0);

    let (d, e) = (copy(&col), copy(&col));
    assert_eq!(existing(&[&a, &c, &d, &e]), [true, false, true, true]);

    clock.advance_secs(31 * 86_400);
    let f = copy(&col);
    assert_eq!(existing(&[&a, &d, &e, &f]), [false, true, false, true]);
    assert!(backup.exists());
}

// The clock was once ahead: a backup from then says nothing about the copies made now.
#[test]
fn data_safety_a_backup_from_the_future_costs_no_raw_copy() {
    let dir = TestDir::new();
    let folder = dir.file("backups");
    let clock = clock();
    let col = seeded(&dir, &clock);
    let first = col.keep_raw_copy(&folder).unwrap();
    std::fs::write(folder.join("backup-2028-01-01-00.00.00.colpkg"), "x").unwrap();
    // Out of the 30 days, so only "the first since the last backup" can keep it.
    for days in [40, 1] {
        clock.advance_secs(days * 86_400);
        col.keep_raw_copy(&folder).unwrap();
    }
    assert!(first.exists());
}

// A copy of a closed file has its `-wal` or `-journal` beside it (DAMAGED-WAY-OUT): one copy,
// kept or removed whole, counted once and never listed as a backup.
#[test]
fn data_safety_raw_copy_siblings_belong_to_their_copy() {
    let dir = TestDir::new();
    let folder = dir.file("backups");
    let clock = clock();
    let col = seeded(&dir, &clock);
    let with_siblings = |minute: u32| -> Vec<PathBuf> {
        std::fs::create_dir_all(&folder).unwrap();
        ["", "-journal", "-wal"]
            .map(|sibling| {
                let name = format!("unrepaired-2026-11-26-12.{minute:02}.00.db{sibling}");
                std::fs::write(folder.join(&name), "x").unwrap();
                folder.join(name)
            })
            .to_vec()
    };
    let all = |files: &[PathBuf], there: bool| files.iter().all(|f| f.exists() == there);
    let copy = || {
        clock.advance_secs(60);
        col.keep_raw_copy(&folder).unwrap()
    };

    // Two copies with siblings and an unfinished one: siblings whose `.db` never came.
    let (first, second) = (with_siblings(2), with_siblings(3));
    let orphans = with_siblings(1);
    std::fs::remove_file(&orphans[0]).unwrap();
    assert!(list_backups(&folder).unwrap().is_empty());

    // Now it is 12:01, the stamp of the unfinished copy: the new one must not take its `-wal`.
    let newest = copy();
    assert_eq!(
        newest.file_name().unwrap(),
        "unrepaired-2026-11-26-12.01.01.db"
    );
    assert!(all(&first, true), "the first, whole");
    assert!(all(&second, false), "the one between, whole");
    assert!(all(&orphans, false), "no copy, so not the first");
    assert!(newest.exists());
}

#[test]
fn a_raw_copy_that_fails_says_why() {
    let dir = TestDir::new();
    let col = seeded(&dir, &clock());
    // A file where the folder belongs.
    let folder = dir.file("backups");
    std::fs::write(&folder, "x").unwrap();
    let err = col.keep_raw_copy(&folder).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Io);
    assert_eq!(detail(&err, "reason"), Some("noCopy"));
    assert_eq!(detail(&err, "cause"), Some("notWritable"));
}

// A full disk can't be made here; the errors it gives can.
#[test]
fn a_full_disk_is_named_as_the_cause() {
    let err = super::raw_copy::io_cause(std::io::ErrorKind::StorageFull.into());
    assert_eq!(detail(&err, "cause"), Some("diskFull"));
    let err = super::raw_copy::io_cause(std::io::ErrorKind::TimedOut.into());
    assert_eq!(detail(&err, "cause"), Some("other"));
}

/// A collection whose index disagrees with its table: SQLite's check fails, a rebuild repairs it.
fn with_broken_index(dir: &TestDir) -> Collection {
    let clock = clock();
    let col = seeded(dir, &clock);
    col.storage
        .db()
        .execute_batch(
            "PRAGMA writable_schema = ON;
             UPDATE sqlite_master SET sql = 'CREATE INDEX ix_cards_nid ON cards (mod)' \
             WHERE name = 'ix_cards_nid';
             PRAGMA writable_schema = RESET;",
        )
        .unwrap();
    col.close().unwrap();
    let col = open(dir, &clock);
    assert!(!col.file_is_intact().unwrap());
    col
}

/// The one problem reported for a file that was rebuilt and needed nothing else.
fn rebuilt() -> Vec<(String, u32)> {
    vec![("dbcheck.fileRebuilt".into(), 1)]
}

// The copy keeps the broken index, the check rebuilds it and says so.
#[test]
fn data_safety_a_broken_index_is_copied_and_rebuilt() {
    let dir = TestDir::new();
    let mut col = with_broken_index(&dir);
    let before = rows(col.storage.db());

    let copy = col.keep_raw_copy(&dir.file("backups")).unwrap();
    assert_eq!(rows_in(&copy), before);
    let out = col.check_database(&JobContext::none()).unwrap();
    assert!(out.output.integrity_ok);
    assert_eq!(out.output.problems, rebuilt());
    assert!(out.changes.cards && out.changes.notes && out.changes.decks);
    // Whole again: nothing to report the next time.
    let out = col.check_database(&JobContext::none()).unwrap().output;
    assert!(out.integrity_ok && out.problems.is_empty());
}

// "Your collection was not changed" must be true: a cancel before the rebuild stops it, and one
// after it comes too late to stop anything.
#[test]
fn data_safety_a_cancel_never_hides_a_rebuild() {
    let dir = TestDir::new();
    let mut col = with_broken_index(&dir);
    let cancel = CancellationToken::new();
    cancel.cancel();
    let err = col
        .repair_database(false, &JobContext::new(cancel, |_| {}))
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Interrupted);
    assert!(!col.file_is_intact().unwrap(), "not rebuilt");

    let cancel = CancellationToken::new();
    let late = cancel.clone();
    let job = JobContext::new(cancel, move |p| {
        if p.label == "dbcheck.progress.config" {
            late.cancel();
        }
    });
    let out = col.repair_database(false, &job).unwrap().output;
    assert!(job.check_cancelled().is_err());
    assert_eq!(out.problems, rebuilt());
}

// The repairs are committed before the file is made small again. If that fails, they are still
// what happened.
#[test]
fn data_safety_a_failing_closing_vacuum_hides_no_repair() {
    let dir = TestDir::new();
    let mut col = seeded(&dir, &clock());
    col.storage
        .db()
        .execute_batch("UPDATE deck_config SET config = x'FFFFFF'; PRAGMA busy_timeout = 50;")
        .unwrap();
    let path = dir.file("col.anki2");
    let other = Arc::new(std::sync::Mutex::new(None));
    let held = Arc::clone(&other);
    let job = JobContext::new(CancellationToken::new(), move |p| {
        if p.label == "dbcheck.progress.optimize" {
            // Another writer, so SQLite refuses the VACUUM.
            let db = Connection::open(&path).unwrap();
            db.execute_batch("BEGIN IMMEDIATE").unwrap();
            *held.lock().unwrap() = Some(db);
        }
    });
    let out = col.check_database(&job).unwrap().output;
    assert!(other.lock().unwrap().is_some(), "the VACUUM was blocked");
    assert!(out.integrity_ok);
    assert!(
        out.problems
            .iter()
            .any(|(k, _)| k == "dbcheck.presetsFixed")
    );
}

// A table page SQLite can't read: the copy keeps the page as it is, and the check says the file
// is damaged instead of failing when it can't rebuild it.
#[test]
fn data_safety_a_broken_table_page_is_copied_and_reported() {
    let dir = TestDir::new();
    let clock = clock();
    let col = seeded(&dir, &clock);
    let number = |sql: &str| -> u64 {
        let n: i64 = col.storage.db().query_row(sql, [], |r| r.get(0)).unwrap();
        u64::try_from(n).unwrap()
    };
    let page = number("SELECT rootpage FROM sqlite_master WHERE name = 'graves'");
    let at = (page - 1) * number("PRAGMA page_size");
    col.close().unwrap();
    let garbage = [0xFFu8; 64];
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .open(dir.file("col.anki2"))
        .unwrap();
    file.seek(SeekFrom::Start(at)).unwrap();
    file.write_all(&garbage).unwrap();
    drop(file);

    let mut col = open(&dir, &clock);
    let copy = col.keep_raw_copy(&dir.file("backups")).unwrap();
    let mut copied = [0u8; 64];
    let mut file = std::fs::File::open(&copy).unwrap();
    file.seek(SeekFrom::Start(at)).unwrap();
    file.read_exact(&mut copied).unwrap();
    assert_eq!(copied, garbage);

    let out = col.check_database(&JobContext::none()).unwrap().output;
    assert!(!out.integrity_ok);
    assert!(out.problems.is_empty());
}

// A truncated file doesn't open at all, so Check Database is never reached with one.
#[test]
fn a_truncated_file_does_not_open() {
    let dir = TestDir::new();
    let clock = clock();
    seeded(&dir, &clock).close().unwrap();
    let path = dir.file("col.anki2");
    let half = std::fs::metadata(&path).unwrap().len() / 2;
    let file = std::fs::OpenOptions::new().write(true).open(&path).unwrap();
    file.set_len(half).unwrap();
    drop(file);
    let opened = CollectionBuilder::new(&path).clock(clock).build();
    assert!(opened.is_err());
}

// --- closed files (DAMAGED-WAY-OUT, part B) ---

/// A collection file as a killed app leaves it: a committed deck is only in its `-wal`.
fn crashed_file(dir: &TestDir) -> PathBuf {
    let clock = clock();
    let mut col = seeded(dir, &clock);
    let reader = Connection::open(dir.file("col.anki2")).unwrap();
    reader.execute_batch("BEGIN").unwrap();
    let _: i64 = reader
        .query_row("SELECT count(*) FROM col", [], |r| r.get(0))
        .unwrap();
    // The reader keeps the checkpointer from moving this into the main file.
    col.add_deck("Only in the WAL").unwrap();
    let crashed = dir.file("crashed.anki2");
    for sibling in ["", "-wal"] {
        let from = sidecar(&dir.file("col.anki2"), sibling);
        std::fs::copy(from, sidecar(&crashed, sibling)).unwrap();
    }
    reader.execute_batch("COMMIT").unwrap();
    crashed
}

fn names_in(folder: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(folder)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

#[test]
fn data_safety_closed_copy_has_the_rows_of_the_wal() {
    let dir = TestDir::new();
    let folder = dir.file("backups");
    let crashed = crashed_file(&dir);
    let before = [
        std::fs::read(&crashed).unwrap(),
        std::fs::read(sidecar(&crashed, "-wal")).unwrap(),
    ];

    let copy = keep_closed_copy(&crashed, &folder, TimestampSecs(NOW))
        .unwrap()
        .expect("a copy");

    // Both files, byte for byte; the originals untouched; nothing else left behind.
    for (sibling, bytes) in ["", "-wal"].iter().zip(&before) {
        assert_eq!(&std::fs::read(sidecar(&copy, sibling)).unwrap(), bytes);
        assert_eq!(&std::fs::read(sidecar(&crashed, sibling)).unwrap(), bytes);
    }
    let name = "unrepaired-2026-11-26-12.00.00.db";
    assert_eq!(names_in(&folder), [name.to_owned(), format!("{name}-wal")]);
    assert!(list_backups(&folder).unwrap().is_empty());

    // The main file alone lacks the deck, so it came from the copied `-wal`.
    let alone = dir.file("alone.anki2");
    std::fs::copy(&crashed, &alone).unwrap();
    let has_deck = |path: &Path| {
        CollectionBuilder::new(path)
            .clock(clock())
            .build()
            .unwrap()
            .get_deck_by_name("Only in the WAL")
            .unwrap()
            .is_some()
    };
    assert!(!has_deck(&alone));
    assert!(has_deck(&copy));
}

// Whatever state the file is in: the copy is its bytes, and nothing about the file changes.
#[test]
fn data_safety_closed_copy_of_every_unopenable_file() {
    let dir = TestDir::new();
    let clock = clock();
    seeded(&dir, &clock).close().unwrap();
    let good = std::fs::read(dir.file("col.anki2")).unwrap();
    let mut no_header = good.clone();
    no_header[..100].fill(0);
    let mut bad_schema = good.clone();
    bad_schema[100..4000].fill(0xFF);
    // Name, the file itself, its -wal.
    type Case = (&'static str, Option<Vec<u8>>, Option<&'static [u8]>);
    let cases: [Case; 7] = [
        ("zeroed header", Some(no_header), None),
        ("broken schema page", Some(bad_schema), None),
        ("half", Some(good[..good.len() / 2].to_vec()), None),
        ("text", Some(b"not a database".to_vec()), None),
        ("empty", Some(Vec::new()), None),
        ("empty with a -wal", Some(Vec::new()), Some(b"wal")),
        ("missing with a -wal", None, Some(b"wal")),
    ];
    for (i, (name, main, wal)) in cases.into_iter().enumerate() {
        let file = dir.file(&format!("case{i}.db"));
        let folder = dir.file(&format!("backups{i}"));
        if let Some(main) = &main {
            std::fs::write(&file, main).unwrap();
        }
        if let Some(wal) = wal {
            std::fs::write(sidecar(&file, "-wal"), wal).unwrap();
        }
        let copy = keep_closed_copy(&file, &folder, TimestampSecs(NOW))
            .unwrap()
            .expect(name);
        assert_eq!(
            std::fs::read(&copy).unwrap(),
            main.clone().unwrap_or_default(),
            "{name}"
        );
        assert_eq!(
            std::fs::read(sidecar(&copy, "-wal")).ok().as_deref(),
            wal,
            "{name}"
        );
        assert_eq!(std::fs::read(&file).ok(), main, "{name}: the original");
        assert!(list_backups(&folder).unwrap().is_empty(), "{name}");
        assert_eq!(leftovers(&folder), 0, "{name}");
    }

    // Nothing there: nothing to copy, and no folder made for it. An empty `-wal` is nothing.
    let file = dir.file("none.db");
    std::fs::write(sidecar(&file, "-wal"), "").unwrap();
    let folder = dir.file("backups-none");
    let copy = keep_closed_copy(&file, &folder, TimestampSecs(NOW)).unwrap();
    assert_eq!(copy, None);
    assert!(!folder.exists());
}

// The `.db` gets its name last. Killed before that, only siblings are there: no copy, never the
// "first" one, and gone with the next copy.
#[test]
fn data_safety_closed_copy_publishes_the_db_last() {
    let dir = TestDir::new();
    let folder = dir.file("backups");
    let crashed = crashed_file(&dir);
    std::fs::write(sidecar(&crashed, "-journal"), "journal").unwrap();
    let mut order = Vec::new();
    let copy = keep_closed_copy_hooked(&crashed, &folder, TimestampSecs(NOW), &mut |file| {
        order.push(file.to_path_buf());
        true
    })
    .unwrap()
    .unwrap();
    assert_eq!(
        order,
        [
            sidecar(&copy, "-wal"),
            sidecar(&copy, "-journal"),
            copy.clone()
        ]
    );

    // Killed after the first file of a second copy, a minute earlier than the whole one.
    let killed = TimestampSecs(NOW - 60);
    let mut left = Vec::new();
    keep_closed_copy_hooked(&crashed, &folder, killed, &mut |file| {
        left.push(file.to_path_buf());
        false
    })
    .unwrap_err();
    assert_eq!(left.len(), 1);
    assert!(left[0].exists() && left[0].extension().unwrap() == "db-wal");
    // The next copy keeps the first whole one and clears the leftovers.
    let next = keep_closed_copy(&crashed, &folder, TimestampSecs(NOW + 60))
        .unwrap()
        .unwrap();
    assert!(!left[0].exists());
    for whole in [&copy, &next] {
        for sibling in ["", "-wal", "-journal"] {
            assert!(sidecar(whole, sibling).exists());
        }
    }
}

#[test]
fn a_closed_copy_that_fails_says_why_and_changes_nothing() {
    let dir = TestDir::new();
    let crashed = crashed_file(&dir);
    let before = std::fs::read(&crashed).unwrap();
    let folder = dir.file("backups");
    std::fs::write(&folder, "x").unwrap();
    let err = keep_closed_copy(&crashed, &folder, TimestampSecs(NOW)).unwrap_err();
    assert_eq!(detail(&err, "reason"), Some("noCopy"));
    assert_eq!(detail(&err, "cause"), Some("notWritable"));
    assert_eq!(std::fs::read(&crashed).unwrap(), before);

    // A source that can't be read is not the backup folder's fault.
    let unreadable = dir.file("a-folder.db");
    std::fs::create_dir(&unreadable).unwrap();
    let folder = dir.file("backups2");
    let err = keep_closed_copy(&unreadable, &folder, TimestampSecs(NOW)).unwrap_err();
    assert_eq!(detail(&err, "cause"), Some("other"));
    assert_eq!(names_in(&folder), Vec::<String>::new());
}

// Replacing an open collection: closed as it is, copied, and the rows of its `-wal` are in the
// copy. An ordinary close would write them into a file that may be damaged.
#[test]
fn data_safety_closing_without_a_checkpoint_leaves_the_files_to_copy() {
    let dir = TestDir::new();
    let mut col = seeded(&dir, &clock());
    col.add_deck("Still in the WAL").unwrap();
    let file = dir.file("col.anki2");
    col.close_without_checkpoint().unwrap();
    assert!(std::fs::metadata(sidecar(&file, "-wal")).unwrap().len() > 0);

    let copy = keep_closed_copy(&file, &dir.file("backups"), TimestampSecs(NOW))
        .unwrap()
        .unwrap();
    for path in [&file, &copy] {
        let col = CollectionBuilder::new(path).clock(clock()).build().unwrap();
        assert!(col.get_deck_by_name("Still in the WAL").unwrap().is_some());
    }
}

/// The copy to keep is the first since the last backup. If that backup can't be read just now, an
/// older one must not pass for the last.
#[test]
fn nothing_is_thinned_by_a_list_with_a_backup_missing() {
    let dir = TestDir::new();
    let at = |day: u32, name: &str, end: &str| {
        let file = dir.file(&format!("{name}-2026-11-{day:02}-12.00.00{end}"));
        std::fs::write(&file, "x").unwrap();
        file
    };
    let (first, second) = (at(10, "backup", ".colpkg"), at(12, "backup", ".colpkg"));
    let old_copies = [at(11, "unrepaired", ".db"), at(13, "unrepaired", ".db")];
    let new = at(14, "unrepaired", ".db");
    let list = |second_can_be_read: bool| {
        let meta = |file: &Path| Ok((file.to_path_buf(), std::fs::metadata(file)));
        let denied = std::io::ErrorKind::PermissionDenied;
        let entries = [
            meta(&first),
            if second_can_be_read {
                meta(&second)
            } else {
                Ok((second.clone(), Err(denied.into())))
            },
        ];
        super::complete(super::collect_backups(entries.into_iter()))
    };
    let now = parse_backup_name("backup-2026-11-14-12.00.00.colpkg").unwrap();
    let folder = new.parent().unwrap();
    for readable in [false, true] {
        let thinned = thin_raw_copies(folder, &new, now, list(readable));
        assert_eq!(thinned.is_ok(), readable);
        assert!(
            old_copies.iter().all(|copy| copy.exists()),
            "readable: {readable}"
        );
    }
}
