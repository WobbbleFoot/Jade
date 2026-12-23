//! OLD-PACKAGES: whole collections and packages from older Anki versions. `old_*.apkg` have the
//! layout Anki 2.0 to 2.1.49 wrote (the same for `.apkg` and `.colpkg`), and
//! `old_packages.json` is what real Anki 26.09.4 made of them (`tools/parity/
//! gen_old_packages.py`; its header explains every card and name).

use std::path::{Path, PathBuf};
use std::sync::Arc;

use rusqlite::Connection;
use serde_json::{Value, json};

use super::colpkg_media_name_tests::{Profile, profile, restore};
use super::package::PackageReader;
use super::package::test_writer::{Method, TestDir, write_zip};
use super::{ExportAnkiPackageOptions, ExportScope, ImportAnkiPackageOptions, ImportLog};
use crate::collection::{Collection, CollectionBuilder};
use crate::config::BoolKey;
use crate::decks::DeckKind;
use crate::error::AppErrorKind;
use crate::progress::JobContext;
use crate::time::FixedClock;

/// The packages' `col.crt`, and a target clock 60 days later.
const CRT: i64 = 1_795_597_200;
const NOW: i64 = CRT + 60 * 86_400;

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../testkit/fixtures/parity/packages")
        .join(name)
}

fn anki(section: &str) -> Value {
    let text = std::fs::read(fixture("old_packages.json")).unwrap();
    let doc: Value = serde_json::from_slice(&text).unwrap();
    assert_eq!(doc["ankiVersion"], "26.09.4");
    doc[section].clone()
}

/// `package` restored as a `.colpkg` over a profile's collection, then opened.
fn restored(root: &TestDir, package: &Path) -> (Profile, Collection) {
    let profile = profile(root.path());
    restore(package, &profile).unwrap();
    let col = CollectionBuilder::new(&profile.col).build().unwrap();
    (profile, col)
}

/// `package` imported as an `.apkg`, with scheduling, into a new collection.
fn imported(root: &TestDir, package: &Path) -> (Collection, ImportLog) {
    let mut col = CollectionBuilder::new(root.file("target.anki2"))
        .clock(Arc::new(FixedClock::at_secs(NOW)))
        .build()
        .unwrap();
    let options = ImportAnkiPackageOptions::default();
    let log = col
        .import_apkg(package, options, &JobContext::none())
        .unwrap()
        .output;
    (col, log)
}

/// The package's collection as a file in `root`.
fn collection_of(root: &TestDir, package: &Path) -> PathBuf {
    let mut reader = PackageReader::open(package).unwrap();
    let temp = reader.extract_collection().unwrap();
    let path = root.file("extracted.anki2");
    std::fs::copy(temp.path(), &path).unwrap();
    path
}

/// The old-layout fixture `name` with its collection changed by `sql`.
fn edited(root: &TestDir, name: &str, sql: &str) -> PathBuf {
    let path = collection_of(root, &fixture(name));
    let db = Connection::open(&path).unwrap();
    db.execute_batch(sql).unwrap();
    db.close().unwrap();
    let collection = std::fs::read(&path).unwrap();
    let out = root.file("edited.colpkg");
    write_zip(
        &out,
        &[
            ("collection.anki2", &collection, Method::Deflated),
            ("media", b"{}", Method::Deflated),
        ],
    );
    out
}

/// Every row of `sql` as a JSON array (integers and text).
fn rows(col: &Collection, sql: &str) -> Value {
    use rusqlite::types::Value as Sql;
    let mut stmt = col.storage.db().prepare(sql).unwrap();
    let n = stmt.column_count();
    let rows: Vec<Value> = stmt
        .query_map([], |r| {
            (0..n)
                .map(|i| {
                    Ok(match r.get(i)? {
                        Sql::Integer(v) => json!(v),
                        Sql::Text(v) => json!(v),
                        Sql::Real(v) => json!(v),
                        _ => Value::Null,
                    })
                })
                .collect::<rusqlite::Result<Vec<Value>>>()
                .map(Value::from)
        })
        .unwrap()
        .map(Result::unwrap)
        .collect();
    rows.into()
}

fn config(col: &Collection, key: &str) -> Option<Value> {
    col.get_config_json(key).unwrap()
}

/// Names in lower case, sorted: Anki walks its maps in random order, so which one of a clash
/// keeps its name is unspecified.
fn lower(names: impl IntoIterator<Item = String>) -> Value {
    let mut names: Vec<String> = names.into_iter().map(|n| n.to_lowercase()).collect();
    names.sort();
    names.into()
}

fn deck_names(col: &Collection) -> Value {
    lower(col.get_all_decks().unwrap().into_iter().map(|d| d.name))
}

const REVLOG: &str =
    "SELECT id, cid, ease, ivl, lastIvl, factor, time, type FROM revlog ORDER BY id";

// ---- 37: an SM-2 user's collection stays SM-2 ----

/// Anki writes `fsrs` only once the user touched it; missing means off (`config/bool.rs`
/// `get_config_bool`, `config/schema11.rs:10-28`). Real Anki reads these two packages as off.
#[test]
fn restoring_an_sm2_collection_leaves_fsrs_off() {
    for name in ["latest.colpkg", "legacy.colpkg", "old_v1.apkg"] {
        let root = TestDir::new();
        let (_, col) = restored(&root, &fixture(name));
        assert!(!col.get_bool(BoolKey::Fsrs).unwrap(), "{name}");
        assert_eq!(config(&col, "fsrs"), Some(json!(false)), "{name}");
    }
}

/// Jade's own package keeps the switch as the collection has it. A collection restored before
/// this fix has no key and runs with FSRS on; its package says so, for Jade and for Anki.
#[test]
fn jades_own_package_carries_the_fsrs_switch() {
    for (stored, expected) in [(Some(true), true), (Some(false), false), (None, true)] {
        let root = TestDir::new();
        let mut source = CollectionBuilder::new(root.file("source.anki2"))
            .build()
            .unwrap();
        match stored {
            Some(on) => drop(source.set_bool(BoolKey::Fsrs, on).unwrap()),
            None => drop(source.remove_config("fsrs").unwrap()),
        }
        let package = root.file("own.colpkg");
        source
            .export_colpkg(&package, false, false, &JobContext::none())
            .unwrap();
        let (_, col) = restored(&root, &package);
        assert_eq!(col.get_bool(BoolKey::Fsrs).unwrap(), expected, "{stored:?}");
    }
}
