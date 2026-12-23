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
//! not blocked while the `.colpkg` is built (PERF-BACKUP). A not-yet-implemented backup (stub) is
//! ignored.

use std::thread::JoinHandle;
use std::time::Duration;

use jade_core::backup::BackupJob;
use jade_core::progress::JobContext;
use jade_core::{AppError, AppErrorKind};
use tauri_specta::Event;

use super::state::AppState;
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
    /// When to tick next.
    pub sleep: Duration,
}

/// Watcher state, reset whenever the open profile changes.
#[derive(Debug, Default)]
pub struct Periodic {
    profile: Option<String>,
    last_day: Option<u32>,
    last_backup_check: Option<i64>,
    /// The latest "backup" thread. The watcher never drops in the app; tests do, and wait for it.
    backup: Option<JoinHandle<()>>,
}

impl Drop for Periodic {
    fn drop(&mut self) {
        if let Some(handle) = self.backup.take() {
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
        let (outcome, job) = self.tick_start(state);
        if let Some(job) = job {
            self.backup = spawn_backup(job);
        }
        outcome
    }

    /// [`Self::tick`] without running the backup job it started (the caller runs it).
    fn tick_start(&mut self, state: &AppState) -> (TickOutcome, Option<BackupJob>) {
        let mut pending: Option<BackupJob> = None;
        let idle = TickOutcome {
            rolled_over: None,
            backed_up: false,
            sleep: MAX_SLEEP,
        };
        let result = state.with_profile_blocking(|name, backups, col| {
            if self.profile.as_deref() != Some(name) {
                // Another profile: start over (no rollover event for the switch itself).
                self.profile = Some(name.to_owned());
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
            let due = self
                .last_backup_check
                .is_none_or(|last| now - last >= BACKUP_CHECK_SECS || now < last);
            if due {
                self.last_backup_check = Some(now);
                match col.start_backup(backups, false) {
                    Ok(job) => {
                        backed_up = job.is_some();
                        pending = job;
                    }
                    // No consistent snapshot right now (busy checkpoint): next check retries.
                    Err(err) if err.kind == AppErrorKind::Conflict => {
                        eprintln!("automatic backup postponed: {}", err.message);
                    }
                    Err(err) => eprintln!("automatic backup failed: {}", err.message),
                }
            }
            let until_next_day = (timing.next_day_at.0 - now).max(1);
            let sleep = Duration::from_secs(until_next_day.unsigned_abs()).min(MAX_SLEEP);
            Ok::<_, AppError>(TickOutcome {
                rolled_over,
                backed_up,
                sleep,
            })
        });
        let outcome = match result {
            Ok(outcome) => outcome,
            Err(err) if err.kind == AppErrorKind::NotFound => {
                self.profile = None; // nothing open (profile being switched or closed)
                idle
            }
            Err(err) => {
                eprintln!("periodic tasks: {}", err.message);
                idle
            }
        };
        (outcome, pending)
    }
}

/// Runs a started backup on a thread named "backup" (the collection is not needed). A job
/// whose thread cannot start is dropped, which removes its snapshot and frees its folder.
fn spawn_backup(job: BackupJob) -> Option<JoinHandle<()>> {
    let spawned = std::thread::Builder::new()
        .name("backup".into())
        .spawn(move || {
            if let Err(err) = job.run(&JobContext::none()) {
                eprintln!("automatic backup failed: {}", err.message);
            }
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
