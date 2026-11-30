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

// --- Incremental learning sync (PERF-LEARN-QUEUE) ----------------------------------------
//
// Anki never re-reads other learning cards after an answer: `update_queues_after_answering_card`
// (rslib/src/scheduler/queue/mod.rs:216) pops the answered entry (`pop_entry`, mod.rs:164-177),
// requeues it if it is still intraday learning (`maybe_requeue_learning_card`, learning.rs:72 ->
// `requeue_learning_entry`, learning.rs:107) and updates the learning cutoff/count
// (learning.rs:51). Athena remembers the answered ids and handles only those.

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
    /// The algorithm before PERF-LEARN-QUEUE: re-reads every intraday learning card due within
    /// learn-ahead on each call. Kept as the oracle for the incremental sync.
    fn old_sync_answered_entries(&mut self) -> Result<()> {
        let timing = self.timing_today()?;
        let next_day_at = timing.next_day_at.0;
        let Some(mut queues) = self.state.card_queues.take() else {
            return Ok(());
        };
        let cutoff = queues.learn_ahead_cutoff(timing.now);
        let mut requeue = Vec::new();
        let mut kept = std::collections::VecDeque::new();
        for entry in queues.intraday_learning.drain(..) {
            if entry.due.0 > cutoff {
                kept.push_back(entry);
                continue;
            }
            let card = self.read_queue_card(entry.id)?;
            match self.fate(card.as_ref(), entry.reps, next_day_at) {
                Fate::Keep => kept.push_back(entry),
                Fate::Drop => {}
                Fate::Requeue(new_entry) => requeue.push(new_entry),
            }
        }
        queues.intraday_learning = kept;
        while let Some(entry) = queues.main.front().copied() {
            let card = self.read_queue_card(entry.id)?;
            match self.fate(card.as_ref(), entry.reps, next_day_at) {
                Fate::Keep => break,
                Fate::Drop => {
                    queues.main.pop_front();
                }
                Fate::Requeue(new_entry) => {
                    queues.main.pop_front();
                    requeue.push(new_entry);
                }
            }
        }
        for entry in requeue {
            queues.requeue_learning_entry(entry, timing.now);
        }
        queues.counts = queues.current_counts(timing.now);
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
        old_fx.col.ensure_queues(StudyScope::CurrentDeck).unwrap();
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

/// A pending id whose card did not change (an answer that was rolled back, or never applied)
/// leaves the queues exactly as they were.
#[test]
fn a_rolled_back_answer_leaves_the_queues_alone() {
    let (mut f, ids) = learning_fx();
    let card = f.next().unwrap();
    let before = f.col.state.card_queues.clone().unwrap();
    f.col
        .state
        .card_queues
        .as_mut()
        .unwrap()
        .answered
        .extend([card.card.id, ids[3], CardId(42)]);
    let again = f.next().unwrap();
    assert_eq!(again.card.id, card.card.id);
    let after = f.col.state.card_queues.as_ref().unwrap();
    assert_eq!(after.main, before.main);
    assert_eq!(after.intraday_learning, before.intraday_learning);
    assert_eq!(after.counts, before.counts);
    assert!(after.answered.is_empty(), "pending ids are consumed");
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

/// Learn-ahead window edges (learning.rs:107, `due <= cutoff`): a card due exactly at the
/// cutoff counts, one second later does not.
#[test]
fn learn_ahead_edge_is_inclusive_to_the_second() {
    let mut f = Fx::new(0, 0);
    let deck = f.deck;
    add_learning_cards(&mut f.col, deck, &[1200, 1201], 2002);
    assert_eq!(f.counts(), (0, 1, 0));
    f.clock.advance_secs(1);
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
