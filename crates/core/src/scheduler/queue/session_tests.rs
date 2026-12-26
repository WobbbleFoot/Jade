//! Session engine (ANALYSIS §9.5–9.6): a scripted session with a fixed clock, incremental
//! updates after answers, the learning nudge, invalidation and undo.

use std::fmt::Write as _;

use super::*;
use crate::cards::{CardType, Flag};
use crate::deckconfig::DeckConfigInner;
use crate::error::AppErrorKind;
use crate::ids::{CardId, DeckId, NoteId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::ops::Op;
use crate::scheduler::answering::CardAnswer;
use crate::scheduler::queue::StudyScope;
use crate::scheduler::queue::builder::MainQueueEntry;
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
///
/// LEARN-QUEUE-PARITY re-pinned lines 19-20 and 29: Anki's "now" is the learning cutoff, which
/// is the time of the previous answer (learning.rs:33-38, mod.rs:216-229), 15 s behind the clock
/// here. c15 (answered Again at +225 s, due +285 s) is therefore not yet "now" at answer 19
/// (cutoff +270 s) and waits behind the main queue (c19 New first); at answer 20 (cutoff +285 s)
/// it is due. Line 29 follows from the changed queue order.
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
19 c19 New 4/11/2\n\
20 c15 Learning 3/12/2\n\
21 c20 New 3/12/2\n\
22 c21 Review 2/13/2\n\
23 c22 New 2/14/1\n\
24 c23 Review 1/15/1\n\
25 c24 New 1/15/0\n\
26 c05 Learning 0/16/0\n\
27 c12 Learning 0/16/0\n\
28 c00 Learning 0/16/0\n\
29 c19 Learning 0/15/0\n\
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
    // LEARN-QUEUE-PARITY: a minute later the card is due, but Anki's "now" is the learning
    // cutoff, which only moves with an answer (learning.rs:33-38, mod.rs:216-229), so it still
    // waits behind the main queue, in the "ahead" part (learning.rs:41-47).
    f.clock.advance_secs(61);
    assert_eq!(f.next().unwrap().card.id, second.card.id);
    // Answering moves the cutoff to the answer time: now it is due, and comes first.
    f.answer(&second, Rating::Good);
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

// --- STUDY-UNDO: Undo and Redo of an answer patch the queues (Anki queue/undo.rs:33-78) ---

/// The queued cards in order, with their kinds.
fn order(f: &mut Fx) -> Vec<(CardId, QueueEntryKind)> {
    let queued = f.col.get_queued_cards(100, false).unwrap();
    queued.cards.iter().map(|c| (c.card.id, c.kind)).collect()
}

fn answer_next(f: &mut Fx, rating: Rating) -> CardId {
    let card = f.next().unwrap();
    f.clock.advance_secs(5);
    f.answer(&card, rating);
    card.card.id
}

/// New cards mixed with reviews: a rebuild mixes the rest afresh, so another card comes first.
#[test]
fn undone_answers_come_back_one_by_one_and_redo_takes_them_again() {
    let mut f = Fx::new(4, 12);
    let mut seen = vec![(order(&mut f), f.counts())];
    let built = f.col.state.card_queues.as_ref().unwrap().build_time;
    for _ in 0..7 {
        answer_next(&mut f, Rating::Easy);
        seen.push((order(&mut f), f.counts()));
    }
    for _ in 0..2 {
        for at in (0..7).rev() {
            f.clock.advance_secs(5);
            // Other screens show the queues as stale; the queues themselves are kept.
            assert!(f.col.undo().unwrap().changes.study_queues);
            assert_eq!((order(&mut f), f.counts()), seen[at], "undo to {at}");
        }
        for (at, expected) in seen.iter().enumerate().skip(1) {
            f.col.redo().unwrap();
            assert_eq!(&(order(&mut f), f.counts()), expected, "redo to {at}");
        }
    }
    let queues = f.col.state.card_queues.as_ref().unwrap();
    assert_eq!(queues.build_time, built);
}

/// Undone before the next fetch: the answer was not yet applied to the queues.
#[test]
fn an_answer_undone_before_the_next_fetch_leaves_no_trace() {
    let mut f = Fx::new(4, 12);
    answer_next(&mut f, Rating::Easy);
    let before = order(&mut f);
    let id = answer_next(&mut f, Rating::Again);
    f.col.undo().unwrap();
    assert_eq!(order(&mut f), before);
    f.col.redo().unwrap();
    let after = order(&mut f);
    assert_eq!(after.iter().filter(|(card, _)| *card == id).count(), 1);
    assert_eq!(after[0], before[1]);
}

/// The learning cutoff goes back too, so a card that came due since stays behind the undone one
/// (Anki `restore_cutoff`, undo.rs:37), and the redo keeps the earlier cutoff (undo.rs:70).
#[test]
fn undoing_a_learning_answer_puts_the_cutoff_back() {
    let mut f = Fx::new(0, 2);
    let deck = f.deck;
    let ids = add_learning_cards(&mut f.col, deck, &[-60, 40], 2002);
    let head = f.next().unwrap();
    assert_eq!(head.card.id, ids[0]);
    let (before, counts) = (order(&mut f), f.counts());
    f.clock.advance_secs(50);
    f.answer(&head, Rating::Again);
    // Due at 40 s: first now that the cutoff is at 50 s.
    assert_eq!(order(&mut f)[0].0, ids[1]);
    f.col.undo().unwrap();
    assert_eq!((order(&mut f), f.counts()), (before, counts));
    f.col.redo().unwrap();
    assert_eq!(order(&mut f)[0].1, QueueEntryKind::Review);
}

/// A learning card answered from further down comes back at the front of the learning queue
/// (Anki `push_intraday_learning`, learning.rs:133-136).
#[test]
fn an_undone_learning_card_comes_back_at_the_front() {
    let mut f = Fx::new(0, 1);
    let deck = f.deck;
    let ids = add_learning_cards(&mut f.col, deck, &[-90, -60], 2002);
    let queued = f.col.get_queued_cards(5, false).unwrap();
    assert_eq!(queued.cards[1].card.id, ids[1]);
    f.answer(&queued.cards[1], Rating::Good);
    f.col.undo().unwrap();
    assert_eq!(f.next().unwrap().card.id, ids[1]);
}

/// On a new day, or with the queues rebuilt since, they are built again (Anki
/// `get_or_invalidate_queues`, queue/mod.rs:255-275).
#[test]
fn undoing_an_answer_rebuilds_after_a_rollover_or_a_rebuild() {
    for new_day in [true, false] {
        let mut f = Fx::new(4, 12);
        for _ in 0..3 {
            answer_next(&mut f, Rating::Easy);
        }
        if new_day {
            f.clock.advance_days(1);
        } else {
            f.col.clear_study_queues();
            f.next().unwrap(); // built again, in the same second
        }
        f.col.undo().unwrap();
        assert!(f.col.state.card_queues.is_none(), "new day: {new_day}");
        let rebuilt = order(&mut f);
        f.col.clear_study_queues();
        assert_eq!(order(&mut f), rebuilt);
        f.col.redo().unwrap();
        assert!(f.col.state.card_queues.is_none(), "new day: {new_day}");
        f.next().unwrap();
    }
}

/// Very long queues are not copied for the undo, which then rebuilds them.
#[test]
fn an_answer_in_very_long_queues_keeps_no_copy_and_its_undo_rebuilds() {
    let mut f = Fx::new(0, 1);
    let deck = f.deck;
    add_learning_cards(&mut f.col, deck, &[3600], 2002);
    let head = f.next().unwrap();
    // Entries without cards: nothing reads a card below the head before the undo.
    let queues = f.col.state.card_queues.as_mut().unwrap();
    assert_eq!(queues.intraday_learning.len(), 1);
    let filler = queues.main[0];
    for i in 1..20_000 - 1 {
        let id = CardId(i);
        queues.main.push_back(MainQueueEntry { id, ..filler });
    }
    assert!(f.col.queues_before_answer(head.card.id).is_some());
    let queues = f.col.state.card_queues.as_mut().unwrap();
    let id = CardId(20_000);
    queues.main.push_back(MainQueueEntry { id, ..filler });
    assert!(f.col.queues_before_answer(head.card.id).is_none());

    f.answer(&head, Rating::Easy);
    f.col.undo().unwrap();
    assert!(f.col.state.card_queues.is_none());
    assert_eq!(f.next().unwrap().card.id, head.card.id);
    assert_eq!(f.counts(), (0, 0, 1));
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
fn undoing_or_redoing_a_flag_does_not_rebuild() {
    let mut f = Fx::new(2, 0);
    let c = f.next().unwrap();
    let built = f.col.state.card_queues.as_ref().unwrap().build_time;
    f.clock.advance_secs(5);
    f.col.set_card_flag(&[c.card.id], Flag::Red).unwrap();
    for flags in [0, 1] {
        let out = if flags == 0 {
            f.col.undo().unwrap()
        } else {
            f.col.redo().unwrap()
        };
        assert!(out.changes.cards && !out.changes.study_queues);
        let head = f.next().unwrap();
        assert_eq!((head.card.id, head.card.flags), (c.card.id, flags));
        assert_eq!(f.col.state.card_queues.as_ref().unwrap().build_time, built);
    }
}

#[test]
fn undoing_a_flag_older_than_the_day_rollover_rebuilds() {
    // The rollover unburies without an undo entry and keeps the mtime, so undoing a flag set
    // while the card was buried buries it again: a kept queue would go on offering it.
    let mut f = Fx::new(0, 1);
    let id = f.next().unwrap().card.id;
    f.col
        .bury_or_suspend_cards(&[id], crate::scheduler::manual::BuryOrSuspendMode::BuryUser)
        .unwrap();
    assert!(f.next().is_none());
    f.col.set_card_flag(&[id], Flag::Red).unwrap();
    f.clock.advance_days(1);
    assert_eq!(f.next().unwrap().card.id, id);
    assert!(f.col.undo().unwrap().changes.study_queues);
    assert!(f.next().is_none());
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

// --- Incremental learning sync (PERF-LEARN-QUEUE) ----------------------------------------
//
// Anki never re-reads other learning cards after an answer: `update_queues_after_answering_card`
// (rslib/src/scheduler/queue/mod.rs:216) pops the answered entry (`pop_entry`, mod.rs:164-177),
// requeues it if it is still intraday learning (`maybe_requeue_learning_card`, learning.rs:72 ->
// `requeue_learning_entry`, learning.rs:107) and updates the learning cutoff/count
// (learning.rs:51). Jade remembers the answered ids and handles only those.

/// Adds one learning card per entry of `dues` (seconds relative to `NOW`), one note each, with
/// `left` steps state (2002 = two steps left) and reps 1. Returns the card ids in order.
fn add_learning_cards(col: &mut Collection, deck: DeckId, dues: &[i64], left: u32) -> Vec<CardId> {
    let mut nt = Notetype {
        name: format!("L{}", dues.len() + usize::try_from(left).unwrap()),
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
    for (i, due) in dues.iter().enumerate() {
        let mut note = Note {
            notetype_id: nt.id,
            fields: vec![format!("l{i}")],
            ..Note::default()
        };
        col.transact(Op::AddNote, |col| {
            col.add_note_only(&mut note)?;
            let mut card = Card {
                note_id: note.id,
                deck_id: deck,
                ctype: CardType::Learn,
                queue: CardQueue::Learn,
                due: i32::try_from(NOW + due).unwrap(),
                remaining_steps: left,
                reps: 1,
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

fn sync_reads() -> usize {
    SYNC_READS.with(std::cell::Cell::get)
}

fn reset_sync_reads() {
    SYNC_READS.with(|reads| reads.set(0));
}

impl Collection {
    /// The oracle for the incremental sync: the algorithm before PERF-LEARN-QUEUE, a scan that
    /// re-reads every intraday learning card due within learn-ahead and the main head on each
    /// call, and finds the answered card by its own rule (an answer moved its reps or mtime),
    /// not from the recorded answers. Popping and requeueing follow Anki independently:
    /// `pop_entry` (mod.rs:164-177) takes an intraday entry wherever it is, or the main head
    /// only; `maybe_requeue_learning_card` (learning.rs:72-90) requeues a card in queue 1 or 4
    /// due today. Only the answer time comes from the recorded answers (LEARN-QUEUE-PARITY).
    /// The oracle session has no previews, so the finished-preview flag never applies.
    fn old_sync_answered_entries(&mut self) -> Result<()> {
        let timing = self.timing_today()?;
        let next_day_at = timing.next_day_at.0;
        let Some(mut queues) = self.state.card_queues.take() else {
            return Ok(());
        };
        let changed = |card: &Option<Card>, reps: u32, mtime: TimestampSecs| {
            card.as_ref()
                .is_none_or(|c| c.reps != reps || c.mtime != mtime)
        };
        let cutoff = queues.learn_ahead_cutoff();
        let mut answered = Vec::new();
        let mut kept = std::collections::VecDeque::new();
        for entry in queues.intraday_learning.drain(..) {
            if entry.due.0 > cutoff {
                kept.push_back(entry);
                continue;
            }
            let card = self.read_queue_card(entry.id)?;
            if changed(&card, entry.reps, entry.mtime) {
                answered.extend(card);
            } else {
                kept.push_back(entry);
            }
        }
        queues.intraday_learning = kept;
        if let Some(head) = queues.main.front().copied() {
            let card = self.read_queue_card(head.id)?;
            if changed(&card, head.reps, head.mtime) {
                queues.main.pop_front();
                answered.extend(card);
            }
        }
        // Anki order (mod.rs:223-229): requeue with the cutoff as it was, then move the cutoff to
        // the time of the last answer.
        for card in answered {
            if matches!(card.queue, CardQueue::Learn | CardQueue::PreviewRepeat)
                && i64::from(card.due) < next_day_at
            {
                queues.requeue_learning_entry(LearningQueueEntry {
                    id: card.id,
                    note_id: card.note_id,
                    due: TimestampSecs(i64::from(card.due)),
                    reps: card.reps,
                    mtime: card.mtime,
                });
            }
        }
        if let Some(answer) = queues.answered.pop() {
            queues.learning_cutoff = answer.at;
        }
        queues.answered.clear();
        queues.counts = queues.refreshed_counts(timing.now);
        self.state.card_queues = Some(queues);
        Ok(())
    }
}

/// A learning-heavy fixture: new and review cards plus learning cards due around now.
fn learning_fx() -> (Fx, Vec<CardId>) {
    let mut f = Fx::new(14, 6);
    let dues: Vec<i64> = (0..12).map(|i| -300 + i * 75).collect();
    let deck = f.deck;
    let ids = add_learning_cards(&mut f.col, deck, &dues, 2002);
    (f, ids)
}

/// Master's oracle rule: with one answer per fetch (what the UI does) the incremental sync and
/// the old full scan agree exactly after every answer: queue order, entries and counts.
#[test]
fn oracle_one_answer_per_fetch_matches_the_full_scan() {
    let (mut new_fx, ids_a) = learning_fx();
    let (mut old_fx, ids_b) = learning_fx();
    assert_eq!(ids_a, ids_b);
    let mut seed = 0x9E37_79B9_u64;
    let mut rnd = move || {
        seed = seed
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        seed >> 33
    };
    let mut answered = 0;
    for step in 0..400 {
        let queued = new_fx.next();
        let deck = old_fx.col.session_deck(StudyScope::CurrentDeck).unwrap();
        old_fx.col.ensure_queues(deck).unwrap();
        old_fx.col.old_sync_answered_entries().unwrap();
        let (qa, qb) = (
            new_fx.col.state.card_queues.as_ref().unwrap(),
            old_fx.col.state.card_queues.as_ref().unwrap(),
        );
        assert_eq!(qa.main, qb.main, "main differs at step {step}");
        assert_eq!(
            qa.intraday_learning, qb.intraday_learning,
            "intraday learning differs at step {step}"
        );
        assert_eq!(qa.counts, qb.counts, "counts differ at step {step}");
        let secs = i64::try_from(rnd() % 100).unwrap();
        new_fx.clock.advance_secs(secs);
        old_fx.clock.advance_secs(secs);
        let Some(card) = queued else {
            new_fx.clock.advance_secs(150);
            old_fx.clock.advance_secs(150);
            continue;
        };
        let rating = match rnd() % 7 {
            0..=2 => Rating::Again,
            3 => Rating::Hard,
            4 | 5 => Rating::Good,
            _ => Rating::Easy,
        };
        new_fx.answer(&card, rating);
        old_fx.answer(&card, rating);
        answered += 1;
    }
    assert!(
        answered > 150,
        "the script must keep answering ({answered})"
    );
}

/// A fetch after one answer reads O(1) cards, not every due learning card (audit §4.6).
#[test]
fn fetch_after_an_answer_reads_a_constant_number_of_cards() {
    let mut f = Fx::new(0, 0);
    let dues: Vec<i64> = (0..500).map(|i| -600 + i).collect();
    let deck = f.deck;
    add_learning_cards(&mut f.col, deck, &dues, 2002);
    let first = f.next().unwrap();
    f.answer(&first, Rating::Good);
    reset_sync_reads();
    let next = f.next().unwrap();
    let reads = sync_reads();
    assert_ne!(next.card.id, first.card.id);
    assert!(reads <= 2, "sync read {reads} cards for one answer");
    // And again with nothing new to sync.
    reset_sync_reads();
    f.next().unwrap();
    assert!(
        sync_reads() <= 1,
        "an idle fetch read {} cards",
        sync_reads()
    );
}

/// Several answers before the next fetch are applied in answer order, one at a time, as Anki's
/// `update_queues_after_answering_card` does (mod.rs:216; the nudge in learning.rs:107 sees the
/// queue as the previous answer left it).
#[test]
fn several_answers_between_fetches_follow_anki_answer_order() {
    let mut f = Fx::new(0, 0);
    let deck = f.deck;
    // x is due now, y in 300 s (within learn-ahead); main is empty.
    let ids = add_learning_cards(&mut f.col, deck, &[-30, 300], 2002);
    let (x, y) = (ids[0], ids[1]);
    let first = f.next().unwrap();
    assert_eq!(first.card.id, x);
    f.answer(&first, Rating::Again);
    // Answered without a fetch in between: y was not shown but may be answered by id.
    let queued_y = QueuedCard {
        card: f.col.get_card(y).unwrap().unwrap(),
        kind: QueueEntryKind::Learning,
        button_intervals_secs: [0; 4],
        states: f.col.get_scheduling_states(y).unwrap(),
        answerable: true,
    };
    f.answer(&queued_y, Rating::Again);
    f.col.queue_counts().unwrap();
    let queues = f.col.state.card_queues.as_ref().unwrap();
    let got: Vec<(CardId, i64)> = queues
        .intraday_learning
        .iter()
        .map(|e| (e.id, e.due.0))
        .collect();
    // x: due +60 but y (+300) is next -> nudged to y+1 = +301. Then y: due +60, x (+301) is
    // next -> nudged to +302. The old full scan requeued both from an empty queue (+60, +61).
    assert_eq!(got, vec![(x, NOW + 301), (y, NOW + 302)]);
}

/// Defensive: `answer_card` refuses a card with no entry while queues exist (A-ANSWER-NOT-QUEUED,
/// `a_card_from_another_deck_is_refused_while_queues_exist`), so no such answer is recorded. If
/// one were, the sync moves nothing: no entry, no cutoff. (A rolled-back answer is never
/// recorded: `a_failed_answer_records_nothing`.)
#[test]
fn a_recorded_answer_to_an_unqueued_card_moves_nothing() {
    let (mut f, _) = learning_fx();
    let card = f.next().unwrap();
    let before = f.col.state.card_queues.clone().unwrap();
    f.col
        .state
        .card_queues
        .as_mut()
        .unwrap()
        .answered
        .push(AnsweredCard {
            id: CardId(42),
            at: TimestampSecs(NOW + 99),
            finished_preview: false,
        });
    let again = f.next().unwrap();
    assert_eq!(again.card.id, card.card.id);
    let after = f.col.state.card_queues.as_ref().unwrap();
    assert_eq!(after.main, before.main);
    assert_eq!(after.intraday_learning, before.intraday_learning);
    assert_eq!(after.counts, before.counts);
    assert_eq!(after.learning_cutoff, before.learning_cutoff);
    assert!(after.answered.is_empty(), "recorded answers are consumed");
}

/// A conflicting answer is rejected before anything is written; the queues stay as they were.
#[test]
fn a_rejected_answer_changes_nothing() {
    let (mut f, _) = learning_fx();
    let card = f.next().unwrap();
    let before = f.col.state.card_queues.clone().unwrap();
    let now = f.col.now_millis();
    assert!(
        f.col
            .answer_card(&CardAnswer {
                card_id: card.card.id,
                current_state: card.states.good,
                new_state: card.states.again,
                rating: Rating::Again,
                answered_at: now,
                milliseconds_taken: 1000,
                custom_data: None,
            })
            .is_err()
    );
    assert_eq!(f.next().unwrap().card.id, card.card.id);
    let after = f.col.state.card_queues.as_ref().unwrap();
    assert_eq!(after.intraday_learning, before.intraday_learning);
    assert_eq!(after.counts, before.counts);
}

/// Learn-ahead window edges: a card due exactly at the cutoff counts at build
/// (`e.due <= cutoff`, builder/mod.rs:196-197), one second later does not. LEARN-QUEUE-PARITY:
/// the cutoff then only moves with an answer (learning.rs:51-67), not with the clock, so a
/// second passing changes nothing until the next answer (mod.rs:216-229) picks up the card.
#[test]
fn learn_ahead_edge_is_inclusive_to_the_second() {
    let mut f = Fx::new(1, 0);
    let deck = f.deck;
    add_learning_cards(&mut f.col, deck, &[1200, 1201], 2002);
    assert_eq!(f.counts(), (1, 1, 0));
    f.clock.advance_secs(1);
    assert_eq!(f.counts(), (1, 1, 0));
    // The answer at NOW+1 moves the cutoff to NOW+1; the card due at NOW+1201 now falls in.
    let new_card = f.next().unwrap();
    assert_eq!(new_card.kind, QueueEntryKind::New);
    f.answer(&new_card, Rating::Easy);
    assert_eq!(f.counts(), (0, 2, 0));
}

/// A learning card that graduates leaves the learning queue and the count (`fate` -> Drop).
#[test]
fn a_graduating_learning_card_leaves_the_queue() {
    let mut f = Fx::new(0, 0);
    let deck = f.deck;
    // One step left: Good graduates.
    add_learning_cards(&mut f.col, deck, &[-10], 1001);
    let queued = f.next().unwrap();
    f.answer(&queued, Rating::Good);
    assert_eq!(f.counts(), (0, 0, 0));
    assert!(
        f.col
            .state
            .card_queues
            .as_ref()
            .unwrap()
            .intraday_learning
            .is_empty()
    );
}

// --- LEARN-QUEUE-PARITY: the intraday learning queue as Anki keeps it ---------------------
//
// Anki 26.09.4, rslib/src/scheduler/queue/{learning,mod}.rs: the queue keeps one
// `current_learning_cutoff`, set at build and moved only by an answer (mod.rs:216-229) or when all
// counts are zero (mod.rs:189-195). The "now" part of the queue is `due <= cutoff`, the "ahead"
// part `cutoff < due <= cutoff + learn_ahead` (learning.rs:33-47), counts follow the same cutoff
// (learning.rs:51-67), a requeued card sees the cutoff as the previous answer left it
// (mod.rs:223-229) and goes in by `(reps == 0, due)` (learning.rs:22-28, 140-150).

/// `(id, due)` of every intraday learning entry, in queue order.
fn intraday(f: &Fx) -> Vec<(CardId, i64)> {
    f.col
        .state
        .card_queues
        .as_ref()
        .unwrap()
        .intraday_learning
        .iter()
        .map(|e| (e.id, e.due.0))
        .collect()
}

fn set_reps(col: &mut Collection, id: CardId, reps: u32) {
    let mut card = col.get_card(id).unwrap().unwrap();
    card.reps = reps;
    col.transact(Op::SkipUndo, |col| col.update_card(&card))
        .unwrap();
}

/// Main queue empty; `x` is due now, `y` is due `1200 + y_off` s from the cutoff (= build
/// time). Answering `x` Again makes it due in 60 s. Returns `(x, y, queue after the answer)`.
fn nudge_case(y_off: i64) -> (CardId, CardId, Vec<(CardId, i64)>) {
    let mut f = Fx::new(0, 0);
    let deck = f.deck;
    let ids = add_learning_cards(&mut f.col, deck, &[-30, 1200 + y_off], 2002);
    let (x, y) = (ids[0], ids[1]);
    let first = f.next().unwrap();
    assert_eq!(first.card.id, x);
    f.answer(&first, Rating::Again);
    f.col.queue_counts().unwrap();
    (x, y, intraday(&f))
}

/// learning.rs:117: nudge only if `next.due + 1 < cutoff`. next.due = cutoff - 2: nudged to
/// cutoff - 1.
#[test]
fn nudge_applies_two_seconds_inside_the_cutoff() {
    let (x, y, got) = nudge_case(-2);
    assert_eq!(got, vec![(y, NOW + 1198), (x, NOW + 1199)]);
}

/// learning.rs:117: next.due = cutoff - 1 is `next.due + 1 == cutoff`, not `<`: no nudge.
#[test]
fn nudge_does_not_apply_one_second_inside_the_cutoff() {
    let (x, y, got) = nudge_case(-1);
    assert_eq!(got, vec![(x, NOW + 60), (y, NOW + 1199)]);
}

/// learning.rs:117: next.due = cutoff: no nudge.
#[test]
fn nudge_does_not_apply_at_the_cutoff() {
    let (x, y, got) = nudge_case(0);
    assert_eq!(got, vec![(x, NOW + 60), (y, NOW + 1200)]);
}

/// learning.rs:117: next.due = cutoff + 1: no nudge.
#[test]
fn nudge_does_not_apply_past_the_cutoff() {
    let (x, y, got) = nudge_case(1);
    assert_eq!(got, vec![(x, NOW + 60), (y, NOW + 1201)]);
}

/// mod.rs:223-229: the answered card is requeued first, with the cutoff as it was before this
/// answer (`maybe_requeue_learning_card`, learning.rs:72-90), and only then is the cutoff moved
/// to the answer time (`update_learning_cutoff_and_count`). Built at NOW (cutoff NOW), answered
/// at NOW+600: the window used for the nudge is NOW+1200, so y (NOW+1500) is outside it.
#[test]
fn a_requeue_sees_the_cutoff_before_this_answer() {
    let mut f = Fx::new(0, 0);
    let deck = f.deck;
    let ids = add_learning_cards(&mut f.col, deck, &[-30, 1500], 2002);
    let (x, y) = (ids[0], ids[1]);
    let first = f.next().unwrap();
    assert_eq!(first.card.id, x);
    f.clock.advance_secs(600);
    f.answer(&first, Rating::Again);
    f.col.queue_counts().unwrap();
    assert_eq!(intraday(&f), vec![(x, NOW + 660), (y, NOW + 1500)]);
}

/// mod.rs:189-195, learning.rs:51-67: the learning count moves with the cutoff, which time
/// alone does not move. y (due NOW+1300) is outside the window at build (cutoff NOW + 1200).
#[test]
fn counts_hold_still_while_no_answer_is_made() {
    let mut f = Fx::new(1, 0);
    let deck = f.deck;
    add_learning_cards(&mut f.col, deck, &[1300], 2002);
    assert_eq!(f.counts(), (1, 0, 0));
    f.clock.advance_secs(200); // the clock-based window would now reach NOW+1400
    assert_eq!(f.counts(), (1, 0, 0));
    // The answer moves the cutoff to NOW+200 and adds the learning card that now falls in.
    let card = f.next().unwrap();
    assert_eq!(card.kind, QueueEntryKind::New);
    f.answer(&card, Rating::Easy);
    assert_eq!(f.counts(), (0, 1, 0));
}

/// learning.rs:41-47: presentation uses the same cutoff, so a card past the window is not
/// shown ahead just because the clock moved; an answer moves it in.
#[test]
fn the_learn_ahead_window_is_anchored_at_the_last_answer() {
    let mut f = Fx::new(1, 0);
    let deck = f.deck;
    let ids = add_learning_cards(&mut f.col, deck, &[1300], 2002);
    f.next().unwrap();
    f.clock.advance_secs(200);
    let before = f.col.get_queued_cards(10, false).unwrap();
    assert_eq!(before.cards.len(), 1);
    assert_eq!(before.cards[0].kind, QueueEntryKind::New);
    f.answer(&before.cards[0], Rating::Easy);
    let after = f.col.get_queued_cards(10, false).unwrap();
    assert_eq!(
        after.cards.iter().map(|c| c.card.id).collect::<Vec<_>>(),
        vec![ids[0]]
    );
}

/// mod.rs:189-195: when every count is zero the cutoff is brought up to the clock (so a card
/// that became due is offered), once per call; after that it holds still (counts are no longer
/// all zero).
#[test]
fn all_zero_counts_refresh_the_cutoff_to_now_once() {
    let mut f = Fx::new(0, 0);
    let deck = f.deck;
    add_learning_cards(&mut f.col, deck, &[1300, 1500], 2002);
    assert_eq!(f.counts(), (0, 0, 0));
    f.clock.advance_secs(200);
    // All zero -> cutoff NOW+200, window NOW+1400: the card at NOW+1300 counts.
    assert_eq!(f.counts(), (0, 1, 0));
    f.clock.advance_secs(200);
    // Not all zero any more: still the NOW+200 window (the NOW+1500 card is outside it).
    assert_eq!(f.counts(), (0, 1, 0));
}

/// The refresh also happens on a fetch, before the cards are chosen (mod.rs:95-105: `counts()`
/// first, then the iterators).
#[test]
fn an_all_zero_fetch_offers_the_card_that_became_due() {
    let mut f = Fx::new(0, 0);
    let deck = f.deck;
    let ids = add_learning_cards(&mut f.col, deck, &[1300], 2002);
    assert!(f.next().is_none());
    f.clock.advance_secs(200);
    assert_eq!(f.next().unwrap().card.id, ids[0]);
}

/// learning.rs:22-28, 145-148: entries are ordered by `(reps == 0, due)`; a requeued card is
/// inserted with that key, so it goes in front of a never-answered (reps 0) entry whatever the
/// dues. Queue [a (reps 1, +100), z (reps 0, +10)]; x answered Good -> due +600 goes between.
#[test]
fn requeue_inserts_by_reps_then_due() {
    let mut f = Fx::new(1, 0); // a main card: no nudge
    let deck = f.deck;
    let ids = add_learning_cards(&mut f.col, deck, &[-30, 100, 10], 2002);
    let (x, a, z) = (ids[0], ids[1], ids[2]);
    set_reps(&mut f.col, z, 0);
    let first = f.next().unwrap();
    assert_eq!(first.card.id, x);
    f.answer(&first, Rating::Good);
    f.col.queue_counts().unwrap();
    assert_eq!(
        intraday(&f),
        vec![(a, NOW + 100), (x, NOW + 600), (z, NOW + 10)]
    );
}

/// learning.rs:33-47: "now" and "ahead" are filters over the whole queue, not prefixes of the
/// `(reps == 0, due)` order: z (reps 0, due before the cutoff) sorts after a (due after it) but is
/// still shown first.
#[test]
fn now_and_ahead_are_filters_not_prefixes() {
    let mut f = Fx::new(1, 0);
    let deck = f.deck;
    let ids = add_learning_cards(&mut f.col, deck, &[500, -10], 2002);
    let (a, z) = (ids[0], ids[1]);
    set_reps(&mut f.col, z, 0);
    let all = f.col.get_queued_cards(10, false).unwrap();
    let kinds: Vec<_> = all.cards.iter().map(|c| (c.card.id, c.kind)).collect();
    assert_eq!(kinds.len(), 3);
    assert_eq!(kinds[0], (z, QueueEntryKind::Learning));
    assert_eq!(kinds[1].1, QueueEntryKind::New);
    assert_eq!(kinds[2], (a, QueueEntryKind::Learning));
}

/// LEARN-FETCH-LIMIT: with `intraday_learning_only` Anki returns every "now" entry and then every
/// "ahead" entry and applies no limit (queue/mod.rs:97-102; only the whole-queue branch has
/// `take(fetch_limit)`, line 104). The new card in main is not returned.
#[test]
fn intraday_only_ignores_the_fetch_limit() {
    let mut f = Fx::new(1, 0);
    let deck = f.deck;
    // Three due now, one ahead (+500), one beyond the learn-ahead window (+2000).
    let ids = add_learning_cards(&mut f.col, deck, &[-30, -20, -10, 500, 2000], 2002);
    let wanted = ids[..4].to_vec();
    let unlimited = f.col.get_queued_cards(100, true).unwrap();
    let ids_of = |q: &QueuedCards| q.cards.iter().map(|c| c.card.id).collect::<Vec<_>>();
    assert_eq!(ids_of(&unlimited), wanted);
    let limited = f.col.get_queued_cards(2, true).unwrap();
    assert_eq!(ids_of(&limited), wanted, "limit 2 must not truncate");
    let zero = f.col.get_queued_cards(0, true).unwrap();
    assert_eq!(ids_of(&zero), wanted, "limit 0 must not truncate");
    assert!(
        limited
            .cards
            .iter()
            .all(|c| c.kind == QueueEntryKind::Learning)
    );
    assert_eq!(limited.counts, unlimited.counts);
    // Guard (Anki mod.rs:104): the whole-queue path still honours the limit.
    let all = f.col.get_queued_cards(2, false).unwrap();
    assert_eq!(all.cards.len(), 2);
    assert_eq!(all.counts, unlimited.counts);
}

// --- QUEUE-MISSING-CARD: a queued card missing or changed in storage ---------------------
//
// Anki 26.09.4 `get_queued_cards` (rslib/src/scheduler/queue/mod.rs:106-120) reads every fetched
// entry: a card missing from storage is `or_not_found`, a card whose mtime differs from its queue
// entry fails `require!(card.mtime == entry.mtime())`, and the whole fetch fails. Jade returns the
// same errors and then (A-QUEUE-MISSING-CARD, option B, a deliberate deviation) clears the cached
// queues, so the next fetch rebuilds them; Anki's error repeats until something else clears them.

/// Deletes a card behind the queues' back (no op, so nothing clears them): only a bug or a raw
/// writer can do this.
fn delete_card_raw(col: &Collection, id: CardId) {
    col.storage
        .db()
        .execute("DELETE FROM cards WHERE id = ?", [id.0])
        .unwrap();
}

/// Changes a card's mtime behind the queues' back.
fn touch_card_raw(col: &Collection, id: CardId) {
    col.storage
        .db()
        .execute("UPDATE cards SET mod = mod + 1 WHERE id = ?", [id.0])
        .unwrap();
}

/// mod.rs:109-111: `get_card(..).or_not_found(id)` for a main-queue entry.
#[test]
fn a_queued_card_missing_from_storage_is_not_found() {
    let mut f = Fx::new(3, 0);
    let head = f.next().unwrap();
    delete_card_raw(&f.col, head.card.id);
    let err = f.col.get_queued_cards(1, false).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::NotFound);
    assert_eq!(err.message, format!("card {} not found", head.card.id));
}

/// The same for an intraday learning entry; one missing card fails the whole fetch, here the
/// "ahead" card behind one that is due now (mod.rs:106-120 collects into one `Result`).
#[test]
fn a_missing_intraday_learning_card_fails_the_whole_fetch() {
    let mut f = Fx::new(0, 0);
    let deck = f.deck;
    let ids = add_learning_cards(&mut f.col, deck, &[-30, 300], 2002);
    assert_eq!(f.counts(), (0, 2, 0));
    delete_card_raw(&f.col, ids[1]);
    let err = f.col.get_queued_cards(10, true).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::NotFound);
    assert_eq!(err.message, format!("card {} not found", ids[1]));
}

/// mod.rs:112-118: `require!(card.mtime == entry.mtime(), "bug: card modified without updating
/// queue: ...")`. Anki's kind is InvalidInput; Jade's is Internal (this state is a bug, and the
/// kinds do not map one to one). The cards were added at NOW, so the entry's mtime is NOW.
#[test]
fn a_card_changed_without_updating_the_queue_is_an_internal_error() {
    let mut f = Fx::new(2, 0);
    let head = f.next().unwrap();
    touch_card_raw(&f.col, head.card.id);
    let err = f.col.get_queued_cards(1, false).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Internal);
    assert_eq!(
        err.message,
        format!(
            "card modified without updating queue: id:{} card:{} entry:{NOW}",
            head.card.id,
            NOW + 1
        )
    );
}

/// An answer changes the card's mtime; the requeued learning entry carries the new one (Anki
/// `maybe_requeue_learning_card` builds the entry from the answered card, learning.rs:72-90), so
/// the check passes on the next fetches.
#[test]
fn a_requeued_learning_card_carries_its_new_mtime() {
    let mut f = Fx::new(2, 0);
    let head = f.next().unwrap();
    f.clock.advance_secs(5);
    f.answer(&head, Rating::Again);
    let learning = f.col.get_queued_cards(10, true).unwrap();
    assert_eq!(learning.cards.len(), 1);
    assert_eq!(learning.cards[0].card.id, head.card.id);
    assert_eq!(learning.cards[0].card.mtime, TimestampSecs(NOW + 5));
    assert_eq!(f.col.get_queued_cards(10, false).unwrap().cards.len(), 2);
}

/// An answered card that is gone before the next fetch: Anki pops the entry at answer time with
/// the card in hand (mod.rs:216-229), so a missing card can only show up in its fetch; Jade's
/// lazy sync reads the card first and gives the same not-found error instead of dropping the
/// entry silently.
#[test]
fn an_answered_card_missing_from_storage_is_not_found() {
    let mut f = Fx::new(2, 0);
    let head = f.next().unwrap();
    f.clock.advance_secs(5);
    f.answer(&head, Rating::Again);
    delete_card_raw(&f.col, head.card.id);
    let err = f.col.get_queued_cards(1, false).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::NotFound);
    assert_eq!(err.message, format!("card {} not found", head.card.id));
}

/// A-QUEUE-MISSING-CARD (option B, Jade's deviation): each of the errors clears the cached queues,
/// and the next fetch rebuilds them from storage with correct counts. Anki keeps the stale queues,
/// so its error repeats until an op, a deck change or the day rollover clears them.
#[test]
fn the_error_clears_the_queues_and_the_next_fetch_rebuilds() {
    let new_only = |new| QueueCounts {
        new,
        learning: 0,
        review: 0,
    };
    let ids_of = |q: &QueuedCards| q.cards.iter().map(|c| c.card.id).collect::<Vec<_>>();
    let mut f = Fx::new(3, 0);

    // A changed card: the rebuilt queues hold it again, with its new mtime.
    let head = f.next().unwrap();
    touch_card_raw(&f.col, head.card.id);
    assert_eq!(
        f.col.get_queued_cards(1, false).unwrap_err().kind,
        AppErrorKind::Internal
    );
    assert!(f.col.state.card_queues.is_none());
    let rebuilt = f.col.get_queued_cards(10, false).unwrap();
    assert_eq!(rebuilt.counts, new_only(3));
    assert_eq!(rebuilt.cards.len(), 3);
    assert!(ids_of(&rebuilt).contains(&head.card.id));

    // A missing card in the fetch: gone from the rebuilt queues.
    delete_card_raw(&f.col, head.card.id);
    assert_eq!(
        f.col.get_queued_cards(1, false).unwrap_err().kind,
        AppErrorKind::NotFound
    );
    assert!(f.col.state.card_queues.is_none());
    let rebuilt = f.col.get_queued_cards(10, false).unwrap();
    assert_eq!(rebuilt.counts, new_only(2));
    assert_eq!(rebuilt.cards.len(), 2);
    assert!(!ids_of(&rebuilt).contains(&head.card.id));

    // A missing answered card, found by the fetch's sync. (The counts call rebuilds instead of
    // failing: `a_missing_answered_card_does_not_fail_the_counts`.)
    let answered = rebuilt.cards[0].clone();
    f.clock.advance_secs(5);
    f.answer(&answered, Rating::Again);
    delete_card_raw(&f.col, answered.card.id);
    assert_eq!(
        f.col.get_queued_cards(1, false).unwrap_err().kind,
        AppErrorKind::NotFound
    );
    assert!(f.col.state.card_queues.is_none());
    let rebuilt = f.col.get_queued_cards(10, false).unwrap();
    assert_eq!(rebuilt.counts, new_only(1));
    assert_eq!(rebuilt.cards.len(), 1);
    assert!(!ids_of(&rebuilt).contains(&answered.card.id));
}

/// Item 3 of round 1: Anki's counts never fail (they pop at answer time with the card in hand,
/// mod.rs:216-229), so Jade's counts call does not return the sync's not-found: it rebuilds the
/// queues. The next fetch reports the card once (QUEUE-ANSWER-NOT-AT-TOP rev 1,
/// `a_missing_answered_card_is_reported_even_when_counts_run_first`), then the session goes on.
#[test]
fn a_missing_answered_card_does_not_fail_the_counts() {
    let mut f = Fx::new(3, 0);
    let head = f.next().unwrap();
    f.clock.advance_secs(5);
    f.answer(&head, Rating::Again);
    delete_card_raw(&f.col, head.card.id);
    assert_eq!(f.counts(), (2, 0, 0));
    assert_eq!(
        f.col.get_queued_cards(10, false).unwrap_err().kind,
        AppErrorKind::NotFound
    );
    let next = f.col.get_queued_cards(10, false).unwrap();
    assert_eq!(next.cards.len(), 2);
    assert!(next.cards.iter().all(|c| c.card.id != head.card.id));
}

/// A preview filtered deck (reschedule off, Custom Study "preview new cards") over deck `S`:
/// one intraday learning card added first, then two new cards; the filtered deck is selected.
/// Returns `(fx, learning card, new cards)`. Every card is in the review queue there.
fn preview_fx() -> (Fx, CardId, Vec<CardId>) {
    let mut f = Fx::new(0, 0);
    let home = f.deck;
    let learn = add_learning_cards(&mut f.col, home, &[-30], 2002)[0];
    let new = add_new_cards(&mut f.col, home, 2);
    let preview = f
        .col
        .add_or_update_filtered_deck(crate::scheduler::filtered::FilteredDeckForUpdate {
            id: DeckId(0),
            name: "Preview".into(),
            config: crate::decks::FilteredDeck {
                reschedule: false,
                search_terms: vec![crate::decks::FilteredSearchTerm {
                    search: "deck:S".into(),
                    limit: 100,
                    order: crate::decks::FilteredSearchOrder::Added,
                }],
                preview_again_secs: 60,
                preview_hard_secs: 600,
                preview_good_secs: 0,
            },
        })
        .unwrap()
        .output;
    f.col.set_current_deck(preview).unwrap();
    (f, learn, new)
}

/// Item 1 of round 1: a preview answer leaves `reps` alone (answering.rs apply_preview_state, as
/// Anki) but writes the card. Anki pops the entry at answer time and requeues the card, now in
/// queue 4 (PreviewRepeat), as intraday learning (mod.rs:216-229, learning.rs:72-90). The next
/// fetch works: the other two cards, then the previewed card in the learn-ahead window.
#[test]
fn a_preview_again_answer_requeues_the_card_and_the_next_fetch_works() {
    let (mut f, learn, new) = preview_fx();
    let head = f.next().unwrap();
    assert_eq!(head.card.id, learn);
    f.clock.advance_secs(5);
    f.answer(&head, Rating::Again); // previewed again in 60 s
    let next = f.col.get_queued_cards(10, false).unwrap();
    let ids: Vec<_> = next.cards.iter().map(|c| c.card.id).collect();
    assert_eq!(ids, vec![new[0], new[1], learn]);
    let previewed = &next.cards[2].card;
    assert_eq!(previewed.queue, CardQueue::PreviewRepeat);
    assert_eq!(previewed.mtime, TimestampSecs(NOW + 5));
    assert_eq!(f.counts(), (0, 1, 2));
}

/// Item 1 of round 1: a finished preview (Good, 0 s delay) sends the card home with its old queue
/// and due, here intraday learning due before now. Anki pops the entry and does not requeue a
/// finished preview (`is_finished_preview`, mod.rs:224-228; answering/mod.rs:380-389), so the
/// card leaves this session; the next fetch works with the other two cards.
#[test]
fn a_finished_preview_answer_leaves_the_session_and_the_next_fetch_works() {
    let (mut f, learn, new) = preview_fx();
    let home = f.deck;
    let head = f.next().unwrap();
    assert_eq!(head.card.id, learn);
    f.clock.advance_secs(5);
    f.answer(&head, Rating::Good);
    let card = f.col.get_card(learn).unwrap().unwrap();
    assert_eq!((card.deck_id, card.queue), (home, CardQueue::Learn));
    let next = f.col.get_queued_cards(10, false).unwrap();
    let ids: Vec<_> = next.cards.iter().map(|c| c.card.id).collect();
    assert_eq!(ids, new);
    assert_eq!(f.counts(), (0, 0, 2));
}

/// Research lead (an Anki client sees Anki's error after a note edit followed by Undo): a session
/// is fetched, a queued card's note is edited, the edit is undone, and the next fetch works with
/// the same counts and the same head card. The edit and its undo are ops, so neither leaves a
/// queue entry whose card changed behind its back.
#[test]
fn a_note_edit_then_undo_keeps_the_session_working() {
    let mut f = Fx::new(3, 1);
    let head = f.next().unwrap();
    let counts = f.counts();
    let mut note = f.col.get_note(head.card.note_id).unwrap().unwrap();
    note.fields[0] = "edited".into();
    f.clock.advance_secs(5);
    f.col.update_note(&mut note).unwrap();
    assert_eq!(f.next().unwrap().card.id, head.card.id);
    f.clock.advance_secs(5);
    f.col.undo().unwrap();
    let next = f.col.get_queued_cards(10, false).unwrap();
    assert_eq!(next.cards[0].card.id, head.card.id);
    assert_eq!(next.cards.len(), 4);
    assert_eq!(f.counts(), counts);
}

// --- QUEUE-ANSWER-NOT-AT-TOP: the answer is recorded at answer time ----------------------
//
// Anki updates its queues inside the answer, with the answered card in hand
// (`update_queues_after_answering_card`, rslib/src/scheduler/queue/mod.rs:216-229): `pop_entry`
// (mod.rs:164-177) takes the entry from anywhere in the intraday learning queue or from the head
// of the main queue, else fails "not at top of queue" (InvalidInput, rolling the answer back);
// then `maybe_requeue_learning_card` (learning.rs:72-90) requeues the card unless it was a
// finished preview (answering/mod.rs:379-389). Jade checks the top before writing and records
// the committed answer, with its finished-preview flag, for the next fetch.

fn revlog_rows(col: &Collection) -> i64 {
    col.storage
        .db()
        .query_row("SELECT COUNT(*) FROM revlog", [], |row| row.get(0))
        .unwrap()
}

/// F1 of the QUEUE-MISSING-CARD r1 review: a finished preview answered in the same second as the
/// card's last write changes neither its reps nor its mtime, so guessing "answered" from them
/// missed it and the card was offered again, where answering it would be a counted answer on its
/// home schedule inside a no-reschedule preview. The answer itself is recorded now, so the card
/// leaves the session as in `a_finished_preview_answer_leaves_the_session_and_the_next_fetch_works`
/// (mod.rs:224-228: a finished preview is not requeued).
#[test]
fn a_finished_preview_in_the_same_second_leaves_the_session() {
    let (mut f, learn, new) = preview_fx();
    let head = f.next().unwrap();
    assert_eq!(head.card.id, learn);
    let mtime_before = head.card.mtime;
    f.answer(&head, Rating::Good); // same second: no clock advance
    let card = f.col.get_card(learn).unwrap().unwrap();
    assert_eq!(
        (card.queue, card.mtime),
        (CardQueue::Learn, mtime_before),
        "the setup must hit the same-second case"
    );
    let next = f.col.get_queued_cards(10, false).unwrap();
    let ids: Vec<_> = next.cards.iter().map(|c| c.card.id).collect();
    assert_eq!(ids, new, "the previewed card must not be offered again");
    assert_eq!(f.counts(), (0, 0, 2));
    assert_eq!(revlog_rows(&f.col), 1, "only the preview's row");
}

/// Anki `pop_entry` (mod.rs:164-177): a main-queue card below the head cannot be answered; the
/// answer fails with InvalidInput "not at top of queue" and nothing is written. The session goes
/// on unchanged: the same cards in the same order, the same counts.
#[test]
fn answering_a_card_below_the_top_is_refused() {
    let mut f = Fx::new(3, 0);
    let shown = f.col.get_queued_cards(3, false).unwrap();
    let ids: Vec<_> = shown.cards.iter().map(|c| c.card.id).collect();
    let second = shown.cards[1].clone();
    f.clock.advance_secs(5);
    let err = f
        .col
        .answer_card(&CardAnswer {
            card_id: second.card.id,
            current_state: second.states.current,
            new_state: second.states.easy,
            rating: Rating::Easy,
            answered_at: f.col.now_millis(),
            milliseconds_taken: 4000,
            custom_data: None,
        })
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    assert_eq!(err.message, "not at top of queue");
    assert_eq!(
        f.col.get_card(second.card.id).unwrap().unwrap(),
        second.card
    );
    assert_eq!(revlog_rows(&f.col), 0);
    let next = f.col.get_queued_cards(3, false).unwrap();
    let next_ids: Vec<_> = next.cards.iter().map(|c| c.card.id).collect();
    assert_eq!(next_ids, ids);
    assert_eq!(next.counts, shown.counts);
}

/// An answer that fails after its card write rolls back, and the queues must not record it: a
/// recorded answer is popped without a second look at the card. The leech tag is the last write
/// of an answer; with the note gone it fails (NotFound) after the card was updated.
#[test]
fn a_failed_answer_records_nothing() {
    let mut f = Fx::new(1, 1);
    let review = f
        .col
        .get_queued_cards(2, false)
        .unwrap()
        .cards
        .iter()
        .find(|c| c.kind == QueueEntryKind::Review)
        .unwrap()
        .card
        .id;
    // Seven lapses: the next Again is the eighth, the default leech threshold.
    f.col
        .storage
        .db()
        .execute("UPDATE cards SET lapses = 7 WHERE id = ?", [review.0])
        .unwrap();
    f.col.clear_study_queues();
    let head = f.next().unwrap();
    assert_eq!(head.card.id, review, "the review must be at the top");
    let before = f.col.state.card_queues.clone().unwrap();
    f.col
        .storage
        .db()
        .execute("DELETE FROM notes WHERE id = ?", [head.card.note_id.0])
        .unwrap();
    f.clock.advance_secs(5);
    let err = f
        .col
        .answer_card(&CardAnswer {
            card_id: head.card.id,
            current_state: head.states.current,
            new_state: head.states.again,
            rating: Rating::Again,
            answered_at: f.col.now_millis(),
            milliseconds_taken: 4000,
            custom_data: None,
        })
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::NotFound);
    assert_eq!(f.col.get_card(review).unwrap().unwrap(), head.card);
    assert!(
        f.col
            .state
            .card_queues
            .as_ref()
            .unwrap()
            .answered
            .is_empty(),
        "a rolled-back answer is not recorded"
    );
    assert_eq!(f.next().unwrap().card.id, review);
    let after = f.col.state.card_queues.as_ref().unwrap();
    assert_eq!(after.main, before.main);
    assert_eq!(after.intraday_learning, before.intraday_learning);
    assert_eq!(after.counts, before.counts);
}

/// The reviewer prefetches the card after the one on screen and answers it only after its
/// predecessor, without a fetch in between. The top check applies the pending answer first, so
/// the prefetched card is at the top by then and its answer is accepted (a guard for the check).
#[test]
fn a_prefetched_next_card_answered_after_its_predecessor_is_accepted() {
    let mut f = Fx::new(3, 0);
    let shown = f.col.get_queued_cards(2, false).unwrap();
    let (first, second) = (shown.cards[0].clone(), shown.cards[1].clone());
    f.clock.advance_secs(5);
    f.answer(&first, Rating::Easy);
    f.clock.advance_secs(5);
    f.answer(&second, Rating::Easy);
    let next = f.col.get_queued_cards(10, false).unwrap();
    assert_eq!(next.cards.len(), 1);
    assert!(
        next.cards
            .iter()
            .all(|c| c.card.id != first.card.id && c.card.id != second.card.id)
    );
    assert_eq!(f.counts(), (1, 0, 0));
}

/// Rev 1 (item 4): a missing answered card is reported by the next fetch whichever call comes
/// first. The counts call rebuilds the queues instead of failing (Anki's counts never fail) and
/// keeps the error for the fetch, which returns it once; the fetch after that works.
#[test]
fn a_missing_answered_card_is_reported_even_when_counts_run_first() {
    let mut f = Fx::new(3, 0);
    let head = f.next().unwrap();
    f.clock.advance_secs(5);
    f.answer(&head, Rating::Again);
    delete_card_raw(&f.col, head.card.id);
    assert_eq!(f.counts(), (2, 0, 0));
    let err = f.col.get_queued_cards(10, false).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::NotFound);
    assert_eq!(err.message, format!("card {} not found", head.card.id));
    let next = f.col.get_queued_cards(10, false).unwrap();
    assert_eq!(next.cards.len(), 2);
    assert!(next.cards.iter().all(|c| c.card.id != head.card.id));
}

// NOT-AT-TOP-FOLLOW ----------------------------------------------------------------------------

/// Item 2: only the fetch and the counts refresh the learning cutoff when every count is zero
/// (Anki `counts()`, mod.rs:186-195, called from `get_queued_cards`, mod.rs:95-96). An answer's
/// top check is Anki's `pop_entry` (mod.rs:164-177), which never touches the cutoff; an answer
/// that then fails (here a stale current state: Conflict) leaves it where it was. Anki: built at
/// NOW (cutoff NOW, window NOW+1200), the failed answer at +200 changes nothing, the counts at
/// +400 are all zero so the cutoff becomes NOW+400 and both cards (NOW+1300, NOW+1500) count.
#[test]
fn a_failed_answer_check_does_not_move_the_learning_cutoff() {
    let mut f = Fx::new(0, 0);
    let deck = f.deck;
    let ids = add_learning_cards(&mut f.col, deck, &[1300, 1500], 2002);
    assert_eq!(f.counts(), (0, 0, 0));
    f.clock.advance_secs(200);
    let states = f.col.get_scheduling_states(ids[0]).unwrap();
    let err = f
        .col
        .answer_card(&CardAnswer {
            card_id: ids[0],
            // A review state for a learning card: the state check fails after the top check.
            current_state: states.easy,
            new_state: states.good,
            rating: Rating::Good,
            answered_at: f.col.now_millis(),
            milliseconds_taken: 4000,
            custom_data: None,
        })
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Conflict);
    f.clock.advance_secs(200);
    assert_eq!(f.counts(), (0, 2, 0));
}

/// Item 4: a missing answered card kept for the fetch survives a rebuild that comes before the
/// fetch (here a day rollover seen by a second counts call): the fetch still reports it once
/// (A-QUEUE-MISSING-CARD), with Anki's text (`or_not_found`, mod.rs:109-111).
#[test]
fn a_missing_answered_card_survives_a_rebuild_before_the_fetch() {
    let mut f = Fx::new(3, 0);
    let head = f.next().unwrap();
    f.clock.advance_secs(5);
    f.answer(&head, Rating::Again);
    delete_card_raw(&f.col, head.card.id);
    assert_eq!(f.counts(), (2, 0, 0));
    f.clock.advance_days(1);
    assert_eq!(f.counts(), (2, 0, 0));
    let err = f.col.get_queued_cards(10, false).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::NotFound);
    assert_eq!(err.message, format!("card {} not found", head.card.id));
    let next = f.col.get_queued_cards(10, false).unwrap();
    assert_eq!(next.cards.len(), 2);
}

/// Item 4: two answered cards found missing by two counts calls (each rebuilds the queues) are
/// both reported, one per fetch, oldest first; the fetch after that works.
#[test]
fn missing_answered_cards_are_reported_one_per_fetch_oldest_first() {
    let mut f = Fx::new(3, 0);
    let shown = f.col.get_queued_cards(2, false).unwrap();
    let (first, second) = (shown.cards[0].clone(), shown.cards[1].clone());
    f.clock.advance_secs(5);
    f.answer(&first, Rating::Easy);
    delete_card_raw(&f.col, first.card.id);
    assert_eq!(f.counts(), (2, 0, 0));
    // The rebuilt queues put the prefetched second card at the top.
    f.clock.advance_secs(5);
    f.answer(&second, Rating::Easy);
    delete_card_raw(&f.col, second.card.id);
    assert_eq!(f.counts(), (1, 0, 0));
    for missing in [first.card.id, second.card.id] {
        let err = f.col.get_queued_cards(10, false).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::NotFound);
        assert_eq!(err.message, format!("card {missing} not found"));
    }
    let next = f.col.get_queued_cards(10, false).unwrap();
    assert_eq!(next.cards.len(), 1);
}

/// Item 4 guard (master Q2): an op that clears the queues drops the missing ids kept for the
/// fetch. The rebuild reads storage, so the gone card is simply not queued, and the fetch works.
#[test]
fn an_op_that_clears_the_queues_drops_the_kept_missing_ids() {
    let mut f = Fx::new(3, 0);
    let shown = f.col.get_queued_cards(3, false).unwrap();
    let (head, last) = (shown.cards[0].clone(), shown.cards[2].clone());
    f.clock.advance_secs(5);
    f.answer(&head, Rating::Again);
    delete_card_raw(&f.col, head.card.id);
    assert_eq!(f.counts(), (2, 0, 0));
    f.col
        .bury_or_suspend_cards(
            &[last.card.id],
            crate::scheduler::manual::BuryOrSuspendMode::Suspend,
        )
        .unwrap();
    let next = f.col.get_queued_cards(10, false).unwrap();
    assert_eq!(next.cards.len(), 1);
    assert!(next.cards.iter().all(|c| c.card.id != head.card.id));
}

/// CCR-STUDY-ANSWERABLE: a session with an intraday learning card due now, three main-queue
/// cards and one learning card within learn-ahead (order now → main → ahead, learning.rs:33-47).
/// Returns `(fx, now card, ahead card)`.
fn answerable_fx() -> (Fx, CardId, CardId) {
    let mut f = Fx::new(2, 1);
    let deck = f.deck;
    let ids = add_learning_cards(&mut f.col, deck, &[-100, 600], 2002);
    (f, ids[0], ids[1])
}

fn answerable_by_id(cards: &QueuedCards) -> Vec<(CardId, bool)> {
    cards
        .cards
        .iter()
        .map(|c| (c.card.id, c.answerable))
        .collect()
}

/// CCR-STUDY-ANSWERABLE: `QueuedCard.answerable` is Anki's `pop_entry` rule (mod.rs:164-177),
/// the same one `answer_card`'s top check applies: every intraday learning card (now or ahead)
/// and the main head are answerable, the main cards below the head are not. Each flag agrees
/// with the check itself. An intraday-learning-only fetch (master Q4) has only answerable cards.
#[test]
fn answerable_matches_the_top_check() {
    let (mut f, now, ahead) = answerable_fx();
    let all = f.col.get_queued_cards(10, false).unwrap();
    assert_eq!(all.cards.len(), 5);
    assert_eq!(all.cards[0].card.id, now);
    assert_eq!(all.cards[4].card.id, ahead);
    let flags: Vec<bool> = all.cards.iter().map(|c| c.answerable).collect();
    assert_eq!(flags, vec![true, true, false, false, true]);
    for card in &all.cards {
        assert_eq!(
            f.col.check_answer_at_top(card.card.id).is_ok(),
            card.answerable,
            "card {} ({:?})",
            card.card.id,
            card.kind
        );
    }
    let intraday = f.col.get_queued_cards(10, true).unwrap();
    assert_eq!(
        answerable_by_id(&intraday),
        vec![(now, true), (ahead, true)]
    );
}

/// CCR-STUDY-ANSWERABLE: the flag is a property of the card's place in the queues, not of the
/// fetch: whatever the fetch limit, a card gets the flag the full fetch gives it (the main head
/// is answerable even when it is the last card of a short fetch, a lower main card never).
#[test]
fn answerable_does_not_depend_on_the_fetch_limit() {
    let (mut f, _, _) = answerable_fx();
    let full = answerable_by_id(&f.col.get_queued_cards(10, false).unwrap());
    for limit in 1..=5 {
        let part = answerable_by_id(&f.col.get_queued_cards(limit, false).unwrap());
        assert_eq!(
            part,
            full[..usize::try_from(limit).unwrap()],
            "fetch limit {limit}"
        );
    }
}

/// Item 5: `answer_card` records the answer for the queues once its own op has committed, so it
/// must not run inside another op (the outer op could still roll the answer back). Debug builds
/// catch the misuse. Anki's Grade Now answers inside its op through `answer_card_inner` with
/// `from_queue = false` (reviews.rs:185-202, answering/mod.rs:378-389), never the queue path.
#[cfg(debug_assertions)]
#[test]
#[should_panic(expected = "answer_card must not run inside an open transaction")]
fn answering_inside_another_op_is_caught_in_debug_builds() {
    let mut f = Fx::new(1, 0);
    let head = f.next().unwrap();
    let _ = f.col.transact(Op::AnswerCard, |col| {
        col.answer_card(&CardAnswer {
            card_id: head.card.id,
            current_state: head.states.current,
            new_state: head.states.good,
            rating: Rating::Good,
            answered_at: col.now_millis(),
            milliseconds_taken: 4000,
            custom_data: None,
        })
    });
}

// QUEUE-ANSWER-REFUSE (A-ANSWER-NOT-QUEUED, ANALYSIS §9.5) ------------------------------------
//
// Anki `pop_entry` (rslib/src/scheduler/queue/mod.rs:164-177) refuses any card that is neither
// in the intraday learning queue nor at the head of the main queue, including a card with no
// entry at all, with InvalidInput "not at top of queue"; the answer rolls back. With no queues
// built it accepts any card (`update_queues_after_answering_card`, mod.rs:216-235). A card gone
// from storage is NotFound first (answering/mod.rs:321-324). Jade checks before any write.

/// Answers `id` Good from its current state, as a client that fetched the states just now.
fn answer_now(col: &mut Collection, id: CardId) -> crate::error::Result<()> {
    let states = col.get_scheduling_states(id)?;
    let answered_at = col.now_millis();
    col.answer_card(&CardAnswer {
        card_id: id,
        current_state: states.current,
        new_state: states.good,
        rating: Rating::Good,
        answered_at,
        milliseconds_taken: 4000,
        custom_data: None,
    })
    .map(|_| ())
}

/// Asserts the answer to `id` is refused as Anki's `pop_entry` refuses it and writes nothing.
fn assert_refused_not_at_top(col: &mut Collection, id: CardId) {
    let before = col.get_card(id).unwrap().unwrap();
    let rows = revlog_rows(col);
    let err = answer_now(col, id).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    assert_eq!(err.message, "not at top of queue");
    assert_eq!(
        col.get_card(id).unwrap().unwrap(),
        before,
        "nothing written"
    );
    assert_eq!(revlog_rows(col), rows, "no revlog row");
}

/// §9.5: a prefetched card that a rebuild left out (here the preset's new limit drops to 1) has
/// no entry in the rebuilt queues. Anki refuses its answer (`pop_entry`, mod.rs:175); so does
/// Jade, and the session goes on with the card that is queued.
#[test]
fn a_card_dropped_from_rebuilt_queues_is_refused_like_anki() {
    let mut f = Fx::new(3, 0);
    let shown = f.col.get_queued_cards(3, false).unwrap();
    let (head, last) = (shown.cards[0].card.id, shown.cards[2].card.id);
    f.clock.advance_secs(5);
    let mut config = f.col.config_for_deck(f.deck).unwrap();
    config.inner = DeckConfigInner {
        new_per_day: 1,
        ..config.inner
    };
    f.col.update_deck_config(config).unwrap();
    assert_eq!(f.counts(), (1, 0, 0));
    assert_refused_not_at_top(&mut f.col, last);
    assert_eq!(f.counts(), (1, 0, 0));
    assert_eq!(f.next().unwrap().card.id, head);
}

/// §9.5: while the queues of deck S exist, a card of another deck has no entry in them and its
/// answer is refused (Anki `pop_entry`, mod.rs:175).
#[test]
fn a_card_from_another_deck_is_refused_while_queues_exist() {
    let mut f = Fx::new(2, 0);
    let other = f.col.add_deck("Other").unwrap().output;
    let stranger = add_new_cards(&mut f.col, other, 1)[0];
    let head = f.next().unwrap();
    f.clock.advance_secs(5);
    assert_refused_not_at_top(&mut f.col, stranger);
    assert_eq!(f.next().unwrap().card.id, head.card.id);
}

/// Guard (§9.5, mod.rs:216-235 "we currently allow the queues to be empty"): with no queues
/// built, any card may be answered, queued or not.
#[test]
fn without_queues_any_card_is_accepted() {
    let mut f = Fx::new(2, 0);
    let other = f.col.add_deck("Other").unwrap().output;
    let stranger = add_new_cards(&mut f.col, other, 1)[0];
    assert!(f.col.state.card_queues.is_none());
    answer_now(&mut f.col, stranger).unwrap();
    assert_eq!(revlog_rows(&f.col), 1);
}

/// Guard (answering/mod.rs:321-324 runs before `pop_entry`): a card gone from storage is
/// NotFound "card {id} not found", not "not at top of queue", while queues exist.
#[test]
fn a_missing_card_is_not_found_before_the_queue_check() {
    let mut f = Fx::new(2, 0);
    let other = f.col.add_deck("Other").unwrap().output;
    let gone = add_new_cards(&mut f.col, other, 1)[0];
    let states = f.col.get_scheduling_states(gone).unwrap();
    f.next().unwrap();
    delete_card_raw(&f.col, gone);
    let answered_at = f.col.now_millis();
    let err = f
        .col
        .answer_card(&CardAnswer {
            card_id: gone,
            current_state: states.current,
            new_state: states.good,
            rating: Rating::Good,
            answered_at,
            milliseconds_taken: 4000,
            custom_data: None,
        })
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::NotFound);
    assert_eq!(err.message, format!("card {gone} not found"));
}

/// §9.5 previews: a preview Again puts the card back in intraday learning (queue 4,
/// learning.rs:72-90), so it may be answered again; a finished preview is not requeued
/// (mod.rs:224-228), so answering it again in the same session is refused as in Anki.
#[test]
fn a_finished_preview_answered_again_is_refused() {
    let (mut f, learn, new) = preview_fx();
    let head = f.next().unwrap();
    assert_eq!(head.card.id, learn);
    f.clock.advance_secs(5);
    f.answer(&head, Rating::Again);
    // The preview-Again repeat is in intraday learning: answerable (Good finishes it).
    f.clock.advance_secs(5);
    answer_now(&mut f.col, learn).unwrap();
    f.clock.advance_secs(5);
    assert_refused_not_at_top(&mut f.col, learn);
    let ids: Vec<_> = f
        .col
        .get_queued_cards(10, false)
        .unwrap()
        .cards
        .iter()
        .map(|c| c.card.id)
        .collect();
    assert_eq!(ids, new);
}

/// NOT-AT-TOP-FOLLOW-2: a missing answered card kept by the counts belongs to the session of
/// that deck and scope. A fetch for another scope ("Study All") does not report it, and the
/// rebuild for that scope does not carry it, so coming back to the deck reports nothing either.
#[test]
fn kept_missing_ids_do_not_cross_a_scope_change() {
    let mut f = Fx::new(3, 0);
    let head = f.next().unwrap();
    f.clock.advance_secs(5);
    f.answer(&head, Rating::Again);
    delete_card_raw(&f.col, head.card.id);
    assert_eq!(f.counts(), (2, 0, 0));
    let all = f
        .col
        .get_queued_cards_in(StudyScope::Collection, 10, false)
        .unwrap();
    assert_eq!(all.cards.len(), 2);
    // Back in the deck: neither this fetch nor the next reports it (the rebuild did not carry it).
    for _ in 0..2 {
        let back = f.col.get_queued_cards(10, false).unwrap();
        assert_eq!(back.cards.len(), 2);
    }
}

/// Deck S with three new cards and deck "Other" with two. Returns `(fx, other deck)`.
fn two_decks_fx() -> (Fx, DeckId) {
    let mut f = Fx::new(3, 0);
    let other = f.col.add_deck("Other").unwrap().output;
    add_new_cards(&mut f.col, other, 2);
    (f, other)
}

/// Answers deck S's head, deletes it behind the queues' back and calls the counts, which keep
/// its id for the next fetch of S's session (A-QUEUE-MISSING-CARD).
fn keep_a_missing_answer(f: &mut Fx) {
    let head = f.next().unwrap();
    f.clock.advance_secs(5);
    f.answer(&head, Rating::Again);
    delete_card_raw(&f.col, head.card.id);
    assert_eq!(f.counts(), (2, 0, 0));
}

/// Fetches `scope`'s session twice; neither fetch reports a kept missing card.
fn assert_two_clean_fetches(col: &mut Collection, scope: StudyScope, cards: usize) {
    for _ in 0..2 {
        let fetched = col.get_queued_cards_in(scope, 10, false).unwrap();
        assert_eq!(fetched.cards.len(), cards);
    }
}

/// NOT-AT-TOP-FOLLOW-2 (a), §9.5: a missing answered card kept in deck S's session is not
/// reported in another current deck, and does not come back with S. Anki keeps one queue set
/// for the current deck and drops it when the current deck changes (`decks/current.rs:32-36`).
#[test]
fn kept_missing_ids_do_not_cross_a_current_deck_switch() {
    let (mut f, other) = two_decks_fx();
    keep_a_missing_answer(&mut f);
    let home = f.deck;
    f.col.set_current_deck(other).unwrap();
    let fetched = f.col.get_queued_cards(10, false).unwrap();
    assert_eq!(fetched.cards.len(), 2);
    f.col.set_current_deck(home).unwrap();
    assert_two_clean_fetches(&mut f.col, StudyScope::CurrentDeck, 2);
}

/// NOT-AT-TOP-FOLLOW-2 (b), §9.5, the mirror of `kept_missing_ids_do_not_cross_a_scope_change`:
/// a missing answered card kept in the Study All session is not reported by the current deck's
/// session, and does not come back with Study All.
#[test]
fn kept_missing_ids_of_study_all_do_not_cross_into_the_current_deck() {
    let mut f = Fx::new(3, 0);
    let all = StudyScope::Collection;
    let head = f.col.get_queued_cards_in(all, 1, false).unwrap().cards[0].clone();
    f.clock.advance_secs(5);
    f.answer(&head, Rating::Again);
    delete_card_raw(&f.col, head.card.id);
    let c = f.col.queue_counts_in(all).unwrap();
    assert_eq!((c.new, c.learning, c.review), (2, 0, 0));
    assert_two_clean_fetches(&mut f.col, StudyScope::CurrentDeck, 2);
    assert_two_clean_fetches(&mut f.col, all, 2);
}

/// NOT-AT-TOP-FOLLOW-2 (c), §9.5: the same for a filtered deck made current (Custom Study
/// builds one the same way): S's kept missing card is not reported there nor back in S. The
/// filtered deck is built first, as building it is a card op that clears the queues anyway.
#[test]
fn kept_missing_ids_do_not_cross_into_a_filtered_deck() {
    let (mut f, _) = two_decks_fx();
    let home = f.deck;
    let filtered = f
        .col
        .add_or_update_filtered_deck(crate::scheduler::filtered::FilteredDeckForUpdate {
            id: DeckId(0),
            name: "Filtered".into(),
            config: crate::decks::FilteredDeck {
                reschedule: true,
                search_terms: vec![crate::decks::FilteredSearchTerm {
                    search: "deck:Other".into(),
                    limit: 100,
                    order: crate::decks::FilteredSearchOrder::Added,
                }],
                preview_again_secs: 60,
                preview_hard_secs: 600,
                preview_good_secs: 0,
            },
        })
        .unwrap()
        .output;
    // Building it made it current (Anki filtered/mod.rs:182): S is studied first.
    f.col.set_current_deck(home).unwrap();
    keep_a_missing_answer(&mut f);
    f.col.set_current_deck(filtered).unwrap();
    let fetched = f.col.get_queued_cards(10, false).unwrap();
    assert_eq!(fetched.cards.len(), 2);
    f.col.set_current_deck(home).unwrap();
    assert_two_clean_fetches(&mut f.col, StudyScope::CurrentDeck, 2);
}

/// Characterization of the §9.5 caveat (QUEUE-ANSWER-REFUSE-FOLLOW; kept by the master): the top
/// check uses whichever queues are cached and does not compare their deck with the answering
/// session. Anki has one queue set, for the current deck (`get_queues`, queue/mod.rs:244-251), so
/// a Study All head answered after a current-deck counts call rebuilt the queues for deck S has
/// no entry there and is refused; once Study All is fetched again it is the head and may be
/// answered. If the check ever becomes scope-aware, this test inverts.
#[test]
fn a_study_all_card_answered_after_a_current_deck_counts_rebuild_is_refused_then_answerable() {
    let mut f = Fx::new(2, 0);
    let other = f.col.add_deck("Other").unwrap().output;
    add_new_cards(&mut f.col, other, 2);
    let all = StudyScope::Collection;
    let head = f.col.get_queued_cards_in(all, 1, false).unwrap().cards[0].clone();
    assert_eq!(head.card.deck_id, other, "Study All starts with deck Other");
    f.clock.advance_secs(5);
    assert_eq!(f.counts(), (2, 0, 0));
    assert_refused_not_at_top(&mut f.col, head.card.id);
    let again = f.col.get_queued_cards_in(all, 1, false).unwrap().cards[0].clone();
    assert_eq!(again.card.id, head.card.id);
    answer_now(&mut f.col, head.card.id).unwrap();
    assert_eq!(revlog_rows(&f.col), 1);
}

// --- Sibling burying during a session (QUEUE-ORDER, finding 23) ---------------------------

/// Adds a note of `f`'s notetype with one card per `(deck, queue, due)`, template 0, 1, ….
fn add_siblings(f: &mut Fx, cards: &[(DeckId, CardQueue, i32)]) -> Vec<CardId> {
    let notetype_id = f.col.get_notetype_names().unwrap().last().unwrap().id;
    let mut note = Note {
        notetype_id,
        fields: vec!["s".into()],
        ..Note::default()
    };
    let mut ids = Vec::new();
    f.col
        .transact(Op::AddNote, |col| {
            col.add_note_only(&mut note)?;
            for (ord, &(deck_id, queue, due)) in cards.iter().enumerate() {
                let review = queue == CardQueue::Review;
                let mut card = Card {
                    note_id: note.id,
                    deck_id,
                    template_idx: u16::try_from(ord).unwrap(),
                    ctype: if review {
                        CardType::Review
                    } else {
                        CardType::New
                    },
                    queue,
                    due,
                    interval: if review { 5 } else { 0 },
                    ease_factor: if review { 2500 } else { 0 },
                    reps: u32::from(review) * 3,
                    ..Card::default()
                };
                col.add_card(&mut card)?;
                ids.push(card.id);
            }
            Ok(())
        })
        .unwrap();
    ids
}

/// Every review has a sibling to bury, so nearly every answer buries one. The queue built at the
/// start is still the one studied to the end: Anki never rebuilds for an answer
/// (rslib/src/scheduler/queue/mod.rs:210-214), it only pops the entry (:216-229). A rebuild
/// restarted "Mix with reviews" each time and pushed the new cards to the end.
#[test]
fn burying_siblings_keeps_new_cards_mixed_with_reviews() {
    let mut f = Fx::new(0, 0);
    let deck = f.deck;
    let today = i32::try_from(f.col.timing_today().unwrap().days_elapsed).unwrap();
    let mut config = f.col.config_for_deck(deck).unwrap();
    config.inner.bury_new = true;
    config.inner.bury_reviews = true;
    f.col.update_deck_config(config).unwrap();
    for i in 0..20 {
        add_siblings(
            &mut f,
            &[
                (deck, CardQueue::Review, today - i),
                (deck, CardQueue::Review, today + 3),
            ],
        );
    }
    for i in 0..4 {
        add_siblings(
            &mut f,
            &[(deck, CardQueue::New, i + 1), (deck, CardQueue::New, i + 1)],
        );
    }
    let planned: Vec<(CardId, QueueEntryKind)> = f
        .col
        .get_queued_cards(100, false)
        .unwrap()
        .cards
        .iter()
        .map(|c| (c.card.id, c.kind))
        .collect();
    assert_eq!(planned.len(), 24);
    let mut studied = Vec::new();
    while let Some(c) = f.next() {
        f.clock.advance_secs(1);
        f.answer(&c, Rating::Easy);
        studied.push((c.card.id, c.kind));
    }
    assert_eq!(studied, planned);
    let new_at: Vec<usize> = (0..studied.len())
        .filter(|&i| studied[i].1 == QueueEntryKind::New)
        .collect();
    assert_eq!(new_at, [4, 9, 14, 19]);
}

/// Two siblings can both be queued when their presets differ (the first gathered one doesn't
/// bury, the other does) and the new-card sort swaps them. Answering the burying one takes the
/// buried one out of the queues in place. Anki leaves it and its next fetch fails ("card
/// modified without updating queue", queue/mod.rs:113-118).
#[test]
fn a_queued_sibling_buried_by_an_answer_leaves_the_queues_in_place() {
    let mut f = Fx::new(3, 0);
    let first = f.col.add_deck("S::A").unwrap().output;
    let second = f.col.add_deck("S::B").unwrap().output;
    let burying = f
        .col
        .add_deck_config(
            "burying",
            Some(DeckConfigInner {
                bury_new: true,
                ..DeckConfigInner::default()
            }),
        )
        .unwrap()
        .output;
    let mut deck = f.col.get_deck(second).unwrap().unwrap();
    if let crate::decks::DeckKind::Normal(normal) = &mut deck.kind {
        normal.config_id = burying;
    }
    f.col.update_deck(deck).unwrap();
    // Gathered deck by deck (S::A's second card first), sorted by card type (S::B's first).
    let ids = add_siblings(
        &mut f,
        &[(second, CardQueue::New, 0), (first, CardQueue::New, 0)],
    );
    let queued = |f: &mut Fx| -> Vec<CardId> {
        let queued = f.col.get_queued_cards(100, false).unwrap();
        queued.cards.iter().map(|c| c.card.id).collect()
    };
    let before = queued(&mut f);
    assert!(
        before.contains(&ids[0]) && before.contains(&ids[1]),
        "{before:?}"
    );
    while let Some(c) = f.next() {
        f.answer(&c, Rating::Easy);
        if c.card.id == ids[0] {
            break;
        }
    }
    let sibling = f.col.get_card(ids[1]).unwrap().unwrap();
    assert_eq!(sibling.queue, CardQueue::SchedBuried);
    assert_eq!(f.counts(), (0, 0, 0));
    assert!(queued(&mut f).is_empty());
    // Undo brings both back.
    f.col.undo().unwrap();
    assert_eq!(f.counts(), (2, 0, 0));
}

/// One preset is enough for a queued sibling to be buried: with `bury_reviews` on and `bury_new`
/// off, a due review and its new sibling are both queued (the gatherer checks the flag for the
/// later card's own kind, Anki queue/builder/gathering.rs:134-170). Answering the new card again
/// from learning buries the review (Anki bury_and_suspend.rs:132-165 excludes nothing there), and
/// it leaves the queues in place, the rest keeping its order. Nothing is said about the first
/// answer, from new: Anki leaves the review alone there.
#[test]
fn a_queued_review_buried_from_learning_leaves_the_queues_with_one_preset() {
    let mut f = Fx::new(0, 3);
    let deck = f.deck;
    let today = i32::try_from(f.col.timing_today().unwrap().days_elapsed).unwrap();
    let mut config = f.col.config_for_deck(deck).unwrap();
    config.inner.bury_new = false;
    config.inner.bury_reviews = true;
    config.inner.new_mix = crate::deckconfig::ReviewMix::BeforeReviews;
    f.col.update_deck_config(config).unwrap();
    let ids = add_siblings(
        &mut f,
        &[(deck, CardQueue::Review, today), (deck, CardQueue::New, 1)],
    );
    let (review, new) = (ids[0], ids[1]);
    let queued = |f: &mut Fx| -> Vec<CardId> {
        let queued = f.col.get_queued_cards(100, false).unwrap();
        queued.cards.iter().map(|c| c.card.id).collect()
    };
    let before = queued(&mut f);
    assert_eq!(before.len(), 5);
    assert_eq!(before[0], new);
    assert!(before.contains(&review));

    let c = f.next().unwrap();
    f.answer(&c, Rating::Again);
    // Past the 1-minute step; the next answer moves the learning cutoff.
    f.clock.advance_secs(120);
    let other = f.next().unwrap();
    assert_eq!(other.card.id, before[1]);
    assert_ne!(other.card.id, review);
    f.answer(&other, Rating::Easy);
    let c = f.next().unwrap();
    assert_eq!((c.card.id, c.kind), (new, QueueEntryKind::Learning));
    let with_review = queued(&mut f);
    f.answer(&c, Rating::Again);

    let sibling = f.col.get_card(review).unwrap().unwrap();
    assert_eq!(sibling.queue, CardQueue::SchedBuried);
    let mut left: Vec<CardId> = before[2..].to_vec();
    left.retain(|&id| id != review);
    left.push(new);
    assert_eq!(queued(&mut f), left);
    assert_eq!(f.counts(), (0, 1, 2));

    // STUDY-UNDO: the undo puts the buried review back in its place, in the same queues.
    let builds = f.col.state.queue_builds;
    f.col.undo().unwrap();
    assert_eq!(queued(&mut f), with_review);
    f.col.redo().unwrap();
    assert_eq!(queued(&mut f), left);
    assert_eq!(f.col.state.queue_builds, builds);
}

/// STUDY-WIRE C1: what Study reads for its deck options and flags, as the app gets it over IPC.
/// The fixture is also the input of the app's own test (`Reviewer.options.test.tsx`), so the two
/// sides can't drift: a filtered deck's card names its home deck, that deck's preset has the four
/// study options, and a flag changes the queued card's `flags` and nothing else in the queue.
#[test]
fn deck_options_and_flags_for_study() {
    // Through text, as over IPC: an f32 prints short, but widens to other digits as a `Value`.
    fn wire(value: &impl serde::Serialize) -> serde_json::Value {
        serde_json::from_str(&serde_json::to_string(value).unwrap()).unwrap()
    }
    let mut f = Fx::new(0, 1);
    let home = f.deck;
    let preset = f.col.add_deck_config("Quiet", None).unwrap().output;
    let mut config = f.col.get_deck_config(preset).unwrap().unwrap();
    config.inner.disable_autoplay = true;
    config.inner.skip_question_when_replaying_answer = true;
    config.inner.show_timer = true;
    config.inner.stop_timer_on_answer = true;
    f.col.update_deck_config(config).unwrap();
    let mut deck = f.col.get_deck(home).unwrap().unwrap();
    match &mut deck.kind {
        crate::decks::DeckKind::Normal(normal) => normal.config_id = preset,
        crate::decks::DeckKind::Filtered(_) => panic!("filtered"),
    }
    f.col.update_deck(deck).unwrap();
    let filtered = f
        .col
        .add_or_update_filtered_deck(crate::scheduler::filtered::FilteredDeckForUpdate {
            id: DeckId(0),
            name: "Cram".into(),
            config: crate::decks::FilteredDeck {
                reschedule: true,
                search_terms: vec![crate::decks::FilteredSearchTerm {
                    search: "deck:S".into(),
                    limit: 100,
                    order: crate::decks::FilteredSearchOrder::Added,
                }],
                preview_again_secs: 60,
                preview_hard_secs: 600,
                preview_good_secs: 0,
            },
        })
        .unwrap()
        .output;
    f.col.set_current_deck(filtered).unwrap();

    let queued = f.col.get_queued_cards(3, false).unwrap().cards[0].clone();
    assert_eq!(
        (queued.card.deck_id, queued.card.original_deck_id),
        (filtered, home)
    );
    let flagged = f.col.set_card_flag(&[queued.card.id], Flag::Green).unwrap();
    let after = f.col.get_queued_cards(3, false).unwrap().cards[0].clone();
    let undone = f.col.undo().unwrap();
    assert_eq!(f.col.get_queued_cards(3, false).unwrap().cards[0], queued);

    let actual = serde_json::json!({
        "queued": wire(&queued),
        "homeConfig": wire(&f.col.config_for_deck(home).unwrap()),
        "flagChanges": wire(&flagged.changes),
        "queuedAfterFlag": wire(&after),
        "flagUndone": wire(&undone),
    });
    let fixture: serde_json::Value = serde_json::from_str(include_str!(
        "../../../../testkit/fixtures/study/deck-options.json"
    ))
    .unwrap();
    assert_eq!(
        actual, fixture,
        "crates/testkit/fixtures/study/deck-options.json should be:\n{actual:#}"
    );
}
