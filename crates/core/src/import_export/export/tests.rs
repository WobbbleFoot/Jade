//! P08.04 tests: export → import round trips, scopes and package layout. The source data is
//! the real-Anki fixture (`crates/testkit/fixtures/parity/packages/latest.apkg`) imported with P08.03.
//! Real Anki 26.09.4 importing our output is checked by `tools/parity/check_export.py`.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Arc;

use super::*;
use crate::collection::CollectionBuilder;
use crate::import_export::package::test_writer::TestDir;
use crate::import_export::{ImportAnkiPackageOptions, PackageVersion};
use crate::time::FixedClock;

const FIXTURE_CRT: i64 = 1_795_597_200;

fn fixture() -> PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../testkit/fixtures/parity/packages/latest.apkg")
}

fn new_col(dir: &TestDir, name: &str) -> Collection {
    let col = CollectionBuilder::new(dir.file(name))
        .clock(Arc::new(FixedClock::at_secs(FIXTURE_CRT + 6 * 3600)))
        .build()
        .unwrap();
    col.storage
        .db()
        .execute("UPDATE col SET crt = ?1", [FIXTURE_CRT])
        .unwrap();
    col
}

fn source(dir: &TestDir) -> Collection {
    let mut col = new_col(dir, "src.anki2");
    col.import_apkg(
        &fixture(),
        ImportAnkiPackageOptions::default(),
        &JobContext::none(),
    )
    .unwrap();
    col
}

fn options(scope: ExportScope, legacy: bool) -> ExportAnkiPackageOptions {
    ExportAnkiPackageOptions {
        scope,
        with_scheduling: true,
        with_deck_configs: true,
        with_media: true,
        legacy,
    }
}

/// deck, type, queue, due, ivl, factor, reps, lapses, flags, data.
type CardRow = (String, i64, i64, i32, u32, u16, u32, u32, u8, String);

/// A comparable snapshot keyed by GUID (ids may differ between collections).
#[derive(Debug, PartialEq)]
struct Snapshot {
    notes: BTreeMap<String, (String, Vec<String>, Vec<String>)>,
    cards: BTreeMap<(String, u16), CardRow>,
    revlog: Vec<(i64, u8, i32)>,
    decks: Vec<(String, bool)>,
    presets: Vec<String>,
}

fn snapshot(col: &Collection) -> Snapshot {
    let db = col.storage.db();
    let note_ids: Vec<i64> = db
        .prepare("SELECT id FROM notes")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    let mut notes = BTreeMap::new();
    let mut cards = BTreeMap::new();
    let mut guid_of = HashMap::new();
    for id in note_ids {
        let n = col.get_note(NoteId(id)).unwrap().unwrap();
        let nt = col.get_notetype(n.notetype_id).unwrap().unwrap();
        guid_of.insert(n.id, n.guid.clone());
        notes.insert(n.guid.clone(), (nt.name, n.fields, n.tags));
    }
    let mut card_guid = HashMap::new();
    for (nid, guid) in &guid_of {
        for c in col.get_cards_of_note(*nid).unwrap() {
            card_guid.insert(c.id, (guid.clone(), c.template_idx));
            let deck = col.get_deck(c.deck_id).unwrap().unwrap().name;
            cards.insert(
                (guid.clone(), c.template_idx),
                (
                    deck,
                    c.ctype as i64,
                    c.queue as i64,
                    c.due,
                    c.interval,
                    c.ease_factor,
                    c.reps,
                    c.lapses,
                    c.flags,
                    c.data.to_json(),
                ),
            );
        }
    }
    let mut revlog: Vec<(i64, u8, i32)> = db
        .prepare("SELECT id, ease, ivl FROM revlog")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    revlog.sort();
    let mut decks: Vec<(String, bool)> = col
        .get_all_decks()
        .unwrap()
        .into_iter()
        .map(|d| (d.name.clone(), d.is_filtered()))
        .collect();
    decks.sort();
    let mut presets: Vec<String> = col
        .get_deck_configs()
        .unwrap()
        .into_iter()
        .map(|p| p.config.name)
        .collect();
    presets.sort();
    Snapshot {
        notes,
        cards,
        revlog,
        decks,
        presets,
    }
}

fn round_trip(legacy: bool) {
    let dir = TestDir::new();
    let mut src = source(&dir);
    let out = dir.file("out.apkg");
    let n = src
        .export_apkg(
            &out,
            options(ExportScope::WholeCollection, legacy),
            &JobContext::none(),
        )
        .unwrap();
    assert_eq!(n, 5);
    let version = Collection::inspect_package(&out).unwrap();
    assert_eq!(
        version,
        if legacy {
            PackageVersion::Legacy2
        } else {
            PackageVersion::Latest
        }
    );
    // No stock note types in the target, so the comparisons below see the imported note types,
    // not dst's own stock ones (same names; their ids used to collide through the shared test
    // clock, and since APKG-FIELD-ID-MATCH their random field ids differ).
    let mut dst = new_col(&dir, "dst.anki2");
    dst.remove_all_notetypes_for_test().unwrap();
    let log = dst
        .import_apkg(
            &out,
            ImportAnkiPackageOptions::default(),
            &JobContext::none(),
        )
        .unwrap()
        .output;
    assert_eq!(log.new.len(), 5);
    assert_eq!(snapshot(&dst), snapshot(&src));
    assert_eq!(
        std::fs::read(dir.path().join("dst.media/fixture.png")).unwrap(),
        std::fs::read(dir.path().join("src.media/fixture.png")).unwrap()
    );
    // Note types, fields, templates and presets survive exactly: every imported note type (the
    // ones the notes use; dst has no others) against its source, same id and name.
    let dst_nts = dst.get_notetype_names().unwrap();
    assert!(!dst_nts.is_empty());
    for named in dst_nts {
        let b = dst.get_notetype(named.id).unwrap().unwrap();
        let a = src.get_notetype(named.id).unwrap().unwrap();
        assert_eq!(a.name, b.name);
        // Anki records the package's id as `original_id` on import (apkg/import/notes.rs:140).
        assert_eq!(b.config.original_id, Some(a.id), "{}", a.name);
        let mut b_config = b.config.clone();
        b_config.original_id = a.config.original_id;
        assert_eq!(a.config, b_config, "{}", a.name);
        assert_eq!(a.fields, b.fields, "{}", a.name);
        let strip = |nt: &Notetype| -> Vec<_> {
            nt.templates
                .iter()
                .map(|t| (t.name.clone(), t.config.clone()))
                .collect()
        };
        assert_eq!(strip(&a), strip(&b), "{}", a.name);
    }
    let preset = |col: &Collection| {
        col.get_deck_configs()
            .unwrap()
            .into_iter()
            .find(|p| p.config.name == "Fixture Preset")
            .unwrap()
            .config
            .inner
    };
    assert_eq!(preset(&src), preset(&dst));
}

#[test]
fn latest_round_trips() {
    round_trip(false);
}

#[test]
fn legacy_round_trips() {
    round_trip(true);
}

#[test]
fn latest_layout_matches_anki() {
    let dir = TestDir::new();
    let mut src = source(&dir);
    let out = dir.file("out.apkg");
    src.export_apkg(
        &out,
        options(ExportScope::WholeCollection, false),
        &JobContext::none(),
    )
    .unwrap();
    let mut zip = zip::ZipArchive::new(std::fs::File::open(&out).unwrap()).unwrap();
    let names: Vec<String> = zip.file_names().map(|n| n.unwrap().into_owned()).collect();
    for name in [
        "meta",
        "collection.anki21b",
        "collection.anki2",
        "media",
        "0",
    ] {
        assert!(names.iter().any(|n| n == name), "{name} in {names:?}");
    }
    let mut meta = Vec::new();
    std::io::Read::read_to_end(&mut zip.by_name("meta").unwrap(), &mut meta).unwrap();
    assert_eq!(meta, [0x08, 0x03]);
    let col = zip.by_name("collection.anki21b").unwrap();
    assert_eq!(col.compression(), CompressionMethod::Stored);
}

#[test]
fn scopes_select_notes() {
    let dir = TestDir::new();
    let mut src = source(&dir);
    let vocab = src
        .get_deck_by_name("Lang::Japanese Vocab")
        .unwrap()
        .unwrap();
    let out = dir.file("deck.apkg");
    let n = src
        .export_apkg(
            &out,
            options(ExportScope::Deck(vocab.id), false),
            &JobContext::none(),
        )
        .unwrap();
    assert_eq!(n, 2);

    let one = src.note_id_by_guid("guid0001").unwrap().unwrap();
    let out = dir.file("notes.apkg");
    let n = src
        .export_apkg(
            &out,
            options(ExportScope::Notes(vec![one]), false),
            &JobContext::none(),
        )
        .unwrap();
    assert_eq!(n, 1);
    let mut dst = new_col(&dir, "dst.anki2");
    dst.import_apkg(
        &out,
        ImportAnkiPackageOptions::default(),
        &JobContext::none(),
    )
    .unwrap();
    let snap = snapshot(&dst);
    assert_eq!(snap.notes.len(), 1);
    // The card's deck and its parent come along; the Default deck always does.
    assert!(snap.decks.contains(&("Lang".to_owned(), false)));
    assert!(snap.decks.contains(&("Default".to_owned(), false)));
}

#[test]
fn without_scheduling_cards_are_new_and_revlog_is_dropped() {
    let dir = TestDir::new();
    let mut src = source(&dir);
    let out = dir.file("plain.apkg");
    let mut opts = options(ExportScope::WholeCollection, false);
    opts.with_scheduling = false;
    opts.with_deck_configs = false;
    src.export_apkg(&out, opts, &JobContext::none()).unwrap();
    let mut dst = new_col(&dir, "dst.anki2");
    dst.import_apkg(
        &out,
        ImportAnkiPackageOptions::default(),
        &JobContext::none(),
    )
    .unwrap();
    let snap = snapshot(&dst);
    assert!(snap.revlog.is_empty());
    assert!(snap.cards.values().all(|c| c.1 == 0 && c.2 == 0));
    assert!(snap.decks.iter().all(|(_, filtered)| !filtered));
    // The filtered card went home.
    assert_eq!(snap.cards[&("guid0003".to_owned(), 0)].0, "Lang");
    assert_eq!(snap.presets, vec!["Default".to_owned()]);
}

#[test]
fn preset_blob_decodes_to_the_same_options() {
    use super::super::foreign::proto::DeckConfigProto;
    use crate::deckconfig::{DeckConfigInner, LeechAction, NewCardInsertOrder, ReviewCardOrder};
    let preset = DeckConfig {
        id: DeckConfigId(5),
        name: "P".into(),
        mtime: crate::time::TimestampSecs(1),
        usn: crate::ids::Usn(0),
        inner: DeckConfigInner {
            review_order: ReviewCardOrder::RetrievabilityDescending,
            leech_action: LeechAction::TagOnly,
            new_card_insert_order: NewCardInsertOrder::Random,
            ..DeckConfigInner::default()
        },
    };
    let blob = encode::preset_config(&preset, None);
    let back = super::super::foreign::schema18_preset_inner(
        DeckConfigProto::decode(blob.as_slice()).unwrap(),
    );
    assert_eq!(back, preset.inner);
}

/// Writes both formats; with `JADE_EXPORT_DIR` set they are kept there for
/// `tools/parity/check_export.py` (real Anki must import them).
#[test]
fn exports_for_the_anki_cross_check() {
    let dir = TestDir::new();
    let mut src = source(&dir);
    for (legacy, name) in [(false, "jade-latest.apkg"), (true, "jade-legacy.apkg")] {
        let out = dir.file(name);
        src.export_apkg(
            &out,
            options(ExportScope::WholeCollection, legacy),
            &JobContext::none(),
        )
        .unwrap();
        assert!(Collection::inspect_package(&out).is_ok());
        if let Some(keep) = std::env::var_os("JADE_EXPORT_DIR") {
            std::fs::copy(&out, PathBuf::from(keep).join(name)).unwrap();
        }
    }
    // EXPORT-DUMMY-NOTE: a `.colpkg` too, for the script's dummy `collection.anki2` check;
    // EXPORT-REAL-ANKI-COVERAGE: with media, for the script's colpkg contents check.
    let out = dir.file("jade-whole.colpkg");
    src.export_colpkg(&out, true, false, &JobContext::none())
        .unwrap();
    if let Some(keep) = std::env::var_os("JADE_EXPORT_DIR") {
        std::fs::copy(&out, PathBuf::from(keep).join("jade-whole.colpkg")).unwrap();
    }
    // EXPORT-DECK-SIBLING-CARDS: deck-scope exports of "Lang" from a source where a note has a
    // reviewed sibling card outside the tree. `deck-source.apkg` is that source, whole, so the
    // script can make real Anki's own deck export of it.
    let dir = TestDir::new();
    let mut src = deck_source(&dir);
    let lang = src.get_deck_by_name("Lang").unwrap().unwrap().id;
    for (name, scope, with_scheduling) in [
        ("deck-source.apkg", ExportScope::WholeCollection, true),
        ("jade-deck-sched.apkg", ExportScope::Deck(lang), true),
        ("jade-deck-nosched.apkg", ExportScope::Deck(lang), false),
    ] {
        let out = dir.file(name);
        let mut opts = options(scope, false);
        opts.with_scheduling = with_scheduling;
        opts.with_deck_configs = with_scheduling;
        src.export_apkg(&out, opts, &JobContext::none()).unwrap();
        if let Some(keep) = std::env::var_os("JADE_EXPORT_DIR") {
            std::fs::copy(&out, PathBuf::from(keep).join(name)).unwrap();
        }
    }
    // EXPORT-REAL-ANKI-COVERAGE: notes-scope exports of NOTES_SCOPE_GUIDS from the same source.
    let notes = notes_scope_ids(&src);
    for (name, with_scheduling) in [
        ("jade-notes-sched.apkg", true),
        ("jade-notes-nosched.apkg", false),
    ] {
        let out = dir.file(name);
        src.export_apkg(
            &out,
            notes_scope_options(notes.clone(), with_scheduling),
            &JobContext::none(),
        )
        .unwrap();
        if let Some(keep) = std::env::var_os("JADE_EXPORT_DIR") {
            std::fs::copy(&out, PathBuf::from(keep).join(name)).unwrap();
        }
    }
    // EXPORT-MEDIA-GATHER-PARITY: `media-source.apkg` holds the notes and note types; the
    // script puts `media-source-files/` (every file, as the source's media folder) next to
    // them in Anki before Anki's own export. `jade-media.apkg` is Jade's export with media,
    // `jade-nomedia.apkg` the same without (EXPORT-REAL-ANKI-COVERAGE).
    let dir = TestDir::new();
    let mut src = media_source(&dir);
    for name in ["media-source.apkg", "jade-media.apkg", "jade-nomedia.apkg"] {
        let out = dir.file(name);
        let mut opts = options(ExportScope::WholeCollection, false);
        opts.with_media = name != "jade-nomedia.apkg";
        src.export_apkg(&out, opts, &JobContext::none()).unwrap();
        if let Some(keep) = std::env::var_os("JADE_EXPORT_DIR") {
            std::fs::copy(&out, PathBuf::from(keep).join(name)).unwrap();
        }
    }
    if let Some(keep) = std::env::var_os("JADE_EXPORT_DIR") {
        let files = PathBuf::from(keep).join("media-source-files");
        std::fs::create_dir_all(&files).unwrap();
        for (name, data) in media_source_files() {
            std::fs::write(files.join(name), data).unwrap();
        }
    }
}

/// EXPORT-MEDIA-GATHER-PARITY: "Media Plain" (LaTeX as PNG) whose CSS and templates reference
/// underscore files every way the reference's note-type scan knows (rslib text.rs:170-207), a
/// template-only `logo.png` and a missing `_m.js`; "Media Svg" (LaTeX as SVG). One note of each
/// with `[latex]x^2[/latex]` and `[$]y[/$]`, plus a field image on the first.
const MEDIA_PLAIN_CSS: &str = ".card { color: black; }\n@import \"_c.css\";\n\
    @font-face { font-family: f; src: url(_f.woff); }\n.bg { background: url(\"_g.png\"); }";
const MEDIA_PLAIN_FRONT: &str = "{{Front}}<script src=\"_x.js\"></script>\
    <script>var y = \"_y.js\";</script><object data=_z.json></object>[sound:_s.mp3]\
    <img src=\"logo.png\"><script src=\"_m.js\"></script>";

fn media_latex_names() -> Vec<String> {
    let mut names = Vec::new();
    for svg in [false, true] {
        for field in MEDIA_FIELDS {
            names.extend(
                crate::latex::extract_latex(field, svg)
                    .1
                    .into_iter()
                    .map(|l| l.fname),
            );
        }
    }
    names
}

const MEDIA_FIELDS: [&str; 2] = ["[latex]x^2[/latex]", "[$]y[/$] <img src=\"field.png\">"];

/// Every file of the media source's folder, with its bytes (all but the missing `_m.js`).
fn media_source_files() -> Vec<(String, Vec<u8>)> {
    let mut names: Vec<String> = [
        "_c.css",
        "_f.woff",
        "_g.png",
        "_x.js",
        "_y.js",
        "_z.json",
        "_s.mp3",
        "logo.png",
        "field.png",
    ]
    .map(String::from)
    .to_vec();
    names.extend(media_latex_names());
    names
        .into_iter()
        .map(|n| {
            let data = format!("{n} data").into_bytes();
            (n, data)
        })
        .collect()
}

fn media_source(dir: &TestDir) -> Collection {
    let mut col = new_col(dir, "media.anki2");
    let basic = col.get_notetype_by_name("Basic").unwrap().unwrap();
    for (name, svg, guid) in [
        ("Media Plain", false, "guidmed1"),
        ("Media Svg", true, "guidmed2"),
    ] {
        let mut nt = basic.clone();
        nt.id = NotetypeId(0);
        nt.name = name.into();
        nt.config.latex_svg = svg;
        if !svg {
            nt.config.css = MEDIA_PLAIN_CSS.into();
            nt.templates[0].config.q_format = MEDIA_PLAIN_FRONT.into();
        }
        let id = col.add_notetype(nt).unwrap().output;
        let mut note = col.new_note(id).unwrap();
        note.guid = guid.into();
        note.fields = MEDIA_FIELDS.map(String::from).to_vec();
        col.add_note(&mut note, DeckId(1)).unwrap();
    }
    for (name, data) in media_source_files() {
        assert_eq!(col.add_media_file(&name, &data).unwrap(), name);
    }
    col
}

/// The fixture plus a "Basic (and reversed card)" note (GUID `guidsib1`) with card 1 in "Lang"
/// and card 2 in "Other" (outside "Lang"), answered Good once (one revlog row). The fixture's
/// `guid0003` sits in the filtered "Cram" with home "Lang".
fn deck_source(dir: &TestDir) -> Collection {
    use crate::scheduler::answering::CardAnswer;
    let mut col = source(dir);
    let lang = col.get_deck_by_name("Lang").unwrap().unwrap().id;
    let other = col.add_deck("Other").unwrap().output;
    let nt = col
        .get_notetype_by_name("Basic (and reversed card)")
        .unwrap()
        .unwrap()
        .id;
    let mut note = col.new_note(nt).unwrap();
    note.guid = "guidsib1".into();
    note.fields = vec!["sibling front".into(), "sibling back".into()];
    col.add_note(&mut note, lang).unwrap();
    let cards = col.get_cards_of_note(note.id).unwrap();
    assert_eq!(cards.len(), 2);
    let sibling = cards[1].id;
    col.set_deck(&[sibling], other).unwrap();
    let s = col.get_scheduling_states(sibling).unwrap();
    col.answer_card(&CardAnswer {
        card_id: sibling,
        current_state: s.current,
        new_state: s.good,
        rating: crate::scheduler::states::Rating::Good,
        answered_at: col.now_millis(),
        milliseconds_taken: 3_000,
        custom_data: None,
    })
    .unwrap();
    assert_eq!(col.get_revlog_for_card(sibling).unwrap().len(), 1);
    col
}

/// EXPORT-REAL-ANKI-COVERAGE: the notes of the notes-scope export: the note with the reviewed
/// sibling outside "Lang", a reviewed note, and the note whose cards sit in the filtered "Cram".
const NOTES_SCOPE_GUIDS: [&str; 3] = ["guidsib1", "guid0001", "guid0003"];

fn notes_scope_ids(col: &Collection) -> Vec<NoteId> {
    NOTES_SCOPE_GUIDS
        .iter()
        .map(|g| col.note_id_by_guid(g).unwrap().unwrap())
        .collect()
}

fn notes_scope_options(notes: Vec<NoteId>, with_scheduling: bool) -> ExportAnkiPackageOptions {
    let mut opts = options(ExportScope::Notes(notes), false);
    opts.with_scheduling = with_scheduling;
    opts.with_deck_configs = with_scheduling;
    opts
}

fn read_back(path: &std::path::Path) -> crate::import_export::foreign::ImportSet {
    let mut reader = crate::import_export::package::PackageReader::open(path).unwrap();
    crate::import_export::foreign::ImportSet::read_package(&mut reader).unwrap()
}

/// EXPORT-DECK-SIBLING-CARDS: a deck export takes whole notes, with all their cards wherever
/// they sit, those cards' decks and their review history, like Anki (gather.rs:35-70,
/// storage/card/search_cards_of_notes_into_table.sql). Read back with the package reader.
#[test]
fn deck_export_takes_whole_notes_with_all_their_cards() {
    let dir = TestDir::new();
    let mut src = deck_source(&dir);
    let lang = src.get_deck_by_name("Lang").unwrap().unwrap().id;
    let other = src.get_deck_by_name("Other").unwrap().unwrap().id;
    let nid = src.note_id_by_guid("guidsib1").unwrap().unwrap();
    let sibling = src.get_cards_of_note(nid).unwrap()[1].id;
    for with_scheduling in [true, false] {
        let out = dir.file(&format!("lang-{with_scheduling}.apkg"));
        let mut opts = options(ExportScope::Deck(lang), false);
        opts.with_scheduling = with_scheduling;
        src.export_apkg(&out, opts, &JobContext::none()).unwrap();
        let set = read_back(&out);
        let card = set.cards.iter().find(|c| c.id == sibling);
        assert_eq!(card.map(|c| c.deck_id), Some(other), "sibling card");
        assert!(set.decks.iter().any(|d| d.id == other), "deck Other");
        // Card count: exactly the cards of the selected notes.
        let mut want: Vec<CardId> = Vec::new();
        for note in &set.notes {
            want.extend(src.get_cards_of_note(note.id).unwrap().iter().map(|c| c.id));
        }
        want.sort();
        let mut got: Vec<CardId> = set.cards.iter().map(|c| c.id).collect();
        got.sort();
        assert_eq!(got, want);
        assert_eq!(got.len(), 9);
        let sibling_revlog = set.revlog.iter().filter(|r| r.card_id == sibling).count();
        assert_eq!(
            sibling_revlog,
            usize::from(with_scheduling),
            "sibling revlog"
        );
    }
}

/// The with-scheduling deck export, imported here, against real Anki's own deck export of the
/// same source imported into Anki (`export_deck.json`, `tools/parity/check_export.py`). Expected
/// difference EXPORT-DECK-ODID: Jade also takes `guid0003` (cards in filtered "Cram", home "Lang");
/// Anki's Export dialog selects by current deck only (service.rs:118, sqlwriter.rs:540-551).
#[test]
fn deck_export_matches_real_anki_fixture() {
    use serde_json::{Value, json};
    let fixture_path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../testkit/fixtures/parity/packages/export_deck.json");
    let fixture: Value = serde_json::from_slice(&std::fs::read(fixture_path).unwrap()).unwrap();
    let anki = &fixture["anki"]["sched"];
    let dir = TestDir::new();
    let mut src = deck_source(&dir);
    let lang = src.get_deck_by_name("Lang").unwrap().unwrap().id;
    let out = dir.file("lang.apkg");
    src.export_apkg(
        &out,
        options(ExportScope::Deck(lang), false),
        &JobContext::none(),
    )
    .unwrap();
    let mut dst = new_col(&dir, "dst.anki2");
    dst.import_apkg(
        &out,
        ImportAnkiPackageOptions::default(),
        &JobContext::none(),
    )
    .unwrap();
    let odid_only = |guid: &str| guid == "guid0003";
    let sorted = |mut v: Vec<Value>| {
        v.sort_by_key(|x| x.to_string());
        v
    };
    let mut notes = Vec::new();
    let mut cards = Vec::new();
    let mut guid_ord = HashMap::new();
    let note_ids: Vec<i64> = dst
        .storage
        .db()
        .prepare("SELECT id FROM notes")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    for id in note_ids {
        let n = dst.get_note(NoteId(id)).unwrap().unwrap();
        for c in dst.get_cards_of_note(n.id).unwrap() {
            guid_ord.insert(c.id, (n.guid.clone(), c.template_idx));
            if !odid_only(&n.guid) {
                cards.push(json!({
                    "guid": n.guid, "ord": c.template_idx,
                    "deck": dst.get_deck(c.deck_id).unwrap().unwrap().name,
                    "type": c.ctype as i64, "queue": c.queue as i64, "due": c.due,
                    "ivl": c.interval, "reps": c.reps, "lapses": c.lapses, "flags": c.flags,
                }));
            }
        }
        if !odid_only(&n.guid) {
            let mut tags = n.tags.clone();
            tags.sort();
            notes.push(json!({"guid": n.guid, "fields": n.fields, "tags": tags}));
        }
    }
    let decks: Vec<Value> = dst
        .get_all_decks()
        .unwrap()
        .into_iter()
        .filter(|d| d.name != "Cram")
        .map(|d| json!({"name": d.name, "filtered": d.is_filtered()}))
        .collect();
    let revlog: Vec<Value> = dst
        .storage
        .db()
        .prepare("SELECT cid, ease, ivl FROM revlog ORDER BY id")
        .unwrap()
        .query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, i64>(2)?,
            ))
        })
        .unwrap()
        .map(Result::unwrap)
        .filter_map(|(cid, ease, ivl)| {
            let (guid, ord) = guid_ord[&CardId(cid)].clone();
            (!odid_only(&guid)).then(|| json!({"guid": guid, "ord": ord, "ease": ease, "ivl": ivl}))
        })
        .collect();
    let want = |key: &str| sorted(anki[key].as_array().unwrap().clone());
    assert_eq!(sorted(notes), want("notes"));
    assert_eq!(sorted(cards), want("cards"));
    assert_eq!(sorted(decks), want("decks"));
    assert_eq!(sorted(revlog), want("revlog"));
}

/// The media of a package: name -> SHA-1 (hex) of its bytes.
fn package_media(path: &std::path::Path) -> BTreeMap<String, String> {
    use sha1::{Digest, Sha1};
    let mut reader = crate::import_export::package::PackageReader::open(path).unwrap();
    let mut out = BTreeMap::new();
    for entry in reader.media_entries().unwrap() {
        let data = reader.read_media(&entry).unwrap().unwrap();
        out.insert(entry.name, format!("{:x}", Sha1::digest(&data)));
    }
    out
}

fn media_export(dir: &TestDir) -> BTreeMap<String, String> {
    let mut src = media_source(dir);
    let out = dir.file("media.apkg");
    src.export_apkg(
        &out,
        options(ExportScope::WholeCollection, false),
        &JobContext::none(),
    )
    .unwrap();
    package_media(&out)
}

/// EXPORT-MEDIA-GATHER-PARITY: an export carries the fields' LaTeX images (PNG or SVG by note
/// type; rslib gather.rs:211-225) and the note types' underscore files (CSS imports and url(),
/// template strings, src/data values and sound tags; notetype/mod.rs:675-686), only those
/// present; the template-only `logo.png` stays (EXPORT-MEDIA-SUPERSET).
#[test]
fn media_export_carries_latex_images_and_underscore_files() {
    let dir = TestDir::new();
    let media = media_export(&dir);
    let mut want: Vec<String> = [
        "_c.css",
        "_f.woff",
        "_g.png",
        "_s.mp3",
        "_x.js",
        "_y.js",
        "_z.json",
        "field.png",
        "logo.png",
    ]
    .map(String::from)
    .to_vec();
    let latex = media_latex_names();
    assert_eq!(latex.len(), 4);
    assert_eq!(latex.iter().filter(|n| n.ends_with(".svg")).count(), 2);
    want.extend(latex);
    want.sort();
    assert_eq!(media.keys().cloned().collect::<Vec<_>>(), want);
    assert!(!media.contains_key("_m.js"), "missing file stays out");
}

/// Jade's package media against real Anki's own export of the same source
/// (`export_media.json`, `tools/parity/check_export.py`), name + SHA-1; the expected extra is
/// EXPORT-MEDIA-SUPERSET.
#[test]
fn media_export_matches_real_anki_fixture() {
    use serde_json::Value;
    let fixture_path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../testkit/fixtures/parity/packages/export_media.json");
    let fixture: Value = serde_json::from_slice(&std::fs::read(fixture_path).unwrap()).unwrap();
    let extra: Vec<&str> = fixture["expected_extra"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap())
        .collect();
    assert_eq!(extra, ["logo.png"]);
    let anki: BTreeMap<String, String> = fixture["anki"]["package"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| {
            (
                r["name"].as_str().unwrap().to_owned(),
                r["sha1"].as_str().unwrap().to_owned(),
            )
        })
        .collect();
    let dir = TestDir::new();
    let mut jade = media_export(&dir);
    for name in &extra {
        assert!(jade.remove(*name).is_some(), "expected extra {name}");
    }
    assert_eq!(jade, anki);
}

/// The three package kinds Jade writes (EXPORT-DUMMY-NOTE): latest and legacy `.apkg`, `.colpkg`.
fn dummy_packages(dir: &TestDir) -> Vec<(&'static str, PathBuf)> {
    let mut src = source(dir);
    let mut out = Vec::new();
    for (legacy, name) in [(false, "latest.apkg"), (true, "legacy.apkg")] {
        let path = dir.file(name);
        src.export_apkg(
            &path,
            options(ExportScope::WholeCollection, legacy),
            &JobContext::none(),
        )
        .unwrap();
        out.push((name, path));
    }
    let path = dir.file("whole.colpkg");
    src.export_colpkg(&path, false, false, &JobContext::none())
        .unwrap();
    out.push(("whole.colpkg", path));
    out
}

/// The facts of a package's `collection.anki2` that `tools/parity/check_export.py` records for
/// real Anki's own dummy (`export_dummy.json`): zip method, page size, journal mode, `col.ver`,
/// its notes (note type name, fields, tags) and cards (deck, ord, type, queue, due).
fn dummy_facts(package: &std::path::Path, dir: &TestDir) -> serde_json::Value {
    use serde_json::{Value, json};
    let mut zip = zip::ZipArchive::new(std::fs::File::open(package).unwrap()).unwrap();
    let mut entry = zip.by_name("collection.anki2").unwrap();
    let method = match entry.compression() {
        CompressionMethod::Stored => 0,
        CompressionMethod::Deflated => 8,
        _ => -1,
    };
    let mut bytes = Vec::new();
    std::io::Read::read_to_end(&mut entry, &mut bytes).unwrap();
    let path = dir.file("dummy-facts.anki2");
    std::fs::write(&path, bytes).unwrap();
    let db = Connection::open(&path).unwrap();
    let int = |sql: &str| db.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap();
    let (ver, models, decks): (i64, String, String) = db
        .query_row("SELECT ver, models, decks FROM col", [], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })
        .unwrap();
    let models: Value = serde_json::from_str(&models).unwrap();
    let decks: Value = serde_json::from_str(&decks).unwrap();
    let notes: Vec<Value> = db
        .prepare("SELECT mid, flds, tags FROM notes ORDER BY id")
        .unwrap()
        .query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })
        .unwrap()
        .map(Result::unwrap)
        .map(|(mid, flds, tags)| {
            json!({"notetype": models[mid.to_string()]["name"], "fields": crate::notes::split_fields(&flds),
                   "tags": tags})
        })
        .collect();
    let cards: Vec<Value> = db
        .prepare("SELECT did, ord, type, queue, due FROM cards ORDER BY id")
        .unwrap()
        .query_map([], |r| {
            Ok([
                r.get::<_, i64>(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
            ])
        })
        .unwrap()
        .map(Result::unwrap)
        .map(|[did, ord, ctype, queue, due]| {
            json!({"deck": decks[did.to_string()]["name"], "did": did, "ord": ord,
                   "type": ctype, "queue": queue, "due": due})
        })
        .collect();
    let journal: String = db
        .query_row("PRAGMA journal_mode", [], |r| r.get(0))
        .unwrap();
    json!({
        "compress_type": method,
        "page_size": int("PRAGMA page_size"),
        "journal_mode": journal,
        "ver": ver,
        "notes": notes,
        "cards": cards,
    })
}

/// EXPORT-DUMMY-NOTE: every package holds `collection.anki2` like the reference
/// (rslib import_export/package/colpkg/export.rs:173-205, used for `.apkg` too via
/// apkg/export.rs:55): stored, page size 512, schema 11, one note on "Basic" whose first
/// field asks the user to update, and its one new card in the Default deck.
#[test]
fn dummy_collection_holds_the_update_note() {
    let dir = TestDir::new();
    for (name, path) in dummy_packages(&dir) {
        let facts = dummy_facts(&path, &dir);
        assert_eq!(facts["compress_type"], 0, "{name}: collection.anki2 stored");
        assert_eq!(facts["page_size"], 512, "{name}");
        assert_eq!(facts["journal_mode"], "delete", "{name}");
        assert_eq!(facts["ver"], 11, "{name}");
        assert_eq!(
            facts["notes"],
            serde_json::json!([{
                "notetype": "Basic",
                "fields": [
                    "Please update to the latest Anki version, then import the .colpkg/.apkg \
                     file again.",
                    ""
                ],
                "tags": "",
            }]),
            "{name}"
        );
        assert_eq!(
            facts["cards"],
            serde_json::json!([{"deck": "Default", "did": 1, "ord": 0, "type": 0, "queue": 0,
                                "due": 1}]),
            "{name}"
        );
    }
}

/// Jade's dummy against real Anki's own (`export_dummy.json`, written by
/// `tools/parity/check_export.py --dummy-fixture`), per package kind. Ids are time-based on
/// both sides, so the comparison is structural.
#[test]
fn dummy_collection_matches_real_anki_fixture() {
    let fixture_path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../testkit/fixtures/parity/packages/export_dummy.json");
    let fixture: serde_json::Value =
        serde_json::from_slice(&std::fs::read(fixture_path).unwrap()).unwrap();
    let dir = TestDir::new();
    for (name, path) in dummy_packages(&dir) {
        let kind = match name {
            "latest.apkg" => "latest",
            "legacy.apkg" => "legacy",
            _ => "colpkg",
        };
        assert_eq!(dummy_facts(&path, &dir), fixture["anki"][kind], "{name}");
    }
}

/// A fixture of `crates/testkit/fixtures/parity/packages/` (written by `tools/parity/check_export.py`).
fn parity_fixture(name: &str) -> serde_json::Value {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../testkit/fixtures/parity/packages")
        .join(name);
    serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap()
}

/// What `describe()` in `tools/parity/check_export.py` records of a collection: notes, cards,
/// decks and revlog rows by card, each list sorted (the script compares them as sets).
fn describe(col: &Collection) -> serde_json::Value {
    use serde_json::{Value, json};
    let db = col.storage.db();
    let note_ids: Vec<i64> = db
        .prepare("SELECT id FROM notes")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    let (mut notes, mut cards) = (Vec::new(), Vec::new());
    let mut guid_ord = HashMap::new();
    for id in note_ids {
        let n = col.get_note(NoteId(id)).unwrap().unwrap();
        for c in col.get_cards_of_note(n.id).unwrap() {
            guid_ord.insert(c.id, (n.guid.clone(), c.template_idx));
            cards.push(json!({
                "guid": n.guid, "ord": c.template_idx,
                "deck": col.get_deck(c.deck_id).unwrap().unwrap().name,
                "type": c.ctype as i64, "queue": c.queue as i64, "due": c.due,
                "ivl": c.interval, "reps": c.reps, "lapses": c.lapses, "flags": c.flags,
            }));
        }
        let mut tags = n.tags.clone();
        tags.sort();
        notes.push(json!({"guid": n.guid, "fields": n.fields, "tags": tags}));
    }
    let decks: Vec<Value> = col
        .get_all_decks()
        .unwrap()
        .into_iter()
        .map(|d| json!({"name": d.name, "filtered": d.is_filtered()}))
        .collect();
    let revlog: Vec<Value> = db
        .prepare("SELECT cid, ease, ivl FROM revlog ORDER BY id")
        .unwrap()
        .query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, i64>(2)?,
            ))
        })
        .unwrap()
        .map(Result::unwrap)
        .map(|(cid, ease, ivl)| {
            let (guid, ord) = guid_ord[&CardId(cid)].clone();
            json!({"guid": guid, "ord": ord, "ease": ease, "ivl": ivl})
        })
        .collect();
    let sorted = |mut v: Vec<Value>| {
        v.sort_by_key(|x| x.to_string());
        Value::from(v)
    };
    json!({"notes": sorted(notes), "cards": sorted(cards), "decks": sorted(decks),
           "revlog": sorted(revlog)})
}

/// `describe` of a fresh collection that imported `package`.
fn import_and_describe(
    dir: &TestDir,
    package: &std::path::Path,
    with_scheduling: bool,
) -> serde_json::Value {
    let mut dst = new_col(dir, "dst.anki2");
    let opts = ImportAnkiPackageOptions {
        with_scheduling,
        with_deck_configs: with_scheduling,
        ..ImportAnkiPackageOptions::default()
    };
    dst.import_apkg(package, opts, &JobContext::none()).unwrap();
    describe(&dst)
}

/// The fixture side of a `describe`, each list sorted like [`describe`].
fn sorted_describe(v: &serde_json::Value) -> serde_json::Value {
    let mut out = serde_json::Map::new();
    for key in ["notes", "cards", "decks", "revlog"] {
        let mut items = v[key].as_array().unwrap().clone();
        items.sort_by_key(|x| x.to_string());
        out.insert(key.into(), items.into());
    }
    out.into()
}

fn zip_method(method: CompressionMethod) -> i64 {
    match method {
        CompressionMethod::Stored => 0,
        CompressionMethod::Deflated => 8,
        _ => -1,
    }
}

/// EXPORT-REAL-ANKI-COVERAGE: Jade's export WITHOUT media of the media source against real
/// Anki's own (`export_nomedia.json`, `tools/parity/check_export.py --nomedia-fixture`): the zip
/// entries and their methods in order, an empty media map, and what a fresh collection that
/// imports it holds (notes, cards, decks, revlog, no media files).
#[test]
fn nomedia_export_matches_real_anki_fixture() {
    use serde_json::{Value, json};
    let fixture = parity_fixture("export_nomedia.json");
    let anki = &fixture["anki"];
    let dir = TestDir::new();
    let mut src = media_source(&dir);
    let out = dir.file("nomedia.apkg");
    let mut opts = options(ExportScope::WholeCollection, false);
    opts.with_media = false;
    src.export_apkg(&out, opts, &JobContext::none()).unwrap();

    let mut zip = zip::ZipArchive::new(std::fs::File::open(&out).unwrap()).unwrap();
    let entries: Vec<Value> = (0..zip.len())
        .map(|i| {
            let e = zip.by_index(i).unwrap();
            json!({"name": e.name().unwrap(), "compress_type": zip_method(e.compression())})
        })
        .collect();
    assert_eq!(Value::from(entries), anki["entries"]);
    let mut reader = crate::import_export::package::PackageReader::open(&out).unwrap();
    let media: Vec<String> = reader
        .media_entries()
        .unwrap()
        .into_iter()
        .map(|e| e.name)
        .collect();
    assert_eq!(json!(media), anki["media"]);

    assert_eq!(
        import_and_describe(&dir, &out, true),
        sorted_describe(&anki["imported"])
    );
    let files: Vec<String> = std::fs::read_dir(dir.path().join("dst.media"))
        .map(|rd| {
            rd.map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default();
    assert_eq!(json!(files), anki["imported_media"]);
}

/// EXPORT-REAL-ANKI-COVERAGE: the notes-scope export (NOTES_SCOPE_GUIDS), with and without
/// scheduling, imported here, against real Anki's own NoteIdsLimit export of the same notes
/// imported into Anki (`export_notes.json`). Without scheduling two known gaps of
/// EXPORT-NO-SCHED-RESET apply (docs/OPEN_QUESTIONS.md): card dues (Anki keeps a new card's
/// position, gather.rs:170-182) are not compared, and a card in the filtered "Cram" stays there
/// in Anki, which turns "Cram" into a normal deck (gather.rs:132-137, :170-182), where Jade sends
/// it home to "Lang".
#[test]
fn notes_export_matches_real_anki_fixture() {
    use serde_json::Value;
    let fixture = parity_fixture("export_notes.json");
    assert_eq!(fixture["guids"], serde_json::json!(NOTES_SCOPE_GUIDS));
    for (mode, with_scheduling) in [("sched", true), ("nosched", false)] {
        let dir = TestDir::new();
        let mut src = deck_source(&dir);
        let notes = notes_scope_ids(&src);
        let out = dir.file("notes.apkg");
        src.export_apkg(
            &out,
            notes_scope_options(notes, with_scheduling),
            &JobContext::none(),
        )
        .unwrap();
        let mut jade = import_and_describe(&dir, &out, with_scheduling);
        let mut anki = fixture["anki"][mode].clone();
        if !with_scheduling {
            let drop_due = |v: &mut Value| {
                for c in v["cards"].as_array_mut().unwrap() {
                    c.as_object_mut().unwrap().remove("due");
                }
            };
            drop_due(&mut jade);
            drop_due(&mut anki);
            for c in anki["cards"].as_array_mut().unwrap() {
                if c["deck"] == "Cram" {
                    c["deck"] = "Lang".into();
                }
            }
            let decks = anki["decks"].as_array_mut().unwrap();
            let before = decks.len();
            decks.retain(|d| d["name"] != "Cram" || d["filtered"] == true);
            assert_eq!(before - decks.len(), 1, "{mode}: Anki's normal Cram");
        }
        assert_eq!(jade, sorted_describe(&anki), "{mode}");
    }
}

/// The raw rows `tools/parity/check_export.py` reads of a collection (its RAW_QUERIES, same
/// SQL). Field and template configs only for note types notes use: a fresh collection's stock
/// note types get random field/template ids each run.
const COLPKG_RAW_QUERIES: [(&str, &str); 12] = [
    ("col", "select crt, ver, usn, ls from col"),
    (
        "notes",
        "select id, guid, mid, mod, usn, tags, flds, cast(sfld as text), csum, flags, data \
         from notes order by id",
    ),
    (
        "cards",
        "select id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, lapses, left, \
         odue, odid, flags, data from cards order by id",
    ),
    (
        "revlog",
        "select id, cid, usn, ease, ivl, lastIvl, factor, time, type from revlog order by id",
    ),
    (
        "decks",
        "select id, name, mtime_secs, usn, hex(common), hex(kind) from decks order by id",
    ),
    (
        "deck_config",
        "select id, name, mtime_secs, usn, hex(config) from deck_config order by id",
    ),
    (
        "notetypes",
        "select id, name, mtime_secs, usn, hex(config) from notetypes order by id",
    ),
    (
        "fields",
        "select ntid, ord, name, case when ntid in (select mid from notes) then hex(config) end \
         from fields order by ntid, ord",
    ),
    (
        "templates",
        "select ntid, ord, name, mtime_secs, usn, case when ntid in (select mid from notes) then \
         hex(config) end from templates order by ntid, ord",
    ),
    (
        "tags",
        "select tag, usn, collapsed, hex(config) from tags order by tag collate binary",
    ),
    (
        "config",
        "select key, usn, mtime_secs, cast(val as text) from config order by key collate binary",
    ),
    (
        "graves",
        "select oid, type, usn from graves order by oid, type",
    ),
];

/// The raw rows of a `.colpkg`'s `collection.anki21b`, read straight from the package.
fn colpkg_raw(package: &std::path::Path, dir: &TestDir) -> serde_json::Value {
    use rusqlite::types::ValueRef;
    use serde_json::{Value, json};
    let mut zip = zip::ZipArchive::new(std::fs::File::open(package).unwrap()).unwrap();
    let mut bytes = Vec::new();
    std::io::Read::read_to_end(&mut zip.by_name("collection.anki21b").unwrap(), &mut bytes)
        .unwrap();
    let path = dir.file("colpkg-raw.anki2");
    std::fs::write(&path, zstd::decode_all(bytes.as_slice()).unwrap()).unwrap();
    let db = Connection::open(&path).unwrap();
    db.create_collation("unicase", |a: &str, b: &str| {
        a.to_lowercase().cmp(&b.to_lowercase())
    })
    .unwrap();
    let mut out = serde_json::Map::new();
    for (table, sql) in COLPKG_RAW_QUERIES {
        let mut stmt = db.prepare(sql).unwrap();
        let width = stmt.column_count();
        let rows: Vec<Value> = stmt
            .query_map([], |r| {
                Ok((0..width)
                    .map(|i| match r.get_ref(i).unwrap() {
                        ValueRef::Null => Value::Null,
                        ValueRef::Integer(n) => json!(n),
                        ValueRef::Real(f) => json!(f),
                        ValueRef::Text(t) => json!(String::from_utf8_lossy(t)),
                        ValueRef::Blob(_) => panic!("{table}: blob column"),
                    })
                    .collect::<Vec<_>>())
            })
            .unwrap()
            .map(|r| Value::from(r.unwrap()))
            .collect();
        out.insert(table.into(), rows.into());
    }
    out.into()
}

/// EXPORT-REAL-ANKI-COVERAGE: Jade's `.colpkg` (with media) holds exactly what real Anki held
/// after importing it through its backend (`import_collection_package`, the call aqt makes;
/// `export_colpkg.json`, `tools/parity/check_export.py --colpkg-fixture`): every row of notes,
/// cards, the full revlog, decks incl. the filtered one, deck configs, note types with their
/// fields and templates, tags, collection config and graves, and the media files. (Anki's
/// import stamps col.mod/scm, colpkg/import.rs:63-69, so those two are left out.)
#[test]
fn colpkg_matches_real_anki_fixture() {
    let fixture = parity_fixture("export_colpkg.json");
    let anki = &fixture["anki"];
    let dir = TestDir::new();
    let mut src = source(&dir);
    let out = dir.file("whole.colpkg");
    src.export_colpkg(&out, true, false, &JobContext::none())
        .unwrap();
    let raw = colpkg_raw(&out, &dir);
    for (table, _) in COLPKG_RAW_QUERIES {
        assert_eq!(raw[table], anki["raw"][table], "{table}");
    }
    let media: Vec<serde_json::Value> = package_media(&out)
        .into_iter()
        .map(|(name, sha1)| serde_json::json!({"name": name, "sha1": sha1}))
        .collect();
    assert_eq!(serde_json::Value::from(media), anki["media"]);
}
