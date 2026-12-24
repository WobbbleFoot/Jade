//! NAME-CAP: a name can't be so long that the app stops working. New names have at most 1,000
//! characters; what is already stored longer is shown shortened, and the shortened form never
//! replaces the real name.

use std::path::Path;

use super::tests::{
    add_note, col, deck_count, edited_package, file_col, int, name_of, store_deck, store_tag,
    tags_of,
};
use crate::collection::Collection;
use crate::decks::{DeckTreeNode, RemoveDeckCards};
use crate::error::AppErrorKind;
use crate::ids::{DeckId, NotetypeId};
use crate::import_export::package::test_writer::TestDir;
use crate::import_export::{ImportAnkiPackageOptions, ImportLog, import_colpkg};
use crate::ops::OpOutput;
use crate::progress::JobContext;
use crate::time::TimestampSecs;

const MAX: usize = 1_000;
/// The name in the report.
const REPORTED: usize = 100 * 1024 * 1024;

fn chars(name: &str) -> usize {
    name.chars().count()
}

fn json(value: &impl serde::Serialize) -> String {
    serde_json::to_string(value).unwrap()
}

fn import(col: &mut Collection, package: &Path) -> ImportLog {
    let options = ImportAnkiPackageOptions {
        with_deck_configs: true,
        ..ImportAnkiPackageOptions::default()
    };
    col.import_apkg(package, options, &JobContext::none())
        .unwrap()
        .output
}

fn restore(dir: &TestDir, package: &Path) -> Collection {
    let path = dir.file("restored.anki2");
    import_colpkg(
        package,
        &path,
        &dir.file("media"),
        &dir.file("no backup needed"),
        TimestampSecs(0),
        &JobContext::none(),
    )
    .unwrap();
    file_col(&path)
}

/// The start screen and the sidebar stay small.
fn assert_small_lists(col: &mut Collection) {
    for (what, json) in [
        ("counts", json(&col.deck_tree_with_counts().unwrap())),
        ("decks", json(&col.deck_tree().unwrap())),
        ("tag tree", json(&col.tag_tree().unwrap())),
        ("tags", json(&col.all_tags().unwrap())),
        ("note types", json(&col.get_notetype_names().unwrap())),
    ] {
        assert!(json.len() < MAX * 1024, "{what}: {} bytes", json.len());
    }
}

fn refused<T: std::fmt::Debug>(result: crate::error::Result<OpOutput<T>>) {
    let err = result.unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput, "{err:?}");
    assert_eq!(err.details.unwrap()["reason"], "nameTooLong");
}

fn node_of(node: &DeckTreeNode, id: DeckId) -> Option<&DeckTreeNode> {
    if node.deck_id == id {
        return Some(node);
    }
    node.children.iter().find_map(|child| node_of(child, id))
}

// ---- imports ----

#[test]
fn a_package_with_a_huge_deck_name_imports_and_the_app_still_starts() {
    let dir = TestDir::new();
    let package = edited_package(&dir, "latest.apkg", |db| {
        let changed = db
            .execute(
                "UPDATE decks SET name = ?1 WHERE name = 'Lang'",
                ["n".repeat(REPORTED)],
            )
            .unwrap();
        assert_eq!(changed, 1);
    });
    assert!(std::fs::metadata(&package).unwrap().len() < 1024 * 1024);
    let mut col = file_col(&dir.file("col.anki2"));
    let log = import(&mut col, &package);
    assert!(!log.new.is_empty());
    assert!(log.fixed_values >= 1, "the shortened name is reported");
    assert_small_lists(&mut col);
    let decks = col.get_all_decks().unwrap();
    assert!(decks.iter().all(|d| chars(&d.name) <= MAX));
    // The same package again finds the same deck.
    import(&mut col, &package);
    assert_eq!(deck_count(&col), decks.len());
}

/// Two more decks of `Lang`'s kind, each with a card, whose names differ in the last character.
fn two_long_decks(db: &rusqlite::Connection) {
    for (id, end) in [(900_001, "1"), (900_002, "2")] {
        let name = format!("{}{end}", "n".repeat(MAX + 500));
        db.execute(
            "INSERT INTO decks SELECT ?1, ?2, mtime_secs, 5, common, kind FROM decks \
             WHERE name = 'Lang'",
            rusqlite::params![id, name],
        )
        .unwrap();
        db.execute(
            "UPDATE cards SET did = ?1 WHERE id = \
             (SELECT min(id) FROM cards WHERE did NOT IN (900001, 900002))",
            [id],
        )
        .unwrap();
    }
}

#[test]
fn names_that_differ_only_past_the_limit_stay_two_decks() {
    let dir = TestDir::new();
    let two = |col: &Collection| {
        let decks = col.get_all_decks().unwrap();
        let long: Vec<_> = decks.iter().filter(|d| d.name.starts_with("nnn")).collect();
        assert_eq!(long.len(), 2);
        for deck in long {
            assert!(chars(&deck.name) <= MAX, "{}", chars(&deck.name));
            let cards = format!("SELECT count() FROM cards WHERE did = {}", deck.id.0);
            assert_eq!(int(col, &cards), 1);
        }
    };
    let package = edited_package(&dir, "latest.apkg", two_long_decks);
    let mut imported = file_col(&dir.file("col.anki2"));
    import(&mut imported, &package);
    two(&imported);
    let package = edited_package(&dir, "latest.colpkg", two_long_decks);
    two(&restore(&dir, &package));
}

/// Every kind of name in a package, too long; the note type still renders its cards.
fn lengthen_every_name(db: &rusqlite::Connection) {
    let long = |c: &str| c.repeat(MAX + 1);
    let field: String = db
        .query_row("SELECT name FROM fields WHERE ord = 0 LIMIT 1", [], |r| {
            r.get(0)
        })
        .unwrap();
    let new = format!("{field}{}", long("f"));
    db.execute(
        "UPDATE fields SET name = ?1 WHERE name = ?2",
        [&new, &field],
    )
    .unwrap();
    // The length of the text changes, so the protobuf blob is rebuilt rather than edited.
    let mut stmt = db
        .prepare("SELECT ntid, ord, config FROM templates")
        .unwrap();
    let rows: Vec<(i64, i64, Vec<u8>)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    for (ntid, ord, blob) in rows {
        use prost::Message;
        let mut config =
            crate::import_export::foreign::proto::TemplateConfigProto::decode(&*blob).unwrap();
        for text in [&mut config.q_format, &mut config.a_format] {
            *text = text.replace(&format!("{{{{{field}}}}}"), &format!("{{{{{new}}}}}"));
        }
        db.execute(
            "UPDATE templates SET name = name || ?1, config = ?2 WHERE ntid = ?3 AND ord = ?4",
            rusqlite::params![long("t"), config.encode_to_vec(), ntid, ord],
        )
        .unwrap();
    }
    db.execute("UPDATE notetypes SET name = name || ?1", [long("y")])
        .unwrap();
    db.execute("UPDATE deck_config SET name = name || ?1", [long("p")])
        .unwrap();
    db.execute("DELETE FROM tags", []).unwrap();
    for end in ["1", "2"] {
        db.execute(
            "INSERT INTO tags VALUES (?1, 5, 0, NULL)",
            [format!("{}{end}", long("g"))],
        )
        .unwrap();
    }
    db.execute(
        "UPDATE notes SET tags = ?1",
        [format!(" kept {0}1 {0}2 ", long("g"))],
    )
    .unwrap();
}

fn assert_every_name_is_short(col: &mut Collection) {
    for entry in col.get_notetype_names().unwrap() {
        let nt = col.get_notetype(entry.id).unwrap().unwrap();
        assert!(chars(&nt.name) <= MAX);
        assert!(nt.fields.iter().all(|f| chars(&f.name) <= MAX));
        assert!(nt.templates.iter().all(|t| chars(&t.name) <= MAX));
    }
    for preset in col.get_deck_configs().unwrap() {
        assert!(chars(&preset.config.name) <= MAX);
    }
    let tags = col.storage.all_tags().unwrap();
    assert!(tags.iter().all(|t| chars(&t.name) <= MAX));
    assert_eq!(tags.iter().filter(|t| t.name.starts_with("ggg")).count(), 2);
    let ids: Vec<i64> = {
        let db = col.storage.db();
        let mut stmt = db.prepare("SELECT id FROM notes").unwrap();
        let ids = stmt.query_map([], |r| r.get(0)).unwrap();
        ids.map(Result::unwrap).collect()
    };
    assert!(!ids.is_empty());
    let mut rendered = 0;
    for id in ids {
        let id = crate::ids::NoteId(id);
        assert_eq!(tags_of(col, id).len(), 3);
        for card in col.get_cards_of_note(id).unwrap() {
            let html = col.render_card(card.id, Default::default()).unwrap();
            assert!(!html.question_html.contains("template-error"), "{html:?}");
            rendered += 1;
        }
    }
    assert!(rendered > 0);
}

#[test]
fn every_kind_of_name_in_a_package_is_shortened() {
    let dir = TestDir::new();
    let package = edited_package(&dir, "latest.apkg", lengthen_every_name);
    let mut imported = file_col(&dir.file("col.anki2"));
    let log = import(&mut imported, &package);
    assert!(log.fixed_values > 0);
    assert_every_name_is_short(&mut imported);
    let count = |col: &Collection| {
        let rows = |table: &str| int(col, &format!("SELECT count() FROM {table}"));
        [
            "notetypes",
            "fields",
            "templates",
            "deck_config",
            "tags",
            "notes",
        ]
        .map(rows)
    };
    let before = count(&imported);
    import(&mut imported, &package);
    assert_eq!(count(&imported), before, "the second import finds them");

    let package = edited_package(&dir, "latest.colpkg", lengthen_every_name);
    assert_every_name_is_short(&mut restore(&dir, &package));
}

#[test]
fn long_names_in_a_text_file_are_shortened() {
    let dir = TestDir::new();
    let path = dir.file("notes.txt");
    let long = |c: &str| c.repeat(MAX + 500);
    let (deck, tag) = (long("d"), long("t"));
    std::fs::write(
        &path,
        format!(
            "#separator:tab\n#deck column:1\n#tags column:4\n{deck}1\tq1\ta\t{tag}1\n\
             {deck}2\tq2\ta\t{tag}2\n{deck}2\tq3\ta\t{tag}2\n"
        ),
    )
    .unwrap();
    let mut col = file_col(&dir.file("col.anki2"));
    for round in 0..2 {
        let meta = col.get_csv_metadata(&path, None, None, None).unwrap();
        let log = col
            .import_csv(&path, meta, &JobContext::none())
            .unwrap()
            .output;
        assert_eq!(log.new.len(), if round == 0 { 3 } else { 0 });
        assert_eq!(log.fixed_values, 4, "two decks and two tags");
        assert_eq!(deck_count(&col), 3);
        assert_eq!(col.storage.all_tags().unwrap().len(), 2);
    }
    let decks = col.get_all_decks().unwrap();
    assert!(decks.iter().all(|d| chars(&d.name) <= MAX));
    let tags = col.storage.all_tags().unwrap();
    assert!(tags.iter().all(|t| chars(&t.name) <= MAX));
}

// ---- the normal commands ----

#[test]
fn a_command_refuses_a_name_past_the_limit() {
    let mut col = col();
    // Characters, not bytes; and across all levels of a name.
    let fits = "é".repeat(MAX);
    let long = "é".repeat(MAX + 1);
    let deck = col.add_deck(&fits).unwrap().output;
    assert_eq!(name_of(&col, deck), fits);
    refused(col.add_deck(&long));
    refused(col.add_deck(&format!("{}::{}", "a".repeat(600), "b".repeat(600))));
    refused(col.rename_deck(deck, &long));
    let mut edited = col.get_deck(deck).unwrap().unwrap();
    edited.name.clone_from(&long);
    refused(col.update_deck(edited));
    let mut filtered = col.get_or_create_filtered_deck(DeckId(0)).unwrap();
    filtered.name.clone_from(&long);
    refused(col.add_or_update_filtered_deck(filtered));
    // Also a subdeck that a rename or a move would lengthen.
    let parent = col.add_deck("p").unwrap().output;
    let child = col.add_deck(&format!("p::{}", "c".repeat(900))).unwrap();
    refused(col.rename_deck(parent, &"q".repeat(200)));
    refused(col.reparent_decks(&[parent], Some(deck)));
    assert!(name_of(&col, child.output).starts_with("p::c"));

    let preset = col.add_deck_config(&fits, None).unwrap().output;
    refused(col.add_deck_config(&long, None));
    let mut edited = col.get_deck_config(preset).unwrap().unwrap();
    edited.name.clone_from(&long);
    refused(col.update_deck_config(edited));

    let basic = col.get_notetype_by_name("Basic").unwrap().unwrap();
    refused(col.clone_notetype(basic.id, &long));
    let edits: [fn(&mut crate::notetype::Notetype) -> &mut String; 3] = [
        |nt| &mut nt.name,
        |nt| &mut nt.fields[1].name,
        |nt| &mut nt.templates[0].name,
    ];
    for name in edits {
        let mut nt = basic.clone();
        name(&mut nt).clone_from(&long);
        refused(col.update_notetype(nt.clone()));
        nt.id = NotetypeId(0);
        refused(col.add_notetype(nt));
    }

    let note = add_note(&mut col, DeckId::DEFAULT, "q", &["a::b", "c"]);
    refused(col.rename_tag("c", &long));
    refused(col.rename_tag("a", &"d".repeat(MAX - 1)));
    refused(col.reparent_tags(&["a::b".into()], Some("e".repeat(MAX - 1))));
    refused(col.add_tags_to_notes(&[note], &long));
    refused(col.find_and_replace_tag(&[note], "c", &long, false, true));
    let mut edited = col.get_note(note).unwrap().unwrap();
    edited.tags.push(long.clone());
    refused(col.update_note(&mut edited));
    edited.id = crate::ids::NoteId(0);
    refused(col.add_note(&mut edited, DeckId::DEFAULT));
    assert_eq!(tags_of(&col, note), ["a::b", "c"]);
}

// ---- names that are already stored ----

#[test]
fn a_collection_that_already_holds_huge_names_opens() {
    let dir = TestDir::new();
    let path = dir.file("col.anki2");
    let mut col = file_col(&path);
    let huge = DeckId(1_000_001);
    store_deck(&mut col, huge, &"n".repeat(REPORTED));
    store_deck(&mut col, DeckId(1_000_002), "Real");
    let note = add_note(&mut col, huge, "q", &[]);
    store_tag(&col, note, &"t".repeat(REPORTED));
    col.close().unwrap();

    let mut col = file_col(&path);
    assert_small_lists(&mut col);
    let tree = col.deck_tree().unwrap();
    let shown = &node_of(&tree, huge).unwrap().name;
    assert!(shown.starts_with("nnn") && shown.contains('…'), "{shown}");
    assert_eq!(node_of(&tree, DeckId(1_000_002)).unwrap().name, "Real");
    let card = col.get_cards_of_note(note).unwrap()[0].id;
    use crate::browser::{BrowserColumn as C, BrowserMode};
    let rows = col
        .browser_rows(&[card.0], BrowserMode::Cards, &[C::Deck, C::Tags])
        .unwrap();
    assert!(json(&rows).len() < 2_000);
    let decks = col.get_all_decks().unwrap();
    let decks: Vec<_> = decks.into_iter().map(|d| d.shown()).collect();
    assert!(json(&decks).len() < 10_000);
    // Nothing was changed by looking.
    assert_eq!(name_of(&col, huge).len(), REPORTED);
}

#[test]
fn a_shortened_deck_name_never_replaces_the_real_one() {
    let mut col = col();
    let (long, below) = (DeckId(1_000_001), DeckId(1_000_002));
    let real = "n".repeat(MAX + 500);
    store_deck(&mut col, long, &real);
    store_deck(&mut col, DeckId(1_000_003), &format!("{real}2"));
    store_deck(&mut col, below, &format!("{real}::sub"));
    let tree = col.deck_tree().unwrap();
    let shown = node_of(&tree, long).unwrap().name.clone();
    assert!(chars(&shown) <= MAX);
    assert_ne!(shown, node_of(&tree, DeckId(1_000_003)).unwrap().name);

    // Saved unchanged, as the screens send it.
    assert!(col.rename_deck(long, &shown).unwrap().changes.is_empty());
    let full = format!("{shown}::sub");
    assert!(col.rename_deck(below, &full).unwrap().changes.is_empty());
    let mut deck = col.get_deck(long).unwrap().unwrap();
    deck.name.clone_from(&shown);
    col.update_deck(deck).unwrap();
    assert_eq!(name_of(&col, long), real);
    // A new name below it: the parent keeps its real name.
    col.rename_deck(below, &format!("{shown}::s")).unwrap();
    assert_eq!(name_of(&col, below), format!("{real}::s"));
    // A real rename repairs it, and the subdeck follows.
    col.rename_deck(long, "Short").unwrap();
    assert_eq!(name_of(&col, below), "Short::s");
    col.remove_decks(&[long], RemoveDeckCards::Delete).unwrap();
}

/// The deck and preset screens save what they read, with one change, against it.
#[test]
fn saving_a_shown_deck_or_preset_keeps_its_real_name() {
    let mut col = col();
    let id = DeckId(1_000_001);
    let real = "n".repeat(MAX + 500);
    store_deck(&mut col, id, &real);
    let shown = col.get_deck(id).unwrap().unwrap().shown();
    assert!(chars(&shown.name) <= MAX);
    let mut edited = shown.clone();
    if let crate::decks::DeckKind::Normal(normal) = &mut edited.kind {
        normal.description = "text".into();
    }
    col.save_deck_edits(edited, &shown).unwrap();
    let deck = col.get_deck(id).unwrap().unwrap();
    assert_eq!(deck.name, real);
    assert!(json(&deck).contains("\"text\""));

    let mut preset = col.get_deck_configs().unwrap()[0].config.clone();
    preset.name.clone_from(&real);
    col.transact_no_undo(|col| col.storage.put_deck_config(&preset))
        .unwrap();
    let shown = preset.shown();
    assert!(chars(&shown.name) <= MAX);
    let mut edited = shown.clone();
    edited.inner.new_per_day = 77;
    col.save_deck_config_edits(edited.clone(), &shown).unwrap();
    edited.inner.new_per_day = 78;
    col.update_deck_config(edited).unwrap();
    let preset = col.get_deck_config(shown.id).unwrap().unwrap();
    assert_eq!((preset.name, preset.inner.new_per_day), (real, 78));
}

/// T2: the list of all decks leaves out what has no limit and nothing reads there.
#[test]
fn the_deck_list_has_no_search_text() {
    let mut col = col();
    add_note(&mut col, DeckId::DEFAULT, "q", &[]);
    let mut filtered = col.get_or_create_filtered_deck(DeckId(0)).unwrap();
    filtered.config.search_terms.truncate(1);
    filtered.config.search_terms[0].search = "deck:Default".into();
    let id = col.add_or_update_filtered_deck(filtered).unwrap().output;
    let deck = col.get_deck(id).unwrap().unwrap();
    assert!(json(&deck.clone().shown()).contains("deck:Default"));
    let listed = deck.clone().listed();
    assert!(!json(&listed).contains("deck:Default"));
    assert_eq!((listed.id, &listed.name), (deck.id, &deck.name));
    let normal = col.get_deck(DeckId::DEFAULT).unwrap().unwrap();
    assert_eq!(normal.clone().listed(), normal);
}

/// The note type screen saves the name from the list.
#[test]
fn saving_a_note_type_with_its_shown_name_keeps_the_real_one() {
    let mut col = col();
    let mut nt = col.get_notetype_by_name("Basic").unwrap().unwrap();
    let real = "n".repeat(MAX + 500);
    nt.name.clone_from(&real);
    col.transact_no_undo(|col| col.storage.put_notetype(&nt))
        .unwrap();
    let names = col.get_notetype_names().unwrap();
    let shown = &names.iter().find(|n| n.id == nt.id).unwrap().name;
    assert!(chars(shown) <= MAX);

    let mut edited = col.get_notetype(nt.id).unwrap().unwrap();
    edited.name.clone_from(shown);
    edited.config.css = ".card { color: red }".into();
    col.update_notetype(edited.clone()).unwrap();
    let stored = col.get_notetype(nt.id).unwrap().unwrap();
    assert_eq!((stored.name, stored.config.css), (real, edited.config.css));
}

fn refused_as_shortened<T: std::fmt::Debug>(result: crate::error::Result<OpOutput<T>>) {
    let err = result.unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput, "{err:?}");
    assert_eq!(err.details.unwrap()["reason"], "nameShortened");
}

/// The rename fields hold the shortened name. Editing its start and leaving the mark would store
/// the mark and lose the rest of the name.
#[test]
fn an_edited_shortened_name_is_refused() {
    let mut col = col();
    let long = "n".repeat(MAX + 500);
    let note = add_note(&mut col, DeckId::DEFAULT, "q", &[]);
    let real = format!("a::{long}::child");
    store_tag(&col, note, &real);
    let tree = col.tag_tree().unwrap();
    let parent = &tree[0].children[0];
    for shown in [&parent.full_name, &parent.children[0].full_name] {
        let edited = shown.replacen("a::", "b::", 1);
        refused_as_shortened(col.rename_tag(shown, &edited));
        refused_as_shortened(col.rename_tag(shown, &format!("{edited}::more")));
    }
    assert_eq!(tags_of(&col, note), std::slice::from_ref(&real));

    let (id, below) = (DeckId(1_000_001), DeckId(1_000_002));
    store_deck(&mut col, id, &long);
    store_deck(&mut col, below, &format!("{long}::sub"));
    let shown = col.get_deck(id).unwrap().unwrap().shown().name;
    refused_as_shortened(col.rename_deck(id, &format!("x{shown}")));
    refused_as_shortened(col.rename_deck(below, &format!("x{shown}::sub")));
    let mut deck = col.get_deck(id).unwrap().unwrap();
    deck.name = format!("x{shown}");
    refused_as_shortened(col.update_deck(deck));
    assert_eq!(name_of(&col, id), long);

    let mut preset = col.get_deck_configs().unwrap()[0].config.clone();
    preset.name.clone_from(&long);
    col.transact_no_undo(|col| col.storage.put_deck_config(&preset))
        .unwrap();
    preset.name = format!("x{}", preset.clone().shown().name);
    refused_as_shortened(col.update_deck_config(preset));
    let mut nt = col.get_notetype_by_name("Basic").unwrap().unwrap();
    nt.name.clone_from(&long);
    col.transact_no_undo(|col| col.storage.put_notetype(&nt))
        .unwrap();
    nt.name = format!("x{}", super::shown_name(&long));
    refused_as_shortened(col.update_notetype(nt));
}

/// An import stores the shortened form: there it is the whole name, mark included.
#[test]
fn a_name_that_was_imported_shortened_is_renamed_like_any_other() {
    let mut col = col();
    let cut = super::cut_name(&"n".repeat(MAX + 500)).unwrap();
    let note = add_note(&mut col, DeckId::DEFAULT, "q", &[&format!("a::{cut}"), "c"]);
    col.rename_tag(&format!("a::{cut}"), &format!("b::{cut}"))
        .unwrap();
    // Also as the parent of another one.
    col.rename_tag("c", &format!("b::{cut}::c")).unwrap();
    assert_eq!(
        tags_of(&col, note),
        [format!("b::{cut}"), format!("b::{cut}::c")]
    );
    let id = col.add_deck(&cut).unwrap().output;
    col.rename_deck(id, &format!("x{cut}")).unwrap();
    assert_eq!(name_of(&col, id), format!("x{cut}"));
    let other = col.add_deck("other").unwrap().output;
    col.rename_deck(other, &format!("x{cut}::other")).unwrap();
    assert_eq!(name_of(&col, other), format!("x{cut}::other"));
}

#[test]
fn a_cut_keeps_an_accent_with_its_letter() {
    use super::{cut_name, may_be_cut};
    assert_eq!(cut_name(&"é".repeat(MAX)), None);
    let base = "x".repeat(949);
    let name = format!("{base}e\u{301}{}", "y".repeat(MAX));
    let cut = cut_name(&name).unwrap();
    assert!(cut.starts_with(&format!("{base}…")), "{cut}");
    assert!(may_be_cut(&cut) && !may_be_cut(&name));
    // Nothing but accents is cut all the same.
    let cut = cut_name(&"\u{301}".repeat(5 * MAX)).unwrap();
    assert!((900..MAX).contains(&chars(&cut)));
}

#[test]
fn a_shortened_tag_stands_for_the_real_one() {
    let mut col = col();
    let real = format!("{}::x", "t".repeat(MAX + 500));
    let note = add_note(&mut col, DeckId::DEFAULT, "q", &[]);
    store_tag(&col, note, &real);
    let tree = col.tag_tree().unwrap();
    let parent = tree[0].full_name.clone();
    let shown = tree[0].children[0].full_name.clone();
    assert!(chars(&parent) <= MAX && chars(&shown) <= MAX);
    assert_eq!(col.all_tags().unwrap()[0].name, shown);

    // Picked from the list for another note, or saved again on the same one.
    let other = add_note(&mut col, DeckId::DEFAULT, "q2", &[&shown]);
    assert_eq!(tags_of(&col, other), std::slice::from_ref(&real));
    let third = add_note(&mut col, DeckId::DEFAULT, "q3", &["kept", "gone1"]);
    col.add_tags_to_notes(&[third], &shown).unwrap();
    assert!(tags_of(&col, third).contains(&real));
    // Browse removes it by the same text, next to patterns.
    let out = col.remove_tags_from_notes(&[third], &format!("gone* {shown}"));
    assert_eq!(out.unwrap().output, 1);
    assert_eq!(tags_of(&col, third), ["kept"]);
    col.add_tags_to_notes(&[third], &shown).unwrap();
    // A parent's shortened name removes what is below it, as its real name does.
    col.remove_tags_from_notes(&[third], &parent).unwrap();
    assert_eq!(tags_of(&col, third), ["kept"]);
    col.add_tags_to_notes(&[third], &shown).unwrap();
    let mut again = col.get_note(note).unwrap().unwrap();
    again.fields[0] = "changed".into();
    col.update_note(&mut again).unwrap();
    assert_eq!(tags_of(&col, note), std::slice::from_ref(&real));

    assert!(col.rename_tag(&shown, &shown).unwrap().changes.is_empty());
    col.set_tag_collapsed(&parent, true).unwrap();
    let tree = col.tag_tree().unwrap();
    assert!(tree.iter().any(|t| t.full_name == parent && t.collapsed));
    // A real rename repairs the tag, and what is below it.
    assert_eq!(col.rename_tag(&parent, "short").unwrap().output, 3);
    assert_eq!(tags_of(&col, note), ["short::x"]);
    col.undo().unwrap();
    assert_eq!(col.remove_tags(&[parent]).unwrap().output, 3);
    assert!(tags_of(&col, note).is_empty());
}

// ---- N4 ----

#[test]
fn many_decks_that_flatten_to_one_name_get_short_names() {
    let mut col = col();
    let name = crate::decks::NativeDeckName("clash".into());
    let base = col.get_deck(DeckId::DEFAULT).unwrap().unwrap();
    let mut longest = 0;
    col.transact_no_undo(|col| {
        for i in 0..200 {
            let id = DeckId(1_000_000 + i);
            let free = col.unique_deck_name(name.clone(), Some(id))?;
            // The first ones as in Anki.
            if i <= 3 {
                assert_eq!(free.0, format!("clash{}", "+".repeat(i as usize)));
            }
            longest = longest.max(free.0.len());
            let deck = crate::decks::Deck { id, ..base.clone() };
            col.storage.put_deck(&free, &deck)?;
        }
        Ok(())
    })
    .unwrap();
    assert_eq!(deck_count(&col), 201);
    assert!(longest < 50, "{longest} characters");
}
