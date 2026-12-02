//! Closing and quitting the main window (SYNC-ON-CLOSE-P).
//!
//! The main window's page holds every close request while it syncs, then destroys the window
//! itself (`features/sync/closeSync.ts`). The shell adds two things around that:
//!
//! * **Quit goes through the same close** (P2). Quit (menu, Cmd/Ctrl+Q) closes the main window
//!   instead of ending the app, so the page can sync first; once main is destroyed the app exits.
//!   The exit then closes the collection, waiting for any sync job still holding it
//!   (`AppState::close`), so a sync is never cut off under the collection.
//! * **A frozen page cannot keep the window open** (P3). Tauri prevents a close whenever the page
//!   listens for it, so a hung page would make the window unclosable. A close request that comes
//!   [`PING_AFTER`] or more after the first held one asks the page for a token; if neither that
//!   ping nor a newer one is answered within [`ANSWER_WITHIN`], the window is destroyed. A live
//!   page (one still syncing, a full sync included) always answers, so it is never destroyed
//!   from here. Nothing here cancels a job or touches the collection.

use std::sync::Mutex;
use std::time::{Duration, Instant};

/// How long after the first held close a further close request checks that the page is alive.
pub const PING_AFTER: Duration = Duration::from_secs(5);
/// How long the page has to answer a ping.
pub const ANSWER_WITHIN: Duration = Duration::from_secs(5);

/// The close and quit state of the main window. Pure: time is passed in.
#[derive(Debug, Default)]
pub struct CloseWatch {
    /// When the first close request still held by the page arrived.
    pending_since: Option<Instant>,
    /// The last ping token handed out (tokens start at 1).
    last_ping: u64,
    /// Every ping up to this token is answered or no longer matters.
    answered: u64,
    /// Quit was asked for: exit once main is destroyed.
    quitting: bool,
}

impl CloseWatch {
    /// A close request reached the main window. Returns a ping token to send to the page.
    pub fn close_requested(&mut self, now: Instant) -> Option<u64> {
        let _ = now;
        self.last_ping += 1;
        Some(self.last_ping)
    }

    /// The page answered ping `token` with `reply` (the JSON of the evaluated script).
    pub fn answered(&mut self, token: u64, reply: &str) {
        let _ = (token, reply);
    }

    /// Ping `token`'s answer time is over. Returns whether to destroy the window.
    pub fn deadline(&mut self, token: u64) -> bool {
        let _ = token;
        true
    }

    /// Quit was asked for.
    pub fn quit_requested(&mut self) {
        self.quitting = true;
    }

    /// The main window is gone. Returns whether the app should exit (a quit was pending).
    pub fn destroyed(&mut self) -> bool {
        false
    }
}

/// The script sent as ping `token`: a string literal, so its value is the token itself.
pub fn ping_script(token: u64) -> String {
    format!("'{}'", ping_value(token))
}

fn ping_value(token: u64) -> String {
    format!("close-ping-{token}")
}

/// Tauri-managed [`CloseWatch`].
#[derive(Debug, Default)]
pub struct Watch(pub Mutex<CloseWatch>);

#[cfg(test)]
mod tests {
    use super::*;

    fn reply(token: u64) -> String {
        serde_json::to_string(&ping_value(token)).unwrap()
    }

    fn at(t0: Instant, ms: u64) -> Instant {
        t0 + Duration::from_millis(ms)
    }

    #[test]
    fn the_first_close_never_pings() {
        let mut w = CloseWatch::default();
        assert_eq!(w.close_requested(Instant::now()), None);
    }

    #[test]
    fn a_second_close_within_five_seconds_does_not_ping() {
        let t0 = Instant::now();
        let mut w = CloseWatch::default();
        assert_eq!(w.close_requested(t0), None);
        assert_eq!(w.close_requested(at(t0, 4_999)), None);
    }

    #[test]
    fn a_close_five_seconds_after_the_first_held_one_pings() {
        let t0 = Instant::now();
        let mut w = CloseWatch::default();
        assert_eq!(w.close_requested(t0), None);
        assert!(w.close_requested(at(t0, 5_000)).is_some());
        // Every further close while still held checks again, with a new token.
        let a = w.close_requested(at(t0, 6_000)).unwrap();
        let b = w.close_requested(at(t0, 7_000)).unwrap();
        assert!(b > a);
    }

    /// The binding proof: a page that keeps answering (a long full sync) is never destroyed,
    /// however often the user closes.
    #[test]
    fn a_live_page_is_never_destroyed() {
        let t0 = Instant::now();
        let mut w = CloseWatch::default();
        let mut pings = 0;
        for i in 0..=100 {
            if let Some(token) = w.close_requested(at(t0, i * 6_000)) {
                pings += 1;
                w.answered(token, &reply(token));
                assert!(!w.deadline(token), "destroyed a live page at close {i}");
            }
        }
        assert_eq!(pings, 100, "every close after the first pings");
    }

    #[test]
    fn an_unanswered_ping_destroys() {
        let t0 = Instant::now();
        let mut w = CloseWatch::default();
        w.close_requested(t0);
        let token = w.close_requested(at(t0, 5_000)).unwrap();
        assert!(w.deadline(token));
    }

    #[test]
    fn a_newer_answer_covers_older_deadlines() {
        let t0 = Instant::now();
        let mut w = CloseWatch::default();
        w.close_requested(t0);
        let old = w.close_requested(at(t0, 5_000)).unwrap();
        let new = w.close_requested(at(t0, 6_000)).unwrap();
        w.answered(new, &reply(new));
        assert!(!w.deadline(old));
        assert!(!w.deadline(new));
        // An answer to an older ping does not cover a newer one.
        let newest = w.close_requested(at(t0, 7_000)).unwrap();
        w.answered(old, &reply(old));
        assert!(w.deadline(newest));
    }

    #[test]
    fn a_wrong_reply_is_not_an_answer() {
        let t0 = Instant::now();
        let mut w = CloseWatch::default();
        w.close_requested(t0);
        let token = w.close_requested(at(t0, 5_000)).unwrap();
        for wrong in [
            String::new(),
            "null".to_owned(),
            ping_value(token),
            reply(token + 1),
        ] {
            w.answered(token, &wrong);
        }
        assert!(w.deadline(token));
    }

    #[test]
    fn destroyed_resets_and_reports_a_quit() {
        let t0 = Instant::now();
        let mut w = CloseWatch::default();
        w.close_requested(t0);
        assert!(!w.destroyed(), "a plain close does not quit");
        // After the reset the next close is a first close again.
        assert_eq!(w.close_requested(at(t0, 10_000)), None);
        w.quit_requested();
        assert!(w.destroyed());
        assert!(!w.destroyed(), "the quit is reported once");
    }

    #[test]
    fn a_stale_deadline_after_destroy_does_nothing() {
        let t0 = Instant::now();
        let mut w = CloseWatch::default();
        w.close_requested(t0);
        let token = w.close_requested(at(t0, 5_000)).unwrap();
        w.destroyed();
        assert!(!w.deadline(token));
        // Not even once a new main window has a close held again.
        w.close_requested(at(t0, 20_000));
        assert!(!w.deadline(token));
    }

    #[test]
    fn the_ping_script_evaluates_to_its_token() {
        assert_eq!(ping_script(3), "'close-ping-3'");
        assert_eq!(reply(3), "\"close-ping-3\"");
    }
}
