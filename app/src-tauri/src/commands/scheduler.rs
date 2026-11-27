//! `scheduler_*` commands. Owner: scheduler. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;

/// Answers a card. (core step P03.07)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_answer_card(
    answer: athena_core::scheduler::answering::CardAnswer,
) -> Result<athena_core::ops::OpOutput<athena_core::scheduler::answering::AnswerResult>, AppError> {
    athena_core::stub!("P03.07", answer)
}

/// Current state and outcomes. (core step P03.06)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_states(
    card_id: athena_core::ids::CardId,
) -> Result<athena_core::scheduler::states::SchedulingStates, AppError> {
    athena_core::stub!("P03.06", card_id)
}

/// Bury or suspend cards. (core step P03.08)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_bury_or_suspend(
    card_ids: Vec<athena_core::ids::CardId>,
    mode: athena_core::scheduler::manual::BuryOrSuspendMode,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P03.08", card_ids, mode)
}

/// Bury notes. (core step P03.08)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_bury_notes(
    note_ids: Vec<athena_core::ids::NoteId>,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P03.08", note_ids)
}

/// Unsuspend cards. (core step P03.08)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_unsuspend(
    card_ids: Vec<athena_core::ids::CardId>,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P03.08", card_ids)
}

/// Unbury a deck. (core step P03.08)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_unbury_deck(
    deck_id: athena_core::ids::DeckId,
    mode: athena_core::scheduler::manual::UnburyDeckMode,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P03.08", deck_id, mode)
}

/// Set due date (`0`, `1-7`, `5!`). (core step P03.08)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_set_due_date(
    card_ids: Vec<athena_core::ids::CardId>,
    days: String,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P03.08", card_ids, days)
}

/// Reset to new. (core step P03.08)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_forget(
    card_ids: Vec<athena_core::ids::CardId>,
    options: athena_core::scheduler::manual::ForgetOptions,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P03.08", card_ids, options)
}

/// Reposition new cards. (core step P03.08)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_reposition(
    card_ids: Vec<athena_core::ids::CardId>,
    options: athena_core::scheduler::manual::RepositionOptions,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P03.08", card_ids, options)
}

/// Set flag. (core step P03.08)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_set_flag(
    card_ids: Vec<athena_core::ids::CardId>,
    flag: athena_core::cards::Flag,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P03.08", card_ids, flag)
}

/// Filtered deck settings (0 = defaults for new). (core step P12.01)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_filtered_get(
    deck_id: athena_core::ids::DeckId,
) -> Result<athena_core::scheduler::filtered::FilteredDeckForUpdate, AppError> {
    athena_core::stub!("P12.01", deck_id)
}

/// Saves and builds a filtered deck. (core step P12.01)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_filtered_save(
    deck: athena_core::scheduler::filtered::FilteredDeckForUpdate,
) -> Result<athena_core::ops::OpOutput<athena_core::ids::DeckId>, AppError> {
    athena_core::stub!("P12.01", deck)
}

/// Rebuilds a filtered deck. (core step P12.01)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_filtered_rebuild(
    deck_id: athena_core::ids::DeckId,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P12.01", deck_id)
}

/// Empties a filtered deck. (core step P12.01)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_filtered_empty(
    deck_id: athena_core::ids::DeckId,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    athena_core::stub!("P12.01", deck_id)
}

/// Custom Study sheet defaults. (core step P12.01)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_custom_study_defaults(
    deck_id: athena_core::ids::DeckId,
) -> Result<athena_core::scheduler::filtered::CustomStudyDefaults, AppError> {
    athena_core::stub!("P12.01", deck_id)
}

/// Applies Custom Study. (core step P12.01)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_custom_study(
    deck_id: athena_core::ids::DeckId,
    request: athena_core::scheduler::filtered::CustomStudyRequest,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    athena_core::stub!("P12.01", deck_id, request)
}

/// Optimise FSRS parameters (not saved). (core step P04.03)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_fsrs_compute_params(
    scope: athena_core::scheduler::fsrs::FsrsScope,
    ignore_before: Option<String>,
    job_id: u32,
) -> Result<athena_core::scheduler::fsrs::ComputeParamsResponse, AppError> {
    athena_core::stub!("P04.03", scope, ignore_before, job_id)
}

/// Evaluate parameters. (core step P04.03)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_fsrs_evaluate(
    scope: athena_core::scheduler::fsrs::FsrsScope,
    params: Vec<f32>,
    job_id: u32,
) -> Result<athena_core::scheduler::fsrs::FsrsEvaluation, AppError> {
    athena_core::stub!("P04.03", scope, params, job_id)
}

/// Recompute memory states. (core step P04.02)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_fsrs_recompute(
    scope: athena_core::scheduler::fsrs::FsrsScope,
    job_id: u32,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P04.02", scope, job_id)
}

/// Reschedule after a parameter change. (core step P04.04)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_fsrs_reschedule(
    preset_id: athena_core::ids::DeckConfigId,
    job_id: u32,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    athena_core::stub!("P04.04", preset_id, job_id)
}

/// Workload simulation. (core step P04.04)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_fsrs_simulate(
    request: athena_core::scheduler::fsrs::SimulateWorkloadRequest,
    job_id: u32,
) -> Result<Vec<athena_core::scheduler::fsrs::WorkloadPoint>, AppError> {
    athena_core::stub!("P04.04", request, job_id)
}

/// Custom scheduling script. (core step P14.02)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_custom_script_get() -> Result<String, AppError> {
    athena_core::stub!("P14.02")
}

/// Saves the custom scheduling script. (core step P14.02)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_custom_script_set(
    script: String,
) -> Result<athena_core::ops::OpOutput<()>, AppError> {
    athena_core::stub!("P14.02", script)
}

/// Today's day number. (CCR-8)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_today() -> Result<u32, AppError> {
    athena_core::stub!("CCR-8")
}

/// A new card's answer-button labels under a preset. (CCR-9)
#[tauri::command]
#[specta::specta]
pub async fn scheduler_steps_preview(
    config: athena_core::deckconfig::DeckConfigInner,
) -> Result<athena_core::scheduler::preview::StepsPreview, AppError> {
    athena_core::stub!("CCR-9", config)
}
