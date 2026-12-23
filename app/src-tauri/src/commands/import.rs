//! `import_*` commands. Owner: interop-parity. Bodies are thin adapters over `jade-core`
//! (ARCHITECTURE §5) through the P09.02/P09.03 helpers. The managed-state parameters are
//! invisible to the TS bindings. Signatures are contract (`docs/contracts/ipc.md`); changing
//! one is a CCR.

use std::path::{Path, PathBuf};
use std::time::Duration;

use jade_core::import_export::{CsvMetadata, ImportAnkiPackageOptions, ImportLog};
use jade_core::progress::{JobContext, Progress};
use jade_core::{AppError, AppErrorKind, Collection, OpOutput};
use tauri::{Manager, State};
use tauri_specta::Event;

use crate::events::ProgressEvent;
use crate::profile::jobs::{emit_progress, job_context};
use crate::profile::ops::op_changes_event;
use crate::profile::store::COLLECTION_FILE;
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

/// Replaces the collection (platform closes/reopens it). (core step P08.05)
// Order: validate the package, forced safety backup of the current collection, close, restore
// (core builds the new collection beside the old one and swaps it in only when complete, so a
// failure or cancel leaves the old collection untouched), then reopen. The profile is reopened
// on failure too. Returns the media files restored.
#[tauri::command]
#[specta::specta]
pub async fn import_colpkg(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    path: String,
    job_id: u32,
) -> Result<u32, AppError> {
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
    let restored = state
        .run_blocking(move |s| {
            let _guard = guard; // unregisters when the job ends
            restore_colpkg(s, std::path::Path::new(&path), &job)
        })
        .await?;
    // The collection was replaced: every window drops its cached queries (CCR-15).
    if let Some(profile) = state.current()? {
        super::profiles::announce_switched(&app, profile);
        // The restored collection may carry a pending FSRS recompute (FSRS-RESUME-ON-OPEN).
        super::config::resume_pending_fsrs_on_open(&app);
    }
    Ok(restored)
}

fn restore_colpkg(
    state: &AppState,
    colpkg: &std::path::Path,
    job: &jade_core::progress::JobContext,
) -> Result<u32, AppError> {
    // Reject a bad package before touching anything.
    jade_core::Collection::inspect_package(colpkg)?;
    let name = state
        .current()?
        .ok_or_else(|| AppError::not_found("no profile is open"))?;
    let dir = state.current_dir()?;
    // Forced safety backup, then close (which backs up again only if due).
    // A-FIX-IMPORT-1: the restore may only replace the collection once this very backup is verified.
    let not_before = {
        use jade_core::time::Clock;
        jade_core::time::SystemClock.now_secs()
    };
    let backup = state.with_profile_blocking(|_, backups, col| {
        Ok(col
            .maybe_backup(backups, true)
            .map_err(backup_failed)?
            .unwrap_or_else(|| backups.join("no-backup-was-written")))
    })?;
    if let Err(err) = state.close() {
        // Closed all the same, and nothing is replaced yet: open it again.
        if let Err(reopen) = state.open(&name) {
            eprintln!("could not open the profile again: {}", reopen.message);
        }
        return Err(err);
    }
    let restored = jade_core::import_export::import_colpkg(
        colpkg,
        &dir.join(COLLECTION_FILE),
        &dir.join(MEDIA_FOLDER),
        &backup,
        not_before,
        job,
    );
    // Reopen what is on disk: the restored collection, or the old one if the restore failed.
    let reopened = state.open(&name);
    let restored = restored?;
    reopened?;
    Ok(restored)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{ProfileStore, store::tests::TempDir};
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
        let err = restore_colpkg(&st, &package, &JobContext::none()).unwrap_err();
        assert_eq!(err.details, reason, "a .colpkg restore says the same");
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
            restore_colpkg(&restorer, &empty, &JobContext::none()).unwrap();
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

    // Another process reading the collection (a long `jade-cli sql`) stops the final checkpoint.
    #[test]
    fn a_restore_that_cannot_close_the_collection_leaves_it_open() {
        let dir = TempDir::new("restore-busy");
        let st = open_state(&dir);
        let package = st
            .with_profile_blocking(|_, folder, col| col.maybe_backup(folder, true))
            .unwrap()
            .unwrap();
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
        // A backup can't checkpoint once the reader holds an older state than the newest one.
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

        restore_colpkg(&st, &package, &JobContext::none()).unwrap_err();
        assert_eq!(
            st.current().unwrap().as_deref(),
            Some(crate::profile::DEFAULT_PROFILE)
        );
        let kept = st.with_col_blocking(|col| Ok(col.get_deck_by_name("Deck 0")?.is_some()));
        assert!(kept.unwrap());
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
        restore_colpkg(&st, &old, &jade_core::progress::JobContext::none()).unwrap();

        assert_eq!(decks(&st), before, "the old collection is back");
        assert!(old.exists() && older.exists() && made.exists());
        assert!(list_backups(&folder).unwrap().len() >= 5);
    }
}
