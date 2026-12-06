//! SEARCH-NFC-DECK-NOTE: search terms are NFC-normalised before matching, as Anki 26.09.4
//! (anki-ref `rslib/src/search/sqlwriter.rs:118-184`). `norm()` (always NFC) on the field
//! name (:143), `card:` (:163-166), `deck:` (:169), `note:` (:181) and `tag:` incl. `re:`
//! (:184); `norm_note()` (NFC while `NormalizeNoteText` is on, its default; Jade has no such
//! setting, so always) on unqualified text (:135), the field value (:143), `dupe:` (:146),
//! `re:` (:148), `nc:` (:150), `sc:` (:153) and `w:` (:157).
//!
//! Stored text is NFC (the save paths normalise fields, deck, note type, field and tag
//! names), so a term typed decomposed (`e` + U+0301) must find the composed item.

use super::SearchOrder;
use super::sqlwriter::SearchMode;
use crate::collection::Collection;
use crate::ids::{DeckId, NotetypeId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype, NotetypeKind};
use crate::ops::Op;
use crate::time::FixedClock;

const NOW: i64 = 1_710_084_600;

struct Fx {
    col: Collection,
    ntid: NotetypeId,
    /// The accented note (fields `café` / `naïve {{c1::été}}`), its card.
    nid: i64,
    cid: i64,
    /// The unaccented control (`cafe` / `naive`): never matched by an accented term.
    other_nid: i64,
    other_cid: i64,
}

fn notetype(
    col: &mut Collection,
    name: &str,
    fields: &[&str],
    template: &str,
    kind: NotetypeKind,
) -> NotetypeId {
    let mut nt = Notetype {
        name: name.into(),
        fields: fields
            .iter()
            .map(|n| NoteField {
                name: (*n).into(),
                ..NoteField::default()
            })
            .collect(),
        templates: vec![CardTemplate {
            name: template.into(),
            ..CardTemplate::default()
        }],
        ..Notetype::default()
    };
    nt.config.kind = kind;
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    nt.id
}

/// Through the real save path (`add_note`: fields NFC, tags registered), one card.
fn note(
    col: &mut Collection,
    ntid: NotetypeId,
    deck: DeckId,
    fields: &[&str],
    tags: &[&str],
) -> (i64, i64) {
    let mut note = Note {
        notetype_id: ntid,
        fields: fields.iter().map(|f| (*f).to_string()).collect(),
        tags: tags.iter().map(|t| (*t).to_string()).collect(),
        ..Note::default()
    };
    col.add_note(&mut note, deck).unwrap();
    let cid = col
        .storage
        .db()
        .query_row("SELECT id FROM cards WHERE nid = ?1", [note.id.0], |r| {
            r.get(0)
        })
        .unwrap();
    (note.id.0, cid)
}

/// Built from `spell(composed, decomposed)`: the names and fields go through the save paths
/// in that spelling. Either way they are stored NFC.
fn fixture(decomposed: bool) -> Fx {
    let s = |nfc: &'static str, nfd: &'static str| if decomposed { nfd } else { nfc };
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    col.remove_all_notetypes_for_test().unwrap();
    let ntid = notetype(
        &mut col,
        s("Caf\u{e9}", "Cafe\u{301}"),
        &[s("R\u{e9}sum\u{e9}", "Re\u{301}sume\u{301}"), "Back"],
        s("R\u{e9}ponse", "Re\u{301}ponse"),
        // Cloze, so the `sc:` row searches it (`sc:` reads cloze note types only, anki-ref
        // `rslib/src/search/sqlwriter.rs:243-252`).
        NotetypeKind::Cloze,
    );
    let plain = notetype(
        &mut col,
        "Plain",
        &["Front", "Back"],
        "Card 1",
        NotetypeKind::Normal,
    );
    let deck = col
        .add_deck(s("D\u{e9}j\u{e0}", "De\u{301}ja\u{300}"))
        .unwrap()
        .output;
    let other_deck = col.add_deck("Deja").unwrap().output;
    let (nid, cid) = note(
        &mut col,
        ntid,
        deck,
        &[
            s("caf\u{e9}", "cafe\u{301}"),
            s(
                "na\u{ef}ve {{c1::\u{e9}t\u{e9}}}",
                "nai\u{308}ve {{c1::e\u{301}te\u{301}}}",
            ),
        ],
        &[s("caf\u{e9}", "cafe\u{301}")],
    );
    let (other_nid, other_cid) = note(
        &mut col,
        plain,
        other_deck,
        &["cafe", "naive ete"],
        &["cafe"],
    );
    Fx {
        col,
        ntid,
        nid,
        cid,
        other_nid,
        other_cid,
    }
}

impl Fx {
    fn ids(&self, search: &str, mode: SearchMode) -> Vec<i64> {
        let mut ids = self
            .col
            .search_ids(search, mode, &SearchOrder::None)
            .unwrap_or_else(|e| panic!("{search:?}: {e:?}"));
        ids.sort_unstable();
        ids
    }

    /// One search in both modes: `hit` the accented item, `other` the control. Returns the
    /// mismatches, so a row-driven test reports every failing term at once.
    fn mismatches(&self, search: &str, hit: bool, other: bool) -> Vec<String> {
        let mut out = Vec::new();
        for (mode, item, ctrl) in [
            (SearchMode::Cards, self.cid, self.other_cid),
            (SearchMode::Notes, self.nid, self.other_nid),
        ] {
            let mut want: Vec<i64> = [(hit, item), (other, ctrl)]
                .into_iter()
                .filter_map(|(on, id)| on.then_some(id))
                .collect();
            want.sort_unstable();
            let got = self.ids(search, mode);
            if got != want {
                out.push(format!("{search:?} {mode:?}: got {got:?}, want {want:?}"));
            }
        }
        out
    }

    fn check(&self, search: &str, hit: bool, other: bool) {
        let bad = self.mismatches(search, hit, other);
        assert!(bad.is_empty(), "{bad:#?}");
    }

    /// Every row, both spellings.
    fn check_rows(&self) {
        let bad: Vec<String> = rows(self.ntid)
            .into_iter()
            .flat_map(|(nfc, nfd, other)| {
                let mut b = self.mismatches(&nfc, true, other);
                b.extend(self.mismatches(&nfd, true, other));
                b
            })
            .collect();
        assert!(bad.is_empty(), "{} mismatches: {bad:#?}", bad.len());
    }
}

/// One row per normalised term: the search typed composed and typed decomposed, and whether
/// the unaccented control matches too (only `nc:`, which strips combining marks).
fn rows(ntid: NotetypeId) -> Vec<(String, String, bool)> {
    let r = |nfc: &str, nfd: &str, other: bool| (nfc.to_string(), nfd.to_string(), other);
    vec![
        // Unqualified text (:135).
        r("caf\u{e9}", "cafe\u{301}", false),
        // Field value (:143).
        r(
            "r\u{e9}sum\u{e9}:caf\u{e9}",
            "r\u{e9}sum\u{e9}:cafe\u{301}",
            false,
        ),
        // Field name (:143).
        r("r\u{e9}sum\u{e9}:caf*", "re\u{301}sume\u{301}:caf*", false),
        // Both.
        r(
            "r\u{e9}sum\u{e9}:caf\u{e9}",
            "re\u{301}sume\u{301}:cafe\u{301}",
            false,
        ),
        // dupe: (:146).
        r(
            &format!("dupe:{ntid},caf\u{e9}"),
            &format!("dupe:{ntid},cafe\u{301}"),
            false,
        ),
        // re: (:148).
        r("re:caf\u{e9}", "re:cafe\u{301}", false),
        // nc: (:150): combining marks are stripped either way, so the control matches too.
        r("nc:caf\u{e9}", "nc:cafe\u{301}", true),
        // sc: (:153).
        r("sc:*\u{e9}t\u{e9}*", "sc:*e\u{301}te\u{301}*", false),
        // w: (:157).
        r("w:na\u{ef}ve", "w:nai\u{308}ve", false),
        // card: (:163-166), already normalised (CARD-NAME-ORD-REWRITE): a guard.
        r("card:R\u{e9}ponse", "card:Re\u{301}ponse", false),
        // deck: (:169).
        r("deck:D\u{e9}j\u{e0}", "deck:De\u{301}ja\u{300}", false),
        r("deck:D\u{e9}*", "deck:De\u{301}*", false),
        // note: (:181).
        r("note:Caf\u{e9}", "note:Cafe\u{301}", false),
        // tag: (:184), glob and regex.
        r("tag:caf\u{e9}", "tag:cafe\u{301}", false),
        r("tag:re:^caf\u{e9}$", "tag:re:^cafe\u{301}$", false),
    ]
}

#[test]
fn decomposed_terms_find_composed_items() {
    fixture(false).check_rows();
}

/// The reverse: items entered decomposed are stored NFC by the save paths, so both
/// spellings of every term still find them.
#[test]
fn items_saved_decomposed_are_found_by_either_spelling() {
    fixture(true).check_rows();
}

/// An unrelated plain `e` never matches an accented term, and an accented term never
/// matches the plain control.
#[test]
fn plain_e_is_not_an_accented_e() {
    let f = fixture(false);
    f.check("cafe", false, true);
    f.check("deck:Deja", false, true);
    f.check("tag:cafe", false, true);
    f.check("cafe\u{301}", true, false);
}

/// Anki pin: only the search is normalised, not the stored name. A deck name written
/// decomposed behind the save path's back (raw SQL) is not found by either spelling.
#[test]
fn deck_stored_decomposed_by_raw_sql_is_not_found() {
    let f = fixture(false);
    let changed = f
        .col
        .storage
        .db()
        .execute(
            "UPDATE decks SET name = ?1 WHERE name = ?2",
            ["De\u{301}ja\u{300}", "D\u{e9}j\u{e0}"],
        )
        .unwrap();
    assert_eq!(changed, 1);
    f.check("deck:D\u{e9}j\u{e0}", false, false);
    f.check("deck:De\u{301}ja\u{300}", false, false);
}

/// The bound value is the NFC text, never the decomposed input.
#[test]
fn bound_values_are_nfc() {
    let f = fixture(false);
    for search in [
        "cafe\u{301}",
        "r\u{e9}sum\u{e9}:cafe\u{301}",
        "re:cafe\u{301}",
        "sc:cafe\u{301}",
        "w:cafe\u{301}",
        "tag:cafe\u{301}",
        "tag:re:cafe\u{301}",
    ] {
        let nodes = super::parser::parse(search).unwrap();
        let (_, args) =
            super::sqlwriter::build_query(&f.col, &nodes, SearchMode::Cards, &SearchOrder::None)
                .unwrap();
        assert!(!args.is_empty(), "{search:?}");
        for a in &args {
            assert!(!a.contains('\u{301}'), "{search:?}: {a:?}");
        }
        assert!(
            args.iter().any(|a| a.contains('\u{e9}')),
            "{search:?}: {args:?}"
        );
    }
}
