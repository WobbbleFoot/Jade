//! CHECK-DB-BACKUP: damage that stops a normal backup still leaves a way back, and Check Database
//! still repairs what it repaired before.

use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use rusqlite::Connection;
use rusqlite::types::Value;

use super::*;
use crate::collection::{Collection, CollectionBuilder};
use crate::error::{AppError, AppErrorKind};
use crate::ids::DeckId;
use crate::import_export::ImportAnkiPackageOptions;
use crate::import_export::package::test_writer::TestDir;
use crate::notes::Note;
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

// The first copy (from before any repair) and the newest stay. Once a normal backup has been
// made, the older ones go, but only when the next copy is written.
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
    assert_eq!(existing(&[&a, &c, &d, &e]), [false, false, true, true]);
    assert!(backup.exists());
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

// An index that disagrees with its table: the copy keeps it, the check rebuilds it.
#[test]
fn data_safety_a_broken_index_is_copied_and_rebuilt() {
    let dir = TestDir::new();
    let clock = clock();
    let col = seeded(&dir, &clock);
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
    let mut col = open(&dir, &clock);
    assert!(!col.sync_integrity_ok().unwrap());
    let before = rows(col.storage.db());

    let copy = col.keep_raw_copy(&dir.file("backups")).unwrap();
    assert_eq!(rows_in(&copy), before);
    let out = col.check_database(&JobContext::none()).unwrap().output;
    assert!(out.integrity_ok);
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
