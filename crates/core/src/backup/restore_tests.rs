//! Data safety (P08.05 review): a restored backup must equal the original collection.

use std::collections::BTreeMap;
use std::sync::Arc;

use rusqlite::types::Value;

use super::*;
use crate::collection::CollectionBuilder;
use crate::ids::{NoteId, Usn};
use crate::import_export::package::test_writer::TestDir;
use crate::import_export::{ImportAnkiPackageOptions, import_colpkg};
use crate::time::{Clock, FixedClock, SystemClock, TimestampSecs};

/// 2026-11-26 12:00:00 UTC.
const NOW: i64 = 1_795_694_400;

fn fixture() -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../testkit/fixtures/parity/packages/latest.apkg")
}

/// Every table, every row and column as SQLite values, rows in a stable order.
fn dump(col: &Collection) -> BTreeMap<String, Vec<Vec<Value>>> {
    let db = col.storage.db();
    let tables: Vec<String> = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    let mut out = BTreeMap::new();
    for table in tables {
        let mut stmt = db.prepare(&format!("SELECT * FROM {table}")).unwrap();
        let n = stmt.column_count();
        let mut rows: Vec<Vec<Value>> = stmt
            .query_map([], |r| (0..n).map(|i| r.get(i)).collect())
            .unwrap()
            .map(Result::unwrap)
            .collect();
        rows.sort_by_key(|row| format!("{row:?}"));
        out.insert(table, rows);
    }
    out
}

fn note_id(col: &Collection, guid: &str) -> NoteId {
    NoteId(
        col.storage
            .db()
            .query_row("SELECT id FROM notes WHERE guid = ?1", [guid], |r| r.get(0))
            .unwrap(),
    )
}

/// Builds a collection with non-default values everywhere, backs it up, restores the backup
/// into a new file and compares a dump of every table.
///
/// Fields expected to differ: `app_meta`'s `migration:*` timestamps (when the restored file's
/// schema was created), and `col.mod` and `col.scm`, which are the time of the restore as in Anki
/// (`check_collection_and_mod_schema`, `package/colpkg/import.rs:59-78`): the next sync must be a
/// full one, or the server's newer rows would undo the restore. Everything else round-trips: the
/// other `col` counters (`dty`, `usn`, `ls`), every row's usn and mtime, every config key, tag usn/collapsed/config,
/// graves and `notes.flags`/`notes.data`.
#[test]
fn restored_backup_equals_the_original() {
    let dir = TestDir::new();
    let clock = Arc::new(FixedClock::at_secs(NOW));
    let mut col = CollectionBuilder::new(dir.file("col.anki2"))
        .clock(clock.clone())
        .build()
        .unwrap();
    col.import_apkg(
        &fixture(),
        ImportAnkiPackageOptions::default(),
        &JobContext::none(),
    )
    .unwrap();

    // A non-default value in every config key that exists, plus keys features add later.
    let keys: Vec<String> = col
        .storage
        .db()
        .prepare("SELECT KEY FROM config")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert!(!keys.is_empty());
    let stamp = TimestampSecs(NOW - 1234);
    for (i, key) in keys.iter().enumerate() {
        col.storage
            .set_config_text(key, &format!("{{\"changed\":{i}}}"), Usn(7), stamp)
            .unwrap();
    }
    for (key, value) in [
        ("rollover", "2"),
        ("curDeck", "1795618699526"),
        ("savedFilters", r#"{"mine":"deck:Lang is:due"}"#),
        ("athenaUiPrefs", r#"{"theme":"dark","fontScale":1.25}"#),
        ("latexGenerationEnabled", "true"),
        ("creationOffset", "-600"),
    ] {
        col.storage
            .set_config_text(key, value, Usn(3), stamp)
            .unwrap();
    }
    // A deleted note (graves), tag state, note flags/data and the col counters.
    let doomed = note_id(&col, "guid0004");
    col.remove_notes(&[doomed]).unwrap();
    let db = col.storage.db();
    let changed = db
        .execute(
            "UPDATE tags SET collapsed = 1, usn = 5, config = x'0a0162' WHERE tag = 'kanji'",
            [],
        )
        .unwrap();
    assert_eq!(changed, 1);
    db.execute(
        "UPDATE notes SET flags = 2, data = 'note data' WHERE guid = 'guid0001'",
        [],
    )
    .unwrap();
    db.execute("UPDATE col SET dty = 1, ls = 1795600000000, usn = 42", [])
        .unwrap();
    let before = dump(&col);
    assert!(!before["graves"].is_empty());

    let pkg = dir.file("full.colpkg");
    col.export_colpkg(&pkg, true, false, &JobContext::none())
        .unwrap();
    let target = dir.file("restored.anki2");
    let started = SystemClock.now_millis().0;
    import_colpkg(
        &pkg,
        &target,
        &dir.file("restored.media"),
        &dir.file("none"),
        TimestampSecs(0),
        &JobContext::none(),
    )
    .unwrap();
    let back = CollectionBuilder::new(&target)
        .clock(clock)
        .build()
        .unwrap();
    let ended = SystemClock.now_millis().0;
    let stamps = "SELECT mod, scm FROM col";
    let (modified, scm): (i64, i64) = back
        .storage
        .db()
        .query_row(stamps, [], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap();
    for stamp in [modified, scm] {
        assert!((started..=ended).contains(&stamp), "{stamp}");
    }
    // The rest of the row is compared below.
    back.storage
        .db()
        .execute(
            "UPDATE col SET mod = ?1, scm = ?2",
            [col.modified().unwrap().0, col.schema_modified().unwrap().0],
        )
        .unwrap();
    let after = dump(&back);

    assert_eq!(
        before.keys().collect::<Vec<_>>(),
        after.keys().collect::<Vec<_>>()
    );
    for (table, rows) in &before {
        if table == "app_meta" {
            // Expected to differ: `migration:*` values are when *this file* had each schema
            // migration applied (local bookkeeping, not collection data). Keys and the schema
            // version must still match.
            let strip = |rows: &Vec<Vec<Value>>| -> Vec<Vec<Value>> {
                rows.iter()
                    .map(|row| match (&row[0], &row[1]) {
                        (Value::Text(key), _) if key.starts_with("migration:") => {
                            vec![row[0].clone(), Value::Null]
                        }
                        _ => row.clone(),
                    })
                    .collect()
            };
            assert_eq!(strip(rows), strip(&after[table]), "table {table}");
            continue;
        }
        assert_eq!(rows, &after[table], "table {table}");
    }
}
