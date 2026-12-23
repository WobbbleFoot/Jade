//! Sorting and mixing (ANALYSIS §9.3–9.4 RULE). The `parity_*` test replays every scenario of
//! the `queue_order` parity fixture (Anki 26.09.4, P05.06a) and checks the full session order:
//! intraday learning due now, then the mixed main queue.

use super::*;
use crate::cards::{Card, CardQueue, CardType};
use crate::deckconfig::{DeckConfigInner, NewCardGatherPriority, ReviewCardOrder};
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::ops::Op;
use crate::time::FixedClock;

const NOW: i64 = 1_710_084_600;

fn intersperse(one: &[u32], two: &[u32]) -> Vec<u32> {
    Intersperser::new(one.iter().copied(), two.iter().copied()).collect()
}

#[test]
fn intersperser_spreads_the_shorter_list() {
    // (5, 2): ratio 2 → two after the 2nd and 4th of one.
    assert_eq!(
        intersperse(&[1, 2, 3, 4, 5], &[10, 20]),
        [1, 2, 10, 3, 4, 20, 5]
    );
    // (2, 5): ratio 0.5.
    assert_eq!(
        intersperse(&[1, 2], &[10, 20, 30, 40, 50]),
        [10, 1, 20, 30, 2, 40, 50]
    );
    assert_eq!(intersperse(&[], &[10, 20, 30]), [10, 20, 30]);
    assert_eq!(intersperse(&[1, 2, 3], &[]), [1, 2, 3]);
    assert_eq!(intersperse(&[], &[]), Vec::<u32>::new());
    let it = Intersperser::new(vec![1, 2, 3].into_iter(), vec![9].into_iter());
    assert_eq!(it.len(), 4);
}

#[test]
fn sized_chain_and_mix_modes() {
    let chain = SizedChain::new(vec![1, 2].into_iter(), vec![3].into_iter());
    assert_eq!(chain.len(), 3);
    assert_eq!(chain.collect::<Vec<_>>(), [1, 2, 3]);
    assert_eq!(
        merge(vec![1, 2, 3], vec![9], ReviewMix::AfterReviews),
        [1, 2, 3, 9]
    );
    assert_eq!(
        merge(vec![1, 2, 3], vec![9], ReviewMix::BeforeReviews),
        [9, 1, 2, 3]
    );
    assert_eq!(
        merge(vec![1, 2, 3], vec![9], ReviewMix::MixWithReviews),
        // Ratio (3+1)/(1+1) = 2: the single item lands after the 2nd.
        [1, 2, 9, 3]
    );
}

fn gathered(id: i64, note: i64, template: u16, reps: u32, due: i32) -> GatheredCard {
    GatheredCard {
        id: CardId(id),
        note_id: NoteId(note),
        deck_id: DeckId(1),
        home_deck_id: DeckId(1),
        template_idx: template,
        queue: CardQueue::New,
        due,
        original_due: 0,
        interval: 0,
        ease_factor: 0,
        reps,
        mtime: 0,
        data: Default::default(),
    }
}

#[test]
fn new_sort_orders() {
    let cards = vec![
        gathered(1, 10, 1, 0, 1),
        gathered(2, 10, 0, 0, 1),
        gathered(3, 20, 1, 0, 2),
        gathered(4, 20, 0, 0, 2),
        gathered(5, 30, 0, 0, 3),
    ];
    let ids = |order| {
        let mut c = cards.clone();
        sort_new(&mut c, order, 7);
        c.iter().map(|c| c.id.0).collect::<Vec<_>>()
    };
    // Stable by template.
    assert_eq!(ids(NewCardSortOrder::Template), [2, 4, 5, 1, 3]);
    assert_eq!(ids(NewCardSortOrder::NoSort), [1, 2, 3, 4, 5]);
    let salt = knuth_salt(7);
    let mut by_hash = vec![1i64, 2, 3, 4, 5];
    by_hash.sort_by_key(|id| hash_with_salt(*id, salt));
    assert_eq!(ids(NewCardSortOrder::RandomCard), by_hash);
    // Template first, random within.
    let tr = ids(NewCardSortOrder::TemplateThenRandom);
    let mut t0 = vec![2i64, 4, 5];
    t0.sort_by_key(|id| hash_with_salt(*id, salt));
    let mut t1 = vec![1i64, 3];
    t1.sort_by_key(|id| hash_with_salt(*id, salt));
    assert_eq!(tr, [t0, t1].concat());
    // Notes kept together, template order inside.
    let rn = ids(NewCardSortOrder::RandomNoteThenTemplate);
    let mut notes = [10i64, 20, 30];
    notes.sort_by_key(|n| hash_with_salt(*n, salt));
    let expected: Vec<i64> = notes
        .iter()
        .flat_map(|n| match n {
            10 => vec![2, 1],
            20 => vec![4, 3],
            _ => vec![5],
        })
        .collect();
    assert_eq!(rn, expected);
    // The day changes the random order's salt.
    let mut other_day = cards.clone();
    sort_new(&mut other_day, NewCardSortOrder::RandomCard, 8);
    let mut c7 = cards.clone();
    sort_new(&mut c7, NewCardSortOrder::RandomCard, 7);
    assert_ne!(
        other_day.iter().map(|c| c.id).collect::<Vec<_>>(),
        c7.iter().map(|c| c.id).collect::<Vec<_>>()
    );
}

#[test]
fn intraday_learning_attempted_first_then_due() {
    let mut cards = vec![
        gathered(1, 1, 0, 0, 500),
        gathered(2, 2, 0, 3, 900),
        gathered(3, 3, 0, 1, 100),
        gathered(4, 4, 0, 0, 50),
    ];
    sort_intraday_learning(&mut cards);
    assert_eq!(
        cards.iter().map(|c| c.id.0).collect::<Vec<_>>(),
        [3, 2, 4, 1]
    );
}

// --- Parity with the `queue_order` fixture ---------------------------------------------

/// The fixture's ten cards: `(id, deck "A"/"B", queue, days overdue, ivl, factor, reps)`.
const CARDS: [(i64, &str, CardQueue, i32, u32, u16, u32); 10] = [
    (100_100, "A", CardQueue::New, 0, 0, 0, 0),
    (100_200, "B", CardQueue::New, 0, 0, 0, 0),
    (100_300, "A", CardQueue::New, 0, 0, 0, 0),
    (100_400, "B", CardQueue::New, 0, 0, 0, 0),
    (100_500, "A", CardQueue::Review, 0, 5, 2500, 3),
    (100_600, "B", CardQueue::Review, 4, 30, 2100, 7),
    (100_700, "A", CardQueue::Review, 2, 2, 2600, 2),
    (100_800, "B", CardQueue::Review, 1, 100, 2300, 9),
    (100_900, "A", CardQueue::DayLearn, 1, 0, 0, 2),
    (101_000, "B", CardQueue::Learn, 0, 0, 0, 1),
];

fn parity_collection(edit: impl FnOnce(&mut DeckConfigInner)) -> (Collection, DeckId) {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    // Recorded with FSRS off, as the testkit's replay of the same fixture sets it. FSRS (Jade's
    // default for a new collection) changes the ease orders (Anki storage/card/mod.rs:865-876).
    col.set_bool(crate::config::BoolKey::Fsrs, false).unwrap();
    let q = col.add_deck("Q").unwrap().output;
    let a = col.add_deck("Q::A").unwrap().output;
    let b = col.add_deck("Q::B").unwrap().output;
    let mut config = col.config_for_deck(q).unwrap();
    edit(&mut config.inner);
    col.update_deck_config(config).unwrap();
    let mut nt = Notetype {
        name: "Basic".into(),
        fields: vec![NoteField {
            name: "F".into(),
            ..NoteField::default()
        }],
        templates: vec![CardTemplate {
            name: "C".into(),
            ..CardTemplate::default()
        }],
        ..Notetype::default()
    };
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    let today = i32::try_from(col.timing_today().unwrap().days_elapsed).unwrap();
    let mut position = 0;
    for (id, deck, queue, overdue, ivl, factor, reps) in CARDS {
        let deck = if deck == "A" { a } else { b };
        let ctype = match queue {
            CardQueue::New => CardType::New,
            CardQueue::Review => CardType::Review,
            _ => CardType::Learn,
        };
        let due = match queue {
            CardQueue::New => {
                position += 1;
                position
            }
            CardQueue::Learn => i32::try_from(NOW - 300).unwrap(),
            _ => today - overdue,
        };
        let mut note = Note {
            id: NoteId(id),
            notetype_id: nt.id,
            fields: vec!["x".into()],
            ..Note::default()
        };
        col.transact(Op::AddNote, |col| {
            col.add_note_only(&mut note)?;
            col.add_card(&mut Card {
                id: CardId(id),
                note_id: note.id,
                deck_id: deck,
                ctype,
                queue,
                due,
                interval: ivl,
                ease_factor: factor,
                reps,
                ..Card::default()
            })
        })
        .unwrap();
    }
    (col, q)
}

/// Session order: intraday learning due now, then main.
fn session_order(col: &Collection, deck: DeckId) -> (Vec<i64>, QueueCounts) {
    let queues = col.build_queues(deck).unwrap();
    let now = col.timing_today().unwrap().now;
    let mut order: Vec<i64> = queues
        .intraday_learning
        .iter()
        .filter(|e| e.due <= now)
        .map(|e| e.id.0)
        .collect();
    order.extend(queues.main.iter().map(|e| e.id.0));
    (order, queues.counts)
}

#[test]
fn parity_queue_order_fixture() {
    let base = [
        101_000, 100_600, 100_100, 100_700, 100_300, 100_900, 100_200, 100_800, 100_400, 100_500,
    ];
    type Edit = fn(&mut DeckConfigInner);
    let scenarios: [(&str, Edit, Vec<i64>); 15] = [
        ("default", |_| {}, base.to_vec()),
        (
            "newGatherPriority=1",
            |o| o.new_card_gather_priority = NewCardGatherPriority::LowestPosition,
            vec![
                101_000, 100_600, 100_100, 100_700, 100_200, 100_900, 100_300, 100_800, 100_400,
                100_500,
            ],
        ),
        (
            "newGatherPriority=2",
            |o| o.new_card_gather_priority = NewCardGatherPriority::HighestPosition,
            vec![
                101_000, 100_600, 100_400, 100_700, 100_300, 100_900, 100_200, 100_800, 100_100,
                100_500,
            ],
        ),
        (
            "newSortOrder=1",
            |o| o.new_card_sort_order = NewCardSortOrder::NoSort,
            base.to_vec(),
        ),
        (
            "newSortOrder=4",
            |o| o.new_card_sort_order = NewCardSortOrder::RandomCard,
            vec![
                101_000, 100_600, 100_200, 100_700, 100_300, 100_900, 100_100, 100_800, 100_400,
                100_500,
            ],
        ),
        (
            "newMix=1",
            |o| o.new_mix = ReviewMix::AfterReviews,
            vec![
                101_000, 100_600, 100_700, 100_900, 100_800, 100_500, 100_100, 100_300, 100_200,
                100_400,
            ],
        ),
        (
            "newMix=2",
            |o| o.new_mix = ReviewMix::BeforeReviews,
            vec![
                101_000, 100_100, 100_300, 100_200, 100_400, 100_600, 100_700, 100_900, 100_800,
                100_500,
            ],
        ),
        (
            "interdayLearningMix=1",
            |o| o.interday_learning_mix = ReviewMix::AfterReviews,
            vec![
                101_000, 100_600, 100_100, 100_700, 100_300, 100_800, 100_200, 100_500, 100_400,
                100_900,
            ],
        ),
        (
            "interdayLearningMix=2",
            |o| o.interday_learning_mix = ReviewMix::BeforeReviews,
            vec![
                101_000, 100_900, 100_100, 100_600, 100_300, 100_700, 100_200, 100_800, 100_400,
                100_500,
            ],
        ),
        (
            "reviewOrder=1",
            |o| o.review_order = ReviewCardOrder::DayThenDeck,
            base.to_vec(),
        ),
        (
            "reviewOrder=2",
            |o| o.review_order = ReviewCardOrder::DeckThenDay,
            vec![
                101_000, 100_700, 100_100, 100_500, 100_300, 100_900, 100_200, 100_600, 100_400,
                100_800,
            ],
        ),
        (
            "reviewOrder=3",
            |o| o.review_order = ReviewCardOrder::IntervalsAscending,
            vec![
                101_000, 100_700, 100_100, 100_500, 100_300, 100_900, 100_200, 100_600, 100_400,
                100_800,
            ],
        ),
        (
            "reviewOrder=4",
            |o| o.review_order = ReviewCardOrder::IntervalsDescending,
            vec![
                101_000, 100_800, 100_100, 100_600, 100_300, 100_900, 100_200, 100_500, 100_400,
                100_700,
            ],
        ),
        (
            "reviewOrder=5",
            |o| o.review_order = ReviewCardOrder::EaseAscending,
            vec![
                101_000, 100_600, 100_100, 100_800, 100_300, 100_900, 100_200, 100_500, 100_400,
                100_700,
            ],
        ),
        (
            "reviewOrder=6",
            |o| o.review_order = ReviewCardOrder::EaseDescending,
            vec![
                101_000, 100_700, 100_100, 100_500, 100_300, 100_900, 100_200, 100_800, 100_400,
                100_600,
            ],
        ),
    ];
    for (name, edit, expected) in scenarios {
        let (col, q) = parity_collection(edit);
        let (order, counts) = session_order(&col, q);
        assert_eq!(order, expected, "{name}");
        assert_eq!(
            counts,
            QueueCounts {
                new: 4,
                learning: 2,
                review: 4
            },
            "{name}"
        );
    }

    // "new__perDay=1,rev__perDay=2".
    let (col, q) = parity_collection(|o| {
        o.new_per_day = 1;
        o.reviews_per_day = 2;
    });
    let (order, counts) = session_order(&col, q);
    assert_eq!(order, [101_000, 100_600, 100_900]);
    assert_eq!(
        counts,
        QueueCounts {
            new: 0,
            learning: 2,
            review: 1
        }
    );
}

#[test]
fn queues_record_day_deck_and_learn_ahead() {
    let (col, q) = parity_collection(|_| {});
    let queues = col.build_queues(q).unwrap();
    let timing = col.timing_today().unwrap();
    assert_eq!(queues.current_day, timing.days_elapsed);
    assert_eq!(queues.build_time, timing.now);
    assert_eq!(queues.selected_deck, q);
    assert_eq!(queues.learn_ahead_secs, 20 * 60);
    assert_eq!(queues.intraday_learning.len(), 1);
    assert_eq!(queues.main.len(), 9);
    assert!(
        queues
            .main
            .iter()
            .filter(|e| e.kind == QueueEntryKind::New)
            .count()
            == 4
    );
}
