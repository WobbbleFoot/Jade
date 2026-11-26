//! Session engine (ANALYSIS §9.5–9.6): a scripted session with a fixed clock, incremental
//! updates after answers, the learning nudge, invalidation and undo.

use std::fmt::Write as _;

use super::*;
use crate::cards::{CardType, Flag};
use crate::deckconfig::DeckConfigInner;
use crate::ids::{CardId, DeckId, NoteId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::ops::Op;
use crate::scheduler::answering::CardAnswer;
use crate::scheduler::queue::StudyScope;
use crate::scheduler::states::Rating;
use crate::time::FixedClock;

const NOW: i64 = 1_710_084_600;

struct Fx {
    col: Collection,
    clock: FixedClock,
    deck: DeckId,
}

impl Fx {
    /// `new` new cards and `reviews` reviews due today (overdue by 0..), one note each.
    fn new(new: usize, reviews: usize) -> Self {
        let clock = FixedClock::at_secs(NOW);
        let mut col = Collection::new_in_memory(clock.clone()).unwrap();
        col.set_bool(crate::config::BoolKey::Fsrs, false).unwrap();
        let deck = col.add_deck("S").unwrap().output;
        col.set_current_deck(deck).unwrap();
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
        for i in 0..new + reviews {
            let review = i >= new;
            let mut note = Note {
                notetype_id: nt.id,
                fields: vec![format!("n{i}")],
                ..Note::default()
            };
            col.transact(Op::AddNote, |col| {
                col.add_note_only(&mut note)?;
                col.add_card(&mut Card {
                    note_id: note.id,
                    deck_id: deck,
                    ctype: if review {
                        CardType::Review
                    } else {
                        CardType::New
                    },
                    queue: if review {
                        CardQueue::Review
                    } else {
                        CardQueue::New
                    },
                    due: if review {
                        today - i32::try_from(i - new).unwrap()
                    } else {
                        i32::try_from(i + 1).unwrap()
                    },
                    interval: if review { 5 } else { 0 },
                    ease_factor: if review { 2500 } else { 0 },
                    reps: u32::from(review) * 3,
                    ..Card::default()
                })
            })
            .unwrap();
        }
        Self { col, clock, deck }
    }

    fn next(&mut self) -> Option<QueuedCard> {
        self.col.get_queued_cards(1, false).unwrap().cards.pop()
    }

    fn answer(&mut self, queued: &QueuedCard, rating: Rating) {
        let new_state = match rating {
            Rating::Again => queued.states.again,
            Rating::Hard => queued.states.hard,
            Rating::Good => queued.states.good,
            Rating::Easy => queued.states.easy,
        };
        self.col
            .answer_card(&CardAnswer {
                card_id: queued.card.id,
                current_state: queued.states.current,
                new_state,
                rating,
                answered_at: self.col.now_millis(),
                milliseconds_taken: 4000,
                custom_data: None,
            })
            .unwrap();
    }

    fn counts(&mut self) -> (u32, u32, u32) {
        let c = self.col.queue_counts().unwrap();
        (c.new, c.learning, c.review)
    }
}

/// Ratings for the scripted session (cycled).
const SCRIPT: [Rating; 7] = [
    Rating::Good,
    Rating::Again,
    Rating::Good,
    Rating::Easy,
    Rating::Good,
    Rating::Hard,
    Rating::Good,
];

#[test]
fn scripted_thirty_answer_session() {
    let mut f = Fx::new(15, 10);
    let first_build = f.col.state.card_queues.as_ref().map(|q| q.build_time);
    assert!(first_build.is_none());
    let mut log = String::new();
    let mut labels: std::collections::HashMap<CardId, usize> = Default::default();
    let mut answers = 0;
    let mut waits = 0;
    while answers < 30 {
        let Some(card) = f.next() else {
            // Only learning cards due later: wait for them (the congrats countdown).
            waits += 1;
            assert!(waits < 50, "session stalled");
            f.clock.advance_secs(60);
            continue;
        };
        waits = 0;
        let n = labels.len();
        let label = *labels.entry(card.card.id).or_insert(n);
        let (new, learn, review) = f.counts();
        writeln!(
            log,
            "{answers:02} c{label:02} {:?} {new}/{learn}/{review}",
            card.kind
        )
        .unwrap();
        f.answer(&card, SCRIPT[answers % SCRIPT.len()]);
        answers += 1;
        f.clock.advance_secs(15);
    }
    // The queue was built once and then updated incrementally (no rebuild per answer).
    let built = f.col.state.card_queues.as_ref().unwrap().build_time;
    assert_eq!(
        built.0, NOW,
        "queues were rebuilt during the session:\n{log}"
    );

    let expected = SESSION_SNAPSHOT;
    assert_eq!(log, expected, "session log:\n{log}");
}

/// Session log for `scripted_thirty_answer_session`: `answer# card kind new/learn/review`
/// before each answer. Learn steps 1m/10m, learn-ahead 20m, 15 s per answer.
const SESSION_SNAPSHOT: &str = "\
00 c00 New 15/0/10\n\
01 c01 Review 14/1/10\n\
02 c02 New 14/2/9\n\
03 c03 Review 13/3/9\n\
04 c04 New 13/3/8\n\
05 c05 New 12/4/8\n\
06 c06 Review 11/5/8\n\
07 c07 New 11/5/7\n\
08 c08 Review 10/6/7\n\
09 c09 New 10/7/6\n\
10 c10 New 9/8/6\n\
11 c11 Review 8/8/6\n\
12 c12 New 8/8/5\n\
13 c13 Review 7/9/5\n\
14 c14 New 7/9/4\n\
15 c15 New 6/10/4\n\
16 c16 Review 5/11/4\n\
17 c17 New 5/11/3\n\
18 c18 Review 4/11/3\n\
19 c15 Learning 4/11/2\n\
20 c19 New 4/11/2\n\
21 c20 New 3/12/2\n\
22 c21 Review 2/13/2\n\
23 c22 New 2/14/1\n\
24 c23 Review 1/15/1\n\
25 c24 New 1/15/0\n\
26 c05 Learning 0/16/0\n\
27 c12 Learning 0/16/0\n\
28 c00 Learning 0/16/0\n\
29 c01 Learning 0/15/0\n\
";

#[test]
fn counts_update_incrementally_and_learning_is_requeued() {
    let mut f = Fx::new(2, 1);
    assert_eq!(f.counts(), (2, 0, 1));
    let first = f.next().unwrap();
    // Main order: review mixed with new (review first, ratio (1+1)/(2+1)).
    assert_eq!(first.kind, QueueEntryKind::New);
    f.answer(&first, Rating::Again);
    // The card is now in intraday learning (1 min), within learn-ahead.
    assert_eq!(f.counts(), (1, 1, 1));
    let queues = f.col.state.card_queues.as_ref().unwrap();
    assert_eq!(queues.intraday_learning.len(), 1);
    assert_eq!(queues.intraday_learning[0].id, first.card.id);
    // Not due yet → the main queue comes first.
    let second = f.next().unwrap();
    assert_ne!(second.card.id, first.card.id);
    // After a minute it is due now and comes before the main queue.
    f.clock.advance_secs(61);
    assert_eq!(f.next().unwrap().card.id, first.card.id);
}

#[test]
fn learning_card_is_nudged_behind_the_next_when_main_is_empty() {
    let mut f = Fx::new(2, 0);
    let a = f.next().unwrap();
    f.answer(&a, Rating::Again);
    let b = f.next().unwrap();
    assert_ne!(a.card.id, b.card.id);
    f.answer(&b, Rating::Again);
    // Main is empty; both are learning within learn-ahead. Advance past both dues.
    f.clock.advance_secs(120);
    let first = f.next().unwrap();
    assert_eq!(first.card.id, a.card.id);
    f.answer(&first, Rating::Again);
    // a would be due again in 1 min, before b's next due; with main empty it is nudged
    // behind b so the same card isn't shown twice in a row.
    let next = f.next().unwrap();
    assert_eq!(next.card.id, b.card.id);
}

#[test]
fn presentation_order_now_main_ahead_and_intraday_only() {
    let mut f = Fx::new(1, 1);
    let first = f.next().unwrap();
    f.answer(&first, Rating::Again); // learning, due in 60 s (ahead)
    let all = f.col.get_queued_cards(10, false).unwrap();
    let kinds: Vec<_> = all.cards.iter().map(|c| c.kind).collect();
    // main first, then the learning card due within learn-ahead.
    assert_eq!(kinds.last(), Some(&QueueEntryKind::Learning));
    assert_eq!(all.cards.len(), 2);
    let only = f.col.get_queued_cards(10, true).unwrap();
    assert_eq!(only.cards.len(), 1);
    assert_eq!(only.cards[0].card.id, first.card.id);
    // Button intervals come with the card.
    assert_eq!(all.cards[0].button_intervals_secs.len(), 4);
    assert!(all.cards[0].button_intervals_secs[2] > 0);
}

#[test]
fn rebuilds_on_day_rollover_deck_change_settings_and_suspend() {
    let mut f = Fx::new(3, 0);
    f.next().unwrap();
    let built = f.col.state.card_queues.as_ref().unwrap().build_time;
    // Settings change (preset limit).
    f.clock.advance_secs(5);
    let mut config = f.col.config_for_deck(f.deck).unwrap();
    config.inner = DeckConfigInner {
        new_per_day: 1,
        ..config.inner
    };
    f.col.update_deck_config(config).unwrap();
    assert_eq!(f.counts(), (1, 0, 0));
    assert_ne!(f.col.state.card_queues.as_ref().unwrap().build_time, built);
    // Suspending the shown card removes it (the op invalidates the queues).
    let shown = f.next().unwrap();
    f.col
        .bury_or_suspend_cards(
            &[shown.card.id],
            crate::scheduler::manual::BuryOrSuspendMode::Suspend,
        )
        .unwrap();
    assert_ne!(f.next().map(|c| c.card.id), Some(shown.card.id));
    // Deck change.
    let other = f.col.add_deck("Other").unwrap().output;
    f.col.set_current_deck(other).unwrap();
    assert!(f.next().is_none());
    f.col.set_current_deck(f.deck).unwrap();
    // Day rollover: limits reset.
    f.clock.advance_days(1);
    assert_eq!(f.counts().0, 1);
    assert_eq!(
        f.col.state.card_queues.as_ref().unwrap().current_day,
        f.col.timing_today().unwrap().days_elapsed
    );
}

#[test]
fn undo_mid_session_restores_card_and_counts() {
    let mut f = Fx::new(3, 2);
    for rating in [Rating::Good, Rating::Again] {
        let c = f.next().unwrap();
        f.answer(&c, rating);
        f.clock.advance_secs(10);
    }
    let before = f.next().unwrap();
    let counts_before = f.counts();
    f.answer(&before, Rating::Good);
    assert_ne!(f.counts(), counts_before);
    f.col.undo().unwrap();
    assert_eq!(f.counts(), counts_before);
    let again = f.next().unwrap();
    assert_eq!(again.card.id, before.card.id);
    assert_eq!(again.states, before.states);
}

#[test]
fn flagging_does_not_rebuild() {
    let mut f = Fx::new(2, 0);
    let c = f.next().unwrap();
    let built = f.col.state.card_queues.as_ref().unwrap().build_time;
    f.clock.advance_secs(5);
    f.col.set_card_flag(&[c.card.id], Flag::Red).unwrap();
    assert_eq!(f.next().unwrap().card.id, c.card.id);
    assert_eq!(f.col.state.card_queues.as_ref().unwrap().build_time, built);
}

#[test]
fn scheduler_slot_lives_with_the_queues() {
    let mut f = Fx::new(1, 0);
    f.next().unwrap();
    f.col
        .session_queues_mut()
        .unwrap()
        .scheduler_slot
        .set(42u32);
    let got = f
        .col
        .session_queues_mut()
        .unwrap()
        .scheduler_slot
        .get::<u32>();
    assert_eq!(got.as_deref(), Some(&42));
    assert!(
        f.col
            .session_queues_mut()
            .unwrap()
            .scheduler_slot
            .get::<String>()
            .is_none()
    );
    f.col.clear_study_queues();
    assert!(f.col.session_queues_mut().is_none());
    let _ = NoteId(0);
}

/// Answer → next card must stay well under the reviewer's 50 ms budget (P11.04) with a
/// realistic queue. Asserted in release only; debug checks behaviour.
#[test]
fn answer_to_next_card_is_fast() {
    let mut f = Fx::new(400, 400);
    let first = f.next().unwrap();
    f.answer(&first, Rating::Good);
    let start = std::time::Instant::now();
    let next = f.next().unwrap();
    let elapsed = start.elapsed();
    assert_ne!(next.card.id, first.card.id);
    eprintln!("next card after answer: {elapsed:?}");
    if !cfg!(debug_assertions) {
        assert!(elapsed.as_millis() < 50, "took {elapsed:?}");
    }
}

// --- Collection-wide scope (P06.06, A-P11.01) -------------------------------------------

/// Adds `count` new cards to `deck` (one note each) with a fresh one-template note type.
fn add_new_cards(col: &mut Collection, deck: DeckId, count: usize) -> Vec<CardId> {
    let mut nt = Notetype {
        name: format!("NT{}", deck.0),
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
    let mut ids = Vec::new();
    for i in 0..count {
        let mut note = Note {
            notetype_id: nt.id,
            fields: vec![format!("{i}")],
            ..Note::default()
        };
        col.transact(Op::AddNote, |col| {
            col.add_note_only(&mut note)?;
            let mut card = Card {
                note_id: note.id,
                deck_id: deck,
                due: i32::try_from(i + 1).unwrap(),
                ..Card::default()
            };
            col.add_card(&mut card)?;
            ids.push(card.id);
            Ok(())
        })
        .unwrap();
    }
    ids
}

/// A deck with its own preset (`new` per day).
fn deck_with_limit(col: &mut Collection, name: &str, new: u32) -> DeckId {
    let deck = col.add_deck(name).unwrap().output;
    let inner = DeckConfigInner {
        new_per_day: new,
        ..DeckConfigInner::default()
    };
    let preset = col
        .add_deck_config(&format!("p-{name}"), Some(inner))
        .unwrap()
        .output;
    let mut d = col.get_deck(deck).unwrap().unwrap();
    if let crate::decks::DeckKind::Normal(normal) = &mut d.kind {
        normal.config_id = preset;
    }
    col.update_deck(d).unwrap();
    deck
}

#[test]
fn collection_scope_spans_every_top_level_deck_with_its_own_limits() {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    let a = deck_with_limit(&mut col, "A", 2);
    let b = deck_with_limit(&mut col, "B", 3);
    let child = deck_with_limit(&mut col, "B::C", 1);
    let a_cards = add_new_cards(&mut col, a, 5);
    add_new_cards(&mut col, b, 5);
    let c_cards = add_new_cards(&mut col, child, 5);
    col.set_current_deck(a).unwrap();

    // The current deck alone.
    assert_eq!(col.queue_counts().unwrap().new, 2);
    // The whole collection: A's 2 + B's 3 (of which at most 1 from B::C); no limit on top.
    let all = col
        .get_queued_cards_in(StudyScope::Collection, 100, false)
        .unwrap();
    assert_eq!(all.counts.new, 5);
    assert_eq!(all.cards.len(), 5);
    let from_a = all
        .cards
        .iter()
        .filter(|c| a_cards.contains(&c.card.id))
        .count();
    let from_c = all
        .cards
        .iter()
        .filter(|c| c_cards.contains(&c.card.id))
        .count();
    // Deck-order gathering fills B (limit 3) from B itself before reaching B::C.
    assert_eq!((from_a, from_c), (2, 0));
    assert_eq!(col.queue_counts_in(StudyScope::Collection).unwrap().new, 5);
    // Switching back rebuilds for the current deck.
    assert_eq!(col.queue_counts().unwrap().new, 2);
}

#[test]
fn collection_scope_is_not_capped_by_the_default_preset() {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    // The default preset allows 20 new a day; two decks with 15 each give 30 in total.
    let a = deck_with_limit(&mut col, "A", 15);
    let b = deck_with_limit(&mut col, "B", 15);
    add_new_cards(&mut col, a, 20);
    add_new_cards(&mut col, b, 20);
    assert_eq!(col.queue_counts_in(StudyScope::Collection).unwrap().new, 30);
}

#[test]
fn collection_session_updates_incrementally() {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    col.set_bool(crate::config::BoolKey::Fsrs, false).unwrap();
    let a = deck_with_limit(&mut col, "A", 5);
    let b = deck_with_limit(&mut col, "B", 5);
    add_new_cards(&mut col, a, 2);
    add_new_cards(&mut col, b, 2);
    let first = col
        .get_queued_cards_in(StudyScope::Collection, 1, false)
        .unwrap()
        .cards
        .remove(0);
    col.answer_card(&CardAnswer {
        card_id: first.card.id,
        current_state: first.states.current,
        new_state: first.states.easy,
        rating: Rating::Easy,
        answered_at: col.now_millis(),
        milliseconds_taken: 1000,
        custom_data: None,
    })
    .unwrap();
    let counts = col.queue_counts_in(StudyScope::Collection).unwrap();
    assert_eq!(counts.new, 3);
    let next = col
        .get_queued_cards_in(StudyScope::Collection, 1, false)
        .unwrap();
    assert_ne!(next.cards[0].card.id, first.card.id);
}
