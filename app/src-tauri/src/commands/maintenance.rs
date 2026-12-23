//! `maintenance_*` commands. Owner: core-storage. Bodies are thin adapters over `jade-core`
//! (ARCHITECTURE §5), wired through `with_col`/`mutate`; the managed `State`/`Window`
//! parameters are invisible to the TS bindings.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use jade_core::dbcheck::CheckDatabaseOutput;
use jade_core::ops::{Op, OpChanges};
use jade_core::progress::Progress;
use jade_core::{AppError, OpOutput};
use tauri::State;

use super::import::{BACKUP_LABEL, announce, forced_backup, in_one_hold};
use crate::profile::jobs::emit_progress;
use crate::profile::{AppState, JobRegistry, mutate, with_col};

/// Check Database. (core step P12.07a)
#[tauri::command]
#[specta::specta]
pub async fn maintenance_check_database(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    job_id: u32,
) -> Result<jade_core::ops::OpOutput<jade_core::dbcheck::CheckDatabaseOutput>, AppError> {
    let send = emit_progress::<tauri::Wry, _>(&window, job_id);
    let out = check_after_backup(&state, &jobs, job_id, send).await?;
    announce(&window, &out);
    Ok(out)
}

/// Check Database after something to go back to, all in one hold of the collection.
///
/// The check may delete and rewrite rows, and rebuilds the file (`VACUUM`), which undo can't take
/// back. A normal backup comes first. It decodes every row, so the damage the check is there to
/// repair can stop it: then a raw copy of the collection takes its place and is named in
/// `raw_copy_path`. The check is refused only when that fails too (`details.reason = "noCopy"`).
///
/// A file that fails SQLite's own integrity check gets the raw copy only: a normal backup might
/// succeed with rows missing, and pass for a good one. If it can't be copied either, nothing is
/// repaired and the answer is that the file is damaged, and why it was left alone.
async fn check_after_backup(
    state: &AppState,
    jobs: &JobRegistry,
    job_id: u32,
    send: impl Fn(&Progress) + Send + Sync + 'static,
) -> Result<OpOutput<CheckDatabaseOutput>, AppError> {
    let mut intact = None; // asked once, also when the backup has to wait
    in_one_hold(
        state,
        jobs,
        job_id,
        send,
        || Ok(()),
        move |col, folder, job| {
            let intact = match intact {
                Some(known) => known,
                None => {
                    job.report("dbcheck.progress.integrity", 0, None);
                    *intact.insert(col.file_is_intact()?)
                }
            };
            job.check_cancelled()?;
            job.report(BACKUP_LABEL, 0, None);
            let backed_up = intact
                && match forced_backup(col, folder, job) {
                    Ok(Some(_)) => true,
                    Ok(None) => return Ok(None),
                    Err(err) => {
                        job.check_cancelled()?;
                        eprintln!("no backup before the database check: {}", err.message);
                        false
                    }
                };
            job.check_cancelled()?;
            let raw_copy = if backed_up {
                None
            } else {
                match col.keep_raw_copy(folder) {
                    Ok(copy) => Some(copy.to_string_lossy().into_owned()),
                    Err(err) if intact => return Err(err),
                    Err(err) => {
                        eprintln!("a damaged collection couldn't be copied: {}", err.message);
                        return Ok(Some(left_alone(&err)));
                    }
                }
            };
            // The copy can take a while, and what follows may rewrite the file.
            job.check_cancelled()?;
            let mut out = col.repair_database(intact, job)?;
            out.output.raw_copy_path = raw_copy;
            Ok(Some(out))
        },
    )
    .await
}

/// The check's answer for a damaged file it did not touch, because no copy could be made first.
fn left_alone(no_copy: &AppError) -> OpOutput<CheckDatabaseOutput> {
    let cause = no_copy.details.as_ref().and_then(|d| d["cause"].as_str());
    OpOutput {
        output: CheckDatabaseOutput {
            no_copy_cause: Some(cause.unwrap_or("other").to_owned()),
            ..CheckDatabaseOutput::default()
        },
        changes: OpChanges::none(),
        op: Op::CheckDatabase,
        undo_step: None,
    }
}

/// Cards whose question is now empty. (core step P12.07a)
#[tauri::command]
#[specta::specta]
pub async fn maintenance_empty_cards_report(
    state: State<'_, AppState>,
) -> Result<Vec<jade_core::dbcheck::EmptyCardsNote>, AppError> {
    with_col(&state, move |col| col.empty_cards_report()).await
}

/// Deletes empty cards. (core step P12.07a)
#[tauri::command]
#[specta::specta]
pub async fn maintenance_remove_empty_cards(
    window: tauri::Window,
    state: State<'_, AppState>,
    card_ids: Vec<jade_core::ids::CardId>,
) -> Result<jade_core::ops::OpOutput<u32>, AppError> {
    mutate(&window, &state, move |col| {
        col.remove_empty_cards(&card_ids)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::with_col;
    use crate::profile::{ProfileStore, store::tests::TempDir};
    use jade_core::time::FixedClock;
    use std::sync::Arc;

    fn block<T>(f: impl std::future::Future<Output = T>) -> T {
        tauri::async_runtime::block_on(f)
    }

    fn open_state(dir: &TempDir) -> AppState {
        let st = AppState::new(
            ProfileStore::new(dir.path()).expect("store"),
            Arc::new(FixedClock::new(jade_core::time::TimestampMillis(
                1_700_000_000_000,
            ))),
        );
        st.open_on_launch().expect("open");
        st
    }

    #[test]
    fn check_database_reports_and_unregisters() {
        use crate::profile::jobs::run_job;
        let dir = TempDir::new("cmd-maint");
        let st = open_state(&dir);
        let jobs = JobRegistry::new();
        let out = block(run_job(
            &st,
            &jobs,
            5,
            |_| {},
            |col, job| col.check_database(job),
        ))
        .expect("check");
        assert!(out.output.integrity_ok);
        assert!(!jobs.is_running(5));
    }

    fn backups(st: &AppState) -> usize {
        st.with_profile_blocking(|_, folder, _| jade_core::backup::list_backups(folder))
            .expect("backups")
            .len()
    }

    /// Something for the check to repair: a tag no note uses.
    fn unused_tag(st: &AppState) {
        st.with_col_blocking(|col| {
            let mut note = jade_core::notes::Note {
                notetype_id: col.get_notetype_names()?[0].id,
                fields: vec!["q".into(), "a".into()],
                tags: vec!["gone".into()],
                ..Default::default()
            };
            col.add_note(&mut note, jade_core::ids::DeckId(1))?;
            col.remove_notes(&[note.id])
        })
        .expect("tag");
    }

    fn tags(st: &AppState) -> usize {
        st.with_col_blocking(|col| Ok(col.tag_tree()?.len()))
            .expect("tags")
    }

    #[test]
    fn check_database_is_backed_up_first() {
        let dir = TempDir::new("cmd-maint-backup");
        let st = open_state(&dir);
        unused_tag(&st);
        assert_eq!((backups(&st), tags(&st)), (0, 1));
        let out = block(check_after_backup(&st, &JobRegistry::new(), 7, |_| {})).expect("check");
        assert_eq!(out.output.problems, [("dbcheck.tagsRemoved".to_owned(), 1)]);
        assert_eq!((backups(&st), tags(&st)), (1, 0));
    }

    /// Closes the profile, edits its collection file and opens it again.
    fn patch(st: &AppState, edit: impl FnOnce(&mut Vec<u8>)) {
        let file = st
            .current_dir()
            .expect("dir")
            .join(crate::profile::store::COLLECTION_FILE);
        st.close().expect("close");
        let mut bytes = std::fs::read(&file).expect("read");
        edit(&mut bytes);
        std::fs::write(&file, bytes).expect("write");
        st.open_on_launch().expect("reopen");
    }

    /// Makes every options preset unreadable: a normal backup fails, the check resets them.
    fn break_presets(st: &AppState) {
        patch(st, |bytes| {
            let json = b"{\"learnSteps\"";
            let mut found = 0;
            for i in 0..bytes.len() - json.len() {
                if bytes[i..].starts_with(json) {
                    bytes[i] = b'X';
                    found += 1;
                }
            }
            assert!(found > 0, "no preset in the file");
        });
    }

    /// Makes the file fail SQLite's integrity check, in a way `VACUUM` repairs: the header counts
    /// five free pages (bytes 36-39), the free list has none.
    fn break_file(st: &AppState) {
        patch(st, |bytes| {
            bytes[36..40].copy_from_slice(&5u32.to_be_bytes())
        });
        let ok = st.with_col_blocking(|col| Ok(col.sync_integrity_ok().unwrap_or(false)));
        assert!(!ok.expect("integrity"), "the file is damaged");
    }

    fn backup_folder(st: &AppState) -> std::path::PathBuf {
        st.with_profile_blocking(|_, folder, _| Ok(folder.to_path_buf()))
            .expect("folder")
    }

    /// Puts a file where the backup folder belongs: neither a backup nor a copy can be written.
    fn block_backups(st: &AppState) {
        let folder = backup_folder(st);
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::write(&folder, "x").expect("block the folder");
    }

    fn raw_copies(st: &AppState) -> Vec<String> {
        std::fs::read_dir(backup_folder(st))
            .expect("folder")
            .map(|e| e.expect("entry").path().to_string_lossy().into_owned())
            .filter(|p| p.contains("unrepaired-"))
            .collect()
    }

    #[test]
    fn damage_that_stops_a_backup_is_copied_and_still_repaired() {
        let dir = TempDir::new("cmd-maint-raw");
        let st = open_state(&dir);
        break_presets(&st);
        let before = backups(&st);
        let out = block(check_after_backup(&st, &JobRegistry::new(), 7, |_| {}))
            .expect("check")
            .output;
        assert!(out.integrity_ok);
        assert!(
            out.problems
                .iter()
                .any(|(k, _)| k == "dbcheck.presetsFixed"),
            "{:?}",
            out.problems
        );
        assert_eq!(raw_copies(&st), [out.raw_copy_path.expect("the copy")]);
        assert_eq!(backups(&st), before, "a raw copy is not a backup");

        // Repaired: the next check makes a normal backup again, and no copy.
        let out = block(check_after_backup(&st, &JobRegistry::new(), 8, |_| {})).expect("again");
        assert_eq!(out.output.raw_copy_path, None);
        assert_eq!(backups(&st), before + 1);
    }

    #[test]
    fn a_damaged_file_gets_a_raw_copy_and_no_normal_backup() {
        let dir = TempDir::new("cmd-maint-file");
        let st = open_state(&dir);
        break_file(&st);
        let before = backups(&st);
        let out = block(check_after_backup(&st, &JobRegistry::new(), 7, |_| {})).expect("check");
        assert!(out.output.integrity_ok);
        // Said as what it is, never as "no problems found".
        assert_eq!(out.output.problems, [("dbcheck.fileRebuilt".into(), 1)]);
        assert_eq!(raw_copies(&st), [out.output.raw_copy_path.expect("copy")]);
        assert_eq!(backups(&st), before);
    }

    #[test]
    fn without_any_copy_nothing_is_repaired() {
        let dir = TempDir::new("cmd-maint-no-copy");
        let st = open_state(&dir);
        unused_tag(&st);
        block_backups(&st);
        let err = block(check_after_backup(&st, &JobRegistry::new(), 7, |_| {})).unwrap_err();
        assert_eq!(err.kind, jade_core::AppErrorKind::Io, "{}", err.message);
        assert_eq!(
            err.details,
            Some(serde_json::json!({ "reason": "noCopy", "cause": "notWritable" }))
        );
        assert_eq!(tags(&st), 1, "nothing repaired");
    }

    #[test]
    fn a_damaged_file_that_cannot_be_copied_is_reported_and_left_alone() {
        let dir = TempDir::new("cmd-maint-file-no-copy");
        let st = open_state(&dir);
        break_file(&st);
        block_backups(&st);
        let out = block(check_after_backup(&st, &JobRegistry::new(), 7, |_| {})).expect("answer");
        let left_alone = CheckDatabaseOutput {
            no_copy_cause: Some("notWritable".into()),
            ..CheckDatabaseOutput::default()
        };
        assert_eq!(out.output, left_alone);
        assert!(!out.output.integrity_ok);
        let still = st.with_col_blocking(|col| Ok(col.sync_integrity_ok().unwrap_or(false)));
        assert!(!still.expect("integrity"), "not rebuilt");
    }

    #[test]
    fn a_cancel_during_the_backup_makes_no_copy_and_repairs_nothing() {
        let dir = TempDir::new("cmd-maint-cancel-backup");
        let st = open_state(&dir);
        break_presets(&st);
        let jobs = JobRegistry::new();
        let cancel = jobs.clone();
        // Not when the first phase is reported: `throttled` may drop the second.
        let send = move |_: &Progress| {
            cancel.cancel(7).expect("cancel");
        };
        let err = block(check_after_backup(&st, &jobs, 7, send)).unwrap_err();
        assert_eq!(err.kind, jade_core::AppErrorKind::Interrupted);
        assert!(!backup_folder(&st).exists() || raw_copies(&st).is_empty());
        let out = block(check_after_backup(&st, &JobRegistry::new(), 8, |_| {})).expect("check");
        assert!(out.output.raw_copy_path.is_some(), "still damaged");
    }

    #[test]
    fn check_database_can_be_cancelled() {
        use crate::profile::jobs::run_job;
        use jade_core::AppErrorKind;
        let dir = TempDir::new("cmd-maint-cancel");
        let st = open_state(&dir);
        let jobs = JobRegistry::new();
        let j2 = jobs.clone();
        let err = block(run_job(
            &st,
            &jobs,
            6,
            |_| {},
            move |col, job| {
                assert!(j2.cancel(6).expect("cancel"));
                col.check_database(job)
            },
        ))
        .unwrap_err();
        assert_eq!(err.kind, AppErrorKind::Interrupted);
    }

    #[test]
    fn empty_cards_report_and_remove_noop() {
        let dir = TempDir::new("cmd-maint-empty");
        let st = open_state(&dir);
        let report = block(with_col(&st, |col| col.empty_cards_report())).expect("report");
        assert!(report.is_empty());
        let out = block(with_col(&st, |col| col.remove_empty_cards(&[]))).expect("remove");
        assert_eq!(out.output, 0);
    }
}
