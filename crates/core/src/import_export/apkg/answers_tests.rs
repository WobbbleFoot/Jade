//! Owner answers on import (FIX-IMPORT-ANS): A-Q6 range guard, A-Q20 deck names, A-P08.02
//! fix counts. Each test patches the real-Anki fixture (`latest.apkg`, schema 18) with SQL.

use std::io::Read;
use std::path::PathBuf;

use super::tests::{col_in, fixture};
use super::*;
use crate::error::AppErrorKind;
use crate::import_export::package::test_writer::{Method, TestDir, write_zip};

/// `latest.apkg` with `sql` (and optionally a blob rewrite) applied to its collection.
fn patched(dir: &TestDir, name: &str, sql: &str) -> PathBuf {
    patched_with(dir, name, |db| db.execute_batch(sql).unwrap())
}

pub(super) fn patched_with(
    dir: &TestDir,
    name: &str,
    edit: impl FnOnce(&rusqlite::Connection),
) -> PathBuf {
    patched_package(dir, "latest.apkg", name, edit)
}

/// The fixture package `package` (schema 18) with `edit` applied to its collection.
pub(super) fn patched_package(
    dir: &TestDir,
    package: &str,
    name: &str,
    edit: impl FnOnce(&rusqlite::Connection),
) -> PathBuf {
    let mut edit = Some(edit);
    let mut zip = zip::ZipArchive::new(std::fs::File::open(fixture(package)).unwrap()).unwrap();
    let mut entries: Vec<(String, Vec<u8>)> = Vec::new();
    for i in 0..zip.len() {
        let mut file = zip.by_index(i).unwrap();
        let mut data = Vec::new();
        file.read_to_end(&mut data).unwrap();
        entries.push((file.name().unwrap().into_owned(), data));
    }
    let db_path = dir.file(&format!("{name}.db"));
    for (entry, data) in &mut entries {
        if entry == "collection.anki21b" {
            std::fs::write(&db_path, zstd::decode_all(data.as_slice()).unwrap()).unwrap();
            {
                let db = rusqlite::Connection::open(&db_path).unwrap();
                db.create_collation("unicase", |a: &str, b: &str| {
                    unicase::UniCase::new(a).cmp(&unicase::UniCase::new(b))
                })
                .unwrap();
                if let Some(edit) = edit.take() {
                    edit(&db);
                }
            }
            *data = zstd::encode_all(std::fs::read(&db_path).unwrap().as_slice(), 0).unwrap();
        }
    }
    let out = dir.file(&format!("{name}.apkg"));
    let refs: Vec<(&str, &[u8], Method)> = entries
        .iter()
        .map(|(n, d)| (n.as_str(), d.as_slice(), Method::Stored))
        .collect();
    write_zip(&out, &refs);
    out
}

pub(super) fn try_import(col: &mut Collection, path: &std::path::Path) -> Result<ImportLog> {
    col.import_apkg(
        path,
        ImportAnkiPackageOptions::default(),
        &JobContext::none(),
    )
    .map(|out| out.output)
}

#[test]
fn a_q6_out_of_range_values_fail_with_the_object_named() {
    let too_big = (1i64 << 53) + 5;
    for (name, sql, object, field) in [
        (
            "note",
            format!("UPDATE notes SET id = {too_big} WHERE guid = 'guid0001'"),
            format!("note {too_big}"),
            "id",
        ),
        (
            "card",
            format!("UPDATE cards SET mod = -{too_big} WHERE id = (SELECT min(id) FROM cards)"),
            "card ".to_owned(),
            "mtime",
        ),
        (
            "deck",
            format!("UPDATE decks SET usn = 0, mtime_secs = {too_big} WHERE name = 'Lang'"),
            "deck ".to_owned(),
            "mtime",
        ),
        (
            "revlog",
            format!("UPDATE revlog SET usn = {too_big} WHERE id = (SELECT min(id) FROM revlog)"),
            "review log entry".to_owned(),
            "usn",
        ),
    ] {
        let dir = TestDir::new();
        let pkg = patched(&dir, name, &sql);
        let mut col = col_in(&dir, 0);
        let err = try_import(&mut col, &pkg).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::ImportFailed, "{name}");
        let details = err.details.clone().unwrap();
        assert_eq!(details["reason"], "idOutOfRange", "{name}");
        assert_eq!(details["field"], field, "{name}");
        assert!(
            details["object"].as_str().unwrap().starts_with(&object),
            "{name}: {details}"
        );
        assert!(err.message.contains(field), "{}", err.message);
        // Nothing was imported.
        let notes: i64 = col
            .storage
            .db()
            .query_row("SELECT count() FROM notes", [], |r| r.get(0))
            .unwrap();
        assert_eq!(notes, 0, "{name}");
    }
    // The boundary itself is fine.
    let dir = TestDir::new();
    let max = (1i64 << 53) - 1;
    let pkg = patched(
        &dir,
        "edge",
        &format!("UPDATE revlog SET id = {max} WHERE id = (SELECT min(id) FROM revlog)"),
    );
    let mut col = col_in(&dir, 0);
    assert!(try_import(&mut col, &pkg).is_ok());
}

#[test]
fn a_fix_import_2_usn_beyond_i32_reports_id_out_of_range() {
    // Inside +-(2^53-1) but beyond i32: used to surface as a generic `corrupt`.
    let big = i64::from(i32::MAX) + 1;
    for (name, sql, object) in [
        (
            "usn_note",
            format!("UPDATE notes SET usn = {big} WHERE guid = 'guid0001'"),
            "note ",
        ),
        (
            "usn_card",
            format!("UPDATE cards SET usn = {big} WHERE id = (SELECT min(id) FROM cards)"),
            "card ",
        ),
        (
            "usn_revlog",
            format!("UPDATE revlog SET usn = {big} WHERE id = (SELECT min(id) FROM revlog)"),
            "review log entry",
        ),
        (
            "usn_deck",
            format!("UPDATE decks SET usn = {big} WHERE name = 'Lang'"),
            "deck ",
        ),
    ] {
        let dir = TestDir::new();
        let pkg = patched(&dir, name, &sql);
        let mut col = col_in(&dir, 0);
        let err = try_import(&mut col, &pkg).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::ImportFailed, "{name}");
        let details = err.details.clone().unwrap();
        assert_eq!(details["reason"], "idOutOfRange", "{name}: {details}");
        assert_eq!(details["field"], "usn", "{name}");
        assert!(
            details["object"].as_str().unwrap().starts_with(object),
            "{name}"
        );
    }
}

#[test]
fn a_q20_empty_deck_name_parts_are_dropped_and_reported() {
    let dir = TestDir::new();
    // Native separator is \x1f: "Lang\x1f\x1fJapanese Vocab" is `Lang::::Japanese Vocab`.
    let pkg = patched(
        &dir,
        "deckname",
        "UPDATE decks SET name = 'Lang' || char(31) || char(31) || 'Japanese Vocab' \
         WHERE name = 'Lang' || char(31) || 'Japanese Vocab'",
    );
    let mut col = col_in(&dir, 0);
    let log = try_import(&mut col, &pkg).unwrap();
    assert!(
        col.get_deck_by_name("Lang::Japanese Vocab")
            .unwrap()
            .is_some()
    );
    let names: Vec<String> = col
        .get_all_decks()
        .unwrap()
        .into_iter()
        .map(|d| d.name)
        .collect();
    assert!(!names.iter().any(|n| n.contains("::::")), "{names:?}");
    assert_eq!(log.fixed_values, 1);
}

#[test]
fn a_p08_02_fixed_values_are_counted() {
    let dir = TestDir::new();
    let pkg = patched_with(&dir, "fixes", |db| {
        db.execute_batch(
            "UPDATE cards SET ivl = -3, factor = -1 WHERE id = (SELECT min(id) FROM cards); \
             UPDATE revlog SET time = -5 WHERE id = (SELECT min(id) FROM revlog); \
             UPDATE notes SET flds = flds || char(31) || 'extra' WHERE guid = 'guid0001';",
        )
        .unwrap();
        // One preset with a 3-entry Easy Days list.
        let (id, blob): (i64, Vec<u8>) = db
            .query_row("SELECT id, config FROM deck_config LIMIT 1", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        let mut c =
            <crate::import_export::foreign::proto::DeckConfigProto as prost::Message>::decode(
                blob.as_slice(),
            )
            .unwrap();
        c.easy_days_percentages = vec![1.0, 0.5, 0.0];
        db.execute(
            "UPDATE deck_config SET config = ?1 WHERE id = ?2",
            rusqlite::params![prost::Message::encode_to_vec(&c), id],
        )
        .unwrap();
    });
    let mut col = col_in(&dir, 0);
    let log = try_import(&mut col, &pkg).unwrap();
    // 3 clamped counters + 1 Easy Days reset + 1 note field count.
    assert_eq!(log.fixed_values, 5);
    assert_eq!(log.dropped_other, 0);
    assert_eq!(log.backup_path, None);
    // A clean package reports nothing.
    let dir = TestDir::new();
    let mut col = col_in(&dir, 0);
    let log = try_import(&mut col, &fixture("latest.apkg")).unwrap();
    assert_eq!((log.fixed_values, log.dropped_other), (0, 0));
}
