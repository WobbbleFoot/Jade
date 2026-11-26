//! Day rollover and periodic tasks (P09.07, ANALYSIS §4 RULE, ADR-0008).
//!
//! A background thread calls [`Periodic::tick`] at least once a minute and at the start of
//! the next study day (`next_day_at`). Rechecking every minute also covers resume from
//! sleep and wall-clock changes. All times come from the collection's `Clock`; the thread
//! only sleeps.
//!
//! On rollover it unburies (core `unbury_if_day_rolled_over`) and emits `day_rolled_over`,
//! so the UI refetches counts and rebuilds queues (queries.ts invalidates `["study"]`).
//! It also calls core `maybe_backup` every [`BACKUP_CHECK_SECS`]; core enforces the 30-minute
//! policy and "only if changed". A not-yet-implemented `maybe_backup` (stub) is ignored.

use std::time::Duration;

use athena_core::{AppError, AppErrorKind};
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
    /// A backup file was written.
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
}

impl Periodic {
    pub fn new() -> Self {
        Self::default()
    }

    /// One pass. Never panics; errors are logged and the watcher keeps going.
    pub fn tick(&mut self, state: &AppState) -> TickOutcome {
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
                match col.maybe_backup(backups, false) {
                    Ok(file) => backed_up = file.is_some(),
                    Err(err) if err.kind == AppErrorKind::NotImplemented => {}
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
        match result {
            Ok(outcome) => outcome,
            Err(err) if err.kind == AppErrorKind::NotFound => {
                self.profile = None; // nothing open (profile being switched or closed)
                idle
            }
            Err(err) => {
                eprintln!("periodic tasks: {}", err.message);
                idle
            }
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
    use athena_core::time::{FixedClock, TimestampMillis};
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
