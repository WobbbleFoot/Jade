//! `profiles_*` commands. Owner: platform. Thin adapters over [`crate::profile::AppState`]
//! (P09.01); the managed state parameter is invisible to the TS bindings.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use jade_core::AppError;
use tauri::State;

use crate::profile::AppState;

/// A profile on disk.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProfileInfo {
    /// Profile name (folder name).
    pub name: String,
    /// Last opened, seconds since the epoch.
    pub last_opened: Option<i64>,
}

/// Why a profile's collection can't be opened (`details.reason` of the error).
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum OpenFailure {
    /// The collection file or the whole folder is gone, or the file is empty.
    Missing,
    /// It is there and can't be read as a collection.
    Damaged,
    /// Another process or program is using it.
    InUse,
    /// A newer version of the app wrote it.
    Newer,
    /// The disk or the folder can't be used now.
    Unreadable,
}

impl OpenFailure {
    /// The reason an open error carries. `None`: there is no such profile.
    pub(crate) fn of(err: &AppError) -> Option<Self> {
        let reason = err.details.as_ref()?.get("reason")?;
        // A reason without a name here is the disk's: damage is always called that.
        reason
            .is_string()
            .then(|| serde_json::from_value(reason.clone()).unwrap_or(Self::Unreadable))
    }

    /// Whether putting a backup in its place helps. Otherwise the collection may be fine.
    pub(crate) fn needs_a_backup(self) -> bool {
        matches!(self, Self::Missing | Self::Damaged)
    }
}

/// The profile that could not be opened, while no other one is open.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct OpenProblem {
    /// Profile name.
    pub profile: String,
    pub reason: OpenFailure,
    /// What to point the file manager at: the collection file, or what is left of its folder.
    pub folder: String,
    /// Its backups, newest first. Null if the backups folder can't be read.
    pub backups: Option<Vec<jade_core::backup::BackupInfo>>,
}

/// What a failed automatic backup needs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum BackupCause {
    /// Something in the collection can't be read: Check Database.
    Data,
    /// The disk is full, or the folder can't be written to.
    Disk,
}

impl BackupCause {
    pub(crate) fn of(err: &AppError) -> Self {
        let detail = |key| err.details.as_ref()?.get(key)?.as_str();
        let disk = err.kind == jade_core::AppErrorKind::Io
            || matches!(detail("cause"), Some("diskFull" | "notWritable"))
            || detail("reason") == Some("unreadable");
        if disk { Self::Disk } else { Self::Data }
    }
}

/// Automatic backups of the open profile fail.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BackupTrouble {
    /// Profile name.
    pub profile: String,
    pub cause: BackupCause,
}

/// What keeps the user from their collection (DAMAGED-WAY-OUT, CCR-COLLECTION-HEALTH). Sent as the
/// `collection_health` event whenever a command may have changed it.
#[derive(
    Debug,
    Clone,
    PartialEq,
    Eq,
    serde::Serialize,
    serde::Deserialize,
    specta::Type,
    tauri_specta::Event,
)]
#[serde(rename_all = "camelCase")]
#[tauri_specta(event_name = "collection_health")]
pub struct CollectionHealth {
    /// Null while a profile is open.
    pub open_problem: Option<OpenProblem>,
    /// The profile the user last tried to switch to, if it could not be opened and another one stayed
    /// open. It can be restored like the one of `open_problem`.
    pub switch_problem: Option<OpenProblem>,
    /// Null while automatic backups work, and before the first one was tried.
    pub backup_trouble: Option<BackupTrouble>,
}

/// Whether a collection is open, and if not, why. (CCR-COLLECTION-HEALTH)
#[tauri::command]
#[specta::specta]
pub async fn profiles_health(state: State<'_, AppState>) -> Result<CollectionHealth, AppError> {
    state.run_blocking(|s| s.health()).await
}

/// Sends the current health to every window.
pub(crate) async fn announce_health<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    state: &AppState,
) {
    use tauri_specta::Event;
    let sent = match state.run_blocking(|s| s.health()).await {
        Ok(health) => health.emit(app).map_err(|err| err.to_string()),
        Err(err) => Err(err.message),
    };
    if let Err(err) = sent {
        eprintln!("collection_health emit failed: {err}");
    }
}

/// All profiles, last used first. (core step P09.01)
#[tauri::command]
#[specta::specta]
pub async fn profiles_list(state: State<'_, AppState>) -> Result<Vec<ProfileInfo>, AppError> {
    state.run_blocking(|s| s.list()).await
}

/// Name of the open profile. (core step P09.01)
#[tauri::command]
#[specta::specta]
pub async fn profiles_current(state: State<'_, AppState>) -> Result<Option<String>, AppError> {
    state.current()
}

/// Closes the current collection (with backup) and opens this profile. (core step P09.01)
#[tauri::command]
#[specta::specta]
pub async fn profiles_open(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    name: String,
) -> Result<(), AppError> {
    let switched = state.run_blocking(move |s| open_and_report(s, &name)).await;
    let opened = switched.as_ref().ok().cloned().flatten();
    announce(&app, &state, opened).await;
    switched.map(|_| ())
}

/// Tells every window what a switch or a restore came to. `opened`: the profile whose collection
/// took the place of the one the windows show.
///
/// That comes first: until a window hears it, it goes on sending edits, and they go into the new
/// collection. The health has to wait for whatever holds the collection by now.
pub(crate) async fn announce<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    state: &AppState,
    opened: Option<String>,
) {
    let another = opened.is_some();
    if let Some(profile) = opened {
        announce_switched(app, profile);
    }
    announce_health(app, state).await;
    if another {
        // Background job: nothing waits for it. Last, because it can hold the collection for long.
        super::config::resume_pending_fsrs_on_open(app);
    }
}

/// Each window drops its cached queries (CCR-15), and the decks that windows were opened for are
/// forgotten.
fn announce_switched<R: tauri::Runtime>(app: &tauri::AppHandle<R>, profile: String) {
    use tauri_specta::Event;
    crate::shell::windows::forget_targets(app);
    if let Err(err) = (crate::events::ProfileSwitchedEvent { profile }).emit(app) {
        eprintln!("profile_switched emit failed: {err}");
    }
}

/// Opens `name`; returns it if this actually changed the open profile (re-opening the current
/// one is a no-op and must not wipe every window's cache).
fn open_and_report(state: &AppState, name: &str) -> Result<Option<String>, AppError> {
    let before = state.current()?;
    state.open(name)?;
    Ok((before.as_deref() != Some(name)).then(|| name.to_owned()))
}

/// Creates an empty profile. (core step P09.01)
#[tauri::command]
#[specta::specta]
pub async fn profiles_create(state: State<'_, AppState>, name: String) -> Result<(), AppError> {
    state.run_blocking(move |s| s.create(&name)).await
}

/// Renames a profile. (core step P09.01)
#[tauri::command]
#[specta::specta]
pub async fn profiles_rename(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    old_name: String,
    new_name: String,
) -> Result<(), AppError> {
    let renamed = state
        .run_blocking(move |s| s.rename(&old_name, &new_name))
        .await;
    // The open profile is closed and opened again for it.
    announce_health(&app, &state).await;
    renamed
}

/// Deletes a profile and its data (UI confirms first). (core step P09.01)
#[tauri::command]
#[specta::specta]
pub async fn profiles_remove(state: State<'_, AppState>, name: String) -> Result<(), AppError> {
    state.run_blocking(move |s| s.remove(&name)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{ProfileStore, store::tests::TempDir};
    use jade_core::time::{FixedClock, TimestampMillis};
    use std::sync::Arc;

    #[test]
    fn switch_is_reported_only_when_the_profile_changes() {
        let dir = TempDir::new("profiles-switch");
        let st = AppState::new(
            ProfileStore::new(dir.path()).unwrap(),
            Arc::new(FixedClock::new(TimestampMillis(1_700_000_000_000))),
        );
        let first = st.open_on_launch().unwrap();
        st.create("Second").unwrap();
        assert_eq!(open_and_report(&st, &first).unwrap(), None, "already open");
        assert_eq!(
            open_and_report(&st, "Second").unwrap().as_deref(),
            Some("Second")
        );
        assert!(open_and_report(&st, "Missing").is_err());
        assert_eq!(st.current().unwrap().as_deref(), Some("Second"));
    }

    /// What a window sends until it is told goes into the new collection. A long search there must
    /// not keep it from being told.
    #[test]
    fn a_switch_is_told_while_another_command_holds_the_collection() {
        use std::sync::mpsc;
        use std::time::Duration;
        use tauri::{Listener, Manager};

        let dir = TempDir::new("profiles-told");
        let st = AppState::new(
            ProfileStore::new(dir.path()).unwrap(),
            Arc::new(FixedClock::new(TimestampMillis(1_700_000_000_000))),
        );
        st.open_on_launch().unwrap();
        st.create("Second").unwrap();
        let app = tauri::test::mock_builder()
            .build(crate::app_context())
            .unwrap();
        tauri_specta::Builder::<tauri::test::MockRuntime>::new()
            .events(crate::events::all())
            .mount_events(&app);
        app.manage(st.clone());
        app.manage(crate::profile::JobRegistry::new());
        let (tell, told) = mpsc::channel();
        for event in ["profile_switched", "collection_health"] {
            let tell = tell.clone();
            app.listen_any(event, move |_| {
                let _ = tell.send(event);
            });
        }

        let opened = open_and_report(&st, "Second").unwrap();
        let (holding, held) = mpsc::channel();
        let (release, released) = mpsc::channel::<()>();
        let search = {
            let st = st.clone();
            std::thread::spawn(move || {
                st.with_col_blocking(|_| {
                    holding.send(()).unwrap();
                    released.recv().unwrap();
                    Ok(())
                })
            })
        };
        held.recv().unwrap();
        let announcing = {
            let app = app.handle().clone();
            let told = async move { announce(&app, &st, opened).await };
            std::thread::spawn(move || tauri::async_runtime::block_on(told))
        };
        let first = told.recv_timeout(Duration::from_secs(5));
        release.send(()).unwrap();
        search.join().unwrap().unwrap();
        announcing.join().unwrap();
        assert_eq!(first, Ok("profile_switched"));
        assert_eq!(
            told.recv_timeout(Duration::from_secs(5)),
            Ok("collection_health")
        );
    }
}
