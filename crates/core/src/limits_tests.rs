//! IMPORT-LIMITS (SEC-PASS wave 1: H1, C2, C3, C4): content nested or repeated far beyond real use
//! never stops the app. Whatever recurses runs on a thread with the app's 2 MiB stack, where an
//! overflow aborts the test process. The media map's cap is tested with the package reader.

use std::collections::{BTreeMap, BTreeSet};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Instant;

use super::{MAX_NESTING, MAX_RENDERED_BYTES, flatten_levels, shown_name};
use crate::collection::{Collection, CollectionBuilder};
use crate::decks::{Deck, DeckTreeNode, NativeDeckName};
use crate::error::AppErrorKind;
use crate::ids::{DeckId, NoteId, Usn};
use crate::import_export::package::test_writer::{Method, TestDir, write_zip, zstd};
use crate::import_export::{ImportAnkiPackageOptions, import_colpkg};
use crate::progress::JobContext;
use crate::search::{SearchOrder, normalize_search};
use crate::stats::InsightsPeriod;
use crate::sync_client::engine::{ApplyContext, Changed};
use crate::tags::TagTreeNode;
use crate::template::{RenderContext, RenderOptions, render_template, template_field_refs};
use crate::time::{FixedClock, TimestampSecs};

/// Rust's default for a new thread, which the app doesn't change.
const APP_STACK: usize = 2 * 1024 * 1024;
/// The depth in the report.
const REPORTED: usize = 12_000;
/// Enough to overflow the stack, and much cheaper than `REPORTED` where each level is a deck.
const DEEP: usize = 3_000;
/// Where each level is stored one by one: past the limit, which the tests check. Without the limit
/// `DEEP` of them overflow the stack too, but take half a minute to store.
const STORED: usize = 1_500;
/// Past [`MAX_NESTING`], in a name short enough for a command to accept (NAME-CAP).
const TYPED: usize = 300;
const NOW: i64 = 1_795_600_000;

pub(super) fn on_app_stack<T: Send>(f: impl FnOnce() -> T + Send) -> T {
    std::thread::scope(|scope| {
        std::thread::Builder::new()
            .stack_size(APP_STACK)
            .spawn_scoped(scope, f)
            .unwrap()
            .join()
            .unwrap()
    })
}

pub(super) fn col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap()
}

pub(super) fn file_col(path: &Path) -> Collection {
    CollectionBuilder::new(path)
        .clock(Arc::new(FixedClock::at_secs(NOW)))
        .build()
        .unwrap()
}

pub(super) fn deep_name(levels: usize) -> String {
    vec!["a"; levels].join("::")
}

fn levels(name: &str) -> usize {
    name.split("::").count()
}

/// The most levels of any deck name.
fn deepest(col: &Collection) -> usize {
    let decks = col.get_all_decks().unwrap();
    decks.iter().map(|d| levels(&d.name)).max().unwrap()
}

pub(super) fn deck_count(col: &Collection) -> usize {
    col.get_all_decks().unwrap().len()
}

pub(super) fn name_of(col: &Collection, id: DeckId) -> String {
    col.get_deck(id).unwrap().unwrap().name
}

pub(super) fn int(col: &Collection, sql: &str) -> i64 {
    col.storage.db().query_row(sql, [], |r| r.get(0)).unwrap()
}

pub(super) fn add_note(col: &mut Collection, deck: DeckId, front: &str, tags: &[&str]) -> NoteId {
    let basic = col.get_notetype_by_name("Basic").unwrap().unwrap().id;
    let mut note = col.new_note(basic).unwrap();
    note.fields[0] = front.to_owned();
    note.tags = tags.iter().map(|&t| t.to_owned()).collect();
    col.add_note(&mut note, deck).unwrap();
    note.id
}

pub(super) fn tags_of(col: &Collection, note: NoteId) -> Vec<String> {
    col.get_note(note).unwrap().unwrap().tags
}

/// `(objects, deepest nesting)` of a serialised tree whose names hold no braces.
fn shape(json: &str) -> (usize, usize) {
    let (mut objects, mut open, mut deepest) = (0, 0, 0);
    for byte in json.bytes() {
        match byte {
            b'{' => {
                objects += 1;
                open += 1;
                deepest = deepest.max(open);
            }
            b'}' => open -= 1,
            _ => {}
        }
    }
    (objects, deepest)
}

/// What the start screen, the browser, the tag manager and Insights ask for, built, serialised
/// and dropped on the app's stack. Returns how many decks the tree shows.
fn open_every_screen(col: &mut Collection) -> usize {
    on_app_stack(move || {
        let counts = serde_json::to_string(&col.deck_tree_with_counts().unwrap()).unwrap();
        let plain = serde_json::to_string(&col.deck_tree().unwrap()).unwrap();
        let tags = serde_json::to_string(&col.tag_tree().unwrap()).unwrap();
        col.insights_tree(InsightsPeriod::Week).unwrap();
        let (objects, deepest) = shape(&counts);
        assert_eq!(shape(&plain), (objects, deepest));
        // One more for the root, which is not a deck.
        assert!(deepest <= MAX_NESTING + 1, "decks {deepest} deep");
        assert!(shape(&tags).1 <= MAX_NESTING, "tags too deep");
        objects - 1
    })
}

/// The parity package `name` (written by Anki 26.09.4) with its collection edited by `edit`.
pub(super) fn edited_package(
    dir: &TestDir,
    name: &str,
    edit: impl FnOnce(&rusqlite::Connection),
) -> PathBuf {
    let source = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../testkit/fixtures/parity/packages")
        .join(name);
    let mut archive = zip::ZipArchive::new(std::fs::File::open(source).unwrap()).unwrap();
    let mut entries: Vec<(String, Vec<u8>)> = Vec::new();
    for i in 0..archive.len() {
        let mut file = archive.by_index(i).unwrap();
        let mut data = Vec::new();
        file.read_to_end(&mut data).unwrap();
        entries.push((file.name().unwrap().into_owned(), data));
    }
    let real = ["collection.anki21b", "collection.anki21"]
        .into_iter()
        .find(|real| entries.iter().any(|(entry, _)| entry == real))
        .unwrap();
    let compressed = real == "collection.anki21b";
    let (_, data) = entries.iter_mut().find(|(entry, _)| entry == real).unwrap();
    let path = dir.file("edited.db");
    let raw = if compressed {
        zstd::decode_all(data.as_slice()).unwrap()
    } else {
        data.clone()
    };
    std::fs::write(&path, raw).unwrap();
    let db = rusqlite::Connection::open(&path).unwrap();
    db.create_collation("unicase", |a: &str, b: &str| {
        unicase::UniCase::new(a).cmp(&unicase::UniCase::new(b))
    })
    .unwrap();
    edit(&db);
    drop(db);
    let raw = std::fs::read(&path).unwrap();
    *data = if compressed { zstd(&raw) } else { raw };
    let out = dir.file(name);
    let entries: Vec<(&str, &[u8], Method)> = entries
        .iter()
        .map(|(entry, data)| (entry.as_str(), data.as_slice(), Method::Stored))
        .collect();
    write_zip(&out, &entries);
    out
}

// ---- the helper ----

#[test]
fn only_names_past_the_limit_are_flattened() {
    for within in [1, 5, 11, MAX_NESTING] {
        assert_eq!(flatten_levels(&deep_name(within), "::"), None);
    }
    let flat = flatten_levels(&deep_name(MAX_NESTING + 2), "::").unwrap();
    assert_eq!(flat, format!("{}-a-a", deep_name(MAX_NESTING)));
    assert_eq!(flatten_levels(&flat, "::"), None);
}

// ---- H1: decks ----

#[test]
fn a_package_with_a_very_deep_deck_name_imports_and_the_app_still_starts() {
    let dir = TestDir::new();
    let deep = deep_name(REPORTED);
    let package = edited_package(&dir, "legacy.apkg", |db| {
        let changed = db
            .execute(
                "UPDATE col SET decks = replace(decks, '\"name\":\"Lang\"', ?1)",
                [format!("\"name\":\"{deep}\"")],
            )
            .unwrap();
        assert_eq!(changed, 1);
    });
    let mut col = file_col(&dir.file("col.anki2"));
    let import = |col: &mut Collection| {
        col.import_apkg(
            &package,
            ImportAnkiPackageOptions::default(),
            &JobContext::none(),
        )
        .unwrap()
        .output
    };
    let log = import(&mut col);
    assert_eq!(log.new.len(), 5);
    assert_eq!(log.fixed_values, 1, "the changed deck name is reported");

    let decks = col.get_all_decks().unwrap();
    assert_eq!(deepest(&col), MAX_NESTING);
    let leaf = decks
        .iter()
        .find(|d| levels(&d.name) == MAX_NESTING)
        .unwrap();
    // Shortened first (NAME-CAP), then the levels that are left are flattened.
    let kept = shown_name(&deep).into_owned();
    assert_eq!(leaf.name.replace('-', "::"), kept);
    let cards = format!("SELECT count() FROM cards WHERE did = {}", leaf.id.0);
    assert_eq!(int(&col, &cards), 2);
    assert_eq!(open_every_screen(&mut col), decks.len());

    // The same package again finds the same decks.
    import(&mut col);
    assert_eq!(deck_count(&col), decks.len());
}

/// The id [`store_chain`] gives the deck with this many levels.
fn chain_id(level: usize) -> DeckId {
    DeckId(1_000_000 + i64::try_from(level).unwrap())
}

/// Stores a normal deck under exactly this name, as another program could have.
pub(super) fn store_deck(col: &mut Collection, id: DeckId, name: &str) {
    let base = col.get_deck(DeckId::DEFAULT).unwrap().unwrap();
    let name = NativeDeckName(name.replace("::", "\x1f"));
    col.transact_no_undo(|col| col.storage.put_deck(&name, &Deck { id, ..base }))
        .unwrap();
}

/// Stores the decks `a`, `a::a`, … down to `levels`, as another program could have.
fn store_chain(col: &mut Collection, levels: usize) -> DeckId {
    let base = col.get_deck(DeckId::DEFAULT).unwrap().unwrap();
    col.transact_no_undo(|col| {
        for level in 1..=levels {
            let deck = Deck {
                id: chain_id(level),
                ..base.clone()
            };
            let name = NativeDeckName(vec!["a"; level].join("\x1f"));
            col.storage.put_deck(&name, &deck)?;
        }
        Ok(())
    })
    .unwrap();
    chain_id(levels)
}

/// Opens a collection file that holds a chain of `stored` levels, and every screen of it. Prints
/// how long that took.
fn open_with_stored_levels(stored: usize) {
    let dir = TestDir::new();
    let path = dir.file("col.anki2");
    let started = Instant::now();
    let mut col = file_col(&path);
    let bottom = store_chain(&mut col, stored);
    add_note(&mut col, bottom, "q", &[]);
    col.close().unwrap();
    let written = started.elapsed();

    let started = Instant::now();
    let mut col = on_app_stack(|| file_col(&path));
    let opened = started.elapsed();
    // Every deck is in the tree, and the top one still counts the card at the bottom.
    assert_eq!(open_every_screen(&mut col), stored + 1);
    let screens = started.elapsed() - opened;
    let (top, bytes) = on_app_stack(|| {
        let tree = col.deck_tree_with_counts().unwrap();
        let bytes = serde_json::to_string(&tree).unwrap().len();
        let top = tree.children.iter().find(|d| d.name == "a").unwrap();
        ((top.total_cards, top.new_count), bytes)
    });
    assert_eq!(top, (1, 1));
    eprintln!(
        "IMPORT-LIMITS {stored} levels: written {written:.1?}, opened {opened:.1?}, \
         every screen {screens:.1?}, tree {bytes} bytes"
    );
    assert!(bytes < 1_000 * stored, "{bytes} bytes");
}

#[test]
fn a_collection_that_already_holds_very_deep_decks_opens() {
    open_with_stored_levels(STORED);
}

/// The same with the levels in the report, each of them stored:
/// `cargo nextest run -p jade-core --lib --run-ignored only --no-capture as_many_stored`.
#[test]
#[ignore = "timing run, 7 minutes in a debug build: 12,000 decks with names of up to 24 KB"]
fn a_collection_with_as_many_stored_levels_as_reported_opens() {
    open_with_stored_levels(REPORTED);
}

/// Every deck with the names joined along the tree, as the UI builds full names.
fn joined_names(col: &Collection) -> BTreeMap<DeckId, String> {
    fn walk(nodes: &[DeckTreeNode], prefix: &str, out: &mut BTreeMap<DeckId, String>) {
        for node in nodes {
            let full = format!("{prefix}{}", node.name);
            walk(&node.children, &format!("{full}::"), out);
            out.insert(node.deck_id, full);
        }
    }
    let mut out = BTreeMap::new();
    walk(&col.deck_tree().unwrap().children, "", &mut out);
    out
}

fn stored_names(col: &Collection) -> BTreeMap<DeckId, String> {
    let decks = col.get_all_decks().unwrap();
    decks.into_iter().map(|d| (d.id, d.name)).collect()
}

/// Anki's deck tree has 99 levels (`rslib/src/decks/tree.rs:36-38`): a deck below that is shown
/// next to its parent, which doesn't count its cards.
#[test]
fn the_deck_tree_is_as_deep_as_ankis() {
    let mut stored = col();
    let bottom = store_chain(&mut stored, 100);
    add_note(&mut stored, bottom, "q", &[]);
    let tree = stored.deck_tree_with_counts().unwrap();
    let mut node = tree.children.iter().find(|d| d.name == "a").unwrap();
    for _ in 2..=98 {
        node = &node.children[0];
    }
    let shown = node.children.iter().map(|d| (d.deck_id, d.total_cards));
    let expected = [(chain_id(99), 0), (chain_id(100), 1)];
    assert_eq!(shown.collect::<Vec<_>>(), expected);

    // So a name Jade keeps as it is nests the same way in Anki.
    let mut col = col();
    for (typed, kept) in [(99, 99), (100, 99)] {
        let id = col.add_deck(&deep_name(typed)).unwrap().output;
        assert_eq!(levels(&name_of(&col, id)), kept);
    }
}

#[test]
fn names_joined_along_the_tree_are_the_stored_names() {
    let mut col = col();
    let last = deep_name(MAX_NESTING - 1);
    for name in ["A", "B"] {
        col.add_deck(&format!("{last}::{name}")).unwrap();
    }
    // Past the limit, and called like one of the decks it is shown next to.
    store_deck(&mut col, DeckId(5), &format!("{last}::B::A"));
    store_deck(&mut col, DeckId(6), &format!("{last}::B::A::C"));
    let stored = stored_names(&col);
    assert_eq!(joined_names(&col), stored);
    let insights = col.insights_tree(InsightsPeriod::Week).unwrap();
    for node in &insights.nodes {
        assert_eq!(node.full_name, stored[&node.deck_id]);
    }
}

#[test]
fn a_deck_far_past_the_limit_is_never_shown_as_another_one() {
    let mut col = col();
    store_chain(&mut col, 3 * MAX_NESTING);
    let stored = stored_names(&col);
    let joined = joined_names(&col);
    assert_eq!(joined.len(), stored.len());
    let distinct: BTreeSet<_> = joined.values().collect();
    assert_eq!(distinct.len(), joined.len(), "no two decks look the same");
    for (id, name) in &joined {
        let same = stored.iter().find(|(_, stored)| *stored == name);
        assert!(same.is_none_or(|(other, _)| other == id), "{id}: {name}");
        assert!(levels(name) < 2 * MAX_NESTING, "{id}: {name}");
    }
}

/// Sync copies rows as the other device has them, so both sides hold the same names: the trees and
/// Check Database are what deals with a deep one.
#[test]
fn deep_names_that_arrive_by_sync_keep_their_name_and_open() {
    let deep = deep_name(DEEP);
    let mut other = col();
    let bottom = store_chain(&mut other, MAX_NESTING + 3);
    let note = add_note(&mut other, bottom, "q", &[]);
    store_tag(&other, note, &deep);
    let changes = other.sync_small_changes(Changed::Since(-2)).unwrap();

    let mut col = col();
    let ctx = ApplyContext {
        side: jade_sync_types::conflict::Side::Client,
        last_sync_usn: 0,
        stamp: None,
    };
    col.sync_apply_small(&changes, &ctx).unwrap();
    assert_eq!(stored_names(&col), stored_names(&other));
    assert_eq!(col.storage.all_tags().unwrap()[0].name, deep);
    let count = deck_count(&col);
    assert_eq!(open_every_screen(&mut col), count);
}

#[test]
fn check_database_flattens_decks_that_are_already_too_deep() {
    let mut col = col();
    let bottom = store_chain(&mut col, MAX_NESTING + 3);
    let note = add_note(&mut col, bottom, "q", &[]);
    // One more, far deeper and without any of its parents.
    let orphan = Deck {
        id: DeckId(5),
        ..col.get_deck(DeckId::DEFAULT).unwrap().unwrap()
    };
    let name = NativeDeckName(vec!["b"; STORED].join("\x1f"));
    col.transact_no_undo(|col| col.storage.put_deck(&name, &orphan))
        .unwrap();

    on_app_stack(|| col.check_database(&JobContext::none()).unwrap());
    assert_eq!(deepest(&col), MAX_NESTING);
    assert_eq!(levels(&name_of(&col, bottom)), MAX_NESTING);
    assert_eq!(levels(&name_of(&col, orphan.id)), MAX_NESTING);
    assert_eq!(col.get_cards_of_note(note).unwrap()[0].deck_id, bottom);
    let decks = deck_count(&col);
    assert_eq!(open_every_screen(&mut col), decks);

    let again = col.check_database(&JobContext::none()).unwrap().output;
    assert!(again.problems.is_empty(), "{:?}", again.problems);
    assert_eq!(deck_count(&col), decks);
}

#[test]
fn every_way_to_name_a_deck_keeps_it_within_the_limit() {
    let deep = deep_name(TYPED);
    let mut col = col();
    add_note(&mut col, DeckId::DEFAULT, "q", &[]);
    let added = col.add_deck(&deep).unwrap().output;
    assert_eq!(levels(&name_of(&col, added)), MAX_NESTING);

    let renamed = col.add_deck("Renamed").unwrap().output;
    col.rename_deck(renamed, &format!("b::{deep}")).unwrap();
    assert_eq!(levels(&name_of(&col, renamed)), MAX_NESTING);

    let edited = col.add_deck("Edited").unwrap().output;
    let mut deck = col.get_deck(edited).unwrap().unwrap();
    deck.name = format!("c::{deep}");
    col.update_deck(deck).unwrap();
    assert_eq!(levels(&name_of(&col, edited)), MAX_NESTING);

    let mut filtered = col.get_or_create_filtered_deck(DeckId(0)).unwrap();
    filtered.name = format!("d::{deep}");
    filtered.config.search_terms.truncate(1);
    filtered.config.search_terms[0].search = String::new();
    let filtered = col.add_or_update_filtered_deck(filtered).unwrap().output;
    assert_eq!(levels(&name_of(&col, filtered)), MAX_NESTING);
    assert!(col.get_deck(filtered).unwrap().unwrap().is_filtered());

    let count = deck_count(&col);
    assert_eq!(open_every_screen(&mut col), count);
}

#[test]
fn a_subtree_moved_below_a_deep_deck_stays_within_the_limit() {
    let mut col = col();
    let root = col.add_deck("Root").unwrap().output;
    let bottom = col
        .add_deck(&format!("Root::{}", deep_name(60)))
        .unwrap()
        .output;
    let target = col
        .add_deck(&format!("Target::{}", deep_name(60)))
        .unwrap()
        .output;
    let count = deck_count(&col);
    col.reparent_decks(&[root], Some(target)).unwrap();
    assert_eq!(levels(&name_of(&col, root)), 62);
    assert_eq!(levels(&name_of(&col, bottom)), MAX_NESTING);
    assert!(name_of(&col, bottom).starts_with(&name_of(&col, target)));
    assert_eq!(deepest(&col), MAX_NESTING);
    assert_eq!(deck_count(&col), count, "none is lost or added");
    assert_eq!(open_every_screen(&mut col), count);
    // One undo puts every name back.
    col.undo().unwrap();
    assert_eq!(levels(&name_of(&col, bottom)), 61);
}

/// Like a restored collection: decks within the limit keep their names, and a flattened one gives
/// way, also when it sorts before the deck whose name it would take.
#[test]
fn a_flattened_subdeck_never_takes_the_name_of_another() {
    let mut col = col();
    let target = col.add_deck(&deep_name(MAX_NESTING - 2)).unwrap().output;
    let root = col.add_deck("Root").unwrap().output;
    let [on_limit, deeper, real] =
        ["Root::b", "Root::b::c", "Root::b-c"].map(|name| col.add_deck(name).unwrap().output);
    let check = |col: &Collection, root: &str| {
        assert_eq!(name_of(col, on_limit), format!("{root}::b"));
        assert_eq!(name_of(col, real), format!("{root}::b-c"));
        assert_eq!(name_of(col, deeper), format!("{root}::b-c+"));
    };
    let before = stored_names(&col);
    let below = format!("{}::Root", deep_name(MAX_NESTING - 2));
    col.reparent_decks(&[root], Some(target)).unwrap();
    check(&col, &below);
    col.undo().unwrap();
    assert_eq!(stored_names(&col), before);

    let below = below.replace("Root", "Renamed");
    col.rename_deck(root, &below).unwrap();
    check(&col, &below);
}

#[test]
fn a_deep_deck_name_in_a_csv_is_flattened() {
    let dir = TestDir::new();
    let path = dir.file("notes.txt");
    let deep = deep_name(DEEP);
    std::fs::write(&path, format!("#separator:tab\n#deck:{deep}\nq\ta\n")).unwrap();
    let mut col = file_col(&dir.file("col.anki2"));
    let mut counts = Vec::new();
    for _ in 0..2 {
        let meta = col.get_csv_metadata(&path, None, None, None).unwrap();
        col.import_csv(&path, meta, &JobContext::none()).unwrap();
        counts.push(deck_count(&col));
    }
    assert_eq!(deepest(&col), MAX_NESTING);
    assert_eq!(counts[0], counts[1], "the second import finds the deck");
    assert_eq!(open_every_screen(&mut col), counts[0]);
}

#[test]
fn a_restored_collection_is_within_the_limit() {
    const CHAIN: usize = MAX_NESTING + 50;
    let id = |level: usize| 900_000 + i64::try_from(level).unwrap();
    let dir = TestDir::new();
    let tag = deep_name(CHAIN);
    let package = edited_package(&dir, "latest.colpkg", |db| {
        for level in 1..=CHAIN {
            let added = db
                .execute(
                    "INSERT INTO decks SELECT ?1, ?2, mtime_secs, 5, common, kind FROM decks \
                     WHERE name = 'Lang'",
                    rusqlite::params![id(level), vec!["a"; level].join("\x1f")],
                )
                .unwrap();
            assert_eq!(added, 1);
        }
        db.execute(
            "UPDATE cards SET did = ?1 WHERE id = (SELECT min(id) FROM cards)",
            [id(CHAIN)],
        )
        .unwrap();
        db.execute(
            "UPDATE notes SET tags = ?1, usn = 5 WHERE id = (SELECT min(id) FROM notes)",
            [format!(" kept {tag} ")],
        )
        .unwrap();
        db.execute("DELETE FROM tags", []).unwrap();
        db.execute(
            "INSERT INTO tags VALUES (?1, 5, 0, NULL), ('kept', 5, 0, NULL)",
            [&tag],
        )
        .unwrap();
    });
    let path = dir.file("restored.anki2");
    let restored = import_colpkg(
        &package,
        &path,
        &dir.file("media"),
        &dir.file("no backup needed"),
        TimestampSecs(0),
        &JobContext::none(),
    )
    .unwrap();

    let mut col = file_col(&path);
    let deck = |level: usize| col.get_deck(DeckId(id(level))).unwrap().unwrap();
    // RESTORE-TELLS: every changed deck name is reported.
    let changed = (1..=CHAIN).filter(|&level| deck(level).name != deep_name(level));
    assert_eq!(restored.fixed_values as usize, changed.count());
    assert!(restored.fixed_values > 0);
    // Within the limit: as stored. Past it: flattened, a local change, still the cards' deck.
    assert_eq!(deck(MAX_NESTING).name, deep_name(MAX_NESTING));
    assert_eq!(deck(MAX_NESTING).usn, Usn(5));
    let bottom = deck(CHAIN);
    assert_eq!(bottom.name.replace('-', "::"), deep_name(CHAIN));
    assert_eq!(levels(&bottom.name), MAX_NESTING);
    assert_eq!(bottom.usn, Usn::PENDING);
    let cards = format!("SELECT count() FROM cards WHERE did = {}", bottom.id.0);
    assert_eq!(int(&col, &cards), 1);
    assert_eq!(deepest(&col), MAX_NESTING);

    let note = NoteId(int(&col, "SELECT min(id) FROM notes"));
    let note = col.get_note(note).unwrap().unwrap();
    let flat = flatten_levels(&tag, "::").unwrap();
    assert_eq!(note.tags, ["kept".to_owned(), flat.clone()]);
    assert_eq!(note.usn, Usn::PENDING);
    let registered: Vec<_> = col.all_tags().unwrap();
    let registered: Vec<_> = registered.iter().map(|t| (&*t.name, t.usn)).collect();
    assert_eq!(registered, [(&*flat, Usn::PENDING), ("kept", Usn(5))]);

    let count = deck_count(&col);
    assert_eq!(open_every_screen(&mut col), count);
}

#[test]
fn names_of_real_decks_and_tags_do_not_change() {
    let mut col = col();
    for depth in (1..=12).chain([30, MAX_NESTING]) {
        // 99 levels fit within the length limit (NAME-CAP) only if they are short.
        let short = depth > 30;
        let deck = (1..=depth)
            .map(|i| match short {
                true => format!("{i}. A_{i}"),
                false => format!("{i}. Anatomy - Unit_{i} (v{i}.0)"),
            })
            .collect::<Vec<_>>()
            .join("::");
        let id = col.add_deck(&deck).unwrap().output;
        assert_eq!(name_of(&col, id), deck);
        let tag = (1..=depth)
            .map(|i| match short {
                true => format!("#A{i}-{i}"),
                false => format!("#AK_Step{i}_v12-{i}"),
            })
            .collect::<Vec<_>>()
            .join("::");
        let note = add_note(&mut col, id, &format!("q{depth}"), &[&tag]);
        assert_eq!(tags_of(&col, note), [tag]);
    }
    let count = deck_count(&col);
    assert_eq!(open_every_screen(&mut col), count);
}

// ---- C2: tags ----

/// The full name of the deepest node, walking the first child of each.
fn first_leaf(nodes: &[TagTreeNode]) -> &TagTreeNode {
    let mut node = nodes.first().unwrap();
    while let Some(child) = node.children.first() {
        node = child;
    }
    node
}

#[test]
fn a_very_deep_tag_is_flattened_on_every_way_in() {
    let deep = deep_name(TYPED);
    let mut col = col();
    let note = add_note(&mut col, DeckId::DEFAULT, "q", &["kept", &deep]);
    let tags = tags_of(&col, note);
    assert_eq!(tags.len(), 2);
    assert_eq!(levels(&tags[0]), MAX_NESTING);
    assert_eq!(tags[0].replace('-', "::"), deep, "no part of it is lost");

    col.rename_tag("kept", &format!("b::{deep}")).unwrap();
    let below = add_note(&mut col, DeckId::DEFAULT, "q2", &[&deep_name(60)]);
    col.reparent_tags(&["a".to_owned()], Some(format!("c::{}", deep_name(60))))
        .unwrap();
    assert_ne!(tags_of(&col, below), [deep_name(60)]);
    for tag in col.all_tags().unwrap() {
        assert!(levels(&tag.name) <= MAX_NESTING);
    }
    for note in [note, below] {
        assert!(tags_of(&col, note).iter().all(|t| levels(t) <= MAX_NESTING));
    }
    open_every_screen(&mut col);
}

/// Stores `tag` on `note` and in the registry, as another program could have.
pub(super) fn store_tag(col: &Collection, note: NoteId, tag: &str) {
    let db = col.storage.db();
    db.execute("INSERT INTO tags VALUES (?1, 0, 0, NULL)", [tag])
        .unwrap();
    db.execute(
        "UPDATE notes SET tags = ?1 WHERE id = ?2",
        rusqlite::params![format!(" {tag} "), note.0],
    )
    .unwrap();
}

#[test]
fn a_collection_that_already_holds_a_very_deep_tag_opens_browse() {
    let deep = deep_name(DEEP);
    let mut col = col();
    let note = add_note(&mut col, DeckId::DEFAULT, "q", &[]);
    store_tag(&col, note, &deep);
    open_every_screen(&mut col);
    // The tree shows it shortened (NAME-CAP), and removing what it shows removes the real tag.
    let tree = &mut col;
    let shown = on_app_stack(move || first_leaf(&tree.tag_tree().unwrap()).full_name.clone());
    assert_eq!(shown, shown_name(&deep));
    assert_ne!(shown, deep);
    assert_eq!(col.remove_tags(&[shown]).unwrap().output, 1);
    assert_eq!(tags_of(&col, note), Vec::<String>::new());
    assert!(col.all_tags().unwrap().is_empty());
}

#[test]
fn check_database_flattens_tags_that_are_already_too_deep() {
    let deep = deep_name(DEEP);
    let mut col = col();
    let note = add_note(&mut col, DeckId::DEFAULT, "q", &[]);
    store_tag(&col, note, &deep);
    on_app_stack(|| col.check_database(&JobContext::none()).unwrap());
    let flat = flatten_levels(&deep, "::").unwrap();
    assert_eq!(tags_of(&col, note), std::slice::from_ref(&flat));
    let registered: Vec<_> = col.storage.all_tags().unwrap();
    assert_eq!(registered.len(), 1);
    assert_eq!(registered[0].name, flat);
    let again = col.check_database(&JobContext::none()).unwrap().output;
    assert!(again.problems.is_empty(), "{:?}", again.problems);
}

// ---- C3: templates and searches ----

fn sections(depth: usize) -> String {
    format!("{}x{}", "{{#F}}".repeat(depth), "{{/F}}".repeat(depth))
}

fn context(field: &str) -> RenderContext {
    RenderContext {
        fields: [("F".to_owned(), field.to_owned())].into(),
        card_ord: 1,
        ..RenderContext::default()
    }
}

#[test]
fn deeply_nested_sections_are_an_ordinary_template_error() {
    on_app_stack(|| {
        for template in [sections(REPORTED), "{{^F}}".repeat(REPORTED)] {
            let html = render_template(&template, &context("y")).unwrap();
            assert!(html.contains("data-code=\"sectionsTooDeep\""), "{html}");
            let err = template_field_refs(&template).unwrap_err();
            assert_eq!(err.kind, AppErrorKind::TemplateError);
            assert_eq!(err.details.unwrap()["code"], "sectionsTooDeep");
        }
        let html = render_template(&sections(MAX_NESTING), &context("y")).unwrap();
        assert_eq!(html, "x");
    });
}

/// Basic with these templates, stored without the checks of a normal save, as an import does.
fn store_basic(col: &mut Collection, front: &str, back: &str) {
    let mut basic = col.get_notetype_by_name("Basic").unwrap().unwrap();
    basic.templates[0].config.q_format = front.to_owned();
    basic.templates[0].config.a_format = back.to_owned();
    col.transact_no_undo(|col| col.storage.put_notetype(&basic))
        .unwrap();
}

#[test]
fn a_stored_note_type_with_deep_sections_only_shows_the_error() {
    let mut col = col();
    let note = add_note(&mut col, DeckId::DEFAULT, "q", &[]);
    let front = sections(REPORTED).replace('F', "Front");
    store_basic(&mut col, &front, "{{FrontSide}}");
    let html = on_app_stack(|| {
        add_note(&mut col, DeckId::DEFAULT, "q2", &[]);
        col.check_database(&JobContext::none()).unwrap();
        let card = col.get_cards_of_note(note).unwrap()[0].id;
        let card = col.render_card(card, RenderOptions::default()).unwrap();
        card.question_html
    });
    assert!(html.contains("data-code=\"sectionsTooDeep\""), "{html}");
}

#[test]
fn deeply_nested_searches_are_an_ordinary_search_error() {
    let mut col = col();
    add_note(&mut col, DeckId::DEFAULT, "dog", &[]);
    on_app_stack(|| {
        // The one note has the word, so it's found unless the number of negations is odd.
        for (open, matches) in [("(", 1), ("-(", 1 - MAX_NESTING % 2)] {
            let nested = |depth: usize| {
                let close = ")".repeat(depth);
                format!("{}dog{close}", open.repeat(depth))
            };
            let err = col
                .search_cards(&nested(REPORTED), SearchOrder::None)
                .unwrap_err();
            assert_eq!(err.kind, AppErrorKind::SearchError);
            assert_eq!(err.details.unwrap()["reason"], "nestedTooDeep");
            normalize_search(&nested(REPORTED)).unwrap_err();

            // A filtered deck from a package reaches the same parser.
            let mut filtered = col.get_or_create_filtered_deck(DeckId(0)).unwrap();
            filtered.config.search_terms.truncate(1);
            filtered.config.search_terms[0].search = nested(REPORTED);
            let err = col.add_or_update_filtered_deck(filtered).unwrap_err();
            assert_eq!(err.kind, AppErrorKind::SearchError);

            // Up to the limit it is a normal search.
            let found = col.search_cards(&nested(MAX_NESTING), SearchOrder::None);
            assert_eq!(found.unwrap().len(), matches, "{open}");
        }
    });
}

// ---- C4: rendered output ----

const TOO_LARGE: &str = "data-code=\"outputTooLarge\"";
const MIB: usize = 1024 * 1024;

#[test]
fn a_side_that_renders_to_too_much_shows_the_template_error() {
    let repeats = MAX_RENDERED_BYTES / MIB + 2;
    let html = render_template(&"{{F}}".repeat(repeats), &context(&"x".repeat(MIB))).unwrap();
    assert!(html.contains(TOO_LARGE), "{} bytes", html.len());
}

#[test]
fn nested_clozes_that_render_to_too_much_show_the_template_error() {
    // Their hidden text is escaped again on every level.
    let nested = format!(
        "{}{}{}",
        "{{c1::".repeat(10),
        ";".repeat(2_000),
        "}}".repeat(10)
    );
    let html = render_template("{{cloze:F}}", &context(&nested)).unwrap();
    assert!(html.contains(TOO_LARGE), "{} bytes", html.len());
}

#[test]
fn a_repeated_typed_answer_shows_the_template_error() {
    let mut col = col();
    let note = add_note(&mut col, DeckId::DEFAULT, &"x".repeat(MIB), &[]);
    let repeats = MAX_RENDERED_BYTES / MIB + 2;
    // The question's type field decides what is typed (ANALYSIS §12), so it needs one as well.
    let back = "{{type:Front}}".repeat(repeats);
    store_basic(&mut col, "{{Front}}{{type:Front}}", &back);
    let card = col.get_cards_of_note(note).unwrap()[0].id;
    let card = col.render_card(card, RenderOptions::default()).unwrap();
    assert!(card.question_html.starts_with(&"x".repeat(MIB)));
    assert!(card.question_html.len() < 2 * MIB, "the box has no answer");
    assert!(
        card.answer_html.contains(TOO_LARGE),
        "{} bytes",
        card.answer_html.len()
    );
    assert!(card.answer_html.contains("Back template"));
}

#[test]
fn large_real_content_renders_in_full() {
    // An 8 MiB field (a big table, pictures as data URIs), shown on both sides.
    let row = "<tr><td>cell</td><td>cell &amp; more</td></tr>";
    let table = format!("<table>{}</table>", row.repeat(8 * MIB / row.len()));
    let html = render_template("<div>{{F}}</div><hr>{{text:F}}", &context(&table)).unwrap();
    assert!(html.starts_with(&format!("<div>{table}</div><hr>")));
    // A long note with 2,000 deletions, some nested.
    let mut long = String::new();
    for i in 1..=1_000 {
        long.push_str(&format!(
            "<p>{{{{c{i}::outer {{{{c1::in &amp; out; #{i}}}}}}}}} text</p>"
        ));
    }
    let html = render_template("{{cloze:F}}", &context(&long)).unwrap();
    assert!(!html.contains("template-error"));
    assert_eq!(html.matches("class=\"cloze\"").count(), 1_000);
}
