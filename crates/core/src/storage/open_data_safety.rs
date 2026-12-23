//! A collection file that can't be opened keeps every byte, says why, and is never replaced by a
//! new collection (DAMAGED-WAY-OUT A). The damage is made here, from real collections.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use rusqlite::Connection;

use crate::collection::{Collection, CollectionBuilder};
use crate::error::Result;
use crate::time::FixedClock;

const NOW: i64 = 1_710_084_600;
const PAGE: usize = 4096;

/// A self-deleting folder.
struct Dir(PathBuf);

impl Dir {
    fn new() -> Self {
        use std::sync::atomic::{AtomicU32, Ordering};
        static N: AtomicU32 = AtomicU32::new(0);
        let n = N.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("jade-open-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn db(&self) -> PathBuf {
        self.0.join("collection.db")
    }

    fn side(&self, suffix: &str) -> PathBuf {
        self.0.join(format!("collection.db{suffix}"))
    }

    /// Every file and its bytes. `-shm` is SQLite's scratch memory and holds no data.
    fn files(&self) -> BTreeMap<String, Vec<u8>> {
        std::fs::read_dir(&self.0)
            .unwrap()
            .map(|entry| entry.unwrap())
            .filter(|entry| !entry.file_name().to_string_lossy().ends_with("-shm"))
            .map(|entry| {
                let name = entry.file_name().to_string_lossy().into_owned();
                (name, std::fs::read(entry.path()).unwrap_or_default())
            })
            .collect()
    }
}

impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn open(path: &Path) -> Result<Collection> {
    CollectionBuilder::new(path)
        .clock(Arc::new(FixedClock::at_secs(NOW)))
        .build()
}

fn reason(err: &crate::error::AppError) -> String {
    let details = err.details.as_ref();
    let reason = details.and_then(|d| d["reason"].as_str());
    reason.unwrap_or("none given").to_owned()
}

/// 400 notes, then `sql`, closed: everything is in the main file.
fn closed_collection(sql: &str) -> Dir {
    let dir = Dir::new();
    let col = open(&dir.db()).unwrap();
    col.storage
        .db()
        .execute_batch(&format!(
            "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 400)
             INSERT INTO notes SELECT i, 'g' || i, 1, 0, 0, '', 'field ' || i, i, 0, 0, 'before'
             FROM n; {sql}"
        ))
        .unwrap();
    col.close().unwrap();
    dir
}

/// Like [`closed_collection`], and note 1 has a change that is only in the `-wal`, as a crash
/// leaves it. The change touches one page of `notes` and nothing else.
fn crashed_collection(sql: &str) -> Dir {
    let made = closed_collection(sql);
    let live = Connection::open(made.db()).unwrap();
    live.execute_batch("UPDATE notes SET data = 'newest' WHERE id = 1")
        .unwrap();
    let dir = Dir::new();
    std::fs::copy(made.db(), dir.db()).unwrap();
    std::fs::copy(made.side("-wal"), dir.side("-wal")).unwrap();
    assert!(std::fs::metadata(dir.side("-wal")).unwrap().len() > 0);
    dir
}

/// Overwrites `len` bytes of the main file from `at`.
fn overwrite(dir: &Dir, at: usize, len: usize, byte: u8) {
    let mut bytes = std::fs::read(dir.db()).unwrap();
    bytes[at..at + len].fill(byte);
    std::fs::write(dir.db(), bytes).unwrap();
}

/// Makes the first page of `table` unreadable in the main file.
fn break_table(dir: &Dir, table: &str) {
    // Asked on a copy, so this look leaves the victim alone.
    let copy = Dir::new();
    std::fs::copy(dir.db(), copy.db()).unwrap();
    let page: u32 = Connection::open(copy.db())
        .unwrap()
        .query_row(
            "SELECT rootpage FROM sqlite_master WHERE name = ?1",
            [table],
            |r| r.get(0),
        )
        .unwrap();
    overwrite(dir, (page as usize - 1) * PAGE, PAGE, 0xA5);
}

/// What is wrong with refusing `dir` for `expected`; empty when nothing is.
fn problems(name: &str, dir: &Dir, expected: &str) -> Vec<String> {
    let before = dir.files();
    let mut out = Vec::new();
    match open(&dir.db()) {
        Ok(_) => out.push(format!("{name}: opened")),
        Err(err) if reason(&err) != expected => {
            out.push(format!("{name}: reason {} ({})", reason(&err), err.message));
        }
        Err(_) => {}
    }
    let after = dir.files();
    for (file, bytes) in &before {
        match after.get(file) {
            None => out.push(format!("{name}: {file} was deleted")),
            Some(now) if now != bytes => out.push(format!("{name}: {file} was changed")),
            Some(_) => {}
        }
    }
    for file in after.keys().filter(|file| !before.contains_key(*file)) {
        out.push(format!("{name}: {file} was left behind"));
    }
    out
}

#[test]
fn a_refused_file_keeps_every_byte_and_says_why() {
    type Damage = (&'static str, &'static str, &'static str, fn(&Dir));
    // Name, reason, SQL run before the crash, damage done to the files after it.
    let cases: [Damage; 11] = [
        ("zeroed header", "damaged", "", |d| overwrite(d, 0, 100, 0)),
        ("schema page", "damaged", "", |d| {
            overwrite(d, 100, PAGE - 100, 0xA5)
        }),
        ("col page", "damaged", "", |d| break_table(d, "col")),
        ("text file", "damaged", "", |d| {
            std::fs::write(d.db(), "Not a database.").unwrap()
        }),
        ("lost col row", "damaged", "DELETE FROM col", |_| {}),
        ("no app_meta", "damaged", "DROP TABLE app_meta", |_| {}),
        (
            "notes page, migration due",
            "damaged",
            "DROP INDEX ix_notes_sfld_nocase; UPDATE app_meta SET value = '1' WHERE key = 'schemaVersion'",
            |d| break_table(d, "notes"),
        ),
        (
            "newer app",
            "newer",
            "UPDATE app_meta SET value = '99' WHERE key = 'schemaVersion'",
            |_| {},
        ),
        ("newer schema", "newer", "UPDATE col SET ver = 19", |_| {}),
        ("0 bytes with a -wal", "missing", "", |d| {
            std::fs::write(d.db(), "").unwrap()
        }),
        ("missing with a -wal", "missing", "", |d| {
            std::fs::remove_file(d.db()).unwrap()
        }),
    ];
    let mut found = Vec::new();
    for (name, reason, sql, damage) in cases {
        let dir = crashed_collection(sql);
        damage(&dir);
        found.extend(problems(name, &dir, reason));
    }

    // Without a `-wal`: with one, SQLite takes the size from there and opens what is left.
    let dir = closed_collection("");
    let bytes = std::fs::read(dir.db()).unwrap();
    std::fs::write(dir.db(), &bytes[..bytes.len() / 2]).unwrap();
    found.extend(problems("truncated to half", &dir, "damaged"));

    // Another program's database, not in WAL mode: switching the mode writes to the file.
    let dir = Dir::new();
    Connection::open(dir.db())
        .unwrap()
        .execute_batch("CREATE TABLE col (id integer); CREATE TABLE notes (id integer)")
        .unwrap();
    found.extend(problems("another program's file", &dir, "damaged"));

    assert!(found.is_empty(), "\n{}", found.join("\n"));
}

/// A copy taken in the middle of a rollback-journal transaction: half of it is in the main file,
/// and the `-journal` holds the pages to put back.
fn interrupted_transaction(sql: &str) -> Dir {
    let made = closed_collection(sql);
    let live = Connection::open(made.db()).unwrap();
    live.pragma_update_and_check(None, "journal_mode", "delete", |_| Ok(()))
        .unwrap();
    // A one-page cache writes changed pages to the file before the commit.
    live.execute_batch("PRAGMA cache_size = 1; BEGIN; UPDATE notes SET data = 'halfway'")
        .unwrap();
    let dir = Dir::new();
    std::fs::copy(made.db(), dir.db()).unwrap();
    std::fs::copy(made.side("-journal"), dir.side("-journal")).unwrap();
    let main = std::fs::read(dir.db()).unwrap();
    assert!(main.windows(7).any(|w| w == b"halfway"));
    dir
}

// SQLite plays a `-journal` back into the file, and deletes it, on the first read.
#[test]
fn a_refused_file_keeps_its_journal() {
    let mut found = problems(
        "lost col row, hot journal",
        &interrupted_transaction("DELETE FROM col"),
        "damaged",
    );
    let dir = closed_collection("");
    overwrite(&dir, 0, 100, 0);
    std::fs::write(dir.side("-journal"), "some other file's journal").unwrap();
    found.extend(problems("zeroed header, stray journal", &dir, "damaged"));
    assert!(found.is_empty(), "\n{}", found.join("\n"));
}

#[test]
fn a_healthy_file_is_still_recovered_after_a_crash() {
    let data = |col: &Collection, sql: &str| -> i64 {
        col.storage.db().query_row(sql, [], |r| r.get(0)).unwrap()
    };
    let dir = crashed_collection("");
    let col = open(&dir.db()).unwrap();
    let newest = "SELECT count(*) FROM notes WHERE data = 'newest'";
    assert_eq!(data(&col, newest), 1);
    // Once open, the last connection to close checkpoints and removes the `-wal` again.
    drop(col);
    assert!(!dir.side("-wal").exists());

    let dir = interrupted_transaction("");
    let col = open(&dir.db()).unwrap();
    let halfway = "SELECT count(*) FROM notes WHERE data = 'halfway'";
    assert_eq!(data(&col, halfway), 0, "the transaction is rolled back");
    col.close().unwrap();
    assert_eq!(
        dir.files().into_keys().collect::<Vec<_>>(),
        ["collection.db"]
    );
}

// A checkpoint cut off while it wrote the first page: the `-wal` still has that page.
#[test]
fn a_header_the_wal_can_repair_is_not_damage() {
    let made = closed_collection("");
    let live = Connection::open(made.db()).unwrap();
    live.execute_batch("CREATE TABLE extra (x integer)")
        .unwrap();
    let dir = Dir::new();
    std::fs::copy(made.db(), dir.db()).unwrap();
    std::fs::copy(made.side("-wal"), dir.side("-wal")).unwrap();
    overwrite(&dir, 0, 100, 0);
    let col = open(&dir.db()).unwrap();
    assert!(col.creation_stamp().unwrap().0 > 0);
}

// No tables: a crash right after the file was made, or a copy taken without its `-wal`.
#[test]
fn only_a_new_collection_may_be_created() {
    let build = |dir: &Dir, create: bool| {
        CollectionBuilder::new(dir.db())
            .clock(Arc::new(FixedClock::at_secs(NOW)))
            .create(create)
            .build()
    };
    let dir = Dir::new();
    for make in [
        |_: &Path| {},
        |db: &Path| std::fs::write(db, "").unwrap(),
        |db: &Path| {
            Connection::open(db)
                .unwrap()
                .pragma_update_and_check(None, "journal_mode", "wal", |_| Ok(()))
                .unwrap();
        },
    ] {
        make(&dir.db());
        let before = dir.files();
        assert_eq!(reason(&build(&dir, false).unwrap_err()), "missing");
        assert_eq!(dir.files(), before);
    }
    assert!(std::fs::metadata(dir.db()).unwrap().len() > 0);
    build(&dir, true).unwrap().close().unwrap();
    build(&dir, false).unwrap();
}

/// Copies the main file and, if it is there, the `-wal`, as a crash at this moment leaves them.
fn crash(live: &Dir) -> Dir {
    let dir = Dir::new();
    std::fs::copy(live.db(), dir.db()).unwrap();
    let _ = std::fs::copy(live.side("-wal"), dir.side("-wal"));
    dir
}

// The profile is recorded as used as soon as it is open. A power cut can then take the `-wal`,
// which is not synced, but must not take the collection.
#[test]
fn a_new_collection_is_in_the_main_file_once_it_is_open() {
    let made = Dir::new();
    let col = open(&made.db()).unwrap();
    let dir = crash(&made);
    let _ = std::fs::remove_file(dir.side("-wal"));
    drop(col);
    let col = CollectionBuilder::new(dir.db())
        .create(false)
        .build()
        .unwrap();
    assert_eq!(col.get_notetype_names().unwrap().len(), 6);
}

// With a `-wal`, SQLite takes the size from there and doesn't notice.
#[test]
fn a_file_cut_short_is_refused_with_a_wal_too() {
    // Big enough that the schema and the `col` row are in the half that is left.
    let dir = crashed_collection("UPDATE notes SET flds = hex(zeroblob(1500))");
    let bytes = std::fs::read(dir.db()).unwrap();
    std::fs::write(dir.db(), &bytes[..bytes.len() / 2]).unwrap();
    let found = problems("truncated, with a -wal", &dir, "damaged");
    assert!(found.is_empty(), "\n{}", found.join("\n"));
}

#[test]
fn a_file_whose_new_pages_are_still_in_the_wal_opens() {
    let made = closed_collection("");
    let live = Connection::open(made.db()).unwrap();
    live.execute_batch("PRAGMA wal_autocheckpoint = 0").unwrap();
    live.execute_batch(
        "INSERT INTO notes SELECT id + 1000, guid || 'b', mid, mod, usn, tags, flds, sfld, csum,
         flags, data FROM notes",
    )
    .unwrap();
    let dir = crash(&made);
    let on_disk = std::fs::metadata(dir.db()).unwrap().len() / PAGE as u64;
    let pages: i64 = live
        .query_row("PRAGMA page_count", [], |r| r.get(0))
        .unwrap();
    assert!(
        pages as u64 > on_disk + 5,
        "{pages} pages, {on_disk} on disk"
    );
    let col = open(&dir.db()).unwrap();
    let notes: i64 = col
        .storage
        .db()
        .query_row("SELECT count(*) FROM notes", [], |r| r.get(0))
        .unwrap();
    assert_eq!(notes, 800);
}
