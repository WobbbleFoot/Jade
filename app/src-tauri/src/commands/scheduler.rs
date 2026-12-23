//! `scheduler_*` commands. Owner: scheduler. Thin adapters over `jade-core`
//! (ARCHITECTURE §5) through the P09.02 helpers (`with_col`) and the P09.03 job runner.
//! The `State`/`Window` parameters are invisible to the TS bindings, so the signatures in
//! `docs/contracts/ipc.md` are unchanged. A `*_impl` fn is the runtime-free body of a command
//! (the command adds only the `op_changes` / `progress` broadcast); tests drive those.

use jade_core::progress::Progress;
use jade_core::scheduler::answering::{AnswerResult, CardAnswer};
use jade_core::scheduler::filtered::{
    CustomStudyDefaults, CustomStudyRequest, FilteredDeckForUpdate,
};
use jade_core::scheduler::fsrs::{
    ComputeParamsResponse, DeckFsrsInputs, FsrsEvaluation, FsrsScope, FsrsTrainingRequest,
    SimulateWorkloadRequest, WorkloadPoint,
};
use jade_core::scheduler::manual::{
    BuryOrSuspendMode, ForgetOptions, RepositionOptions, UnburyDeckMode,
};
use jade_core::scheduler::preview::StepsPreview;
use jade_core::scheduler::states::SchedulingStates;
use jade_core::{
    AppError, OpOutput,
    cards::Flag,
    deckconfig::DeckConfigInner,
    ids::{CardId, DeckId, NoteId},
};
use tauri::State;
use tauri_specta::Event;

use crate::events::ProgressEvent;
use crate::profile::jobs::{PROGRESS_INTERVAL, run_job, throttled};
use crate::profile::ops::op_changes_event;
use crate::profile::{AppState, JobRegistry, state::with_col};

/// Broadcasts `op_changes` for a finished op (a failed emit never fails the committed op).
fn broadcast<T>(window: &tauri::Window, out: &OpOutput<T>) {
    if let Some(event) = op_changes_event(out, window.label())
        && let Err(err) = event.emit(window)
    {
        eprintln!("op_changes emit failed: {err}");
    }
}

/// Throttled `progress` events to every window for job `job_id`.
fn progress_sender(
    window: &tauri::Window,
    job_id: u32,
) -> impl Fn(&Progress) + Send + Sync + 'static {
    let window = window.clone();
    throttled(PROGRESS_INTERVAL, move |p| {
        let event = ProgressEvent {
            job_id,
            progress: p.clone(),
        };
        if let Err(err) = event.emit(&window) {
            eprintln!("progress emit failed: {err}");
        }
    })
}

// ---- Answering and states -------------------------------------------------------------------

pub(crate) async fn answer_card_impl(
    state: &AppState,
    answer: CardAnswer,
) -> Result<OpOutput<AnswerResult>, AppError> {
    with_col(state, move |col| col.answer_card(&answer)).await
}

/// Answers a card. (core step P03.07)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_answer_card(
    window: tauri::Window,
    state: State<'_, AppState>,
    answer: CardAnswer,
) -> Result<OpOutput<AnswerResult>, AppError> {
    let out = answer_card_impl(&state, answer).await?;
    broadcast(&window, &out);
    Ok(out)
}

pub(crate) async fn states_impl(
    state: &AppState,
    card_id: CardId,
) -> Result<SchedulingStates, AppError> {
    with_col(state, move |col| col.get_scheduling_states(card_id)).await
}

/// Current state and outcomes. (core step P03.06)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_states(
    state: State<'_, AppState>,
    card_id: CardId,
) -> Result<SchedulingStates, AppError> {
    states_impl(&state, card_id).await
}

// ---- Manual operations ----------------------------------------------------------------------

pub(crate) async fn bury_or_suspend_impl(
    state: &AppState,
    card_ids: Vec<CardId>,
    mode: BuryOrSuspendMode,
) -> Result<OpOutput<u32>, AppError> {
    with_col(state, move |col| col.bury_or_suspend_cards(&card_ids, mode)).await
}

/// Bury or suspend cards. (core step P03.08)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_bury_or_suspend(
    window: tauri::Window,
    state: State<'_, AppState>,
    card_ids: Vec<CardId>,
    mode: BuryOrSuspendMode,
) -> Result<OpOutput<u32>, AppError> {
    let out = bury_or_suspend_impl(&state, card_ids, mode).await?;
    broadcast(&window, &out);
    Ok(out)
}

/// Bury notes. (core step P03.08)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_bury_notes(
    window: tauri::Window,
    state: State<'_, AppState>,
    note_ids: Vec<NoteId>,
) -> Result<OpOutput<u32>, AppError> {
    let out = with_col(&state, move |col| col.bury_notes(&note_ids)).await?;
    broadcast(&window, &out);
    Ok(out)
}

pub(crate) async fn unsuspend_impl(
    state: &AppState,
    card_ids: Vec<CardId>,
) -> Result<OpOutput<u32>, AppError> {
    with_col(state, move |col| col.unsuspend_cards(&card_ids)).await
}

/// Unsuspend cards. (core step P03.08)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_unsuspend(
    window: tauri::Window,
    state: State<'_, AppState>,
    card_ids: Vec<CardId>,
) -> Result<OpOutput<u32>, AppError> {
    let out = unsuspend_impl(&state, card_ids).await?;
    broadcast(&window, &out);
    Ok(out)
}

/// Unbury a deck. (core step P03.08)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_unbury_deck(
    window: tauri::Window,
    state: State<'_, AppState>,
    deck_id: DeckId,
    mode: UnburyDeckMode,
) -> Result<OpOutput<u32>, AppError> {
    let out = with_col(&state, move |col| col.unbury_deck(deck_id, mode)).await?;
    broadcast(&window, &out);
    Ok(out)
}

pub(crate) async fn set_due_date_impl(
    state: &AppState,
    card_ids: Vec<CardId>,
    days: String,
) -> Result<OpOutput<u32>, AppError> {
    with_col(state, move |col| col.set_due_date(&card_ids, &days)).await
}

/// Set due date (`0`, `1-7`, `5!`). (core step P03.08)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_set_due_date(
    window: tauri::Window,
    state: State<'_, AppState>,
    card_ids: Vec<CardId>,
    days: String,
) -> Result<OpOutput<u32>, AppError> {
    let out = set_due_date_impl(&state, card_ids, days).await?;
    broadcast(&window, &out);
    Ok(out)
}

/// Reset to new. (core step P03.08)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_forget(
    window: tauri::Window,
    state: State<'_, AppState>,
    card_ids: Vec<CardId>,
    options: ForgetOptions,
) -> Result<OpOutput<u32>, AppError> {
    let out = with_col(&state, move |col| col.forget_cards(&card_ids, options)).await?;
    broadcast(&window, &out);
    Ok(out)
}

/// Reposition new cards. (core step P03.08)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_reposition(
    window: tauri::Window,
    state: State<'_, AppState>,
    card_ids: Vec<CardId>,
    options: RepositionOptions,
) -> Result<OpOutput<u32>, AppError> {
    let out = with_col(&state, move |col| {
        col.reposition_new_cards(&card_ids, options)
    })
    .await?;
    broadcast(&window, &out);
    Ok(out)
}

/// Set flag. (core step P03.08)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_set_flag(
    window: tauri::Window,
    state: State<'_, AppState>,
    card_ids: Vec<CardId>,
    flag: Flag,
) -> Result<OpOutput<u32>, AppError> {
    let out = with_col(&state, move |col| col.set_card_flag(&card_ids, flag)).await?;
    broadcast(&window, &out);
    Ok(out)
}

// ---- Filtered decks and Custom Study --------------------------------------------------------

/// Filtered deck settings (0 = defaults for new). (core step P12.01)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_filtered_get(
    state: State<'_, AppState>,
    deck_id: DeckId,
) -> Result<FilteredDeckForUpdate, AppError> {
    with_col(&state, move |col| col.get_or_create_filtered_deck(deck_id)).await
}

pub(crate) async fn filtered_save_impl(
    state: &AppState,
    deck: FilteredDeckForUpdate,
) -> Result<OpOutput<DeckId>, AppError> {
    with_col(state, move |col| col.add_or_update_filtered_deck(deck)).await
}

/// Saves and builds a filtered deck. (core step P12.01)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_filtered_save(
    window: tauri::Window,
    state: State<'_, AppState>,
    deck: FilteredDeckForUpdate,
) -> Result<OpOutput<DeckId>, AppError> {
    let out = filtered_save_impl(&state, deck).await?;
    broadcast(&window, &out);
    Ok(out)
}

/// Rebuilds a filtered deck. (core step P12.01)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_filtered_rebuild(
    window: tauri::Window,
    state: State<'_, AppState>,
    deck_id: DeckId,
) -> Result<OpOutput<u32>, AppError> {
    let out = with_col(&state, move |col| col.rebuild_filtered_deck(deck_id)).await?;
    broadcast(&window, &out);
    Ok(out)
}

pub(crate) async fn filtered_empty_impl(
    state: &AppState,
    deck_id: DeckId,
) -> Result<OpOutput<()>, AppError> {
    with_col(state, move |col| col.empty_filtered_deck(deck_id)).await
}

/// Empties a filtered deck. (core step P12.01)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_filtered_empty(
    window: tauri::Window,
    state: State<'_, AppState>,
    deck_id: DeckId,
) -> Result<OpOutput<()>, AppError> {
    let out = filtered_empty_impl(&state, deck_id).await?;
    broadcast(&window, &out);
    Ok(out)
}

/// Custom Study sheet defaults. (core step P12.01)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_custom_study_defaults(
    state: State<'_, AppState>,
    deck_id: DeckId,
) -> Result<CustomStudyDefaults, AppError> {
    with_col(&state, move |col| col.custom_study_defaults(deck_id)).await
}

pub(crate) async fn custom_study_impl(
    state: &AppState,
    deck_id: DeckId,
    request: CustomStudyRequest,
) -> Result<OpOutput<()>, AppError> {
    with_col(state, move |col| col.custom_study(deck_id, request)).await
}

/// Applies Custom Study. (core step P12.01)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_custom_study(
    window: tauri::Window,
    state: State<'_, AppState>,
    deck_id: DeckId,
    request: CustomStudyRequest,
) -> Result<OpOutput<()>, AppError> {
    let out = custom_study_impl(&state, deck_id, request).await?;
    broadcast(&window, &out);
    Ok(out)
}

// ---- FSRS jobs (progress + cancel through the JobRegistry) ----------------------------------

pub(crate) async fn fsrs_compute_params_impl(
    state: &AppState,
    jobs: &JobRegistry,
    job_id: u32,
    send: impl Fn(&Progress) + Send + Sync + 'static,
    request: FsrsTrainingRequest,
) -> Result<ComputeParamsResponse, AppError> {
    run_job(state, jobs, job_id, send, move |col, job| {
        col.compute_fsrs_params(&request, job)
    })
    .await
}

/// Optimise FSRS parameters from what the options screen shows (not saved). (core step P04.03)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_fsrs_compute_params(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    request: FsrsTrainingRequest,
    job_id: u32,
) -> Result<ComputeParamsResponse, AppError> {
    let send = progress_sender(&window, job_id);
    fsrs_compute_params_impl(&state, &jobs, job_id, send, request).await
}

pub(crate) async fn fsrs_evaluate_impl(
    state: &AppState,
    jobs: &JobRegistry,
    job_id: u32,
    send: impl Fn(&Progress) + Send + Sync + 'static,
    request: FsrsTrainingRequest,
    params: Vec<f32>,
) -> Result<FsrsEvaluation, AppError> {
    run_job(state, jobs, job_id, send, move |col, job| {
        col.evaluate_fsrs_params(&request, &params, job)
    })
    .await
}

/// Evaluate parameters on the same history. (core step P04.03)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_fsrs_evaluate(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    request: FsrsTrainingRequest,
    params: Vec<f32>,
    job_id: u32,
) -> Result<FsrsEvaluation, AppError> {
    let send = progress_sender(&window, job_id);
    fsrs_evaluate_impl(&state, &jobs, job_id, send, request, params).await
}

pub(crate) async fn fsrs_recompute_impl(
    state: &AppState,
    jobs: &JobRegistry,
    job_id: u32,
    send: impl Fn(&Progress) + Send + Sync + 'static,
    scope: FsrsScope,
) -> Result<OpOutput<u32>, AppError> {
    run_job(state, jobs, job_id, send, move |col, job| {
        col.recompute_memory_states(scope, job)
    })
    .await
}

/// Recompute memory states. (core step P04.02)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_fsrs_recompute(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    scope: FsrsScope,
    job_id: u32,
) -> Result<OpOutput<u32>, AppError> {
    let send = progress_sender(&window, job_id);
    let out = fsrs_recompute_impl(&state, &jobs, job_id, send, scope).await?;
    broadcast(&window, &out);
    Ok(out)
}

/// What FSRS reads for each normal deck; read it before a save and hand it to
/// `scheduler_fsrs_reschedule` after. (OPTIONS-WINDOW C4)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_fsrs_inputs(
    state: State<'_, AppState>,
) -> Result<Vec<DeckFsrsInputs>, AppError> {
    with_col(&state, |col| col.deck_fsrs_inputs()).await
}

/// Reschedule the decks whose FSRS inputs are no longer `before`. (core step P04.04)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_fsrs_reschedule(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    before: Vec<DeckFsrsInputs>,
    job_id: u32,
) -> Result<OpOutput<u32>, AppError> {
    let send = progress_sender(&window, job_id);
    let out = run_job(&state, &jobs, job_id, send, move |col, job| {
        col.reschedule_changed_decks(&before, job)
    })
    .await?;
    broadcast(&window, &out);
    Ok(out)
}

/// Workload simulation. (core step P04.04)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_fsrs_simulate(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    request: SimulateWorkloadRequest,
    job_id: u32,
) -> Result<Vec<WorkloadPoint>, AppError> {
    let send = progress_sender(&window, job_id);
    run_job(&state, &jobs, job_id, send, move |col, job| {
        col.simulate_workload(request, job)
    })
    .await
}

// ---- Custom script, today, steps preview ----------------------------------------------------

/// Custom scheduling script. (core step P14.02)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_custom_script_get(state: State<'_, AppState>) -> Result<String, AppError> {
    with_col(&state, |col| col.custom_scheduling_script()).await
}

pub(crate) async fn custom_script_set_impl(
    state: &AppState,
    script: String,
) -> Result<OpOutput<()>, AppError> {
    with_col(state, move |col| col.set_custom_scheduling_script(&script)).await
}

/// Saves the custom scheduling script. (core step P14.02)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_custom_script_set(
    window: tauri::Window,
    state: State<'_, AppState>,
    script: String,
) -> Result<OpOutput<()>, AppError> {
    let out = custom_script_set_impl(&state, script).await?;
    broadcast(&window, &out);
    Ok(out)
}

pub(crate) async fn today_impl(state: &AppState) -> Result<u32, AppError> {
    with_col(state, |col| col.scheduler_today()).await
}

/// Today's day number. (CCR-8)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_today(state: State<'_, AppState>) -> Result<u32, AppError> {
    today_impl(&state).await
}

/// A new card's answer-button labels under a preset. (CCR-9)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_steps_preview(
    state: State<'_, AppState>,
    config: DeckConfigInner,
) -> Result<StepsPreview, AppError> {
    with_col(&state, move |col| col.steps_preview(&config)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{ProfileStore, store::tests::TempDir};
    use jade_core::AppErrorKind;
    use jade_core::scheduler::filtered::{CramKind, CustomStudyCram};
    use jade_core::time::{FixedClock, TimestampMillis};
    use std::sync::Arc;

    fn open_state(dir: &TempDir) -> AppState {
        let st = AppState::new(
            ProfileStore::new(dir.path()).unwrap(),
            Arc::new(FixedClock::new(TimestampMillis(1_700_000_000_000))),
        );
        st.open_on_launch().unwrap();
        st
    }

    fn block<T>(f: impl std::future::Future<Output = T>) -> T {
        tauri::async_runtime::block_on(f)
    }

    /// Adds a Basic note to the default deck and returns its first card id.
    fn first_card(st: &AppState) -> CardId {
        st.with_col_blocking(|col| {
            let nt = col
                .get_notetype_by_name("Basic")?
                .ok_or_else(|| AppError::not_found("no Basic notetype"))?;
            let mut note = col.new_note(nt.id)?;
            note.fields[0] = "front".into();
            let id = col.add_note(&mut note, DeckId::DEFAULT)?.output;
            col.card_ids_of_note(id)?
                .first()
                .copied()
                .ok_or_else(|| AppError::not_found("note has no card"))
        })
        .unwrap()
    }

    #[test]
    fn answering_group_without_a_collection_fails_not_found() {
        let dir = TempDir::new("sched-none");
        let st = AppState::new(
            ProfileStore::new(dir.path()).unwrap(),
            Arc::new(FixedClock::new(TimestampMillis(1_700_000_000_000))),
        );
        assert_eq!(
            block(states_impl(&st, CardId(1))).unwrap_err().kind,
            AppErrorKind::NotFound
        );
        assert_eq!(
            block(today_impl(&st)).unwrap_err().kind,
            AppErrorKind::NotFound
        );
    }

    #[test]
    fn today_and_script_round_trip_with_undo() {
        let dir = TempDir::new("sched-script");
        let st = open_state(&dir);
        assert!(block(today_impl(&st)).is_ok());
        let out = block(custom_script_set_impl(&st, "// hi".into())).unwrap();
        assert!(!out.changes.is_empty());
        let got = block(with_col(&st, |col| col.custom_scheduling_script())).unwrap();
        assert_eq!(got, "// hi");
        block(with_col(&st, |col| col.undo())).unwrap();
        let got = block(with_col(&st, |col| col.custom_scheduling_script())).unwrap();
        assert_eq!(got, "");
    }

    #[test]
    fn manual_ops_group_suspend_unsuspend_flag_on_a_real_card() {
        let dir = TempDir::new("sched-manual");
        let st = open_state(&dir);
        let id = first_card(&st);
        let out = block(bury_or_suspend_impl(
            &st,
            vec![id],
            BuryOrSuspendMode::Suspend,
        ))
        .unwrap();
        assert_eq!(out.output, 1);
        let out = block(unsuspend_impl(&st, vec![id])).unwrap();
        assert_eq!(out.output, 1);
        let bad = block(set_due_date_impl(&st, vec![id], "not a date".into()));
        assert_eq!(bad.unwrap_err().kind, AppErrorKind::InvalidInput);
    }

    #[test]
    fn states_and_answer_group_on_a_real_card() {
        let dir = TempDir::new("sched-answer");
        let st = open_state(&dir);
        let id = first_card(&st);
        let states = block(states_impl(&st, id)).unwrap();
        let answer = CardAnswer {
            card_id: id,
            current_state: states.current,
            new_state: states.good,
            rating: jade_core::scheduler::states::Rating::Good,
            answered_at: TimestampMillis(1_700_000_000_000),
            milliseconds_taken: 1500,
            custom_data: None,
        };
        let out = block(answer_card_impl(&st, answer)).unwrap();
        assert!(!out.changes.is_empty());
    }

    #[test]
    fn filtered_group_rejects_a_normal_deck_and_an_empty_build() {
        let dir = TempDir::new("sched-filtered");
        let st = open_state(&dir);
        // The default deck is a normal deck (Anki: "not a filtered deck").
        let err = block(filtered_empty_impl(&st, DeckId::DEFAULT)).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::InvalidInput);
        assert!(err.message.contains("not a filtered deck"), "{err:?}");
        // New-deck defaults, saved with no matching cards: the build fails and nothing is saved.
        let mut deck = block(with_col(&st, |col| {
            col.get_or_create_filtered_deck(DeckId(0))
        }))
        .unwrap();
        deck.name = "Cram".into();
        let err = block(filtered_save_impl(&st, deck)).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::InvalidInput);
    }

    /// What the options screen does, with real data: read the inputs, save, hand them back. The
    /// inputs travel as JSON text both ways, and a number that came back changed would
    /// reschedule every deck.
    #[test]
    fn fsrs_inputs_survive_the_trip_to_the_screen_and_back() {
        let dir = TempDir::new("sched-inputs");
        let st = open_state(&dir);
        let preset = block(with_col(&st, |col| {
            let mut config = col.config_for_deck(DeckId::DEFAULT)?;
            config.inner.desired_retention = 0.87;
            config.inner.fsrs_params_6 = jade_core::scheduler::fsrs::DEFAULT_PARAMS
                .iter()
                .map(|p| p * 1.001)
                .collect();
            config.inner.easy_days_percentages = vec![1.0, 0.3, 1.0, 1.0, 1.0, 0.7, 0.0];
            let id = config.id;
            col.update_deck_config(config)?;
            Ok(id)
        }))
        .unwrap();
        let sent = block(with_col(&st, |col| col.deck_fsrs_inputs())).unwrap();
        assert_eq!(sent.len(), 1);
        // JavaScript holds each number as a 64-bit float.
        let screen: serde_json::Value =
            serde_json::from_str(&serde_json::to_string(&sent).unwrap()).unwrap();
        assert_eq!(screen[0]["deckId"], 1);
        assert_eq!(screen[0]["desiredRetention"], 0.87);
        let before: Vec<DeckFsrsInputs> = serde_json::from_str(&screen.to_string()).unwrap();
        assert_eq!(before, sent);

        let jobs = JobRegistry::new();
        let run = |before: Vec<DeckFsrsInputs>| {
            block(run_job(
                &st,
                &jobs,
                11,
                |_| {},
                move |col, job| col.reschedule_changed_decks(&before, job),
            ))
            .unwrap()
        };
        let undo = block(with_col(&st, |col| Ok(col.undo_status()))).unwrap();
        assert!(run(before.clone()).changes.is_empty());
        assert_eq!(
            block(with_col(&st, |col| Ok(col.undo_status()))).unwrap(),
            undo,
            "nothing changed: no undo entry"
        );
        assert_eq!(preset, jade_core::ids::DeckConfigId::DEFAULT);
    }

    /// The seam Study crosses after Custom Study: `curDeck` (its heading and scope) and the
    /// current deck's queue, on a real collection.
    #[test]
    fn custom_study_hands_study_the_session_deck() {
        let dir = TempDir::new("sched-custom");
        let st = open_state(&dir);
        let id = first_card(&st);
        let other = block(with_col(&st, |col| {
            let other = col.add_deck("Other")?.output;
            col.set_current_deck(other)?;
            Ok(other)
        }))
        .unwrap();
        let cram = CustomStudyRequest::Cram(CustomStudyCram {
            kind: CramKind::New,
            card_limit: 100,
            tags_to_include: vec![],
            tags_to_exclude: vec![],
        });
        block(custom_study_impl(&st, DeckId::DEFAULT, cram)).unwrap();
        let (current, queued) = block(with_col(&st, |col| {
            let current = col.get_config_json("curDeck")?;
            let queued = col.get_queued_cards(10, false)?;
            Ok((current, queued))
        }))
        .unwrap();
        let current = current.and_then(|v| v.as_i64()).map(DeckId).unwrap();
        assert_ne!(current, other);
        let name = block(with_col(&st, move |col| col.get_deck(current)));
        assert_eq!(name.unwrap().unwrap().name, "Custom Study Session");
        assert_eq!(queued.cards.len(), 1);
        assert_eq!(queued.cards[0].card.id, id);
    }

    #[test]
    fn fsrs_job_group_registers_and_releases_job_ids() {
        let dir = TempDir::new("sched-fsrs");
        let st = open_state(&dir);
        let jobs = JobRegistry::new();
        let scope = FsrsScope::Search("deck:*".into());
        // Recompute on an empty scope succeeds and touches no cards.
        let out = block(fsrs_recompute_impl(&st, &jobs, 7, |_| {}, scope)).unwrap();
        assert_eq!(out.output, 0);
        assert!(!jobs.is_running(7), "job id released after completion");
        // Compute with no history returns the documented defaults (FSRS-6: 21 parameters).
        let request = FsrsTrainingRequest {
            preset_id: jade_core::ids::DeckConfigId::DEFAULT,
            search: String::new(),
            ignore_before: String::new(),
            relearn_steps: vec![10.0],
        };
        let computed = block(fsrs_compute_params_impl(
            &st,
            &jobs,
            8,
            |_| {},
            request.clone(),
        ))
        .unwrap();
        assert!(computed.not_enough_data);
        assert_eq!(computed.fsrs_items, 0);
        assert_eq!(computed.params.len(), 21);
        assert!(computed.params.iter().all(|p| p.is_finite()));
        // Evaluate with no history fails with the documented message.
        let err = block(fsrs_evaluate_impl(
            &st,
            &jobs,
            9,
            |_| {},
            request,
            computed.params,
        ))
        .unwrap_err();
        assert_eq!(err.kind, AppErrorKind::InvalidInput);
        assert!(err.message.contains("not enough reviews"), "{err:?}");
        assert!(!jobs.is_running(9));
    }
}
