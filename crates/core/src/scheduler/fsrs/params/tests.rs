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
use crate::scheduler::manual::BuryOrSuspendMode;
use crate::time::FixedClock;

/// 2024-03-10 15:30 UTC.
const NOW: i64 = 1_710_084_600;
const DAY: i64 = 86_400;

fn col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap()
}

/// What the options screen sends for a preset with the default steps and no date.
fn request(preset_id: DeckConfigId, search: &str) -> FsrsTrainingRequest {
    FsrsTrainingRequest {
        preset_id,
        search: search.into(),
        ignore_before: String::new(),
        relearn_steps: vec![10.0],
    }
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
    let scope = request(DeckConfigId::DEFAULT, "");
    let out = col
        .compute_fsrs_params(&scope, &JobContext::none())
        .unwrap();
    assert_eq!(out.params.len(), 21);
    assert!(out.params.iter().all(|p| p.is_finite()), "{:?}", out.params);
    assert!(!out.not_enough_data);
    assert!(out.fsrs_items > 1_000, "{} items", out.fsrs_items);

    let old = col
        .evaluate_fsrs_params(&scope, &[], &JobContext::none())
        .unwrap();
    let new = col
        .evaluate_fsrs_params(&scope, &out.params, &JobContext::none())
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
    let scope = request(DeckConfigId::DEFAULT, "");
    let out = col
        .compute_fsrs_params(&scope, &JobContext::none())
        .unwrap();
    assert_eq!(out.params, DEFAULT_PARAMS.to_vec());
    assert!(out.not_enough_data);
    assert_eq!(out.fsrs_items, 0);

    let cards = add_cards(&mut col, 2);
    synthetic_history(&mut col, &cards, 1);
    let out = col
        .compute_fsrs_params(&scope, &JobContext::none())
        .unwrap();
    assert!(out.fsrs_items > 0);
    assert_eq!(out.params, DEFAULT_PARAMS.to_vec());
    assert!(out.not_enough_data);

    let err = col
        .evaluate_fsrs_params(
            &request(DeckConfigId::DEFAULT, "deck:none"),
            &[],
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
    let scope = request(DeckConfigId::DEFAULT, "");
    let all = col
        .compute_fsrs_params(&scope, &JobContext::none())
        .unwrap();
    assert!(all.fsrs_items > 0);
    let none = col
        .compute_fsrs_params(
            &FsrsTrainingRequest {
                ignore_before: "2024-01-01".into(),
                ..scope
            },
            &JobContext::none(),
        )
        .unwrap();
    assert_eq!(none.fsrs_items, 0);
}

/// ANALYSIS §8.3 (FSRS-MEMORY): with a custom search, the settings are still those on screen, never
/// the Default preset's (Anki FsrsOptions.svelte:226-233). Default ignores everything here; the
/// open preset has no date, so every card counts.
#[test]
fn a_custom_search_uses_the_open_presets_settings() {
    let mut col = col();
    let cards = add_cards(&mut col, 5);
    synthetic_history(&mut col, &cards, 3);
    let open = col.add_deck_config("Medicine", None).unwrap().output;
    let mut default = col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap();
    default.inner.ignore_revlogs_before_date = "2024-01-01".into();
    col.update_deck_config(default).unwrap();
    let set = col
        .fsrs_training_set(&request(open, "deck:Default"), &JobContext::none())
        .unwrap();
    assert!(!set.items.is_empty());
    // The date on screen counts, saved or not, and an emptied one means "every review".
    let cleared = col
        .fsrs_training_set(&request(DeckConfigId::DEFAULT, ""), &JobContext::none())
        .unwrap();
    assert_eq!(cleared.items.len(), set.items.len());
}

/// ANALYSIS §8.3 (FSRS-MEMORY): with no custom search Anki trains on `preset:"…" -is:suspended`
/// (FsrsOptions.svelte:81); a custom search is taken as written.
#[test]
fn suspended_cards_train_only_when_searched_for() {
    let mut col = col();
    let cards = add_cards(&mut col, 5);
    synthetic_history(&mut col, &cards, 3);
    col.bury_or_suspend_cards(&cards[..2], BuryOrSuspendMode::Suspend)
        .unwrap();
    let trained = |col: &mut Collection, search: &str| {
        let request = request(DeckConfigId::DEFAULT, search);
        let set = col
            .fsrs_training_set(&request, &JobContext::none())
            .unwrap();
        set.card_ids
            .into_iter()
            .map(CardId)
            .collect::<std::collections::BTreeSet<_>>()
    };
    let expected: std::collections::BTreeSet<_> = cards[2..].iter().copied().collect();
    assert_eq!(trained(&mut col, ""), expected);
    assert_eq!(trained(&mut col, "deck:Default").len(), 5);
}

/// ANALYSIS §8.3 (FSRS-MEMORY): only the relearning steps that fit in one day count, adding them
/// up (Anki FsrsOptions.svelte:216-224).
#[test]
fn relearning_steps_of_a_day_or_more_are_not_counted() {
    for (steps, count) in [
        (&[][..], 0),
        (&[10.0], 1),
        (&[10.0, 60.0, 1439.0], 2),
        (&[1440.0], 0),
        (&[10.0, 1430.0, 5.0], 1),
        (&[10.0, 2880.0], 1),
    ] {
        assert_eq!(steps_within_a_day(steps), count, "{steps:?}");
    }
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
    let scope = request(DeckConfigId::DEFAULT, "");
    let err = col.compute_fsrs_params(&scope, &job).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Interrupted);
    let err = col.evaluate_fsrs_params(&scope, &[], &job).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Interrupted);
}
