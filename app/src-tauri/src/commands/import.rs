//! `import_*` commands. Owner: interop-parity. Bodies are thin adapters over `jade-core`
//! (ARCHITECTURE §5) through the P09.02/P09.03 helpers. The managed-state parameters are
//! invisible to the TS bindings. Signatures are contract (`docs/contracts/ipc.md`); changing
//! one is a CCR.

use std::path::{Path, PathBuf};
use std::time::Duration;

use jade_core::import_export::{CsvMetadata, ImportAnkiPackageOptions, ImportLog, RestoredPackage};
use jade_core::progress::{JobContext, Progress};
use jade_core::{AppError, AppErrorKind, Collection, OpOutput};
use tauri::{Manager, State};
use tauri_specta::Event;

use crate::events::ProgressEvent;
use crate::profile::jobs::{emit_progress, job_context};
use crate::profile::ops::op_changes_event;
use crate::profile::state::REPLACED_NOT_OPENED;
use crate::profile::store::{PINNED_PREFIX, PINNING_PREFIX, unpin};
use crate::profile::{AppState, JobRegistry, with_col};

/// Media folder name inside a profile folder (see `profile::store` layout).
const MEDIA_FOLDER: &str = "collection.media";

/// Detects package version. (core step P08.01)
#[tauri::command]
#[specta::specta]
pub async fn import_inspect_package(
    path: String,
) -> Result<jade_core::import_export::PackageVersion, AppError> {
    // No collection needed; file I/O runs off the async runtime (ADR-0007).
    tauri::async_runtime::spawn_blocking(move || {
        jade_core::Collection::inspect_package(std::path::Path::new(&path))
    })
    .await
    .map_err(|err| AppError::internal(format!("inspect task failed: {err}")))?
}

/// The phase a job that backs up first starts with, a key of the import sheet's `PROGRESS` map
/// (app/src/features/import/strings.ts) and of Check Database's `PHASES` (features/maintenance).
pub(super) const BACKUP_LABEL: &str = "progress.backup";
/// How long to wait before asking again while another backup into the folder is running.
const BACKUP_BUSY_RETRY: Duration = Duration::from_millis(50);

/// Runs `run` as job `job_id` after a forced backup of the open profile, whose path it is given.
/// `check` comes first, so a job that can't start makes no backup. If the backup fails
/// (`details.reason = "backupFailed"`) or the job is cancelled during it, `run` never starts.
///
/// The collection is held from the backup's snapshot until `run` is done, so nothing can come
/// between them: no edit the backup lacks, no restore or profile switch, no quit. Only while
/// another backup into the folder is running is it let go, before anything has started.
pub(super) async fn after_backup<T: Send + 'static>(
    state: &AppState,
    jobs: &JobRegistry,
    job_id: u32,
    send: impl Fn(&Progress) + Send + Sync + 'static,
    check: impl FnOnce() -> Result<(), AppError> + Send + 'static,
    run: impl FnOnce(&mut Collection, &JobContext, &Path) -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    let mut run = Some(run);
    in_one_hold(state, jobs, job_id, send, check, move |col, folder, job| {
        job.report(BACKUP_LABEL, 0, None);
        let Some(backup) = forced_backup(col, folder, job)? else {
            return Ok(None);
        };
        job.check_cancelled()?;
        let run = run
            .take()
            .ok_or_else(|| AppError::internal("the job has already run"))?;
        run(col, job, &backup).map(Some)
    })
    .await
}

/// Runs `attempt` as job `job_id` in one hold of the open profile's collection, with its backup
/// folder. `attempt` returns `None` when another backup into the folder is running, before it has
/// changed anything: the collection is let go for a moment and `attempt` is called again.
pub(super) async fn in_one_hold<T: Send + 'static>(
    state: &AppState,
    jobs: &JobRegistry,
    job_id: u32,
    send: impl Fn(&Progress) + Send + Sync + 'static,
    check: impl FnOnce() -> Result<(), AppError> + Send + 'static,
    mut attempt: impl FnMut(&mut Collection, &Path, &JobContext) -> Result<Option<T>, AppError>
    + Send
    + 'static,
) -> Result<T, AppError> {
    let guard = jobs.start(job_id)?;
    let job = job_context(&guard, send);
    state
        .run_blocking(move |s| {
            let _guard = guard; // unregisters when the job ends, even on error
            let profile = s
                .current()?
                .ok_or_else(|| AppError::not_found("no profile is open"))?;
            check()?;
            loop {
                let done = s.with_profile_blocking(|open, folder, col| {
                    if open != profile {
                        return Err(AppError::conflict(
                            "another profile was opened before the job started",
                        ));
                    }
                    attempt(col, folder, &job)
                })?;
                if let Some(done) = done {
                    return Ok(done);
                }
                std::thread::sleep(BACKUP_BUSY_RETRY);
            }
        })
        .await
}

/// A forced backup of `col`; `None` while another backup into `folder` is running (its snapshot
/// is older than this job). The build reads the snapshot, never `col`, and checks for a cancel.
pub(super) fn forced_backup(
    col: &mut Collection,
    folder: &Path,
    job: &JobContext,
) -> Result<Option<PathBuf>, AppError> {
    job.check_cancelled()?;
    let made = match col.start_backup(folder, true) {
        Ok(Some(backup)) => backup.run(job).map(Some),
        Ok(None) => return Ok(None),
        // No snapshot can be taken now: back up from the live collection, as a restore does.
        Err(err) if err.kind == AppErrorKind::Conflict => col.maybe_backup(folder, true),
        Err(err) => Err(err),
    };
    made.map_err(|err| match job.check_cancelled() {
        Err(cancelled) => cancelled,
        Ok(()) => backup_failed(err),
    })
}

/// Marks `err` as a failed backup, so the sheet doesn't blame the file being imported.
fn backup_failed(err: AppError) -> AppError {
    err.with_details(serde_json::json!({ "reason": "backupFailed" }))
}

/// Reports `backup` in the import's log: the backup the import sheet promises.
fn with_backup(mut out: OpOutput<ImportLog>, backup: &Path) -> OpOutput<ImportLog> {
    out.output.backup_path = Some(backup.to_string_lossy().into_owned());
    out
}

async fn apkg_after_backup(
    state: &AppState,
    jobs: &JobRegistry,
    job_id: u32,
    send: impl Fn(&Progress) + Send + Sync + 'static,
    path: PathBuf,
    options: ImportAnkiPackageOptions,
) -> Result<OpOutput<ImportLog>, AppError> {
    let package = path.clone();
    after_backup(
        state,
        jobs,
        job_id,
        send,
        move || Collection::inspect_package(&package).map(|_| ()),
        move |col, job, backup| Ok(with_backup(col.import_apkg(&path, options, job)?, backup)),
    )
    .await
}

async fn csv_after_backup(
    state: &AppState,
    jobs: &JobRegistry,
    job_id: u32,
    send: impl Fn(&Progress) + Send + Sync + 'static,
    path: PathBuf,
    metadata: CsvMetadata,
) -> Result<OpOutput<ImportLog>, AppError> {
    after_backup(
        state,
        jobs,
        job_id,
        send,
        || Ok(()), // the sheet has just read the file for its preview
        move |col, job, backup| Ok(with_backup(col.import_csv(&path, metadata, job)?, backup)),
    )
    .await
}

/// Tells the windows what a finished job changed (as `mutate_job` does).
pub(super) fn announce<T>(window: &tauri::Window, out: &OpOutput<T>) {
    if let Some(event) = op_changes_event(out, window.label())
        && let Err(err) = event.emit(window)
    {
        eprintln!("op_changes emit failed: {err}");
    }
}

/// Imports an .apkg. (core step P08.03)
// The safety backup comes first (`after_backup`); progress and cancel go through `job_id`.
#[tauri::command]
#[specta::specta]
pub async fn import_apkg(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    path: String,
    options: jade_core::import_export::ImportAnkiPackageOptions,
    job_id: u32,
) -> Result<jade_core::ops::OpOutput<jade_core::import_export::ImportLog>, AppError> {
    let send = emit_progress::<tauri::Wry, _>(&window, job_id);
    let out = apkg_after_backup(&state, &jobs, job_id, send, path.into(), options).await?;
    announce(&window, &out);
    Ok(out)
}

/// CSV header, preview and proposed mapping. (core step P08.06)
#[tauri::command]
#[specta::specta]
pub async fn import_csv_metadata(
    state: State<'_, AppState>,
    path: String,
    delimiter: Option<jade_core::import_export::CsvDelimiter>,
    notetype_id: Option<jade_core::ids::NotetypeId>,
    columns: Option<jade_core::import_export::CsvRoleColumns>,
) -> Result<jade_core::import_export::CsvMetadata, AppError> {
    with_col(&state, move |col| {
        col.get_csv_metadata(std::path::Path::new(&path), delimiter, notetype_id, columns)
    })
    .await
}

/// Imports a CSV. (core step P08.06)
#[tauri::command]
#[specta::specta]
pub async fn import_csv(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    path: String,
    metadata: jade_core::import_export::CsvMetadata,
    job_id: u32,
) -> Result<jade_core::ops::OpOutput<jade_core::import_export::ImportLog>, AppError> {
    let send = emit_progress::<tauri::Wry, _>(&window, job_id);
    let out = csv_after_backup(&state, &jobs, job_id, send, path.into(), metadata).await?;
    announce(&window, &out);
    Ok(out)
}

/// What a restore did (CCR-COLPKG-RESULT).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RestoreResult {
    /// Media files restored.
    pub media_files: u32,
    /// The copy kept of the old collection file when no normal backup of it could be made.
    pub raw_copy_path: Option<String>,
    /// Values corrected while reading the package, as in `ImportLog`.
    pub fixed_values: u32,
    /// Add-on data dropped for its size, as in `ImportLog`.
    pub dropped_other: u32,
}

/// Replaces the collection of `profile`: the open one, or the one that could not be opened when
/// none is. It is the profile the user was asked about; any other is refused. (core step P08.05)
// Order: validate the package, then `AppState::replace_collection` (safety copy, close, restore,
// reopen). Core builds the new collection beside the old one and swaps it in only when complete,
// so a failure or cancel leaves the old collection untouched.
#[tauri::command]
#[specta::specta]
pub async fn import_colpkg(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    path: String,
    profile: String,
    job_id: u32,
) -> Result<RestoreResult, AppError> {
    let guard = jobs.start(job_id)?;
    let app = window.app_handle().clone();
    let job = crate::profile::jobs::job_context(&guard, move |p| {
        let event = ProgressEvent {
            job_id,
            progress: p.clone(),
        };
        if let Err(err) = event.emit(&window) {
            eprintln!("progress emit failed: {err}");
        }
    });
    let name = profile.clone();
    let (restored, stale) = state
        .run_blocking(move |s| {
            let _guard = guard; // unregisters when the job ends
            restore_and_tell(s, &name, std::path::Path::new(&path), &job)
        })
        .await?;
    super::profiles::announce_health(&app, &state).await;
    // Every window drops its cached queries (CCR-15).
    if stale {
        super::profiles::announce_switched(&app, profile);
        // The one that is open now may carry a pending FSRS recompute (FSRS-RESUME-ON-OPEN).
        super::config::resume_pending_fsrs_on_open(&app);
    }
    restored
}

/// [`restore_colpkg`], and whether the windows show a collection that is gone: another profile is
/// open now, or none, or another collection is in the place of the one that was open, from the
/// backup or from another program.
fn restore_and_tell(
    state: &AppState,
    profile: &str,
    colpkg: &Path,
    job: &JobContext,
) -> Result<(Result<RestoreResult, AppError>, bool), AppError> {
    let shown = state.current()?;
    let restored = restore_colpkg(state, profile, colpkg, job);
    let another = shown.as_deref() == Some(profile) && is_another_file(&restored);
    let stale = another || state.current()? != shown;
    Ok((restored, stale))
}

fn is_another_file<T>(restored: &Result<T, AppError>) -> bool {
    let Err(err) = restored else { return true };
    let reason = err
        .details
        .as_ref()
        .and_then(|details| details.get("reason"));
    let reason = reason.and_then(|reason| reason.as_str());
    matches!(reason, Some(REPLACED_NOT_OPENED | "changedMeanwhile"))
}

fn restore_colpkg(
    state: &AppState,
    profile: &str,
    colpkg: &Path,
    job: &JobContext,
) -> Result<RestoreResult, AppError> {
    // Before anything waits for a running backup, which may thin this file away when it is done.
    let source = Pinned::new(colpkg);
    // Reject a bad package before touching anything.
    Collection::inspect_package(source.path())?;
    // A-FIX-IMPORT-1: the restore may only replace the collection once the safety copy made from
    // here on is verified. Files are stamped with the system's time, whatever clock core has.
    let not_before = {
        use jade_core::time::Clock;
        jade_core::time::SystemClock.now_secs()
    };
    let mut done = RestoredPackage::default();
    let replaced = state.replace_collection(profile, |file, safety| {
        done = jade_core::import_export::import_colpkg(
            source.path(),
            file,
            &file.with_file_name(MEDIA_FOLDER),
            safety,
            not_before,
            job,
        )?;
        Ok(())
    });
    let ((), raw_copy) = replaced.map_err(|err| tell_repairs(err, done))?;
    Ok(RestoreResult {
        media_files: done.media_files,
        raw_copy_path: raw_copy.map(|path| path.to_string_lossy().into_owned()),
        fixed_values: done.fixed_values,
        dropped_other: done.dropped_other,
    })
}

/// When the new collection is in place but doesn't open, the answer is an error. Its details then
/// have the counts of [`RestoreResult`].
fn tell_repairs(mut err: AppError, done: RestoredPackage) -> AppError {
    if let Some(details) = err.details.as_mut()
        && details["reason"] == REPLACED_NOT_OPENED
    {
        details["fixedValues"] = done.fixed_values.into();
        details["droppedOther"] = done.dropped_other.into();
    }
    err
}

/// The file the user picked, safe from thinning while a restore needs it: a backup gets a second,
/// hidden name. If its own name is gone afterwards, it gets that back.
struct Pinned {
    picked: PathBuf,
    second: Option<PathBuf>,
}

impl Pinned {
    fn new(picked: &Path) -> Self {
        Self {
            picked: picked.to_path_buf(),
            second: pin(picked),
        }
    }

    fn path(&self) -> &Path {
        let second = self.second.as_deref();
        // Opening the profile meanwhile may have tidied it away; the picked file was there then.
        second.filter(|path| path.exists()).unwrap_or(&self.picked)
    }
}

impl Drop for Pinned {
    fn drop(&mut self) {
        if let Some(second) = &self.second {
            unpin(second, &self.picked);
        }
    }
}

/// `None` for a file that is no backup of ours (nothing deletes it), or if it can't be done.
fn pin(picked: &Path) -> Option<PathBuf> {
    let listed = jade_core::backup::list_backups(picked.parent()?).ok()?;
    if !listed.iter().any(|b| Path::new(&b.path) == picked) {
        return None;
    }
    let name = picked.file_name()?.to_string_lossy();
    let second = picked.with_file_name(format!("{PINNED_PREFIX}{name}"));
    let _ = std::fs::remove_file(&second);
    // Not every file system has hard links.
    std::fs::hard_link(picked, &second)
        .or_else(|_| {
            let half = picked.with_file_name(format!("{PINNING_PREFIX}{name}"));
            copy_whole(picked, &half, &second)
        })
        .ok()?;
    Some(second)
}

/// Copies `from` to `to` by way of `half`: `to` only ever is a whole copy, and `half` is gone
/// afterwards.
fn copy_whole(from: &Path, half: &Path, to: &Path) -> std::io::Result<()> {
    // Left by a run that was killed. Of a link this removes the link, not what it points to.
    let _ = std::fs::remove_file(half);
    let copy = || {
        let mut source = std::fs::File::open(from)?;
        // `create_new`: never writes through a link somebody put there meanwhile.
        let mut file = std::fs::File::create_new(half)?;
        std::io::copy(&mut source, &mut file)?;
        file.sync_all()
    };
    let copied = copy().and_then(|()| std::fs::rename(half, to));
    if copied.is_err() {
        let _ = std::fs::remove_file(half);
    }
    copied
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::profiles::OpenFailure;
    use crate::profile::{ProfileStore, store::COLLECTION_FILE, store::tests::TempDir};
    use jade_core::backup::list_backups;
    use jade_core::import_export::{ExportAnkiPackageOptions, ExportScope};
    use jade_core::search::SearchOrder;
    use jade_core::time::{FixedClock, TimestampMillis, TimestampSecs};
    use std::sync::{Arc, Mutex};

    const JOB: u32 = 7;

    fn open_state(dir: &TempDir) -> AppState {
        let clock = Arc::new(FixedClock::new(TimestampMillis(1_700_000_000_000)));
        let st = AppState::new(ProfileStore::new(dir.path()).unwrap(), clock);
        st.open_on_launch().unwrap();
        st
    }

    fn csv(dir: &TempDir, name: &str, text: &str) -> PathBuf {
        let path = dir.path().join(name);
        std::fs::write(&path, text).unwrap();
        path
    }

    /// Adds notes without going through the commands.
    fn seed(st: &AppState, path: &Path) {
        st.with_col_blocking(|col| {
            let meta = col.get_csv_metadata(path, None, None, None)?;
            col.import_csv(path, meta, &JobContext::none())
        })
        .unwrap();
    }

    fn notes(st: &AppState) -> usize {
        st.with_col_blocking(|col| Ok(col.search_notes("", SearchOrder::None)?.len()))
            .unwrap()
    }

    fn backups(st: &AppState) -> Vec<PathBuf> {
        st.with_profile_blocking(|_, folder, _| jade_core::backup::list_backups(folder))
            .unwrap()
            .into_iter()
            .map(|b| b.path.into())
            .collect()
    }

    /// Notes in a backup, by restoring it to a new place.
    fn notes_in(dir: &TempDir, backup: &Path) -> usize {
        let target = dir.path().join("restored");
        std::fs::create_dir_all(&target).unwrap();
        let file = target.join(COLLECTION_FILE);
        jade_core::import_export::import_colpkg(
            backup,
            &file,
            &target.join(MEDIA_FOLDER),
            backup,
            TimestampSecs(0),
            &JobContext::none(),
        )
        .unwrap();
        let clock = Arc::new(FixedClock::new(TimestampMillis(1_700_000_000_000)));
        let mut col = Collection::open(file, clock).unwrap();
        col.search_notes("", SearchOrder::None).unwrap().len()
    }

    fn import_csv_file(
        st: &AppState,
        jobs: &JobRegistry,
        path: &Path,
        send: impl Fn(&Progress) + Send + Sync + 'static,
    ) -> Result<OpOutput<ImportLog>, AppError> {
        let meta = st.with_col_blocking(|col| col.get_csv_metadata(path, None, None, None))?;
        tauri::async_runtime::block_on(csv_after_backup(st, jobs, JOB, send, path.into(), meta))
    }

    #[test]
    fn an_apkg_import_backs_up_the_collection_first_and_names_that_backup() {
        let dir = TempDir::new("import-backup-apkg");
        let st = open_state(&dir);
        // The package holds one note; the collection then gets two others.
        let package = dir.path().join("deck.apkg");
        seed(&st, &csv(&dir, "a.txt", "shared\tback\n"));
        st.with_col_blocking(|col| {
            let options = ExportAnkiPackageOptions {
                scope: ExportScope::WholeCollection,
                with_scheduling: true,
                with_deck_configs: true,
                with_media: false,
                legacy: false,
            };
            col.export_apkg(&package, options, &JobContext::none())?;
            let all = col.search_notes("", SearchOrder::None)?;
            col.remove_notes(&all)
        })
        .unwrap();
        seed(&st, &csv(&dir, "b.txt", "one\t1\ntwo\t2\n"));
        // An older backup, which must not be taken for this import's.
        let older = st
            .with_profile_blocking(|_, folder, col| col.maybe_backup(folder, true))
            .unwrap()
            .unwrap();

        let labels = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&labels);
        let out = tauri::async_runtime::block_on(apkg_after_backup(
            &st,
            &JobRegistry::new(),
            JOB,
            move |p| sink.lock().unwrap().push(p.label.clone()),
            package,
            ImportAnkiPackageOptions::default(),
        ))
        .unwrap();

        assert_eq!((out.output.new.len(), notes(&st)), (1, 3));
        let backup = PathBuf::from(out.output.backup_path.expect("the backup is reported"));
        assert_ne!(backup, older);
        assert_eq!(backups(&st), [backup.clone(), older], "newest first");
        assert_eq!(notes_in(&dir, &backup), 2, "taken before the import");
        assert_eq!(labels.lock().unwrap()[0], BACKUP_LABEL);
    }

    #[test]
    fn a_csv_import_into_an_empty_collection_is_backed_up_too() {
        let dir = TempDir::new("import-backup-csv");
        let st = open_state(&dir);
        let file = csv(&dir, "a.txt", "one\t1\ntwo\t2\n");
        let out = import_csv_file(&st, &JobRegistry::new(), &file, |_| {}).unwrap();
        assert_eq!(notes(&st), 2);
        let backup = PathBuf::from(out.output.backup_path.expect("the backup is reported"));
        assert_eq!(notes_in(&dir, &backup), 0);
    }

    #[test]
    fn a_failed_backup_stops_the_import() {
        let dir = TempDir::new("import-backup-fails");
        let st = open_state(&dir);
        let file = csv(&dir, "a.txt", "one\t1\n");
        let folder = st
            .with_profile_blocking(|_, folder, _| Ok(folder.to_path_buf()))
            .unwrap();
        let package = dir.path().join("all.colpkg");
        st.with_col_blocking(|col| col.export_colpkg(&package, false, false, &JobContext::none()))
            .unwrap();
        // A file where the backup folder belongs.
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::write(&folder, "x").unwrap();
        let err = import_csv_file(&st, &JobRegistry::new(), &file, |_| {}).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::Io, "{}", err.message);
        let reason = Some(serde_json::json!({ "reason": "backupFailed" }));
        assert_eq!(err.details, reason, "not the file's fault");
        assert_eq!(notes(&st), 0);
        let err = restore(&st, &package).unwrap_err();
        // No raw copy either. The import sheet has the same words for both reasons.
        assert_eq!(err.details.expect("details")["reason"], "noCopy");
    }

    #[test]
    fn a_package_that_cannot_be_read_makes_no_backup() {
        let dir = TempDir::new("import-backup-broken");
        let st = open_state(&dir);
        let err = tauri::async_runtime::block_on(apkg_after_backup(
            &st,
            &JobRegistry::new(),
            JOB,
            |_| {},
            csv(&dir, "broken.apkg", "not a zip"),
            ImportAnkiPackageOptions::default(),
        ))
        .unwrap_err();
        assert_eq!(err.kind, AppErrorKind::ImportFailed);
        assert!(backups(&st).is_empty());
    }

    #[test]
    fn a_cancel_during_the_backup_imports_nothing() {
        let dir = TempDir::new("import-backup-cancel");
        let st = open_state(&dir);
        let file = csv(&dir, "a.txt", "one\t1\n");
        let jobs = JobRegistry::new();
        let cancel = jobs.clone();
        let send = move |p: &Progress| {
            if p.label == BACKUP_LABEL {
                cancel.cancel(JOB).unwrap();
            }
        };
        let err = import_csv_file(&st, &jobs, &file, send).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::Interrupted);
        assert_eq!(notes(&st), 0);
        assert!(backups(&st).is_empty());
        assert!(!jobs.is_running(JOB));
    }

    /// The thread `during_backup` starts, once it has.
    type Started = Arc<Mutex<Option<std::thread::JoinHandle<()>>>>;

    /// A progress sink that starts `act` on another thread when the backup begins, and waits
    /// until it is asking for the collection. The handle joins it.
    fn during_backup(
        act: impl FnOnce() + Send + 'static,
    ) -> (impl Fn(&Progress) + Send + Sync + 'static, Started) {
        let act = Mutex::new(Some(act));
        let handle = Arc::new(Mutex::new(None));
        let started = Arc::clone(&handle);
        let send = move |p: &Progress| {
            if p.label == BACKUP_LABEL
                && let Some(act) = act.lock().unwrap().take()
            {
                *started.lock().unwrap() = Some(std::thread::spawn(act));
                std::thread::sleep(2 * BACKUP_BUSY_RETRY);
            }
        };
        (send, handle)
    }

    fn join(handle: &Started) {
        let started = handle.lock().unwrap().take();
        started.expect("started during the backup").join().unwrap();
    }

    #[test]
    fn quitting_during_the_backup_waits_for_the_import() {
        let dir = TempDir::new("import-backup-quit");
        let st = open_state(&dir);
        let file = csv(&dir, "a.txt", "one\t1\n");
        let quit = st.clone();
        let (send, handle) = during_backup(move || quit.close().unwrap());
        import_csv_file(&st, &JobRegistry::new(), &file, send).unwrap();
        join(&handle);
        assert_eq!(st.current().unwrap(), None);
        st.open_on_launch().unwrap();
        assert_eq!(notes(&st), 1);
    }

    #[test]
    fn a_restore_during_the_backup_waits_for_the_import() {
        let dir = TempDir::new("import-backup-restore");
        let st = open_state(&dir);
        // The collection to restore has no notes; the open one gets two.
        let empty = st
            .with_profile_blocking(|_, folder, col| col.maybe_backup(folder, true))
            .unwrap()
            .unwrap();
        seed(&st, &csv(&dir, "a.txt", "one\t1\ntwo\t2\n"));
        let file = csv(&dir, "b.txt", "three\t3\n");
        let restorer = st.clone();
        let (send, handle) = during_backup(move || {
            restore(&restorer, &empty).unwrap();
        });
        let out = import_csv_file(&st, &JobRegistry::new(), &file, send).unwrap();
        join(&handle);
        assert_eq!(notes(&st), 0, "the import went into the old collection");
        // The restore's own safety backup has the import.
        let safety = backups(&st).remove(0);
        assert_ne!(
            Some(safety.to_string_lossy().into()),
            out.output.backup_path
        );
        assert_eq!(notes_in(&dir, &safety), 3);
    }

    #[test]
    fn an_edit_during_the_backup_is_not_overwritten() {
        let dir = TempDir::new("import-backup-edit");
        let st = open_state(&dir);
        seed(&st, &csv(&dir, "a.txt", "one\told\n"));
        let file = csv(&dir, "b.txt", "one\tfrom the file\n");
        let editor = st.clone();
        let (send, handle) = during_backup(move || {
            editor
                .with_col_blocking(|col| {
                    let id = col.search_notes("", SearchOrder::None)?[0];
                    let mut note = col.get_note(id)?.expect("the note");
                    note.fields[1] = "edited".into();
                    col.update_note(&mut note)
                })
                .unwrap();
        });
        import_csv_file(&st, &JobRegistry::new(), &file, send).unwrap();
        join(&handle);
        let back = st
            .with_col_blocking(|col| {
                let id = col.search_notes("", SearchOrder::None)?[0];
                Ok(col.get_note(id)?.expect("the note").fields[1].clone())
            })
            .unwrap();
        assert_eq!(back, "edited");
    }

    #[test]
    fn a_profile_opened_while_waiting_for_a_backup_is_not_imported_into() {
        let dir = TempDir::new("import-backup-switch");
        let st = open_state(&dir);
        st.create("Other").unwrap();
        let file = csv(&dir, "a.txt", "one\t1\n");
        let periodic = st
            .with_profile_blocking(|_, folder, col| col.start_backup(folder, true))
            .unwrap()
            .unwrap();
        let switcher = st.clone();
        // Closing the first profile waits for its running backup, holding the collection.
        let (send, handle) = during_backup(move || switcher.open("Other").unwrap());
        let import = {
            let st = st.clone();
            std::thread::spawn(move || import_csv_file(&st, &JobRegistry::new(), &file, send))
        };
        std::thread::sleep(6 * BACKUP_BUSY_RETRY);
        periodic.run(&JobContext::none()).unwrap();
        let err = import.join().unwrap().unwrap_err();
        join(&handle);
        assert_eq!(err.kind, AppErrorKind::Conflict);
        assert_eq!(st.current().unwrap().as_deref(), Some("Other"));
        assert_eq!(notes(&st), 0);
    }

    #[test]
    fn an_import_waits_for_a_running_backup_without_holding_the_collection() {
        let dir = TempDir::new("import-backup-busy");
        let st = open_state(&dir);
        let file = csv(&dir, "a.txt", "one\t1\n");
        // The periodic backup: started, not yet built.
        let periodic = st
            .with_profile_blocking(|_, folder, col| col.start_backup(folder, true))
            .unwrap()
            .unwrap();
        let (waiting_tx, waiting_rx) = std::sync::mpsc::channel();
        let waiting_tx = Mutex::new(waiting_tx);
        let import = {
            let st = st.clone();
            std::thread::spawn(move || {
                import_csv_file(&st, &JobRegistry::new(), &file, move |p| {
                    if p.label == BACKUP_LABEL {
                        let _ = waiting_tx.lock().unwrap().send(());
                    }
                })
            })
        };
        waiting_rx.recv().unwrap();
        std::thread::sleep(3 * BACKUP_BUSY_RETRY);
        assert_eq!(notes(&st), 0, "usable, and nothing imported yet");
        assert!(!import.is_finished());
        let periodic = periodic.run(&JobContext::none()).unwrap();
        let out = import.join().unwrap().unwrap();
        let backup = PathBuf::from(out.output.backup_path.expect("the backup is reported"));
        assert_ne!(backup, periodic);
        assert_eq!(backups(&st).len(), 2);
        assert_eq!(notes(&st), 1);
    }

    /// Restores into the profile the user is in.
    fn restore(st: &AppState, colpkg: &Path) -> Result<RestoreResult, AppError> {
        // Every test here has the one profile.
        restore_colpkg(
            st,
            crate::profile::DEFAULT_PROFILE,
            colpkg,
            &JobContext::none(),
        )
    }

    /// Another process reads the collection as it is now, and for as long as the test runs: no
    /// checkpoint of a newer state can finish. Adds "Deck 0" and on.
    fn hold_an_old_state(dir: &TempDir, st: &AppState) {
        let file = st.current_dir().unwrap().join(COLLECTION_FILE);
        // Never ends; the test's process does.
        std::thread::spawn(move || {
            let clock = Arc::new(FixedClock::new(TimestampMillis(1_700_000_000_000)));
            let other = Collection::open(file, clock).unwrap();
            other.inspect_query(
                "WITH RECURSIVE n(i) AS (SELECT ver FROM col UNION ALL SELECT i + 1 FROM n)
                 SELECT count(*) FROM n",
                None,
            )
        });
        let scratch = dir.path().join("scratch");
        let pinned = (0..200).any(|i| {
            std::thread::sleep(std::time::Duration::from_millis(50));
            st.with_col_blocking(|col| {
                col.add_deck(&format!("Deck {i}"))?;
                Ok(col.start_backup(&scratch, true).is_err())
            })
            .unwrap()
        });
        assert!(pinned, "the reader never started");
    }

    // Another process reading the collection (a long `jade-cli sql`) stops the final checkpoint.
    #[test]
    fn a_restore_that_cannot_close_the_collection_leaves_it_open() {
        let dir = TempDir::new("restore-busy");
        let st = open_state(&dir);
        let package = st
            .with_profile_blocking(|_, folder, col| col.maybe_backup(folder, true))
            .unwrap()
            .unwrap();
        hold_an_old_state(&dir, &st);

        let err = restore(&st, &package).unwrap_err();
        // Neither file is to blame.
        assert_eq!(err.details.unwrap()["reason"], "inUse");
        assert_eq!(
            st.current().unwrap().as_deref(),
            Some(crate::profile::DEFAULT_PROFILE)
        );
        let kept = st.with_col_blocking(|col| Ok(col.get_deck_by_name("Deck 0")?.is_some()));
        assert!(kept.unwrap());
    }

    /// Everything beside the collection file that is part of the collection, by its ending.
    fn collection_files(db: &Path) -> Vec<(&'static str, Vec<u8>)> {
        ["", "-wal", "-journal"]
            .into_iter()
            .filter_map(|end| {
                let bytes = std::fs::read(format!("{}{end}", db.display())).ok()?;
                (end.is_empty() || !bytes.is_empty()).then_some((end, bytes))
            })
            .collect()
    }

    /// A closed profile with two notes, and a backup of it made before a third.
    fn used_profile(tag: &str) -> (TempDir, PathBuf) {
        let dir = TempDir::new(tag);
        let st = open_state(&dir);
        seed(&st, &csv(&dir, "a.txt", "one\t1\ntwo\t2\n"));
        let backup = st
            .with_profile_blocking(|_, folder, col| col.maybe_backup(folder, true))
            .unwrap()
            .unwrap();
        seed(&st, &csv(&dir, "b.txt", "three\tthe third answer\n"));
        st.close().unwrap();
        (dir, backup)
    }

    fn launch(dir: &TempDir) -> AppState {
        let clock = Arc::new(FixedClock::new(TimestampMillis(1_700_000_000_000)));
        AppState::new(ProfileStore::new(dir.path()).unwrap(), clock)
    }

    fn collection_file(dir: &TempDir) -> PathBuf {
        let profiles = dir.path().join("profiles");
        profiles
            .join(crate::profile::DEFAULT_PROFILE)
            .join(COLLECTION_FILE)
    }

    // DAMAGED-WAY-OUT B: a profile that doesn't open is restored too, and its file is kept.
    #[test]
    fn a_profile_that_did_not_open_is_restored_and_its_file_is_kept() {
        type Damage = (&'static str, fn(&Path));
        /// Fills the page that holds `text` with `byte` from its offset `from` on.
        fn overwrite_page(db: &Path, text: &[u8], from: usize, len: usize, byte: u8) {
            let mut bytes = std::fs::read(db).unwrap();
            let at = bytes.windows(text.len()).position(|w| w == text).unwrap();
            let start = at / 4096 * 4096 + from;
            bytes[start..start + len].fill(byte);
            std::fs::write(db, bytes).unwrap();
        }
        /// The five empty JSON columns of the `col` row, one after the other.
        const COL_ROW: &[u8] = b"{}{}{}{}{}";
        let cases: [Damage; 9] = [
            ("schema page", |db| {
                overwrite_page(db, b"SQLite format 3", 100, 3996, 0xA5);
            }),
            ("col page", |db| overwrite_page(db, COL_ROW, 0, 4096, 0xA5)),
            // The page's count of rows.
            ("lost col row", |db| overwrite_page(db, COL_ROW, 3, 2, 0)),
            ("missing", |db| std::fs::remove_file(db).unwrap()),
            ("0 bytes", |db| std::fs::write(db, "").unwrap()),
            ("0 bytes with a -wal", |db| {
                std::fs::write(db, "").unwrap();
                std::fs::write(db.with_file_name("collection.db-wal"), "rows").unwrap();
            }),
            ("zeroed header", |db| {
                let mut bytes = std::fs::read(db).unwrap();
                bytes[..100].fill(0);
                std::fs::write(db, bytes).unwrap();
            }),
            ("truncated", |db| {
                let bytes = std::fs::read(db).unwrap();
                std::fs::write(db, &bytes[..bytes.len() / 2]).unwrap();
            }),
            ("text file", |db| {
                std::fs::write(db, "Not a database.").unwrap()
            }),
        ];
        for (name, damage) in cases {
            let (dir, backup) = used_profile("restore-damaged");
            let db = collection_file(&dir);
            damage(&db);
            let before = collection_files(&db);
            let st = launch(&dir);
            st.open_on_launch().expect_err(name);

            let out = restore(&st, &backup).expect(name);
            assert_eq!(notes(&st), 2, "{name}");
            let copy = out.raw_copy_path.map(PathBuf::from);
            assert_eq!(copy.is_none(), before.is_empty(), "{name}");
            if let Some(copy) = copy {
                assert_eq!(collection_files(&copy), before, "{name}");
                assert!(!backups(&st).contains(&copy), "{name}: listed as a backup");
            }
            // It is the profile of the next launch, and no longer the one to blame.
            st.close().unwrap();
            launch(&dir).open_on_launch().expect(name);
        }
    }

    /// As [`used_profile`], and a crash left its newest deck only in the `-wal`.
    fn crashed_profile(tag: &str) -> (TempDir, PathBuf) {
        let (dir, backup) = used_profile(tag);
        let db = collection_file(&dir);
        let wal = db.with_file_name("collection.db-wal");
        let st = open_state(&dir);
        st.with_col_blocking(|col| col.add_deck("Newest").map(|_| ()))
            .unwrap();
        let (main, rows) = (std::fs::read(&db).unwrap(), std::fs::read(&wal).unwrap());
        st.close().unwrap();
        std::fs::write(&db, main).unwrap();
        std::fs::write(&wal, rows).unwrap();
        (dir, backup)
    }

    /// The files as core's `replace_file` has them just before the new collection gets its name.
    /// The power fails there.
    fn cut_off_a_restore(db: &Path) {
        let new = db.with_file_name(".athena-import-0123456789abcdef.restore.anki2");
        let aside = format!("{}.old-wal", new.display());
        std::fs::rename(db.with_file_name("collection.db-wal"), aside).unwrap();
        std::fs::write(new, "The new collection.").unwrap();
    }

    #[test]
    fn a_restore_cut_off_by_a_crash_costs_no_rows() {
        let (dir, _) = crashed_profile("restore-cut-off");
        cut_off_a_restore(&collection_file(&dir));
        let st = launch(&dir);
        st.open_on_launch().unwrap();
        let newest = st.with_col_blocking(|col| Ok(col.get_deck_by_name("Newest")?.is_some()));
        assert!(newest.unwrap(), "the rows moved aside are gone");
    }

    // Nothing opens the file between the lock and the copy of it.
    #[test]
    fn a_restore_after_one_that_was_cut_off_copies_its_rows_too() {
        let (dir, backup) = crashed_profile("restore-cut-off-twice");
        let db = collection_file(&dir);
        std::fs::write(&db, &std::fs::read(&db).unwrap()[..4096]).unwrap();
        let before = collection_files(&db);
        let st = launch(&dir);
        st.open_on_launch().unwrap_err();
        cut_off_a_restore(&db);
        let out = restore(&st, &backup).unwrap();
        let copy = PathBuf::from(out.raw_copy_path.expect("a copy"));
        assert!(collection_files(&copy) == before, "without its -wal");
    }

    // The main file is cut short as well.
    #[test]
    fn rows_that_were_only_in_the_wal_are_in_the_copy() {
        let (dir, backup) = crashed_profile("restore-wal-rows");
        let db = collection_file(&dir);
        let main = std::fs::read(&db).unwrap();
        std::fs::write(&db, &main[..4096]).unwrap();
        let before = collection_files(&db);

        let st = launch(&dir);
        st.open_on_launch().unwrap_err();
        let out = restore(&st, &backup).unwrap();
        assert_eq!(notes(&st), 2);
        let copy = PathBuf::from(out.raw_copy_path.expect("a copy"));
        assert_eq!(collection_files(&copy), before);
        // With the rest of the main file the row is there: it can be got back by hand.
        std::fs::write(&copy, &main).unwrap();
        let clock = Arc::new(FixedClock::new(TimestampMillis(1_700_000_000_000)));
        let kept = Collection::open(&copy, clock).unwrap();
        assert!(kept.get_deck_by_name("Newest").unwrap().is_some());
    }

    // The backup fails before it touches the collection. Nothing may be written into a file that
    // may be damaged, least of all its own `-wal`.
    #[test]
    fn closing_for_a_copy_writes_nothing_into_the_collection() {
        let dir = TempDir::new("restore-untouched");
        let st = open_state(&dir);
        let package = dir.path().join("picked.colpkg");
        st.with_col_blocking(|col| col.export_colpkg(&package, false, false, &JobContext::none()))
            .unwrap();
        let db = collection_file(&dir);
        // A file where the backup folder belongs: no copy either, so the restore ends right there.
        let folder = db.with_file_name("backups");
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::write(&folder, "in the way").unwrap();
        let wal = db.with_file_name("collection.db-wal");

        let began = std::time::Instant::now();
        st.with_col_blocking(|col| col.add_deck("Newest").map(|_| ()))
            .unwrap();
        let (main, rows) = (std::fs::read(&db).unwrap(), std::fs::read(&wal).unwrap());
        let err = restore(&st, &package).unwrap_err();
        assert_eq!(err.details.unwrap()["reason"], "noCopy");
        assert!(std::fs::read(&wal).unwrap() == rows, "the -wal changed");
        // The background checkpointer may write to an open collection that was quiet for 2 s.
        let main_now = std::fs::read(&db).unwrap();
        if began.elapsed() < Duration::from_millis(1500) {
            assert!(main_now == main, "the main file changed");
        }
    }

    // Neither a normal backup nor a checkpoint can be made, and a copy of the file still can.
    #[test]
    fn a_reader_elsewhere_does_not_stop_the_raw_copy() {
        let (dir, backup) = used_profile("restore-reader");
        let st = open_with_a_broken_page(&dir);
        hold_an_old_state(&dir, &st);
        let out = restore(&st, &backup);
        let copies = std::fs::read_dir(backup.parent().unwrap()).unwrap();
        let copies = copies.filter(|entry| {
            let name = entry.as_ref().unwrap().file_name();
            name.to_string_lossy().starts_with("unrepaired-")
        });
        assert!(copies.count() > 0);
        if cfg!(windows) {
            // No file is replaced there while another program has it open.
            out.unwrap_err();
        } else {
            assert!(out.unwrap().raw_copy_path.is_some());
            assert_eq!(notes(&st), 2);
        }
    }

    #[test]
    fn a_collection_that_was_replaced_and_does_not_open_says_so() {
        let (dir, _) = used_profile("restore-not-opened");
        let db = collection_file(&dir);
        std::fs::write(&db, "Not a database.").unwrap();
        let st = launch(&dir);
        st.open_on_launch().unwrap_err();
        let err = st
            .replace_collection(crate::profile::DEFAULT_PROFILE, |file, _| {
                std::fs::write(file, "Not one either.").unwrap();
                Ok(())
            })
            .unwrap_err();
        let done = RestoredPackage {
            media_files: 0,
            fixed_values: 3,
            dropped_other: 1,
        };
        let details = tell_repairs(err, done).details.unwrap();
        assert_eq!(details["reason"], "replacedNotOpened");
        assert_eq!(details["fixedValues"], 3);
        assert_eq!(details["droppedOther"], 1);
        // Nothing was replaced: nothing was corrected either.
        let refused = AppError::io("x").with_details(serde_json::json!({ "reason": "noCopy" }));
        let refused = tell_repairs(refused, done).details.unwrap();
        assert_eq!(refused, serde_json::json!({ "reason": "noCopy" }));
        let copy = PathBuf::from(details["rawCopyPath"].as_str().unwrap());
        assert_eq!(std::fs::read(copy).unwrap(), b"Not a database.");
        assert_eq!(st.current().unwrap(), None);
        assert!(is_another_file(&Err::<(), _>(
            AppError::internal("").with_details(details)
        )));
        assert!(!is_another_file(&Err::<(), _>(AppError::interrupted())));
    }

    // An open collection goes on working from memory for a while after its file was damaged. A
    // restore closes it, and a restore that is cancelled then can't open it again.
    #[test]
    fn a_stopped_restore_that_leaves_nothing_open_is_told() {
        let (dir, backup) = used_profile("restore-stopped-damaged");
        let st = open_state(&dir);
        std::fs::write(collection_file(&dir), "Not a database.").unwrap();
        let token = jade_core::progress::CancellationToken::new();
        token.cancel();
        let profile = crate::profile::DEFAULT_PROFILE;
        let (restored, stale) =
            restore_and_tell(&st, profile, &backup, &JobContext::new(token, |_| ())).unwrap();
        assert_eq!(restored.unwrap_err().kind, AppErrorKind::Interrupted);
        assert_eq!(st.current().unwrap(), None);
        assert!(stale, "the windows go on showing a closed profile");
        assert!(st.health().unwrap().open_problem.is_some());

        // One that opens instead is.
        let (dir, backup) = used_profile("restore-opens-again");
        let db = collection_file(&dir);
        let good = std::fs::read(&db).unwrap();
        std::fs::remove_file(&db).unwrap();
        let st = launch(&dir);
        st.open_on_launch().unwrap_err();
        std::fs::write(&db, good).unwrap();
        let (_, stale) = restore_and_tell(&st, profile, &backup, &JobContext::none()).unwrap();
        assert!(stale);
        assert_eq!(notes(&st), 3, "a healthy collection was replaced");

        // One that stays open is not announced.
        let (dir, backup) = used_profile("restore-stopped");
        let st = open_state(&dir);
        let token = jade_core::progress::CancellationToken::new();
        token.cancel();
        let (_, stale) =
            restore_and_tell(&st, profile, &backup, &JobContext::new(token, |_| ())).unwrap();
        assert!(!stale && st.current().unwrap().is_some());
    }

    // A sync tool delivers the real file while "Restoring…" is on the screen.
    #[test]
    fn a_file_that_arrives_during_the_restore_is_opened_and_kept() {
        let (dir, backup) = used_profile("restore-arrives");
        let db = collection_file(&dir);
        let good = std::fs::read(&db).unwrap();
        std::fs::remove_file(&db).unwrap();
        let st = launch(&dir);
        st.open_on_launch().unwrap_err();
        let arrives = move |_: &jade_core::progress::Progress| {
            std::fs::write(&db, &good).unwrap();
        };
        let job = JobContext::new(jade_core::progress::CancellationToken::new(), arrives);
        let profile = crate::profile::DEFAULT_PROFILE;
        let (restored, stale) = restore_and_tell(&st, profile, &backup, &job).unwrap();
        assert_eq!(notes(&st), 3, "the file that arrived was replaced");
        let err = restored.unwrap_err();
        assert_eq!(err.details.unwrap()["reason"], "changedMeanwhile");
        assert!(stale);
    }

    // The same while the profile is open: the name stays, the collection is another one.
    #[test]
    fn a_file_that_arrives_over_an_open_collection_is_told() {
        let (dir, backup) = used_profile("restore-arrives-open");
        let db = collection_file(&dir);
        let other = std::fs::read(&db).unwrap();
        let st = open_state(&dir);
        seed(&st, &csv(&dir, "c.txt", "four\t4\n"));
        let arrives = move |_: &jade_core::progress::Progress| {
            std::fs::write(&db, &other).unwrap();
        };
        let job = JobContext::new(jade_core::progress::CancellationToken::new(), arrives);
        let profile = crate::profile::DEFAULT_PROFILE;
        let (restored, stale) = restore_and_tell(&st, profile, &backup, &job).unwrap();
        let err = restored.unwrap_err();
        assert_eq!(err.details.unwrap()["reason"], "changedMeanwhile");
        assert_eq!(notes(&st), 3);
        assert!(stale, "the windows go on showing the old collection");
    }

    // Core could not put the old `-wal` back: opened now, the collection would lack its rows.
    #[test]
    fn a_collection_without_its_rows_is_not_opened() {
        let (dir, _) = crashed_profile("restore-not-put-back");
        let db = collection_file(&dir);
        let main = std::fs::read(&db).unwrap();
        std::fs::write(&db, "Not a database.").unwrap();
        let st = launch(&dir);
        st.open_on_launch().unwrap_err();
        let profile = crate::profile::DEFAULT_PROFILE;
        let err = st
            .replace_collection(profile, |file, _| {
                std::fs::write(file, main).unwrap();
                cut_off_a_restore(file);
                let reason = serde_json::json!({ "reason": "notPutBack" });
                Err::<(), _>(AppError::io("in use").with_details(reason))
            })
            .unwrap_err();
        assert_eq!(st.current().unwrap(), None, "opened without its rows");
        let details = err.details.unwrap();
        assert_eq!(details["reason"], "notPutBack");
        assert!(Path::new(details["rawCopyPath"].as_str().unwrap()).exists());
        // Try Again on the recovery screen.
        let problem = st.health().unwrap().open_problem.unwrap();
        assert_eq!(problem.reason, OpenFailure::Unreadable);
        st.open(profile).unwrap();
        let newest = st.with_col_blocking(|col| Ok(col.get_deck_by_name("Newest")?.is_some()));
        assert!(newest.unwrap());
    }

    #[test]
    fn a_copy_that_stands_in_for_a_hard_link_is_whole_or_not_there() {
        let dir = TempDir::new("pin-copy");
        let path = |name: &str| dir.path().join(name);
        std::fs::write(path("backup"), "all of it").unwrap();
        copy_whole(&path("backup"), &path("half"), &path("second")).unwrap();
        assert_eq!(std::fs::read(path("second")).unwrap(), b"all of it");
        assert!(!path("half").exists());
        // A link with the temporary's name is not written through.
        #[cfg(unix)]
        {
            std::fs::write(path("elsewhere"), "mine").unwrap();
            std::os::unix::fs::symlink(path("elsewhere"), path("half")).unwrap();
            copy_whole(&path("backup"), &path("half"), &path("second")).unwrap();
            assert_eq!(std::fs::read(path("elsewhere")).unwrap(), b"mine");
            assert!(path("second").symlink_metadata().unwrap().is_file());
        }
        // A folder is in the way of the last step.
        std::fs::create_dir(path("blocked")).unwrap();
        copy_whole(&path("backup"), &path("half"), &path("blocked")).unwrap_err();
        assert!(!path("half").exists());
    }

    /// Opens, but a page with notes can't be read.
    fn open_with_a_broken_page(dir: &TempDir) -> AppState {
        let db = collection_file(dir);
        let mut bytes = std::fs::read(&db).unwrap();
        let text = b"the third answer";
        let at = bytes.windows(text.len()).position(|w| w == text).unwrap();
        let page = at / 4096 * 4096;
        bytes[page..page + 4096].fill(0xA5);
        std::fs::write(&db, bytes).unwrap();
        let st = launch(dir);
        st.open_on_launch().unwrap();
        st
    }

    #[test]
    fn an_open_collection_that_cannot_be_backed_up_is_copied_as_it_is() {
        let (dir, backup) = used_profile("restore-broken-page");
        let st = open_with_a_broken_page(&dir);
        // A change that is only in the `-wal` yet.
        st.with_col_blocking(|col| col.add_deck("Newest").map(|_| ()))
            .unwrap();
        let made = backups(&st);

        let out = restore(&st, &backup).unwrap();
        assert_eq!(notes(&st), 2);
        let copy = PathBuf::from(out.raw_copy_path.expect("a copy"));
        assert_eq!(backups(&st), made, "a raw copy is not a backup");
        // The copy opens like the file did, with the change.
        let clock = Arc::new(FixedClock::new(TimestampMillis(1_700_000_000_000)));
        let kept = Collection::open(&copy, clock).unwrap();
        assert!(kept.get_deck_by_name("Newest").unwrap().is_some());
    }

    #[test]
    fn a_healthy_restore_makes_a_normal_backup_and_no_raw_copy() {
        let (dir, backup) = used_profile("restore-healthy");
        let st = open_state(&dir);
        let out = restore(&st, &backup).unwrap();
        assert_eq!(out.raw_copy_path, None);
        assert_eq!((out.fixed_values, out.dropped_other), (0, 0));
        let newest = backups(&st).remove(0);
        assert_eq!(notes_in(&dir, &newest), 3);
        assert_eq!(notes(&st), 2);
    }

    #[test]
    fn without_a_safety_copy_nothing_is_replaced() {
        for opens in [true, false] {
            let (dir, backup) = used_profile("restore-no-copy");
            let picked = dir.path().join("picked.colpkg");
            std::fs::rename(&backup, &picked).unwrap();
            let db = collection_file(&dir);
            let st = if opens {
                open_with_a_broken_page(&dir)
            } else {
                std::fs::write(&db, "Not a database.").unwrap();
                let st = launch(&dir);
                st.open_on_launch().unwrap_err();
                st
            };
            // A file where the backup folder belongs.
            let folder = db.with_file_name("backups");
            std::fs::remove_dir_all(&folder).unwrap();
            std::fs::write(&folder, "in the way").unwrap();
            let before = std::fs::read(&db).unwrap();

            let err = restore(&st, &picked).unwrap_err();
            assert_eq!(err.details.unwrap()["reason"], "noCopy", "opens: {opens}");
            assert_eq!(std::fs::read(&db).unwrap(), before, "opens: {opens}");
            assert_eq!(st.current().unwrap().is_some(), opens);
            assert!(picked.exists());
        }
    }

    #[test]
    fn a_failed_restore_leaves_everything_as_it_was() {
        let (dir, backup) = used_profile("restore-fails");
        // Readable as a package, but not to the end.
        let bytes = std::fs::read(&backup).unwrap();
        let bad = dir.path().join("bad.colpkg");
        std::fs::write(&bad, &bytes[..bytes.len() / 2]).unwrap();
        let st = open_state(&dir);
        restore(&st, &bad).unwrap_err();
        assert_eq!(notes(&st), 3);
        // Cancelled after the old collection was closed.
        let cancelled = st.replace_collection(crate::profile::DEFAULT_PROFILE, |_, safety| {
            assert!(safety.exists());
            Err::<(), _>(AppError::interrupted())
        });
        assert_eq!(cancelled.unwrap_err().kind, AppErrorKind::Interrupted);
        assert_eq!(notes(&st), 3);

        // Nothing open and nothing to blame: there is nothing to replace.
        st.close().unwrap();
        let err = restore(&st, &backup).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::NotFound);
    }

    /// BACKUP-SETTINGS round 2: an automatic backup that is still running thins the folder when it
    /// is done, and a restore's own backup waits for it.
    #[test]
    fn a_running_backup_does_not_thin_the_file_being_restored() {
        let (dir, backup) = used_profile("restore-thinned");
        let old = backup.with_file_name("backup-2020-01-02-03.04.05.colpkg");
        std::fs::rename(&backup, &old).unwrap();
        let st = AppState::new(
            ProfileStore::new(dir.path()).unwrap(),
            Arc::new(jade_core::time::SystemClock),
        );
        st.open_on_launch().unwrap();
        let running = st
            .with_col_blocking(|col| {
                let mut prefs = col.get_preferences()?;
                prefs.backups.daily = 0;
                prefs.backups.weekly = 0;
                prefs.backups.monthly = 0;
                col.set_preferences(prefs).map(|_| ())
            })
            .and_then(|()| {
                st.with_profile_blocking(|_, folder, col| col.start_backup(folder, false))
            })
            .unwrap()
            .expect("an automatic backup is due");
        let restore = {
            let (st, old) = (st.clone(), old.clone());
            std::thread::spawn(move || restore(&st, &old))
        };
        // Until the restore holds the file. Its own backup then waits for the running one.
        let pinned = old.with_file_name(".restoring-backup-2020-01-02-03.04.05.colpkg");
        for _ in 0..500 {
            if pinned.exists() {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        std::thread::sleep(Duration::from_millis(200));
        running.run(&JobContext::none()).unwrap();
        restore.join().unwrap().unwrap();
        assert_eq!(notes(&st), 2);
        assert!(old.exists(), "the picked backup is still there");
        assert!(!pinned.exists());
    }

    /// BACKUP-SETTINGS r1: with every count at 0, restoring an old backup works and leaves it, and
    /// every other file, in the folder. Its two safety backups delete nothing: neither the one the
    /// Backups tab asks for first (`export_backup_now`) nor the command's own.
    #[test]
    fn restoring_an_old_backup_never_thins_it_away() {
        let dir = TempDir::new("restore-old-backup");
        let st = AppState::new(
            ProfileStore::new(dir.path()).unwrap(),
            Arc::new(jade_core::time::SystemClock),
        );
        st.open_on_launch().unwrap();
        let decks = |st: &AppState| {
            st.with_col_blocking(|c| Ok(c.get_all_decks()?.len()))
                .unwrap()
        };
        let before = decks(&st);
        let (folder, made) = st
            .with_profile_blocking(|_, backups, col| {
                std::fs::create_dir_all(backups)?;
                let made = col.maybe_backup(backups, true)?.expect("forced");
                Ok((backups.to_path_buf(), made))
            })
            .unwrap();
        // The same backup, as if made on two old days.
        let old = folder.join("backup-2020-01-02-03.04.05.colpkg");
        let older = folder.join("backup-2019-01-02-03.04.05.colpkg");
        std::fs::copy(&made, &old).unwrap();
        std::fs::copy(&made, &older).unwrap();
        st.with_col_blocking(|c| {
            c.add_deck("Later")?;
            let mut prefs = c.get_preferences()?;
            prefs.backups.daily = 0;
            prefs.backups.weekly = 0;
            prefs.backups.monthly = 0;
            c.set_preferences(prefs).map(|_| ())
        })
        .unwrap();
        assert_eq!(decks(&st), before + 1);

        st.with_profile_blocking(|_, backups, col| col.maybe_backup(backups, true).map(|_| ()))
            .unwrap();
        restore(&st, &old).unwrap();

        assert_eq!(decks(&st), before, "the old collection is back");
        assert!(old.exists() && older.exists() && made.exists());
        assert!(list_backups(&folder).unwrap().len() >= 5);
    }
}
