//! CLOZE-TEMPLATE-TRUNCATE: a cloze note type keeps every stored template, as in Anki 26.09.4.
//! Nothing in rslib drops a cloze type's extra templates: `prepare_for_update`
//! (rslib/src/notetype/mod.rs:478-516) keeps them all, and a cloze card renders with the first
//! (`notetype/render.rs:62`). Old Anki versions and add-ons can make such a type; the packages
//! here are `apkg_merge_v1.apkg` changed in memory into one (two templates, kind cloze).

use super::tests::{col_without_stock, fixture};
use super::*;
use crate::import_export::package::test_writer::TestDir;
use crate::notes::NoteFieldsState;
use crate::notetype::NotetypeKind;
use crate::template::RenderOptions;

/// The note type id in `apkg_merge_v1.apkg` (`tools/parity/gen_apkg_merge.py` NOTETYPE_ID).
const SOURCE_ID: NotetypeId = NotetypeId(1_795_800_000_001);
const V1: &str = "apkg_merge_v1.apkg";
/// The cloze type's fronts: the first one uses `Front`, the second one `Back`.
const FRONTS: [&str; 2] = ["{{cloze:Front}}", "{{cloze:Back}}"];
const BACKS: [&str; 2] = ["{{cloze:Front}}<br>{{Back}}", "{{cloze:Back}}"];

/// What `import_apkg` does after the media (no merging, notes and note types updated Always).
fn import_set(col: &mut Collection, set: &ImportSet) -> Result<ImportLog> {
    import_with(col, set, false)
}

/// [`import_set`], merging note types when `merge_notetypes`.
fn import_with(col: &mut Collection, set: &ImportSet, merge_notetypes: bool) -> Result<ImportLog> {
    let options = ImportAnkiPackageOptions {
        with_scheduling: true,
        merge_notetypes,
        update_notes: UpdateCondition::Always,
        update_notetypes: UpdateCondition::Always,
        ..ImportAnkiPackageOptions::default()
    };
    col.transact(Op::Import, |col| {
        Merger::new(col, set, options, HashMap::new())?.run(col, &JobContext::none())
    })
    .map(|out| out.output)
}

/// v1's note type as a cloze type with two templates (`fronts`, [`BACKS`]), and one note
/// `guid` (id `nid`, `fields`) whose cards have the ords `ords`.
fn package(
    fronts: [&str; 2],
    (guid, nid, fields): (&str, i64, [&str; 2]),
    ords: &[u16],
) -> ImportSet {
    let mut reader = PackageReader::open(&fixture(V1)).unwrap();
    let mut set =
        ImportSet::read_package(&mut reader, &crate::progress::JobContext::none()).unwrap();
    assert_eq!(set.notetypes.len(), 1, "fixture shape");
    let nt = &mut set.notetypes[0];
    assert_eq!(nt.id, SOURCE_ID, "fixture shape");
    assert!(nt.templates.len() >= 2, "fixture shape");
    nt.config.kind = NotetypeKind::Cloze;
    nt.templates.truncate(2);
    for (template, (front, back)) in nt.templates.iter_mut().zip(fronts.iter().zip(BACKS)) {
        template.config.q_format = (*front).into();
        template.config.a_format = back.into();
    }
    let note = &mut set.notes[0];
    note.id = NoteId(nid);
    note.guid = guid.into();
    note.fields = fields.iter().map(|f| (*f).to_owned()).collect();
    set.notes.truncate(1);
    set.cards.truncate(1);
    let first = set.cards[0].clone();
    set.cards = ords
        .iter()
        .map(|&ord| {
            let mut card = first.clone();
            card.note_id = NoteId(nid);
            card.id = CardId(nid * 100 + i64::from(ord));
            card.template_idx = ord;
            card
        })
        .collect();
    set.revlog.clear();
    set
}

/// A collection holding the two-template cloze type with note 4001 (c1, c2, c3: ords 0-2).
fn col_cloze(dir: &TestDir, fronts: [&str; 2]) -> Collection {
    let mut col = col_without_stock(dir, 0);
    let set = package(
        fronts,
        ("cguid1", 4001, ["{{c1::a}} {{c2::b}} {{c3::c}}", "back"]),
        &[0, 1, 2],
    );
    import_set(&mut col, &set).unwrap();
    col
}

fn ours(col: &Collection) -> Notetype {
    col.storage.get_notetype(SOURCE_ID).unwrap().unwrap()
}

/// `(ord, name, front)` of every template of `nt`.
fn templates(nt: &Notetype) -> Vec<(Option<u32>, String, String)> {
    nt.templates
        .iter()
        .map(|t| (t.ord, t.name.clone(), t.config.q_format.clone()))
        .collect()
}

/// `(id, nid, ord)` of every card, by id.
fn cards(col: &Collection) -> Vec<(i64, i64, i64)> {
    let mut stmt = col
        .storage
        .db()
        .prepare("SELECT id, nid, ord FROM cards ORDER BY id")
        .unwrap();
    stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

/// `mid` of every note, by id.
fn note_mids(col: &Collection) -> Vec<i64> {
    let mut stmt = col
        .storage
        .db()
        .prepare("SELECT mid FROM notes ORDER BY id")
        .unwrap();
    stmt.query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

/// (a) Importing the same package twice reuses the type: its schema still equals the
/// package's (Anki `equal_schema`, apkg/import/notes.rs:594-607), so no copy is made.
#[test]
fn reimporting_a_two_template_cloze_type_reuses_it() {
    let dir = TestDir::new();
    let mut col = col_without_stock(&dir, 0);
    let set = package(FRONTS, ("cguid1", 4001, ["{{c1::a}}", "back"]), &[0]);
    import_set(&mut col, &set).unwrap();
    import_set(&mut col, &set).unwrap();
    assert_eq!(
        col.get_notetype_names().unwrap().len(),
        1,
        "the re-import reuses the type"
    );
    let second = package(FRONTS, ("cguid2", 4002, ["{{c1::x}}", "y"]), &[0]);
    import_set(&mut col, &second).unwrap();
    assert_eq!(
        col.get_notetype_names().unwrap().len(),
        1,
        "no copy note type"
    );
    let nt = ours(&col);
    assert!(nt.is_cloze());
    assert_eq!(nt.templates.len(), 2, "both templates kept");
    assert_eq!(note_mids(&col), vec![SOURCE_ID.0, SOURCE_ID.0]);
}

/// (b) A plain save of a two-template cloze type (`update_notetype_inner`, the non-merge
/// import's update) keeps both.
#[test]
fn saving_a_two_template_cloze_type_keeps_both() {
    let dir = TestDir::new();
    let mut col = col_cloze(&dir, FRONTS);
    let mut nt = ours(&col);
    nt.templates = package(FRONTS, ("g", 1, ["", ""]), &[]).notetypes[0]
        .templates
        .clone();
    nt.templates[1].config.q_format = "{{cloze:Back}} changed".into();
    col.transact(Op::Import, |col| col.update_notetype_inner(&nt))
        .unwrap();
    let saved = ours(&col);
    assert_eq!(saved.templates.len(), 2);
    assert_eq!(saved.templates[1].config.q_format, "{{cloze:Back}} changed");
}

/// (d) Every cloze card renders with the first template, whatever its ord (Anki
/// `render.rs:62`).
#[test]
fn cloze_cards_render_with_the_first_template() {
    let dir = TestDir::new();
    let mut col = col_cloze(&dir, FRONTS);
    for (id, _, ord) in cards(&col) {
        let card = col
            .render_card(CardId(id), RenderOptions::default())
            .unwrap();
        // The first template clozes `Front`; the second would show the plain `Back`.
        assert!(card.question_html.contains("[...]"), "ord {ord}");
        assert!(!card.question_html.contains("back"), "ord {ord}");
    }
}

/// (e) Check Database keeps both templates (names, ords) and every cloze card.
#[test]
fn check_database_keeps_a_cloze_types_templates_and_cards() {
    let dir = TestDir::new();
    let mut col = col_cloze(&dir, FRONTS);
    let before = (templates(&ours(&col)), cards(&col));
    assert_eq!(before.0.len(), 2, "both templates imported");
    assert_eq!(before.1.len(), 3);
    col.check_database(&JobContext::none()).unwrap();
    assert_eq!((templates(&ours(&col)), cards(&col)), before);
}

/// The fields check reads the cloze fields from the first template only (Anki
/// `Notetype::cloze_fields`, rslib/src/notetype/mod.rs:660-672, used by `field_cloze_check`,
/// notes/mod.rs:644-674): a cloze in a field only the second template clozes is misplaced.
#[test]
fn cloze_fields_come_from_the_first_template_only() {
    let dir = TestDir::new();
    let col = col_cloze(&dir, FRONTS);
    let mut note = col.new_note(SOURCE_ID).unwrap();
    note.fields = vec!["{{c1::a}}".into(), "{{c1::b}}".into()];
    assert_eq!(
        col.note_fields_check(&note).unwrap(),
        NoteFieldsState::FieldNotCloze
    );
}

/// The user's save of a cloze type changes only its first template (the Cards tab edits no
/// other, as Anki's card layout can't add one): a template the draft adds is not kept, and the
/// stored second template is kept as stored.
#[test]
fn the_user_save_keeps_a_cloze_types_stored_extra_templates() {
    let dir = TestDir::new();
    let mut col = col_cloze(&dir, FRONTS);
    let stored = templates(&ours(&col));
    assert_eq!(stored.len(), 2, "both templates imported");
    let mut draft = ours(&col);
    draft.templates[0].config.a_format = "{{cloze:Front}} edited".into();
    draft.templates[1].config.q_format = "{{cloze:Back}} edited".into();
    let mut added = draft.templates[1].clone();
    added.ord = None;
    added.name = "Added".into();
    added.config.q_format = "{{cloze:Back}} added".into();
    draft.templates.push(added);
    col.update_notetype(draft).unwrap();
    let saved = ours(&col);
    assert_eq!(templates(&saved), stored);
    assert_eq!(saved.templates[0].config.a_format, "{{cloze:Front}} edited");
}

/// The template checks of a cloze type's save read its first template only: the user can't
/// reach the others, so a stored twin front (Anki's `ensure_template_fronts_unique`,
/// rslib/src/notetype/mod.rs:519-527, would refuse it) mustn't block every save of the type.
#[test]
fn a_stored_twin_template_does_not_block_a_cloze_types_save() {
    let dir = TestDir::new();
    let mut col = col_cloze(&dir, [FRONTS[0], FRONTS[0]]);
    let stored = templates(&ours(&col));
    assert_eq!(stored.len(), 2, "both templates imported");
    let mut draft = ours(&col);
    draft.name = "Renamed".into();
    col.update_notetype(draft).unwrap();
    let saved = ours(&col);
    assert_eq!(saved.name, "Renamed");
    assert_eq!(templates(&saved), stored);
}

/// A merge import of a newer package saves the package's cloze type with all its templates:
/// Anki's `update_or_merge_notetype` (rslib/src/import_export/package/apkg/import/notes.rs:
/// 244-252) saves `incoming` (ours' ords, `copy_ords`), and `merge` (notetype/merge.rs:10-14)
/// only stops templates being added to a cloze type. So the package's second template replaces
/// ours; the user op's keep-as-stored rule doesn't apply.
#[test]
fn a_merge_import_saves_the_packages_extra_cloze_template() {
    let dir = TestDir::new();
    let mut col = col_cloze(&dir, FRONTS);
    let mut set = package(
        [FRONTS[0], "{{cloze:Back}} v2"],
        ("cguid2", 4002, ["{{c1::x}}", "y"]),
        &[0],
    );
    set.notetypes[0].mtime = TimestampSecs(ours(&col).mtime.0 + 100);
    import_with(&mut col, &set, true).unwrap();
    assert_eq!(col.get_notetype_names().unwrap().len(), 1, "no copy");
    let saved = ours(&col);
    assert_eq!(
        templates(&saved),
        vec![
            (Some(0), "Card 1".into(), FRONTS[0].into()),
            (Some(1), "Card 2".into(), "{{cloze:Back}} v2".into()),
        ]
    );
}
