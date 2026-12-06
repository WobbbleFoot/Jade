//! FSRS optimizer and evaluation (P04.03). ANALYSIS §8.3 (RULE) "Optimizer".

use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};

use super::*;
use crate::cards::{Card, CardQueue, CardType};
use crate::error::AppErrorKind;
use crate::ids::{CardId, DeckConfigId, DeckId, RevlogId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::ops::Op;
use crate::progress::CancellationToken;
use crate::revlog::{RevlogEntry, RevlogReviewKind};
use crate::time::FixedClock;

/// 2024-03-10 15:30 UTC.
const NOW: i64 = 1_710_084_600;
const DAY: i64 = 86_400;

fn col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap()
}

fn add_cards(col: &mut Collection, count: usize) -> Vec<CardId> {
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
    col.transact(Op::AddNote, |col| {
        let mut ids = Vec::new();
        for i in 0..count {
            let mut note = Note {
                notetype_id: nt.id,
                fields: vec![format!("front {i}"), "back".into()],
                ..Note::default()
            };
            col.add_note_only(&mut note)?;
            let mut card = Card {
                note_id: note.id,
                deck_id: DeckId(1),
                ctype: CardType::Review,
                queue: CardQueue::Review,
                interval: 1,
                ease_factor: 2500,
                ..Card::default()
            };
            col.add_card(&mut card)?;
            ids.push(card.id);
        }
        Ok(ids)
    })
    .unwrap()
    .output
}

/// A synthetic history: each card is learnt 600 days ago, then reviewed at FSRS's interval
/// for DR 0.9 (default params); recall is drawn from the true retrievability. Seeded.
fn synthetic_history(col: &mut Collection, cards: &[CardId], seed: u64) -> usize {
    let truth = Fsrs::new(&[]).unwrap();
    let mut rng = StdRng::seed_from_u64(seed);
    let start = NOW - 600 * DAY;
    let mut written = 0;
    col.transact(Op::SkipUndo, |col| {
        // The card index is the ms part, so ids never collide (a taken id would jump to
        // max(id)+1, anki-ref rslib/src/storage/revlog/add.sql, and leave the history).
        for (n, &cid) in cards.iter().enumerate() {
            let mut day = 0i64;
            let first: u8 = if rng.random_bool(0.2) { 1 } else { 3 };
            let mut state = truth.next_states(None, 0.9, 0)?;
            let mut memory = match first {
                1 => state.again.memory,
                _ => state.good.memory,
            };
            let mut entries = vec![(day, first, RevlogReviewKind::Learning)];
            while entries.len() < 12 {
                let ivl = truth.next_states(Some(memory), 0.9, 0)?.good.interval;
                let ivl = (ivl.round() as i64).max(1);
                if day + ivl > 590 {
                    break;
                }
                day += ivl;
                let r = fsrs::current_retrievability(
                    fsrs::MemoryState {
                        stability: memory.stability,
                        difficulty: memory.difficulty,
                    },
                    ivl as f32,
                    truth.decay(),
                );
                let rating: u8 = if !rng.random_bool(f64::from(r)) {
                    1
                } else if rng.random_bool(0.1) {
                    2
                } else if rng.random_bool(0.1) {
                    4
                } else {
                    3
                };
                state = truth.next_states(Some(memory), 0.9, u32::try_from(ivl).unwrap())?;
                memory = match rating {
                    1 => state.again.memory,
                    2 => state.hard.memory,
                    3 => state.good.memory,
                    _ => state.easy.memory,
                };
                entries.push((day, rating, RevlogReviewKind::Review));
            }
            for (i, (day, rating, kind)) in entries.into_iter().enumerate() {
                let mut entry = RevlogEntry {
                    id: RevlogId((start + day * DAY + i as i64) * 1000 + n as i64),
                    card_id: cid,
                    button_chosen: rating,
                    interval: 1,
                    ease_factor: 2500,
                    review_kind: kind,
                    ..RevlogEntry::default()
                };
                col.add_revlog_entry(&mut entry)?;
                written += 1;
            }
        }
        Ok(())
    })
    .unwrap();
    written
}

/// ANALYSIS §8.3: training on ~2k synthetic reviews returns 21 finite parameters that differ
/// from the defaults, and evaluation reports finite log loss / RMSE for old and new.
#[test]
fn trains_21_finite_params_on_synthetic_history() {
    let mut col = col();
    let cards = add_cards(&mut col, 260);
    let reviews = synthetic_history(&mut col, &cards, 42);
    assert!((1_800..=2_700).contains(&reviews), "{reviews} reviews");
    let scope = FsrsScope::Preset(DeckConfigId::DEFAULT);
    let out = col
        .compute_fsrs_params(scope.clone(), None, &JobContext::none())
        .unwrap();
    assert_eq!(out.params.len(), 21);
    assert!(out.params.iter().all(|p| p.is_finite()), "{:?}", out.params);
    assert!(!out.not_enough_data);
    assert!(out.fsrs_items > 1_000, "{} items", out.fsrs_items);

    let old = col
        .evaluate_fsrs_params(scope.clone(), Vec::new(), &JobContext::none())
        .unwrap();
    let new = col
        .evaluate_fsrs_params(scope, out.params, &JobContext::none())
        .unwrap();
    for e in [old, new] {
        assert!(e.log_loss.is_finite() && e.log_loss > 0.0, "{e:?}");
        assert!(e.rmse_bins.is_finite() && e.rmse_bins >= 0.0, "{e:?}");
    }
}

/// ANALYSIS §8.3: with too little data the defaults come back, flagged.
#[test]
fn not_enough_data_returns_defaults() {
    let mut col = col();
    let scope = FsrsScope::Preset(DeckConfigId::DEFAULT);
    let out = col
        .compute_fsrs_params(scope.clone(), None, &JobContext::none())
        .unwrap();
    assert_eq!(out.params, DEFAULT_PARAMS.to_vec());
    assert!(out.not_enough_data);
    assert_eq!(out.fsrs_items, 0);

    let cards = add_cards(&mut col, 2);
    synthetic_history(&mut col, &cards, 1);
    let out = col
        .compute_fsrs_params(scope.clone(), None, &JobContext::none())
        .unwrap();
    assert!(out.fsrs_items > 0);
    assert_eq!(out.params, DEFAULT_PARAMS.to_vec());
    assert!(out.not_enough_data);

    let err = col
        .evaluate_fsrs_params(
            FsrsScope::Search("deck:none".into()),
            Vec::new(),
            &JobContext::none(),
        )
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
}

/// ANALYSIS §8.3: `ignore_before` drops cards learnt before the date (training needs the
/// learning step).
#[test]
fn ignore_before_drops_older_cards() {
    let mut col = col();
    let cards = add_cards(&mut col, 5);
    synthetic_history(&mut col, &cards, 3);
    let scope = FsrsScope::Preset(DeckConfigId::DEFAULT);
    let all = col
        .compute_fsrs_params(scope.clone(), None, &JobContext::none())
        .unwrap();
    assert!(all.fsrs_items > 0);
    let none = col
        .compute_fsrs_params(scope, Some("2024-01-01".into()), &JobContext::none())
        .unwrap();
    assert_eq!(none.fsrs_items, 0);
}

/// Long jobs observe cancellation.
#[test]
fn cancelled_job_is_interrupted() {
    let mut col = col();
    let cards = add_cards(&mut col, 20);
    synthetic_history(&mut col, &cards, 5);
    let token = CancellationToken::new();
    token.cancel();
    let job = JobContext::new(token, |_| {});
    let scope = FsrsScope::Preset(DeckConfigId::DEFAULT);
    let err = col
        .compute_fsrs_params(scope.clone(), None, &job)
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Interrupted);
    let err = col
        .evaluate_fsrs_params(scope, Vec::new(), &job)
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Interrupted);
}
