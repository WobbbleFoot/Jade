//! APKG-KIND-FLIP (option A, parity): without merging, a package note type with our type's id
//! and matching field and template ids is reused and updated in place even when its kind (cloze
//! or normal) differs, as in Anki 26.09.4: `update_or_duplicate_notetype`
//! (rslib/src/import_export/package/apkg/import/notes.rs:159-181) only asks `equal_schema`
//! (:594-607), which never compares `config.kind`. Only the merge path refuses
//! (`NotetypeKindMergeConflict`, :231-233). The packages are `apkg_merge_v1.apkg` changed in
//! memory, so every id matches, cut to its first template (test (g) keeps two: a cloze type keeps
//! its stored templates, CLOZE-TEMPLATE-TRUNCATE).

use super::tests::{col_without_stock, fixture};
use super::*;
use crate::import_export::package::test_writer::TestDir;
use crate::notetype::NotetypeKind;

/// The note type id in `apkg_merge_v1.apkg` (`tools/parity/gen_apkg_merge.py` NOTETYPE_ID).
const SOURCE_ID: NotetypeId = NotetypeId(1_795_800_000_001);
const V1: &str = "apkg_merge_v1.apkg";
/// The package note each test adds (a guid we don't have).
const NEW_GUID: &str = "kindguid";
const NEW_NID: i64 = 5001;

fn read_set(package: &str) -> ImportSet {
    let mut reader = PackageReader::open(&fixture(package)).unwrap();
    ImportSet::read_package(&mut reader, &crate::progress::JobContext::none()).unwrap()
}

/// What `import_apkg` does after the media, for a package changed in memory.
fn import_set(
    col: &mut Collection,
    set: &ImportSet,
    update_notetypes: UpdateCondition,
) -> Result<ImportLog> {
    let options = ImportAnkiPackageOptions {
        with_scheduling: true,
        merge_notetypes: false,
        update_notes: UpdateCondition::Always,
        update_notetypes,
        ..ImportAnkiPackageOptions::default()
    };
    col.transact(Op::Import, |col| {
        Merger::new(col, set, options, HashMap::new())?.run(col, &JobContext::none())
    })
    .map(|out| out.output)
}

/// v1's note type with its first template only, as `kind` (that template's front set to
/// `front` when given), modified at `mtime`, with one note `guid` (id `nid`, `fields`) whose
/// cards have the ords `ords`.
fn package(
    kind: NotetypeKind,
    front: Option<&str>,
    mtime: TimestampSecs,
    note: (&str, i64, [&str; 2]),
    ords: &[u16],
) -> ImportSet {
    package_with(1, kind, front, mtime, note, ords)
}

/// [`package`] with v1's first `templates` templates.
fn package_with(
    templates: usize,
    kind: NotetypeKind,
    front: Option<&str>,
    mtime: TimestampSecs,
    (guid, nid, fields): (&str, i64, [&str; 2]),
    ords: &[u16],
) -> ImportSet {
    let mut set = read_set(V1);
    assert_eq!(set.notetypes.len(), 1, "fixture shape");
    let nt = &mut set.notetypes[0];
    assert_eq!(nt.id, SOURCE_ID, "fixture shape");
    assert!(nt.templates.len() >= templates, "fixture shape");
    nt.config.kind = kind;
    nt.templates.truncate(templates);
    if let Some(front) = front {
        nt.templates[0].config.q_format = front.into();
    }
    nt.mtime = mtime;
    let note = &mut set.notes[0];
    note.id = NoteId(nid);
    note.guid = guid.into();
    note.fields = fields.iter().map(|f| (*f).to_owned()).collect();
    note.mtime = TimestampSecs(mtime.0);
    set.notes.truncate(1);
    set.cards.retain(|c| ords.contains(&c.template_idx));
    for card in &mut set.cards {
        card.note_id = NoteId(nid);
        card.id = CardId(nid * 100 + i64::from(card.template_idx));
    }
    set.revlog.clear();
    set
}

/// Ours: a normal type (v1's first template) with note `mguid1` (card 0).
fn col_normal(dir: &TestDir) -> Collection {
    let mut col = col_without_stock(dir, 0);
    let set = package(
        NotetypeKind::Normal,
        None,
        TimestampSecs(1_795_800_000),
        ("mguid1", 4001, ["front", "back"]),
        &[0],
    );
    import_set(&mut col, &set, UpdateCondition::Always).unwrap();
    assert!(!ours(&col).is_cloze());
    col
}

/// Ours: v1's first template made cloze, with note `mguid1` holding c1 and c2 (cards 0 and 1).
fn col_cloze(dir: &TestDir) -> Collection {
    let mut col = col_without_stock(dir, 0);
    let set = package(
        NotetypeKind::Cloze,
        Some("{{cloze:Front}}"),
        TimestampSecs(1_795_800_000),
        ("mguid1", 4001, ["{{c1::a}} {{c2::b}}", "back"]),
        &[0, 1],
    );
    import_set(&mut col, &set, UpdateCondition::Always).unwrap();
    assert!(ours(&col).is_cloze());
    col
}

fn ours(col: &Collection) -> Notetype {
    col.storage.get_notetype(SOURCE_ID).unwrap().unwrap()
}

fn notetype_count(col: &Collection) -> usize {
    col.get_notetype_names().unwrap().len()
}

/// `(id, guid, mid, flds bytes)` of every note, by id.
fn notes(col: &Collection) -> Vec<(i64, String, i64, Vec<u8>)> {
    let mut stmt = col
        .storage
        .db()
        .prepare("SELECT id, guid, mid, CAST(flds AS BLOB) FROM notes ORDER BY id")
        .unwrap();
    stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

/// `(id, nid, ord, did, type, queue, due)` of every card, by id.
fn cards(col: &Collection) -> Vec<(i64, i64, i64, i64, i64, i64, i64)> {
    let mut stmt = col
        .storage
        .db()
        .prepare("SELECT id, nid, ord, did, type, queue, due FROM cards ORDER BY id")
        .unwrap();
    stmt.query_map([], |r| {
        Ok((
            r.get(0)?,
            r.get(1)?,
            r.get(2)?,
            r.get(3)?,
            r.get(4)?,
            r.get(5)?,
            r.get(6)?,
        ))
    })
    .unwrap()
    .map(Result::unwrap)
    .collect()
}

/// The package flips the type in place: same id, the package's kind, no copy, the package's
/// note on it, and our note untouched.
fn assert_flipped(
    col: &Collection,
    kind: NotetypeKind,
    ours_before: &[(i64, String, i64, Vec<u8>)],
) {
    assert_eq!(ours(col).config.kind, kind);
    assert_eq!(notetype_count(col), 1, "no copy type");
    let all = notes(col);
    assert_eq!(all.len(), 2);
    assert_eq!(&all[..1], ours_before, "our note keeps its fields and type");
    assert_eq!(
        (all[1].0, all[1].2),
        (NEW_NID, SOURCE_ID.0),
        "the package note uses our type"
    );
}

/// (a) Ours normal, the package's type cloze (same ids), newer: Always and IfNewer flip it.
#[test]
fn normal_to_cloze_updates_our_type_in_place_like_anki() {
    for condition in [UpdateCondition::Always, UpdateCondition::IfNewer] {
        let dir = TestDir::new();
        let mut col = col_normal(&dir);
        let before = notes(&col);
        let set = package(
            NotetypeKind::Cloze,
            Some("{{cloze:Front}}"),
            TimestampSecs(ours(&col).mtime.0 + 100),
            (NEW_GUID, NEW_NID, ["{{c1::x}}", "y"]),
            &[0],
        );
        import_set(&mut col, &set, condition).unwrap();
        assert_flipped(&col, NotetypeKind::Cloze, &before);
    }
}

/// (b) The mirror: ours cloze, the package's type normal, newer.
#[test]
fn cloze_to_normal_updates_our_type_in_place_like_anki() {
    for condition in [UpdateCondition::Always, UpdateCondition::IfNewer] {
        let dir = TestDir::new();
        let mut col = col_cloze(&dir);
        let before = notes(&col);
        let set = package(
            NotetypeKind::Normal,
            Some("{{Front}}"),
            TimestampSecs(ours(&col).mtime.0 + 100),
            (NEW_GUID, NEW_NID, ["x", "y"]),
            &[0],
        );
        import_set(&mut col, &set, condition).unwrap();
        assert_flipped(&col, NotetypeKind::Normal, &before);
    }
}

/// (c) Never, and IfNewer with an older package: the type is reused as is (kind unchanged, no
/// copy), and the package note lands on it.
#[test]
fn never_or_an_older_package_leaves_the_kind() {
    for (condition, delta) in [
        (UpdateCondition::Never, 100),
        (UpdateCondition::IfNewer, -100),
    ] {
        let dir = TestDir::new();
        let mut col = col_normal(&dir);
        let set = package(
            NotetypeKind::Cloze,
            Some("{{cloze:Front}}"),
            TimestampSecs(ours(&col).mtime.0 + delta),
            (NEW_GUID, NEW_NID, ["{{c1::x}}", "y"]),
            &[0],
        );
        import_set(&mut col, &set, condition).unwrap();
        assert!(!ours(&col).is_cloze(), "{condition:?}");
        assert_eq!(notetype_count(&col), 1, "{condition:?}");
        assert_eq!(notes(&col)[1].2, SOURCE_ID.0, "{condition:?}");
    }
}

/// (d) With merging on, the same package is refused (`NotetypeKindMergeConflict`). The fixture
/// scenario `clozeConflict` (merge_tests.rs `a_cloze_and_a_normal_type_are_not_merged`) pins
/// that against Anki for a package whose template count differs too; this is the equal-schema
/// case, checked where `import_apkg` checks it.
#[test]
fn merging_refuses_the_same_kind_change() {
    let dir = TestDir::new();
    let col = col_normal(&dir);
    let set = package(
        NotetypeKind::Cloze,
        None,
        TimestampSecs(ours(&col).mtime.0 + 100),
        (NEW_GUID, NEW_NID, ["{{c1::x}}", "y"]),
        &[0],
    );
    let err = check_merge_kinds(&col, &set).unwrap_err();
    assert_eq!(err.kind, crate::error::AppErrorKind::ImportFailed);
    assert_eq!(
        err.details.as_ref().unwrap()["reason"],
        "notetypeKindMergeConflict"
    );
}

/// (e) Undoing the flipping import restores the kind, our cards (ids, ords, count) and notes.
#[test]
fn undoing_a_kind_flip_restores_the_type_notes_and_cards() {
    let dir = TestDir::new();
    let mut col = col_normal(&dir);
    let before = (ours(&col), notes(&col), cards(&col));
    let set = package(
        NotetypeKind::Cloze,
        Some("{{cloze:Front}}"),
        TimestampSecs(ours(&col).mtime.0 + 100),
        (NEW_GUID, NEW_NID, ["{{c1::x}}", "y"]),
        &[0],
    );
    import_set(&mut col, &set, UpdateCondition::Always).unwrap();
    assert!(ours(&col).is_cloze());
    col.undo().unwrap();
    let after = (ours(&col), notes(&col), cards(&col));
    assert_eq!(after.0.config.kind, NotetypeKind::Normal);
    assert_eq!(after, before);
}

/// (f) Check Database after a flip removes, moves and edits no note: same count, same fields
/// byte for byte, same note type. Its cards as in Anki (`remove_cards_without_template`,
/// rslib/src/dbcheck.rs:376-393, skips cloze types): normal → cloze changes no card; cloze →
/// normal deletes exactly our ord-1 card (past the one template), counted as
/// `dbcheck.cardsWithMissingTemplate`.
#[test]
fn check_database_after_a_kind_flip_keeps_every_note() {
    type Setup = fn(&TestDir) -> Collection;
    /// The setup, the package's kind, front and fields, and the card ids Check Database deletes.
    type Flip = (
        Setup,
        NotetypeKind,
        &'static str,
        [&'static str; 2],
        &'static [i64],
    );
    let flips: [Flip; 2] = [
        (
            col_normal,
            NotetypeKind::Cloze,
            "{{cloze:Front}}",
            ["{{c1::x}}", "y"],
            &[],
        ),
        // Our note 4001's c2 card (ord 1).
        (
            col_cloze,
            NotetypeKind::Normal,
            "{{Front}}",
            ["x", "y"],
            &[400_101],
        ),
    ];
    for (setup, kind, front, fields, deleted) in flips {
        let dir = TestDir::new();
        let mut col = setup(&dir);
        let ours_before = notes(&col);
        let set = package(
            kind,
            Some(front),
            TimestampSecs(ours(&col).mtime.0 + 100),
            (NEW_GUID, NEW_NID, fields),
            &[0],
        );
        import_set(&mut col, &set, UpdateCondition::Always).unwrap();
        let imported = notes(&col);
        assert_eq!(&imported[..1], &ours_before[..], "{kind:?}");
        let cards_before = cards(&col);
        assert!(
            deleted
                .iter()
                .all(|id| cards_before.iter().any(|c| c.0 == *id)),
            "{kind:?}: the card to delete exists first"
        );
        let out = col.check_database(&JobContext::none()).unwrap().output;
        let expected: Vec<_> = cards_before
            .iter()
            .filter(|c| !deleted.contains(&c.0))
            .copied()
            .collect();
        assert_eq!(cards(&col), expected, "{kind:?}");
        let problems: Vec<_> = out
            .problems
            .iter()
            .filter(|(key, _)| key == "dbcheck.cardsWithMissingTemplate")
            .map(|(_, n)| *n)
            .collect();
        let want: Vec<u32> = if deleted.is_empty() {
            vec![]
        } else {
            vec![u32::try_from(deleted.len()).unwrap()]
        };
        assert_eq!(problems, want, "{kind:?}");
        assert_eq!(notes(&col), imported, "{kind:?}");
        assert_eq!(ours(&col).config.kind, kind);
    }
}

/// (g) A two-template normal type flipped to cloze keeps both templates (Anki keeps every stored
/// template: `prepare_for_update`, rslib/src/notetype/mod.rs:478-516, drops none), so the
/// package and our type keep sharing their schema.
#[test]
fn normal_to_cloze_keeps_every_template() {
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    let set = package_with(
        2,
        NotetypeKind::Normal,
        None,
        TimestampSecs(1_795_800_000),
        ("mguid1", 4001, ["front", "back"]),
        &[0, 1],
    );
    import_set(&mut col, &set, UpdateCondition::Always).unwrap();
    let names: Vec<_> = ours(&col)
        .templates
        .iter()
        .map(|t| t.name.clone())
        .collect();
    assert_eq!(names.len(), 2, "fixture shape");
    let before = notes(&col);
    let set = package_with(
        2,
        NotetypeKind::Cloze,
        Some("{{cloze:Front}}"),
        TimestampSecs(ours(&col).mtime.0 + 100),
        (NEW_GUID, NEW_NID, ["{{c1::x}}", "y"]),
        &[0],
    );
    import_set(&mut col, &set, UpdateCondition::Always).unwrap();
    assert_flipped(&col, NotetypeKind::Cloze, &before);
    let after: Vec<_> = ours(&col)
        .templates
        .iter()
        .map(|t| t.name.clone())
        .collect();
    assert_eq!(after, names, "both templates kept");
}
