//! MERGE-NOTETYPES-a: `.apkg` imports with "merge note types" on. The expected states are what
//! real Anki 26.09.4 left behind (`tools/parity/gen_apkg_merge.py` ->
//! `crates/testkit/fixtures/parity/packages/apkg_merge.json`); the generator's header explains
//! each package and scenario.

use super::tests::{add_notes, cancel_on_card_generation, col_without_stock, fixture};
use super::*;
use crate::import_export::package::test_writer::TestDir;
use crate::notes::Note;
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

/// The generator's options: merge on (off for a step written `<package>?noMerge`), notes
/// always updated, with scheduling; note types always updated, or if newer for a step written
/// `<package>?ifNewer`.
fn import(col: &mut Collection, step: &str) -> Result<()> {
    let (package, merge) = match step.strip_suffix("?noMerge") {
        Some(p) => (p, false),
        None => (step, true),
    };
    let (package, update_notetypes) = match package.strip_suffix("?ifNewer") {
        Some(p) => (p, UpdateCondition::IfNewer),
        None => (package, UpdateCondition::Always),
    };
    let options = ImportAnkiPackageOptions {
        merge_notetypes: merge,
        ..merge_options(update_notetypes)
    };
    col.import_apkg(&fixture(package), options, &JobContext::none())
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
                "notetype": nt.name,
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

#[test]
fn a_local_field_and_an_added_field_are_both_kept() {
    check("localPlusAdded");
}

#[test]
fn an_earlier_copy_is_folded_into_the_type() {
    check("foldEarlierCopy");
}

#[test]
fn two_earlier_copies_are_folded_into_the_type() {
    check("foldTwoCopies");
}

#[test]
fn our_note_on_another_type_moves_to_the_incoming_type() {
    check("guidOnOtherType");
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

/// Retargeted by MERGE-NOTETYPES-b (was `with_an_earlier_copy_a_merge_import_reuses_it_as_before`,
/// which pinned -a's stopgap: the import behaved as without merging). A merge import of a type
/// that an earlier non-merge import copied folds the copy in, as Anki (`foldEarlierCopy`): one
/// type, both notes on it and updated, nothing logged as conflicting.
#[test]
fn with_an_earlier_copy_a_merge_import_folds_it_in() {
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    import_merge(&mut col, "apkg_merge_v1.apkg", false);
    import_merge(&mut col, "apkg_merge_added.apkg", false);
    // NOTETYPE-DELETE-AUX: the folded copy's aux config and add-on blob go with it.
    let names = col.get_notetype_names().unwrap();
    let copy = names.iter().find(|n| n.id.0 != SOURCE_ID).unwrap().id;
    let aux = format!("_nt_{}_lastDeck", copy.0);
    col.storage
        .set_config_text(&aux, "1", Usn(0), crate::time::TimestampSecs(0))
        .unwrap();
    col.set_other_blob(OtherKind::Notetype, copy.0, Some(b"addon"))
        .unwrap();
    let log = import_merge(&mut col, "apkg_merge_added_v3.apkg", true);
    assert_eq!(
        (
            col.storage.get_config_text(&aux).unwrap(),
            col.other_blob(OtherKind::Notetype, copy.0).unwrap()
        ),
        (None, None)
    );
    let mut updated: Vec<String> = log.updated.iter().map(|n| guid_of(&col, n.id)).collect();
    updated.sort();
    assert_eq!(updated, ["mguid1", "mguid2"]);
    assert!(log.conflicting.is_empty(), "{:?}", log.conflicting);
    let (_, expected) = scenario("foldEarlierCopy");
    let got = state(&col);
    assert_eq!(
        (&got["notetypes"], &got["notes"]),
        (&expected["notetypes"], &expected["notes"])
    );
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

// Round 1 of the MERGE-NOTETYPES-b review: packages built in memory from the fixtures.

fn read_set(package: &str) -> ImportSet {
    let mut reader = PackageReader::open(&fixture(package)).unwrap();
    ImportSet::read_package(&mut reader, &crate::progress::JobContext::none()).unwrap()
}

/// What `import_apkg` does after the media, for a package changed in memory: merge on.
fn import_set(col: &mut Collection, set: &ImportSet) -> Result<ImportLog> {
    let options = merge_options(UpdateCondition::Always);
    col.transact(Op::Import, |col| {
        Merger::new(col, set, options, HashMap::new())?.run(col, &JobContext::none())
    })
    .map(|out| out.output)
}

/// v1's note type under `id` (named `name`, same field and template ids) with `mguid1` on it
/// as note `nid`.
fn v1_type_as(set: &ImportSet, id: i64, name: &str, nid: i64) -> (Notetype, Note) {
    let mut nt = set.notetypes[0].clone();
    nt.id = NotetypeId(id);
    nt.name = name.into();
    let mut note = set.notes[0].clone();
    note.id = NoteId(nid);
    note.notetype_id = nt.id;
    (nt, note)
}

fn note_by_guid(col: &Collection, guid: &str) -> crate::notes::Note {
    let nid: i64 = col
        .storage
        .db()
        .query_row("SELECT id FROM notes WHERE guid = ?1", [guid], |r| r.get(0))
        .unwrap();
    col.get_note(NoteId(nid)).unwrap().unwrap()
}

/// Item 1a: the package has `mguid1` on two types P1 and P2, ours is on X. Only the first package
/// row decides where our note goes (Anki keys its conflicts by type pair in a HashMap,
/// apkg/import/notes.rs:556-575, so its choice is unspecified; Jade takes the import loop's
/// order, :341-351); the P2 row is then a conflict, and the import finishes, as Anki's does.
#[test]
fn one_guid_on_two_package_types_moves_our_note_once() {
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    import_merge(&mut col, "apkg_merge_v1.apkg", true);
    let mut set = read_set("apkg_merge_v1.apkg");
    let (p1, mut n1) = v1_type_as(&set, 9_001, "P1", 7_001);
    let (p2, n2) = v1_type_as(&set, 9_002, "P2", 7_002);
    n1.fields[0] = "from P1".into();
    n1.mtime = TimestampSecs(n1.mtime.0 + 1);
    set.notetypes = vec![p1, p2];
    set.notes = vec![n1, n2];
    set.cards.clear();
    set.revlog.clear();
    let log = import_set(&mut col, &set).unwrap();
    let ours = note_by_guid(&col, "mguid1");
    assert_eq!(ours.notetype_id, NotetypeId(9_001));
    assert_eq!(ours.fields[0], "from P1");
    assert_eq!(log.conflicting.len(), 1);
    assert_eq!(col.get_cards_of_note(ours.id).unwrap().len(), 2);
    assert!(col.get_notetype(NotetypeId(SOURCE_ID)).unwrap().is_none());
}

/// NOTETYPE-FIRST-BY-NAME: a merge import that removes our emptied type resets the current note
/// type as a user removal does, to the first by name (Anki `delete_merged_unused_notetypes`,
/// notes.rs:509-517 -> `remove_notetype_inner`, notetype/mod.rs:806-812; real Anki's
/// get_notetype_names.sql comes back in name order, see notetype/schema_tests.rs). Our "AAA" has a
/// higher id than the package's P1, so the first by id would be P1.
#[test]
fn a_merge_import_removal_resets_current_to_the_first_by_name() {
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    import_merge(&mut col, "apkg_merge_v1.apkg", true);
    let mut set = read_set("apkg_merge_v1.apkg");
    let mut aaa = set.notetypes[0].clone();
    aaa.id = NotetypeId(0);
    aaa.name = "AAA".into();
    let aaa = col.add_notetype(aaa).unwrap().output;
    let (p1, mut n1) = v1_type_as(&set, 9_001, "P1", 7_001);
    assert!(p1.id < aaa);
    n1.mtime = TimestampSecs(n1.mtime.0 + 1);
    set.notetypes = vec![p1];
    set.notes = vec![n1];
    set.cards.clear();
    set.revlog.clear();
    import_set(&mut col, &set).unwrap();
    assert!(col.get_notetype(NotetypeId(SOURCE_ID)).unwrap().is_none());
    assert_eq!(col.current_notetype_id().unwrap(), Some(aaa));
}

/// Item 1b: our note is on P1; the package has it on P1 first, then on P2 (templates in the
/// other order). The first row matches, so nothing moves; the P2 row is a conflict and leaves the
/// note and its card ords alone.
#[test]
fn a_later_row_on_another_type_does_not_move_our_note() {
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    let mut set = read_set("apkg_merge_v1.apkg");
    let (p1, n1) = v1_type_as(&set, 9_001, "P1", 7_001);
    set.notetypes = vec![p1.clone()];
    set.notes = vec![n1.clone()];
    for card in &mut set.cards {
        card.note_id = n1.id;
    }
    import_set(&mut col, &set).unwrap();
    set.cards.clear();
    set.revlog.clear();
    let ours = note_by_guid(&col, "mguid1");
    col.storage
        .db()
        .execute(
            "UPDATE cards SET type = 2, queue = 2, ivl = 10, due = 99 WHERE nid = ?1 AND ord = 0",
            [ours.id.0],
        )
        .unwrap();
    let (mut p2, n2) = v1_type_as(&set, 9_002, "P2", 7_002);
    p2.templates.swap(0, 1);
    for (i, t) in p2.templates.iter_mut().enumerate() {
        t.ord = Some(u32::try_from(i).unwrap());
    }
    set.notetypes = vec![p1, p2];
    set.notes = vec![n1, n2];
    let log = import_set(&mut col, &set).unwrap();
    let ours = note_by_guid(&col, "mguid1");
    assert_eq!(ours.notetype_id, NotetypeId(9_001));
    assert_eq!(log.conflicting.len(), 1);
    let reviewed: Vec<u16> = col
        .get_cards_of_note(ours.id)
        .unwrap()
        .iter()
        .filter(|c| c.interval == 10)
        .map(|c| c.template_idx)
        .collect();
    assert_eq!(reviewed, [0], "the Card 1 review card must stay on Card 1");
}

/// Item 2: the package holds our copy C (before the source type F) with a field added. F's fold
/// must take C as it is now, after its own merge, not as it was before the import.
#[test]
fn a_sibling_merged_earlier_in_the_import_is_folded_as_saved() {
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    import_merge(&mut col, "apkg_merge_v1.apkg", false);
    import_merge(&mut col, "apkg_merge_added.apkg", false);
    let copy_id = col
        .get_notetype_names()
        .unwrap()
        .into_iter()
        .map(|e| e.id)
        .find(|id| id.0 != SOURCE_ID)
        .unwrap();
    let mut copy = col.get_notetype(copy_id).unwrap().unwrap();
    copy.mtime = TimestampSecs(copy.mtime.0 + 1000);
    copy.fields.push(NoteField {
        ord: None,
        name: "New".into(),
        ..copy.fields[0].clone()
    });
    copy.fields.last_mut().unwrap().config.id = Some(424_242);
    let mut set = read_set("apkg_merge_added_v3.apkg");
    let mut on_copy = set.notes[0].clone();
    on_copy.id = NoteId(7_009);
    on_copy.guid = "mguid9".into();
    on_copy.notetype_id = copy_id;
    on_copy.fields = vec!["f9".into(), "b9".into(), "e9".into(), "n9".into()];
    set.notetypes.insert(0, copy);
    set.notes.push(on_copy);
    set.cards.clear();
    set.revlog.clear();
    import_set(&mut col, &set).unwrap();
    let source = col.get_notetype(NotetypeId(SOURCE_ID)).unwrap().unwrap();
    let names: Vec<&str> = source.fields.iter().map(|f| f.name.as_str()).collect();
    assert_eq!(names, ["Front", "Back", "Extra", "New"]);
    let moved = note_by_guid(&col, "mguid2");
    assert_eq!(moved.notetype_id, source.id);
    assert_eq!(moved.fields, ["f2", "b2", "e2", ""]);
}

/// Item 3: a cloze/normal pair met through a guid (our note on a normal type, the package's on a
/// cloze one under another id) is refused before any media file is copied.
#[test]
fn a_kind_conflict_through_a_guid_copies_no_media() {
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    import_merge(&mut col, "apkg_merge_v1.apkg", true);
    let other = col
        .clone_notetype(NotetypeId(SOURCE_ID), "Ours")
        .unwrap()
        .output;
    let nid = note_by_guid(&col, "mguid1").id;
    col.change_notetype(ChangeNotetypeRequest {
        current_schema: col.schema_modified().unwrap(),
        note_ids: vec![nid],
        old_notetype_id: NotetypeId(SOURCE_ID),
        new_notetype_id: other,
        new_fields: vec![Some(0), Some(1)],
        new_templates: Some(vec![Some(0), Some(1)]),
    })
    .unwrap();
    col.remove_notetype(NotetypeId(SOURCE_ID)).unwrap();
    let err = col
        .import_apkg(
            &fixture("apkg_merge_v1_cloze.apkg"),
            merge_options(UpdateCondition::Always),
            &JobContext::none(),
        )
        .unwrap_err();
    assert_eq!(
        err.details.as_ref().unwrap()["reason"],
        "notetypeKindMergeConflict"
    );
    assert!(!col.media_file_path("merge-conflict.png").unwrap().exists());
}

/// Item 4: folding keeps the moved cards (ids, intervals, revlog), and undo puts the copy back.
#[test]
fn folding_keeps_moved_cards_and_undo_restores_the_copy() {
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    import_merge(&mut col, "apkg_merge_v1.apkg", false);
    import_merge(&mut col, "apkg_merge_added.apkg", false);
    let nid = note_by_guid(&col, "mguid2").id;
    let db = col.storage.db();
    db.execute(
        "UPDATE cards SET type = 2, queue = 2, ivl = 10 + ord, due = 99, factor = 2500 \
         WHERE nid = ?1",
        [nid.0],
    )
    .unwrap();
    db.execute(
        "INSERT INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) \
         SELECT 1795700000000 + ord, id, -1, 3, 10, 1, 2500, 5000, 1 FROM cards WHERE nid = ?1",
        [nid.0],
    )
    .unwrap();
    let cards = |col: &Collection| -> Vec<(CardId, u16, u32)> {
        col.get_cards_of_note(nid)
            .unwrap()
            .iter()
            .map(|c| (c.id, c.template_idx, c.interval))
            .collect()
    };
    let before_cards = cards(&col);
    let before = state(&col);
    import_merge(&mut col, "apkg_merge_added_v3.apkg", true);
    let after = state(&col);
    assert_eq!(after["notetypes"].as_array().unwrap().len(), 1);
    assert_eq!(note_by_guid(&col, "mguid2").notetype_id.0, SOURCE_ID);
    assert_eq!(cards(&col), before_cards);
    let mguid2 = after["notes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|n| n["guid"] == "mguid2")
        .unwrap();
    let revlog: Vec<&serde_json::Value> = mguid2["cards"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| &c["revlog"])
        .collect();
    assert_eq!(revlog, [&serde_json::json!(1), &serde_json::json!(1)]);
    col.undo().unwrap();
    assert_eq!(state(&col), before);
    assert_eq!(cards(&col), before_cards);
}

/// APKG-UPDATE-CANCEL: Cancel during the card generation after a merge (the template moved
/// first changes the fronts) stops it; the import's one transaction rolls back, so the note
/// types, notes and cards are as before and the schema stays unmarked. With more than 256 notes,
/// a loop that went on after the cancel would report again at note 256.
#[test]
fn cancel_during_card_generation_after_a_merge_changes_nothing() {
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    import_merge(&mut col, "apkg_merge_v1.apkg", true);
    add_notes(&mut col, NotetypeId(SOURCE_ID), 300);
    col.storage
        .db()
        .execute("UPDATE col SET scm = ?1", [SENTINEL])
        .unwrap();
    let before = state(&col);
    let (job, seen) = cancel_on_card_generation();
    let err = col
        .import_apkg(
            &fixture("apkg_merge_template_first.apkg"),
            merge_options(UpdateCondition::Always),
            &job,
        )
        .unwrap_err();
    assert_eq!(err.kind, crate::error::AppErrorKind::Interrupted);
    assert_eq!(
        *seen.lock().unwrap(),
        [0],
        "the loop stops at the first check"
    );
    assert_eq!(state(&col), before);
    assert_eq!(scm(&col), SENTINEL);
}
