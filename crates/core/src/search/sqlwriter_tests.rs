//! SQL writer tests against a fixture collection (ANALYSIS §16 RULE): each keyword family,
//! card and note modes, orders, and SQL-injection attempts.

use super::SearchOrder;
use crate::browser::BrowserColumn;
use crate::cards::{Card, CardData, CardQueue, CardType};
use crate::collection::Collection;
use crate::decks::FilteredSearchOrder;
use crate::error::AppErrorKind;
use crate::ids::{CardId, DeckId, NoteId, NotetypeId, RevlogId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::ops::Op;
use crate::revlog::{RevlogEntry, RevlogReviewKind};
use crate::time::{FixedClock, TimestampSecs};

/// 2024-03-10 15:30 UTC.
const NOW: i64 = 1_710_084_600;
const DAY: i64 = 86_400;

struct Fx {
    col: Collection,
    /// Card ids, by name.
    hola_new: i64,
    hola_rev: i64,
    comer_learn: i64,
    cafe_susp: i64,
    naive_filtered: i64,
    dupe_new: i64,
    /// Note ids.
    n_hola: i64,
    n_comer: i64,
    n_cafe: i64,
    n_naive: i64,
    n_dupe: i64,
    spanish: DeckId,
}

fn notetype(col: &mut Collection, name: &str, fields: &[&str], templates: &[&str]) -> NotetypeId {
    let mut nt = Notetype {
        name: name.into(),
        fields: fields
            .iter()
            .map(|n| NoteField {
                name: (*n).into(),
                ..NoteField::default()
            })
            .collect(),
        templates: templates
            .iter()
            .map(|n| CardTemplate {
                name: (*n).into(),
                ..CardTemplate::default()
            })
            .collect(),
        ..Notetype::default()
    };
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    nt.id
}

fn note(
    col: &mut Collection,
    ntid: NotetypeId,
    fields: &[&str],
    tags: &[&str],
    cards: Vec<Card>,
) -> (i64, Vec<i64>) {
    // Edited "now", except the untagged note (five days ago).
    let mtime = if tags.is_empty() { NOW - 5 * DAY } else { NOW };
    let mut note = Note {
        mtime: TimestampSecs(mtime),
        notetype_id: ntid,
        fields: fields.iter().map(|f| (*f).to_string()).collect(),
        tags: tags.iter().map(|t| (*t).to_string()).collect(),
        ..Note::default()
    };
    let mut ids = Vec::new();
    col.transact(Op::AddNote, |col| {
        col.add_note_only(&mut note)?;
        for mut card in cards {
            card.note_id = note.id;
            col.add_card(&mut card)?;
            ids.push(card.id.0);
        }
        Ok(())
    })
    .unwrap();
    (note.id.0, ids)
}

fn revlog(col: &mut Collection, id_ms: i64, cid: i64, ease: u8, kind: RevlogReviewKind) {
    let mut entry = RevlogEntry {
        id: RevlogId(id_ms),
        card_id: CardId(cid),
        button_chosen: ease,
        review_kind: kind,
        ..RevlogEntry::default()
    };
    col.transact(Op::AnswerCard, |col| {
        col.add_revlog_entry(&mut entry).map(|_| ())
    })
    .unwrap();
}

fn fixture() -> Fx {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    // Until core-storage registers it on open (WIRE-R-CS).
    crate::scheduler::fsrs::retrievability::register_sql_functions(col.storage.db()).unwrap();
    // The fixture defines its own "Basic"; drop the stock types (P02.06) to keep names unique.
    col.remove_all_notetypes_for_test().unwrap();
    let timing = col.timing_today().unwrap();
    let today = i32::try_from(timing.days_elapsed).unwrap();
    let next_day = timing.next_day_at.0;
    let basic = notetype(&mut col, "Basic", &["Front", "Back"], &["Card 1", "Card 2"]);
    let vocab = notetype(&mut col, "Vocab", &["Word", "Meaning"], &["Recognition"]);
    let spanish = col.add_deck("Spanish").unwrap().output;
    let verbs = col.add_deck("Spanish::Verbs").unwrap().output;
    let french = col.add_deck("French").unwrap().output;
    let filtered = col.add_deck("Cram").unwrap().output;

    // Added today (card ids are creation times in ms).
    let today_ms = (next_day - 3600) * 1000;
    let old_ms = (next_day - 10 * DAY) * 1000;
    let card = |id: i64, deck: DeckId, ord: u16| Card {
        id: CardId(id),
        deck_id: deck,
        template_idx: ord,
        ..Card::default()
    };
    let (n_hola, hola) = note(
        &mut col,
        basic,
        &["<b>hola</b>", "hello"],
        &["spanish::greeting"],
        vec![
            Card {
                due: 5,
                ..card(today_ms, spanish, 0)
            },
            Card {
                ctype: CardType::Review,
                queue: CardQueue::Review,
                due: today,
                interval: 10,
                ease_factor: 2500,
                reps: 3,
                lapses: 1,
                data: CardData {
                    fsrs_stability: Some(12.5),
                    fsrs_difficulty: Some(5.5),
                    custom_data: Some(r#"{"v":3,"s":"abc"}"#.into()),
                    ..CardData::default()
                },
                ..card(today_ms + 1, spanish, 1)
            },
        ],
    );
    let (n_comer, comer) = note(
        &mut col,
        basic,
        &["comer", "to eat"],
        &["spanish::verbs", "marked"],
        vec![Card {
            ctype: CardType::Learn,
            queue: CardQueue::Learn,
            due: i32::try_from(NOW + 60).unwrap(),
            flags: 2,
            reps: 1,
            ..card(old_ms, verbs, 0)
        }],
    );
    let (n_cafe, cafe) = note(
        &mut col,
        vocab,
        &["café", "coffee"],
        &[],
        vec![Card {
            ctype: CardType::Review,
            queue: CardQueue::Suspended,
            due: today + 5,
            interval: 40,
            ease_factor: 2100,
            reps: 9,
            lapses: 4,
            ..card(old_ms + 1, french, 0)
        }],
    );
    let (n_naive, naive) = note(
        &mut col,
        vocab,
        &["naïve", "{{c1::secret}} 100%"],
        &["french"],
        vec![Card {
            ctype: CardType::Review,
            queue: CardQueue::Review,
            due: today - 2,
            interval: 3,
            ease_factor: 2500,
            original_deck_id: french,
            original_due: today - 2,
            ..card(old_ms + 2, filtered, 0)
        }],
    );
    let (n_dupe, dupe) = note(
        &mut col,
        basic,
        &["hola", "hi"],
        &["Spanish::Greeting::Informal"],
        vec![Card {
            due: 6,
            queue: CardQueue::SchedBuried,
            ..card(old_ms + 3, spanish, 0)
        }],
    );

    // Revlog: hola_rev answered Good today; comer first answered Again yesterday;
    // café rescheduled today and reviewed 30 days ago.
    revlog(
        &mut col,
        (next_day - 1800) * 1000,
        hola[1],
        3,
        RevlogReviewKind::Review,
    );
    revlog(
        &mut col,
        (next_day - DAY - 1800) * 1000,
        comer[0],
        1,
        RevlogReviewKind::Learning,
    );
    revlog(
        &mut col,
        (next_day - 1700) * 1000,
        cafe[0],
        0,
        RevlogReviewKind::Manual,
    );
    revlog(
        &mut col,
        (next_day - 30 * DAY) * 1000,
        cafe[0],
        3,
        RevlogReviewKind::Review,
    );

    Fx {
        col,
        hola_new: hola[0],
        hola_rev: hola[1],
        comer_learn: comer[0],
        cafe_susp: cafe[0],
        naive_filtered: naive[0],
        dupe_new: dupe[0],
        n_hola,
        n_comer,
        n_cafe,
        n_naive,
        n_dupe,
        spanish,
    }
}

impl Fx {
    fn cards(&mut self, search: &str) -> Vec<i64> {
        let mut ids: Vec<i64> = self
            .col
            .search_cards(search, SearchOrder::None)
            .unwrap_or_else(|e| panic!("{search:?}: {e:?}"))
            .into_iter()
            .map(|c| c.0)
            .collect();
        ids.sort_unstable();
        ids
    }

    fn notes(&mut self, search: &str) -> Vec<i64> {
        let mut ids: Vec<i64> = self
            .col
            .search_notes(search, SearchOrder::None)
            .unwrap_or_else(|e| panic!("{search:?}: {e:?}"))
            .into_iter()
            .map(|n| n.0)
            .collect();
        ids.sort_unstable();
        ids
    }

    fn all_cards(&self) -> Vec<i64> {
        sorted(&[
            self.hola_new,
            self.hola_rev,
            self.comer_learn,
            self.cafe_susp,
            self.naive_filtered,
            self.dupe_new,
        ])
    }
}

fn sorted(ids: &[i64]) -> Vec<i64> {
    let mut v = ids.to_vec();
    v.sort_unstable();
    v
}

#[test]
fn whole_collection_and_boolean_operators() {
    let mut f = fixture();
    let all = f.all_cards();
    assert_eq!(f.cards(""), all);
    assert_eq!(f.cards("deck:*"), all);
    assert_eq!(
        f.cards("comer or café"),
        sorted(&[f.comer_learn, f.cafe_susp])
    );
    assert_eq!(f.cards("hola hello"), sorted(&[f.hola_new, f.hola_rev]));
    let not_hola: Vec<i64> = all
        .iter()
        .copied()
        .filter(|id| ![f.hola_new, f.hola_rev, f.dupe_new].contains(id))
        .collect();
    assert_eq!(f.cards("-hola"), not_hola);
    assert_eq!(f.cards("-(hola or comer) -café"), vec![f.naive_filtered]);
}

/// Unqualified text: substring, case-insensitive, wildcards, non-ASCII case folding.
#[test]
fn unqualified_text() {
    let mut f = fixture();
    assert_eq!(
        f.cards("HOLA"),
        sorted(&[f.hola_new, f.hola_rev, f.dupe_new])
    );
    assert_eq!(f.cards("co*r"), sorted(&[f.comer_learn]));
    assert_eq!(f.cards("c_mer"), vec![f.comer_learn]);
    assert_eq!(f.cards("CAFÉ"), vec![f.cafe_susp]);
    // `%` and `_` are literal when escaped / not wildcards in the user's language.
    assert_eq!(f.cards("100%"), vec![f.naive_filtered]);
    assert_eq!(f.cards("1%0"), Vec::<i64>::new());
    assert_eq!(f.cards(r"to\_eat"), Vec::<i64>::new());
}

/// `field:value` resolves names per note type (unicase), matches the whole field.
#[test]
fn single_field() {
    let mut f = fixture();
    assert_eq!(f.cards("front:comer"), vec![f.comer_learn]);
    assert_eq!(f.cards("FRONT:com*"), vec![f.comer_learn]);
    assert_eq!(f.cards("front:com"), Vec::<i64>::new());
    assert_eq!(f.cards("word:CAFÉ"), vec![f.cafe_susp]);
    assert_eq!(f.cards("nosuchfield:x"), Vec::<i64>::new());
    // A glob over field names spans note types.
    assert_eq!(f.cards("*:hola"), sorted(&[f.dupe_new]));
    assert_eq!(f.cards("back:"), Vec::<i64>::new());
    assert_eq!(f.cards("front:re:^co"), vec![f.comer_learn]);
    assert_eq!(f.cards("word:nc:naive"), vec![f.naive_filtered]);
}

#[test]
fn regex_nocombining_word_boundary_strip_clozes() {
    let mut f = fixture();
    assert_eq!(f.cards("re:^com"), vec![f.comer_learn]);
    assert_eq!(f.cards("re:HELLO"), sorted(&[f.hola_new, f.hola_rev]));
    assert_eq!(f.cards("nc:naive"), vec![f.naive_filtered]);
    assert_eq!(f.cards("nc:cafe"), vec![f.cafe_susp]);
    assert_eq!(f.cards("w:eat"), vec![f.comer_learn]);
    assert_eq!(f.cards("w:ea"), Vec::<i64>::new());
    assert_eq!(f.cards("sc:secret*100"), vec![f.naive_filtered]);
    // Plain text sees the cloze markup; `sc:` searches the cloze text.
    assert_eq!(f.cards(r#""secret 100%""#), Vec::<i64>::new());
    assert_eq!(f.cards(r#""sc:secret 100%""#), vec![f.naive_filtered]);
}

/// `deck:` includes children and cards whose home deck (`odid`) matches.
#[test]
fn decks() {
    let mut f = fixture();
    assert_eq!(
        f.cards("deck:spanish"),
        sorted(&[f.hola_new, f.hola_rev, f.comer_learn, f.dupe_new])
    );
    assert_eq!(f.cards("deck:Spanish::Verbs"), vec![f.comer_learn]);
    assert_eq!(f.cards("deck:span*::v*"), vec![f.comer_learn]);
    assert_eq!(
        f.cards("deck:French"),
        sorted(&[f.cafe_susp, f.naive_filtered])
    );
    assert_eq!(f.cards("deck:Cram"), vec![f.naive_filtered]);
    assert_eq!(f.cards("deck:filtered"), vec![f.naive_filtered]);
    assert_eq!(f.cards("deck:Span"), Vec::<i64>::new());
    let id = f.spanish.0;
    assert_eq!(
        f.cards(&format!("did:{id}")),
        sorted(&[f.hola_new, f.hola_rev, f.dupe_new])
    );
    f.col.set_current_deck(f.spanish).unwrap();
    assert_eq!(
        f.cards("deck:current"),
        sorted(&[f.hola_new, f.hola_rev, f.comer_learn, f.dupe_new])
    );
}

#[test]
fn preset_matches_decks_using_it() {
    let mut f = fixture();
    // Every normal deck uses the default preset.
    assert_eq!(f.cards("preset:default"), f.all_cards());
    assert_eq!(f.cards("preset:nope"), Vec::<i64>::new());
}

#[test]
fn notetypes_and_templates() {
    let mut f = fixture();
    assert_eq!(
        f.cards("note:vocab"),
        sorted(&[f.cafe_susp, f.naive_filtered])
    );
    assert_eq!(
        f.cards("note:B*"),
        sorted(&[f.hola_new, f.hola_rev, f.comer_learn, f.dupe_new])
    );
    assert_eq!(f.cards("card:2"), vec![f.hola_rev]);
    assert_eq!(f.cards(r#""card:card 2""#), vec![f.hola_rev]);
    assert_eq!(
        f.cards("card:recog*"),
        sorted(&[f.cafe_susp, f.naive_filtered])
    );
    let mid = f.col.get_notetype_by_name("Vocab").unwrap().unwrap().id.0;
    assert_eq!(
        f.cards(&format!("mid:{mid}")),
        sorted(&[f.cafe_susp, f.naive_filtered])
    );
}

/// `tag:` is hierarchical and case-insensitive; `tag:none` finds untagged notes.
#[test]
fn tags() {
    let mut f = fixture();
    assert_eq!(
        f.notes("tag:spanish"),
        sorted(&[f.n_hola, f.n_comer, f.n_dupe])
    );
    assert_eq!(
        f.notes("tag:spanish::greeting"),
        sorted(&[f.n_hola, f.n_dupe])
    );
    assert_eq!(f.notes("tag:span"), Vec::<i64>::new());
    assert_eq!(
        f.notes("tag:span*"),
        sorted(&[f.n_hola, f.n_comer, f.n_dupe])
    );
    assert_eq!(f.notes("tag:*::verbs"), vec![f.n_comer]);
    assert_eq!(f.notes("tag:none"), vec![f.n_cafe]);
    assert_eq!(f.notes("tag:re:^fr"), vec![f.n_naive]);
    assert_eq!(f.notes("tag:marked"), vec![f.n_comer]);
}

#[test]
fn states_and_flags() {
    let mut f = fixture();
    assert_eq!(f.cards("is:new"), sorted(&[f.hola_new, f.dupe_new]));
    assert_eq!(f.cards("is:learn"), vec![f.comer_learn]);
    assert_eq!(
        f.cards("is:review"),
        sorted(&[f.hola_rev, f.cafe_susp, f.naive_filtered])
    );
    assert_eq!(
        f.cards("is:due"),
        sorted(&[f.hola_rev, f.comer_learn, f.naive_filtered])
    );
    assert_eq!(f.cards("is:suspended"), vec![f.cafe_susp]);
    assert_eq!(f.cards("is:buried"), vec![f.dupe_new]);
    assert_eq!(f.cards("is:buried-manually"), Vec::<i64>::new());
    assert_eq!(f.cards("is:buried-sibling"), vec![f.dupe_new]);
    assert_eq!(f.cards("flag:2"), vec![f.comer_learn]);
    assert_eq!(f.cards("flag:0").len(), 5);
}

/// added/edited/rated/introduced/resched count days back from the next rollover.
#[test]
fn relative_days() {
    let mut f = fixture();
    assert_eq!(f.cards("added:1"), sorted(&[f.hola_new, f.hola_rev]));
    assert_eq!(f.cards("added:11"), f.all_cards());
    assert_eq!(f.cards("rated:1"), vec![f.hola_rev]);
    assert_eq!(f.cards("rated:2"), sorted(&[f.hola_rev, f.comer_learn]));
    assert_eq!(f.cards("rated:2:1"), vec![f.comer_learn]);
    assert_eq!(f.cards("rated:31:3"), sorted(&[f.hola_rev, f.cafe_susp]));
    assert_eq!(f.cards("resched:1"), vec![f.cafe_susp]);
    assert_eq!(
        f.cards("introduced:2"),
        sorted(&[f.hola_rev, f.comer_learn])
    );
    assert_eq!(f.cards("introduced:1"), vec![f.hola_rev]);
    assert_eq!(f.notes("edited:1").len(), 4);
    assert_eq!(f.notes("edited:6").len(), 5);
}

#[test]
fn properties() {
    let mut f = fixture();
    assert_eq!(f.cards("prop:ivl>=10"), sorted(&[f.hola_rev, f.cafe_susp]));
    assert_eq!(f.cards("prop:ivl=3"), vec![f.naive_filtered]);
    assert_eq!(f.cards("prop:reps>3"), vec![f.cafe_susp]);
    assert_eq!(
        f.cards("prop:lapses!=0"),
        sorted(&[f.hola_rev, f.cafe_susp])
    );
    assert_eq!(
        f.cards("prop:ease<2.2"),
        sorted(&[f.hola_new, f.comer_learn, f.cafe_susp, f.dupe_new])
    );
    assert_eq!(f.cards("prop:pos=5"), vec![f.hola_new]);
    // Due relative to today: review due today; filtered card uses its original due.
    assert_eq!(f.cards("prop:due=0"), sorted(&[f.hola_rev, f.comer_learn]));
    assert_eq!(f.cards("prop:due=-2"), vec![f.naive_filtered]);
    assert_eq!(f.cards("prop:due>3"), Vec::<i64>::new()); // suspended is not in review queue
    // Manual reschedules (ease 0) are not answers.
    assert_eq!(f.cards("prop:rated=0"), vec![f.hola_rev]);
    assert_eq!(f.cards("prop:rated=-1"), vec![f.comer_learn]);
    assert_eq!(f.cards("prop:s>10"), vec![f.hola_rev]);
    assert_eq!(f.cards("prop:d=0.5"), vec![f.hola_rev]);
    assert_eq!(f.cards("prop:cdn:v>2"), vec![f.hola_rev]);
    assert_eq!(f.cards("prop:cds:s=abc"), vec![f.hola_rev]);
    assert_eq!(f.cards("has-cd:v"), vec![f.hola_rev]);
    assert_eq!(f.cards("has-cd:zz"), Vec::<i64>::new());
}

/// `prop:r` (P04.04 wiring): retrievability via `extract_fsrs_retrievability`; cards without
/// a memory state never match; filtered cards use their original due.
#[test]
fn retrievability_property() {
    let mut f = fixture();
    // hola_rev: due today, interval 10 -> 10 days elapsed; stability 12.5 -> R about 0.92.
    assert_eq!(f.cards("prop:r>0.9"), vec![f.hola_rev]);
    assert_eq!(f.cards("prop:r<0.9"), Vec::<i64>::new());
    assert_eq!(f.cards("prop:r<0.95"), vec![f.hola_rev]);
    // Lower stability -> less likely to be recalled.
    let set = |col: &Collection, id: i64, data: &str| {
        col.storage
            .db()
            .execute(
                "UPDATE cards SET data = ?1 WHERE id = ?2",
                rusqlite::params![data, id],
            )
            .unwrap();
    };
    set(&f.col, f.hola_rev, r#"{"s":5.0,"d":5.5}"#);
    // naive_filtered: original due 2 days ago, interval 3 -> 5 days elapsed; stability 1 -> R ~0.68
    // (hola_rev: stability 5, 10 days -> R ~0.83).
    set(&f.col, f.naive_filtered, r#"{"s":1.0,"d":5.0}"#);
    assert_eq!(
        f.cards("prop:r<0.9"),
        sorted(&[f.hola_rev, f.naive_filtered])
    );
    assert_eq!(f.cards("prop:r<0.7"), vec![f.naive_filtered]);
    assert_eq!(f.cards("prop:r>=0.9"), Vec::<i64>::new());
    // A non-numeric value is a parse error; the value is bound, never spliced into SQL.
    assert!(
        f.col
            .search_cards("prop:r<0.9x", SearchOrder::None)
            .is_err()
    );
}

#[test]
fn id_lists_and_duplicates() {
    let mut f = fixture();
    assert_eq!(
        f.cards(&format!("cid:{},{}", f.hola_new, f.cafe_susp)),
        sorted(&[f.hola_new, f.cafe_susp])
    );
    assert_eq!(f.notes(&format!("nid:{}", f.n_comer)), vec![f.n_comer]);
    let basic = f.col.get_notetype_by_name("Basic").unwrap().unwrap().id.0;
    assert_eq!(
        f.notes(&format!("dupe:{basic},hola")),
        sorted(&[f.n_hola, f.n_dupe])
    );
    assert_eq!(f.notes(&format!("dupe:{basic},comer")), vec![f.n_comer]);
}

#[test]
fn notes_mode_returns_each_note_once() {
    let mut f = fixture();
    assert_eq!(f.notes("hola"), sorted(&[f.n_hola, f.n_dupe]));
    assert_eq!(f.notes("").len(), 5);
}

/// Values are bound parameters: quotes, comments and statements are just text.
#[test]
fn sql_injection_is_inert() {
    let mut f = fixture();
    let attempts = [
        r#""x' OR 1=1 --""#,
        r#""'); DROP TABLE cards; --""#,
        r#"front:"' OR '1'='1""#,
        r#"tag:"x' OR 1=1 --""#,
        r#"deck:"x' OR 1=1 --""#,
        r#"note:"Basic' OR 1=1 --""#,
        r#"card:"x' OR 1=1 --""#,
        r#"re:"' OR 1=1 --""#,
        r#"prop:cds:k="' OR 1=1 --""#,
        r#"has-cd:"a') OR 1=1 --""#,
        r#"preset:"x' OR 1=1 --""#,
    ];
    for attempt in attempts {
        assert_eq!(f.cards(attempt), Vec::<i64>::new(), "{attempt}");
    }
    // The tables survived.
    assert_eq!(f.cards("").len(), 6);
}

#[test]
fn orders() {
    let mut f = fixture();
    let ivl_desc: Vec<i64> = f
        .col
        .search_cards(
            "is:review",
            SearchOrder::Column {
                column: BrowserColumn::Interval,
                reverse: true,
            },
        )
        .unwrap()
        .into_iter()
        .map(|c| c.0)
        .collect();
    assert_eq!(ivl_desc, vec![f.cafe_susp, f.hola_rev, f.naive_filtered]);
    let added: Vec<i64> = f
        .col
        .search_cards("", SearchOrder::Filtered(FilteredSearchOrder::Lapses))
        .unwrap()
        .into_iter()
        .map(|c| c.0)
        .collect();
    assert_eq!(added[..2], [f.cafe_susp, f.hola_rev]);
    let sfld: Vec<NoteId> = f
        .col
        .search_notes(
            "",
            SearchOrder::Column {
                column: BrowserColumn::SortField,
                reverse: false,
            },
        )
        .unwrap();
    assert_eq!(sfld.first(), Some(&NoteId(f.n_cafe)));
    // Every column and filtered order produces valid SQL in both modes.
    for column in [
        BrowserColumn::SortField,
        BrowserColumn::Question,
        BrowserColumn::Answer,
        BrowserColumn::Deck,
        BrowserColumn::Due,
        BrowserColumn::Interval,
        BrowserColumn::Ease,
        BrowserColumn::Stability,
        BrowserColumn::Retrievability,
        BrowserColumn::Reps,
        BrowserColumn::Lapses,
        BrowserColumn::CardCreated,
        BrowserColumn::CardModified,
        BrowserColumn::NoteModified,
        BrowserColumn::Notetype,
        BrowserColumn::Template,
        BrowserColumn::Tags,
        BrowserColumn::Position,
        BrowserColumn::Flag,
        BrowserColumn::OriginalPosition,
        BrowserColumn::CardCount,
    ] {
        let order = SearchOrder::Column {
            column,
            reverse: false,
        };
        assert_eq!(f.col.search_cards("", order.clone()).unwrap().len(), 6);
        assert_eq!(f.col.search_notes("", order).unwrap().len(), 5);
    }
    for order in [
        FilteredSearchOrder::OldestReviewedFirst,
        FilteredSearchOrder::Random,
        FilteredSearchOrder::IntervalsAscending,
        FilteredSearchOrder::IntervalsDescending,
        FilteredSearchOrder::Lapses,
        FilteredSearchOrder::Added,
        FilteredSearchOrder::Due,
        FilteredSearchOrder::ReverseAdded,
        FilteredSearchOrder::RetrievabilityAscending,
        FilteredSearchOrder::RetrievabilityDescending,
        FilteredSearchOrder::RelativeOverdueness,
    ] {
        assert_eq!(
            f.col
                .search_cards("", SearchOrder::Filtered(order))
                .unwrap()
                .len(),
            6
        );
    }
}

/// FSRS filtered-deck orders use `extract_fsrs_retrievability`; cards without a memory state
/// come last (by id). Under SM-2 the overdueness fallback is used.
#[test]
fn fsrs_filtered_orders() {
    let mut f = fixture();
    let set = |col: &Collection, id: i64, data: &str| {
        col.storage
            .db()
            .execute(
                "UPDATE cards SET data = ?1 WHERE id = ?2",
                rusqlite::params![data, id],
            )
            .unwrap();
    };
    // hola_rev: R ~0.83 with a high desired retention; naive_filtered: R ~0.68, low DR.
    set(&f.col, f.hola_rev, r#"{"s":5.0,"d":5.5,"dr":0.99}"#);
    set(&f.col, f.naive_filtered, r#"{"s":1.0,"d":5.0,"dr":0.5}"#);
    f.col.set_bool(crate::config::BoolKey::Fsrs, true).unwrap();
    let first_two = |f: &mut Fx, order| -> Vec<i64> {
        let ids = f
            .col
            .search_cards("", SearchOrder::Filtered(order))
            .unwrap();
        assert_eq!(ids.len(), 6);
        ids.into_iter().take(2).map(|id| id.0).collect()
    };
    assert_eq!(
        first_two(&mut f, FilteredSearchOrder::RetrievabilityAscending),
        [f.naive_filtered, f.hola_rev]
    );
    assert_eq!(
        first_two(&mut f, FilteredSearchOrder::RetrievabilityDescending),
        [f.hola_rev, f.naive_filtered]
    );
    // Relative to desired retention: (1/0.83-1)/(1/0.99-1) = ~20 vs (1/0.68-1)/(1/0.5-1) = ~0.47.
    assert_eq!(
        first_two(&mut f, FilteredSearchOrder::RelativeOverdueness),
        [f.hola_rev, f.naive_filtered]
    );
    // The rest (no memory state) follow by id.
    let ids = f
        .col
        .search_cards(
            "",
            SearchOrder::Filtered(FilteredSearchOrder::RetrievabilityAscending),
        )
        .unwrap();
    let rest: Vec<i64> = ids[2..].iter().map(|id| id.0).collect();
    let mut sorted_rest = rest.clone();
    sorted_rest.sort_unstable();
    assert_eq!(rest, sorted_rest);

    // SM-2: overdueness fallback (naive_filtered is 2 days overdue on a 3-day interval; hola_rev
    // is due today).
    f.col.set_bool(crate::config::BoolKey::Fsrs, false).unwrap();
    assert_eq!(
        first_two(&mut f, FilteredSearchOrder::RetrievabilityAscending)[0],
        f.naive_filtered
    );
    assert_eq!(
        first_two(&mut f, FilteredSearchOrder::RelativeOverdueness)[0],
        f.naive_filtered
    );
}

#[test]
fn parse_errors_surface_as_search_errors() {
    let mut f = fixture();
    let err = f
        .col
        .search_cards("(unclosed", SearchOrder::None)
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::SearchError);
}

#[test]
fn sql_functions() {
    let f = fixture();
    let db = f.col.storage.db();
    let get = |sql: &str| -> String { db.query_row(sql, [], |r| r.get(0)).unwrap() };
    assert_eq!(get("SELECT field_at_index('a\x1fb\x1fc', 1)"), "b");
    assert_eq!(get("SELECT field_at_index('a', 5)"), "");
    assert_eq!(get("SELECT strip_combining('naïve café')"), "naive cafe");
    let m: bool = db
        .query_row("SELECT regexp('(?i)^AB', 'abc')", [], |r| r.get(0))
        .unwrap();
    assert!(m);
}

// --- Positional field LIKE (PERF-BROWSE-PAGING-a) -------------------------------------------

fn field_query(f: &Fx, search: &str) -> (String, Vec<String>) {
    let nodes = super::parser::parse(search).unwrap();
    super::sqlwriter::build_query(
        &f.col,
        &nodes,
        super::sqlwriter::SearchMode::Cards,
        &SearchOrder::None,
    )
    .unwrap()
}

/// Anki's `write_single_field` shape: the pattern bound once, `%` for the other fields, the
/// pattern between separators at the field's position.
#[test]
fn single_field_positional_golden_sql() {
    let f = fixture();
    // Literal pattern: the prefilter alone is exact.
    let (sql, args) = field_query(&f, "back:hello");
    assert_eq!(args, vec!["hello".to_string()]);
    assert!(
        sql.contains("n.flds LIKE '%\x1f' || ?1 || '' ESCAPE '\\'"),
        "{sql}"
    );
    assert!(!sql.contains("field_at_index"), "{sql}");
    // First field: no leading `%`.
    let (sql, _) = field_query(&f, "front:hello");
    assert!(
        sql.contains("n.flds LIKE '' || ?1 || '\x1f%' ESCAPE"),
        "{sql}"
    );
    // Wildcards: same shape, one bound pattern.
    let (sql, args) = field_query(&f, "back:*explanation*");
    assert_eq!(args, vec!["%explanation%".to_string()]);
    assert!(
        sql.contains("n.flds LIKE '%\x1f' || ?1 || '' ESCAPE '\\'"),
        "{sql}"
    );
    assert!(!sql.contains("field_at_index"), "{sql}");
    // A separator in the pattern keeps the per-field comparison.
    let (sql, _) = field_query(&f, "back:\"a\x1fb\"");
    assert!(sql.contains("field_at_index(n.flds, 1) LIKE ?1"), "{sql}");
    // Match-all and non-ASCII stay on the unchanged paths.
    let (sql, _) = field_query(&f, "back:*");
    assert!(!sql.contains("n.flds LIKE '%"), "{sql}");
    let (sql, _) = field_query(&f, "back:café");
    assert!(sql.contains("regexp("), "{sql}");
}

#[test]
fn single_field_positional_injection_is_bound() {
    let mut f = fixture();
    let attack = r#"back:"x' || (SELECT 1) || '*""#;
    let (sql, args) = field_query(&f, attack);
    assert!(!sql.contains("SELECT 1"), "{sql}");
    assert_eq!(args.len(), 1);
    assert_eq!(f.cards(attack), Vec::<i64>::new());
    assert_eq!(f.cards(r#"back:"%' OR 1=1 --""#), Vec::<i64>::new());
}

/// Old per-row `field_at_index` semantics (a Rust oracle) against the positional SQL, over
/// wildcards, escapes, separator-adjacent matches, empty fields and same-named fields at
/// different positions across note types.
#[test]
fn single_field_positional_matches_per_row_semantics() {
    let mut f = fixture();
    let tri = notetype(&mut f.col, "Tri", &["A", "B", "C"], &["T"]);
    let shifted = notetype(&mut f.col, "Shifted", &["X", "a"], &["T"]);
    let solo = notetype(&mut f.col, "Solo", &["A"], &["T"]);
    let rows: Vec<(NotetypeId, Vec<&str>)> = vec![
        (tri, vec!["x", "y", "z"]),
        (tri, vec!["xy", "x", "yx"]),
        (tri, vec!["", "x", ""]),
        (tri, vec!["", "", ""]),
        (tri, vec!["a", "b", "a"]),
        (tri, vec!["a%b", "a_b", r"a\b"]),
        (tri, vec!["ab", "a", "b"]),
        (tri, vec!["Exp", "an EXPLANATION", "z"]),
        (shifted, vec!["x", "x"]),
        (shifted, vec!["a", "b"]),
        (shifted, vec!["", "xx"]),
        (solo, vec!["x"]),
        (solo, vec![""]),
        (solo, vec!["ax"]),
    ];
    let card_id = |i: usize| 9_000_000_000_000 + i64::try_from(i).unwrap();
    for (i, (nt, fields)) in rows.iter().enumerate() {
        note(
            &mut f.col,
            *nt,
            fields,
            &["t"],
            vec![Card {
                id: CardId(card_id(i)),
                deck_id: f.spanish,
                ..Card::default()
            }],
        );
    }
    let patterns = [
        "x",
        "*x*",
        "x*",
        "*x",
        "_",
        "*",
        "**",
        "x_",
        "_x",
        "a*b",
        "a_b",
        "*a*b*",
        "a%b",
        r"a\_b",
        r"a\\b",
        "*explanation*",
        "ab",
        "a",
        "b",
        "*y*",
        "x*y",
        "*b",
        "a*",
        r"*\\*",
        "*\x1f*",
        "x\x1fy",
        "a\x1f*",
        "*\x1fx",
        "EXP",
        "e*",
    ];
    for pat in patterns {
        let body = super::sqlwriter::glob_to_re(pat);
        let re = regex::Regex::new(&format!("(?is)^{body}$")).unwrap();
        let mut expected: Vec<i64> = Vec::new();
        for (i, (nt, fields)) in rows.iter().enumerate() {
            let names: &[&str] = if *nt == tri {
                &["A", "B", "C"]
            } else if *nt == shifted {
                &["X", "a"]
            } else {
                &["A"]
            };
            let hit = names
                .iter()
                .zip(fields)
                .any(|(n, v)| n.eq_ignore_ascii_case("a") && re.is_match(v));
            if hit {
                expected.push(card_id(i));
            }
        }
        expected.sort_unstable();
        assert_eq!(
            f.cards(&format!("a:\"{pat}\"")),
            expected,
            "pattern {pat:?}"
        );
    }
}

const EVERY_COLUMN: [BrowserColumn; 21] = [
    BrowserColumn::SortField,
    BrowserColumn::Question,
    BrowserColumn::Answer,
    BrowserColumn::Deck,
    BrowserColumn::Due,
    BrowserColumn::Interval,
    BrowserColumn::Ease,
    BrowserColumn::Stability,
    BrowserColumn::Retrievability,
    BrowserColumn::Reps,
    BrowserColumn::Lapses,
    BrowserColumn::CardCreated,
    BrowserColumn::CardModified,
    BrowserColumn::NoteModified,
    BrowserColumn::Notetype,
    BrowserColumn::Template,
    BrowserColumn::Tags,
    BrowserColumn::Position,
    BrowserColumn::Flag,
    BrowserColumn::OriginalPosition,
    BrowserColumn::CardCount,
];

/// Golden `ORDER BY` bodies for every column, mode and direction (BROWSER-INDEX-OF). Captured
/// before the `OrderTerm` refactor, which must not change a byte. The Due lines changed on
/// purpose in BROWSER-DUE-SORT-PARITY (Anki's one-timeline key, ANALYSIS §17).
#[test]
fn order_clause_snapshot_every_column() {
    use super::sqlwriter::{SearchMode, order_clause};
    let mut out = String::new();
    for mode in [SearchMode::Cards, SearchMode::Notes] {
        for column in EVERY_COLUMN {
            for reverse in [false, true] {
                let order = SearchOrder::Column { column, reverse };
                let clause = order_clause(&order, mode, (0, 0), Some("RANK"));
                out.push_str(&format!("{mode:?} {column:?} {reverse}: {clause}\n"));
            }
        }
    }
    assert_eq!(out, ORDER_CLAUSE_GOLDEN);
}

const ORDER_CLAUSE_GOLDEN: &str = "\
Cards SortField false: n.sfld COLLATE NOCASE ASC, c.ord ASC, c.id ASC\n\
Cards SortField true: n.sfld COLLATE NOCASE DESC, c.ord DESC, c.id DESC\n\
Cards Question false: c.id ASC\n\
Cards Question true: c.id DESC\n\
Cards Answer false: c.id ASC\n\
Cards Answer true: c.id DESC\n\
Cards Deck false: RANK ASC, c.id ASC\n\
Cards Deck true: RANK DESC, c.id DESC\n\
Cards Due false: (CASE WHEN c.due > 1000000000 OR c.type = 0 THEN c.due ELSE (c.due - 0) * 86400 + 0 END) ASC, c.id ASC\n\
Cards Due true: (CASE WHEN c.due > 1000000000 OR c.type = 0 THEN c.due ELSE (c.due - 0) * 86400 + 0 END) DESC, c.id DESC\n\
Cards Interval false: c.ivl ASC, c.id ASC\n\
Cards Interval true: c.ivl DESC, c.id DESC\n\
Cards Ease false: (c.type = 0) ASC, c.factor ASC, c.id ASC\n\
Cards Ease true: (c.type = 0) DESC, c.factor DESC, c.id DESC\n\
Cards Stability false: (CASE WHEN json_valid(c.data) THEN json_extract(c.data, '$.s') END) ASC, c.id ASC\n\
Cards Stability true: (CASE WHEN json_valid(c.data) THEN json_extract(c.data, '$.s') END) DESC, c.id DESC\n\
Cards Retrievability false: (CASE WHEN json_valid(c.data) THEN json_extract(c.data, '$.s') END) ASC, c.id ASC\n\
Cards Retrievability true: (CASE WHEN json_valid(c.data) THEN json_extract(c.data, '$.s') END) DESC, c.id DESC\n\
Cards Reps false: c.reps ASC, c.id ASC\n\
Cards Reps true: c.reps DESC, c.id DESC\n\
Cards Lapses false: c.lapses ASC, c.id ASC\n\
Cards Lapses true: c.lapses DESC, c.id DESC\n\
Cards CardCreated false: n.id ASC, c.ord ASC, c.id ASC\n\
Cards CardCreated true: n.id DESC, c.ord DESC, c.id DESC\n\
Cards CardModified false: c.mod ASC, c.id ASC\n\
Cards CardModified true: c.mod DESC, c.id DESC\n\
Cards NoteModified false: n.mod ASC, c.id ASC\n\
Cards NoteModified true: n.mod DESC, c.id DESC\n\
Cards Notetype false: RANK ASC, c.id ASC\n\
Cards Notetype true: RANK DESC, c.id DESC\n\
Cards Template false: n.mid ASC, c.ord ASC, c.id ASC\n\
Cards Template true: n.mid DESC, c.ord DESC, c.id DESC\n\
Cards Tags false: n.tags ASC, c.id ASC\n\
Cards Tags true: n.tags DESC, c.id DESC\n\
Cards Position false: (c.type != 0) ASC, c.due ASC, c.id ASC\n\
Cards Position true: (c.type != 0) DESC, c.due DESC, c.id DESC\n\
Cards Flag false: (c.flags & 7) ASC, c.id ASC\n\
Cards Flag true: (c.flags & 7) DESC, c.id DESC\n\
Cards OriginalPosition false: (CASE WHEN json_valid(c.data) THEN json_extract(c.data, '$.pos') END) ASC, c.id ASC\n\
Cards OriginalPosition true: (CASE WHEN json_valid(c.data) THEN json_extract(c.data, '$.pos') END) DESC, c.id DESC\n\
Cards CardCount false: c.id ASC\n\
Cards CardCount true: c.id DESC\n\
Notes SortField false: n.sfld COLLATE NOCASE ASC, MIN(c.ord) ASC, n.id ASC\n\
Notes SortField true: n.sfld COLLATE NOCASE DESC, MIN(c.ord) DESC, n.id DESC\n\
Notes Question false: n.id ASC\n\
Notes Question true: n.id DESC\n\
Notes Answer false: n.id ASC\n\
Notes Answer true: n.id DESC\n\
Notes Deck false: MIN(RANK) ASC, n.id ASC\n\
Notes Deck true: MIN(RANK) DESC, n.id DESC\n\
Notes Due false: MIN(CASE WHEN c.odid = 0 AND c.type != 0 AND c.queue > 0 THEN (CASE WHEN c.due > 1000000000 OR c.type = 0 THEN c.due ELSE (c.due - 0) * 86400 + 0 END) END) ASC, n.id ASC\n\
Notes Due true: MIN(CASE WHEN c.odid = 0 AND c.type != 0 AND c.queue > 0 THEN (CASE WHEN c.due > 1000000000 OR c.type = 0 THEN c.due ELSE (c.due - 0) * 86400 + 0 END) END) DESC, n.id DESC\n\
Notes Interval false: MIN(c.ivl) ASC, n.id ASC\n\
Notes Interval true: MIN(c.ivl) DESC, n.id DESC\n\
Notes Ease false: MIN((c.type = 0)) ASC, MIN(c.factor) ASC, n.id ASC\n\
Notes Ease true: MIN((c.type = 0)) DESC, MIN(c.factor) DESC, n.id DESC\n\
Notes Stability false: MIN((CASE WHEN json_valid(c.data) THEN json_extract(c.data, '$.s') END)) ASC, n.id ASC\n\
Notes Stability true: MIN((CASE WHEN json_valid(c.data) THEN json_extract(c.data, '$.s') END)) DESC, n.id DESC\n\
Notes Retrievability false: MIN((CASE WHEN json_valid(c.data) THEN json_extract(c.data, '$.s') END)) ASC, n.id ASC\n\
Notes Retrievability true: MIN((CASE WHEN json_valid(c.data) THEN json_extract(c.data, '$.s') END)) DESC, n.id DESC\n\
Notes Reps false: MIN(c.reps) ASC, n.id ASC\n\
Notes Reps true: MIN(c.reps) DESC, n.id DESC\n\
Notes Lapses false: MIN(c.lapses) ASC, n.id ASC\n\
Notes Lapses true: MIN(c.lapses) DESC, n.id DESC\n\
Notes CardCreated false: n.id ASC, MIN(c.ord) ASC, n.id ASC\n\
Notes CardCreated true: n.id DESC, MIN(c.ord) DESC, n.id DESC\n\
Notes CardModified false: MIN(c.mod) ASC, n.id ASC\n\
Notes CardModified true: MIN(c.mod) DESC, n.id DESC\n\
Notes NoteModified false: n.mod ASC, n.id ASC\n\
Notes NoteModified true: n.mod DESC, n.id DESC\n\
Notes Notetype false: RANK ASC, n.id ASC\n\
Notes Notetype true: RANK DESC, n.id DESC\n\
Notes Template false: n.mid ASC, MIN(c.ord) ASC, n.id ASC\n\
Notes Template true: n.mid DESC, MIN(c.ord) DESC, n.id DESC\n\
Notes Tags false: n.tags ASC, n.id ASC\n\
Notes Tags true: n.tags DESC, n.id DESC\n\
Notes Position false: MIN((c.type != 0)) ASC, MIN(c.due) ASC, n.id ASC\n\
Notes Position true: MIN((c.type != 0)) DESC, MIN(c.due) DESC, n.id DESC\n\
Notes Flag false: MIN((c.flags & 7)) ASC, n.id ASC\n\
Notes Flag true: MIN((c.flags & 7)) DESC, n.id DESC\n\
Notes OriginalPosition false: MIN((CASE WHEN json_valid(c.data) THEN json_extract(c.data, '$.pos') END)) ASC, n.id ASC\n\
Notes OriginalPosition true: MIN((CASE WHEN json_valid(c.data) THEN json_extract(c.data, '$.pos') END)) DESC, n.id DESC\n\
Notes CardCount false: COUNT(c.id) ASC, n.id ASC\n\
Notes CardCount true: COUNT(c.id) DESC, n.id DESC\n";

/// Golden full `build_query` SQL (SELECT, FROM, WHERE, GROUP BY, ORDER BY) for every column and
/// mode, whole-collection search, ascending (BROWSER-INDEX-OF r1). Captured before the r1 perf
/// changes, which touch only the positions pass: the browser's own query must not change. The
/// Due lines changed on purpose in BROWSER-DUE-SORT-PARITY (ANALYSIS §17). The Notes lines'
/// group key changed on purpose in NOTES-FIRSTPAGE-BUDGET (`GROUP BY c.nid` for a search with no
/// note-side term; same groups, see `notes_group_by_cnid_matches_nid`).
#[test]
fn build_query_snapshot_every_column() {
    use super::sqlwriter::{SearchMode, build_query};
    let f = fixture();
    let nodes = super::parser::parse("").unwrap();
    let mut out = String::new();
    for mode in [SearchMode::Cards, SearchMode::Notes] {
        for column in EVERY_COLUMN {
            let order = SearchOrder::Column {
                column,
                reverse: false,
            };
            let (sql, args) = build_query(&f.col, &nodes, mode, &order).unwrap();
            assert!(args.is_empty(), "{mode:?} {column:?}");
            out.push_str(&format!("{mode:?} {column:?}: {sql}\n"));
        }
    }
    assert_eq!(out, BUILD_QUERY_GOLDEN);
}

const BUILD_QUERY_GOLDEN: &str = "\
Cards SortField: SELECT c.id FROM notes n CROSS JOIN cards c ON c.nid = n.id WHERE (true) ORDER BY n.sfld COLLATE NOCASE ASC, c.ord ASC, c.id ASC\n\
Cards Question: SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) ORDER BY c.id ASC\n\
Cards Answer: SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) ORDER BY c.id ASC\n\
Cards Deck: SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) ORDER BY (CASE c.did WHEN 1710084600005 THEN 0 WHEN 1 THEN 1 WHEN 1710084600004 THEN 2 WHEN 1710084600002 THEN 3 WHEN 1710084600003 THEN 4 ELSE 5 END) ASC, c.id ASC\n\
Cards Due: SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) ORDER BY (CASE WHEN c.due > 1000000000 OR c.type = 0 THEN c.due ELSE (c.due - 0) * 86400 + 1710084600 END) ASC, c.id ASC\n\
Cards Interval: SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) ORDER BY c.ivl ASC, c.id ASC\n\
Cards Ease: SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) ORDER BY (c.type = 0) ASC, c.factor ASC, c.id ASC\n\
Cards Stability: SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) ORDER BY (CASE WHEN json_valid(c.data) THEN json_extract(c.data, '$.s') END) ASC, c.id ASC\n\
Cards Retrievability: SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) ORDER BY (CASE WHEN json_valid(c.data) THEN json_extract(c.data, '$.s') END) ASC, c.id ASC\n\
Cards Reps: SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) ORDER BY c.reps ASC, c.id ASC\n\
Cards Lapses: SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) ORDER BY c.lapses ASC, c.id ASC\n\
Cards CardCreated: SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) ORDER BY n.id ASC, c.ord ASC, c.id ASC\n\
Cards CardModified: SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) ORDER BY c.mod ASC, c.id ASC\n\
Cards NoteModified: SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) ORDER BY n.mod ASC, c.id ASC\n\
Cards Notetype: SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) ORDER BY (CASE n.mid WHEN 1710084600000 THEN 0 WHEN 1710084600001 THEN 1 ELSE 2 END) ASC, c.id ASC\n\
Cards Template: SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) ORDER BY n.mid ASC, c.ord ASC, c.id ASC\n\
Cards Tags: SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) ORDER BY n.tags ASC, c.id ASC\n\
Cards Position: SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) ORDER BY (c.type != 0) ASC, c.due ASC, c.id ASC\n\
Cards Flag: SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) ORDER BY (c.flags & 7) ASC, c.id ASC\n\
Cards OriginalPosition: SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) ORDER BY (CASE WHEN json_valid(c.data) THEN json_extract(c.data, '$.pos') END) ASC, c.id ASC\n\
Cards CardCount: SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) ORDER BY c.id ASC\n\
Notes SortField: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY n.sfld COLLATE NOCASE ASC, MIN(c.ord) ASC, n.id ASC\n\
Notes Question: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY n.id ASC\n\
Notes Answer: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY n.id ASC\n\
Notes Deck: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY MIN((CASE c.did WHEN 1710084600005 THEN 0 WHEN 1 THEN 1 WHEN 1710084600004 THEN 2 WHEN 1710084600002 THEN 3 WHEN 1710084600003 THEN 4 ELSE 5 END)) ASC, n.id ASC\n\
Notes Due: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY MIN(CASE WHEN c.odid = 0 AND c.type != 0 AND c.queue > 0 THEN (CASE WHEN c.due > 1000000000 OR c.type = 0 THEN c.due ELSE (c.due - 0) * 86400 + 1710084600 END) END) ASC, n.id ASC\n\
Notes Interval: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY MIN(c.ivl) ASC, n.id ASC\n\
Notes Ease: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY MIN((c.type = 0)) ASC, MIN(c.factor) ASC, n.id ASC\n\
Notes Stability: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY MIN((CASE WHEN json_valid(c.data) THEN json_extract(c.data, '$.s') END)) ASC, n.id ASC\n\
Notes Retrievability: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY MIN((CASE WHEN json_valid(c.data) THEN json_extract(c.data, '$.s') END)) ASC, n.id ASC\n\
Notes Reps: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY MIN(c.reps) ASC, n.id ASC\n\
Notes Lapses: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY MIN(c.lapses) ASC, n.id ASC\n\
Notes CardCreated: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY n.id ASC, MIN(c.ord) ASC, n.id ASC\n\
Notes CardModified: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY MIN(c.mod) ASC, n.id ASC\n\
Notes NoteModified: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY n.mod ASC, n.id ASC\n\
Notes Notetype: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY (CASE n.mid WHEN 1710084600000 THEN 0 WHEN 1710084600001 THEN 1 ELSE 2 END) ASC, n.id ASC\n\
Notes Template: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY n.mid ASC, MIN(c.ord) ASC, n.id ASC\n\
Notes Tags: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY n.tags ASC, n.id ASC\n\
Notes Position: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY MIN((c.type != 0)) ASC, MIN(c.due) ASC, n.id ASC\n\
Notes Flag: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY MIN((c.flags & 7)) ASC, n.id ASC\n\
Notes OriginalPosition: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY MIN((CASE WHEN json_valid(c.data) THEN json_extract(c.data, '$.pos') END)) ASC, n.id ASC\n\
Notes CardCount: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY COUNT(c.id) ASC, n.id ASC\n";

/// The positions pass reads each key once per target. A computed Cards key (name rank, JSON)
/// must run in a co-routine, so it is computed once per row and not once per reference
/// (BROWSER-INDEX-OF r1: 8 ids by deck went from 35.4M to 17.7M VM steps at 200k cards).
/// Plain Cards keys stay flattened (copying them costs more than re-reading).
#[test]
fn keyed_rows_source_computes_costly_keys_once() {
    use super::sqlwriter::{SearchMode, build_keyed_query};
    let f = fixture();
    let nodes = super::parser::parse("").unwrap();
    for (mode, column, once) in [
        (SearchMode::Cards, BrowserColumn::Deck, true),
        (SearchMode::Cards, BrowserColumn::Notetype, true),
        (SearchMode::Cards, BrowserColumn::Stability, true),
        (SearchMode::Cards, BrowserColumn::OriginalPosition, true),
        (SearchMode::Cards, BrowserColumn::SortField, false),
        (SearchMode::Cards, BrowserColumn::Due, false),
        // A Notes search's `GROUP BY` subquery is never flattened.
        (SearchMode::Notes, BrowserColumn::Deck, true),
        (SearchMode::Notes, BrowserColumn::SortField, true),
    ] {
        let keyed = build_keyed_query(&f.col, &nodes, mode, column).unwrap();
        let sql = format!(
            "EXPLAIN QUERY PLAN SELECT COUNT(*), SUM(+r.k0 IS NULL), SUM(+r.k0 = 1) FROM {}",
            keyed.rows_source()
        );
        let mut stmt = f.col.storage.db().prepare(&sql).unwrap();
        let plan: Vec<String> = stmt
            .query_map([], |row| row.get::<_, String>(3))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        let co_routine = plan.iter().any(|line| line.starts_with("CO-ROUTINE r"));
        assert_eq!(co_routine, once, "{mode:?} {column:?}: {plan:?}");
    }
}

/// Searches with no note-side term: the notes-mode group key may be `c.nid`.
const CARD_ONLY_SEARCHES: [&str; 12] = [
    "",
    "is:due",
    "deck:Spanish",
    "flag:1",
    "prop:ivl>3",
    "is:suspended",
    "is:learn",
    "-is:new",
    "card:2",
    "deck:filtered",
    "added:1 OR rated:1",
    "is:review (flag:2 OR is:buried)",
];

/// NOTES-FIRSTPAGE-BUDGET (R52): a notes-mode search groups by `c.nid` (walks the covering
/// `ix_cards_nid`, never scans the wide notes rows) unless it has a note-side term, which keeps
/// `GROUP BY n.id` so SQLite can still drive from a notes index. Cards mode has no `GROUP BY`.
#[test]
fn notes_group_key_choice() {
    use super::sqlwriter::{SearchMode, build_keyed_query, build_query};
    let f = fixture();
    let basic = f.col.get_notetype_by_name("Basic").unwrap().unwrap().id.0;
    let note_side = [
        "note:Basic".to_string(),
        format!("mid:{basic}"),
        "front:x".into(),
        "word".into(),
        "tag:x".into(),
        "-tag:x".into(),
        "tag:none".into(),
        format!("nid:{}", f.n_hola),
        "\"card:Card 1\"".into(),
        "edited:1".into(),
        format!("dupe:{basic},hola"),
        "re:h.la".into(),
        "nc:cafe".into(),
        "w:hola".into(),
        "sc:secret".into(),
        "deck:Spanish tag:x".into(),
        "is:due OR (flag:1 -front:x)".into(),
    ];
    let cases = CARD_ONLY_SEARCHES
        .iter()
        .map(|s| (s.to_string(), "c.nid"))
        .chain(note_side.into_iter().map(|s| (s, "n.id")));
    for (search, key) in cases {
        let nodes = super::parser::parse(&search).unwrap();
        let group_by = format!(" GROUP BY {key}");
        for column in [BrowserColumn::Due, BrowserColumn::SortField] {
            let order = SearchOrder::Column {
                column,
                reverse: false,
            };
            let (sql, _) = build_query(&f.col, &nodes, SearchMode::Notes, &order).unwrap();
            assert!(sql.contains(&group_by), "{search:?} {column:?}: {sql}");
            let (sql, _) = build_query(&f.col, &nodes, SearchMode::Cards, &order).unwrap();
            assert!(!sql.contains("GROUP BY"), "{search:?} cards: {sql}");
            let keyed = build_keyed_query(&f.col, &nodes, SearchMode::Notes, column).unwrap();
            assert!(
                keyed.sql(None).ends_with(&group_by),
                "{search:?} {column:?} keyed"
            );
            assert!(
                keyed.sql(Some(&[f.n_hola])).ends_with(&group_by),
                "{search:?} {column:?} keyed filter"
            );
        }
    }
}

/// Every row of `sql`, each column as a SQLite value.
fn query_rows(f: &Fx, sql: &str, args: &[String]) -> Vec<Vec<rusqlite::types::Value>> {
    let mut stmt = f.col.storage.db().prepare(sql).unwrap();
    let width = stmt.column_count();
    stmt.query_map(rusqlite::params_from_iter(args.iter()), |row| {
        (0..width).map(|i| row.get(i)).collect()
    })
    .unwrap()
    .collect::<Result<_, _>>()
    .unwrap()
}

/// `c.nid = n.id` in the join, so `GROUP BY c.nid` forms the same groups (and aggregates) as
/// `GROUP BY n.id` (NOTES-FIRSTPAGE-BUDGET). Differential, on multi-card, filtered, suspended,
/// buried and learning cards: every column × direction × card-only search returns the same
/// ordered ids, and the keyed (index_of) query the same id + key rows, whole or filtered.
#[test]
fn notes_group_by_cnid_matches_nid() {
    use super::sqlwriter::{SearchMode, build_keyed_query, build_query};
    let f = fixture();
    let to_nid = |sql: &str| sql.replace(" GROUP BY c.nid", " GROUP BY n.id");
    let by_id = |mut rows: Vec<Vec<rusqlite::types::Value>>| {
        rows.sort_by_key(|row| match row[0] {
            rusqlite::types::Value::Integer(id) => id,
            _ => panic!("id column"),
        });
        rows
    };
    let filter = [f.n_hola, f.n_naive, f.n_cafe];
    let mut non_empty = 0;
    for search in CARD_ONLY_SEARCHES {
        let nodes = super::parser::parse(search).unwrap();
        for column in EVERY_COLUMN {
            for reverse in [false, true] {
                let order = SearchOrder::Column { column, reverse };
                let (sql, args) = build_query(&f.col, &nodes, SearchMode::Notes, &order).unwrap();
                let got = query_rows(&f, &sql, &args);
                assert_eq!(
                    got,
                    query_rows(&f, &to_nid(&sql), &args),
                    "{search:?} {column:?} reverse={reverse}"
                );
                non_empty += usize::from(!got.is_empty());
            }
            let keyed = build_keyed_query(&f.col, &nodes, SearchMode::Notes, column).unwrap();
            for sql in [keyed.sql(None), keyed.sql(Some(&filter))] {
                assert_eq!(
                    by_id(query_rows(&f, &sql, &keyed.args)),
                    by_id(query_rows(&f, &to_nid(&sql), &keyed.args)),
                    "{search:?} {column:?} keyed: {sql}"
                );
            }
        }
    }
    // Most of the searches match something, so the comparison is not vacuous.
    assert!(non_empty >= 10 * EVERY_COLUMN.len() * 2, "{non_empty}");
}

/// The orders the notes-driven form covers (None, Created both ways, Filtered) plus one it
/// leaves on the join (Due).
fn notes_driven_orders() -> [SearchOrder; 5] {
    [
        SearchOrder::None,
        SearchOrder::Column {
            column: BrowserColumn::CardCreated,
            reverse: false,
        },
        SearchOrder::Column {
            column: BrowserColumn::CardCreated,
            reverse: true,
        },
        SearchOrder::Filtered(FilteredSearchOrder::Lapses),
        SearchOrder::Column {
            column: BrowserColumn::Due,
            reverse: false,
        },
    ]
}

/// `fixture()` plus an untagged Basic note with no cards (the join never returns it).
fn fixture_with_cardless_note() -> (Fx, i64) {
    let mut f = fixture();
    let basic = f.col.get_notetype_by_name("Basic").unwrap().unwrap().id;
    let (cardless, _) = note(&mut f.col, basic, &["hola", "lonely"], &[], vec![]);
    (f, cardless)
}

/// Searches for the notes-driven differential: note-only terms alone, in an OR and under NOT,
/// a top-level OR (the parentheses), the Both term, card-only and mixed searches.
fn notes_driven_searches(f: &Fx) -> Vec<String> {
    let basic = f.col.get_notetype_by_name("Basic").unwrap().unwrap().id.0;
    vec![
        format!("mid:{basic}"),
        "note:Basic".into(),
        "note:Vocab".into(),
        format!("nid:{}", f.n_hola),
        format!("nid:{},{}", f.n_hola, f.n_cafe),
        format!("nid:{} OR tag:none", f.n_comer),
        format!("-nid:{}", f.n_hola),
        "tag:none".into(),
        "-tag:x".into(),
        "tag:none OR note:Vocab".into(),
        "front:*o*".into(),
        "front:x".into(),
        "hola".into(),
        "re:h.la".into(),
        format!("dupe:{basic},hola"),
        "edited:1".into(),
        "-edited:1".into(),
        "w:hola OR nc:cafe".into(),
        "sc:secret".into(),
        "\"card:Card 1\"".into(),
        "deck:Spanish".into(),
        "is:due".into(),
        "prop:ivl>3".into(),
        format!("cid:{}", f.hola_new),
        "tag:spanish* deck:Spanish".into(),
        "note:Basic OR is:suspended".into(),
        "deck:French".into(),
        String::new(),
    ]
}

fn ids_of(f: &Fx, sql: &str, args: &[String]) -> Vec<i64> {
    let mut stmt = f.col.storage.db().prepare(sql).unwrap();
    stmt.query_map(rusqlite::params_from_iter(args.iter()), |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

/// NOTES-FILTER-ALL-BUDGET (R53): the notes-driven form (`FROM notes … AND EXISTS(card)`)
/// returns the same notes, in the same order, and the same count as the join, for every
/// search and order, with and without `sqlite_stat1`. The collection has multi-card notes, a
/// note with no cards, two notetypes and filtered, suspended, buried and learning cards.
#[test]
fn notes_driven_matches_join() {
    use super::sqlwriter::{SearchMode, build_query_with};
    let (f, cardless) = fixture_with_cardless_note();
    let mut compared = 0;
    let mut driven = 0;
    for with_stats in [false, true] {
        if with_stats {
            assert!(f.col.storage.refresh_planner_stats(true).unwrap());
        }
        for search in notes_driven_searches(&f) {
            let nodes = super::parser::parse(&search).unwrap();
            for order in notes_driven_orders() {
                let case = format!("{search:?} {order:?} stats={with_stats}");
                let (join_sql, join_args) =
                    build_query_with(&f.col, &nodes, SearchMode::Notes, &order, false).unwrap();
                let (sql, args) =
                    build_query_with(&f.col, &nodes, SearchMode::Notes, &order, true).unwrap();
                driven += usize::from(sql.contains("EXISTS"));
                let mut want = ids_of(&f, &join_sql, &join_args);
                let mut got = ids_of(&f, &sql, &args);
                assert!(!got.contains(&cardless), "{case}: {sql}");
                if order == SearchOrder::None {
                    want.sort_unstable();
                    got.sort_unstable();
                }
                assert_eq!(got, want, "{case}: {sql}");
                let count = |sql: &str, args: &[String]| -> u32 {
                    f.col
                        .storage
                        .db()
                        .query_row(
                            &format!("SELECT COUNT(*) FROM ({sql})"),
                            rusqlite::params_from_iter(args.iter()),
                            |row| row.get(0),
                        )
                        .unwrap()
                };
                let total = count(&join_sql, &join_args);
                assert_eq!(count(&sql, &args), total, "{case} count");
                // The browser's paged path (page + count) takes the notes-driven form.
                let (page, page_total) = f
                    .col
                    .search_ids_page(&search, SearchMode::Notes, &order, 0, 2)
                    .unwrap();
                assert_eq!(page_total, total, "{case} page count");
                if order == SearchOrder::None {
                    assert!(page.iter().all(|id| want.contains(id)), "{case} page");
                    assert_eq!(page.len(), want.len().min(2), "{case} page");
                } else {
                    assert_eq!(page, want[..want.len().min(2)], "{case} page");
                }
                compared += usize::from(!want.is_empty());
            }
        }
    }
    // Not vacuous: most comparisons match notes, and many take the notes-driven form.
    assert!(compared >= 100, "{compared}");
    assert!(driven >= 2 * 18 * 4, "{driven}");
}

/// Which table each term kind reads (`term_side`), and which searches take the notes-driven
/// form: notes mode, notes-only terms, ordered by None, Created or Filtered.
#[test]
fn term_side_choice() {
    use super::parser::{Node, SearchNode};
    use super::sqlwriter::{SearchMode, TermSide, build_query, term_side};
    fn first_term(nodes: &[Node]) -> Option<&SearchNode> {
        nodes.iter().find_map(|node| match node {
            Node::Search(term) => Some(term),
            Node::Not(inner) => first_term(std::slice::from_ref(inner.as_ref())),
            Node::Group(inner) => first_term(inner),
            Node::And | Node::Or => None,
        })
    }
    let f = fixture();
    let basic = f.col.get_notetype_by_name("Basic").unwrap().unwrap().id.0;
    let sides: Vec<(String, TermSide)> = vec![
        ("hola".into(), TermSide::Notes),
        ("front:x".into(), TermSide::Notes),
        ("edited:1".into(), TermSide::Notes),
        (format!("mid:{basic}"), TermSide::Notes),
        ("note:Basic".into(), TermSide::Notes),
        ("tag:x".into(), TermSide::Notes),
        (format!("dupe:{basic},hola"), TermSide::Notes),
        (format!("nid:{}", f.n_hola), TermSide::Notes),
        ("re:h.la".into(), TermSide::Notes),
        ("nc:cafe".into(), TermSide::Notes),
        ("w:hola".into(), TermSide::Notes),
        ("sc:secret".into(), TermSide::Notes),
        ("\"card:Card 1\"".into(), TermSide::Both),
        ("card:2".into(), TermSide::Cards),
        (String::new(), TermSide::Cards),
        ("deck:*".into(), TermSide::Cards),
        ("added:1".into(), TermSide::Cards),
        ("introduced:1".into(), TermSide::Cards),
        ("rated:1".into(), TermSide::Cards),
        ("deck:Spanish".into(), TermSide::Cards),
        ("preset:Default".into(), TermSide::Cards),
        ("is:due".into(), TermSide::Cards),
        ("flag:1".into(), TermSide::Cards),
        (format!("cid:{}", f.hola_new), TermSide::Cards),
        ("prop:ivl>3".into(), TermSide::Cards),
        ("has-cd:v".into(), TermSide::Cards),
    ];
    for (search, side) in &sides {
        let nodes = super::parser::parse(search).unwrap();
        let term = first_term(&nodes).unwrap_or_else(|| panic!("{search:?}"));
        assert_eq!(term_side(term), *side, "{search:?}");
    }
    let driven_searches = [
        format!("mid:{basic}"),
        "tag:none OR note:Vocab".into(),
        format!("-nid:{}", f.n_hola),
        "front:x -tag:x".into(),
    ];
    let join_searches = [
        String::new(),
        "\"card:Card 1\"".into(),
        "deck:Spanish".into(),
        "note:Basic is:due".into(),
        "note:Basic OR deck:*".into(),
    ];
    let orders = notes_driven_orders();
    let driven_orders = &orders[..4];
    let cases = driven_searches
        .iter()
        .map(|s| (s, true))
        .chain(join_searches.iter().map(|s| (s, false)));
    for (search, driven) in cases {
        let nodes = super::parser::parse(search).unwrap();
        for order in &orders {
            let (sql, _) = build_query(&f.col, &nodes, SearchMode::Notes, order).unwrap();
            let want = driven && driven_orders.contains(order);
            assert_eq!(
                sql.starts_with("SELECT n.id FROM notes n WHERE ("),
                want,
                "{search:?} {order:?}: {sql}"
            );
            assert_eq!(
                !sql.contains("GROUP BY"),
                want,
                "{search:?} {order:?}: {sql}"
            );
            let (sql, _) = build_query(&f.col, &nodes, SearchMode::Cards, order).unwrap();
            assert!(!sql.contains("EXISTS"), "{search:?} cards: {sql}");
        }
    }
}

/// The count of a notes-only search (`mid:` over every note, R53) reads notes and probes
/// `ix_cards_nid` per note through EXISTS: no join aggregate, with and without `sqlite_stat1`.
#[test]
fn notes_only_count_plan_uses_exists() {
    use super::sqlwriter::{SearchMode, build_query};
    let (f, _) = fixture_with_cardless_note();
    let basic = f.col.get_notetype_by_name("Basic").unwrap().unwrap().id.0;
    let nodes = super::parser::parse(&format!("mid:{basic}")).unwrap();
    let (sql, args) = build_query(&f.col, &nodes, SearchMode::Notes, &SearchOrder::None).unwrap();
    for with_stats in [false, true] {
        if with_stats {
            assert!(f.col.storage.refresh_planner_stats(true).unwrap());
        }
        let mut stmt = f
            .col
            .storage
            .db()
            .prepare(&format!("EXPLAIN QUERY PLAN SELECT COUNT(*) FROM ({sql})"))
            .unwrap();
        let plan: Vec<String> = stmt
            .query_map(rusqlite::params_from_iter(args.iter()), |row| {
                row.get::<_, String>(3)
            })
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        let text = plan.join(" | ");
        assert!(!text.contains("GROUP BY"), "stats={with_stats}: {text}");
        assert!(!text.contains("CO-ROUTINE"), "stats={with_stats}: {text}");
        assert!(text.contains("ix_cards_nid"), "stats={with_stats}: {text}");
        assert!(text.contains("EXISTS"), "stats={with_stats}: {text}");
    }
}
