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
    // EXPORT-NO-SCHED-RESET: like Anki, the filtered card stays in its deck (reset_cards keeps
    // did, rslib import_export/gather.rs:170-182), which travels as a normal deck
    // (reset_decks, gather.rs:132-137).
    assert_eq!(snap.cards[&("guid0003".to_owned(), 0)].0, "Cram");
    assert!(snap.decks.contains(&("Cram".to_owned(), false)));
    assert_eq!(snap.presets, vec!["Default".to_owned()]);
}

/// REPOSITION-WRAP lock-in (rslib scheduler/new.rs:50): a new card at due −5 (position
/// 4294967291 wrapped) keeps −5 through the exporter's reset.
#[test]
fn reset_card_keeps_a_wrapped_new_position() {
    let mut card = Card {
        ctype: CardType::New,
        queue: CardQueue::New,
        due: -5,
        ..Card::default()
    };
    assert!(!reset_card(&mut card, 7));
    assert_eq!(card.due, -5);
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

/// A search typed with local digits stays stored as typed, but Anki reads ASCII digits only, so
/// it leaves in Anki's form (A-I18N-DIGITS). Anything else leaves byte for byte.
#[test]
fn searches_with_local_digits_are_exported_in_western_digits() {
    use super::super::foreign::proto::{DeckConfigProto, DeckKindContainerProto, DeckKindProto};
    use crate::decks::{DeckKind, FilteredSearchOrder, FilteredSearchTerm};
    let dir = TestDir::new();
    let mut col = new_col(&dir, "digits");
    add_basic(&mut col, "a", DeckId(1), &[]);
    let mut update = col.get_or_create_filtered_deck(DeckId(0)).unwrap();
    update.config.search_terms = vec![FilteredSearchTerm {
        search: "prop:reps>=٠".into(),
        limit: 10,
        order: FilteredSearchOrder::Due,
    }];
    let id = col.add_or_update_filtered_deck(update).unwrap().output;
    let mut deck = col.get_deck(id).unwrap().unwrap();
    for (typed, exported) in [
        ("prop:reps>=٠", "prop:reps>=0"),
        ("rated:٧", "rated:7"),
        ("prop:ivl>=১০ rated:۳:۲", "prop:ivl>=10 rated:3:2"),
        ("prop:ease>2٫5", "prop:ease>2.5"),
        // No local digit: not even the spacing and the quotes change.
        (
            "  rated:7   \"deck:Default\" ",
            "  rated:7   \"deck:Default\" ",
        ),
        ("deck:Ünï  or is:new", "deck:Ünï  or is:new"),
    ] {
        let DeckKind::Filtered(config) = &mut deck.kind else {
            panic!("filtered")
        };
        if typed == "prop:reps>=٠" {
            assert_eq!(config.search_terms[0].search, typed, "stored as typed");
        }
        config.search_terms[0].search = typed.into();
        let blob = DeckKindContainerProto::decode(encode::deck_kind(&deck).as_slice()).unwrap();
        let Some(DeckKindProto::Filtered(f)) = blob.kind else {
            panic!("filtered")
        };
        assert_eq!(f.search_terms[0].search, exported);
        assert_eq!(encode::deck_json(&deck, None)["terms"][0][0], exported);
    }

    let mut preset = DeckConfig {
        id: DeckConfigId(5),
        name: "P".into(),
        mtime: crate::time::TimestampSecs(1),
        usn: crate::ids::Usn(0),
        inner: Default::default(),
    };
    for (typed, exported) in [
        ("added:٣٠", "added:30"),
        ("added:30  is:new", "added:30  is:new"),
        // Never checked when it is saved, so it may not parse: it leaves as it is.
        ("rated:٧ (", "rated:٧ ("),
    ] {
        preset.inner.param_search = typed.into();
        let blob = encode::preset_config(&preset, None);
        let config = DeckConfigProto::decode(blob.as_slice()).unwrap();
        assert_eq!(config.param_search, exported);
        assert_eq!(encode::preset_json(&preset, None)["weightSearch"], exported);
    }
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
    // EXPORT-NO-SCHED-RESET: `nosched-source.apkg` is the nosched source, whole with
    // scheduling, for real Anki's own exports; `jade-nosched-{whole,deck}.apkg` are Jade's
    // no-scheduling exports of it (deck "Lang"), deck configs on; EXPORT-GATHER-SMALLS:
    // `jade-sched-{whole,deck}.apkg` the same with scheduling.
    let nosched_dir = TestDir::new();
    let mut nosched = nosched_source(&nosched_dir);
    let lang = nosched.get_deck_by_name("Lang").unwrap().unwrap().id;
    for (name, scope, with_scheduling) in [
        ("nosched-source.apkg", ExportScope::WholeCollection, true),
        (
            "jade-nosched-whole.apkg",
            ExportScope::WholeCollection,
            false,
        ),
        ("jade-nosched-deck.apkg", ExportScope::Deck(lang), false),
        ("jade-sched-whole.apkg", ExportScope::WholeCollection, true),
        ("jade-sched-deck.apkg", ExportScope::Deck(lang), true),
    ] {
        let out = nosched_dir.file(name);
        let mut opts = options(scope, false);
        opts.with_scheduling = with_scheduling;
        nosched
            .export_apkg(&out, opts, &JobContext::none())
            .unwrap();
        if let Some(keep) = std::env::var_os("JADE_EXPORT_DIR") {
            std::fs::copy(&out, PathBuf::from(keep).join(name)).unwrap();
        }
    }
    // BACKUP-CARDLESS-NOTES: `cardless-source.apkg` is the cardless source, whole with
    // scheduling, for real Anki's own exports; `jade-cardless-*` are Jade's of the same scopes.
    let cardless_dir = TestDir::new();
    let mut cardless = super::cardless_tests::cardless_source(&cardless_dir);
    let orphan = super::cardless_tests::orphan_id(&cardless);
    for (name, scope, with_scheduling) in [
        ("cardless-source.apkg", ExportScope::WholeCollection, true),
        (
            "jade-cardless-whole-sched.apkg",
            ExportScope::WholeCollection,
            true,
        ),
        (
            "jade-cardless-whole-nosched.apkg",
            ExportScope::WholeCollection,
            false,
        ),
        (
            "jade-cardless-notes.apkg",
            ExportScope::Notes(vec![orphan]),
            true,
        ),
    ] {
        let out = cardless_dir.file(name);
        let opts = super::cardless_tests::cardless_options(scope, with_scheduling);
        cardless
            .export_apkg(&out, opts, &JobContext::none())
            .unwrap();
        if let Some(keep) = std::env::var_os("JADE_EXPORT_DIR") {
            std::fs::copy(&out, PathBuf::from(keep).join(name)).unwrap();
        }
    }
    let out = cardless_dir.file("jade-cardless.colpkg");
    cardless
        .export_colpkg(&out, false, false, &JobContext::none())
        .unwrap();
    if let Some(keep) = std::env::var_os("JADE_EXPORT_DIR") {
        std::fs::copy(&out, PathBuf::from(keep).join("jade-cardless.colpkg")).unwrap();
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
    crate::import_export::foreign::ImportSet::read_package(
        &mut reader,
        &crate::progress::JobContext::none(),
    )
    .unwrap()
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
/// its notes (note type name, fields, tags) and cards (deck, ord, type, queue, due), and the
/// Default deck's collapsed flags (EXPORT-DUMMY-DEFAULT-COLLAPSED).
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
        "default_deck": {"collapsed": decks["1"]["collapsed"],
                         "browserCollapsed": decks["1"]["browserCollapsed"]},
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
/// imported into Anki (`export_notes.json`). Without scheduling a card in the filtered "Cram"
/// stays there, and "Cram" becomes a normal deck, on both sides (EXPORT-NO-SCHED-RESET;
/// gather.rs:132-137, :170-182). Card dues are not compared without scheduling: Jade's own
/// import numbers new cards by note (the package's positions are checked raw against real
/// Anki by `nosched_export_matches_real_anki_fixture` and `check_export.py`).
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
            let normal_cram = serde_json::json!({"name": "Cram", "filtered": false});
            assert!(
                anki["decks"].as_array().unwrap().contains(&normal_cram),
                "{mode}"
            );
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

/// EXPORT-NO-SCHED-RESET: the source's next new-card position (`nextPos`);
/// `tools/parity/check_export.py` sets the same in Anki before its own exports.
const NOSCHED_NEXT_POS: u32 = 7;

/// Adds a Basic note `guid` (tags `tags`) to `deck`; returns its card.
fn add_basic(col: &mut Collection, guid: &str, deck: DeckId, tags: &[&str]) -> CardId {
    let basic = col.get_notetype_by_name("Basic").unwrap().unwrap().id;
    let mut note = col.new_note(basic).unwrap();
    note.guid = guid.into();
    note.fields = vec![guid.into(), "b".into()];
    note.tags = tags.iter().map(|t| (*t).to_owned()).collect();
    col.add_note(&mut note, deck).unwrap();
    col.get_cards_of_note(note.id).unwrap()[0].id
}

/// Sets raw card columns (`assignments` is the SQL `SET` list).
fn set_card(col: &Collection, card: CardId, assignments: &str) {
    let sql = format!("UPDATE cards SET {assignments} WHERE id = ?1");
    col.storage.db().execute(&sql, [card.0]).unwrap();
}

/// EXPORT-NO-SCHED-RESET: "Lang" (description, limits, today counts, collapsed, preset "Mine"
/// with FSRS params), "Lang::Sub" (preset "Mine" too, EXPORT-GATHER-SMALLS: so a with-scheduling
/// deck export that takes it as ns02's home, EXPORT-DECK-ODID, still uses no preset 1), an empty
/// "Empty", and the filtered "Cram" pulling the one "Lang::Sub" card. Preset 1 has 77 new cards a day and no exported deck but Default uses it;
/// the Default deck has a description, a review limit and today counts. Cards, one Basic note
/// each, in card-id order:
/// - ns01 (Lang): review, flags 3, left 1002, data s/d/dr/decay/lrt/cd, tags marked/leech in
///   other cases plus "leech::child" and "keep";
/// - ns02 (Cram, home Lang::Sub): new at position 21;
/// - ns03 (Lang): new at position 42; ns04 (Default): new at position 4;
/// - ns05 (Lang): review remembering position 7 (= nextPos);
/// - ns06 (Lang): review without a position, left 3, data s/d.
fn nosched_source(dir: &TestDir) -> Collection {
    use crate::decks::{DayLimit, FilteredSearchOrder, FilteredSearchTerm};
    let mut col = new_col(dir, "nosched.anki2");
    let mine = col
        .add_deck_config(
            "Mine",
            Some(crate::deckconfig::DeckConfigInner {
                fsrs_params_6: vec![0.5; 21],
                ..Default::default()
            }),
        )
        .unwrap()
        .output;
    let mut preset1 = col.get_deck_config(DeckConfigId(1)).unwrap().unwrap();
    preset1.inner.new_per_day = 77;
    col.update_deck_config(preset1).unwrap();
    let mut default = col.get_deck(DeckId(1)).unwrap().unwrap();
    default.common.new_studied = 2;
    if let DeckKind::Normal(n) = &mut default.kind {
        n.description = "source default".into();
        n.review_limit = Some(8);
    }
    col.update_deck(default).unwrap();
    let lang = col.add_deck("Lang").unwrap().output;
    let sub = col.add_deck("Lang::Sub").unwrap().output;
    col.add_deck("Empty").unwrap();
    let mut deck = col.get_deck(lang).unwrap().unwrap();
    deck.common = crate::decks::DeckCommon {
        study_collapsed: true,
        browser_collapsed: true,
        last_day_studied: 0,
        new_studied: 3,
        review_studied: 4,
        learning_studied: 0,
        milliseconds_studied: 0,
    };
    deck.kind = DeckKind::Normal(crate::decks::NormalDeck {
        config_id: mine,
        extend_new: 5,
        description: "my desc".into(),
        review_limit: Some(9),
        new_limit_today: Some(DayLimit { limit: 2, today: 0 }),
        ..Default::default()
    });
    col.update_deck(deck).unwrap();
    let mut deck = col.get_deck(sub).unwrap().unwrap();
    if let DeckKind::Normal(n) = &mut deck.kind {
        n.config_id = mine;
    }
    col.update_deck(deck).unwrap();
    let c1 = add_basic(
        &mut col,
        "ns01",
        lang,
        &["keep", "LEECH", "leech::child", "Marked"],
    );
    let c2 = add_basic(&mut col, "ns02", sub, &[]);
    let c3 = add_basic(&mut col, "ns03", lang, &[]);
    let c4 = add_basic(&mut col, "ns04", DeckId(1), &[]);
    let c5 = add_basic(&mut col, "ns05", lang, &[]);
    let c6 = add_basic(&mut col, "ns06", lang, &[]);
    set_card(
        &col,
        c1,
        "type = 2, queue = 2, ivl = 10, due = 5, factor = 2500, reps = 7, lapses = 2, flags = 3, \
         left = 1002, data = '{\"s\":4.5,\"d\":6.25,\"dr\":0.75,\"decay\":0.25,\"lrt\":1795000000,\
         \"cd\":\"{\\\"x\\\":1}\"}'",
    );
    set_card(&col, c2, "due = 21");
    set_card(&col, c3, "due = 42");
    set_card(&col, c4, "due = 4");
    set_card(
        &col,
        c5,
        "type = 2, queue = 2, ivl = 3, due = 1, factor = 2500, reps = 1, data = '{\"pos\":7}'",
    );
    set_card(
        &col,
        c6,
        "type = 2, queue = 2, ivl = 3, due = 1, factor = 2500, reps = 1, left = 3, \
         data = '{\"s\":2.5,\"d\":5.5}'",
    );
    col.set_config(
        crate::config::ConfigKey::NextNewCardPosition,
        &NOSCHED_NEXT_POS,
    )
    .unwrap();
    let mut cram = col.get_or_create_filtered_deck(DeckId(0)).unwrap();
    cram.name = "Cram".into();
    cram.config.search_terms = vec![FilteredSearchTerm {
        search: "deck:\"Lang::Sub\"".into(),
        limit: 100,
        order: FilteredSearchOrder::Due,
    }];
    let cram = col.add_or_update_filtered_deck(cram).unwrap().output;
    let pulled = col.get_card(c2).unwrap().unwrap();
    assert_eq!((pulled.deck_id, pulled.original_deck_id), (cram, sub));
    assert_eq!(pulled.original_due, 21);
    col
}

/// A package's `collection.anki21b` as a database (zstd, schema 18).
pub(super) fn package_db(package: &std::path::Path, dir: &TestDir) -> Connection {
    let mut zip = zip::ZipArchive::new(std::fs::File::open(package).unwrap()).unwrap();
    let mut bytes = Vec::new();
    std::io::Read::read_to_end(&mut zip.by_name("collection.anki21b").unwrap(), &mut bytes)
        .unwrap();
    let name = package.file_name().unwrap().to_string_lossy();
    let path = dir.file(&format!("{name}.raw.anki2"));
    std::fs::write(&path, zstd::decode_all(bytes.as_slice()).unwrap()).unwrap();
    Connection::open(&path).unwrap()
}

/// EXPORT-NO-SCHED-RESET: what `nosched_view()` in `tools/parity/check_export.py` reads RAW of a
/// package (no import): cards by (guid, ord) with deck name, odid set, type, queue, due, ivl,
/// factor, reps, lapses, left, odue, flags and data JSON; notes' tags; decks by name with kind,
/// preset name, description, limits and decoded common; presets by name with mtime and
/// `preset_view` of their config (no usn, like the other rows). Each list sorted like `describe`.
fn nosched_raw(package: &std::path::Path, dir: &TestDir) -> serde_json::Value {
    use super::super::foreign::proto::{
        DeckCommonProto, DeckConfigProto, DeckKindContainerProto, DeckKindProto,
    };
    use serde_json::{Value, json};
    let db = package_db(package, dir);
    let rows = |sql: &str| -> Vec<Vec<rusqlite::types::Value>> {
        let mut stmt = db.prepare(sql).unwrap();
        let width = stmt.column_count();
        stmt.query_map([], |r| (0..width).map(|i| r.get(i)).collect())
            .unwrap()
            .map(Result::unwrap)
            .collect()
    };
    use rusqlite::types::Value as Sql;
    let int = |v: &Sql| match v {
        Sql::Integer(n) => *n,
        other => panic!("not an integer: {other:?}"),
    };
    let text = |v: &Sql| match v {
        Sql::Text(t) => t.clone(),
        other => panic!("not text: {other:?}"),
    };
    let blob = |v: &Sql| match v {
        Sql::Blob(b) => b.clone(),
        Sql::Text(t) => t.clone().into_bytes(),
        _ => Vec::new(),
    };
    let mut presets = Vec::new();
    let mut preset_names = HashMap::new();
    for r in rows("SELECT id, name, mtime_secs, config FROM deck_config") {
        let config = DeckConfigProto::decode(blob(&r[3]).as_slice()).unwrap();
        preset_names.insert(int(&r[0]), text(&r[1]));
        presets.push(
            json!({"name": text(&r[1]), "mtime": int(&r[2]), "config": preset_view(&config)}),
        );
    }
    let mut decks = Vec::new();
    let mut deck_names = HashMap::new();
    for r in rows("SELECT id, name, common, kind FROM decks") {
        let name = text(&r[1]).replace('\x1f', "::");
        deck_names.insert(int(&r[0]), name.clone());
        let c = DeckCommonProto::decode(blob(&r[2]).as_slice()).unwrap();
        let common = json!({
            "study_collapsed": c.study_collapsed, "browser_collapsed": c.browser_collapsed,
            "last_day_studied": c.last_day_studied, "new_studied": c.new_studied,
            "review_studied": c.review_studied, "learning_studied": c.learning_studied,
            "milliseconds_studied": c.milliseconds_studied,
        });
        let kind = DeckKindContainerProto::decode(blob(&r[3]).as_slice()).unwrap();
        let day = |d: Option<super::super::foreign::proto::DayLimitProto>| {
            d.map(|d| json!([d.limit, d.today]))
        };
        decks.push(match kind.kind {
            Some(DeckKindProto::Normal(n)) => json!({
                "name": name, "kind": "normal",
                "preset": preset_names.get(&n.config_id),
                "description": n.description, "markdown": n.markdown_description,
                "limits": {"extend_new": n.extend_new, "extend_review": n.extend_review,
                    "review_limit": n.review_limit, "new_limit": n.new_limit,
                    "review_limit_today": day(n.review_limit_today),
                    "new_limit_today": day(n.new_limit_today)},
                "common": common,
            }),
            _ => json!({"name": name, "kind": "filtered", "preset": null, "description": "",
                "markdown": false, "limits": null, "common": common}),
        });
    }
    let mut notes = Vec::new();
    let mut guids = HashMap::new();
    for r in rows("SELECT id, guid, tags FROM notes") {
        guids.insert(int(&r[0]), text(&r[1]));
        let mut tags: Vec<String> = text(&r[2]).split_whitespace().map(String::from).collect();
        tags.sort();
        notes.push(json!({"guid": text(&r[1]), "tags": tags}));
    }
    let mut cards = Vec::new();
    for r in rows(
        "SELECT nid, ord, did, odid, type, queue, due, ivl, factor, reps, lapses, left, odue, \
         flags, data FROM cards",
    ) {
        let data = text(&r[14]);
        let data: Value = if data.is_empty() {
            json!({})
        } else {
            serde_json::from_str(&data).unwrap()
        };
        cards.push(json!({
            "guid": guids[&int(&r[0])], "ord": int(&r[1]), "deck": deck_names[&int(&r[2])],
            "odid": int(&r[3]) != 0, "type": int(&r[4]), "queue": int(&r[5]), "due": int(&r[6]),
            "ivl": int(&r[7]), "factor": int(&r[8]), "reps": int(&r[9]), "lapses": int(&r[10]),
            "left": int(&r[11]), "odue": int(&r[12]), "flags": int(&r[13]), "data": data,
        }));
    }
    let sorted = |mut v: Vec<Value>| {
        v.sort_by_key(|x| x.to_string());
        Value::from(v)
    };
    json!({"cards": sorted(cards), "notes": sorted(notes), "decks": sorted(decks),
           "presets": sorted(presets)})
}

/// A preset config as `nosched_view()` decodes it: the fields set (not at their proto default),
/// by proto name; floats widened to f64 like Python's; `other` as hex.
fn preset_view(c: &super::super::foreign::proto::DeckConfigProto) -> serde_json::Value {
    fn is_default<T: Default + PartialEq>(v: &T) -> bool {
        *v == T::default()
    }
    let mut out = serde_json::Map::new();
    macro_rules! put {
        ($($field:ident),*) => {$(
            if !is_default(&c.$field) {
                out.insert(stringify!($field).into(), serde_json::json!(c.$field));
            }
        )*};
    }
    put!(
        learn_steps,
        relearn_steps,
        fsrs_params_4,
        easy_days_percentages,
        fsrs_params_5,
        fsrs_params_6,
        new_per_day,
        reviews_per_day,
        initial_ease,
        easy_multiplier,
        hard_multiplier,
        lapse_multiplier,
        interval_multiplier,
        maximum_review_interval,
        minimum_lapse_interval,
        graduating_interval_good,
        graduating_interval_easy,
        new_card_insert_order,
        leech_action,
        leech_threshold,
        disable_autoplay,
        cap_answer_time_to_secs,
        show_timer,
        skip_question_when_replaying_answer,
        bury_new,
        bury_reviews,
        bury_interday_learning,
        new_mix,
        interday_learning_mix,
        new_card_sort_order,
        review_order,
        new_card_gather_priority,
        new_per_day_minimum,
        question_action,
        desired_retention,
        stop_timer_on_answer,
        historical_retention,
        seconds_to_show_question,
        seconds_to_show_answer,
        answer_action,
        wait_for_audio,
        param_search,
        ignore_revlogs_before_date
    );
    if !c.other.is_empty() {
        let hex: String = c.other.iter().map(|b| format!("{b:02x}")).collect();
        out.insert("other".into(), hex.into());
    }
    out.into()
}

/// The no-scheduling export of the nosched source (deck configs on), whole or deck "Lang",
/// read raw; plus the source.
fn nosched_export(deck_scope: bool) -> (TestDir, Collection, serde_json::Value) {
    let dir = TestDir::new();
    let mut src = nosched_source(&dir);
    let scope = if deck_scope {
        ExportScope::Deck(src.get_deck_by_name("Lang").unwrap().unwrap().id)
    } else {
        ExportScope::WholeCollection
    };
    let out = dir.file("nosched.apkg");
    let mut opts = options(scope, false);
    opts.with_scheduling = false;
    src.export_apkg(&out, opts, &JobContext::none()).unwrap();
    let raw = nosched_raw(&out, &dir);
    (dir, src, raw)
}

fn raw_card<'a>(raw: &'a serde_json::Value, guid: &str) -> &'a serde_json::Value {
    raw["cards"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["guid"] == guid)
        .unwrap_or_else(|| panic!("card {guid}"))
}

/// EXPORT-NO-SCHED-RESET: a new card keeps its position (`last_position` = due,
/// rslib scheduler/new.rs:32-38, :48-52).
#[test]
fn nosched_new_card_keeps_its_position() {
    let (_dir, _src, raw) = nosched_export(false);
    assert_eq!(raw_card(&raw, "ns03")["due"], 42);
    assert_eq!(raw_card(&raw, "ns04")["due"], 4);
}

/// EXPORT-NO-SCHED-RESET: a new card in a filtered deck takes its original due
/// (`original_or_current_due`, scheduler/new.rs:24-30, :32-38).
#[test]
fn nosched_filtered_new_card_takes_its_original_due() {
    let (_dir, _src, raw) = nosched_export(false);
    assert_eq!(raw_card(&raw, "ns02")["due"], 21);
}

/// EXPORT-NO-SCHED-RESET: a reviewed card takes the position it remembers (data `pos`,
/// scheduler/new.rs:32-38).
#[test]
fn nosched_review_card_takes_its_remembered_position() {
    let (_dir, _src, raw) = nosched_export(false);
    assert_eq!(raw_card(&raw, "ns05")["due"], 7);
}

/// EXPORT-NO-SCHED-RESET: cards without a last position take `nextPos`, then the next ones,
/// in card-id order; a position is used up only when a card took it (gather.rs:170-182).
#[test]
fn nosched_cards_without_a_position_count_up_from_next_pos() {
    let (_dir, _src, raw) = nosched_export(false);
    let next = i64::from(NOSCHED_NEXT_POS);
    assert_eq!(raw_card(&raw, "ns01")["due"], next);
    assert_eq!(raw_card(&raw, "ns06")["due"], next + 1);
}

/// EXPORT-NO-SCHED-RESET: a restored position may repeat one handed out from `nextPos`
/// (ns05 remembers 7, ns01 takes nextPos 7), as in Anki (FINDINGS run 2).
#[test]
fn nosched_restored_position_may_repeat_next_pos() {
    let (_dir, _src, raw) = nosched_export(false);
    assert_eq!(raw_card(&raw, "ns05")["due"], raw_card(&raw, "ns01")["due"]);
}

/// EXPORT-NO-SCHED-RESET: the export reads `nextPos` and never writes it back
/// (`get_next_card_position`, rslib config/mod.rs:196-198).
#[test]
fn nosched_export_leaves_the_sources_next_pos() {
    let (_dir, src, _raw) = nosched_export(false);
    let next: Option<u32> = src
        .get_config(crate::config::ConfigKey::NextNewCardPosition)
        .unwrap();
    assert_eq!(next, Some(NOSCHED_NEXT_POS));
}

/// EXPORT-NO-SCHED-RESET: `schedule_as_new` keeps remaining steps and the data it doesn't
/// touch: desired retention, decay, last review time, custom data (scheduler/new.rs:42-63).
#[test]
fn nosched_keeps_left_and_the_other_card_data() {
    let (_dir, _src, raw) = nosched_export(false);
    let c1 = raw_card(&raw, "ns01");
    assert_eq!(c1["left"], 1002);
    assert_eq!(
        c1["data"],
        serde_json::json!({"dr": 0.75, "decay": 0.25, "lrt": 1_795_000_000, "cd": "{\"x\":1}"})
    );
    assert_eq!(raw_card(&raw, "ns06")["left"], 3);
}

/// EXPORT-NO-SCHED-RESET: memory state (s, d) and the remembered position are cleared
/// (scheduler/new.rs:55, :60), flags too (gather.rs:179); the card becomes new.
#[test]
fn nosched_clears_memory_state_position_and_flags() {
    let (_dir, _src, raw) = nosched_export(false);
    let c1 = raw_card(&raw, "ns01");
    assert_eq!(c1["flags"], 0);
    for key in ["s", "d", "pos"] {
        assert!(c1["data"].get(key).is_none(), "{key}");
    }
    assert_eq!(raw_card(&raw, "ns05")["data"], serde_json::json!({}));
    assert_eq!(raw_card(&raw, "ns06")["data"], serde_json::json!({}));
    for c in raw["cards"].as_array().unwrap() {
        let reset = [
            &c["type"],
            &c["queue"],
            &c["ivl"],
            &c["factor"],
            &c["reps"],
            &c["lapses"],
        ];
        assert!(reset.iter().all(|v| **v == 0), "{c}");
    }
}

/// EXPORT-NO-SCHED-RESET: the tags "marked" and "leech" are removed in any case
/// (`remove_system_tags`, gather.rs:98-106); "leech::child" stays (stored as "LEECH::child":
/// adding the note matched its parent's case to the note's "LEECH").
#[test]
fn nosched_strips_marked_and_leech_tags() {
    let (_dir, _src, raw) = nosched_export(false);
    let note = raw["notes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|n| n["guid"] == "ns01")
        .unwrap();
    assert_eq!(note["tags"], serde_json::json!(["LEECH::child", "keep"]));
}

/// EXPORT-NO-SCHED-RESET: a card in a filtered deck stays there with odid and odue cleared
/// (gather.rs:170-182, filtered/card.rs:52-58), and the deck travels as a normal deck on
/// preset 1 with its name (gather.rs:132-137).
#[test]
fn nosched_filtered_deck_travels_as_a_normal_deck() {
    let (_dir, _src, raw) = nosched_export(false);
    let c2 = raw_card(&raw, "ns02");
    assert_eq!(
        (&c2["deck"], &c2["odid"], &c2["odue"]),
        (&"Cram".into(), &false.into(), &0.into())
    );
    let cram = raw["decks"]
        .as_array()
        .unwrap()
        .iter()
        .find(|d| d["name"] == "Cram")
        .expect("deck Cram");
    assert_eq!(cram["kind"], "normal");
    assert_eq!(cram["preset"], "Default");
}

/// EXPORT-NO-SCHED-RESET: a card outside a filtered deck keeps its odue as it is
/// (`remove_from_filtered_deck_before_reschedule` only acts on odid != 0, filtered/card.rs:52-58).
#[test]
fn nosched_keeps_odue_of_a_card_outside_filtered_decks() {
    let dir = TestDir::new();
    let mut src = nosched_source(&dir);
    let nid = src.note_id_by_guid("ns04").unwrap().unwrap();
    let card = src.get_cards_of_note(nid).unwrap()[0].id;
    set_card(&src, card, "odue = 5");
    let out = dir.file("nosched.apkg");
    let mut opts = options(ExportScope::WholeCollection, false);
    opts.with_scheduling = false;
    src.export_apkg(&out, opts, &JobContext::none()).unwrap();
    assert_eq!(raw_card(&nosched_raw(&out, &dir), "ns04")["odue"], 5);
}

/// EXPORT-NO-SCHED-RESET: a deck export takes the cards' decks and their parents, not the home
/// deck of a card in a filtered deck (`gather_decks(with_original = false)`, gather.rs:258-273).
#[test]
fn nosched_deck_scope_leaves_out_a_filtered_cards_home() {
    let (_dir, _src, raw) = nosched_export(true);
    let names: Vec<&str> = raw["decks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|d| d["name"].as_str().unwrap())
        .collect();
    assert!(names.contains(&"Cram"), "{names:?}");
    assert!(names.contains(&"Lang"), "{names:?}");
    assert!(!names.contains(&"Lang::Sub"), "{names:?}");
}

fn raw_deck<'a>(raw: &'a serde_json::Value, name: &str) -> &'a serde_json::Value {
    raw["decks"]
        .as_array()
        .unwrap()
        .iter()
        .find(|d| d["name"] == name)
        .unwrap_or_else(|| panic!("deck {name}"))
}

fn raw_deck_names(raw: &serde_json::Value) -> Vec<&str> {
    let mut names: Vec<&str> = raw["decks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|d| d["name"].as_str().unwrap())
        .collect();
    names.sort_unstable();
    names
}

fn raw_preset<'a>(raw: &'a serde_json::Value, name: &str) -> &'a serde_json::Value {
    raw["presets"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["name"] == name)
        .unwrap_or_else(|| panic!("preset {name}"))
}

/// The common of every exported deck (`DeckCommon::default()`, gather.rs:115-117).
fn reset_common() -> serde_json::Value {
    serde_json::json!({"study_collapsed": false, "browser_collapsed": false,
        "last_day_studied": 0, "new_studied": 0, "review_studied": 0, "learning_studied": 0,
        "milliseconds_studied": 0})
}

/// No-scheduling export of `src` (whole), with or without deck configs, read raw.
fn nosched_export_of(src: &mut Collection, dir: &TestDir, configs: bool) -> serde_json::Value {
    let out = dir.file("nosched-of.apkg");
    let mut opts = options(ExportScope::WholeCollection, false);
    opts.with_scheduling = false;
    opts.with_deck_configs = configs;
    src.export_apkg(&out, opts, &JobContext::none()).unwrap();
    nosched_raw(&out, dir)
}

/// EXPORT-NO-SCHED-RESET-b: the whole collection takes only the cards' decks and their parents
/// (`gather_decks`, gather.rs:258-273): no empty "Empty", no "Lang::Sub" (its card sits in
/// "Cram"); the package's Default is its own.
#[test]
fn nosched_whole_scope_takes_only_the_cards_decks() {
    let (_dir, _src, raw) = nosched_export(false);
    assert_eq!(raw_deck_names(&raw), ["Cram", "Default", "Lang"]);
}

/// EXPORT-NO-SCHED-RESET-b: a deck export holds the cards' decks and their parents, nothing
/// more: "Lang" and (EXPORT-DECK-ODID) "Cram", plus the package's blank Default, not the
/// source's (gather.rs:268-271).
#[test]
fn nosched_deck_scope_takes_no_extra_decks() {
    let (_dir, _src, raw) = nosched_export(true);
    assert_eq!(raw_deck_names(&raw), ["Cram", "Default", "Lang"]);
    assert_eq!(raw_deck(&raw, "Default")["description"], "");
}

/// EXPORT-NO-SCHED-RESET-b: the source's Default is skipped (`skip_default`, gather.rs:268-271);
/// the package holds a blank one, `Deck::new_normal()` (decks/mod.rs:64-80): both collapsed,
/// preset 1, no description or limits.
#[test]
fn nosched_source_default_deck_does_not_travel() {
    let (_dir, _src, raw) = nosched_export(false);
    let default = raw_deck(&raw, "Default");
    let mut common = reset_common();
    common["study_collapsed"] = true.into();
    common["browser_collapsed"] = true.into();
    assert_eq!(default["common"], common);
    assert_eq!(default["description"], "");
    assert_eq!(default["preset"], "Default");
    assert_eq!(
        default["limits"],
        serde_json::json!({"extend_new": 0, "extend_review": 0, "review_limit": null,
            "new_limit": null, "review_limit_today": null, "new_limit_today": null})
    );
}

/// EXPORT-NO-SCHED-RESET-b: a card in the source's Default keeps did 1 and so lands in the
/// package's blank Default.
#[test]
fn nosched_card_in_default_lands_in_the_blank_default() {
    let (dir, _src, raw) = nosched_export(false);
    let db = package_db(&dir.file("nosched.apkg"), &dir);
    let (did, name): (i64, String) = db
        .query_row(
            "SELECT c.did, d.name FROM cards c JOIN notes n ON n.id = c.nid \
             JOIN decks d ON d.id = c.did WHERE n.guid = 'ns04'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!((did, name.as_str()), (1, "Default"));
    assert_eq!(raw_deck(&raw, "Default")["description"], "");
}

/// EXPORT-NO-SCHED-RESET-b: every exported deck's common is reset, counts and collapsed state
/// (`reset_decks`, gather.rs:115-117).
#[test]
fn nosched_resets_deck_common() {
    let (_dir, _src, raw) = nosched_export(false);
    assert_eq!(raw_deck(&raw, "Lang")["common"], reset_common());
    assert_eq!(raw_deck(&raw, "Cram")["common"], reset_common());
}

/// EXPORT-NO-SCHED-RESET-b: a normal deck's extend amounts and limits are reset, its
/// description kept (gather.rs:119-131).
#[test]
fn nosched_resets_limits_and_keeps_the_description() {
    let (_dir, _src, raw) = nosched_export(false);
    let lang = raw_deck(&raw, "Lang");
    assert_eq!(lang["description"], "my desc");
    assert_eq!(lang["preset"], "Mine");
    assert_eq!(
        lang["limits"],
        serde_json::json!({"extend_new": 0, "extend_review": 0, "review_limit": null,
            "new_limit": null, "review_limit_today": null, "new_limit_today": null})
    );
}

/// EXPORT-NO-SCHED-RESET-b: the exported presets lose their FSRS params
/// (`clear_fsrs_params`, gather.rs:325-327, deckconfig/mod.rs:123-127).
#[test]
fn nosched_clears_fsrs_params() {
    let (_dir, _src, raw) = nosched_export(false);
    let mine = &raw_preset(&raw, "Mine")["config"];
    for key in ["fsrs_params_4", "fsrs_params_5", "fsrs_params_6"] {
        assert!(mine.get(key).is_none(), "{key}: {mine}");
    }
}

/// A fresh preset 1 as `nosched_raw` reads it: `DeckConfigInner::default()`, mtime 0.
fn fresh_preset_view() -> serde_json::Value {
    use super::super::foreign::proto::DeckConfigProto;
    let fresh = DeckConfig {
        id: DeckConfigId(1),
        name: "Default".into(),
        mtime: crate::time::TimestampSecs(0),
        usn: crate::ids::Usn(0),
        inner: crate::deckconfig::DeckConfigInner::default(),
    };
    let config = DeckConfigProto::decode(encode::preset_config(&fresh, None).as_slice()).unwrap();
    serde_json::json!({"name": "Default", "mtime": 0, "config": preset_view(&config)})
}

/// EXPORT-NO-SCHED-RESET-b: no exported deck uses preset 1 (Default is skipped, "Cram" is
/// filtered when presets are gathered, gather.rs:61-65, :312-331), so the package's preset 1
/// is its own fresh one (apkg/export.rs:88-90, :98-102; insert.rs:9-17), not the source's
/// (77 new cards a day). Its add-on data stays behind too.
#[test]
fn nosched_preset_1_is_fresh_unless_a_deck_uses_it() {
    let dir = TestDir::new();
    let mut src = nosched_source(&dir);
    src.transact(crate::ops::Op::UpdateDeckConfig, |col| {
        col.set_other_blob(OtherKind::Preset, 1, Some(b"{\"a\":1}"))
    })
    .unwrap();
    let raw = nosched_export_of(&mut src, &dir, true);
    assert_eq!(raw_preset(&raw, "Default"), &fresh_preset_view());
}

/// EXPORT-NO-SCHED-RESET-b: when an exported deck uses preset 1, the package's preset 1 is the
/// source's, FSRS params cleared (gather.rs:312-331).
#[test]
fn nosched_preset_1_used_by_a_deck_is_the_sources_without_fsrs() {
    let dir = TestDir::new();
    let mut src = nosched_source(&dir);
    let mut preset1 = src.get_deck_config(DeckConfigId(1)).unwrap().unwrap();
    preset1.inner.fsrs_params_6 = vec![0.5; 21];
    src.update_deck_config(preset1).unwrap();
    let lang = src.get_deck_by_name("Lang").unwrap().unwrap();
    let mut deck = src.get_deck(lang.id).unwrap().unwrap();
    if let DeckKind::Normal(n) = &mut deck.kind {
        n.config_id = DeckConfigId(1);
    }
    src.update_deck(deck).unwrap();
    let raw = nosched_export_of(&mut src, &dir, true);
    let preset1 = &raw_preset(&raw, "Default")["config"];
    assert_eq!(preset1["new_per_day"], 77);
    assert!(preset1.get("fsrs_params_6").is_none(), "{preset1}");
}

/// EXPORT-NO-SCHED-RESET-b: without deck configs no preset is gathered (gather.rs:61-65); the
/// package holds only its own fresh preset 1.
#[test]
fn nosched_without_deck_configs_gathers_no_presets() {
    let dir = TestDir::new();
    let mut src = nosched_source(&dir);
    let raw = nosched_export_of(&mut src, &dir, false);
    assert_eq!(raw["presets"], serde_json::json!([fresh_preset_view()]));
    assert_eq!(raw_deck(&raw, "Lang")["preset"], "Default");
}

/// EXPORT-NO-SCHED-RESET-b: decks lose their add-on data with their common
/// (`DeckCommon::default()` clears `other`, gather.rs:115-117; decks.proto Common.other).
#[test]
fn nosched_decks_lose_their_add_on_data() {
    let dir = TestDir::new();
    let mut src = nosched_source(&dir);
    let lang = src.get_deck_by_name("Lang").unwrap().unwrap().id;
    src.transact(crate::ops::Op::UpdateDeck, |col| {
        col.set_other_blob(OtherKind::Deck, lang.0, Some(b"{\"a\":1}"))
    })
    .unwrap();
    let out = dir.file("nosched-other.apkg");
    let mut opts = options(ExportScope::WholeCollection, false);
    opts.with_scheduling = false;
    src.export_apkg(&out, opts, &JobContext::none()).unwrap();
    let db = package_db(&out, &dir);
    let common: Vec<u8> = db
        .query_row("SELECT common FROM decks WHERE id = ?1", [lang.0], |r| {
            r.get(0)
        })
        .unwrap();
    assert!(common.is_empty(), "{common:?}");
}

/// EXPORT-NO-SCHED-RESET-b: the legacy encoder writes the same deck set, blank Default and
/// fresh preset 1 (schema 11, read back with the package reader).
#[test]
fn nosched_legacy_package_has_the_blank_default_and_fresh_preset_1() {
    let dir = TestDir::new();
    let mut src = nosched_source(&dir);
    let out = dir.file("nosched-legacy.apkg");
    let mut opts = options(ExportScope::WholeCollection, true);
    opts.with_scheduling = false;
    src.export_apkg(&out, opts, &JobContext::none()).unwrap();
    let set = read_back(&out);
    let mut names: Vec<&str> = set.decks.iter().map(|d| d.name.as_str()).collect();
    names.sort_unstable();
    assert_eq!(names, ["Cram", "Default", "Lang"]);
    let default = set.decks.iter().find(|d| d.id == DeckId(1)).unwrap();
    assert!(default.common.study_collapsed && default.common.browser_collapsed);
    assert_eq!(default.common.new_studied, 0);
    let preset1 = set
        .presets
        .iter()
        .find(|p| p.id == DeckConfigId(1))
        .unwrap();
    assert_eq!(
        preset1.inner.new_per_day,
        crate::deckconfig::DeckConfigInner::default().new_per_day
    );
}

/// EXPORT-NO-SCHED-RESET-b guard (S4), changed by EXPORT-GATHER-SMALLS: an export WITH
/// scheduling keeps every deck in whole scope (EXPORT-WHOLE-EMPTY-DECKS: "Empty" too), the
/// decks' common and limits and the presets' FSRS params (no `reset_decks(reset_study_info)`,
/// no `clear_fsrs_params` with scheduling, gather.rs:61-66, :312-331). The source's Default and
/// preset 1 travel here because ns04 sits in Default (`gather_decks(with_original = true,
/// skip_default = false)`, gather.rs:258-273).
#[test]
fn with_scheduling_export_keeps_decks_and_presets() {
    let dir = TestDir::new();
    let mut src = nosched_source(&dir);
    let out = dir.file("sched.apkg");
    src.export_apkg(
        &out,
        options(ExportScope::WholeCollection, false),
        &JobContext::none(),
    )
    .unwrap();
    let raw = nosched_raw(&out, &dir);
    assert_eq!(
        raw_deck_names(&raw),
        ["Cram", "Default", "Empty", "Lang", "Lang::Sub"]
    );
    assert_eq!(raw_deck(&raw, "Default")["description"], "source default");
    assert_eq!(raw_deck(&raw, "Default")["limits"]["review_limit"], 8);
    assert_eq!(raw_deck(&raw, "Default")["common"]["new_studied"], 2);
    assert_eq!(raw_deck(&raw, "Lang")["common"]["new_studied"], 3);
    assert_eq!(raw_deck(&raw, "Lang")["limits"]["review_limit"], 9);
    assert_eq!(raw_preset(&raw, "Default")["config"]["new_per_day"], 77);
    assert_eq!(
        raw_preset(&raw, "Mine")["config"]["fsrs_params_6"]
            .as_array()
            .map(Vec::len),
        Some(21)
    );
}

/// A with-scheduling export of `src` in `scope`, with or without deck configs, read raw.
fn sched_export_of(
    src: &mut Collection,
    dir: &TestDir,
    scope: ExportScope,
    configs: bool,
) -> serde_json::Value {
    let out = dir.file("sched-of.apkg");
    let mut opts = options(scope, false);
    opts.with_deck_configs = configs;
    src.export_apkg(&out, opts, &JobContext::none()).unwrap();
    nosched_raw(&out, dir)
}

fn lang_scope(src: &Collection) -> ExportScope {
    ExportScope::Deck(src.get_deck_by_name("Lang").unwrap().unwrap().id)
}

/// Moves the card of `guid`'s note into `deck`.
fn move_card(src: &Collection, guid: &str, deck: DeckId) {
    let nid = src.note_id_by_guid(guid).unwrap().unwrap();
    let card = src.get_cards_of_note(nid).unwrap()[0].id;
    set_card(src, card, &format!("did = {}", deck.0));
}

/// The blank Default as `nosched_raw` reads it, `Deck::new_normal()` (decks/mod.rs:64-80).
fn assert_blank_default(raw: &serde_json::Value) {
    let default = raw_deck(raw, "Default");
    let mut common = reset_common();
    common["study_collapsed"] = true.into();
    common["browser_collapsed"] = true.into();
    assert_eq!(default["common"], common);
    assert_eq!(default["description"], "");
    assert_eq!(default["preset"], "Default");
    assert_eq!(
        default["limits"],
        serde_json::json!({"extend_new": 0, "extend_review": 0, "review_limit": null,
            "new_limit": null, "review_limit_today": null, "new_limit_today": null})
    );
}

/// NEXTPOS-MISSING-DEFAULT (export half): without a `nextPos` row the no-scheduling export
/// counts from 0, `get_config_default` (config/mod.rs:124-130, :196-198). Probe (1): a review
/// card without pos in a collection without nextPos exports with due 0.
#[test]
fn nosched_missing_next_pos_counts_from_0() {
    let dir = TestDir::new();
    let mut src = nosched_source(&dir);
    src.remove_config("nextPos").unwrap();
    let raw = nosched_export_of(&mut src, &dir, true);
    assert_eq!(raw_card(&raw, "ns01")["due"], 0);
    assert_eq!(raw_card(&raw, "ns06")["due"], 1);
}

/// EXPORT-DUMMY-DEFAULT-COLLAPSED: the dummy `collection.anki2`'s Default deck is
/// `Deck::new_normal()`'s, both collapsed (decks/mod.rs:64-80; colpkg/export.rs:173-205).
/// Probe (2): `collapsed: true`, `browserCollapsed: true`. Latest, legacy and .colpkg.
#[test]
fn dummy_default_deck_is_collapsed() {
    let dir = TestDir::new();
    for (name, path) in dummy_packages(&dir) {
        let facts = dummy_facts(&path, &dir);
        assert_eq!(
            facts["default_deck"],
            serde_json::json!({"collapsed": true, "browserCollapsed": true}),
            "{name}"
        );
    }
}

/// EXPORT-PRESET1-SCHED: with scheduling, no exported deck of "Lang" uses preset 1, so the
/// package's preset 1 is its own fresh one (apkg/export.rs:88-102, insert.rs:9-17;
/// `gather_deck_configs`, gather.rs:312-331), without the source's add-on data; "Mine" travels
/// with its FSRS params. Probe (3): preset 1 at 20/day, Mine travels.
#[test]
fn sched_preset_1_is_fresh_unless_a_deck_uses_it() {
    let dir = TestDir::new();
    let mut src = nosched_source(&dir);
    src.transact(crate::ops::Op::UpdateDeckConfig, |col| {
        col.set_other_blob(OtherKind::Preset, 1, Some(b"{\"a\":1}"))
    })
    .unwrap();
    let scope = lang_scope(&src);
    let raw = sched_export_of(&mut src, &dir, scope, true);
    assert_eq!(raw_preset(&raw, "Default"), &fresh_preset_view());
    assert_eq!(
        raw_preset(&raw, "Mine")["config"]["fsrs_params_6"]
            .as_array()
            .map(Vec::len),
        Some(21)
    );
}

/// EXPORT-PRESET1-SCHED: when an exported deck uses preset 1, the package's preset 1 is the
/// source's as it is, FSRS params kept (no `clear_fsrs_params` with scheduling,
/// gather.rs:323-327).
#[test]
fn sched_preset_1_used_by_a_deck_is_the_sources_with_fsrs() {
    let dir = TestDir::new();
    let mut src = nosched_source(&dir);
    let mut preset1 = src.get_deck_config(DeckConfigId(1)).unwrap().unwrap();
    preset1.inner.fsrs_params_6 = vec![0.5; 21];
    src.update_deck_config(preset1).unwrap();
    let lang = src.get_deck_by_name("Lang").unwrap().unwrap();
    let mut deck = src.get_deck(lang.id).unwrap().unwrap();
    if let DeckKind::Normal(n) = &mut deck.kind {
        n.config_id = DeckConfigId(1);
    }
    src.update_deck(deck).unwrap();
    let scope = lang_scope(&src);
    let raw = sched_export_of(&mut src, &dir, scope, true);
    let preset1 = &raw_preset(&raw, "Default")["config"];
    assert_eq!(preset1["new_per_day"], 77);
    assert_eq!(preset1["fsrs_params_6"].as_array().map(Vec::len), Some(21));
}

/// EXPORT-PRESET1-SCHED: with scheduling but without deck configs no preset is gathered
/// (gather.rs:61-65) and every deck points at preset 1 (`reset_config_ids`, gather.rs:120-122):
/// the package holds only its own fresh preset 1 (probe2: 20/day, not the source's 77).
#[test]
fn sched_without_deck_configs_has_only_the_fresh_preset_1() {
    let dir = TestDir::new();
    let mut src = nosched_source(&dir);
    let raw = sched_export_of(&mut src, &dir, ExportScope::WholeCollection, false);
    assert_eq!(raw["presets"], serde_json::json!([fresh_preset_view()]));
    assert_eq!(raw_deck(&raw, "Lang")["preset"], "Default");
}

/// EXPORT-SCHED-DEFAULT: with scheduling, a deck export with no card in Default holds the
/// package's blank Default, not the source's ("source default"): `gather_decks` only takes
/// the cards' decks, homes and parents (gather.rs:258-273). Probe (5): description "".
#[test]
fn sched_deck_scope_default_is_blank_unless_gathered() {
    let dir = TestDir::new();
    let mut src = nosched_source(&dir);
    src.transact(crate::ops::Op::UpdateDeck, |col| {
        col.set_other_blob(OtherKind::Deck, 1, Some(b"{\"a\":1}"))
    })
    .unwrap();
    let scope = lang_scope(&src);
    let raw = sched_export_of(&mut src, &dir, scope, true);
    assert_blank_default(&raw);
    let db = package_db(&dir.file("sched-of.apkg"), &dir);
    let common: Vec<u8> = db
        .query_row("SELECT common FROM decks WHERE id = 1", [], |r| r.get(0))
        .unwrap();
    let common = super::super::foreign::proto::DeckCommonProto::decode(common.as_slice()).unwrap();
    assert!(common.other.is_empty(), "{:?}", common.other);
}

/// EXPORT-SCHED-DEFAULT: the same in whole scope once no card sits in Default (ns04 moved to
/// "Lang"); the other decks all stay (EXPORT-WHOLE-EMPTY-DECKS).
#[test]
fn sched_whole_scope_default_is_blank_unless_gathered() {
    let dir = TestDir::new();
    let mut src = nosched_source(&dir);
    let lang = src.get_deck_by_name("Lang").unwrap().unwrap().id;
    move_card(&src, "ns04", lang);
    let raw = sched_export_of(&mut src, &dir, ExportScope::WholeCollection, true);
    assert_blank_default(&raw);
    assert_eq!(
        raw_deck_names(&raw),
        ["Cram", "Default", "Empty", "Lang", "Lang::Sub"]
    );
}

/// EXPORT-SCHED-DEFAULT: a card in Default takes the source's Default along, as it is
/// (gather.rs:258-273, no study reset with scheduling, gather.rs:115-117), with its preset 1.
/// Probe (5): "source default" and its preset.
#[test]
fn sched_card_in_default_takes_the_sources_default() {
    let dir = TestDir::new();
    let mut src = nosched_source(&dir);
    let raw = sched_export_of(&mut src, &dir, ExportScope::WholeCollection, true);
    let default = raw_deck(&raw, "Default");
    assert_eq!(default["description"], "source default");
    assert_eq!(default["limits"]["review_limit"], 8);
    assert_eq!(default["common"]["new_studied"], 2);
    assert_eq!(raw_preset(&raw, "Default")["config"]["new_per_day"], 77);
}

/// EXPORT-SCHED-DEFAULT: a card in "Default::Sub" takes the source's Default along as its
/// parent by name (`get_parent_decks`, gather.rs:275-299). probe2: Default "source default".
#[test]
fn sched_default_travels_as_a_parent() {
    let dir = TestDir::new();
    let mut src = nosched_source(&dir);
    let sub = src.add_deck("Default::Sub").unwrap().output;
    move_card(&src, "ns04", sub);
    let raw = sched_export_of(&mut src, &dir, ExportScope::WholeCollection, true);
    assert_eq!(raw_deck(&raw, "Default")["description"], "source default");
    assert_eq!(raw_card(&raw, "ns04")["deck"], "Default::Sub");
}

/// What `sched_view()` in `tools/parity/check_export.py` keeps of `nosched_raw`: deck names,
/// Default's description, limits and preset, and the presets (decoded config, mtime).
fn sched_view(raw: &serde_json::Value) -> serde_json::Value {
    let default = raw_deck(raw, "Default");
    serde_json::json!({
        "decks": raw_deck_names(raw),
        "default": {"description": default["description"], "limits": default["limits"],
                    "preset": default["preset"]},
        "presets": raw["presets"],
    })
}

/// EXPORT-GATHER-SMALLS: Jade's with-scheduling exports of the nosched source (whole; deck
/// "Lang"; deck configs on), read raw, against real Anki 26.09.4's own of the same source
/// (`export_sched_raw.json`, `tools/parity/check_export.py --sched-raw-fixture`). Expected:
/// EXPORT-WHOLE-EMPTY-DECKS in whole scope ("Empty"), EXPORT-DECK-ODID in deck scope ("Cram",
/// "Lang::Sub"). Everything else must match.
#[test]
fn sched_export_matches_real_anki_fixture() {
    let fixture = parity_fixture("export_sched_raw.json");
    for (mode, jade_only) in [
        ("whole", &["Empty"][..]),
        ("deck", &["Cram", "Lang::Sub"][..]),
    ] {
        let dir = TestDir::new();
        let mut src = nosched_source(&dir);
        let scope = if mode == "deck" {
            lang_scope(&src)
        } else {
            ExportScope::WholeCollection
        };
        let mut jade = sched_view(&sched_export_of(&mut src, &dir, scope, true));
        let decks = jade["decks"].as_array_mut().unwrap();
        for name in jade_only {
            let before = decks.len();
            decks.retain(|d| d != name);
            assert_eq!(
                before - decks.len(),
                1,
                "{mode}: expected Jade-only deck {name}"
            );
        }
        let anki = &fixture["anki"][mode];
        let sorted = |v: &serde_json::Value| {
            let mut items = v.as_array().unwrap().clone();
            items.sort_by_key(|x| x.to_string());
            serde_json::Value::from(items)
        };
        assert_eq!(jade["decks"], anki["decks"], "{mode}: decks");
        assert_eq!(jade["default"], anki["default"], "{mode}: default");
        assert_eq!(
            sorted(&jade["presets"]),
            sorted(&anki["presets"]),
            "{mode}: presets"
        );
    }
}

/// EXPORT-NO-SCHED-RESET: Jade's no-scheduling exports of the nosched source (whole; deck
/// "Lang"; deck configs on), read raw, against real Anki 26.09.4's own of the same source
/// (`export_nosched.json`, `tools/parity/check_export.py --nosched-fixture`, also read raw).
/// Expected: EXPORT-DECK-ODID in deck scope (ns02 and "Cram" are Jade's only). Everything else
/// must match, presets (decoded config, mtime) included.
#[test]
fn nosched_export_matches_real_anki_fixture() {
    use serde_json::Value;
    let fixture = parity_fixture("export_nosched.json");
    assert_eq!(fixture["next_pos"], NOSCHED_NEXT_POS);
    let sorted = |v: &Value| -> Value {
        let mut items = v.as_array().unwrap().clone();
        items.sort_by_key(|x| x.to_string());
        items.into()
    };
    for mode in ["whole", "deck"] {
        let (_dir, _src, mut jade) = nosched_export(mode == "deck");
        let anki = &fixture["anki"][mode];
        if mode == "deck" {
            for (key, field, value) in [
                ("cards", "guid", "ns02"),
                ("notes", "guid", "ns02"),
                ("decks", "name", "Cram"),
            ] {
                let items = jade[key].as_array_mut().unwrap();
                let before = items.len();
                items.retain(|x| x[field] != value);
                assert_eq!(
                    before - items.len(),
                    1,
                    "{mode}: EXPORT-DECK-ODID {key} {value}"
                );
            }
        }
        for key in ["cards", "notes", "decks", "presets"] {
            assert_eq!(sorted(&jade[key]), sorted(&anki[key]), "{mode}: {key}");
        }
    }
}

/// EXPORT-DECK-ODID: exporting a filtered deck takes the notes of the cards in it (matched by
/// `did` or `odid`), all their cards, and the decks: with scheduling the filtered deck and the
/// cards' home decks, without it the filtered deck as a normal deck on preset 1 with odid/odue
/// cleared (gather.rs:35-70, :132-137, :258-273; export_decks / deck_scope_note_ids).
#[test]
fn export_of_a_filtered_deck_takes_its_notes_and_cards() {
    use crate::decks::{FilteredSearchOrder, FilteredSearchTerm};
    let dir = TestDir::new();
    let mut src = nosched_source(&dir);
    let lang = src.get_deck_by_name("Lang").unwrap().unwrap().id;
    let nid = |src: &mut Collection, guid: &str| src.note_id_by_guid(guid).unwrap().unwrap();
    let (n3, n5) = (nid(&mut src, "ns03"), nid(&mut src, "ns05"));
    let mut pool = src.get_or_create_filtered_deck(DeckId(0)).unwrap();
    pool.name = "Pool".into();
    pool.config.search_terms = vec![FilteredSearchTerm {
        search: format!("nid:{},{}", n3.0, n5.0),
        limit: 100,
        order: FilteredSearchOrder::Due,
    }];
    let pool = src.add_or_update_filtered_deck(pool).unwrap().output;
    for n in [n3, n5] {
        let card = src.get_cards_of_note(n).unwrap()[0].clone();
        assert_eq!((card.deck_id, card.original_deck_id), (pool, lang));
    }
    for with_scheduling in [true, false] {
        let out = dir.file(&format!("pool-{with_scheduling}.apkg"));
        let mut opts = options(ExportScope::Deck(pool), false);
        opts.with_scheduling = with_scheduling;
        src.export_apkg(&out, opts, &JobContext::none()).unwrap();
        let set = read_back(&out);
        let mut want = vec![n3, n5];
        want.sort();
        let mut got: Vec<NoteId> = set.notes.iter().map(|n| n.id).collect();
        got.sort();
        assert_eq!(got, want, "notes, scheduling {with_scheduling}");
        let mut want_cards: Vec<CardId> = [n3, n5]
            .iter()
            .map(|n| src.get_cards_of_note(*n).unwrap()[0].id)
            .collect();
        want_cards.sort();
        let mut got_cards: Vec<CardId> = set.cards.iter().map(|c| c.id).collect();
        got_cards.sort();
        assert_eq!(got_cards, want_cards, "cards, scheduling {with_scheduling}");
        let raw = nosched_raw(&out, &dir);
        let guids: Vec<&str> = raw["notes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|n| n["guid"].as_str().unwrap())
            .collect();
        for absent in ["ns01", "ns06", "ns02"] {
            assert!(!guids.contains(&absent), "{absent} in {guids:?}");
        }
        let names = raw_deck_names(&raw);
        // The package's own blank Default, never the source's ("source default").
        assert_eq!(raw_deck(&raw, "Default")["description"], "");
        let (c3, c5) = (raw_card(&raw, "ns03"), raw_card(&raw, "ns05"));
        if with_scheduling {
            assert_eq!(names, ["Default", "Lang", "Pool"], "decks");
            assert_eq!(raw_deck(&raw, "Pool")["kind"], "filtered");
            for c in [c3, c5] {
                assert_eq!((&c["deck"], &c["odid"]), (&"Pool".into(), &true.into()));
            }
        } else {
            assert_eq!(names, ["Default", "Pool"], "decks");
            let deck = raw_deck(&raw, "Pool");
            assert_eq!(
                (&deck["kind"], &deck["preset"]),
                (&"normal".into(), &"Default".into())
            );
            for c in [c3, c5] {
                assert_eq!(
                    (&c["deck"], &c["odid"], &c["odue"]),
                    (&"Pool".into(), &false.into(), &0.into())
                );
            }
        }
    }
}

/// The notice about failed backups goes by these: a full disk is not the collection's fault.
#[test]
fn a_full_disk_keeps_its_name_while_a_package_is_written() {
    let db = rusqlite::Connection::open_in_memory().unwrap();
    db.execute_batch("PRAGMA max_page_count = 3; CREATE TABLE t (x)")
        .unwrap();
    let full = db
        .execute("INSERT INTO t VALUES (zeroblob(100000))", [])
        .unwrap_err();
    let err = sqlite_err(full);
    assert_eq!(err.kind, crate::error::AppErrorKind::Db);
    assert_eq!(err.details.unwrap()["cause"], "diskFull");
    assert!(err.message.contains("package"), "{}", err.message);

    let full = std::io::Error::from(std::io::ErrorKind::StorageFull);
    let err = zip_err(zip::result::ZipError::Io(full));
    assert_eq!(err.kind, crate::error::AppErrorKind::Io);
}

/// A package carries the file the card shows, also when the note spells its name another way. The
/// note itself is exported as it is.
#[test]
fn media_export_carries_the_file_the_page_opens() {
    let dir = TestDir::new();
    let mut col = new_col(&dir, "src.anki2");
    let files = [
        "my cat.png",
        "\u{e9}.png",
        "bg.png",
        "my song.mp3",
        "other.png",
    ];
    for name in files {
        assert_eq!(col.add_media_file(name, name.as_bytes()).unwrap(), name);
    }
    add_basic(&mut col, "spelled", DeckId(1), &[]);
    let field = "<img src=\"my%20cat.png?v=2\"><img src=\"e\u{301}.png\">\
                 <i style=\"background: url(bg.png#a)\">x</i>[sound:my%20song.mp3]";
    let flds = format!("{field}\u{1f}back");
    let db = col.storage.db();
    db.execute("UPDATE notes SET flds = ?1", [&flds]).unwrap();
    for legacy in [false, true] {
        let out = dir.file("spelled.apkg");
        let options = options(ExportScope::WholeCollection, legacy);
        col.export_apkg(&out, options, &JobContext::none()).unwrap();
        let names: Vec<String> = package_media(&out).into_keys().collect();
        assert_eq!(names, ["bg.png", "my cat.png", "\u{e9}.png"]);
        assert_eq!(read_back(&out).notes[0].fields[0], field);
    }
}
