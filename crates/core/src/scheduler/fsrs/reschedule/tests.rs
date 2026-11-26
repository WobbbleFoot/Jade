//! Rescheduling, per-deck retention and the simulator (P04.04). ANALYSIS §8.3 (RULE).

use super::*;
use crate::cards::CardQueue;
use crate::collection::CollectionBuilder;
use crate::ids::{CardId, DeckId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::ops::Op;
use crate::scheduler::fsrs::retrievability::retrievability_at;
use crate::scheduler::fuzz::FuzzMode;
use crate::time::{FixedClock, TimestampSecs};

const NOW: i64 = 1_710_084_600;
const DAY: i64 = 86_400;

fn col(fsrs: bool) -> Collection {
    let mut col = CollectionBuilder::in_memory()
        .clock(Arc::new(FixedClock::at_secs(NOW)))
        .fuzz(FuzzMode::Off)
        .build()
        .unwrap();
    col.set_bool(BoolKey::Fsrs, fsrs).unwrap();
    col
}

/// A review card in deck 1 with S = `stability`, last reviewed `ago` days ago (lrt), interval
/// `ivl`.
fn add_review_card(col: &mut Collection, stability: f32, ago: i64, ivl: u32) -> CardId {
    let mut nt = Notetype {
        name: "Basic".into(),
        fields: ["Front", "Back"]
            .map(|name| NoteField {
                name: name.into(),
                ..NoteField::default()
            })
            .to_vec(),
        templates: vec![CardTemplate {
            name: "Card 1".into(),
            ..CardTemplate::default()
        }],
        ..Notetype::default()
    };
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    let mut note = Note {
        notetype_id: nt.id,
        fields: vec!["front".into(), "back".into()],
        ..Note::default()
    };
    let mut card = Card {
        deck_id: DeckId(1),
        ctype: CardType::Review,
        queue: CardQueue::Review,
        interval: ivl,
        due: i32::try_from(today - ago + i64::from(ivl)).unwrap(),
        ease_factor: 2500,
        reps: 3,
        ..Card::default()
    };
    card.data.fsrs_stability = Some(stability);
    card.data.fsrs_difficulty = Some(5.5);
    card.data.fsrs_decay = Some(0.1542);
    card.data.last_review_time = Some(TimestampSecs(NOW - ago * DAY));
    col.transact(Op::AddNote, |col| {
        col.add_note_only(&mut note)?;
        card.note_id = note.id;
        col.add_card(&mut card)
    })
    .unwrap();
    card.id
}

/// `add_review_card` plus a graded review in the revlog.
fn add_review(col: &mut Collection, stability: f32, ago: i64, ivl: u32) -> CardId {
    let id = add_review_card(col, stability, ago, ivl);
    add_graded_review(col, id, ago);
    id
}

/// A graded review `ago` study days before today (Anki reschedules only cards with a usable
/// revlog item, counting from the last graded review).
fn add_graded_review(col: &mut Collection, card: CardId, ago: i64) {
    let day_start = col.timing_today().unwrap().next_day_at.0 - DAY;
    let mut entry = RevlogEntry {
        id: crate::ids::RevlogId((day_start - ago * DAY + 3_600) * 1000),
        card_id: card,
        button_chosen: 3,
        interval: 5,
        ease_factor: 2500,
        review_kind: RevlogReviewKind::Review,
        ..RevlogEntry::default()
    };
    col.transact(Op::SkipUndo, |col| col.add_revlog_entry(&mut entry))
        .unwrap();
}

fn stored(col: &Collection, id: CardId) -> Card {
    col.get_card(id).unwrap().unwrap()
}

/// ANALYSIS §8.3: rescheduling gives the FSRS interval at the desired retention (I(S, 0.9) =
/// S), due counted from the last review, and writes a Rescheduled (kind 5) revlog row.
#[test]
fn reschedule_writes_interval_due_and_kind_5_revlog() {
    let mut col = col(true);
    let id = add_review(&mut col, 20.0, 3, 5);
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    let out = col
        .reschedule_cards_on_change(DeckConfigId::DEFAULT, &JobContext::none())
        .unwrap();
    assert_eq!(out.output, 1);
    let card = stored(&col, id);
    assert_eq!(card.interval, 20);
    assert_eq!(i64::from(card.due), today - 3 + 20);
    let revlog = col.get_revlog_for_card(id).unwrap();
    assert_eq!(revlog.len(), 2);
    let row = &revlog[1];
    assert_eq!(row.review_kind, RevlogReviewKind::Rescheduled);
    assert_eq!(row.button_chosen, 0);
    assert_eq!((row.interval, row.last_interval), (20, 5));
    assert_eq!(row.ease_factor, difficulty_revlog_factor(5.5));
}

/// ANALYSIS §8.3: a deck's desired retention overrides the preset's; the maximum interval
/// caps the result.
#[test]
fn reschedule_uses_deck_retention_and_max_interval() {
    let mut col = col(true);
    let id = add_review(&mut col, 20.0, 0, 5);
    let mut deck = col.get_deck(DeckId(1)).unwrap().unwrap();
    if let DeckKind::Normal(n) = &mut deck.kind {
        n.desired_retention = Some(0.8);
    }
    col.update_deck(deck).unwrap();
    col.reschedule_cards_on_change(DeckConfigId::DEFAULT, &JobContext::none())
        .unwrap();
    let fsrs = Fsrs::new(&[]).unwrap();
    let want = fsrs.inner().next_interval(Some(20.0), 0.8, 0).round() as u32;
    assert!(want > 20);
    assert_eq!(stored(&col, id).interval, want);

    let mut config = col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap();
    config.inner.maximum_review_interval = 10;
    col.update_deck_config(config).unwrap();
    col.reschedule_cards_on_change(DeckConfigId::DEFAULT, &JobContext::none())
        .unwrap();
    assert_eq!(stored(&col, id).interval, 10);
}

/// FSRS off → nothing is rescheduled.
#[test]
fn reschedule_is_a_no_op_without_fsrs() {
    let mut col = col(false);
    let id = add_review(&mut col, 20.0, 3, 5);
    let out = col
        .reschedule_cards_on_change(DeckConfigId::DEFAULT, &JobContext::none())
        .unwrap();
    assert_eq!(out.output, 0);
    assert_eq!(stored(&col, id).interval, 5);
    assert_eq!(col.get_revlog_for_card(id).unwrap().len(), 1);
}

/// PARITY-FSRS2 (Anki 26.09.4): suspended cards, cards without a revlog item and learning /
/// relearning cards are not rescheduled; buried cards are; the day count comes from the last
/// graded revlog entry, not `lrt`.
#[test]
fn reschedule_skips_suspended_and_historyless_cards() {
    let mut col = col(true);
    let normal = add_review(&mut col, 20.0, 3, 5);
    let suspended = add_review(&mut col, 20.0, 3, 5);
    let buried = add_review(&mut col, 20.0, 3, 5);
    let no_history = add_review_card(&mut col, 20.0, 3, 5);
    col.transact(Op::SkipUndo, |col| {
        let mut c = col.get_card(suspended)?.unwrap();
        c.queue = CardQueue::Suspended;
        col.update_card(&c)?;
        let mut c = col.get_card(buried)?.unwrap();
        c.queue = CardQueue::UserBuried;
        col.update_card(&c)?;
        // The lrt disagrees with the revlog (60 days ago): the revlog wins.
        let mut c = col.get_card(normal)?.unwrap();
        c.data.last_review_time = Some(TimestampSecs(NOW - 60 * DAY));
        col.update_card(&c)
    })
    .unwrap();
    let out = col
        .reschedule_cards_on_change(DeckConfigId::DEFAULT, &JobContext::none())
        .unwrap();
    assert_eq!(out.output, 2);
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    assert_eq!(stored(&col, normal).interval, 20);
    assert_eq!(i64::from(stored(&col, normal).due), today - 3 + 20);
    assert_eq!(stored(&col, buried).interval, 20);
    assert_eq!(stored(&col, buried).queue, CardQueue::UserBuried);
    assert_eq!(stored(&col, suspended).interval, 5);
    assert_eq!(stored(&col, no_history).interval, 5);
}

/// The rescheduled interval puts the card's retrievability at the desired retention.
#[test]
fn rescheduled_interval_hits_desired_retention() {
    let mut col = col(true);
    let id = add_review(&mut col, 33.0, 0, 5);
    col.reschedule_cards_on_change(DeckConfigId::DEFAULT, &JobContext::none())
        .unwrap();
    let card = stored(&col, id);
    let memory = card.data.memory_state().unwrap();
    let r = retrievability_at(memory, card.interval * 86_400, 0.1542);
    assert!((r - 0.9).abs() < 0.005, "{r}");
}

/// The simulator returns one finite point per retention; higher retention costs more reviews.
#[test]
fn simulate_workload_points() {
    let mut col = col(true);
    for s in [3.0, 10.0, 30.0] {
        add_review(&mut col, s, 1, 3);
    }
    let request = SimulateWorkloadRequest {
        preset_id: DeckConfigId::DEFAULT,
        params: Vec::new(),
        desired_retentions: vec![0.8, 0.95],
        days_to_simulate: 60,
    };
    let points = col.simulate_workload(request, &JobContext::none()).unwrap();
    assert_eq!(points.len(), 2);
    for p in &points {
        assert!(
            p.reviews_per_day.is_finite() && p.reviews_per_day > 0.0,
            "{p:?}"
        );
        assert!(
            p.minutes_per_day.is_finite() && p.minutes_per_day > 0.0,
            "{p:?}"
        );
        assert!(p.memorized.is_finite() && p.memorized > 0.0, "{p:?}");
    }
    assert!(points[1].reviews_per_day > points[0].reviews_per_day);
}
