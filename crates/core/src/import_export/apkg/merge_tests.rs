//! MERGE-NOTETYPES-a: `.apkg` imports with "merge note types" on. The expected states are what
//! real Anki 26.09.4 left behind (`tools/parity/gen_apkg_merge.py` ->
//! `crates/testkit/fixtures/parity/packages/apkg_merge.json`); the generator's header explains
//! each package and scenario.

use super::tests::{col_without_stock, fixture};
use super::*;
use crate::import_export::package::test_writer::TestDir;
use crate::notetype::{NoteField, NotetypeKind};

const SOURCE_ID: i64 = 1_795_800_000_001;
const SENTINEL: i64 = 1;

fn scenario(name: &str) -> (Vec<String>, serde_json::Value) {
    let doc: serde_json::Value =
        serde_json::from_slice(&std::fs::read(fixture("apkg_merge.json")).unwrap()).unwrap();
    let found = doc["scenarios"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["name"] == name)
        .unwrap()
        .clone();
    let steps = found["steps"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p.as_str().unwrap().to_owned())
        .collect();
    (steps, found["output"].clone())
}

/// The generator's options: merge on, notes always updated, with scheduling; note types
/// always updated, or if newer for a step written `<package>?ifNewer`.
fn import(col: &mut Collection, step: &str) -> Result<()> {
    let (package, update_notetypes) = match step.strip_suffix("?ifNewer") {
        Some(p) => (p, UpdateCondition::IfNewer),
        None => (step, UpdateCondition::Always),
    };
    col.import_apkg(
        &fixture(package),
        merge_options(update_notetypes),
        &JobContext::none(),
    )
    .map(|_| ())
}

fn merge_options(update_notetypes: UpdateCondition) -> ImportAnkiPackageOptions {
    ImportAnkiPackageOptions {
        with_scheduling: true,
        merge_notetypes: true,
        update_notes: UpdateCondition::Always,
        update_notetypes,
        ..ImportAnkiPackageOptions::default()
    }
}

/// The generator's local edit: a field "Local" added to the source type by the user.
fn add_local_field(col: &mut Collection) {
    let mut nt = col.get_notetype(NotetypeId(SOURCE_ID)).unwrap().unwrap();
    nt.fields.push(NoteField {
        ord: None,
        name: "Local".into(),
        ..nt.fields[0].clone()
    });
    nt.fields.last_mut().unwrap().config.id = None;
    col.update_notetype(nt).unwrap();
}

fn scm(col: &Collection) -> i64 {
    col.storage
        .db()
        .query_row("SELECT scm FROM col", [], |r| r.get(0))
        .unwrap()
}

/// The generator's `state()` (without `schemaMarked` and `results`).
fn state(col: &Collection) -> serde_json::Value {
    let mut nts: Vec<Notetype> = col
        .get_notetype_names()
        .unwrap()
        .into_iter()
        .map(|e| col.get_notetype(e.id).unwrap().unwrap())
        .collect();
    nts.sort_by_key(|nt| (nt.id.0 != SOURCE_ID, nt.id.0));
    let notetypes: Vec<serde_json::Value> = nts
        .iter()
        .map(|nt| {
            serde_json::json!({
                "isSource": nt.id.0 == SOURCE_ID,
                "name": nt.name,
                "kind": i32::from(nt.config.kind == NotetypeKind::Cloze),
                "fieldNames": nt.fields.iter().map(|f| f.name.clone()).collect::<Vec<_>>(),
                "templateNames": nt.templates.iter().map(|t| t.name.clone()).collect::<Vec<_>>(),
            })
        })
        .collect();
    let mut stmt = col
        .storage
        .db()
        .prepare("SELECT id, guid FROM notes ORDER BY guid")
        .unwrap();
    let rows: Vec<(i64, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    let notes: Vec<serde_json::Value> = rows
        .into_iter()
        .map(|(nid, guid)| {
            let note = col.get_note(NoteId(nid)).unwrap().unwrap();
            let nt = col.get_notetype(note.notetype_id).unwrap().unwrap();
            let fields: serde_json::Map<String, serde_json::Value> = nt
                .fields
                .iter()
                .zip(&note.fields)
                .map(|(f, v)| (f.name.clone(), serde_json::json!(v)))
                .collect();
            let mut cards = col.get_cards_of_note(NoteId(nid)).unwrap();
            cards.sort_by_key(|c| c.template_idx);
            let cards: Vec<serde_json::Value> = cards
                .iter()
                .map(|c| {
                    let revlog: i64 = col
                        .storage
                        .db()
                        .query_row("SELECT count() FROM revlog WHERE cid = ?1", [c.id.0], |r| {
                            r.get(0)
                        })
                        .unwrap();
                    serde_json::json!({
                        "ord": c.template_idx,
                        "template": nt.templates[usize::from(c.template_idx)].name,
                        "ivl": c.interval,
                        "due": c.due,
                        "revlog": revlog,
                    })
                })
                .collect();
            serde_json::json!({
                "guid": guid,
                "onSource": note.notetype_id.0 == SOURCE_ID,
                "fields": fields,
                "cards": cards,
            })
        })
        .collect();
    serde_json::json!({ "notetypes": notetypes, "notes": notes })
}

/// Replays scenario `name` and compares with Anki's result. The scm baseline (a sentinel; the
/// test clock is fixed, so "modified now" would rewrite the same value) is set after every step
/// but the last, as the generator reads it, so `schemaMarked` is about the final step.
fn check(name: &str) {
    let (steps, mut expected) = scenario(name);
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    let mut results = Vec::new();
    for (i, step) in steps.iter().enumerate() {
        if step == "local:addField:Local" {
            add_local_field(&mut col);
            results.push("local edit".to_owned());
        } else if let Some(mtime) = step.strip_prefix("local:ntMtime:") {
            col.storage
                .db()
                .execute(
                    "UPDATE notetypes SET mtime_secs = ?1 WHERE id = ?2",
                    [mtime.parse::<i64>().unwrap(), SOURCE_ID],
                )
                .unwrap();
            results.push("local edit".to_owned());
        } else {
            let result = import(&mut col, step);
            if let Err(e) = &result {
                // Anki raises NotetypeKindMergeConflict; ours carries the same reason.
                assert_eq!(
                    e.kind,
                    crate::error::AppErrorKind::ImportFailed,
                    "{name}: {e:?}"
                );
                assert_eq!(
                    e.details.as_ref().unwrap()["reason"],
                    "notetypeKindMergeConflict",
                    "{name}"
                );
            }
            results.push(if result.is_ok() { "ok" } else { "BackendError" }.to_owned());
        }
        if i + 1 < steps.len() {
            col.storage
                .db()
                .execute("UPDATE col SET scm = ?1", [SENTINEL])
                .unwrap();
        }
    }
    let mut got = state(&col);
    got["schemaMarked"] = serde_json::json!(scm(&col) != SENTINEL);
    got["results"] = serde_json::json!(results);
    let o = expected.as_object_mut().unwrap();
    o.retain(|k, _| ["notetypes", "notes", "schemaMarked", "results"].contains(&k.as_str()));
    assert_eq!(got, expected, "{name}");
}

#[test]
fn an_added_field_is_merged_into_the_existing_type() {
    check("addedField");
}

#[test]
fn swapped_fields_keep_each_value_in_its_own_field() {
    check("swappedFields");
}

#[test]
fn a_template_moved_first_keeps_card_ords_right() {
    check("templateFirst");
}

#[test]
fn merging_never_removes_a_local_field() {
    check("localField");
}

#[test]
fn a_cloze_and_a_normal_type_are_not_merged() {
    check("clozeConflict");
}

#[test]
fn a_renamed_type_takes_the_packages_name() {
    check("renamedType");
}

#[test]
fn if_newer_with_ours_newer_writes_ours_merged() {
    check("ifNewerOursMerged");
}

fn import_merge(col: &mut Collection, package: &str, merge: bool) -> ImportLog {
    let options = ImportAnkiPackageOptions {
        merge_notetypes: merge,
        ..merge_options(UpdateCondition::Always)
    };
    col.import_apkg(&fixture(package), options, &JobContext::none())
        .unwrap()
        .output
}

fn guid_of(col: &Collection, nid: NoteId) -> String {
    col.get_note(nid).unwrap().unwrap().guid
}

/// Round 1, point 2: until MERGE-NOTETYPES-b folds earlier copies, a merge import of a type
/// that an earlier non-merge import copied (original_id = its id) behaves as without merging:
/// the copy is reused and its notes are updated, not logged as conflicting.
#[test]
fn with_an_earlier_copy_a_merge_import_reuses_it_as_before() {
    let run = |merge_last: bool| {
        let dir = TestDir::new();
        let mut col = col_without_stock(&dir, 0);
        import_merge(&mut col, "apkg_merge_v1.apkg", false);
        import_merge(&mut col, "apkg_merge_added.apkg", false);
        let log = import_merge(&mut col, "apkg_merge_added_v3.apkg", merge_last);
        let updated: Vec<String> = log.updated.iter().map(|n| guid_of(&col, n.id)).collect();
        let conflicting = log.conflicting.len();
        (state(&col), updated, conflicting, dir)
    };
    let (merged, updated, conflicting, _a) = run(true);
    let (plain, updated_plain, conflicting_plain, _b) = run(false);
    assert_eq!(merged, plain);
    assert_eq!((&updated, conflicting), (&updated_plain, conflicting_plain));
    assert!(updated.contains(&"mguid2".to_owned()), "{updated:?}");
}

/// Round 1, point 3: a cloze/normal conflict is found before any media file is copied.
#[test]
fn a_kind_conflict_copies_no_media() {
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    import_merge(&mut col, "apkg_merge_v1.apkg", true);
    let result = col.import_apkg(
        &fixture("apkg_merge_v1_cloze.apkg"),
        merge_options(UpdateCondition::Always),
        &JobContext::none(),
    );
    assert!(result.is_err());
    assert!(!col.media_file_path("merge-conflict.png").unwrap().exists());
    // The control: without merging the same package copies that file (the name is right).
    import_merge(&mut col, "apkg_merge_v1_cloze.apkg", false);
    assert!(col.media_file_path("merge-conflict.png").unwrap().exists());
}

/// Round 1, point 4a: our cards' review state and revlog survive a merge. Anki's merge keeps our
/// field and template order (see the fixtures), so our ords stay put; the remap only appends.
#[test]
fn our_review_cards_and_revlog_survive_a_merge() {
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    import_merge(&mut col, "apkg_merge_v1.apkg", true);
    let db = col.storage.db();
    db.execute(
        "UPDATE cards SET type = 2, queue = 2, ivl = 10, due = 99, factor = 2500 \
         WHERE nid = (SELECT id FROM notes WHERE guid = 'mguid1') AND ord = 1",
        [],
    )
    .unwrap();
    db.execute(
        "INSERT INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) \
         SELECT 1795700000000, id, -1, 3, 10, 1, 2500, 5000, 1 FROM cards \
         WHERE nid = (SELECT id FROM notes WHERE guid = 'mguid1') AND ord = 1",
        [],
    )
    .unwrap();
    import_merge(&mut col, "apkg_merge_template_first.apkg", true);
    let notes = state(&col)["notes"].clone();
    let ours = notes
        .as_array()
        .unwrap()
        .iter()
        .find(|n| n["guid"] == "mguid1")
        .unwrap();
    let card2 = &ours["cards"][1];
    assert_eq!(card2["template"], "Card 2");
    assert_eq!(
        (&card2["ivl"], &card2["due"], &card2["revlog"]),
        (
            &serde_json::json!(10),
            &serde_json::json!(99),
            &serde_json::json!(1)
        )
    );
}

/// Round 1, point 4d: undoing a merge import restores our note type, notes and cards.
#[test]
fn undoing_a_merge_import_restores_the_collection() {
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    import_merge(&mut col, "apkg_merge_v1.apkg", true);
    let before = state(&col);
    import_merge(&mut col, "apkg_merge_template_first.apkg", true);
    assert_ne!(state(&col), before);
    col.undo().unwrap();
    assert_eq!(state(&col), before);
}
