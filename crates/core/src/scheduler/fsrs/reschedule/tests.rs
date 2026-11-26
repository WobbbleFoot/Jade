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
fn add_review(col: &mut Collection, stability: f32, ago: i64, ivl: u32) -> CardId {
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
    assert_eq!(revlog.len(), 1);
    let row = &revlog[0];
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
    assert!(col.get_revlog_for_card(id).unwrap().is_empty());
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
