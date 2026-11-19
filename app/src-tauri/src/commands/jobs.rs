//! `jobs_*` commands. Owner: platform. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;

/// Requests cooperative cancellation of a running job. (core step P09.03)
#[tauri::command]
#[specta::specta]
pub async fn jobs_cancel(job_id: u32) -> Result<(), AppError> {
    athena_core::stub!("P09.03", job_id)
}
