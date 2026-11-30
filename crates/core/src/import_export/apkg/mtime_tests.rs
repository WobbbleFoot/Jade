//! APKG-MTIME-PARITY: an `.apkg` update decides on mtimes only, never on content, and a write
//! stores the incoming note's mtime and the import's usn, as Anki does
//! (`rslib/src/import_export/package/apkg/import/notes.rs:416-428`, `521-531`). The expected
//! values are what real Anki 26.09.4 reported (`tools/parity/gen_apkg_mtime.py` ->
//! `crates/testkit/fixtures/parity/apkg_mtime.json`). The testkit replay compares the same file
//! through the public API; only here can the `usn` column be set and read.

use super::answers_tests::patched_with;
use super::tests::{col_in, col_without_stock, fixture};
use super::*;
use crate::error::AppErrorKind;
use crate::import_export::package::test_writer::TestDir;

fn mtime_fixture() -> serde_json::Value {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../testkit/fixtures/parity/apkg_mtime.json");
    serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap()
}

fn mode_of(name: &str) -> UpdateCondition {
    match name {
        "IfNewer" => UpdateCondition::IfNewer,
        "Always" => UpdateCondition::Always,
        _ => UpdateCondition::Never,
    }
}

fn import_mtime_package(col: &mut Collection, mode: UpdateCondition) -> OpOutput<ImportLog> {
    let options = ImportAnkiPackageOptions {
        update_notes: mode,
        ..ImportAnkiPackageOptions::default()
    };
    col.import_apkg(&fixture("apkg_mtime.apkg"), options, &JobContext::none())
        .unwrap()
}

fn sql(col: &Collection, statement: &str, params: impl rusqlite::Params) {
    col.storage.db().execute(statement, params).unwrap();
}

/// `(fields, sorted tags, mod, usn)` of the only note, straight from the row.
fn note_row(col: &Collection) -> (Vec<String>, Vec<String>, i64, i64) {
    let (flds, tags, mtime, usn): (String, String, i64, i64) = col
        .storage
        .db()
        .query_row("SELECT flds, tags, mod, usn FROM notes", [], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })
        .unwrap();
    let mut tags: Vec<String> = tags.split_whitespace().map(str::to_owned).collect();
    tags.sort();
    (
        flds.split('\u{1f}').map(str::to_owned).collect(),
        tags,
        mtime,
        usn,
    )
}

fn card_count(col: &Collection) -> i64 {
    col.storage
        .db()
        .query_row("SELECT count() FROM cards", [], |r| r.get(0))
        .unwrap()
}

/// The flags in the fixture's names; `browser_sidebar` has no counterpart (Anki leaves it false).
fn flags(c: &crate::ops::OpChanges) -> serde_json::Value {
    serde_json::json!({
        "card": c.cards, "note": c.notes, "deck": c.decks, "tag": c.tags,
        "notetype": c.notetypes, "config": c.config, "deck_config": c.deck_config,
        "mtime": c.mtime, "browser_table": c.browser_table, "browser_sidebar": false,
        "note_text": c.note_text, "study_queues": c.study_queues,
    })
}

#[test]
fn apkg_mtime_matches_real_anki() {
    let doc = mtime_fixture();
    let source = doc["sourceMtime"].as_i64().unwrap();
    let mut failures = Vec::new();
    for scenario in doc["scenarios"].as_array().unwrap() {
        let name = scenario["name"].as_str().unwrap();
        let input = &scenario["input"];
        let want = &scenario["output"];
        let mode = mode_of(input["mode"].as_str().unwrap());
        let dir = TestDir::new();
        let mut col = col_without_stock(&dir, 0);
        import_mtime_package(&mut col, mode);
        if input["twice"] != true {
            // The target note: mtime S + offset and usn 7, so a write shows as usn -1.
            let mtime = source + input["targetMtimeOffset"].as_i64().unwrap();
            let usn = input["targetUsn"].as_i64().unwrap();
            sql(&col, "UPDATE notes SET mod = ?1, usn = ?2", [mtime, usn]);
            if input["differs"] == true {
                sql(
                    &col,
                    "UPDATE notes SET flds = 'front' || char(31) || 'target back'",
                    [],
                );
            }
            if input["tagsOnly"] == true {
                sql(&col, "UPDATE notes SET tags = ' beta '", []);
            }
        }
        let out = import_mtime_package(&mut col, mode);
        let log = &out.output;
        let (fields, tags, mtime, usn) = note_row(&col);
        let ours = serde_json::json!({
            "new": log.new.len(), "updated": log.updated.len(),
            "duplicate": log.duplicate.len(), "conflicting": log.conflicting.len(),
            "foundNotes": log.found_notes, "fields": fields, "tags": tags,
            "mod": mtime, "usn": usn, "cards": card_count(&col),
            "changes": flags(&out.changes),
        });
        let anki = serde_json::json!({
            "new": want["new"], "updated": want["updated"], "duplicate": want["duplicate"],
            "conflicting": want["conflicting"], "foundNotes": want["foundNotes"],
            "fields": want["note"]["fields"], "tags": want["note"]["tags"],
            "mod": want["note"]["mod"], "usn": want["note"]["usn"], "cards": want["cards"],
            "changes": want["changes"],
        });
        if ours != anki {
            failures.push(format!("{name}:\n  ours {ours}\n  anki {anki}"));
        }
    }
    assert!(
        failures.is_empty(),
        "{} scenario(s) differ from Anki 26.09.4:\n{}",
        failures.len(),
        failures.join("\n")
    );
}

#[test]
fn an_mtime_only_import_is_one_undo_entry_that_restores_mtime_and_usn() {
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    import_mtime_package(&mut col, UpdateCondition::IfNewer);
    // Identical content, target older: Anki bumps the note to the incoming mtime and usn -1.
    sql(&col, "UPDATE notes SET mod = 5, usn = 7", []);
    let out = import_mtime_package(&mut col, UpdateCondition::IfNewer);
    assert_eq!(out.op, Op::Import);
    assert_eq!(out.output.updated.len(), 1);
    assert!(out.changes.notes && out.changes.note_text && out.changes.mtime);
    assert!(!out.changes.cards && !out.changes.study_queues);
    assert!(!out.changes.tags && !out.changes.decks && !out.changes.notetypes);
    let (_, _, mtime, usn) = note_row(&col);
    assert_eq!((mtime, usn), (1_795_600_000, -1));
    col.undo().unwrap();
    let (_, _, mtime, usn) = note_row(&col);
    assert_eq!((mtime, usn), (5, 7));
}

/// Every note's `(guid, flds, mod, usn)`, in id order.
fn note_snapshot(col: &Collection) -> Vec<(String, String, i64, i64)> {
    col.storage
        .db()
        .prepare("SELECT guid, flds, mod, usn FROM notes ORDER BY id")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

#[test]
fn a_matching_note_with_an_out_of_range_mtime_aborts_and_writes_nothing() {
    let dir = TestDir::new();
    let mut col = col_in(&dir, 0);
    col.import_apkg(
        &fixture("latest.apkg"),
        ImportAnkiPackageOptions::default(),
        &JobContext::none(),
    )
    .unwrap();
    let before = note_snapshot(&col);
    let too_big = (1i64 << 53) + 5;
    let pkg = patched_with(&dir, "bigmtime", |db| {
        db.execute(
            "UPDATE notes SET mod = ?1 WHERE guid = 'guid0001'",
            [too_big],
        )
        .unwrap();
    });
    let err = col
        .import_apkg(
            &pkg,
            ImportAnkiPackageOptions::default(),
            &JobContext::none(),
        )
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::ImportFailed);
    assert_eq!(err.details.unwrap()["reason"], "idOutOfRange");
    assert_eq!(note_snapshot(&col), before);
}
