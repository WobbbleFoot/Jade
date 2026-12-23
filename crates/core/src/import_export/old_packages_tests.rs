//! OLD-PACKAGES: whole collections and packages from older Anki versions. `old_*.apkg` have the
//! layout Anki 2.0 to 2.1.49 wrote (the same for `.apkg` and `.colpkg`), and
//! `old_packages.json` is what real Anki 26.09.4 made of them (`tools/parity/
//! gen_old_packages.py`; its header explains every card and name).

use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use rusqlite::Connection;
use serde_json::{Value, json};

use super::colpkg_media_name_tests::{Profile, profile, restore};
use super::package::PackageReader;
use super::package::reader::collection_file_name;
use super::package::test_writer::{Method, TestDir, write_zip, zstd};
use super::{ExportAnkiPackageOptions, ExportScope, ImportAnkiPackageOptions, ImportLog};
use crate::collection::{Collection, CollectionBuilder};
use crate::config::BoolKey;
use crate::decks::DeckKind;
use crate::error::AppErrorKind;
use crate::ids::{DeckId, Usn};
use crate::progress::JobContext;
use crate::time::{FixedClock, TimestampSecs};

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

/// `package` with its collection changed by `sql` and every other entry as it was, the stand-in
/// `collection.anki2` included.
fn repacked(root: &TestDir, package: &Path, sql: &str) -> PathBuf {
    let path = collection_of(root, package);
    let db = Connection::open(&path).unwrap();
    db.execute_batch(sql).unwrap();
    db.close().unwrap();
    let mut collection = std::fs::read(&path).unwrap();
    let reader = PackageReader::open(package).unwrap();
    if reader.is_zstd() {
        collection = zstd(&collection);
    }
    let name = collection_file_name(reader.version());
    let mut zip = zip::ZipArchive::new(std::fs::File::open(package).unwrap()).unwrap();
    let entries: Vec<(String, Vec<u8>)> = (0..zip.len())
        .map(|i| {
            let mut entry = zip.by_index(i).unwrap();
            let mut data = Vec::new();
            entry.read_to_end(&mut data).unwrap();
            (entry.name().unwrap().into_owned(), data)
        })
        .collect();
    let entries: Vec<(&str, &[u8], Method)> = entries
        .iter()
        .map(|(n, data)| {
            let data = if n == name { &collection } else { data };
            (n.as_str(), data.as_slice(), Method::Stored)
        })
        .collect();
    let out = root.file("repacked.colpkg");
    write_zip(&out, &entries);
    out
}

/// SQL that makes a package's collection say `schedVer` 1, or nothing at all.
fn sched_ver_1(legacy: bool, missing: bool) -> &'static str {
    match (legacy, missing) {
        (true, false) => "UPDATE col SET conf = json_set(conf, '$.schedVer', 1)",
        (true, true) => "UPDATE col SET conf = json_remove(conf, '$.schedVer')",
        (false, false) => "UPDATE config SET val = CAST('1' AS BLOB) WHERE key = 'schedVer'",
        (false, true) => "DELETE FROM config WHERE key = 'schedVer'",
    }
}

/// Answers of every kind with Hard and Good, as a four-button scheduler stores them.
const ANSWERS: &str = "INSERT INTO revlog VALUES
    (1795600000001, 9001, 0, 2, -60, -60, 0, 1000, 0), (1795600000002, 9001, 0, 3, 1, -60, 2500, 1000, 0),
    (1795600000003, 9001, 0, 2, 3, 1, 2350, 1000, 1), (1795600000004, 9001, 0, 2, -600, 3, 2150, 1000, 2),
    (1795600000005, 9001, 0, 3, 1, -600, 2150, 1000, 2);";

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

// ---- 38: scheduler v1 ----

/// An `.apkg` whose collection is on scheduler v1 and has scheduled cards is upgraded before it
/// is read (`apkg/import/mod.rs:138, :161-176`; `scheduler/upgrade.rs`; `v2_upgrade.sql`).
#[test]
fn a_v1_apkg_is_converted_like_anki() {
    let expected = anki("v1")["apkg"].clone();
    let root = TestDir::new();
    let (col, _) = imported(&root, &fixture("old_v1.apkg"));
    let mut cards = serde_json::Map::new();
    for row in rows(
        &col,
        "SELECT c.id, d.name, c.type, c.queue, c.ivl, c.left, c.due \
         FROM cards c JOIN decks d ON d.id = c.did ORDER BY c.id",
    )
    .as_array()
    .unwrap()
    {
        // Day-number dues move to the target's day count, which depends on the clock.
        let due = if row[6].as_i64().unwrap() > 1_000_000_000 {
            row[6].clone()
        } else {
            Value::Null
        };
        cards.insert(
            row[0].to_string(),
            json!({"deck": row[1], "type": row[2], "queue": row[3], "ivl": row[4],
                   "left": row[5], "due": due}),
        );
    }
    assert_eq!(Value::Object(cards), expected["cards"]);
    assert_eq!(rows(&col, REVLOG), expected["revlog"]);
}

/// Only when a card is outside the new queue (`scheduling_included`,
/// `apkg/import/mod.rs:168-176`): the two early reviews v1 kept in the new queue stay there.
#[test]
fn a_v1_apkg_with_only_the_new_queue_is_not_converted() {
    let root = TestDir::new();
    let package = edited(&root, "old_v1.apkg", "DELETE FROM cards WHERE queue != 0");
    let (col, _) = imported(&root, &package);
    assert_eq!(
        rows(&col, "SELECT id, type, queue FROM cards ORDER BY id"),
        json!([[105, 0, 0], [107, 2, 0], [111, 0, 0], [113, 2, 0]])
    );
}

/// Anki restores a v1 collection as it is and then won't schedule until the user runs the same
/// upgrade (`scheduler/mod.rs` `SchedulerUpgradeRequired`). Jade has no v1, so the restore runs it.
#[test]
fn a_v1_collection_is_converted_like_anki_on_restore() {
    let expected = anki("v1")["colpkg"].clone();
    let root = TestDir::new();
    let (_, col) = restored(&root, &fixture("old_v1.apkg"));
    assert_eq!(
        rows(
            &col,
            "SELECT id, did, type, queue, due, ivl, left, odue, odid FROM cards ORDER BY id"
        ),
        expected["cards"]
    );
    assert_eq!(rows(&col, REVLOG), expected["revlog"]);
    assert_eq!(config(&col, "schedVer"), Some(expected["schedVer"].clone()));
    assert!(config(&col, "creationOffset").is_some_and(|v| v.is_i64()));
    // The upgrade asks for a full sync (`set_schema_modified`); the package's is this value.
    assert_ne!(
        rows(&col, "SELECT scm FROM col"),
        json!([[1_795_600_000_000_i64]])
    );
}

/// The converted collection exports as v2, so its backup restores unchanged.
#[test]
fn a_converted_collection_is_not_converted_twice() {
    let root = TestDir::new();
    let (_, mut col) = restored(&root, &fixture("old_v1.apkg"));
    let package = root.file("again.colpkg");
    col.export_colpkg(&package, false, false, &JobContext::none())
        .unwrap();
    let before = rows(&col, REVLOG);
    drop(col);
    let again = TestDir::new();
    let (_, col) = restored(&again, &package);
    assert_eq!(rows(&col, REVLOG), before);
}

/// A collection restored from Anki's v1 before OLD-PACKAGES still says `schedVer` 1, or has no
/// key, but Jade has scheduled it as v2 since: its package says 2, and its answers stay.
#[test]
fn jades_own_package_is_scheduler_v2_and_keeps_its_answers() {
    for legacy in [false, true] {
        for stored in ["1", ""] {
            let root = TestDir::new();
            let mut source = CollectionBuilder::new(root.file("source.anki2"))
                .build()
                .unwrap();
            drop(source.remove_config("schedVer").unwrap());
            if !stored.is_empty() {
                source
                    .storage
                    .set_config_text("schedVer", stored, Usn(0), TimestampSecs(0))
                    .unwrap();
            }
            source.storage.db().execute_batch(ANSWERS).unwrap();
            let before = rows(&source, REVLOG);
            let package = root.file("own.colpkg");
            source
                .export_colpkg(&package, false, legacy, &JobContext::none())
                .unwrap();
            let (_, col) = restored(&root, &package);
            assert_eq!(rows(&col, REVLOG), before, "{legacy} {stored:?}");
            assert_eq!(
                config(&col, "schedVer"),
                Some(json!(2)),
                "{legacy} {stored:?}"
            );
        }
    }
}

/// Backups such a collection wrote before that: they carry the old `schedVer`, and are known as
/// Jade's by their stand-in collection.
#[test]
fn a_jade_backup_that_says_scheduler_v1_restores_as_it_is() {
    const CARDS: &str = "SELECT id, type, queue, left FROM cards ORDER BY id";
    for legacy in [false, true] {
        for missing in [false, true] {
            let root = TestDir::new();
            let mut source = CollectionBuilder::new(root.file("source.anki2"))
                .build()
                .unwrap();
            let basic = source.get_notetype_by_name("Basic").unwrap().unwrap().id;
            let mut note = source.new_note(basic).unwrap();
            note.fields[0] = "front".into();
            source.add_note(&mut note, DeckId(1)).unwrap();
            let db = source.storage.db();
            db.execute_batch(ANSWERS).unwrap();
            db.execute("UPDATE cards SET type = 2, queue = 1, left = 1", [])
                .unwrap();
            let before = (rows(&source, REVLOG), rows(&source, CARDS));
            let package = root.file("own.colpkg");
            source
                .export_colpkg(&package, false, legacy, &JobContext::none())
                .unwrap();
            let old = repacked(&root, &package, sched_ver_1(legacy, missing));
            let (_, col) = restored(&root, &old);
            let after = (rows(&col, REVLOG), rows(&col, CARDS));
            assert_eq!(after, before, "{legacy} {missing}");
        }
    }
}

/// Packages of today's Anki carry a stand-in collection too: Anki's, so a v1 collection in one is
/// converted.
#[test]
fn a_v1_package_with_ankis_stand_in_is_converted() {
    for (name, legacy) in [("latest.colpkg", false), ("legacy.colpkg", true)] {
        for missing in [false, true] {
            let root = TestDir::new();
            let sql = format!("{ANSWERS} {}", sched_ver_1(legacy, missing));
            let package = repacked(&root, &fixture(name), &sql);
            let (_, col) = restored(&root, &package);
            assert_eq!(
                rows(
                    &col,
                    "SELECT type, ease FROM revlog WHERE cid = 9001 ORDER BY id"
                ),
                json!([[0, 3], [0, 4], [1, 2], [2, 3], [2, 4]]),
                "{name} {missing}"
            );
            assert_eq!(config(&col, "schedVer"), Some(json!(2)), "{name}");
        }
    }
}

// ---- 39: names, tags and deletion records stored twice ----

/// Schema 11 has no unique constraints; Anki settles every clash while upgrading
/// (`storage/tag/mod.rs:150-155`, `schema18_upgrade.sql`, `storage/deck/mod.rs:377-401`,
/// `storage/notetype/mod.rs:358-367`, `notetype/mod.rs:271-297`, `decks/name.rs:194-207`).
#[test]
fn a_collection_with_duplicate_names_tags_and_graves_restores_like_anki() {
    let expected = anki("dups");
    let root = TestDir::new();
    let (_, col) = restored(&root, &fixture("old_dups.apkg"));
    assert_eq!(deck_names(&col), expected["decks"]);
    let notetypes = col.get_notetype_names().unwrap();
    assert_eq!(
        lower(notetypes.into_iter().map(|n| n.name)),
        expected["notetypes"]
    );
    let twin = col.get_notetype(crate::ids::NotetypeId(500)).unwrap();
    let twin = twin.unwrap();
    let fields: Vec<&str> = twin.fields.iter().map(|f| f.name.as_str()).collect();
    assert_eq!(json!(fields), expected["fields"]);
    let templates: Vec<&str> = twin.templates.iter().map(|t| t.name.as_str()).collect();
    assert_eq!(json!(templates), expected["templates"]);
    let tags = rows(&col, "SELECT tag FROM tags");
    let tags = tags.as_array().unwrap();
    assert_eq!(
        lower(tags.iter().map(|t| t[0].as_str().unwrap().to_owned())),
        expected["tags"]
    );
    assert_eq!(
        rows(&col, "SELECT oid, type FROM graves"),
        expected["graves"]
    );
    // Every card is still in its own deck.
    assert_eq!(
        rows(&col, "SELECT id, did FROM cards ORDER BY id"),
        json!([[101, 40], [102, 41], [103, 42], [104, 43]])
    );
}

/// The same upgrade runs on an `.apkg`: "Foo" and "foo" arrive as two decks, not one.
#[test]
fn an_apkg_with_duplicate_deck_names_keeps_the_decks_apart_like_anki() {
    let root = TestDir::new();
    let (col, _) = imported(&root, &fixture("old_dups.apkg"));
    assert_eq!(deck_names(&col), anki("dups")["apkgDecks"]);
}

/// Jade drops the empty parts of a deck name (A-Q20), so names that differ as stored can become
/// one.
#[test]
fn deck_names_that_clash_only_once_cleaned_up_restore() {
    let root = TestDir::new();
    let sql = "UPDATE col SET decks = json_set(decks, '$.40.name', 'A::B', '$.41.name', \
               'A::::B', '$.42.name', 'A:: b ')";
    let (_, col) = restored(&root, &edited(&root, "old_dups.apkg", sql));
    let names = deck_names(&col);
    for name in ["a::b", "a::b_", "a::b__"] {
        assert!(names.as_array().unwrap().contains(&json!(name)), "{names}");
    }
}

// ---- 40: fractional and out-of-range values ----

/// The columns Anki reads tolerantly (`storage/card/get_card.sql`, `storage/card/mod.rs:84, :90`,
/// `storage/revlog/get.sql`, `storage/revlog/mod.rs:43-44`), in both kinds of import.
#[test]
fn odd_card_and_review_values_read_like_anki() {
    const CARDS: &str = "SELECT id, CASE type WHEN 2 THEN NULL ELSE due END, ivl, odue, mod \
                         FROM cards ORDER BY id";
    let expected = anki("odd");
    let root = TestDir::new();
    let (_, col) = restored(&root, &fixture("old_odd.apkg"));
    assert_eq!(rows(&col, CARDS), expected["cards"]);
    assert_eq!(rows(&col, REVLOG), expected["revlog"]);
    let root = TestDir::new();
    let (col, log) = imported(&root, &fixture("old_odd.apkg"));
    // Without `mod`: Jade's .apkg import stamps cards with the import time (Anki keeps theirs).
    let without_mod = |cards: &Value| -> Vec<Value> {
        let cards = cards.as_array().unwrap().iter();
        cards.map(|c| json!(c.as_array().unwrap()[..4])).collect()
    };
    assert_eq!(
        without_mod(&rows(&col, CARDS)),
        without_mod(&expected["cards"])
    );
    assert_eq!(rows(&col, REVLOG), expected["revlog"]);
    // A-P08.02: each fixed value is reported (6 on the cards, 7 in the reviews).
    assert_eq!(log.fixed_values, 13);
}

/// What Anki refuses stays refused: an interval past u32 is not one of the tolerant columns'
/// fallbacks.
#[test]
fn an_interval_anki_cannot_read_is_still_refused() {
    let root = TestDir::new();
    let sql = "UPDATE cards SET ivl = 99999999999 WHERE id = 103";
    let package = edited(&root, "old_odd.apkg", sql);
    let err = restore(&package, &profile(root.path())).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::ImportFailed, "{err:?}");
}

// ---- C10: a creation date outside the calendar ----

/// Anki counts day 0 for any creation date in the future; one its date type can't hold leaves
/// the collection with nothing but errors. Jade moves it to the nearest date it can hold.
#[test]
fn a_collection_with_an_impossible_creation_date_opens_and_counts() {
    for (crt, today) in [
        (1_795_597_200_000, Some(0)), // milliseconds; real Anki reads day 0
        (9_007_199_254_740_991, Some(0)),
        (i64::MAX, Some(0)),
        (253_402_207_199, Some(0)),
        (-9_007_199_254_740_991, None),
        (i64::MIN, None),
    ] {
        let root = TestDir::new();
        let sql = format!("UPDATE col SET crt = {crt}");
        let package = edited(&root, "old_odd.apkg", &sql);
        let (_, mut col) = restored(&root, &package);
        let timing = col.timing_today().unwrap_or_else(|e| panic!("{crt}: {e}"));
        if let Some(today) = today {
            assert_eq!(timing.days_elapsed, today, "{crt}");
        }
        let tree = col.deck_tree_with_counts().unwrap();
        assert!(!tree.children.is_empty(), "{crt}");
        col.get_queued_cards(1, false).unwrap();
        // The .apkg path uses the same date for its day shift.
        imported(&root, &package);
    }
}

// ---- 41: a deck's own desired retention in a legacy export ----

/// Anki reads it as an integer percentage and drops anything else (`decks/schema11.rs:138-139`,
/// `serde.rs:14-21`); it writes one itself (`:373`). Real Anki keeps 90 and drops 90.0.
#[test]
fn a_legacy_export_writes_a_decks_retention_as_an_integer() {
    let root = TestDir::new();
    let mut col = CollectionBuilder::new(root.file("source.anki2"))
        .build()
        .unwrap();
    let mut decks = Vec::new();
    // 0.29 * 100 is 28.999998: rounded, not cut.
    for (name, retention, percent) in [("A", 0.95, 95), ("B", 0.9, 90), ("C", 0.29, 29)] {
        let id = col.add_deck(name).unwrap().output;
        let mut deck = col.get_deck(id).unwrap().unwrap();
        if let DeckKind::Normal(n) = &mut deck.kind {
            n.desired_retention = Some(retention);
        }
        col.update_deck(deck).unwrap();
        let basic = col.get_notetype_by_name("Basic").unwrap().unwrap().id;
        let mut note = col.new_note(basic).unwrap();
        note.fields[0] = name.into();
        col.add_note(&mut note, id).unwrap();
        decks.push((id.0.to_string(), percent));
    }
    let apkg = root.file("legacy.apkg");
    let options = ExportAnkiPackageOptions {
        scope: ExportScope::WholeCollection,
        with_scheduling: true,
        with_deck_configs: true,
        with_media: false,
        legacy: true,
    };
    col.export_apkg(&apkg, options, &JobContext::none())
        .unwrap();
    let colpkg = root.file("legacy.colpkg");
    col.export_colpkg(&colpkg, false, true, &JobContext::none())
        .unwrap();
    for package in [apkg, colpkg] {
        let db = Connection::open(collection_of(&root, &package)).unwrap();
        let text: String = db
            .query_row("SELECT decks FROM col", [], |r| r.get(0))
            .unwrap();
        let json: Value = serde_json::from_str(&text).unwrap();
        for (id, percent) in &decks {
            assert_eq!(json[id]["desiredRetention"].as_u64(), Some(*percent));
        }
    }
}

// ---- 42: media names Anki can't export ----

fn write_media(col: &Collection, name: impl AsRef<Path>, data: &[u8]) {
    let media = col.media_folder().unwrap();
    std::fs::create_dir_all(&media).unwrap();
    std::fs::write(media.join(name), data).unwrap();
}

/// A full export with media: the files it left out, and the names in the package.
fn full_export(root: &TestDir, col: &mut Collection) -> (Vec<String>, Vec<String>) {
    let out = root.file("full.colpkg");
    let left_out = col
        .export_colpkg(&out, true, false, &JobContext::none())
        .unwrap();
    let entries = PackageReader::open(&out).unwrap().media_entries().unwrap();
    (left_out, entries.into_iter().map(|e| e.name).collect())
}

/// Anki stops the export and asks for a media check (`import_export/package/media.rs:217-225,
/// :237-240`; its own test: `colpkg/tests.rs` `normalization_check_on_export`). Jade exports the
/// rest and says which files are missing; after the check they are in the package.
#[test]
#[cfg(not(target_vendor = "apple"))]
fn a_full_export_names_the_badly_named_media_files_it_leaves_out() {
    let mut names = vec![
        "e\u{301}.png".to_owned(),
        format!("{}.png", "x".repeat(130)),
    ];
    if cfg!(unix) {
        names.push("what?.png".into());
    }
    for name in names {
        let root = TestDir::new();
        let mut col = CollectionBuilder::new(root.file("source.anki2"))
            .build()
            .unwrap();
        write_media(&col, "fine.png", b"fine");
        write_media(&col, &name, b"bytes");
        let (left_out, exported) = full_export(&root, &mut col);
        assert_eq!(left_out, [name.as_str()]);
        assert_eq!(exported, ["fine.png"]);
        // Without media there is nothing to leave out.
        let out = root.file("no-media.colpkg");
        let left_out = col
            .export_colpkg(&out, false, false, &JobContext::none())
            .unwrap();
        assert!(left_out.is_empty());
        col.check_media(&JobContext::none()).unwrap();
        let (left_out, exported) = full_export(&root, &mut col);
        assert!(left_out.is_empty(), "{left_out:?}");
        assert_eq!(exported.len(), 2, "{name}");
    }
}

/// Check Media never rewrites templates or CSS, so it keeps a badly named file they name
/// (ANALYSIS §15; Anki renames it and the reference breaks). The full export must still work.
#[test]
#[cfg(unix)]
fn a_file_the_media_check_keeps_does_not_block_a_full_export() {
    let root = TestDir::new();
    let mut col = CollectionBuilder::new(root.file("source.anki2"))
        .build()
        .unwrap();
    let mut basic = col.get_notetype_by_name("Basic").unwrap().unwrap();
    basic.config.css = "@font-face { src: url(_a:b.ttf); }".into();
    col.update_notetype(basic).unwrap();
    write_media(&col, "_a:b.ttf", b"font");
    write_media(&col, "fine.png", b"fine");
    let check = col.check_media(&JobContext::none()).unwrap().output;
    assert!(check.renamed.is_empty(), "{:?}", check.renamed);
    let (left_out, exported) = full_export(&root, &mut col);
    assert_eq!(left_out, ["_a:b.ttf"]);
    assert_eq!(exported, ["fine.png"]);
}

/// A name that isn't text is reported too; Jade's own leftover temporaries are not worth a word.
#[test]
#[cfg(target_os = "linux")]
fn a_full_export_reports_names_that_are_not_text_but_not_its_own_temporaries() {
    use std::os::unix::ffi::OsStrExt;
    let root = TestDir::new();
    let mut col = CollectionBuilder::new(root.file("source.anki2"))
        .build()
        .unwrap();
    write_media(&col, "fine.png", b"fine");
    write_media(&col, "e\u{301}.png.athena-tmp", b"half");
    write_media(&col, std::ffi::OsStr::from_bytes(b"\xff.png"), b"raw");
    let (left_out, exported) = full_export(&root, &mut col);
    assert_eq!(left_out, ["\u{fffd}.png"]);
    assert_eq!(exported, ["fine.png"]);
}

/// On Apple systems a decomposed name on disk is the same file as its composed form, which is
/// what Anki exports (`media/files.rs:131-163`).
#[test]
#[cfg(target_vendor = "apple")]
fn a_decomposed_name_is_exported_composed_on_apple() {
    let root = TestDir::new();
    let mut col = CollectionBuilder::new(root.file("source.anki2"))
        .build()
        .unwrap();
    write_media(&col, "e\u{301}.png", b"bytes");
    let (left_out, exported) = full_export(&root, &mut col);
    assert!(left_out.is_empty());
    assert_eq!(exported, ["\u{e9}.png"]);
}
