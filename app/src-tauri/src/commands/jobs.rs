//! `jobs_*` commands. Owner: platform. Thin adapters over [`crate::profile::JobRegistry`]
//! (P09.03); the managed state parameter is invisible to the TS bindings.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;
use tauri::State;

use crate::profile::JobRegistry;

/// Requests cooperative cancellation of a running job. (core step P09.03)
/// Unknown or already finished ids are a no-op; the job's own command then fails with
/// `Interrupted` (or completes, if it was already past its last cancellation check).
#[tauri::command]
#[specta::specta]
pub async fn jobs_cancel(jobs: State<'_, JobRegistry>, job_id: u32) -> Result<(), AppError> {
    jobs.cancel(job_id).map(|_| ())
}
