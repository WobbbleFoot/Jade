//! `sync_*` commands. Owner: sync. Bodies are thin adapters over `jade-core`
//! (ARCHITECTURE §5) through the P09.02/P09.03 helpers. Signatures are contract
//! (`docs/contracts/ipc.md`); the injected `State`/`Window` parameters are not part of it.
//!
//! Sync is optional (A-P16.01): nothing here runs unless the user signs in. The session lives in
//! [`ShellAuthStore`]; tokens never reach the UI, a log line or an error message.

use std::sync::atomic::{AtomicU8, Ordering};

use jade_core::sync_client::reason::{self, reason_of, with_reason};
use jade_core::sync_client::{
    FullSyncDirection, FullSyncSummary, SyncAuth, SyncAuthStore, SyncIdentity, SyncOutcome,
    SyncStatus, account,
};
use jade_core::{AppError, Collection};
use tauri::{State, Window};
use tauri_specta::Event;

use crate::events::SyncStateEvent;
use crate::profile::{AppState, JobRegistry, with_col, with_col_job};
use crate::sync_auth::ShellAuthStore;

// Toolbar state (SYNC_PROTOCOL §6). Process-wide: the shell has one open profile at a time.
const IDLE: u8 = 0;
const SYNCING: u8 = 1;
const ERROR: u8 = 2;
const NEEDS_FULL_SYNC: u8 = 3;
static STATUS: AtomicU8 = AtomicU8::new(IDLE);

fn status_of(raw: u8) -> SyncStatus {
    match raw {
        SYNCING => SyncStatus::Syncing,
        ERROR => SyncStatus::Error,
        NEEDS_FULL_SYNC => SyncStatus::NeedsFullSync,
        _ => SyncStatus::Idle,
    }
}

fn set_status(window: &Window, raw: u8) {
    STATUS.store(raw, Ordering::SeqCst);
    let event = SyncStateEvent {
        status: status_of(raw),
    };
    if let Err(err) = event.emit(window) {
        eprintln!("sync_state emit failed: {err}");
    }
}

/// Status a finished sync leaves behind: a cancelled run is not an error.
fn status_after<T>(result: &Result<T, AppError>, success: impl Fn(&T) -> u8) -> u8 {
    match result {
        Ok(value) => success(value),
        Err(err) if reason_of(err) == Some(reason::CANCELLED) => IDLE,
        Err(_) => ERROR,
    }
}

fn not_signed_in() -> AppError {
    with_reason(
        AppError::sync_auth("not signed in to a sync server"),
        reason::AUTH_FAILED,
    )
}

/// The stored session, or a typed "not signed in" error.
fn require_auth(store: &dyn SyncAuthStore) -> Result<SyncAuth, AppError> {
    store
        .load()?
        .map(|stored| stored.auth)
        .ok_or_else(not_signed_in)
}

/// Runs a sync job: signed in, one job id, progress and cancel through the registry, toolbar
/// state events around it.
async fn run_sync<T, F>(
    window: &Window,
    state: &AppState,
    jobs: &JobRegistry,
    job_id: u32,
    success: impl Fn(&T) -> u8,
    f: F,
) -> Result<T, AppError>
where
    T: Send + 'static,
    F: FnOnce(&mut Collection, &SyncAuth, &jade_core::progress::JobContext) -> Result<T, AppError>
        + Send
        + 'static,
{
    // One profile's account never syncs another one's collection.
    let state = &state.pinned();
    let store = ShellAuthStore::for_open_profile(state)?;
    // Fail fast (and leave the toolbar alone) when signed out.
    let auth = require_auth(&store)?;
    set_status(window, SYNCING);
    let result = with_col_job(window, state, jobs, job_id, move |col, job| {
        f(col, &auth, job)
    })
    .await;
    set_status(window, status_after(&result, success));
    result
}

/// Logs in; tokens go to the OS keychain. (core step P13.06)
#[tauri::command]
#[specta::specta]
pub async fn sync_login(
    state: State<'_, AppState>,
    endpoint: String,
    username: String,
    password: String,
) -> Result<(), AppError> {
    let store = ShellAuthStore::for_open_profile(&state)?;
    state
        .run_blocking(move |_| account::sync_login(&store, &endpoint, &username, &password))
        .await
}

/// Forgets tokens. (core step P13.06)
#[tauri::command]
#[specta::specta]
pub async fn sync_logout(window: Window, state: State<'_, AppState>) -> Result<(), AppError> {
    let store = ShellAuthStore::for_open_profile(&state)?;
    state.run_blocking(move |_| store.clear()).await?;
    set_status(&window, IDLE);
    Ok(())
}

/// Toolbar status. (core step P13.06)
#[tauri::command]
#[specta::specta]
pub async fn sync_status(state: State<'_, AppState>) -> Result<SyncStatus, AppError> {
    let Ok(store) = ShellAuthStore::for_open_profile(&state) else {
        return Ok(SyncStatus::Idle);
    };
    let signed_in = state
        .run_blocking(move |_| store.load().map(|s| s.is_some()))
        .await?;
    Ok(if signed_in {
        status_of(STATUS.load(Ordering::SeqCst))
    } else {
        SyncStatus::Idle
    })
}

/// Incremental sync. (core step P13.06)
#[tauri::command]
#[specta::specta]
pub async fn sync_collection(
    window: Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    job_id: u32,
) -> Result<SyncOutcome, AppError> {
    run_sync(
        &window,
        &state,
        &jobs,
        job_id,
        |outcome| match outcome {
            SyncOutcome::FullSyncRequired(_) => NEEDS_FULL_SYNC,
            _ => IDLE,
        },
        |col, auth, job| col.sync_collection(auth, job),
    )
    .await
}

/// One-way full sync after user choice. (core step P13.06)
#[tauri::command]
#[specta::specta]
pub async fn sync_full(
    window: Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    direction: FullSyncDirection,
    job_id: u32,
) -> Result<(), AppError> {
    run_sync(
        &window,
        &state,
        &jobs,
        job_id,
        |()| IDLE,
        move |col, auth, job| col.full_sync(auth, direction, job),
    )
    .await
}

/// Media sync. (core step P13.06)
#[tauri::command]
#[specta::specta]
pub async fn sync_media(
    window: Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    job_id: u32,
) -> Result<(), AppError> {
    run_sync(
        &window,
        &state,
        &jobs,
        job_id,
        |()| IDLE,
        |col, auth, job| col.sync_media(auth, job),
    )
    .await
}

/// Creates an account on the user-entered server and signs in (CCR-27, SYNC-API).
#[tauri::command]
#[specta::specta]
pub async fn sync_register(
    state: State<'_, AppState>,
    server_url: String,
    username: String,
    password: String,
) -> Result<(), AppError> {
    let store = ShellAuthStore::for_open_profile(&state)?;
    state
        .run_blocking(move |_| account::sync_register(&store, &server_url, &username, &password))
        .await
}

/// Who is signed in (server and username only, never a secret); `None` when signed out.
#[tauri::command]
#[specta::specta]
pub async fn sync_whoami(state: State<'_, AppState>) -> Result<Option<SyncIdentity>, AppError> {
    let Ok(store) = ShellAuthStore::for_open_profile(&state) else {
        return Ok(None);
    };
    state
        .run_blocking(move |_| account::sync_whoami(&store))
        .await
}

/// Local versus server counts for the full-sync dialog.
#[tauri::command]
#[specta::specta]
pub async fn sync_full_sync_summary(
    state: State<'_, AppState>,
) -> Result<FullSyncSummary, AppError> {
    let state = state.pinned();
    let store = ShellAuthStore::for_open_profile(&state)?;
    let auth = require_auth(&store)?;
    with_col(&state, move |col| col.full_sync_summary(&auth)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cancelled_is_idle_other_errors_are_error() {
        let cancelled: Result<(), AppError> =
            Err(with_reason(AppError::interrupted(), reason::CANCELLED));
        assert_eq!(status_after(&cancelled, |()| NEEDS_FULL_SYNC), IDLE);
        let failed: Result<(), AppError> = Err(AppError::io("boom"));
        assert_eq!(status_after(&failed, |()| IDLE), ERROR);
        assert_eq!(status_after(&Ok(()), |()| NEEDS_FULL_SYNC), NEEDS_FULL_SYNC);
    }

    #[test]
    fn signed_out_is_a_typed_auth_error() {
        struct Empty;
        impl SyncAuthStore for Empty {
            fn load(&self) -> Result<Option<jade_core::sync_client::StoredSyncAuth>, AppError> {
                Ok(None)
            }
            fn save(&self, _: &jade_core::sync_client::StoredSyncAuth) -> Result<(), AppError> {
                Ok(())
            }
            fn clear(&self) -> Result<(), AppError> {
                Ok(())
            }
        }
        let err = require_auth(&Empty).unwrap_err();
        assert_eq!(reason_of(&err), Some(reason::AUTH_FAILED));
    }
}
