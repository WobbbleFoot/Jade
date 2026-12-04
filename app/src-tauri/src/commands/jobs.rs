//! `jobs_*` commands. Owner: platform. Thin adapters over [`crate::profile::JobRegistry`]
//! (P09.03, JOBID-CROSS-WINDOW); the managed `window` and state parameters are invisible to the
//! TS bindings. Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use jade_core::AppError;
use tauri::State;

use crate::profile::JobRegistry;

/// Issues a job id for the calling window, unique for the life of the process. Pass it to the
/// job command; only this window can then cancel the job, provided it also starts it (the starting window is checked from JOBID-STRICT on). (JOBID-CROSS-WINDOW)
#[tauri::command]
#[specta::specta]
pub async fn jobs_new_id(
    window: tauri::Window,
    jobs: State<'_, JobRegistry>,
) -> Result<u32, AppError> {
    jobs.new_id(window.label())
}

/// Requests cooperative cancellation of a running job. (core step P09.03)
/// Unknown or already finished ids, and jobs started by another window, are a no-op; the job's
/// own command then fails with `Interrupted` (or completes, if it was already past its last
/// cancellation check).
// An issued id not yet started is cancelled on arrival: its command fails with `Interrupted`
// before any work (JOB-CANCEL-EARLY). A `//` note so bindings.ts stays unchanged.
#[tauri::command]
#[specta::specta]
pub async fn jobs_cancel(
    window: tauri::Window,
    jobs: State<'_, JobRegistry>,
    job_id: u32,
) -> Result<(), AppError> {
    jobs.cancel_from(window.label(), job_id).map(|_| ())
}
