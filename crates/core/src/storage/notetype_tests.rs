//! Note type storage tests (P01.06; ANALYSIS §11.1–11.3).

use rusqlite::types::Value;

use super::rows::Table;
use crate::collection::Collection;
use crate::error::AppErrorKind;
use crate::ids::{DeckId, NotetypeId, Usn};
use crate::notetype::{
    CardTemplate, CardTemplateConfig, NoteField, NoteFieldConfig, Notetype, NotetypeConfig,
    NotetypeKind, StockNotetypeKind,
};
use crate::time::{FixedClock, TimestampSecs};

const NOW: i64 = 1_700_000_000;

fn col_with_clock() -> (Collection, FixedClock) {
    let clock = FixedClock::at_secs(NOW);
    let mut col = Collection::new_in_memory(clock.clone()).unwrap();
    // These tests start from an empty notetype table (stock types arrive with P02.06).
    col.remove_all_notetypes_for_test().unwrap();
    (col, clock)
}

fn col() -> Collection {
    col_with_clock().0
}

fn field(name: &str) -> NoteField {
    NoteField {
        ord: None,
        name: name.into(),
        config: NoteFieldConfig {
            font_name: "Arial".into(),
            font_size: 20,
            ..NoteFieldConfig::default()
        },
    }
}

fn template(name: &str, front: &str) -> CardTemplate {
    CardTemplate {
        ord: None,
        name: name.into(),
        mtime: TimestampSecs(0),
        usn: Usn(0),
        config: CardTemplateConfig {
            q_format: front.into(),
            a_format: "{{FrontSide}}<hr id=answer>{{Back}}".into(),
            ..CardTemplateConfig::default()
        },
    }
}

fn basic(name: &str) -> Notetype {
    Notetype {
        name: name.into(),
        config: NotetypeConfig {
            css: ".card { font-family: arial; }".into(),
            latex_pre: "\\begin{document}".into(),
            original_stock_kind: Some(StockNotetypeKind::BasicAndReversed),
            ..NotetypeConfig::default()
        },
        fields: vec![field("Front"), field("Back")],
        templates: vec![
            template("Card 1", "{{Front}}"),
            template("Card 2", "{{Back}}"),
        ],
        ..Notetype::default()
    }
}

fn add(col: &mut Collection, mut notetype: Notetype) -> Notetype {
    col.add_notetype_inner(&mut notetype).unwrap();
    notetype
}

fn count(col: &Collection, sql: &str) -> i64 {
    col.storage.db().query_row(sql, [], |r| r.get(0)).unwrap()
}

fn names<T>(items: &[T], name: impl Fn(&T) -> &str) -> Vec<String> {
    items.iter().map(|i| name(i).to_string()).collect()
}

#[test]
fn add_then_load_round_trips_fields_templates_and_configs() {
    let mut col = col();
    let mut original = basic("Basic (and reversed card)");
    original.fields[1].config.sticky = true;
    original.fields[1].config.tag = Some(3);
    original.templates[1].config.target_deck_id = Some(DeckId(1));
    original.templates[1].config.q_format_browser = "{{Back}} (b)".into();
    let added = add(&mut col, original);

    assert_eq!(added.id.0, NOW * 1000);
    assert_eq!(added.mtime, TimestampSecs(NOW));
    assert_eq!(added.usn, Usn::PENDING);
    assert_eq!(
        added.fields.iter().map(|f| f.ord).collect::<Vec<_>>(),
        [Some(0), Some(1)]
    );
    assert!(
        added
            .templates
            .iter()
            .all(|t| t.mtime == TimestampSecs(NOW) && t.usn == Usn::PENDING)
    );

    let loaded = col.get_notetype(added.id).unwrap().unwrap();
    assert_eq!(loaded, added);
    assert!(col.get_notetype(NotetypeId(42)).unwrap().is_none());
    assert_eq!(count(&col, "SELECT count() FROM fields"), 2);
    assert_eq!(count(&col, "SELECT count() FROM templates"), 2);
}

#[test]
fn configs_are_stored_as_camel_case_json_text() {
    let mut col = col();
    let added = add(&mut col, basic("Basic"));
    let config: String = col
        .storage
        .db()
        .query_row(
            "SELECT config FROM notetypes WHERE id = ?1",
            [added.id.0],
            |r| r.get(0),
        )
        .unwrap();
    let json: serde_json::Value = serde_json::from_str(&config).unwrap();
    assert_eq!(json["sortFieldIdx"], 0);
    assert_eq!(json["latexPre"], "\\begin{document}");
    assert_eq!(json["originalStockKind"], "basicAndReversed");
    let field: String = col
        .storage
        .db()
        .query_row("SELECT config FROM fields WHERE ord = 0", [], |r| r.get(0))
        .unwrap();
    let json: serde_json::Value = serde_json::from_str(&field).unwrap();
    assert_eq!(json["fontName"], "Arial");
    assert_eq!(json["excludeFromSearch"], false);
}

#[test]
fn missing_json_keys_load_as_defaults_and_wrong_types_are_db_errors() {
    let mut col = col();
    let added = add(&mut col, basic("Basic"));
    col.storage
        .db()
        .execute(
            "UPDATE notetypes SET config = '{\"kind\":\"cloze\",\"css\":\"x\"}'",
            [],
        )
        .unwrap();
    col.storage
        .db()
        .execute("UPDATE fields SET config = '{}' WHERE ord = 1", [])
        .unwrap();
    let loaded = col.get_notetype(added.id).unwrap().unwrap();
    assert_eq!(loaded.config.kind, NotetypeKind::Cloze);
    assert_eq!(loaded.config.css, "x");
    assert_eq!(loaded.config.latex_pre, "");
    assert_eq!(loaded.fields[1].config, NoteFieldConfig::default());

    col.storage
        .db()
        .execute("UPDATE templates SET config = '{\"qFormat\":7}'", [])
        .unwrap();
    let err = col.get_notetype(added.id).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Db);
}

#[test]
fn names_are_unique_ignoring_case_with_anki_plus_suffix() {
    let mut col = col();
    let first = add(&mut col, basic("Ärger"));
    let second = add(&mut col, basic("äRGER"));
    assert_eq!(second.name, "äRGER+");
    let third = add(&mut col, basic("\"ärger\""));
    assert_eq!(third.name, "ärger++");
    assert_ne!(first.id, second.id);

    let found = col.get_notetype_by_name("ÄRGER").unwrap().unwrap();
    assert_eq!(found.id, first.id);
    assert!(col.get_notetype_by_name("nope").unwrap().is_none());

    // Renaming onto another type's name appends `+`; a case change of its own name doesn't.
    let mut renamed = third.clone();
    renamed.name = "ÄrGeR+".into();
    col.update_notetype_inner(&renamed).unwrap();
    assert_eq!(col.get_notetype(third.id).unwrap().unwrap().name, "ÄrGeR++");
    let mut recased = first.clone();
    recased.name = "ÄRGER".into();
    col.update_notetype_inner(&recased).unwrap();
    assert_eq!(col.get_notetype(first.id).unwrap().unwrap().name, "ÄRGER");
}

#[test]
fn ids_come_from_the_generator_with_a_table_check() {
    let mut col = col();
    let a = add(&mut col, basic("A"));
    let b = add(&mut col, basic("B"));
    assert_eq!(b.id.0, a.id.0 + 1);

    let mut explicit = basic("C");
    explicit.id = NotetypeId(5);
    col.add_notetype_inner(&mut explicit).unwrap();
    assert_eq!(explicit.id, NotetypeId(5));
    let mut clash = basic("D");
    clash.id = NotetypeId(5);
    let err = col.add_notetype_inner(&mut clash).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Conflict);
    assert_eq!(clash.name, "D", "failed add leaves the input untouched");
}

#[test]
fn ords_are_renumbered_contiguously_and_removed_rows_deleted() {
    let mut col = col();
    let added = add(&mut col, basic("Basic"));
    let mut edited = added.clone();
    // Swap the fields (names move between ords), add one, drop template 2.
    edited.fields.swap(0, 1);
    edited.fields.push(field("Extra"));
    edited.templates.truncate(1);
    col.update_notetype_inner(&edited).unwrap();

    let loaded = col.get_notetype(added.id).unwrap().unwrap();
    assert_eq!(
        names(&loaded.fields, |f| &f.name),
        ["Back", "Front", "Extra"]
    );
    assert_eq!(
        loaded.fields.iter().map(|f| f.ord).collect::<Vec<_>>(),
        [Some(0), Some(1), Some(2)]
    );
    assert_eq!(names(&loaded.templates, |t| &t.name), ["Card 1"]);
    assert_eq!(count(&col, "SELECT count() FROM templates"), 1);
    assert_eq!(count(&col, "SELECT max(ord) FROM fields"), 2);
}

#[test]
fn sort_field_follows_its_field_when_fields_move() {
    let mut col = col();
    let mut nt = basic("Basic");
    nt.config.sort_field_idx = 1;
    let added = add(&mut col, nt);
    assert_eq!(added.config.sort_field_idx, 1);

    let mut edited = added.clone();
    edited.fields.swap(0, 1);
    col.update_notetype_inner(&edited).unwrap();
    let loaded = col.get_notetype(added.id).unwrap().unwrap();
    assert_eq!(loaded.fields[0].name, "Back");
    assert_eq!(loaded.config.sort_field_idx, 0);

    // Parity correction (SORTFIELD-CLAMP-PARITY): was 0. Anki clamps an out-of-range index to
    // the last field (rslib notetype/mod.rs:347-366); an in-range one is kept (test below).
    let mut out_of_range = basic("Other");
    out_of_range.config.sort_field_idx = 9;
    assert_eq!(add(&mut col, out_of_range).config.sort_field_idx, 1);
}

/// Anki `reposition_sort_idx` (rslib/src/notetype/mod.rs:347-366): a new note type's index that
/// names no field is clamped to the last field, not reset to 0; an in-range one is kept.
#[test]
fn an_out_of_range_sort_field_clamps_to_the_last_field_on_add() {
    let mut col = col();
    let mut nt = basic("Basic");
    nt.config.sort_field_idx = 9;
    assert_eq!(add(&mut col, nt).config.sort_field_idx, 1);

    let mut in_range = basic("Kept");
    in_range.config.sort_field_idx = 0;
    assert_eq!(add(&mut col, in_range).config.sort_field_idx, 0);
}

/// When the sort field itself is removed, Anki keeps the old ord as a position, clamped to the
/// last field (rslib/src/notetype/mod.rs:347-366), instead of falling back to field 0.
#[test]
fn a_removed_sort_field_keeps_its_old_ord_as_a_position() {
    let mut col = col();
    for (names, sort_idx) in [
        (["Front", "Extra", "Back"], 1),
        (["Front", "Back", "Extra"], 2),
    ] {
        let mut nt = basic(&format!("Three {sort_idx}"));
        nt.fields = names.iter().map(|n| field(n)).collect();
        nt.config.sort_field_idx = sort_idx;
        let added = add(&mut col, nt);
        assert_eq!(added.config.sort_field_idx, sort_idx);

        let mut edited = added.clone();
        edited.fields.remove(sort_idx as usize);
        col.update_notetype_inner(&edited).unwrap();
        let loaded = col.get_notetype(added.id).unwrap().unwrap();
        assert_eq!(
            loaded.config.sort_field_idx, 1,
            "sort ord {sort_idx} removed"
        );
    }
}

#[test]
fn names_are_cleaned_and_made_unique_within_the_notetype() {
    let mut col = col();
    let mut nt = basic("\"Basic\"");
    nt.fields = vec![field("# {{Front}}: "), field("front"), field("Back")];
    nt.templates = vec![template("Card", "{{Front}}"), template("CARD", "{{Back}}")];
    let added = add(&mut col, nt);
    assert_eq!(added.name, "Basic");
    assert_eq!(
        names(&added.fields, |f| &f.name),
        ["Front", "front+", "Back"]
    );
    assert_eq!(names(&added.templates, |t| &t.name), ["Card", "CARD+"]);
}

#[test]
fn invalid_notetypes_are_rejected_and_nothing_is_written() {
    let mut col = col();
    let cases: [fn(&mut Notetype); 5] = [
        |nt| nt.name = "\"\"".into(),
        |nt| nt.fields.clear(),
        |nt| nt.templates.clear(),
        |nt| nt.fields[0].name = "::".into(),
        |nt| nt.templates[0].name = String::new(),
    ];
    for break_it in cases {
        let mut nt = basic("Basic");
        break_it(&mut nt);
        let err = col.add_notetype_inner(&mut nt).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::InvalidInput);
    }
    assert_eq!(count(&col, "SELECT count() FROM notetypes"), 0);
    let err = col.update_notetype_inner(&basic("Ghost")).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::NotFound);
}

/// Anki keeps every template of a cloze note type on save (`prepare_for_update`,
/// rslib/src/notetype/mod.rs:478-516, drops none); only the first renders
/// (rslib/src/notetype/render.rs:62). CLOZE-TEMPLATE-TRUNCATE.
#[test]
fn cloze_notetypes_keep_every_template() {
    let mut col = col();
    let mut nt = basic("Cloze");
    nt.config.kind = NotetypeKind::Cloze;
    let added = add(&mut col, nt);
    assert!(added.is_cloze());
    assert_eq!(names(&added.templates, |t| &t.name), ["Card 1", "Card 2"]);
}

#[test]
fn template_mtime_and_usn_change_only_for_changed_templates() {
    let (mut col, clock) = col_with_clock();
    let added = add(&mut col, basic("Basic"));
    // Pretend a sync stamped everything.
    let mut synced = added.clone();
    for t in &mut synced.templates {
        t.usn = Usn(7);
    }
    synced.usn = Usn(7);
    col.storage.put_notetype(&synced).unwrap();

    clock.advance_secs(60);
    let mut edited = synced.clone();
    edited.templates[1].config.a_format = "{{Front}}".into();
    col.update_notetype_inner(&edited).unwrap();
    let loaded = col.get_notetype(added.id).unwrap().unwrap();
    assert_eq!(loaded.templates[0].mtime, TimestampSecs(NOW));
    assert_eq!(loaded.templates[0].usn, Usn(7));
    assert_eq!(loaded.templates[1].mtime, TimestampSecs(NOW + 60));
    assert_eq!(loaded.templates[1].usn, Usn::PENDING);
    assert_eq!(loaded.mtime, TimestampSecs(NOW + 60));
    assert_eq!(loaded.usn, Usn::PENDING);

    // Moving a template counts as a change for both.
    clock.advance_secs(60);
    let mut moved = loaded.clone();
    moved.templates.swap(0, 1);
    col.update_notetype_inner(&moved).unwrap();
    let loaded = col.get_notetype(added.id).unwrap().unwrap();
    assert_eq!(names(&loaded.templates, |t| &t.name), ["Card 2", "Card 1"]);
    assert!(
        loaded
            .templates
            .iter()
            .all(|t| t.mtime == TimestampSecs(NOW + 120))
    );
}

#[test]
fn unchanged_update_writes_nothing() {
    let (mut col, clock) = col_with_clock();
    let added = add(&mut col, basic("Basic"));
    let mut synced = added.clone();
    synced.usn = Usn(3);
    col.storage.put_notetype(&synced).unwrap();
    clock.advance_secs(60);
    col.update_notetype_inner(&synced).unwrap();
    let loaded = col.get_notetype(added.id).unwrap().unwrap();
    assert_eq!(loaded.mtime, TimestampSecs(NOW));
    assert_eq!(loaded.usn, Usn(3));
}

#[test]
fn notetype_names_have_use_counts_and_sort_by_name() {
    let mut col = col();
    assert!(col.get_notetype_names().unwrap().is_empty());
    let zeta = add(&mut col, basic("zeta"));
    let alpha = add(&mut col, basic("Alpha"));
    let note = vec![
        Value::Integer(1),
        Value::Text("guid".into()),
        Value::Integer(zeta.id.0),
        Value::Integer(0),
        Value::Integer(-1),
        Value::Text(String::new()),
        Value::Text("a\x1fb".into()),
        Value::Text("a".into()),
        Value::Integer(0),
        Value::Integer(0),
        Value::Text(String::new()),
    ];
    col.storage.put_row(Table::Notes, &note).unwrap();

    let listed = col.get_notetype_names().unwrap();
    let summary: Vec<_> = listed
        .iter()
        .map(|n| (n.id, n.name.as_str(), n.use_count))
        .collect();
    assert_eq!(summary, [(alpha.id, "Alpha", 0), (zeta.id, "zeta", 1)]);
}

#[test]
fn remove_notetype_deletes_all_its_rows() {
    let mut col = col();
    let keep = add(&mut col, basic("Keep"));
    let gone = add(&mut col, basic("Gone"));
    assert!(col.storage.remove_notetype(gone.id).unwrap());
    assert!(!col.storage.remove_notetype(gone.id).unwrap());
    assert!(col.get_notetype(gone.id).unwrap().is_none());
    assert_eq!(count(&col, "SELECT count() FROM fields"), 2);
    assert_eq!(col.get_notetype(keep.id).unwrap().unwrap(), keep);
}

#[test]
fn lookup_by_name_is_exact_with_edge_spaces() {
    let mut col = col();
    let nt = add(&mut col, basic("  Spaced  "));
    assert_eq!(nt.name, "  Spaced  ");
    let found = col.get_notetype_by_name("  Spaced  ").unwrap().unwrap();
    assert_eq!(found.id, nt.id);
    assert!(col.get_notetype_by_name("Spaced").unwrap().is_none());
}
