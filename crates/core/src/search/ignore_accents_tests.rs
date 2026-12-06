//! SEARCH-IGNORE-ACCENTS: the `ignoreAccentsInSearch` preference (Anki 26.09.4
//! `BoolKey::IgnoreAccentsInSearch`, default false). When on, unqualified text (anki-ref
//! `rslib/src/search/sqlwriter.rs:133-140`), `sc:` (:152-156) and `w:` (:949-955) compare with
//! combining marks stripped from both the term and the note; `re:`, `field:`, `tag:` and
//! `dupe:` are unchanged. `without_combining` is Anki `text.rs:396-450` (NFKD, marks dropped,
//! the extra replacement map).

use std::borrow::Cow;

use super::SearchOrder;
use super::sqlfuncs::without_combining;
use super::sqlwriter::SearchMode;
use crate::collection::Collection;
use crate::config::BoolKey;
use crate::ids::{DeckId, NotetypeId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::ops::Op;
use crate::time::FixedClock;

const NOW: i64 = 1_710_084_600;

struct Fx {
    col: Collection,
    /// `café` / `naïve {{c1::été}}`, tag `café`.
    accented: i64,
    /// `cafe` / `naive ete`, tag `cafe`.
    plain: i64,
    /// Sort field `Ångström`.
    sort_field: i64,
    /// Replacement-map letters: `Łódź Straße` / `ﬁsh Æon smørrebrød`.
    mapped: i64,
    /// `日本語 café`: the stripped term stays non-ASCII (regex path).
    cjk: i64,
}

fn notetype(col: &mut Collection) -> NotetypeId {
    let mut nt = Notetype {
        name: "Plain".into(),
        fields: ["Front", "Back"]
            .iter()
            .map(|n| NoteField {
                name: (*n).into(),
                ..NoteField::default()
            })
            .collect(),
        templates: vec![CardTemplate {
            name: "Card 1".into(),
            ..CardTemplate::default()
        }],
        ..Notetype::default()
    };
    // Cloze, so `sc:` searches these notes (cloze note types only, anki-ref
    // `rslib/src/search/sqlwriter.rs:243-252`).
    nt.config.kind = crate::notetype::NotetypeKind::Cloze;
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    nt.id
}

fn note(col: &mut Collection, ntid: NotetypeId, fields: [&str; 2], tag: &str) -> i64 {
    let mut note = Note {
        notetype_id: ntid,
        fields: fields.iter().map(|f| (*f).to_string()).collect(),
        tags: if tag.is_empty() {
            vec![]
        } else {
            vec![tag.to_string()]
        },
        ..Note::default()
    };
    col.add_note(&mut note, DeckId::DEFAULT).unwrap();
    note.id.0
}

fn fixture() -> Fx {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    col.remove_all_notetypes_for_test().unwrap();
    let ntid = notetype(&mut col);
    let accented = note(
        &mut col,
        ntid,
        ["caf\u{e9}", "na\u{ef}ve {{c1::\u{e9}t\u{e9}}}"],
        "caf\u{e9}",
    );
    let plain = note(&mut col, ntid, ["cafe", "naive ete"], "cafe");
    let sort_field = note(&mut col, ntid, ["\u{c5}ngstr\u{f6}m", "unit"], "");
    let mapped = note(
        &mut col,
        ntid,
        [
            "\u{141}\u{f3}d\u{17a} Stra\u{df}e",
            "\u{fb01}sh \u{c6}on sm\u{f8}rrebr\u{f8}d",
        ],
        "",
    );
    let cjk = note(
        &mut col,
        ntid,
        ["\u{65e5}\u{672c}\u{8a9e} caf\u{e9}", "x"],
        "",
    );
    Fx {
        col,
        accented,
        plain,
        sort_field,
        mapped,
        cjk,
    }
}

impl Fx {
    fn on() -> Self {
        let mut f = fixture();
        f.col
            .set_bool(BoolKey::IgnoreAccentsInSearch, true)
            .unwrap();
        f
    }

    fn notes(&self, search: &str) -> Vec<i64> {
        let mut ids = self
            .col
            .search_ids(search, SearchMode::Notes, &SearchOrder::None)
            .unwrap_or_else(|e| panic!("{search:?}: {e:?}"));
        ids.sort_unstable();
        ids
    }

    /// Each search must find exactly `want` (any order).
    fn check(&self, rows: &[(&str, Vec<i64>)]) {
        let bad: Vec<String> = rows
            .iter()
            .filter_map(|(search, want)| {
                let mut want = want.clone();
                want.sort_unstable();
                let got = self.notes(search);
                (got != want).then(|| format!("{search:?}: got {got:?}, want {want:?}"))
            })
            .collect();
        assert!(bad.is_empty(), "{bad:#?}");
    }
}

// 1. Default off: accents matter, as before.
#[test]
fn off_by_default_accents_still_matter() {
    let f = fixture();
    assert!(!f.col.get_bool(BoolKey::IgnoreAccentsInSearch).unwrap());
    assert_eq!(
        BoolKey::IgnoreAccentsInSearch.as_str(),
        "ignoreAccentsInSearch"
    );
    f.check(&[
        ("cafe", vec![f.plain]),
        ("caf\u{e9}", vec![f.accented, f.cjk]),
        ("angstrom", vec![]),
        ("sc:ete", vec![f.plain]),
        ("w:naive", vec![f.plain]),
    ]);
}

// 2. On: unqualified text ignores accents, in the term and in the note, any spelling and case.
#[test]
fn on_unqualified_text_ignores_accents() {
    let f = Fx::on();
    let cafe = vec![f.accented, f.plain, f.cjk];
    f.check(&[
        ("cafe", cafe.clone()),
        ("caf\u{e9}", cafe.clone()),
        ("CAF\u{c9}", cafe.clone()),
        ("cafe\u{301}", cafe.clone()),
        ("caf*", cafe),
        // The sort field.
        ("angstrom", vec![f.sort_field]),
        ("\u{c5}NGSTR\u{d6}M", vec![f.sort_field]),
        // A term still non-ASCII once stripped (regex path).
        ("\"\u{8a9e} cafe\"", vec![f.cjk]),
    ]);
}

// 3. On: `sc:` strips clozes, then accents.
#[test]
fn on_strip_clozes_ignores_accents() {
    let f = Fx::on();
    f.check(&[
        ("sc:ete", vec![f.accented, f.plain]),
        ("sc:\u{e9}t\u{e9}", vec![f.accented, f.plain]),
        ("sc:c1", vec![]),
    ]);
}

// 3b. On: `sc:` also matches the sort field without accents (anki-ref
// `rslib/src/search/sqlwriter.rs:152-156, 231-241, 292-296`): the word split by a tag is
// whole only in the HTML-free sort field.
#[test]
fn sc_ignore_accents_on_sfld() {
    let mut f = Fx::on();
    let nt = f
        .col
        .stock_notetype(crate::notetype::StockNotetypeKind::Cloze)
        .unwrap();
    let ntid = f.col.add_notetype(nt).unwrap().output;
    let split = note(&mut f.col, ntid, ["<b>\u{e9}t</b>\u{e9} {{c1::x}}", ""], "");
    f.check(&[
        ("sc:ete", vec![f.accented, f.plain, split]),
        ("sc:\u{e9}t\u{e9}", vec![f.accented, f.plain, split]),
        ("sc:\"ete x\"", vec![split]),
    ]);
}

// 4. On: `w:` matches whole words without accents.
#[test]
fn on_word_boundary_ignores_accents() {
    let f = Fx::on();
    f.check(&[
        ("w:naive", vec![f.accented, f.plain]),
        ("w:na\u{ef}ve", vec![f.accented, f.plain]),
        ("w:caf", vec![]),
    ]);
}

// 5. On: `re:`, `field:` and `tag:` are unchanged (Anki sqlwriter.rs:141-150, 184).
#[test]
fn on_leaves_regex_field_and_tag_unchanged() {
    let f = Fx::on();
    f.check(&[
        ("re:cafe", vec![f.plain]),
        ("front:cafe", vec![f.plain]),
        ("front:caf\u{e9}", vec![f.accented]),
        ("tag:cafe", vec![f.plain]),
        ("tag:caf\u{e9}", vec![f.accented]),
        // `nc:` always strips.
        ("nc:cafe", vec![f.accented, f.plain, f.cjk]),
    ]);
}

// 6. The replacement map (text.rs:405-433) and NFKD, in searches and in the function.
#[test]
fn on_replacement_map_and_compatibility_letters() {
    let f = Fx::on();
    f.check(&[
        ("lodz", vec![f.mapped]),
        // Anki maps `ß` to a single `s`.
        ("strase", vec![f.mapped]),
        ("stra\u{df}e", vec![f.mapped]),
        ("fish", vec![f.mapped]),
        ("aeon", vec![f.mapped]),
        ("smorrebrod", vec![f.mapped]),
    ]);
    // `nc:` uses the same function, with or without the setting.
    let off = fixture();
    off.check(&[("nc:lodz", vec![off.mapped]), ("nc:fish", vec![off.mapped])]);
}

#[test]
fn without_combining_matches_anki_text_rs() {
    // Anki text.rs:620-621.
    assert!(matches!(without_combining("test"), Cow::Borrowed(_)));
    assert!(matches!(without_combining("\u{dc}ber"), Cow::Owned(_)));
    assert_eq!(without_combining("\u{dc}ber"), "Uber");
    assert_eq!(without_combining("\u{141}\u{f3}d\u{17a}"), "Lodz");
    assert_eq!(without_combining("Stra\u{df}e"), "Strase");
    assert_eq!(without_combining("\u{fb01}"), "fi");
    assert_eq!(without_combining("\u{c6}on"), "AEon");
    assert_eq!(without_combining("\u{f8}"), "o");
    assert_eq!(without_combining("\u{20ac}5"), "E5");
    assert_eq!(without_combining("cafe\u{301}"), "cafe");
    // Already stripped text with no marks or mapped letters is returned as it is.
    assert!(matches!(
        without_combining("\u{65e5}\u{672c}"),
        Cow::Borrowed(_)
    ));
}

// 7. On: the term stays a bound parameter.
#[test]
fn on_search_text_is_bound_not_spliced() {
    let mut f = Fx::on();
    for search in [
        "\"caf\u{e9}' OR 1=1 --\"",
        "\"\u{e9}'); DROP TABLE notes; --\"",
        "sc:\"\u{e9}' OR '1'='1\"",
        "w:\"\u{e9}' OR '1'='1\"",
    ] {
        assert_eq!(f.notes(search), Vec::<i64>::new(), "{search:?}");
    }
    let count: i64 = f
        .col
        .storage
        .db()
        .query_row("SELECT count(*) FROM notes", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count, 5);
    // Still usable afterwards.
    f.col
        .set_bool(BoolKey::IgnoreAccentsInSearch, false)
        .unwrap();
    assert_eq!(f.notes("cafe"), vec![f.plain]);
}

// 8. A stored value that is not a boolean reads as false.
#[test]
fn non_bool_value_reads_false() {
    let mut f = fixture();
    for value in [serde_json::json!("yes"), serde_json::json!(1)] {
        f.col
            .set_config_json("ignoreAccentsInSearch", value)
            .unwrap();
        assert!(!f.col.get_bool(BoolKey::IgnoreAccentsInSearch).unwrap());
        assert_eq!(f.notes("cafe"), vec![f.plain]);
    }
    f.col
        .set_config_json("ignoreAccentsInSearch", serde_json::json!(true))
        .unwrap();
    assert_eq!(f.notes("cafe"), {
        let mut v = vec![f.accented, f.plain, f.cjk];
        v.sort_unstable();
        v
    });
}
