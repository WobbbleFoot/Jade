//! Day rollover and periodic tasks (P09.07, ANALYSIS §4 RULE, ADR-0008).
//!
//! A background thread calls [`Periodic::tick`] at least once a minute and at the start of
//! the next study day (`next_day_at`). Rechecking every minute also covers resume from
//! sleep and wall-clock changes. All times come from the collection's `Clock`; the thread
//! only sleeps.
//!
//! On rollover it unburies (core `unbury_if_day_rolled_over`) and emits `day_rolled_over`,
//! so the UI refetches counts and rebuilds queues (queries.ts invalidates `["study"]`).
//! It also asks core `start_backup` every [`BACKUP_CHECK_SECS`]; core enforces the interval saved
//! in Settings › Backups and "only if changed". Under the collection lock that only snapshots the
//! database file; the tick then runs the returned job on a thread named "backup", so commands are
//! not blocked while the `.colpkg` is built (PERF-BACKUP).
//!
//! A backup that fails is part of the collection's health until one works again (DAMAGED-WAY-OUT
//! E): the windows are told when that changes. A backup thread's outcome is read by the next tick.

use std::path::PathBuf;
use std::thread::JoinHandle;
use std::time::Duration;

use jade_core::backup::BackupJob;
use jade_core::progress::JobContext;
use jade_core::{AppError, AppErrorKind};
use tauri_specta::Event;

use super::state::AppState;
use crate::commands::profiles::BackupCause;
use crate::events::DayRolledOverEvent;

/// Longest sleep between ticks (resume-from-sleep / clock-change latency).
pub const MAX_SLEEP: Duration = Duration::from_secs(60);
/// How often `maybe_backup` is asked (core decides whether a backup is due).
pub const BACKUP_CHECK_SECS: i64 = 5 * 60;

/// What a tick decided.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TickOutcome {
    /// `Some(today)` when the study day advanced since the previous tick.
    pub rolled_over: Option<u32>,
    /// A backup was started (its file appears when the "backup" thread finishes).
    pub backed_up: bool,
    /// Automatic backups began to fail, or work again.
    pub health_changed: bool,
    /// When to tick next.
    pub sleep: Duration,
}

/// Watcher state, reset whenever the open profile changes.
#[derive(Debug, Default)]
pub struct Periodic {
    /// Which opening of a collection this is about ([`AppState::with_opening_blocking`]).
    opening: Option<u64>,
    last_day: Option<u32>,
    last_backup_check: Option<i64>,
    /// The "backup" thread whose outcome wasn't read yet, and the opening it backs up. The watcher
    /// never drops in the app; tests do, and wait for it.
    backup: Option<(u64, JoinHandle<Result<PathBuf, AppError>>)>,
}

impl Drop for Periodic {
    fn drop(&mut self) {
        if let Some((_, handle)) = self.backup.take() {
            let _ = handle.join();
        }
    }
}

impl Periodic {
    pub fn new() -> Self {
        Self::default()
    }

    /// One pass. Never panics; errors are logged and the watcher keeps going. A due backup is
    /// snapshotted under the collection lock and built on its own thread afterwards.
    pub fn tick(&mut self, state: &AppState) -> TickOutcome {
        let ended = self.backup_ended(state);
        let (mut outcome, job) = self.tick_start(state);
        if let (Some(job), Some(opening)) = (job, self.opening) {
            self.backup = spawn_backup(job).map(|handle| (opening, handle));
        }
        outcome.health_changed |= ended;
        outcome
    }

    /// Reads how the latest backup thread ended, once it has. True if the health changed.
    fn backup_ended(&mut self, state: &AppState) -> bool {
        let Some((opening, handle)) = self.backup.take_if(|(_, handle)| handle.is_finished())
        else {
            return false;
        };
        let trouble = match handle.join() {
            Ok(Ok(_)) => None,
            Ok(Err(err)) if err.kind == AppErrorKind::Interrupted => return false,
            Ok(Err(err)) => Some(BackupCause::of(&err)),
            // It panicked, over something it read.
            Err(_) => Some(BackupCause::Data),
        };
        note(state, opening, trouble)
    }

    /// [`Self::tick`] without running the backup job it started (the caller runs it).
    fn tick_start(&mut self, state: &AppState) -> (TickOutcome, Option<BackupJob>) {
        let mut pending: Option<BackupJob> = None;
        // How the backup check ended, if that says something.
        let mut ended: Option<Option<BackupCause>> = None;
        let idle = TickOutcome {
            rolled_over: None,
            backed_up: false,
            health_changed: false,
            sleep: MAX_SLEEP,
        };
        let result = state.with_opening_blocking(|opening, _, backups, col| {
            if self.opening != Some(opening) {
                // Another collection: start over (no rollover event for the switch itself).
                self.opening = Some(opening);
                self.last_day = None;
                self.last_backup_check = None;
            }
            let timing = col.timing_today()?;
            let today = timing.days_elapsed;
            let rolled_over = match self.last_day {
                Some(prev) if today > prev => {
                    col.unbury_if_day_rolled_over()?;
                    Some(today)
                }
                _ => None, // first tick, same day, or the clock went backwards
            };
            self.last_day = Some(today);

            let now = timing.now.0;
            let mut backed_up = false;
            // While one runs, or its outcome wasn't read yet, no other one starts.
            let due = self.backup.is_none()
                && self
                    .last_backup_check
                    .is_none_or(|last| now - last >= BACKUP_CHECK_SECS || now < last);
            if due {
                self.last_backup_check = Some(now);
                let started = col.start_backup(backups, false);
                ended = after_start(&started);
                pending = started.unwrap_or(None);
                backed_up = pending.is_some();
            }
            let until_next_day = (timing.next_day_at.0 - now).max(1);
            let sleep = Duration::from_secs(until_next_day.unsigned_abs()).min(MAX_SLEEP);
            Ok::<_, AppError>(TickOutcome {
                rolled_over,
                backed_up,
                health_changed: false,
                sleep,
            })
        });
        let mut outcome = match result {
            Ok(outcome) => outcome,
            Err(err) if err.kind == AppErrorKind::NotFound => {
                self.opening = None; // nothing open (profile being switched or closed)
                idle
            }
            Err(err) => {
                eprintln!("periodic tasks: {}", err.message);
                idle
            }
        };
        if let (Some(trouble), Some(opening)) = (ended, self.opening) {
            outcome.health_changed = note(state, opening, trouble);
        }
        (outcome, pending)
    }
}

/// What a backup check says about the health. `None`: nothing yet.
fn after_start(started: &Result<Option<BackupJob>, AppError>) -> Option<Option<BackupCause>> {
    match started {
        // Its thread will tell.
        Ok(Some(_)) => None,
        // None is due, which it would be after a failed one: another one was made since, or is being
        // made right now.
        Ok(None) => Some(None),
        // No consistent snapshot right now (busy checkpoint): next check retries.
        Err(err) if err.kind == AppErrorKind::Conflict => {
            eprintln!("automatic backup postponed: {}", err.message);
            None
        }
        Err(err) => {
            eprintln!("automatic backup failed: {}", err.message);
            Some(Some(BackupCause::of(err)))
        }
    }
}

/// [`AppState::note_backup`]; a failure of its own is no news.
fn note(state: &AppState, opening: u64, trouble: Option<BackupCause>) -> bool {
    state.note_backup(opening, trouble).unwrap_or(false)
}

/// Runs a started backup on a thread named "backup" (the collection is not needed). A job
/// whose thread cannot start is dropped, which removes its snapshot and frees its folder.
fn spawn_backup(job: BackupJob) -> Option<JoinHandle<Result<PathBuf, AppError>>> {
    let spawned = std::thread::Builder::new()
        .name("backup".into())
        .spawn(move || {
            let made = job.run(&JobContext::none());
            if let Err(err) = &made {
                eprintln!("automatic backup failed: {}", err.message);
            }
            made
        });
    match spawned {
        Ok(handle) => Some(handle),
        Err(err) => {
            eprintln!("could not start the backup thread: {err}");
            None
        }
    }
}

/// Starts the watcher thread (desktop). It lives as long as the process.
pub fn spawn(app: tauri::AppHandle) {
    let spawned = std::thread::Builder::new()
        .name("periodic".into())
        .spawn(move || {
            use tauri::Manager;
            let mut periodic = Periodic::new();
            loop {
                let Some(state) = app.try_state::<AppState>() else {
                    std::thread::sleep(MAX_SLEEP);
                    continue;
                };
                let outcome = periodic.tick(&state);
                if let Some(days_elapsed) = outcome.rolled_over
                    && let Err(err) = (DayRolledOverEvent { days_elapsed }).emit(&app)
                {
                    eprintln!("day_rolled_over emit failed: {err}");
                }
                if outcome.health_changed {
                    let told = crate::commands::profiles::announce_health(&app, &state);
                    tauri::async_runtime::block_on(told);
                }
                std::thread::sleep(outcome.sleep);
            }
        });
    if let Err(err) = spawned {
        eprintln!("could not start periodic tasks: {err}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{ProfileStore, store::tests::TempDir};
    use jade_core::backup::list_backups;
    use jade_core::time::{FixedClock, TimestampMillis};
    use std::sync::Arc;

    // 2023-11-14 22:13:20 UTC; with offset 0 and rollover 04:00 the next day starts at
    // 2023-11-15 04:00 UTC.
    const START: i64 = 1_700_000_000;

    fn setup(tag: &str) -> (TempDir, Arc<FixedClock>, AppState) {
        let dir = TempDir::new(tag);
        let clock = Arc::new(FixedClock::with_offset(TimestampMillis(START * 1000), 0));
        let st = AppState::new(ProfileStore::new(dir.path()).unwrap(), clock.clone());
        st.open_on_launch().unwrap();
        (dir, clock, st)
    }

    // PERF-BACKUP: a due backup is only snapshotted under the lock. While the started job exists
    // and while it runs, commands complete (the lock is free), and the backup file appears.
    #[test]
    fn commands_complete_while_a_periodic_backup_runs() {
        let (dir, _clock, st) = setup("periodic-backup");
        let mut p = Periodic::new();
        let (outcome, job) = p.tick_start(&st);
        assert!(outcome.backed_up, "the first check starts a backup");
        let job = job.expect("a job to run");
        let backups = st
            .with_profile_blocking(|_, backups, _| Ok(backups.to_path_buf()))
            .unwrap();
        assert!(
            list_backups(&backups).unwrap().is_empty(),
            "nothing built yet"
        );

        // The job exists but has not run: the collection answers (lock not held).
        st.with_col_blocking(|c| Ok(c.timing_today()?.days_elapsed))
            .unwrap();
        let (started_tx, started_rx) = std::sync::mpsc::channel();
        let runner = std::thread::Builder::new()
            .name("backup".into())
            .spawn(move || {
                started_tx.send(()).unwrap();
                job.run(&JobContext::none())
            })
            .unwrap();
        started_rx.recv().unwrap();
        // ... and keeps answering, and takes writes, while the job runs.
        st.with_col_blocking(|c| Ok(c.timing_today()?.days_elapsed))
            .unwrap();
        st.with_col_blocking(|c| c.add_deck("While backing up").map(|_| ()))
            .unwrap();
        let file = runner.join().unwrap().unwrap();
        assert!(file.exists());
        assert_eq!(list_backups(&backups).unwrap().len(), 1);
        // The next check (nothing changed, too soon) starts nothing.
        let (again, none) = p.tick_start(&st);
        assert!(!again.backed_up && none.is_none());
        drop(dir);
    }

    // BACKUP-SETTINGS: the numbers Settings saves (`config_set_preferences` makes this same core
    // call) decide when the watcher backs up and which files it leaves on disk.
    #[test]
    fn the_watcher_follows_the_saved_backup_settings() {
        let (_dir, clock, st) = setup("periodic-backup-settings");
        let mut p = Periodic::new();
        st.with_col_blocking(|c| {
            let mut prefs = c.get_preferences()?;
            prefs.backups.minimum_interval_mins = 60;
            prefs.backups.daily = 0;
            prefs.backups.weekly = 0;
            prefs.backups.monthly = 0;
            c.set_preferences(prefs).map(|_| ())
        })
        .unwrap();
        let mut backed_up_after = |secs: i64, name: &str| {
            clock.advance_secs(secs);
            st.with_col_blocking(|c| c.add_deck(name).map(|_| ()))
                .unwrap();
            let (outcome, job) = p.tick_start(&st);
            if let Some(job) = job {
                job.run(&JobContext::none()).unwrap();
            }
            outcome.backed_up
        };
        assert!(backed_up_after(0, "A"), "none yet");
        assert!(!backed_up_after(31 * 60, "B"), "31 minutes is too soon");
        assert!(backed_up_after(29 * 60, "C"), "an hour is not");
        // Three days on, only the new one is left: nothing is kept past yesterday.
        assert!(backed_up_after(3 * 86_400, "D"));
        let backups = st
            .with_profile_blocking(|_, backups, _| Ok(backups.to_path_buf()))
            .unwrap();
        assert_eq!(list_backups(&backups).unwrap().len(), 1);
    }

    /// The outcome of the next check, and of the backup it starts.
    fn next_check(p: &mut Periodic, st: &AppState, clock: &FixedClock) -> Vec<bool> {
        clock.advance_secs(BACKUP_CHECK_SECS);
        let mut changes = vec![p.tick(st).health_changed];
        while p.backup.as_ref().is_some_and(|(_, b)| !b.is_finished()) {
            std::thread::sleep(Duration::from_millis(5));
        }
        if p.backup.is_some() {
            changes.push(p.tick(st).health_changed);
        }
        changes
    }

    fn trouble(st: &AppState) -> Option<BackupCause> {
        let health = st.health().unwrap();
        health.backup_trouble.map(|trouble| trouble.cause)
    }

    // DAMAGED-WAY-OUT E: told once when backups begin to fail, and once when they work again.
    #[test]
    fn a_backup_that_cannot_start_is_told_once() {
        let (dir, clock, st) = setup("periodic-blocked");
        let backups = dir
            .path()
            .join("profiles")
            .join(crate::profile::DEFAULT_PROFILE);
        let backups = backups.join("backups");
        let _ = std::fs::remove_dir_all(&backups);
        std::fs::write(&backups, "in the way").unwrap();
        let mut p = Periodic::new();
        assert_eq!(next_check(&mut p, &st, &clock), [true]);
        assert_eq!(trouble(&st), Some(BackupCause::Disk));
        assert_eq!(next_check(&mut p, &st, &clock), [false], "told already");

        std::fs::remove_file(&backups).unwrap();
        assert_eq!(next_check(&mut p, &st, &clock), [false, true]);
        assert_eq!(trouble(&st), None);
        assert_eq!(next_check(&mut p, &st, &clock), [false], "none is due");
    }

    // A backup the user made says as much, and so does opening another profile.
    #[test]
    fn another_backup_or_another_profile_ends_the_trouble() {
        let (_dir, clock, st) = setup("periodic-ended");
        let opening = |st: &AppState| st.with_opening_blocking(|opening, _, _, _| Ok(opening));
        let first = opening(&st).unwrap();
        assert!(st.note_backup(first, Some(BackupCause::Data)).unwrap());
        assert!(!st.note_backup(first, Some(BackupCause::Data)).unwrap());
        st.with_profile_blocking(|_, backups, col| col.maybe_backup(backups, true).map(|_| ()))
            .unwrap();
        assert_eq!(next_check(&mut Periodic::new(), &st, &clock), [true]);
        assert_eq!(trouble(&st), None);

        st.note_backup(first, Some(BackupCause::Data)).unwrap();
        st.create("Other").unwrap();
        st.open("Other").unwrap();
        assert_eq!(trouble(&st), None);
        // The outcome of one that was still running then.
        assert!(!st.note_backup(first, Some(BackupCause::Data)).unwrap());
        assert_eq!(trouble(&st), None);
    }

    #[test]
    fn a_postponed_backup_is_no_trouble_and_a_full_disk_is_not_the_datas_fault() {
        assert_eq!(after_start(&Err(AppError::conflict("busy"))), None);
        let cause = |err: AppError| after_start(&Err(err)).flatten().unwrap();
        let details = |json| AppError::db("x").with_details(json);
        assert_eq!(cause(AppError::io("no space")), BackupCause::Disk);
        for (key, value) in [
            ("cause", "diskFull"),
            ("cause", "notWritable"),
            ("reason", "unreadable"),
        ] {
            let err = details(serde_json::json!({ key: value }));
            assert_eq!(cause(err), BackupCause::Disk, "{value}");
        }
        assert_eq!(cause(AppError::db("malformed")), BackupCause::Data);
        assert_eq!(
            cause(details(serde_json::json!({ "reason": "damaged" }))),
            BackupCause::Data
        );
    }

    #[test]
    fn crossing_rollover_triggers_exactly_one_event() {
        let (_dir, clock, st) = setup("periodic-rollover");
        let mut p = Periodic::new();
        let first = p.tick(&st);
        assert_eq!(first.rolled_over, None, "first tick only initialises");
        assert!(first.sleep <= MAX_SLEEP && first.sleep > Duration::ZERO);

        let mut events = 0;
        // Tick every 10 simulated minutes for 12 hours: crosses one 04:00 rollover.
        for _ in 0..72 {
            clock.advance_secs(600);
            if p.tick(&st).rolled_over.is_some() {
                events += 1;
            }
        }
        assert_eq!(events, 1);
    }

    #[test]
    fn resume_after_days_asleep_is_one_event_with_new_day() {
        let (_dir, clock, st) = setup("periodic-sleep");
        let mut p = Periodic::new();
        p.tick(&st);
        let before = st
            .with_col_blocking(|c| Ok(c.timing_today()?.days_elapsed))
            .unwrap();
        clock.advance_days(3);
        let out = p.tick(&st);
        assert_eq!(out.rolled_over, Some(before + 3));
        assert_eq!(p.tick(&st).rolled_over, None);
    }

    #[test]
    fn clock_going_backwards_is_not_a_rollover() {
        let (_dir, clock, st) = setup("periodic-back");
        let mut p = Periodic::new();
        p.tick(&st);
        clock.advance_days(-2);
        assert_eq!(p.tick(&st).rolled_over, None);
        clock.advance_days(1); // still before the original day
        assert_eq!(p.tick(&st).rolled_over, None);
    }

    #[test]
    fn sleep_is_capped_and_targets_next_day() {
        let (_dir, clock, st) = setup("periodic-sleep-target");
        let mut p = Periodic::new();
        let next = st
            .with_col_blocking(|c| Ok(c.timing_today()?.next_day_at.0))
            .unwrap();
        clock.set(TimestampMillis((next - 5) * 1000));
        assert_eq!(p.tick(&st).sleep, Duration::from_secs(5));
    }

    #[test]
    fn closed_profile_idles_and_profile_switch_resets() {
        let (_dir, _clock, st) = setup("periodic-closed");
        let mut p = Periodic::new();
        p.tick(&st);
        st.close().unwrap();
        let out = p.tick(&st);
        assert_eq!(out.rolled_over, None);
        assert_eq!(out.sleep, MAX_SLEEP);
        st.open_on_launch().unwrap();
        assert_eq!(
            p.tick(&st).rolled_over,
            None,
            "reopen initialises, no event"
        );
    }
}
