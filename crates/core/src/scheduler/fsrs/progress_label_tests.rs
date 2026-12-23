//! PROGRESS-LABELS-2: every FSRS job reports a `progress.fsrs*` label the options UI resolves
//! (`app/src/features/options/fsrsStrings.ts` PROGRESS_KEYS), never a raw internal name.

use std::sync::{Arc, Mutex};

use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};

use super::*;
use crate::cards::{CardQueue, CardType};
use crate::collection::CollectionBuilder;
use crate::ids::{DeckId, RevlogId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::progress::{CancellationToken, JobContext};
use crate::revlog::{RevlogEntry, RevlogReviewKind};
use crate::scheduler::fuzz::FuzzMode;
use crate::time::FixedClock;

/// 2024-03-10 15:30 UTC.
const NOW: i64 = 1_710_084_600;
const DAY: i64 = 86_400;

/// The keys the UI maps (after stripping `progress.`).
const UI_KEYS: [&str; 6] = [
    "progress.fsrsRecomputing",
    "progress.fsrsOptimizing",
    "progress.fsrsEvaluating",
    "progress.fsrsGathering",
    "progress.fsrsSimulating",
    "progress.fsrsRescheduling",
];

fn col() -> Collection {
    let mut col = CollectionBuilder::in_memory()
        .clock(Arc::new(FixedClock::at_secs(NOW)))
        .fuzz(FuzzMode::Off)
        .build()
        .unwrap();
    col.set_bool(BoolKey::Fsrs, true).unwrap();
    col
}

/// A job that records every label it is given.
fn recording_job() -> (JobContext, Arc<Mutex<Vec<String>>>) {
    let labels = Arc::new(Mutex::new(Vec::new()));
    let sink = Arc::clone(&labels);
    let job = JobContext::new(CancellationToken::new(), move |p| {
        sink.lock().unwrap().push(p.label.clone());
    });
    (job, labels)
}

/// `count` review cards in deck 1, each with a seeded 600-day history (as the optimizer tests).
fn cards_with_history(col: &mut Collection, count: usize) {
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
    let mut rng = StdRng::seed_from_u64(7);
    let start = NOW - 600 * DAY;
    col.transact(Op::AddNote, |col| {
        for n in 0..count {
            let mut note = Note {
                notetype_id: nt.id,
                fields: vec![format!("front {n}"), "back".into()],
                ..Note::default()
            };
            col.add_note_only(&mut note)?;
            let mut card = Card {
                note_id: note.id,
                deck_id: DeckId(1),
                ctype: CardType::Review,
                queue: CardQueue::Review,
                interval: 10,
                due: i32::try_from(today + 1).unwrap(),
                ease_factor: 2500,
                ..Card::default()
            };
            col.add_card(&mut card)?;
            let mut day = 0i64;
            let mut ivl = 1i64;
            for i in 0..12i64 {
                let rating: u8 = match (i, rng.random_range(0..10)) {
                    (0, _) => 3,
                    (_, 0) => 1,
                    (_, 1) => 2,
                    (_, 2) => 4,
                    _ => 3,
                };
                let mut entry = RevlogEntry {
                    id: RevlogId((start + day * DAY + i) * 1000 + n as i64),
                    card_id: card.id,
                    button_chosen: rating,
                    interval: 1,
                    ease_factor: 2500,
                    review_kind: if i == 0 {
                        RevlogReviewKind::Learning
                    } else {
                        RevlogReviewKind::Review
                    },
                    ..RevlogEntry::default()
                };
                col.add_revlog_entry(&mut entry)?;
                ivl = if rating == 1 { 1 } else { ivl * 2 };
                day += ivl;
                if day > 590 {
                    break;
                }
            }
        }
        Ok(())
    })
    .unwrap();
}

#[test]
fn label_constants_are_the_ui_keys() {
    assert_eq!(
        [
            progress_label::RECOMPUTING,
            progress_label::OPTIMIZING,
            progress_label::EVALUATING,
            progress_label::GATHERING,
            progress_label::SIMULATING,
            progress_label::RESCHEDULING,
        ],
        UI_KEYS
    );
}

#[test]
fn every_fsrs_job_reports_ui_labels() {
    let mut col = col();
    cards_with_history(&mut col, 260);
    let scope = FsrsScope::Preset(DeckConfigId::DEFAULT);

    let (job, recompute) = recording_job();
    col.recompute_memory_states(scope, &job).unwrap();
    let (job, optimize) = recording_job();
    let request = FsrsTrainingRequest {
        preset_id: DeckConfigId::DEFAULT,
        search: String::new(),
        ignore_before: String::new(),
        relearn_steps: vec![10.0],
    };
    let out = col.compute_fsrs_params(&request, &job).unwrap();
    assert!(!out.not_enough_data);
    let (job, evaluate) = recording_job();
    col.evaluate_fsrs_params(&request, &[], &job).unwrap();
    let (job, reschedule) = recording_job();
    col.reschedule_cards_on_change(DeckConfigId::DEFAULT, &job)
        .unwrap();
    let (job, simulate) = recording_job();
    let request = SimulateWorkloadRequest {
        preset_id: DeckConfigId::DEFAULT,
        params: Vec::new(),
        desired_retentions: vec![0.9],
        days_to_simulate: 30,
    };
    col.simulate_workload(request, &job).unwrap();

    let seen = |labels: &Arc<Mutex<Vec<String>>>| {
        let mut l = labels.lock().unwrap().clone();
        l.dedup();
        l
    };
    assert_eq!(seen(&recompute), [progress_label::RECOMPUTING]);
    assert_eq!(
        seen(&optimize),
        [progress_label::GATHERING, progress_label::OPTIMIZING]
    );
    assert_eq!(
        seen(&evaluate),
        [progress_label::GATHERING, progress_label::EVALUATING]
    );
    assert_eq!(seen(&reschedule), [progress_label::RESCHEDULING]);
    assert_eq!(seen(&simulate), [progress_label::SIMULATING]);
}

/// Training reports the optimizing label before it starts, so even a run that ends before the
/// first 50 ms poll shows it. The training closure itself checks the label is already out, so
/// the test does not depend on wall time.
#[test]
fn training_reports_the_optimizing_label() {
    let (job, labels) = recording_job();
    let progress = fsrs::CombinedProgressState::new_shared();
    let seen_at_start = Arc::clone(&labels);
    params::run_with_progress(&progress, &job, move || {
        let first = seen_at_start.lock().unwrap().first().cloned();
        assert_eq!(first.as_deref(), Some(progress_label::OPTIMIZING));
        Ok(())
    })
    .unwrap();
    let mut labels = labels.lock().unwrap().clone();
    labels.dedup();
    assert_eq!(labels, [progress_label::OPTIMIZING]);
}
