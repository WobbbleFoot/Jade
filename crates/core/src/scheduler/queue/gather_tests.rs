//! Gathering tests (ANALYSIS §9.1 RULE, §9.3, §10). The fixture mirrors the parity scenario
//! `queue_order` (Anki 26.09.4): decks Q::A / Q::B, four new cards, four reviews, one interday
//! and one intraday learning card. Expected orders were checked against that fixture.

use super::*;
use crate::cards::{Card, CardType};
use crate::config::BoolKey;
use crate::deckconfig::DeckConfigInner;
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::ops::Op;
use crate::search::sqlfuncs::fnvhash;
use crate::time::FixedClock;

const NOW: i64 = 1_710_084_600;

struct Fixture {
    col: Collection,
    q: DeckId,
    a: DeckId,
    b: DeckId,
    nt: crate::ids::NotetypeId,
    today: i32,
    /// Label (fixture id / 100 − 1000: 1..=10) → card id.
    ids: HashMap<CardId, u32>,
}

#[derive(Clone, Copy)]
struct Spec {
    queue: CardQueue,
    due: i32,
    ivl: u32,
    factor: u16,
}

fn new_card(pos: i32) -> Spec {
    Spec {
        queue: CardQueue::New,
        due: pos,
        ivl: 0,
        factor: 0,
    }
}

impl Fixture {
    fn empty() -> Self {
        let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
        let q = col.add_deck("Q").unwrap().output;
        let a = col.add_deck("Q::A").unwrap().output;
        let b = col.add_deck("Q::B").unwrap().output;
        let mut nt = Notetype {
            name: "Two".into(),
            fields: vec![NoteField {
                name: "F".into(),
                ..NoteField::default()
            }],
            templates: ["C1", "C2"]
                .map(|name| CardTemplate {
                    name: name.into(),
                    ..CardTemplate::default()
                })
                .to_vec(),
            ..Notetype::default()
        };
        col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
            .unwrap();
        let today = i32::try_from(col.timing_today().unwrap().days_elapsed).unwrap();
        Self {
            col,
            q,
            a,
            b,
            nt: nt.id,
            today,
            ids: HashMap::new(),
        }
    }

    /// A note with one card per spec (template 0, 1, …); `labels` name the cards.
    fn note(&mut self, deck: DeckId, specs: &[(u32, Spec)]) -> Vec<CardId> {
        let mut note = Note {
            notetype_id: self.nt,
            fields: vec!["x".into()],
            ..Note::default()
        };
        let mut out = Vec::new();
        self.col
            .transact(Op::AddNote, |col| {
                col.add_note_only(&mut note)?;
                for (ord, (_, spec)) in specs.iter().enumerate() {
                    let ctype = match spec.queue {
                        CardQueue::New => CardType::New,
                        CardQueue::Review => CardType::Review,
                        _ => CardType::Learn,
                    };
                    let mut card = Card {
                        note_id: note.id,
                        deck_id: deck,
                        template_idx: u16::try_from(ord).unwrap(),
                        ctype,
                        queue: spec.queue,
                        due: spec.due,
                        interval: spec.ivl,
                        ease_factor: spec.factor,
                        reps: u32::from(spec.queue != CardQueue::New),
                        ..Card::default()
                    };
                    col.add_card(&mut card)?;
                    out.push(card.id);
                }
                Ok(())
            })
            .unwrap();
        for ((label, _), id) in specs.iter().zip(&out) {
            self.ids.insert(*id, *label);
        }
        out
    }

    fn card(&mut self, label: u32, deck: DeckId, spec: Spec) -> CardId {
        self.note(deck, &[(label, spec)])[0]
    }

    fn review(&self, overdue: i32, ivl: u32, factor: u16) -> Spec {
        Spec {
            queue: CardQueue::Review,
            due: self.today - overdue,
            ivl,
            factor,
        }
    }

    /// The parity scenario's ten cards.
    fn standard() -> Self {
        let mut f = Self::empty();
        let (a, b) = (f.a, f.b);
        f.card(1, a, new_card(1));
        f.card(2, b, new_card(2));
        f.card(3, a, new_card(3));
        f.card(4, b, new_card(4));
        f.card(5, a, f.review(0, 5, 2500));
        f.card(6, b, f.review(4, 30, 2100));
        f.card(7, a, f.review(2, 2, 2600));
        f.card(8, b, f.review(1, 100, 2300));
        let day_learn = Spec {
            queue: CardQueue::DayLearn,
            due: f.today - 1,
            ivl: 0,
            factor: 0,
        };
        f.card(9, a, day_learn);
        let intraday = Spec {
            queue: CardQueue::Learn,
            due: i32::try_from(NOW - 300).unwrap(),
            ivl: 0,
            factor: 0,
        };
        f.card(10, b, intraday);
        f
    }

    fn options(&mut self, edit: impl FnOnce(&mut DeckConfigInner)) {
        let mut config = self.col.config_for_deck(self.q).unwrap();
        edit(&mut config.inner);
        self.col.update_deck_config(config).unwrap();
    }

    fn labels(&self, cards: &[GatheredCard]) -> Vec<u32> {
        cards.iter().map(|c| self.ids[&c.id]).collect()
    }

    fn gather(&self, deck: DeckId) -> (Vec<u32>, Vec<u32>, Vec<u32>, Vec<u32>) {
        let g = self.col.gather_cards(deck).unwrap();
        (
            self.labels(&g.intraday_learning),
            self.labels(&g.day_learning),
            self.labels(&g.review),
            self.labels(&g.new),
        )
    }
}

#[test]
fn default_gather_order() {
    let f = Fixture::standard();
    let (intraday, day_learning, review, new) = f.gather(f.q);
    assert_eq!(intraday, [10]);
    assert_eq!(day_learning, [9]);
    // Day: most overdue first.
    assert_eq!(review, [6, 7, 8, 5]);
    // Deck priority: Q::A by position, then Q::B.
    assert_eq!(new, [1, 3, 2, 4]);
}

#[test]
fn every_review_order() {
    let cases = [
        (ReviewCardOrder::Day, vec![6, 7, 8, 5]),
        (ReviewCardOrder::DayThenDeck, vec![6, 7, 8, 5]),
        (ReviewCardOrder::DeckThenDay, vec![7, 5, 6, 8]),
        (ReviewCardOrder::IntervalsAscending, vec![7, 5, 6, 8]),
        (ReviewCardOrder::IntervalsDescending, vec![8, 6, 5, 7]),
        (ReviewCardOrder::EaseAscending, vec![6, 8, 5, 7]),
        (ReviewCardOrder::EaseDescending, vec![7, 5, 8, 6]),
        (ReviewCardOrder::Added, vec![5, 6, 7, 8]),
        (ReviewCardOrder::ReverseAdded, vec![8, 7, 6, 5]),
        // SM-2 retrievability: overdue relative to the interval (7: 2/2, 6: 4/30, 8: 1/100,
        // 5: 0/5).
        (ReviewCardOrder::RetrievabilityAscending, vec![7, 6, 8, 5]),
        (ReviewCardOrder::RetrievabilityDescending, vec![5, 8, 6, 7]),
        (ReviewCardOrder::RelativeOverdueness, vec![7, 6, 8, 5]),
    ];
    for (order, expected) in cases {
        let mut f = Fixture::standard();
        // SM-2 orders; `fsrs_ease_orders_use_difficulty` has the FSRS ones.
        f.col.set_bool(BoolKey::Fsrs, false).unwrap();
        f.options(|o| o.review_order = order);
        assert_eq!(f.gather(f.q).2, expected, "{order:?}");
    }
}

#[test]
fn random_review_order_is_fnvhash_of_id_and_mtime() {
    let mut f = Fixture::standard();
    f.options(|o| o.review_order = ReviewCardOrder::Random);
    let g = f.col.gather_cards(f.q).unwrap();
    let mut expected = g.review.clone();
    expected.sort_by_key(|c| fnvhash(&[c.id.0, c.mtime]));
    assert_eq!(g.review, expected);
    // Deterministic.
    assert_eq!(f.col.gather_cards(f.q).unwrap().review, g.review);
}

#[test]
fn fsrs_retrievability_orders_use_stability() {
    let mut f = Fixture::empty();
    let a = f.a;
    // Same due and interval; only the stored stability differs.
    let spec = f.review(3, 10, 2500);
    let low = f.card(1, a, spec);
    let high = f.card(2, a, spec);
    for (id, s) in [(low, 1.0f32), (high, 50.0)] {
        let mut card = f.col.get_card(id).unwrap().unwrap();
        card.data.fsrs_stability = Some(s);
        card.data.fsrs_difficulty = Some(5.0);
        f.col
            .transact(Op::SetDueDate, |col| col.update_card(&card))
            .unwrap();
    }
    f.col.set_bool(BoolKey::Fsrs, true).unwrap();
    f.options(|o| o.review_order = ReviewCardOrder::RetrievabilityAscending);
    assert_eq!(f.gather(f.q).2, [1, 2]);
    f.options(|o| o.review_order = ReviewCardOrder::RetrievabilityDescending);
    assert_eq!(f.gather(f.q).2, [2, 1]);
}

#[test]
fn every_gather_priority() {
    let positional = [
        (NewCardGatherPriority::Deck, vec![1, 3, 2, 4]),
        (NewCardGatherPriority::LowestPosition, vec![1, 2, 3, 4]),
        (NewCardGatherPriority::HighestPosition, vec![4, 3, 2, 1]),
    ];
    for (priority, expected) in positional {
        let mut f = Fixture::standard();
        f.options(|o| o.new_card_gather_priority = priority);
        assert_eq!(f.gather(f.q).3, expected, "{priority:?}");
    }

    let salt = i64::from(knuth_salt(
        Fixture::empty().col.timing_today().unwrap().days_elapsed,
    ));
    for priority in [
        NewCardGatherPriority::RandomNotes,
        NewCardGatherPriority::RandomCards,
        NewCardGatherPriority::DeckThenRandomNotes,
    ] {
        let mut f = Fixture::standard();
        f.options(|o| o.new_card_gather_priority = priority);
        let g = f.col.gather_cards(f.q).unwrap();
        let mut expected = g.new.clone();
        match priority {
            NewCardGatherPriority::RandomNotes => {
                expected.sort_by_key(|c| (fnvhash(&[c.note_id.0, salt]), c.template_idx));
            }
            NewCardGatherPriority::RandomCards => {
                expected.sort_by_key(|c| fnvhash(&[c.id.0, salt]));
            }
            _ => {
                // Deck by deck (Q::A before Q::B), random notes within each deck.
                expected.sort_by_key(|c| {
                    (
                        c.deck_id != f.a,
                        fnvhash(&[c.note_id.0, salt]),
                        c.template_idx,
                    )
                });
            }
        }
        assert_eq!(g.new, expected, "{priority:?}");
        assert_eq!(g.new.len(), 4);
    }
}

#[test]
fn salt_changes_daily() {
    assert_ne!(knuth_salt(100), knuth_salt(101));
    assert_eq!(knuth_salt(1), 2_654_435_761);
}

#[test]
fn limits_apply_and_new_cards_respect_remaining_review_limit() {
    let mut f = Fixture::standard();
    f.options(|o| {
        o.new_per_day = 1;
        o.reviews_per_day = 2;
    });
    let (intraday, day_learning, review, new) = f.gather(f.q);
    // Intraday learning is unlimited; interday learning comes before reviews.
    assert_eq!(intraday, [10]);
    assert_eq!(day_learning, [9]);
    assert_eq!(review, [6]);
    // The review limit is used up, so no new cards (parity: counts new 0, review 1).
    assert!(new.is_empty());
    let g = f.col.gather_cards(f.q).unwrap();
    assert!(g.limits.root_limit_reached(LimitKind::Review));

    f.col
        .set_bool(BoolKey::NewCardsIgnoreReviewLimit, true)
        .unwrap();
    assert_eq!(f.gather(f.q).3, [1]);
}

#[test]
fn child_deck_limits_are_a_tree() {
    let mut f = Fixture::standard();
    // Q::A gets its own preset with one new card a day.
    let mut inner = f.col.config_for_deck(f.a).unwrap().inner;
    inner.new_per_day = 1;
    let id = f.col.add_deck_config("small", Some(inner)).unwrap().output;
    let mut deck = f.col.get_deck(f.a).unwrap().unwrap();
    if let DeckKind::Normal(normal) = &mut deck.kind {
        normal.config_id = id;
    }
    f.col.update_deck(deck).unwrap();
    assert_eq!(f.gather(f.q).3, [1, 2, 4]);
    // Studying Q::A alone: only its cards.
    let (intraday, day_learning, review, new) = f.gather(f.a);
    assert!(intraday.is_empty());
    assert_eq!(day_learning, [9]);
    assert_eq!(review, [7, 5]);
    assert_eq!(new, [1]);
}

#[test]
fn intraday_learning_only_before_next_day() {
    let mut f = Fixture::empty();
    let next_day = f.col.timing_today().unwrap().next_day_at.0;
    let at = |due: i64| Spec {
        queue: CardQueue::Learn,
        due: i32::try_from(due).unwrap(),
        ivl: 0,
        factor: 0,
    };
    let b = f.b;
    f.card(1, b, at(next_day - 1));
    f.card(2, b, at(next_day));
    f.card(3, b, at(NOW - 600));
    let preview = Spec {
        queue: CardQueue::PreviewRepeat,
        ..at(NOW)
    };
    f.card(4, b, preview);
    assert_eq!(f.gather(f.q).0, [3, 4, 1]);
}

#[test]
fn excludes_other_decks_suspended_buried_and_not_due() {
    let mut f = Fixture::empty();
    let other = f.col.add_deck("Other").unwrap().output;
    let a = f.a;
    f.card(1, other, new_card(1));
    f.card(2, other, f.review(1, 3, 2500));
    let tomorrow = Spec {
        due: f.today + 1,
        ..f.review(0, 3, 2500)
    };
    f.card(3, a, tomorrow);
    for queue in [
        CardQueue::Suspended,
        CardQueue::SchedBuried,
        CardQueue::UserBuried,
    ] {
        let spec = Spec {
            queue,
            ..f.review(1, 3, 2500)
        };
        f.card(4, a, spec);
    }
    f.card(5, a, new_card(2));
    f.card(6, a, f.review(0, 3, 2500));
    let (intraday, day_learning, review, new) = f.gather(f.q);
    assert!(intraday.is_empty() && day_learning.is_empty());
    assert_eq!(review, [6]);
    assert_eq!(new, [5]);
}

#[test]
fn siblings_are_skipped_per_bury_settings() {
    // Without bury settings, siblings are all gathered.
    let mut f = Fixture::empty();
    let a = f.a;
    let (r3, r2, r1) = (
        f.review(3, 3, 2500),
        f.review(2, 3, 2500),
        f.review(1, 3, 2500),
    );
    f.note(a, &[(1, new_card(1)), (2, new_card(1))]);
    f.note(a, &[(3, r3), (4, new_card(2))]);
    f.note(a, &[(5, r2), (6, r1)]);
    assert_eq!(f.gather(f.q).3, [1, 2, 4]);
    assert_eq!(f.gather(f.q).2, [3, 5, 6]);

    // bury_new: the second new sibling and the new sibling of a queued review are skipped.
    f.options(|o| o.bury_new = true);
    assert_eq!(f.gather(f.q).3, [1]);
    assert_eq!(f.gather(f.q).2, [3, 5, 6]);

    // bury_reviews: review siblings skipped too.
    f.options(|o| o.bury_reviews = true);
    assert_eq!(f.gather(f.q).2, [3, 5]);
}

#[test]
fn intraday_learning_registers_siblings() {
    let mut f = Fixture::empty();
    let a = f.a;
    let learn = Spec {
        queue: CardQueue::Learn,
        due: i32::try_from(NOW).unwrap(),
        ivl: 0,
        factor: 0,
    };
    let day_learn = Spec {
        queue: CardQueue::DayLearn,
        due: f.today,
        ivl: 0,
        factor: 0,
    };
    f.note(a, &[(1, learn), (2, day_learn)]);
    assert_eq!(f.gather(f.q).1, [2]);
    f.options(|o| o.bury_interday_learning = true);
    let (intraday, day_learning, _, _) = f.gather(f.q);
    assert_eq!(intraday, [1]);
    assert!(day_learning.is_empty());
}

#[test]
fn filtered_deck_cards_count_against_their_current_deck() {
    let mut f = Fixture::standard();
    // Move review 6 (home Q::B) into a filtered deck outside Q: it leaves Q's queue.
    let filtered = f.col.add_deck("F").unwrap().output;
    let id = *f.ids.iter().find(|(_, l)| **l == 6).unwrap().0;
    let mut card = f.col.get_card(id).unwrap().unwrap();
    card.original_deck_id = card.deck_id;
    card.original_due = card.due;
    card.deck_id = filtered;
    f.col
        .transact(Op::SetDueDate, |col| col.update_card(&card))
        .unwrap();
    assert_eq!(f.gather(f.q).2, [7, 8, 5]);
    assert_eq!(f.gather(filtered).2, [6]);
}

#[test]
fn unknown_deck_is_not_found() {
    let f = Fixture::empty();
    assert!(f.col.gather_cards(DeckId(424_242)).is_err());
}

#[test]
fn fnvhash_matches_fnv1a_reference() {
    // FNV-1a 64 of no bytes is the offset basis; of eight zero bytes, a known value.
    assert_eq!(fnvhash(&[]) as u64, 0xcbf2_9ce4_8422_2325);
    let mut reference: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in 1i64.to_le_bytes() {
        reference ^= u64::from(byte);
        reference = reference.wrapping_mul(0x100_0000_01b3);
    }
    assert_eq!(fnvhash(&[1]) as u64, reference);
}

/// QUEUE-ORDER (finding 28): under FSRS the ease orders sort by difficulty, "ascending ease"
/// being the hardest first (Anki rslib/src/storage/card/mod.rs:865-876). A card without a
/// difficulty sorts as SQL NULL: last when descending, first when ascending. The order decides
/// which cards the review limit lets through.
#[test]
fn fsrs_ease_orders_use_difficulty() {
    let mut f = Fixture::empty();
    let a = f.a;
    // The stored ease says the opposite of the difficulty.
    for (label, factor, difficulty) in [
        (1, 1500, Some(2.0f32)),
        (2, 2000, Some(9.0)),
        (3, 2500, Some(5.0)),
        (4, 3000, None),
    ] {
        let spec = f.review(3, 10, factor);
        let id = f.card(label, a, spec);
        let mut card = f.col.get_card(id).unwrap().unwrap();
        card.data.fsrs_stability = difficulty.map(|_| 10.0);
        card.data.fsrs_difficulty = difficulty;
        f.col
            .transact(Op::SetDueDate, |col| col.update_card(&card))
            .unwrap();
    }
    f.col.set_bool(BoolKey::Fsrs, true).unwrap();
    f.options(|o| o.review_order = ReviewCardOrder::EaseAscending);
    assert_eq!(f.gather(f.q).2, [2, 3, 1, 4]);
    f.options(|o| o.review_order = ReviewCardOrder::EaseDescending);
    assert_eq!(f.gather(f.q).2, [4, 1, 3, 2]);
    f.options(|o| {
        o.review_order = ReviewCardOrder::EaseAscending;
        o.reviews_per_day = 2;
    });
    assert_eq!(f.gather(f.q).2, [2, 3]);
    // SM-2 keeps the ease.
    f.col.set_bool(BoolKey::Fsrs, false).unwrap();
    assert_eq!(f.gather(f.q).2, [1, 2]);
}
