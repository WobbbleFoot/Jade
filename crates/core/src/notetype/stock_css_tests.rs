//! STUDY-CARD-THEME (core half): themed stock CSS, swapped in at render time (review round 1:
//! T1, T2, T9 and R1–R5 of the master's message).

use std::path::Path;
use std::sync::Arc;

use sha1::{Digest, Sha1};

use super::stock::{IO_CSS, STOCK_CSS};
use super::stock_css::{STOCK_CSS_V1, upgraded_stock_css};
use super::*;
use crate::collection::CollectionBuilder;
use crate::ids::DeckId;
use crate::import_export::package::test_writer::TestDir;
use crate::import_export::{ExportAnkiPackageOptions, ExportScope, ImportAnkiPackageOptions};
use crate::progress::JobContext;
use crate::template::{RenderOptions, RenderedCard};
use crate::time::FixedClock;

const T0: i64 = 1_790_000_000;

/// The five themed colours, in STOCK_CSS order.
const COLOURS: [&str; 5] = ["fg", "bg", "muted", "hairline", "accent"];

fn open(path: &Path, clock: &FixedClock) -> Collection {
    CollectionBuilder::new(path)
        .clock(Arc::new(clock.clone()))
        .build()
        .unwrap()
}

fn mem_col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(T0)).unwrap()
}

fn notetype(col: &Collection, name: &str) -> Notetype {
    col.get_notetype_by_name(name).unwrap().unwrap()
}

/// Writes `css` straight to storage (as an older build or the user left it).
fn set_css(col: &Collection, name: &str, css: &str) -> Notetype {
    let mut nt = notetype(col, name);
    nt.config.css = css.to_owned();
    col.storage.put_notetype(&nt).unwrap();
    nt
}

/// Adds a note of `name` with `fields`; returns it (with its id).
fn add_note(col: &mut Collection, name: &str, fields: &[&str]) -> crate::notes::Note {
    let nt = notetype(col, name);
    let mut note = col.new_note(nt.id).unwrap();
    note.fields = fields.iter().map(|f| (*f).to_owned()).collect();
    col.add_note(&mut note, DeckId(1)).unwrap();
    note
}

/// The note's first card, rendered as the reviewer does.
fn render_first_card(col: &mut Collection, note: &crate::notes::Note) -> RenderedCard {
    let cid = col.card_ids_of_note(note.id).unwrap()[0];
    col.render_card(cid, RenderOptions::default()).unwrap()
}

/// Every render path core offers: the reviewer, the editor preview, the note type preview.
fn render_all_paths(col: &mut Collection, name: &str, fields: &[&str]) -> Vec<RenderedCard> {
    let note = add_note(col, name, fields);
    let nt = notetype(col, name);
    vec![
        render_first_card(col, &note),
        col.render_note_preview(&note, 0, RenderOptions::default())
            .unwrap(),
        col.render_notetype_preview(&nt, &note, 0, RenderOptions::default())
            .unwrap(),
    ]
}

/// `STOCK_CSS` with each `var(--jade-card-X, LIT)` replaced by `LIT`.
fn strip_theme_vars(css: &str) -> (String, usize) {
    let re = regex::Regex::new(r"var\(--jade-card-([a-z]+), ([^;]+)\);").unwrap();
    let count = re.find_iter(css).count();
    (re.replace_all(css, "$2;").into_owned(), count)
}

// T1
#[test]
fn stock_css_reads_the_five_colours_from_theme_vars_with_the_v1_literals_as_fallbacks() {
    for block in [".card {", ".nightMode, .night_mode {"] {
        let start = STOCK_CSS.find(block).unwrap();
        let body = &STOCK_CSS[start..start + STOCK_CSS[start..].find('}').unwrap()];
        for colour in COLOURS {
            let decl = format!("--card-{colour}: var(--jade-card-{colour}, ");
            assert!(body.contains(&decl), "{block} lacks {decl}");
        }
    }
    let (stripped, count) = strip_theme_vars(STOCK_CSS);
    assert_eq!(count, 10, "five colours in .card and five in .nightMode");
    assert_eq!(stripped, STOCK_CSS_V1, "only the colour values may change");
}

// T2
#[test]
fn frozen_v1_is_the_stock_css_of_8ec0bc89() {
    // sha1 of the STOCK_CSS raw string in `git show 8ec0bc89:crates/core/src/notetype/stock.rs`.
    let hex = |s: &str| format!("{:x}", Sha1::digest(s.as_bytes()));
    assert_eq!(STOCK_CSS_V1.len(), 1212);
    assert_eq!(
        hex(STOCK_CSS_V1),
        "1eacd700173e995a45e7b0620aea572d37f4eb3f"
    );
    assert_eq!(
        hex(&format!("{STOCK_CSS_V1}{IO_CSS}")),
        "6414a46c7a3580855e00fae958e66301de6cd201",
        "IO_CSS is unchanged since 8ec0bc89"
    );
}

#[test]
fn matcher_accepts_only_the_shipped_stock_css() {
    assert_eq!(upgraded_stock_css(STOCK_CSS_V1).as_deref(), Some(STOCK_CSS));
    assert_eq!(
        upgraded_stock_css(&format!("{STOCK_CSS_V1}{IO_CSS}")),
        Some(format!("{STOCK_CSS}{IO_CSS}"))
    );
    assert_eq!(upgraded_stock_css(STOCK_CSS), None);
    assert_eq!(upgraded_stock_css(&format!("{STOCK_CSS_V1} ")), None);
    assert_eq!(
        upgraded_stock_css(&format!("{STOCK_CSS_V1}{IO_CSS}x")),
        None
    );
    assert_eq!(upgraded_stock_css(""), None);
}

// R1
#[test]
fn stored_v1_css_renders_themed_on_every_path() {
    let mut col = mem_col();
    set_css(&col, "Basic", STOCK_CSS_V1);
    for (i, card) in render_all_paths(&mut col, "Basic", &["front", "back"])
        .iter()
        .enumerate()
    {
        assert_eq!(card.css, STOCK_CSS, "render path {i}");
    }
}

// R2
#[test]
fn stored_v1_plus_io_css_renders_themed_on_every_path() {
    let mut col = mem_col();
    // Same CSS on a plain two-field type: the CSS swap does not depend on the kind.
    set_css(&col, "Basic", &format!("{STOCK_CSS_V1}{IO_CSS}"));
    for (i, card) in render_all_paths(&mut col, "Basic", &["front", "back"])
        .iter()
        .enumerate()
    {
        assert_eq!(card.css, format!("{STOCK_CSS}{IO_CSS}"), "render path {i}");
    }
}

// R3
#[test]
fn edited_css_renders_as_stored_on_every_path() {
    let mut col = mem_col();
    let edited = STOCK_CSS_V1.replacen("22px", "23px", 1);
    set_css(&col, "Basic", &edited);
    for (i, card) in render_all_paths(&mut col, "Basic", &["front", "back"])
        .iter()
        .enumerate()
    {
        assert_eq!(card.css, edited, "render path {i}");
    }
}

// R4
#[test]
fn rendering_v1_css_writes_nothing() {
    let mut col = mem_col();
    set_css(&col, "Basic", STOCK_CSS_V1);
    let note = add_note(&mut col, "Basic", &["front", "back"]);
    let before = notetype(&col, "Basic");
    let modified = col.modified().unwrap();
    let scm = col.schema_modified().unwrap();
    render_first_card(&mut col, &note);
    col.render_note_preview(&note, 0, RenderOptions::default())
        .unwrap();
    col.render_notetype_preview(&before, &note, 0, RenderOptions::default())
        .unwrap();
    let after = notetype(&col, "Basic");
    assert_eq!(after, before, "css, mtime and usn unchanged");
    assert_eq!(after.config.css, STOCK_CSS_V1);
    assert_eq!(col.modified().unwrap(), modified);
    assert_eq!(col.schema_modified().unwrap(), scm);
}

fn export_all(col: &mut Collection, out: &Path) {
    col.export_apkg(
        out,
        ExportAnkiPackageOptions {
            scope: ExportScope::WholeCollection,
            with_scheduling: false,
            with_deck_configs: false,
            with_media: false,
            legacy: false,
        },
        &JobContext::none(),
    )
    .unwrap();
}

/// A source collection whose Basic has one note, exported after `prepare`.
fn package_from(dir: &TestDir, prepare: impl FnOnce(&Collection)) -> std::path::PathBuf {
    let clock = FixedClock::at_secs(T0);
    let mut src = open(&dir.file("src.anki2"), &clock);
    prepare(&src);
    add_note(&mut src, "Basic", &["front", "back"]);
    let out = dir.file("deck.apkg");
    export_all(&mut src, &out);
    out
}

fn import(col: &mut Collection, pkg: &Path) {
    col.import_apkg(
        pkg,
        ImportAnkiPackageOptions::default(),
        &JobContext::none(),
    )
    .unwrap();
}

/// An empty collection (no stock types, so the package's keep their ids).
fn empty_dst(dir: &TestDir) -> Collection {
    let clock = FixedClock::at_secs(T0 + 1000);
    let mut dst = open(&dir.file("dst.anki2"), &clock);
    dst.remove_all_notetypes_for_test().unwrap();
    dst
}

fn imported_basic_note(col: &Collection) -> crate::notes::Note {
    let nid = col
        .storage
        .db()
        .query_row("SELECT id FROM notes LIMIT 1", [], |r| r.get(0))
        .unwrap();
    col.get_note(crate::ids::NoteId(nid)).unwrap().unwrap()
}

// R5 (with T8's case of the original brief)
#[test]
fn a_v1_package_imported_over_a_same_id_note_type_renders_themed_and_stores_the_merge_result() {
    let dir = TestDir::new();
    let pkg = package_from(&dir, |src| {
        set_css(src, "Basic", STOCK_CSS_V1);
    });
    let mut dst = empty_dst(&dir);
    import(&mut dst, &pkg);
    // Make our same-id copy older and edited, so the import's update replaces it.
    let mut ours = notetype(&dst, "Basic");
    ours.config.css = ".card { color: red; }".into();
    ours.mtime = crate::time::TimestampSecs(1);
    dst.storage.put_notetype(&ours).unwrap();
    import(&mut dst, &pkg);

    let stored = notetype(&dst, "Basic");
    assert_eq!(stored.id, ours.id, "same id: merged, not copied");
    assert_eq!(
        stored.config.css, STOCK_CSS_V1,
        "the merge stored the package's CSS as is"
    );
    let note = imported_basic_note(&dst);
    assert_eq!(render_first_card(&mut dst, &note).css, STOCK_CSS);
}

#[test]
fn an_imported_package_with_edited_css_renders_as_stored() {
    let dir = TestDir::new();
    let edited = format!("{STOCK_CSS_V1}.card {{ color: red; }}\n");
    let pkg = package_from(&dir, |src| {
        set_css(src, "Basic", &edited);
    });
    let mut dst = empty_dst(&dir);
    import(&mut dst, &pkg);
    assert_eq!(notetype(&dst, "Basic").config.css, edited);
    let note = imported_basic_note(&dst);
    assert_eq!(render_first_card(&mut dst, &note).css, edited);
}

// T9
#[test]
fn an_export_carries_the_themed_css_whose_fallbacks_are_the_v1_colours() {
    let dir = TestDir::new();
    let pkg = package_from(&dir, |_| {});
    let mut dst = empty_dst(&dir);
    import(&mut dst, &pkg);
    let css = notetype(&dst, "Basic").config.css;
    assert_eq!(
        css, STOCK_CSS,
        "the package carries the var() CSS unchanged"
    );
    // Where `--jade-card-*` is unset (real Anki), every var() resolves to its fallback, which
    // is exactly the V1 literal: the card looks as before.
    assert_eq!(strip_theme_vars(&css).0, STOCK_CSS_V1);
}
