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
use crate::scheduler::timing::SchedTimingToday;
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
    // `sc:` searches cloze note types only (anki-ref `rslib/src/search/sqlwriter.rs:243-252`):
    // the naive note is a Vocab note, so it is skipped (cloze notes: `sc_only_matches_*`).
    assert_eq!(f.cards("sc:secret*100"), Vec::<i64>::new());
    // Plain text sees the cloze markup.
    assert_eq!(f.cards(r#""secret 100%""#), Vec::<i64>::new());
    assert_eq!(f.cards(r#""sc:secret 100%""#), Vec::<i64>::new());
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

/// Sets columns of one card behind the API.
fn set_card(f: &Fx, id: i64, set: &str) {
    let sql = format!("UPDATE cards SET {set} WHERE id = {id}");
    assert_eq!(f.col.storage.db().execute(&sql, []).unwrap(), 1);
}

/// BROWSER-SORT (finding 32): `is:learn` reads the card type (Learn or Relearn), as Anki
/// (anki-ref `rslib/src/search/sqlwriter.rs:470-475`), so a suspended or buried learning card is
/// still one, and `-is:learn` leaves it out.
#[test]
fn is_learn_keeps_suspended_and_buried_cards() {
    let mut f = fixture();
    let rest: Vec<i64> = f
        .all_cards()
        .into_iter()
        .filter(|id| *id != f.comer_learn)
        .collect();
    for queue in [1, 3, -1, -2, -3] {
        set_card(&f, f.comer_learn, &format!("queue = {queue}"));
        assert_eq!(f.cards("is:learn"), vec![f.comer_learn], "queue {queue}");
        assert_eq!(f.cards("-is:learn"), rest, "queue {queue}");
    }
    set_card(&f, f.comer_learn, "queue = -1");
    assert_eq!(f.cards("is:learn is:suspended"), vec![f.comer_learn]);
    // A relearning card is both learning and review.
    set_card(&f, f.cafe_susp, "type = 3");
    let both = sorted(&[f.comer_learn, f.cafe_susp]);
    assert_eq!(f.cards("is:learn"), both);
    assert!(f.cards("is:review").contains(&f.cafe_susp));
}

/// BROWSER-SORT (finding 34): `is:due` compares the card's current due, as Anki (anki-ref
/// `rslib/src/search/sqlwriter.rs:483-497`). A card gathered ahead into a filtered deck has a
/// negative due there, so it is due now whatever its original due.
#[test]
fn is_due_reads_the_current_due() {
    let mut f = fixture();
    let today = f.col.timing_today().unwrap().days_elapsed;
    let others = sorted(&[f.hola_rev, f.comer_learn]);
    let with_naive = sorted(&[f.hola_rev, f.comer_learn, f.naive_filtered]);
    let id = f.naive_filtered;
    set_card(&f, id, &format!("due = -100000, odue = {}", today + 30));
    assert_eq!(f.cards("is:due"), with_naive);
    set_card(&f, id, &format!("due = {}, odue = {today}", today + 1));
    assert_eq!(f.cards("is:due"), others);
    // The learning and preview queues compare a timestamp.
    for (due, want) in [(NOW - 1, &with_naive), (NOW + DAY, &others)] {
        set_card(&f, id, &format!("queue = 4, due = {due}, odue = {today}"));
        assert_eq!(&f.cards("is:due"), want, "{due}");
    }
}

/// BROWSER-SORT (finding 34): `prop:pos` compares the position a new card had before it moved
/// into a filtered deck, as Anki (anki-ref `rslib/src/search/sqlwriter.rs:398-405`).
#[test]
fn prop_pos_reads_the_original_position() {
    let mut f = fixture();
    set_card(&f, f.dupe_new, "odid = did, odue = 6, due = -99999");
    assert_eq!(f.cards("prop:pos=6"), vec![f.dupe_new]);
    assert_eq!(f.cards("prop:pos<=5"), vec![f.hola_new]);
    assert_eq!(f.cards("prop:pos>=5"), sorted(&[f.hola_new, f.dupe_new]));
}

/// BROWSER-SORT (finding 33): `prop:r` is false for a new card, not unknown, so its negation
/// keeps new cards, as Anki (anki-ref `rslib/src/search/sqlwriter.rs:436-447`). A studied card
/// with no memory state is unknown either way, in Anki too.
#[test]
fn negated_prop_r_keeps_new_cards() {
    let mut f = fixture();
    // hola_rev's retrievability is about 0.92; the other studied cards have no memory state.
    let new = sorted(&[f.hola_new, f.dupe_new]);
    assert_eq!(f.cards("prop:r>0.9"), vec![f.hola_rev]);
    assert_eq!(f.cards("-prop:r>0.9"), new);
    let with_rev = sorted(&[f.hola_new, f.dupe_new, f.hola_rev]);
    assert_eq!(f.cards("-prop:r<0.9"), with_rev);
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

/// HOST-WIRE: the exact searches Add's Show Duplicates writes (`features/add/api.ts`
/// `duplicatesSearch`; `duplicates-search.test.ts` checks it against the same file) find the note
/// they were written for, and only it.
#[test]
fn add_window_duplicate_searches_find_their_note() {
    let cases: serde_json::Value = serde_json::from_str(include_str!(
        "../../tests/fixtures/add_duplicates_search.json"
    ))
    .unwrap();
    let cases: Vec<(&str, &str)> = cases
        .as_array()
        .unwrap()
        .iter()
        .map(|c| {
            (
                c["firstField"].as_str().unwrap(),
                c["search"].as_str().unwrap(),
            )
        })
        .collect();
    assert!(cases.len() >= 6);
    let mut f = fixture();
    let ntid = f.col.get_notetype_by_name("Basic").unwrap().unwrap().id;
    let ids: Vec<i64> = cases
        .iter()
        .map(|(first, _)| {
            let mut note = Note {
                notetype_id: ntid,
                fields: vec![(*first).to_string(), String::new()],
                ..Note::default()
            };
            f.col.add_note(&mut note, f.spanish).unwrap();
            note.id.0
        })
        .collect();
    for ((first, search), id) in cases.iter().zip(ids) {
        let search = search.replace("$NTID", &ntid.0.to_string());
        assert_eq!(f.notes(&search), vec![id], "{first}: {search}");
    }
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
/// purpose in BROWSER-DUE-SORT-PARITY (Anki's one-timeline key, ANALYSIS §17), and the Notes Due
/// DESC tie-break in NOTES-DUE-SORT-EXACT (no-due notes in ascending id order, the order a port
/// of Anki's query gives on the bundled SQLite; ANALYSIS §17). BROWSER-SORT: Retrievability by the
/// retrievability (it pinned the stability; Anki `rslib/src/search/mod.rs:381-388`), and Notes
/// Interval, Ease, Stability, Retrievability, Reps, Lapses and CardModified by the aggregate the
/// cell shows, with the FSRS values read by `fsrs_variable` (they pinned `MIN`; Anki `note_{interval,ease,reps,lapses}_order.sql`,
/// `card_mod_order.sql`). This one has FSRS off; `build_query_snapshot_every_column` has it on.
#[test]
fn order_clause_snapshot_every_column() {
    use super::sqlwriter::{SearchMode, SortContext, order_clause};
    let ctx = SortContext {
        timing: SchedTimingToday {
            now: TimestampSecs(0),
            days_elapsed: 0,
            next_day_at: TimestampSecs(0),
        },
        fsrs: false,
        rank: Some("RANK".into()),
    };
    let mut out = String::new();
    for mode in [SearchMode::Cards, SearchMode::Notes] {
        for column in EVERY_COLUMN {
            for reverse in [false, true] {
                let order = SearchOrder::Column { column, reverse };
                let clause = order_clause(&order, mode, &ctx);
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
Cards Stability false: fsrs_variable(c.data, 's') ASC, c.id ASC\n\
Cards Stability true: fsrs_variable(c.data, 's') DESC, c.id DESC\n\
Cards Retrievability false: fsrs_retrievability(c.data, (CASE WHEN c.odue != 0 THEN c.odue ELSE c.due END), c.ivl, 0, 0, 0) ASC, c.id ASC\n\
Cards Retrievability true: fsrs_retrievability(c.data, (CASE WHEN c.odue != 0 THEN c.odue ELSE c.due END), c.ivl, 0, 0, 0) DESC, c.id DESC\n\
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
Notes Deck false: COUNT(DISTINCT c.did) ASC, MIN(RANK) ASC, n.id ASC\n\
Notes Deck true: COUNT(DISTINCT c.did) DESC, MIN(RANK) DESC, n.id DESC\n\
Notes Due false: MIN(CASE WHEN c.odid = 0 AND c.type != 0 AND c.queue > 0 THEN (CASE WHEN c.due > 1000000000 OR c.type = 0 THEN c.due ELSE (c.due - 0) * 86400 + 0 END) END) ASC, n.id ASC\n\
Notes Due true: MIN(CASE WHEN c.odid = 0 AND c.type != 0 AND c.queue > 0 THEN (CASE WHEN c.due > 1000000000 OR c.type = 0 THEN c.due ELSE (c.due - 0) * 86400 + 0 END) END) DESC, (CASE WHEN MIN(CASE WHEN c.odid = 0 AND c.type != 0 AND c.queue > 0 THEN (CASE WHEN c.due > 1000000000 OR c.type = 0 THEN c.due ELSE (c.due - 0) * 86400 + 0 END) END) IS NULL THEN -n.id ELSE n.id END) DESC\n\
Notes Interval false: AVG(CASE WHEN c.type IN (2, 3) THEN c.ivl END) ASC, n.id ASC\n\
Notes Interval true: AVG(CASE WHEN c.type IN (2, 3) THEN c.ivl END) DESC, (CASE WHEN AVG(CASE WHEN c.type IN (2, 3) THEN c.ivl END) IS NULL THEN -n.id ELSE n.id END) DESC\n\
Notes Ease false: AVG(CASE WHEN c.type != 0 THEN c.factor END) ASC, n.id ASC\n\
Notes Ease true: AVG(CASE WHEN c.type != 0 THEN c.factor END) DESC, (CASE WHEN AVG(CASE WHEN c.type != 0 THEN c.factor END) IS NULL THEN -n.id ELSE n.id END) DESC\n\
Notes Stability false: AVG(CASE WHEN c.type != 0 THEN fsrs_variable(c.data, 's') END) ASC, n.id ASC\n\
Notes Stability true: AVG(CASE WHEN c.type != 0 THEN fsrs_variable(c.data, 's') END) DESC, (CASE WHEN AVG(CASE WHEN c.type != 0 THEN fsrs_variable(c.data, 's') END) IS NULL THEN -n.id ELSE n.id END) DESC\n\
Notes Retrievability false: AVG(CASE WHEN c.type != 0 THEN fsrs_retrievability(c.data, (CASE WHEN c.odue != 0 THEN c.odue ELSE c.due END), c.ivl, 0, 0, 0) END) ASC, n.id ASC\n\
Notes Retrievability true: AVG(CASE WHEN c.type != 0 THEN fsrs_retrievability(c.data, (CASE WHEN c.odue != 0 THEN c.odue ELSE c.due END), c.ivl, 0, 0, 0) END) DESC, (CASE WHEN AVG(CASE WHEN c.type != 0 THEN fsrs_retrievability(c.data, (CASE WHEN c.odue != 0 THEN c.odue ELSE c.due END), c.ivl, 0, 0, 0) END) IS NULL THEN -n.id ELSE n.id END) DESC\n\
Notes Reps false: SUM(c.reps) ASC, n.id ASC\n\
Notes Reps true: SUM(c.reps) DESC, n.id DESC\n\
Notes Lapses false: SUM(c.lapses) ASC, n.id ASC\n\
Notes Lapses true: SUM(c.lapses) DESC, n.id DESC\n\
Notes CardCreated false: n.id ASC, MIN(c.ord) ASC, n.id ASC\n\
Notes CardCreated true: n.id DESC, MIN(c.ord) DESC, n.id DESC\n\
Notes CardModified false: MAX(c.mod) ASC, n.id ASC\n\
Notes CardModified true: MAX(c.mod) DESC, n.id DESC\n\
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
/// note-side term; same groups, see `notes_group_by_cnid_matches_nid`). BROWSER-SORT changed the
/// same columns as in `order_clause_snapshot_every_column`, plus Ease, which is the difficulty
/// here: the fixture has FSRS on (Anki's Difficulty column, `rslib/src/search/mod.rs:380`).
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
Cards Ease: SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) ORDER BY fsrs_variable(c.data, 'd') ASC, c.id ASC\n\
Cards Stability: SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) ORDER BY fsrs_variable(c.data, 's') ASC, c.id ASC\n\
Cards Retrievability: SELECT c.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) ORDER BY fsrs_retrievability(c.data, (CASE WHEN c.odue != 0 THEN c.odue ELSE c.due END), c.ivl, 0, 1710129600, 1710084600) ASC, c.id ASC\n\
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
Notes Deck: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY COUNT(DISTINCT c.did) ASC, MIN((CASE c.did WHEN 1710084600005 THEN 0 WHEN 1 THEN 1 WHEN 1710084600004 THEN 2 WHEN 1710084600002 THEN 3 WHEN 1710084600003 THEN 4 ELSE 5 END)) ASC, n.id ASC\n\
Notes Due: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY MIN(CASE WHEN c.odid = 0 AND c.type != 0 AND c.queue > 0 THEN (CASE WHEN c.due > 1000000000 OR c.type = 0 THEN c.due ELSE (c.due - 0) * 86400 + 1710084600 END) END) ASC, n.id ASC\n\
Notes Interval: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY AVG(CASE WHEN c.type IN (2, 3) THEN c.ivl END) ASC, n.id ASC\n\
Notes Ease: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY AVG(CASE WHEN c.type != 0 THEN fsrs_variable(c.data, 'd') END) ASC, n.id ASC\n\
Notes Stability: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY AVG(CASE WHEN c.type != 0 THEN fsrs_variable(c.data, 's') END) ASC, n.id ASC\n\
Notes Retrievability: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY AVG(CASE WHEN c.type != 0 THEN fsrs_retrievability(c.data, (CASE WHEN c.odue != 0 THEN c.odue ELSE c.due END), c.ivl, 0, 1710129600, 1710084600) END) ASC, n.id ASC\n\
Notes Reps: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY SUM(c.reps) ASC, n.id ASC\n\
Notes Lapses: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY SUM(c.lapses) ASC, n.id ASC\n\
Notes CardCreated: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY n.id ASC, MIN(c.ord) ASC, n.id ASC\n\
Notes CardModified: SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) GROUP BY c.nid ORDER BY MAX(c.mod) ASC, n.id ASC\n\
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
        (SearchMode::Cards, BrowserColumn::Retrievability, true),
        // FSRS is on in a new collection: the difficulty.
        (SearchMode::Cards, BrowserColumn::Ease, true),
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
    use super::sqlwriter::{
        OnePassForm, SearchMode, build_keyed_query, build_query, force_one_pass_form,
    };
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
    // The searches with a card-side term: only these may take a one-pass Due form.
    let card_side: Vec<String> = CARD_ONLY_SEARCHES
        .iter()
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .chain([
            "\"card:Card 1\"".to_string(),
            "deck:Spanish tag:x".into(),
            "is:due OR (flag:1 -front:x)".into(),
        ])
        .collect();
    let cases: Vec<(String, &str)> = CARD_ONLY_SEARCHES
        .iter()
        .map(|s| (s.to_string(), "c.nid"))
        .chain(note_side.into_iter().map(|s| (s, "n.id")))
        .collect();
    // NOTES-DUE-SORT-EXACT r2: both one-pass forms, forced.
    for form in [OnePassForm::MatchingNotes, OnePassForm::Having] {
        let _forced = force_one_pass_form(Some(form));
        for (search, key) in &cases {
            let search = search.as_str();
            let nodes = super::parser::parse(search).unwrap();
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
                // NOTES-DUE-SORT-EXACT: every keyed form ends with its group key, except the
                // `HAVING` one-pass form, which adds its match after it; that is allowed only for a
                // Due search with a card-side term (`one_pass_choice` pins the whole form).
                let having_allowed = form == OnePassForm::Having
                    && column == BrowserColumn::Due
                    && card_side.iter().any(|s| s == search);
                let ends_with_group = |sql: &str| {
                    sql.ends_with(&group_by)
                        || (having_allowed
                            && sql.contains(&format!("{group_by} HAVING MAX(("))
                            && sql.ends_with(") IS TRUE)"))
                };
                let sql = keyed.sql(None);
                assert!(
                    ends_with_group(&sql),
                    "{search:?} {column:?} {form:?} keyed: {sql}"
                );
                let sql = keyed.sql(Some(&[f.n_hola]));
                assert!(
                    ends_with_group(&sql),
                    "{search:?} {column:?} {form:?} keyed filter: {sql}"
                );
            }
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

/// PERF-CORE: reading the cards first (`CROSS JOIN`) gives the same cards, in the same order, and
/// the same count as the join SQLite orders itself, for every column. A card without a note
/// stays out of both.
#[test]
fn cards_first_matches_join() {
    use super::sqlwriter::{SearchMode, build_query};
    let f = fixture();
    f.col
        .storage
        .db()
        .execute(
            "INSERT INTO cards SELECT id + 1000000, nid + 1000000, did, ord, mod, usn, type, queue, \
             due, ivl, factor, reps, lapses, left, odue, odid, flags, data FROM cards",
            [],
        )
        .unwrap();
    let mut searches = notes_driven_searches(&f);
    searches.extend(["is:due OR is:new", "-is:new", "is:due -hola"].map(String::from));
    let columns = f.col.browser_columns();
    let mut cards_first = 0;
    for search in &searches {
        let nodes = super::parser::parse(search).unwrap();
        for column in columns.iter().map(|c| c.column) {
            for reverse in [false, true] {
                let order = SearchOrder::Column { column, reverse };
                let (sql, args) = build_query(&f.col, &nodes, SearchMode::Cards, &order).unwrap();
                cards_first += usize::from(sql.contains("FROM cards c CROSS JOIN"));
                let want = ids_of(&f, &sql.replace("CROSS JOIN", "JOIN"), &args);
                let (got, total) = f
                    .col
                    .search_ids_page(search, SearchMode::Cards, &order, 0, 1000)
                    .unwrap();
                assert_eq!(got, want, "{search:?} {order:?}: {sql}");
                assert_eq!(total as usize, want.len(), "{search:?} {order:?}");
            }
        }
    }
    assert!(
        cards_first > 100,
        "{cards_first} searches read the cards first"
    );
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

/// NOTES-DUE-SORT-EXACT r2: the one-pass Due form is picked by a count. A dense search
/// (`-cid:0`, every card) groups every card and matches in `HAVING`, one flat scan; a sparse
/// one (`cid:`, one card) reads the matching notes first (`c.nid IN (SELECT …)`). The keyed
/// (`index_of`) form makes the same choice. Both give the same rows.
#[test]
fn one_pass_form_by_density() {
    use super::sqlwriter::{SearchMode, build_keyed_query, build_query};
    let f = fixture();
    let having = " HAVING MAX((";
    let matching = " WHERE c.nid IN (SELECT c.nid FROM cards c WHERE ";
    let order = SearchOrder::Column {
        column: BrowserColumn::Due,
        reverse: false,
    };
    let sparse = format!("cid:{}", f.hola_new);
    for (search, dense) in [("-cid:0".to_string(), true), (sparse, false)] {
        let nodes = super::parser::parse(&search).unwrap();
        let (sql, args) = build_query(&f.col, &nodes, SearchMode::Notes, &order).unwrap();
        assert_eq!(sql.contains(having), dense, "{search:?}: {sql}");
        assert_eq!(sql.contains(matching), !dense, "{search:?}: {sql}");
        let keyed =
            build_keyed_query(&f.col, &nodes, SearchMode::Notes, BrowserColumn::Due).unwrap();
        let keyed_sql = keyed.sql(None);
        assert_eq!(
            keyed_sql.contains(having),
            dense,
            "{search:?} keyed: {keyed_sql}"
        );
        assert_eq!(
            keyed_sql.contains(matching),
            !dense,
            "{search:?} keyed: {keyed_sql}"
        );
        let got = ids_of(&f, &sql, &args);
        let (join_sql, join_args) =
            build_query(&f.col, &nodes, SearchMode::Notes, &SearchOrder::None).unwrap();
        let mut want = ids_of(&f, &join_sql, &join_args);
        let mut sorted = got.clone();
        sorted.sort_unstable();
        want.sort_unstable();
        assert_eq!(sorted, want, "{search:?}");
        assert!(!got.is_empty(), "{search:?}");
    }
}

/// NOTES-DUE-SORT-EXACT r1: the one-pass Due form (notes mode, a search that filters cards)
/// returns the same notes, and the same count, as the plain join under `SearchOrder::None`, in
/// both directions, with and without `sqlite_stat1`; so do its keyed (`index_of`) and paged
/// forms. `notes_driven_matches_join` cannot see this: both its forms take the one-pass path.
/// The one-pass form keeps the notes with a matching card in `WHERE` (`c.nid IN (SELECT …)`),
/// so a selective search reads only those notes' cards. r2: checked for the form the count
/// picks and for each form forced (`HAVING` and `IN`).
#[test]
fn one_pass_matches_join_rows() {
    use super::positions::PositionPath;
    use super::sqlwriter::{OnePassForm, SearchMode, build_query_with, force_one_pass_form};
    let (f, cardless) = fixture_with_cardless_note();
    let mut searches = notes_driven_searches(&f);
    searches.extend(CARD_ONLY_SEARCHES.iter().map(|s| s.to_string()));
    searches.extend([
        "tag:x deck:Spanish".to_string(),
        format!("cid:{} OR tag:none", f.hola_new),
        "deck:*".into(),
        "-deck:*".into(),
    ]);
    // r2: the form the count picks, then each form forced.
    let forms = [
        None,
        Some(OnePassForm::Having),
        Some(OnePassForm::MatchingNotes),
    ];
    let mut one_pass = 0;
    let mut one_pass_having = 0;
    let mut compared = 0;
    for with_stats in [false, true] {
        if with_stats {
            assert!(f.col.storage.refresh_planner_stats(true).unwrap());
        }
        for search in &searches {
            let nodes = super::parser::parse(search).unwrap();
            let _by_count = force_one_pass_form(None);
            let (join_sql, join_args) =
                build_query_with(&f.col, &nodes, SearchMode::Notes, &SearchOrder::None, false)
                    .unwrap();
            let mut want = ids_of(&f, &join_sql, &join_args);
            want.sort_unstable();
            for (reverse, form) in [false, true]
                .into_iter()
                .flat_map(|r| forms.map(|form| (r, form)))
            {
                let _forced = force_one_pass_form(form);
                let case = format!("{search:?} reverse={reverse} stats={with_stats} {form:?}");
                let order = SearchOrder::Column {
                    column: BrowserColumn::Due,
                    reverse,
                };
                let (sql, args) =
                    build_query_with(&f.col, &nodes, SearchMode::Notes, &order, true).unwrap();
                let is_having = sql.contains(" HAVING MAX((");
                let is_matching = sql.contains(" WHERE c.nid IN (SELECT c.nid FROM cards c");
                match form {
                    Some(OnePassForm::Having) => {
                        assert!(!is_matching, "{case}: {sql}");
                        one_pass_having += usize::from(is_having);
                    }
                    Some(OnePassForm::MatchingNotes) => {
                        assert!(!is_having, "{case}: {sql}");
                        one_pass += usize::from(is_matching);
                    }
                    None => {}
                }
                if CARD_ONLY_SEARCHES.contains(&search.as_str()) && !search.is_empty() {
                    assert!(is_having || is_matching, "{case}: {sql}");
                }
                let mut got = ids_of(&f, &sql, &args);
                assert!(!got.contains(&cardless), "{case}: {sql}");
                assert_eq!(got.len(), want.len(), "{case} count: {sql}");
                got.sort_unstable();
                assert_eq!(got, want, "{case}: {sql}");
                let (page, total) = f
                    .col
                    .search_ids_page(search, SearchMode::Notes, &order, 0, 2)
                    .unwrap();
                assert_eq!(total as usize, want.len(), "{case} page count");
                assert!(page.iter().all(|id| want.contains(id)), "{case} page");
                let mut targets = want.clone();
                targets.push(cardless);
                let (positions, total) = f
                    .col
                    .search_positions(
                        search,
                        SearchMode::Notes,
                        BrowserColumn::Due,
                        reverse,
                        &targets,
                        Some(PositionPath::Rank),
                    )
                    .unwrap();
                assert_eq!(total as usize, want.len(), "{case} keyed count");
                let (cardless_pos, matched_pos) = positions.split_last().unwrap();
                assert_eq!(*cardless_pos, None, "{case} keyed cardless");
                assert!(matched_pos.iter().all(Option::is_some), "{case} keyed");
                compared += usize::from(!want.is_empty());
            }
        }
    }
    // Not vacuous: many searches match notes, and many take each one-pass form.
    assert!(compared >= 100, "{compared}");
    assert!(one_pass >= 2 * 2 * 18, "{one_pass}");
    assert!(one_pass_having >= 2 * 2 * 18, "{one_pass_having}");
}

/// Which table each term kind may read (`term_side`, an upper bound: `write_template` may
/// narrow `card:<name>` to cards, CARD-NAME-ORD-REWRITE), and which searches take the
/// notes-driven form: notes mode, notes-only terms, ordered by None, Created or Filtered.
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

/// One card state of the Anki-port fixture: `(type, queue, due)` from `k` (0..3, for ties),
/// and whether the card sits in a filtered deck (`odid` set).
fn due_port_state(state: usize, k: i64, today: i64) -> (CardType, CardQueue, i64, bool) {
    match state {
        0 => (CardType::New, CardQueue::New, k, false),
        1 => (CardType::Learn, CardQueue::Learn, NOW + 600 * k, false),
        2 => (CardType::Relearn, CardQueue::Learn, NOW + 600 * k, false),
        3 => (CardType::Learn, CardQueue::DayLearn, today + k, false),
        4 => (CardType::Review, CardQueue::Review, today - 1 + k, false),
        5 => (CardType::Review, CardQueue::Suspended, today + k, false),
        6 => (CardType::Review, CardQueue::SchedBuried, today + k, false),
        7 => (CardType::Review, CardQueue::UserBuried, today + k, false),
        _ => (CardType::Review, CardQueue::Review, today + k, true),
    }
}

const DUE_PORT_STATES: usize = 9;

/// A collection for the Anki-port differential: one-card notes in every state, two-card notes
/// (templates Front and Back) over every pair of states and both decks, tied keys (learning
/// now = review today, day learning = review on the same day), flags, a tag, cards rated
/// today and a note with no cards.
fn due_port_fixture() -> (Collection, i64) {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    col.remove_all_notetypes_for_test().unwrap();
    let timing = col.timing_today().unwrap();
    let today = i64::from(timing.days_elapsed);
    let next_day = timing.next_day_at.0;
    let basic = notetype(&mut col, "Basic", &["Front", "Back"], &["Front", "Back"]);
    let vocab = notetype(&mut col, "Vocab", &["Word", "Meaning"], &["Recognition"]);
    let decks = [
        col.add_deck("1").unwrap().output,
        col.add_deck("2").unwrap().output,
    ];
    let filtered = col.add_deck("F").unwrap().output;
    let make = |state: usize, k: i64, deck: DeckId, ord: u16, flags: u8| {
        let (ctype, queue, due, in_filtered) = due_port_state(state, k, today);
        let due = i32::try_from(due).unwrap();
        Card {
            ctype,
            queue,
            due,
            flags,
            template_idx: ord,
            deck_id: if in_filtered { filtered } else { deck },
            original_deck_id: if in_filtered { deck } else { DeckId(0) },
            original_due: if in_filtered { due } else { 0 },
            ..Card::default()
        }
    };
    let mut n: i64 = 0;
    let mut rated = Vec::new();
    for state in 0..DUE_PORT_STATES {
        let tags: &[&str] = if n % 3 == 0 { &["x"] } else { &[] };
        let deck = decks[usize::try_from(n % 2).unwrap()];
        note(
            &mut col,
            vocab,
            &[&format!("v{n}"), "m"],
            tags,
            vec![make(state, n % 3, deck, 0, u8::from(n % 4 == 1))],
        );
        n += 1;
    }
    for a in 0..DUE_PORT_STATES {
        for b in 0..DUE_PORT_STATES {
            let tags: &[&str] = if n % 3 == 0 { &["x"] } else { &[] };
            let swap = usize::try_from(n % 2).unwrap();
            let (_, cids) = note(
                &mut col,
                basic,
                &[&format!("b{n}"), "back"],
                tags,
                vec![
                    make(a, n % 3, decks[swap], 0, u8::from(n % 4 == 1)),
                    make(b, (n + 1) % 3, decks[1 - swap], 1, u8::from(n % 5 == 2)),
                ],
            );
            if n % 7 == 3 {
                rated.push(cids[1]);
            }
            n += 1;
        }
    }
    for (ms, &cid) in (0_i64..).zip(&rated) {
        revlog(
            &mut col,
            (next_day - 1800) * 1000 + ms,
            cid,
            3,
            RevlogReviewKind::Review,
        );
    }
    let (cardless, _) = note(&mut col, basic, &["lonely", ""], &["x"], vec![]);
    (col, cardless)
}

/// Anki's notes-mode Due search, ported literally: `note_due_order.sql` (all of a note's cards
/// that are not new, filtered or suspended/buried, keyed by Anki's one timeline with the
/// writer's today and now; anki-ref `rslib/src/search/mod.rs:428-433`), then Anki's notes query
/// (`sqlwriter.rs:80`, `mod.rs:401`, reverse swaps `asc` for `desc` at `mod.rs:344-352`) over
/// the cards Jade's cards-mode search matches.
fn anki_note_due_order(col: &Collection, search: &str, reverse: bool) -> Vec<i64> {
    use super::sqlwriter::{SearchMode, build_query};
    let timing = col.timing_today().unwrap();
    let prepare = format!(
        "{} ORDER BY MIN(CASE WHEN due > 1000000000 OR type = 0 THEN due \
         ELSE (due - {}) * 86400 + {} END);",
        include_str!("../../../../tools/parity/anki-ref/rslib/src/search/note_due_order.sql"),
        timing.days_elapsed,
        timing.now.0
    );
    let db = col.storage.db();
    db.execute_batch(&prepare).unwrap();
    let nodes = super::parser::parse(search).unwrap();
    let (cards_sql, args) =
        build_query(col, &nodes, SearchMode::Cards, &SearchOrder::None).unwrap();
    let dir = if reverse { "desc" } else { "asc" };
    let sql = format!(
        "select distinct n.id from cards c, notes n where c.nid = n.id and c.id in ({cards_sql}) \
         order by (select pos from sort_order where nid = n.id) {dir}"
    );
    let ids = {
        let mut stmt = db.prepare(&sql).unwrap();
        stmt.query_map(rusqlite::params_from_iter(args.iter()), |row| row.get(0))
            .unwrap()
            .collect::<Result<Vec<i64>, _>>()
            .unwrap()
    };
    db.execute_batch("DROP TABLE sort_order").unwrap();
    ids
}

const DUE_PORT_SEARCHES: [&str; 13] = [
    "",
    "deck:*",
    "deck:2",
    "is:review",
    "is:learn deck:1",
    "flag:1",
    "card:2",
    "-is:new",
    "tag:x",
    "tag:x OR deck:2",
    "note:Basic card:Back",
    "rated:1",
    "is:suspended OR is:buried",
];

/// NOTES-DUE-SORT-EXACT (ANALYSIS §17): notes mode sorted by Due gives Anki's exact order. A
/// note's key reads all of its due cards, matched by the search or not, and in descending
/// order the notes with no due card come last in ascending id order. Full id lists against the
/// literal Anki port, both directions, on the full search, a page of it and its count.
#[test]
fn notes_due_matches_anki_port() {
    use super::sqlwriter::{OnePassForm, SearchMode, force_one_pass_form};
    let (col, cardless) = due_port_fixture();
    let mut compared = 0;
    // r2: the form the count picks, then each one-pass form forced.
    let forms = [
        None,
        Some(OnePassForm::Having),
        Some(OnePassForm::MatchingNotes),
    ];
    for search in DUE_PORT_SEARCHES {
        for (reverse, form) in [false, true]
            .into_iter()
            .flat_map(|r| forms.map(|form| (r, form)))
        {
            let _forced = force_one_pass_form(form);
            let case = format!("{search:?} reverse={reverse} {form:?}");
            let want = anki_note_due_order(&col, search, reverse);
            let order = SearchOrder::Column {
                column: BrowserColumn::Due,
                reverse,
            };
            let got = col
                .search_ids(search, SearchMode::Notes, &order)
                .unwrap_or_else(|e| panic!("{case}: {e:?}"));
            assert!(!got.contains(&cardless), "{case}");
            assert_eq!(got, want, "{case}");
            let (page, total) = col
                .search_ids_page(search, SearchMode::Notes, &order, 3, 5)
                .unwrap();
            let end = want.len().min(8);
            assert_eq!(page, want[3.min(end)..end], "{case} page");
            assert_eq!(total as usize, want.len(), "{case} count");
            compared += usize::from(want.len() > 3);
        }
    }
    // Not vacuous: every search matches several notes, in each direction and form.
    assert_eq!(compared, DUE_PORT_SEARCHES.len() * 2 * forms.len());
}

/// The `WHERE` body of `search`'s cards-mode SQL (`SELECT c.id FROM … WHERE (<body>)`).
fn search_body(f: &Fx, search: &str) -> String {
    use super::sqlwriter::{SearchMode, build_query};
    let nodes = super::parser::parse(search).unwrap();
    let (sql, _) = build_query(&f.col, &nodes, SearchMode::Cards, &SearchOrder::None).unwrap();
    let (_, body) = sql.split_once(" WHERE ").unwrap();
    body.to_string()
}

/// NOTES-DUE-SORT-EXACT: which notes-mode Due searches take the one-pass form. A search that
/// filters cards (anything but the whole collection) keeps the notes with a matching card
/// (`c.nid IN (SELECT c.nid …)`, r1: was a `HAVING` over every card) and groups all their
/// cards; the subquery joins notes only for a note-side term. The empty search, `deck:*`
/// (whole collection) and a notes-only search keep the join, which is already exact for them.
/// DESC flips the id tie-break of the notes with no due card, in both forms. r2: the `IN` form
/// is pinned here with `MatchingNotes` forced, and the `HAVING` form below with `Having`
/// forced; `one_pass_form_by_density` pins which one the count picks.
#[test]
fn one_pass_choice() {
    use super::sqlwriter::{
        OnePassForm, SearchMode, build_keyed_query, build_query, force_one_pass_form,
    };
    let f = fixture();
    let forced = force_one_pass_form(Some(OnePassForm::MatchingNotes));
    let key = "MIN(CASE WHEN c.odid = 0 AND c.type != 0 AND c.queue > 0 THEN \
               (CASE WHEN c.due > 1000000000 OR c.type = 0 THEN c.due \
               ELSE (c.due - 0) * 86400 + 1710084600 END) END)";
    let query = |search: &str, reverse: bool| {
        let nodes = super::parser::parse(search).unwrap();
        let order = SearchOrder::Column {
            column: BrowserColumn::Due,
            reverse,
        };
        build_query(&f.col, &nodes, SearchMode::Notes, &order).unwrap()
    };
    let asc = " ASC, n.id ASC".to_string();
    let desc = format!(" DESC, (CASE WHEN {key} IS NULL THEN -n.id ELSE n.id END) DESC");
    for search in ["", "deck:*"] {
        for (reverse, tail) in [(false, &asc), (true, &desc)] {
            let want = format!(
                "SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) \
                 GROUP BY c.nid ORDER BY {key}{tail}"
            );
            assert_eq!(query(search, reverse), (want, vec![]), "{search:?}");
        }
    }
    let deck = search_body(&f, "deck:Spanish");
    for (reverse, tail) in [(false, &asc), (true, &desc)] {
        let want = format!(
            "SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE c.nid IN \
             (SELECT c.nid FROM cards c WHERE ({deck})) GROUP BY c.nid ORDER BY {key}{tail}"
        );
        assert_eq!(query("deck:Spanish", reverse).0, want);
    }
    // A note-side term next to a card-side one keeps the `n.id` group key (R52), and the
    // subquery joins notes.
    let mixed = search_body(&f, "tag:x deck:Spanish");
    let (sql, args) = query("tag:x deck:Spanish", false);
    assert_eq!(
        sql,
        format!(
            "SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE c.nid IN \
             (SELECT c.nid FROM cards c JOIN notes n ON c.nid = n.id WHERE ({mixed})) \
             GROUP BY n.id ORDER BY {key}{asc}"
        )
    );
    assert_eq!(args.len(), 1);
    // A notes-only search keeps the join (Due never takes the notes-driven form); the Both
    // term filters cards.
    let basic = f.col.get_notetype_by_name("Basic").unwrap().unwrap().id.0;
    let mid = search_body(&f, &format!("mid:{basic}"));
    assert_eq!(
        query(&format!("mid:{basic}"), false).0,
        format!(
            "SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE {mid} \
             GROUP BY n.id ORDER BY {key}{asc}"
        )
    );
    assert!(
        query("\"card:Card 1\"", false)
            .0
            .contains(" WHERE c.nid IN (SELECT c.nid FROM cards c JOIN notes n ")
    );
    // The `IN` form writes no `HAVING`.
    for search in ["deck:Spanish", "tag:x deck:Spanish", "\"card:Card 1\"", ""] {
        assert!(!query(search, true).0.contains("HAVING"), "{search:?}");
    }
    // Cards mode never groups.
    let nodes = super::parser::parse("deck:Spanish").unwrap();
    let order = SearchOrder::Column {
        column: BrowserColumn::Due,
        reverse: true,
    };
    let (sql, _) = build_query(&f.col, &nodes, SearchMode::Cards, &order).unwrap();
    assert!(
        !sql.contains("GROUP BY") && !sql.contains("HAVING"),
        "{sql}"
    );
    // The keyed (index_of) form: the matching notes, then the id filter, before GROUP BY.
    let keyed = build_keyed_query(&f.col, &nodes, SearchMode::Notes, BrowserColumn::Due).unwrap();
    assert_eq!(
        keyed.sql(Some(&[7, 8])),
        format!(
            "SELECT n.id AS id, {key} AS k0, n.id AS k1 FROM cards c JOIN notes n \
             ON c.nid = n.id WHERE c.nid IN (SELECT c.nid FROM cards c WHERE ({deck})) \
             AND n.id IN (7,8) GROUP BY c.nid"
        )
    );
    assert!(!keyed.terms[0].flip_desc_when_null);
    assert!(keyed.terms[0].nullable);
    assert!(keyed.terms[1].flip_desc_when_null);

    // The `HAVING` form (r2, the round-0 SQL): every card grouped, the search in `HAVING`.
    drop(forced);
    let _forced = force_one_pass_form(Some(OnePassForm::Having));
    for (reverse, tail) in [(false, &asc), (true, &desc)] {
        let want = format!(
            "SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id GROUP BY c.nid \
             HAVING MAX(({deck}) IS TRUE) ORDER BY {key}{tail}"
        );
        assert_eq!(query("deck:Spanish", reverse).0, want);
    }
    let (sql, args) = query("tag:x deck:Spanish", false);
    assert_eq!(
        sql,
        format!(
            "SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id GROUP BY n.id \
             HAVING MAX(({mixed}) IS TRUE) ORDER BY {key}{asc}"
        )
    );
    assert_eq!(args.len(), 1);
    // A search that is not one-pass ignores the forced form.
    for search in ["", "deck:*"] {
        let want = format!(
            "SELECT n.id FROM cards c JOIN notes n ON c.nid = n.id WHERE (true) \
             GROUP BY c.nid ORDER BY {key}{asc}"
        );
        assert_eq!(query(search, false), (want, vec![]), "{search:?}");
    }
    let keyed = build_keyed_query(&f.col, &nodes, SearchMode::Notes, BrowserColumn::Due).unwrap();
    assert_eq!(
        keyed.sql(Some(&[7, 8])),
        format!(
            "SELECT n.id AS id, {key} AS k0, n.id AS k1 FROM cards c JOIN notes n \
             ON c.nid = n.id WHERE 1 AND n.id IN (7,8) GROUP BY c.nid \
             HAVING MAX(({deck}) IS TRUE)"
        )
    );
}

/// NOTES-DUE-SORT-EXACT r2: the dense threshold is 3/5 of the cards, rounded up, and 0 only
/// for an empty collection (which then takes the `IN` form).
#[test]
fn one_pass_dense_threshold() {
    use super::sqlwriter::{DENSE_DEN, DENSE_NUM, dense_threshold};
    assert_eq!((DENSE_NUM, DENSE_DEN), (3, 5));
    assert_eq!(dense_threshold(0), 0);
    assert_eq!(dense_threshold(1), 1);
    assert_eq!(dense_threshold(5), 3);
    assert_eq!(dense_threshold(6), 4);
    assert_eq!(dense_threshold(200_000), 120_000);
    assert_eq!(dense_threshold(i64::MAX), i64::MAX / DENSE_DEN);
}

/// A collection of notes with `shape[i]` cards each (one notetype with enough templates, one
/// deck, new cards): the card ids of each note, in order. NOTES-DUE-PROBE.
fn cards_per_note(shape: &[u16]) -> (Collection, Vec<Vec<i64>>) {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    crate::scheduler::fsrs::retrievability::register_sql_functions(col.storage.db()).unwrap();
    col.remove_all_notetypes_for_test().unwrap();
    let most = shape.iter().copied().max().unwrap_or(1);
    let names: Vec<String> = (1..=most).map(|i| format!("Card {i}")).collect();
    let names: Vec<&str> = names.iter().map(String::as_str).collect();
    let ntid = notetype(&mut col, "Many", &["Front", "Back"], &names);
    let deck = col.add_deck("Probe").unwrap().output;
    let mut next_id = NOW * 1000;
    let mut ids = Vec::new();
    for (i, &count) in shape.iter().enumerate() {
        let front = format!("note {i}");
        let cards = (0..count)
            .map(|ord| {
                next_id += 1;
                Card {
                    id: CardId(next_id),
                    deck_id: deck,
                    template_idx: ord,
                    ..Card::default()
                }
            })
            .collect();
        ids.push(note(&mut col, ntid, &[&front, "back"], &["probe"], cards).1);
    }
    (col, ids)
}

/// Whether the notes-mode Due search of `search` takes the `HAVING` form, checked to agree
/// between the full query and the keyed (`index_of`) form, which must both be one-pass. The
/// search returns the same notes as the plain join.
fn takes_having(col: &Collection, search: &str) -> bool {
    use super::sqlwriter::{SearchMode, build_keyed_query, build_query};
    let having = " HAVING MAX((";
    let matching = " WHERE c.nid IN (SELECT c.nid FROM ";
    let nodes = super::parser::parse(search).unwrap();
    let order = SearchOrder::Column {
        column: BrowserColumn::Due,
        reverse: false,
    };
    let (sql, _) = build_query(col, &nodes, SearchMode::Notes, &order).unwrap();
    let is_having = sql.contains(having);
    assert_ne!(is_having, sql.contains(matching), "{search:?}: {sql}");
    let keyed = build_keyed_query(col, &nodes, SearchMode::Notes, BrowserColumn::Due).unwrap();
    let keyed_sql = keyed.sql(None);
    assert_eq!(
        keyed_sql.contains(having),
        is_having,
        "{search:?} keyed: {keyed_sql}"
    );
    assert_eq!(
        keyed_sql.contains(matching),
        !is_having,
        "{search:?} keyed: {keyed_sql}"
    );
    let mut got = col.search_ids(search, SearchMode::Notes, &order).unwrap();
    let mut want = col
        .search_ids(search, SearchMode::Notes, &SearchOrder::None)
        .unwrap();
    got.sort_unstable();
    want.sort_unstable();
    assert_eq!(got, want, "{search:?}");
    assert!(!got.is_empty(), "{search:?}");
    is_having
}

/// `cid:` of the given card ids.
fn cid_search(ids: &[i64]) -> String {
    let ids: Vec<String> = ids.iter().map(i64::to_string).collect();
    format!("cid:{}", ids.join(","))
}

/// NOTES-DUE-PROBE r2: the probe counts the matched cards only, not every card of their notes
/// that the `IN` form reads. `card:1` on 2-card notes matches half the cards, under the 3/5
/// threshold, so it takes `IN` (which then reads every card), in the full query and the keyed
/// form, with the join's rows. This pins today's choice: an exact count of the cards `IN`
/// reads was measured to cost more than the `HAVING` form saves (81 ms to save 42 ms at 200k
/// cards), so `HAVING` for sibling cards is not promised. NOTES-TOTAL-REUSE takes the cost of
/// this case; CARD-NAME-ORD-REWRITE writes `"card:Card 1"` here as `c.ord = 0` (one notetype),
/// so its `IN` subquery reads cards without joining notes.
#[test]
fn one_pass_form_counts_matched_cards_only() {
    let (col, _) = cards_per_note(&[2; 10]);
    for search in ["card:1", "card:2", "\"card:Card 1\""] {
        assert!(!takes_having(&col, search), "{search}");
    }
}

/// NOTES-DUE-PROBE r2: the boundary of the choice on 10 cards (threshold 6): three 2-card notes
/// and four 1-card notes. Only the matched count decides: 6 matched take `HAVING`, 5 take
/// `IN`, and 3 matched take `IN` whether their notes hold 6 cards or 5.
#[test]
fn one_pass_threshold_boundary() {
    use super::sqlwriter::dense_threshold;
    let (col, ids) = cards_per_note(&[2, 2, 2, 1, 1, 1, 1]);
    assert_eq!(dense_threshold(10), 6);
    let single = |i: usize| ids[i][0];
    // (case, cards matched, takes HAVING); every case is checked, so a failure names them all.
    let cases = [
        // 3 matched; their 3 notes hold 6 cards.
        (
            "3 matched, 6 read",
            vec![ids[0][0], ids[1][0], ids[2][1]],
            false,
        ),
        // 3 matched; their notes hold 5 cards.
        (
            "3 matched, 5 read",
            vec![ids[0][0], ids[1][1], single(3)],
            false,
        ),
        // 6 matched (the threshold).
        (
            "6 matched",
            vec![
                ids[0][0],
                ids[0][1],
                single(3),
                single(4),
                single(5),
                single(6),
            ],
            true,
        ),
        // 5 matched.
        (
            "5 matched",
            vec![ids[0][0], ids[0][1], single(3), single(4), single(5)],
            false,
        ),
    ];
    let wrong: Vec<&str> = cases
        .iter()
        .filter(|(_, cards, having)| takes_having(&col, &cid_search(cards)) != *having)
        .map(|(case, _, _)| *case)
        .collect();
    assert_eq!(wrong, Vec::<&str>::new(), "cases with the wrong form");
}

/// NOTES-DUE-PROBE: a forced one-pass form ends with its scope, even when a test panics while
/// it is forced, so a failed assertion cannot leak the form into the next search on the thread.
#[test]
fn forced_form_resets_after_panic() {
    use super::sqlwriter::{OnePassForm, force_one_pass_form};
    let (col, ids) = cards_per_note(&[1; 5]);
    // One card of five: the count picks `IN`.
    let sparse = cid_search(&[ids[0][0]]);
    assert!(!takes_having(&col, &sparse));
    let forced = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _forced = force_one_pass_form(Some(OnePassForm::Having));
        assert!(takes_having(&col, &sparse));
        panic!("a failed assertion while the form is forced");
    }));
    assert!(forced.is_err());
    assert!(!takes_having(&col, &sparse), "the forced form leaked");
}

/// The notes of [`ord_fixture`]: what each collection adds to the uniform base.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum OrdVariant {
    /// Every note uses "Many"; "Spare" (other ords for the same names) has no notes.
    Uniform,
    /// Plus a "Spare" note: `card:Card 1` is ord 0 on some notes and ord 1 on others.
    SpareNotes,
    /// Plus a note whose notetype row is missing: the pair form never matches its cards.
    MissingNotetype,
    /// Plus a "Twin" note: a second notetype in use with the same template names at the same
    /// ords, so the rewrite still applies.
    AgreeingNotes,
    /// Plus a note whose notetype has a row but no template rows: the pair form never matches
    /// its cards.
    TemplatelessNotetype,
}

/// The variants where every notetype in use agrees, so `card:<name>` takes the rewrite.
const ORD_UNIFORM: [OrdVariant; 2] = [OrdVariant::Uniform, OrdVariant::AgreeingNotes];

/// The SQL-injection template name of [`ord_fixture`]'s "Many" (ord 3).
const EVIL_TEMPLATE: &str = "x' OR 1=1 --";

/// CARD-NAME-ORD-REWRITE: "Many" (templates "Card 1", "Card 2", "Card 3" and
/// [`EVIL_TEMPLATE`], ords 0..=3) holds every note; "Spare" has the templates "Card 2" and
/// "Card 1" (ords swapped). Notes of 3, 2 and 1 cards, a note with no cards, a card at ord 5
/// (no template), new, learning, review, suspended, buried and filtered cards in two decks.
/// Returns the collection and every note and card id (the targets of `search_positions`).
fn ord_fixture(variant: OrdVariant) -> (Collection, Vec<i64>, Vec<i64>) {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    crate::scheduler::fsrs::retrievability::register_sql_functions(col.storage.db()).unwrap();
    col.remove_all_notetypes_for_test().unwrap();
    let today = i32::try_from(col.timing_today().unwrap().days_elapsed).unwrap();
    let many = notetype(
        &mut col,
        "Many",
        &["Front", "Back"],
        &["Card 1", "Card 2", "Card 3", EVIL_TEMPLATE],
    );
    let spare = notetype(&mut col, "Spare", &["Front", "Back"], &["Card 2", "Card 1"]);
    let main = col.add_deck("Main").unwrap().output;
    let cram = col.add_deck("Cram").unwrap().output;
    let mut next_id = NOW * 1000;
    let mut card = |ord: u16, state: usize| {
        next_id += 1;
        let base = Card {
            id: CardId(next_id),
            deck_id: main,
            template_idx: ord,
            due: i32::try_from(next_id % 97).unwrap(),
            ..Card::default()
        };
        match state % 6 {
            0 => base,
            1 => Card {
                ctype: CardType::Learn,
                queue: CardQueue::Learn,
                due: i32::try_from(NOW + 60 * i64::from(ord)).unwrap(),
                ..base
            },
            2 => Card {
                ctype: CardType::Review,
                queue: CardQueue::Review,
                due: today - i32::from(ord),
                interval: 5 + u32::from(ord),
                ease_factor: 2500,
                reps: 3,
                ..base
            },
            3 => Card {
                ctype: CardType::Review,
                queue: CardQueue::Suspended,
                due: today + 3,
                interval: 9,
                ease_factor: 2300,
                reps: 7,
                lapses: 2,
                ..base
            },
            4 => Card {
                queue: CardQueue::SchedBuried,
                ..base
            },
            _ => Card {
                ctype: CardType::Review,
                queue: CardQueue::Review,
                due: today + 1,
                interval: 4,
                ease_factor: 2500,
                original_deck_id: main,
                original_due: today + 1,
                deck_id: cram,
                ..base
            },
        }
    };
    let shapes: [&[u16]; 9] = [
        &[0, 1, 2],
        &[0, 1],
        &[1, 2],
        &[0],
        &[2],
        &[],
        &[0, 5],
        &[1, 3],
        &[0, 1, 2, 3],
    ];
    let mut nids = Vec::new();
    let mut cids = Vec::new();
    let mut state = 0;
    for (i, ords) in shapes.iter().enumerate() {
        let cards = ords
            .iter()
            .map(|&ord| {
                state += 1;
                card(ord, state)
            })
            .collect();
        let front = format!("note {i}");
        let (nid, ids) = note(&mut col, many, &[&front, "back"], &["probe"], cards);
        nids.push(nid);
        cids.extend(ids);
    }
    match variant {
        OrdVariant::Uniform => {}
        OrdVariant::SpareNotes => {
            let cards = vec![card(0, 2), card(1, 0)];
            let (nid, ids) = note(&mut col, spare, &["spare", "back"], &["probe"], cards);
            nids.push(nid);
            cids.extend(ids);
        }
        OrdVariant::MissingNotetype => {
            let cards = vec![card(0, 0), card(1, 2)];
            let (nid, ids) = note(&mut col, many, &["lost", "back"], &["probe"], cards);
            nids.push(nid);
            cids.extend(ids);
            // A notetype id with no row (no templates either), as a broken import leaves it.
            col.storage
                .db()
                .execute("UPDATE notes SET mid = 4242 WHERE id = ?1", [nid])
                .unwrap();
        }
        OrdVariant::AgreeingNotes => {
            let twin = notetype(
                &mut col,
                "Twin",
                &["Front", "Back"],
                &["Card 1", "Card 2", "Card 3", EVIL_TEMPLATE],
            );
            let cards = vec![card(0, 3), card(2, 1)];
            let (nid, ids) = note(&mut col, twin, &["twin", "back"], &["probe"], cards);
            nids.push(nid);
            cids.extend(ids);
        }
        OrdVariant::TemplatelessNotetype => {
            let bare = notetype(&mut col, "Bare", &["Front", "Back"], &["Card 1"]);
            let cards = vec![card(0, 2), card(1, 0)];
            let (nid, ids) = note(&mut col, bare, &["bare", "back"], &["probe"], cards);
            nids.push(nid);
            cids.extend(ids);
            // The notetype row stays and its templates go, as a broken import can leave it.
            col.storage
                .db()
                .execute("DELETE FROM templates WHERE ntid = ?1", [bare.0])
                .unwrap();
        }
    }
    (col, nids, cids)
}

/// `sql` holds `card:<name>`'s pair form, `(n.mid = … AND c.ord = …)`. Matched on the
/// `AND c.ord =` that only that form writes: `front:` also writes `(n.mid = … AND (n.flds …`.
fn is_pair_form(sql: &str) -> bool {
    sql.contains(" AND c.ord = ")
}

/// The cards-mode SQL and args of `search` in `col`.
fn cards_sql(col: &Collection, search: &str) -> (String, Vec<String>) {
    use super::sqlwriter::{SearchMode, build_query};
    let nodes = super::parser::parse(search).unwrap();
    build_query(col, &nodes, SearchMode::Cards, &SearchOrder::None).unwrap()
}

/// CARD-NAME-ORD-REWRITE (R1): when every note's notetype gives `card:<name>` the same ords,
/// the term is written on cards alone (`c.ord = o` / `c.ord IN (…)`), so a notes-mode search
/// groups by `c.nid` and its one-pass subquery reads cards without joining notes. A notetype
/// with no notes ("Spare") does not count; a second notetype in use that agrees ("Twin") keeps
/// the rewrite. The name is never in the SQL nor in the args.
#[test]
fn card_name_writes_ords_when_uniform() {
    for variant in ORD_UNIFORM {
        card_name_writes_ords_in(variant);
    }
}

/// [`card_name_writes_ords_when_uniform`] on one [`OrdVariant`].
fn card_name_writes_ords_in(variant: OrdVariant) {
    use super::sqlwriter::{SearchMode, build_keyed_query, build_query, force_one_pass_form};
    let (col, _, _) = ord_fixture(variant);
    let cases = [
        ("\"card:Card 1\"", "(c.ord = 0)"),
        ("\"card:card 2\"", "(c.ord = 1)"),
        ("card:Card*", "(c.ord IN (0,1,2))"),
        ("card:*", "(c.ord IN (0,1,2,3))"),
        (r#"card:"x' OR 1=1 --""#, "(c.ord = 3)"),
        ("card:nothing", "(false)"),
    ];
    for (search, want) in cases {
        let (sql, args) = cards_sql(&col, search);
        let (_, body) = sql.split_once(" WHERE ").unwrap();
        assert_eq!(body, want, "{variant:?} {search:?}: {sql}");
        assert!(args.is_empty(), "{variant:?} {search:?}: {args:?}");
        assert!(
            !sql.contains("OR 1=1") && !sql.contains("Card"),
            "{variant:?} {search:?}: {sql}"
        );
    }
    let _matching = force_one_pass_form(Some(super::sqlwriter::OnePassForm::MatchingNotes));
    let order = SearchOrder::Column {
        column: BrowserColumn::Due,
        reverse: false,
    };
    let nodes = super::parser::parse("\"card:Card 1\"").unwrap();
    let (sql, _) = build_query(&col, &nodes, SearchMode::Notes, &order).unwrap();
    let head = sql.split_once(" ORDER BY ").map_or("", |(head, _)| head);
    assert!(head.ends_with(" GROUP BY c.nid"), "{variant:?}: {sql}");
    assert!(
        sql.contains(" WHERE c.nid IN (SELECT c.nid FROM cards c WHERE ((c.ord = 0)))"),
        "{variant:?}: {sql}"
    );
    let keyed = build_keyed_query(&col, &nodes, SearchMode::Notes, BrowserColumn::Due).unwrap();
    assert!(
        keyed.sql(None).ends_with(" GROUP BY c.nid"),
        "{}",
        keyed.sql(None)
    );
}

/// CARD-NAME-ORD-REWRITE (R2): Anki's pair form (`n.mid = … AND c.ord = …`) stays whenever the
/// ords differ by notetype: a notetype in use that matches other ords ("Spare" notes, the
/// main fixture's "Vocab" for `card:Card 1`), a note whose notetype row is missing, a note
/// whose notetype has a row but no templates, and while
/// [`force_template_pairs`](super::sqlwriter::force_template_pairs) holds, which also keeps a
/// name that matches no template on the pair form's side (`false` reading both tables).
#[test]
fn card_name_keeps_pairs() {
    let pairs = |col: &Collection, search: &str| {
        let (sql, args) = cards_sql(col, search);
        assert!(args.is_empty(), "{search:?}: {args:?}");
        is_pair_form(&sql)
    };
    for variant in [
        OrdVariant::SpareNotes,
        OrdVariant::MissingNotetype,
        OrdVariant::TemplatelessNotetype,
    ] {
        let (col, _, _) = ord_fixture(variant);
        for search in ["\"card:Card 1\"", "card:Card*", "\"card:Card 2\""] {
            assert!(pairs(&col, search), "{variant:?} {search:?}");
        }
    }
    let f = fixture();
    assert!(pairs(&f.col, "\"card:Card 1\""));
    assert!(pairs(&f.col, "card:Recognition"));
    let (col, _, _) = ord_fixture(OrdVariant::Uniform);
    let notes_group_key = |col: &Collection, search: &str| {
        use super::sqlwriter::{SearchMode, build_query};
        let nodes = super::parser::parse(search).unwrap();
        let order = SearchOrder::Column {
            column: BrowserColumn::SortField,
            reverse: false,
        };
        let (sql, _) = build_query(col, &nodes, SearchMode::Notes, &order).unwrap();
        let head = sql.split_once(" ORDER BY ").map_or("", |(head, _)| head);
        head.rsplit_once(" GROUP BY ")
            .map_or("", |(_, key)| key)
            .to_string()
    };
    assert_eq!(notes_group_key(&col, "card:nothing"), "c.nid");
    {
        let _pairs = super::sqlwriter::force_template_pairs();
        assert!(pairs(&col, "\"card:Card 1\""));
        // Forced, a name matching nothing is the pair form's `false`, which may read notes.
        let (sql, _) = cards_sql(&col, "card:nothing");
        assert_eq!(sql.split_once(" WHERE ").unwrap().1, "(false)");
        assert_eq!(notes_group_key(&col, "card:nothing"), "n.id");
    }
    assert!(
        !pairs(&col, "\"card:Card 1\""),
        "the forced pair form leaked"
    );
}

/// The searches of [`check_card_name_ords`]: name terms alone, negated, in an OR, with
/// card-side and note-side terms, a glob, every template, and none.
const ORD_SEARCHES: [&str; 12] = [
    "\"card:Card 1\"",
    "\"card:card 2\"",
    "\"card:Card 3\"",
    "card:Card*",
    "card:*",
    "card:nothing",
    "-\"card:Card 1\"",
    "\"card:Card 1\" OR is:suspended",
    "\"card:Card 2\" is:review",
    "\"card:Card 1\" deck:Cram",
    "(\"card:Card 1\" OR \"card:Card 3\") tag:probe",
    "\"card:Card 2\" front:note*",
];

/// CARD-NAME-ORD-REWRITE (R3): the `c.ord` rewrite returns the same rows, in the same order,
/// as Anki's pair form (forced), for one [`OrdVariant`], both modes, no order and every
/// sortable column in both directions, each one-pass form (by count and forced), with or
/// without `sqlite_stat1`; so do the paged (`search_ids_page`) and keyed (`search_positions`,
/// both paths) forms. Not vacuous: many cases match cards, and all of them take the rewrite in
/// the [`ORD_UNIFORM`] variants, none in the others.
///
/// [`card_name_ords_match_pairs`] has one test per variant and `with_stats` value, so nextest
/// runs them side by side (SLOW-TESTS).
fn check_card_name_ords(variant: OrdVariant, with_stats: bool) {
    use super::positions::PositionPath;
    use super::sqlwriter::{
        OnePassForm, SearchMode, build_query, force_one_pass_form, force_template_pairs,
    };
    use BrowserColumn as C;
    // Every sortable column (all but Question and Answer).
    let columns = [
        C::SortField,
        C::Deck,
        C::Due,
        C::Interval,
        C::Ease,
        C::Stability,
        C::Retrievability,
        C::Reps,
        C::Lapses,
        C::CardCreated,
        C::CardModified,
        C::NoteModified,
        C::Notetype,
        C::Template,
        C::Tags,
        C::Position,
        C::Flag,
        C::OriginalPosition,
        C::CardCount,
    ];
    let mut orders = vec![SearchOrder::None];
    for column in columns {
        for reverse in [false, true] {
            orders.push(SearchOrder::Column { column, reverse });
        }
    }
    let forms = [
        None,
        Some(OnePassForm::Having),
        Some(OnePassForm::MatchingNotes),
    ];
    let mut rewritten = 0;
    let mut compared = 0;
    let (col, nids, cids) = ord_fixture(variant);
    if with_stats {
        assert!(col.storage.refresh_planner_stats(true).unwrap());
    }
    for search in ORD_SEARCHES {
        let nodes = super::parser::parse(search).unwrap();
        for mode in [SearchMode::Cards, SearchMode::Notes] {
            let targets = if mode == SearchMode::Cards {
                &cids
            } else {
                &nids
            };
            for order in &orders {
                // The forced one-pass forms change only a notes-mode Due search.
                let notes_due = mode == SearchMode::Notes
                    && matches!(
                        order,
                        SearchOrder::Column {
                            column: BrowserColumn::Due,
                            ..
                        }
                    );
                let order_forms = if notes_due { &forms[..] } else { &forms[..1] };
                for &form in order_forms {
                    let _forced = force_one_pass_form(form);
                    let case = format!(
                        "{variant:?} {search:?} {mode:?} {order:?} {form:?} stats={with_stats}"
                    );
                    let run = |col: &Collection| {
                        let (sql, args) = build_query(col, &nodes, mode, order).unwrap();
                        let mut stmt = col.storage.db().prepare(&sql).unwrap();
                        let mut ids: Vec<i64> = stmt
                            .query_map(rusqlite::params_from_iter(args.iter()), |row| row.get(0))
                            .unwrap()
                            .collect::<Result<_, _>>()
                            .unwrap();
                        if *order == SearchOrder::None {
                            ids.sort_unstable();
                        }
                        let page = col.search_ids_page(search, mode, order, 1, 3).unwrap();
                        let positions = match order {
                            SearchOrder::Column { column, reverse } => {
                                [PositionPath::Rank, PositionPath::Walk]
                                    .map(|path| {
                                        col.search_positions(
                                            search,
                                            mode,
                                            *column,
                                            *reverse,
                                            targets,
                                            Some(path),
                                        )
                                        .unwrap()
                                    })
                                    .to_vec()
                            }
                            _ => Vec::new(),
                        };
                        (sql, ids, page, positions)
                    };
                    let (pair_sql, want, want_page, want_positions) = {
                        let _pairs = force_template_pairs();
                        run(&col)
                    };
                    let (sql, got, page, positions) = run(&col);
                    assert_eq!(got, want, "{case}: {sql} vs {pair_sql}");
                    if *order != SearchOrder::None {
                        assert_eq!(page, want_page, "{case} page");
                    } else {
                        assert_eq!(page.1, want_page.1, "{case} page count");
                    }
                    assert_eq!(positions, want_positions, "{case} positions");
                    let rewrites = !is_pair_form(&sql);
                    if ORD_UNIFORM.contains(&variant) {
                        assert!(rewrites, "{case}: {sql}");
                    } else if search != "card:nothing" {
                        assert!(!rewrites, "{case}: {sql}");
                    }
                    rewritten += usize::from(rewrites && !want.is_empty());
                    compared += usize::from(!want.is_empty());
                }
            }
        }
    }
    eprintln!("{variant:?} stats={with_stats}: compared={compared} rewritten={rewritten}");
    // Not vacuous: 10 matching searches x (39 + 43) cases = 820 in every part.
    assert!(compared >= 800, "{compared}");
    let want_rewritten = if ORD_UNIFORM.contains(&variant) {
        compared
    } else {
        0
    };
    assert_eq!(rewritten, want_rewritten);
}

/// [`check_card_name_ords`] for every [`OrdVariant`], with and without `sqlite_stat1`.
mod card_name_ords_match_pairs {
    use super::{OrdVariant, check_card_name_ords};

    #[test]
    fn uniform() {
        check_card_name_ords(OrdVariant::Uniform, false);
    }

    #[test]
    fn uniform_with_stats() {
        check_card_name_ords(OrdVariant::Uniform, true);
    }

    #[test]
    fn spare_notes() {
        check_card_name_ords(OrdVariant::SpareNotes, false);
    }

    #[test]
    fn spare_notes_with_stats() {
        check_card_name_ords(OrdVariant::SpareNotes, true);
    }

    #[test]
    fn missing_notetype() {
        check_card_name_ords(OrdVariant::MissingNotetype, false);
    }

    #[test]
    fn missing_notetype_with_stats() {
        check_card_name_ords(OrdVariant::MissingNotetype, true);
    }

    #[test]
    fn agreeing_notes() {
        check_card_name_ords(OrdVariant::AgreeingNotes, false);
    }

    #[test]
    fn agreeing_notes_with_stats() {
        check_card_name_ords(OrdVariant::AgreeingNotes, true);
    }

    #[test]
    fn templateless_notetype() {
        check_card_name_ords(OrdVariant::TemplatelessNotetype, false);
    }

    #[test]
    fn templateless_notetype_with_stats() {
        check_card_name_ords(OrdVariant::TemplatelessNotetype, true);
    }
}

/// CARD-NAME-ORD-REWRITE round 1: the name is NFC-normalised before matching, as Anki's
/// `norm(name)` (anki-ref `rslib/src/search/sqlwriter.rs:163-166`): `card:Réponse` typed
/// decomposed (`e` + U+0301) finds the template stored composed (U+00E9), on the rewrite and
/// on the forced pair form, in any case.
#[test]
fn card_name_is_nfc_normalised() {
    use super::sqlwriter::force_template_pairs;
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    col.remove_all_notetypes_for_test().unwrap();
    let ntid = notetype(
        &mut col,
        "Lang",
        &["Front", "Back"],
        &["Question", "R\u{e9}ponse"],
    );
    let deck = col.add_deck("Lang").unwrap().output;
    let cards = (0..2)
        .map(|ord| Card {
            id: CardId(NOW * 1000 + i64::from(ord)),
            deck_id: deck,
            template_idx: ord,
            ..Card::default()
        })
        .collect();
    let (_, ids) = note(&mut col, ntid, &["front", "back"], &["lang"], cards);
    for search in [
        "card:Re\u{301}ponse",
        "card:R\u{e9}ponse",
        "card:RE\u{301}PONSE",
    ] {
        for forced in [false, true] {
            let _pairs = forced.then(force_template_pairs);
            let got = col
                .search_ids(
                    search,
                    super::sqlwriter::SearchMode::Cards,
                    &SearchOrder::None,
                )
                .unwrap();
            assert_eq!(got, vec![ids[1]], "{search:?} forced={forced}");
        }
    }
}

// NOTES-TOTAL-REUSE: guards of the browser page (`search_ids_page`). A one-statement
// `COUNT(*) OVER ()` page was measured slower than page + count at 200k notes (report), so the
// page keeps two queries. These tests check what it returns (ids and total), not how many
// statements it runs: core has no safe statement hook (`unsafe_code` is forbidden, rusqlite's
// `trace` feature is off).

/// The two-query oracle: the sorted search with `LIMIT/OFFSET`, then `COUNT(*)` over the
/// unsorted search. It writes its SQL with the same `build_query` as `search_ids_page`, so it
/// guards the page and count wrapper (paging, the count's order, the total), not the SQL writer.
fn two_query_page(
    f: &Fx,
    search: &str,
    mode: super::sqlwriter::SearchMode,
    order: &SearchOrder,
    offset: u32,
    limit: u32,
) -> (Vec<i64>, u32) {
    use super::sqlwriter::build_query;
    let nodes = super::parser::parse(search).unwrap();
    let (sql, args) = build_query(&f.col, &nodes, mode, order).unwrap();
    let ids = ids_of(f, &format!("{sql} LIMIT {limit} OFFSET {offset}"), &args);
    let (sql, args) = build_query(&f.col, &nodes, mode, &SearchOrder::None).unwrap();
    let total = f
        .col
        .storage
        .db()
        .query_row(
            &format!("SELECT COUNT(*) FROM ({sql})"),
            rusqlite::params_from_iter(args.iter()),
            |row| row.get(0),
        )
        .unwrap();
    (ids, total)
}

/// `search_ids_page`, unwrapped.
fn page(
    f: &Fx,
    search: &str,
    mode: super::sqlwriter::SearchMode,
    order: &SearchOrder,
    offset: u32,
    limit: u32,
) -> (Vec<i64>, u32) {
    f.col
        .search_ids_page(search, mode, order, offset, limit)
        .unwrap()
}

/// T2: `search_ids_page` against two paths, over one mode, every column and direction, the
/// forced one-pass forms on notes-mode Due, and offsets and limits inside, at and past the end
/// (and `LIMIT 0`), with or without `sqlite_stat1`.
/// - The two-query oracle ([`two_query_page`]), exact ordered ids and total. It shares
///   `build_query`, so it guards the wrapper only.
/// - An independent path: the slice `[offset, offset + limit)` of the whole sorted
///   `search_ids` list, and that list's length as the total (no `LIMIT`, no `COUNT`).
///
/// Due and SortField take every window; the other columns take a few.
/// [`page_total_matches_two_queries`] has one test per mode and `with_stats` value, so nextest
/// runs them side by side (SLOW-TESTS).
fn check_page_total(mode: super::sqlwriter::SearchMode, with_stats: bool) {
    use super::sqlwriter::{OnePassForm, SearchMode, force_one_pass_form};
    let (f, _) = fixture_with_cardless_note();
    let mut searches: Vec<String> = CARD_ONLY_SEARCHES.iter().map(|s| s.to_string()).collect();
    searches.extend(notes_driven_searches(&f).into_iter().step_by(2));
    searches.extend([
        "-deck:*".to_string(),
        format!("cid:{} OR tag:none", f.hola_new),
    ]);
    let every_window: &[(u32, u32)] = &[
        (0, 1),
        (0, 2),
        (1, 2),
        (2, 50),
        (0, 50),
        (5, 1),
        (0, 0),
        (3, 0),
        (100, 5),
    ];
    let few_windows: &[(u32, u32)] = &[(1, 2), (0, 0), (100, 5)];
    let mut compared = 0;
    if with_stats {
        assert!(f.col.storage.refresh_planner_stats(true).unwrap());
    }
    for search in &searches {
        for column in EVERY_COLUMN {
            let wide = matches!(column, BrowserColumn::Due | BrowserColumn::SortField);
            let windows = if wide { every_window } else { few_windows };
            let forms: &[Option<OnePassForm>] =
                if mode == SearchMode::Notes && column == BrowserColumn::Due {
                    &[
                        None,
                        Some(OnePassForm::Having),
                        Some(OnePassForm::MatchingNotes),
                    ]
                } else {
                    &[None]
                };
            for &form in forms {
                let _forced = force_one_pass_form(form);
                for reverse in [false, true] {
                    let order = SearchOrder::Column { column, reverse };
                    let all = f.col.search_ids(search, mode, &order).unwrap();
                    for &(offset, limit) in windows {
                        let case = format!(
                            "{search:?} {mode:?} {column:?} reverse={reverse} \
                             {form:?} stats={with_stats} offset={offset} limit={limit}"
                        );
                        let got = page(&f, search, mode, &order, offset, limit);
                        assert_eq!(
                            got,
                            two_query_page(&f, search, mode, &order, offset, limit),
                            "{case}"
                        );
                        let start = (offset as usize).min(all.len());
                        let end = (start + limit as usize).min(all.len());
                        assert_eq!(got.0, all[start..end], "{case} vs search_ids");
                        assert_eq!(got.1 as usize, all.len(), "{case} total vs search_ids");
                        compared += usize::from(!got.0.is_empty());
                    }
                }
            }
        }
    }
    eprintln!("{mode:?} stats={with_stats}: compared={compared}");
    // Not vacuous: many pages hold rows (1146 in cards mode, 1484 in notes mode).
    let min = match mode {
        SearchMode::Cards => 1100,
        SearchMode::Notes => 1400,
    };
    assert!(compared >= min, "{compared}");
}

/// [`check_page_total`] in both modes, with and without `sqlite_stat1`.
mod page_total_matches_two_queries {
    use super::super::sqlwriter::SearchMode;
    use super::check_page_total;

    #[test]
    fn cards() {
        check_page_total(SearchMode::Cards, false);
    }

    #[test]
    fn cards_with_stats() {
        check_page_total(SearchMode::Cards, true);
    }

    #[test]
    fn notes() {
        check_page_total(SearchMode::Notes, false);
    }

    #[test]
    fn notes_with_stats() {
        check_page_total(SearchMode::Notes, true);
    }
}

/// T3: the edges of the page: a middle page, the last partial page, past the end and `LIMIT 0`
/// all report the full total; a search with no match is the empty page with total 0.
#[test]
fn page_total_edges() {
    use super::sqlwriter::SearchMode;
    let f = fixture();
    let order = SearchOrder::Column {
        column: BrowserColumn::Due,
        reverse: false,
    };
    let all = f.col.search_ids("", SearchMode::Notes, &order).unwrap();
    let total = u32::try_from(all.len()).unwrap();
    assert!(total >= 4, "{total}");
    for (offset, limit) in [(1, 2), (total - 1, 5), (total, 5), (total + 3, 5), (0, 0)] {
        let case = format!("offset={offset} limit={limit}");
        let (ids, got_total) = page(&f, "", SearchMode::Notes, &order, offset, limit);
        assert_eq!(got_total, total, "{case}");
        let start = (offset as usize).min(all.len());
        let end = (start + limit as usize).min(all.len());
        assert_eq!(ids, all[start..end], "{case}");
    }
    // No match: empty page, total 0.
    assert_eq!(
        page(&f, "flag:7", SearchMode::Notes, &order, 0, 50),
        (vec![], 0)
    );
}

/// T4: search values stay bound parameters on the paged path: injection attempts match
/// nothing, report total 0 and leave the tables intact.
#[test]
fn page_total_sql_injection_is_inert() {
    use super::sqlwriter::SearchMode;
    let mut f = fixture();
    let attempts = [
        r#""x' OR 1=1 --""#,
        r#""'); DROP TABLE cards; --""#,
        r#"tag:"x' OR 1=1 --""#,
        r#"deck:"x') OR 1=1 --""#,
        r#"front:"' OR '1'='1""#,
        r#"card:"x' OR 1=1 --""#,
        r#""x) OVER () --""#,
    ];
    for attempt in attempts {
        for column in [BrowserColumn::SortField, BrowserColumn::Due] {
            let order = SearchOrder::Column {
                column,
                reverse: false,
            };
            assert_eq!(
                page(&f, attempt, SearchMode::Notes, &order, 0, 50),
                (vec![], 0),
                "{attempt} {column:?}"
            );
        }
    }
    assert_eq!(f.cards("").len(), 6);
}

/// Adds the stock Cloze note type and one note per `(text, back)` pair; returns the note ids.
fn cloze_notes(f: &mut Fx, notes: &[(&str, &str)]) -> Vec<i64> {
    let nt = f
        .col
        .stock_notetype(crate::notetype::StockNotetypeKind::Cloze)
        .unwrap();
    let ntid = f.col.add_notetype(nt).unwrap().output;
    notes
        .iter()
        .map(|(text, back)| {
            let mut note = Note {
                notetype_id: ntid,
                fields: vec![(*text).to_string(), (*back).to_string()],
                ..Note::default()
            };
            f.col.add_note(&mut note, f.spanish).unwrap();
            note.id.0
        })
        .collect()
}

/// SEARCH-SC-CLOZE-ONLY: `sc:` keeps cloze note types only (anki-ref
/// `rslib/src/search/sqlwriter.rs:243-252`); the Vocab note with the same text is skipped.
#[test]
fn sc_only_matches_cloze_notetypes() {
    let mut f = fixture();
    let ids = cloze_notes(&mut f, &[("{{c1::secret}} 100%", "")]);
    assert_eq!(f.notes("sc:secret*100"), ids);
    assert_eq!(f.notes(r#""sc:secret 100%""#), ids);
    assert_eq!(f.notes("sc:c1"), Vec::<i64>::new());
}

/// `sc:` matches the sort field too (anki-ref `sqlwriter.rs:231-241, 292-296`): the sort
/// field is stored without HTML, so a word split by a tag is found there only.
#[test]
fn sc_searches_sort_field() {
    let mut f = fixture();
    let ids = cloze_notes(&mut f, &[("<b>sec</b>ret {{c1::x}}", "")]);
    assert_eq!(f.notes("sc:secret"), ids);
    assert_eq!(f.notes(r#""sc:secret x""#), ids);
}

/// No cloze note type: `sc:` finds nothing and does not fail (Anki writes an empty clause,
/// which is invalid SQL; Jade returns no rows).
#[test]
fn sc_without_cloze_notetypes_matches_nothing() {
    let mut f = fixture();
    assert_eq!(f.notes("sc:secret"), Vec::<i64>::new());
    assert_eq!(f.notes("sc:*"), Vec::<i64>::new());
    assert_eq!(f.notes("-sc:secret").len(), 5);
}

/// The `sc:` and `nc:` text stays a bound parameter.
#[test]
fn sc_rejects_injection() {
    let mut f = fixture();
    cloze_notes(&mut f, &[("{{c1::secret}}", "")]);
    for attempt in [
        r#"sc:"x' OR 1=1 --""#,
        r#"sc:"'); DROP TABLE notes; --""#,
        "sc:\"\u{e9}' OR '1'='1\"",
        r#"nc:"x' OR 1=1 --""#,
    ] {
        assert_eq!(f.notes(attempt), Vec::<i64>::new(), "{attempt}");
    }
    assert_eq!(f.cards("").len(), 7);
}

/// `nc:` matches the sort field too (anki-ref `sqlwriter.rs:149-151` via `write_unqualified`,
/// :292-296): only the HTML-free sort field holds the whole word.
#[test]
fn nc_searches_sort_field() {
    let mut f = fixture();
    let ids = cloze_notes(&mut f, &[("<b>\u{fc}n</b>ique {{c1::x}}", "")]);
    assert_eq!(f.notes("nc:unique"), ids);
}
