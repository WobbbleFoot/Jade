//! Closing windows and quitting the app (SYNC-ON-CLOSE-P, OPTIONS-WINDOW b).
//!
//! The main window's page holds every close request while it syncs, then destroys the window
//! itself (`features/sync/closeSync.ts`). The shell adds two things around that:
//!
//! * **Quit goes through the same close** (P2). Quit (menu, Cmd/Ctrl+Q) closes the main window
//!   instead of ending the app, so the page can sync first; once main is destroyed the app exits.
//!   The exit then closes the collection, waiting for any sync job still holding it
//!   (`AppState::close`), so a sync is never cut off under the collection.
//! * **Quit asks the windows that can hold unsaved work first** ([`ASKED`], OPTIONS-WINDOW b), one
//!   at a time: it closes the first one open like its close button, so its page can ask
//!   (`platform/leave.ts`), and goes on once that window is destroyed, main last. "Keep Editing"
//!   drops the quit (`windows_cancel_quit`). Main destroyed on its own while a quit waits (its
//!   close sync ended) doesn't end the app under a window that still has to be asked.
//! * **A frozen page cannot keep the window open** (P3; main and the [`ASKED`] windows). Tauri prevents a close whenever the page
//!   listens for it, so a hung page would make the window unclosable. A close request that comes
//!   [`PING_AFTER`] or more after the first held one asks the page for a token; if neither that
//!   ping nor a newer one is answered within [`ANSWER_WITHIN`], the window is destroyed. A live
//!   page (one still syncing, a full sync included) always answers, so it is never destroyed
//!   from here. Nothing here cancels a job or touches the collection.
//! * **An incremental close sync finishes behind a hidden window** (SYNC-CLOSE-BG-b,
//!   A-SYNC-CLOSE-BG). The page asks for it (`windows_close_sync_background`) once its close sync
//!   has started and no full sync runs; the shell then hides main with the window-level hide only,
//!   so the page keeps running at full rate (the SYNC-CLOSE-BG-a probe), and arms a
//!   [`BACKGROUND_WATCHDOG`] that destroys main if it is still hidden then. Like the P3 backstop
//!   the watchdog cancels no job: the exit waits for a job still holding the collection, and the
//!   next launch shows what an interrupted close sync shows (the "failed" close record). Opening
//!   main again (second launch, macOS Dock, menu) cancels the close: main is shown and kept, its
//!   page is told (`close_sync_reopened`) and lets the sync finish in it, and a pending quit is
//!   dropped. A full sync starting brings main back with the overlay and the close goes on. Quit
//!   while hidden only marks the quit, so the app exits when the sync ends or the watchdog fires.
//!   On per OS in [`background_close_sync_on`]. Beginning a stay (with its hide), showing main
//!   (with the stay's end) and the watchdog's check all run on the event loop, whoever asks, so
//!   each happens wholly before or after the others (SYNC-CLOSE-BG-b-r2 item 2).
//!
//! Known limits of the background close sync: an OS shutdown, logout or an installer ends it early
//! (as it does the overlay); sleep freezes it; the profile lock stays held for up to 45 s while
//! the window is hidden, so a second launch where single-instance cannot reach the first (a
//! sandbox without D-Bus) gets "profile already open" for that long.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, Runtime, Window, WindowEvent};

use tauri_specta::Event;

use super::windows::label;
use crate::commands::windows::WindowKind;
use crate::events::CloseSyncReopenedEvent;

/// How long after the first held close a further close request checks that the page is alive.
pub const PING_AFTER: Duration = Duration::from_secs(5);
/// How long the page has to answer a ping.
pub const ANSWER_WITHIN: Duration = Duration::from_secs(5);
/// How long main may stay hidden for a background close sync before it is destroyed.
pub const BACKGROUND_WATCHDOG: Duration = Duration::from_secs(45);

/// Whether `os` (`std::env::consts::OS`) runs the close sync behind a hidden window. Evidence:
/// macOS probe 47101988077 (+ r1/r2) PASS; Windows A-WIN-CLOSE-SYNC-ON (47195268114, 10/10 and
/// CPU load PASS); Linux the local WebKitGTK probe (PROBE-LINUX-XVFB follow-up). Any other OS
/// keeps the overlay.
pub fn background_close_sync_on(os: &str) -> bool {
    matches!(os, "macos" | "windows" | "linux")
}

/// [`background_close_sync_on`] for this build's OS.
pub fn background_close_sync() -> bool {
    background_close_sync_on(std::env::consts::OS)
}

/// The windows besides main whose page can hold unsaved work, in the order Quit asks them. Each
/// may call `windows_cancel_quit` (capability_lock.rs).
pub const ASKED: [WindowKind; 4] = [
    WindowKind::DeckOptions,
    WindowKind::Add,
    WindowKind::NoteTypes,
    // Its inspector saves by itself, shortly after the last key; only a failed save asks.
    WindowKind::Browse,
];

/// The close requests one window's page is holding, and the pings sent to it. Pure: time is
/// passed in.
#[derive(Debug, Default)]
pub struct Held {
    /// When the first close request still held by the page arrived.
    pending_since: Option<Instant>,
    /// The last ping token handed out (tokens start at 1).
    last_ping: u64,
    /// Every ping up to this token is answered or no longer matters.
    answered: u64,
}

impl Held {
    /// A close request reached the window. Returns a ping token to send to the page when this
    /// request comes [`PING_AFTER`] or more after the first one the page still holds.
    pub fn requested(&mut self, now: Instant) -> Option<u64> {
        let since = *self.pending_since.get_or_insert(now);
        if now.duration_since(since) < PING_AFTER {
            return None;
        }
        self.last_ping += 1;
        Some(self.last_ping)
    }

    /// The page answered ping `token` with `reply` (the JSON of the evaluated script). Only the
    /// exact token counts, and it also covers every older ping.
    pub fn answered(&mut self, token: u64, reply: &str) {
        let value = serde_json::from_str::<String>(reply).ok();
        if value.as_deref() == Some(ping_value(token).as_str()) {
            self.answered = self.answered.max(token);
        }
    }

    /// Ping `token`'s answer time is over. Returns whether to destroy the window: only when
    /// neither it nor a newer ping was answered (pings to a destroyed window count as answered).
    pub fn deadline(&self, token: u64) -> bool {
        token > self.answered
    }

    /// The next close request is a first one again (no ping at once), and no ping sent so far
    /// can destroy the window any more.
    fn over(&mut self) {
        self.pending_since = None;
        self.answered = self.last_ping;
    }
}

/// The close state of every watched window, and the quit. Pure: time is passed in.
#[derive(Debug, Default)]
pub struct CloseWatch {
    /// Main's held close.
    main: Held,
    /// The held closes of the [`ASKED`] windows.
    asked: HashMap<WindowKind, Held>,
    /// Quit was asked for: exit once the asked windows and main are destroyed.
    quitting: bool,
    /// Main is hidden for a background close sync: (watchdog token, since when).
    background: Option<(u64, Instant)>,
    /// The last background watchdog token handed out (tokens start at 1).
    bg_gen: u64,
    /// How many times main was destroyed: a hide asked for before a destroy must not start a
    /// background stay after it.
    destroys: u64,
}

impl CloseWatch {
    /// The held close of `kind` (main, or one of the [`ASKED`] windows).
    pub fn held(&mut self, kind: WindowKind) -> &mut Held {
        if kind == WindowKind::Main {
            &mut self.main
        } else {
            self.asked.entry(kind).or_default()
        }
    }

    /// [`Held::requested`] for main.
    #[cfg(test)]
    pub fn close_requested(&mut self, now: Instant) -> Option<u64> {
        self.main.requested(now)
    }

    /// [`Held::answered`] for main.
    #[cfg(test)]
    pub fn answered(&mut self, token: u64, reply: &str) {
        self.main.answered(token, reply);
    }

    /// [`Held::deadline`] for main.
    #[cfg(test)]
    pub fn deadline(&self, token: u64) -> bool {
        self.main.deadline(token)
    }

    /// The user kept `kind` open when it asked about unsaved work: that close is over, and so is
    /// a quit that was waiting for it.
    pub fn cancel_quit(&mut self, kind: WindowKind) {
        self.quitting = false;
        self.held(kind).over();
    }

    /// An [`ASKED`] window is gone. Returns whether a quit goes on now (it stays marked).
    pub fn asked_destroyed(&mut self, kind: WindowKind) -> bool {
        self.held(kind).over();
        self.quitting
    }

    /// Quit was asked for. Returns whether to close main now: false while it is hidden for a
    /// background close sync, which ends (or is ended by the watchdog) on its own.
    pub fn quit(&mut self) -> bool {
        self.quitting = true;
        self.background.is_none()
    }

    /// How many times main was destroyed so far; read before looking up the window to hide.
    pub fn destroys(&self) -> u64 {
        self.destroys
    }

    /// Main is about to be hidden for a background close sync. Returns the watchdog's token, or
    /// `None` when main was destroyed since `seen_destroys` ([`Self::destroys`] read before main
    /// was looked up): a stay begun for a window already gone could destroy a later main.
    pub fn entered_background(&mut self, now: Instant, seen_destroys: u64) -> Option<u64> {
        if seen_destroys != self.destroys {
            return None;
        }
        self.bg_gen += 1;
        self.background = Some((self.bg_gen, now));
        Some(self.bg_gen)
    }

    /// Main is on screen again. Returns whether this ended a background stay; then the close is
    /// over: a pending quit is dropped, because the user came back (D1), and the next close is a
    /// first close again (r2 item 3).
    pub fn left_background(&mut self) -> bool {
        let left = self.background.take().is_some();
        if left {
            self.quitting = false;
            self.close_over();
        }
        left
    }

    /// Hiding main failed: background stay `token` never began (a pending quit stays).
    pub fn hide_failed(&mut self, token: u64) {
        if matches!(self.background, Some((current, _)) if current == token) {
            self.background = None;
        }
    }

    /// The page gave the window back (a full sync started while hidden, or destroying failed): a
    /// pending quit is dropped, the window being on screen again (r1 finding 7).
    pub fn close_given_back(&mut self) {
        self.quitting = false;
        self.close_over();
    }

    /// Restarts the held close's timing: the next close request is a first one again (no ping at
    /// once), and no ping sent so far can destroy main any more. Runs when main is destroyed, when
    /// a reopen ends a background stay (the close is cancelled), and when the page gives main back
    /// ([`Self::close_given_back`]): after a refused destroy, or when a full sync starts while main
    /// is hidden (T3). In the T3 case the close goes on under the overlay; the P3 backstop starts
    /// again from the next close request.
    fn close_over(&mut self) {
        self.main.over();
    }

    /// Whether a quit waits for main to be destroyed.
    #[cfg(test)]
    pub fn quit_pending(&self) -> bool {
        self.quitting
    }

    /// Whether main is hidden for a background close sync.
    #[cfg(test)]
    pub fn in_background(&self) -> bool {
        self.background.is_some()
    }

    /// Whether watchdog `token` should destroy main at `now`: still the same background stay,
    /// [`BACKGROUND_WATCHDOG`] or more after it began.
    pub fn background_expired(&self, token: u64, now: Instant) -> bool {
        matches!(self.background, Some((current, since))
            if current == token && now.duration_since(since) >= BACKGROUND_WATCHDOG)
    }

    /// The main window is gone. Returns, once, whether the app should exit (a quit was pending).
    pub fn destroyed(&mut self) -> bool {
        self.close_over();
        self.background = None;
        self.destroys += 1;
        std::mem::take(&mut self.quitting)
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
pub struct Watch(Mutex<CloseWatch>);

/// Runs `f` on the managed watch; `None` when it is not managed or poisoned.
fn with_watch<R: Runtime, T>(
    app: &AppHandle<R>,
    f: impl FnOnce(&mut CloseWatch) -> T,
) -> Option<T> {
    let watch = app.try_state::<Watch>()?;
    let mut guard = watch.0.lock().ok()?;
    Some(f(&mut guard))
}

fn main_window<R: Runtime>(app: &AppHandle<R>) -> Option<tauri::WebviewWindow<R>> {
    app.get_webview_window(label(WindowKind::Main))
}

/// What [`request_quit`] did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Quit {
    /// No window is left to ask or close: the app exits now.
    Exits,
    /// This window was asked to close first; the quit goes on once it is destroyed.
    Asks(WindowKind),
    /// Main is hidden for a background close sync: the quit is marked and main is left alone.
    WaitsForBackground,
    /// Main was asked to close like its close button.
    ClosesMain,
}

/// Quit (menu item, Cmd/Ctrl+Q): closes the [`ASKED`] windows one at a time, then the main window,
/// each like its close button, so its page can ask or sync first, and exits once main is
/// destroyed. With no window to close there is nothing to wait for.
pub fn request_quit<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Quit> {
    next_quit_step(app, None)
}

/// Marks the quit and closes the next window. `gone` is being destroyed right now: Tauri still
/// lists it while its event runs.
fn next_quit_step<R: Runtime>(app: &AppHandle<R>, gone: Option<WindowKind>) -> tauri::Result<Quit> {
    let close_main = with_watch(app, CloseWatch::quit);
    let open = |kind: WindowKind| {
        (gone != Some(kind))
            .then(|| app.get_webview_window(label(kind)))
            .flatten()
    };
    for kind in ASKED {
        if let Some(window) = open(kind) {
            // Bring it forward so its question is seen.
            let _ = window.unminimize();
            let _ = window.set_focus();
            window.close()?;
            return Ok(Quit::Asks(kind));
        }
    }
    let Some(main) = open(WindowKind::Main) else {
        app.exit(0);
        return Ok(Quit::Exits);
    };
    if close_main == Some(false) {
        // Hidden for a background close sync: its end (or the watchdog) destroys main, then exits.
        return Ok(Quit::WaitsForBackground);
    }
    // Bring it forward so the "Syncing before closing" overlay is seen.
    let _ = main.unminimize();
    let _ = main.set_focus();
    main.close()?;
    Ok(Quit::ClosesMain)
}

/// "Keep Editing" in window `caller` (`windows_cancel_quit`): a quit waiting for it is dropped,
/// so closing main later doesn't end the app.
pub fn cancel_quit<R: Runtime>(app: &AppHandle<R>, caller: &str) {
    if let Some(kind) = watched(caller) {
        with_watch(app, |w| w.cancel_quit(kind));
    }
}

/// The watched window with this label: main or one of [`ASKED`].
fn watched(window: &str) -> Option<WindowKind> {
    std::iter::once(WindowKind::Main)
        .chain(ASKED)
        .find(|kind| label(*kind) == window)
}

/// `on_window_event` hook of every window: watches the held closes of main and the [`ASKED`]
/// windows, and takes a quit to its next step.
pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    let Some(kind) = watched(window.label()) else {
        return;
    };
    let app = window.app_handle();
    match event {
        WindowEvent::CloseRequested { .. } => {
            let token = with_watch(app, |w| w.held(kind).requested(Instant::now()));
            if let Some(Some(token)) = token {
                ping(app, kind, token);
            }
        }
        WindowEvent::Destroyed => {
            if let Some(Err(err)) = window_destroyed(app, kind) {
                eprintln!("could not go on quitting after {kind:?} closed: {err}");
            }
        }
        _ => {}
    }
}

/// Window `kind` is gone: resets its watch and, when a quit waits, takes the next step.
pub(crate) fn window_destroyed<R: Runtime>(
    app: &AppHandle<R>,
    kind: WindowKind,
) -> Option<tauri::Result<Quit>> {
    let quitting = with_watch(app, |w| match kind {
        WindowKind::Main => w.destroyed(),
        _ => w.asked_destroyed(kind),
    });
    (quitting == Some(true)).then(|| next_quit_step(app, Some(kind)))
}

/// Asks the page of `kind` for `token` and destroys the window if no answer covers it in time.
/// `eval_with_callback` only queues the script (wry's `tracing` feature is off), so this never
/// waits on the page.
fn ping<R: Runtime>(app: &AppHandle<R>, kind: WindowKind, token: u64) {
    if let Some(window) = app.get_webview_window(label(kind)) {
        let answers = app.clone();
        let sent = window.eval_with_callback(ping_script(token), move |reply| {
            with_watch(&answers, |w| w.held(kind).answered(token, &reply));
        });
        if let Err(err) = sent {
            eprintln!("could not ask the {kind:?} window's page to answer: {err}");
        }
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(ANSWER_WITHIN);
        if with_watch(&app, |w| w.held(kind).deadline(token)) == Some(true)
            && let Some(window) = app.get_webview_window(label(kind))
        {
            eprintln!("the {kind:?} window's page did not answer a close; closing it");
            if let Err(err) = window.destroy() {
                eprintln!("could not close the {kind:?} window: {err}");
            }
        }
    });
}

/// Whether main is hidden for a background close sync.
#[cfg(test)]
pub fn in_background<R: Runtime>(app: &AppHandle<R>) -> bool {
    with_watch(app, |w| w.in_background()) == Some(true)
}

/// Whether a quit waits for main to be destroyed.
#[cfg(test)]
pub fn quit_pending<R: Runtime>(app: &AppHandle<R>) -> bool {
    with_watch(app, |w| w.quit_pending()) == Some(true)
}

/// Starts a background stay with no window hidden (a stale one, as a lost race leaves).
#[cfg(test)]
pub fn stale_background<R: Runtime>(app: &AppHandle<R>) {
    with_watch(app, |w| w.entered_background(Instant::now(), w.destroys()));
}

/// Starts a background stay (no window hidden) and arms its watchdog to wake after `delay` with
/// a clock [`BACKGROUND_WATCHDOG`] ahead: the watchdog finds the stay expired. The clock adds to
/// `now` instead of starting the stay 45 s in the past, which `Instant` cannot express on a host
/// up for less than that (SYNC-CLOSE-BG-b-mac).
#[cfg(test)]
pub fn arm_expired_watchdog<R: Runtime>(app: &AppHandle<R>, delay: Duration) -> Option<u64> {
    let token =
        with_watch(app, |w| w.entered_background(Instant::now(), w.destroys())).flatten()?;
    spawn_watchdog_after(app, token, delay, || Instant::now() + BACKGROUND_WATCHDOG);
    Some(token)
}

/// Main is on screen again: `open_or_focus(Main)` calls it once main is shown or created. When
/// this ends a background stay (the user came back: second launch, Dock, menu), the close is
/// cancelled: the watchdog is disarmed, a pending quit is dropped, and main's page is told
/// (`close_sync_reopened`) so it keeps the window and lets the sync finish in it.
pub fn left_background<R: Runtime>(app: &AppHandle<R>) {
    if with_watch(app, CloseWatch::left_background) == Some(true)
        && let Err(err) = CloseSyncReopenedEvent.emit_to(app, label(WindowKind::Main))
    {
        eprintln!("could not tell the main window it was opened again: {err}");
    }
}

/// The page of window `caller` asks to run its close sync hidden (`background`), or to be shown
/// again. Returns true only when main is now hidden for a background close sync: never for
/// another window, when the switch is off for this OS, or when hiding failed.
pub fn close_sync_background<R: Runtime>(
    app: &AppHandle<R>,
    caller: &str,
    background: bool,
) -> tauri::Result<bool> {
    if caller != label(WindowKind::Main) {
        return Ok(false);
    }
    if background {
        // The stay begins and main hides in one step on the event loop (SYNC-CLOSE-BG-b-r2 item
        // 2): a `Reopen` there comes before both or after both, never between them.
        return super::windows::on_loop(app, |app| begin_background(app).is_some());
    }
    super::windows::open_or_focus(app, WindowKind::Main)?;
    with_watch(app, CloseWatch::close_given_back);
    Ok(false)
}

/// Hides main for a background close sync and arms the watchdog. `None` (nothing changed) when
/// the switch is off for this OS, there is no main window, or hiding failed.
fn begin_background<R: Runtime>(app: &AppHandle<R>) -> Option<u64> {
    begin_background_with(app, main_window)
}

/// [`begin_background`] with the main-window lookup passed in, so a test can destroy main during
/// the lookup.
pub(crate) fn begin_background_with<R: Runtime>(
    app: &AppHandle<R>,
    find_main: impl FnOnce(&AppHandle<R>) -> Option<tauri::WebviewWindow<R>>,
) -> Option<u64> {
    if !background_close_sync() {
        return None;
    }
    // The destroy count first: a main destroyed after this (during the lookup) is caught by
    // `entered_background`, and no stay begins for it.
    let seen = with_watch(app, |w| w.destroys())?;
    let main = find_main(app)?;
    let token = with_watch(app, |w| w.entered_background(Instant::now(), seen)).flatten()?;
    // The window-level hide only: the webview itself stays visible to the OS, so it is not
    // throttled (research HIDDEN-WEBVIEW2-WINDOWS).
    if let Err(err) = main.hide() {
        eprintln!("could not hide the main window for its close sync: {err}");
        with_watch(app, |w| w.hide_failed(token));
        return None;
    }
    spawn_watchdog(app, token);
    Some(token)
}

/// Destroys main [`BACKGROUND_WATCHDOG`] after it was hidden, unless it was shown or destroyed
/// since. Cancels no job: the exit waits for one still holding the collection.
fn spawn_watchdog<R: Runtime>(app: &AppHandle<R>, token: u64) {
    spawn_watchdog_after(app, token, BACKGROUND_WATCHDOG, Instant::now);
}

/// [`spawn_watchdog`] waking after `delay` and reading the time from `now` (a test cannot wait
/// 45 s).
fn spawn_watchdog_after<R: Runtime>(
    app: &AppHandle<R>,
    token: u64,
    delay: Duration,
    now: impl FnOnce() -> Instant + Send + 'static,
) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(delay);
        // The check and the destroy run on the event-loop thread, ordered with `Reopen` and menu
        // events: a reopen handled first disarms this watchdog before it looks.
        let on_loop = app.clone();
        let scheduled = app.run_on_main_thread(move || watchdog_fire(&on_loop, token, now()));
        if let Err(err) = scheduled {
            eprintln!("could not check the hidden main window's close sync: {err}");
        }
    });
}

/// The watchdog's decision: destroys main when stay `token` is still running and expired at `now`.
fn watchdog_fire<R: Runtime>(app: &AppHandle<R>, token: u64, now: Instant) {
    if with_watch(app, |w| w.background_expired(token, now)) == Some(true)
        && let Some(main) = main_window(app)
    {
        eprintln!("the close sync did not end in time behind the hidden window; closing it");
        if let Err(err) = main.destroy() {
            eprintln!("could not close the main window: {err}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reply(token: u64) -> String {
        serde_json::to_string(&ping_value(token)).unwrap()
    }

    fn at(t0: Instant, ms: u64) -> Instant {
        t0 + Duration::from_millis(ms)
    }

    /// Enters a background stay with no destroy in between.
    fn enter(w: &mut CloseWatch, now: Instant) -> u64 {
        let seen = w.destroys();
        w.entered_background(now, seen).expect("no destroy since")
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
        assert!(w.quit());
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

    // ── quitting past unsaved work (OPTIONS-WINDOW b) ──

    /// Each window has its own hold: a hung Add page is pinged and destroyed, main is not.
    #[test]
    fn every_asked_window_is_pinged_on_its_own() {
        for kind in ASKED {
            let t0 = Instant::now();
            let mut w = CloseWatch::default();
            assert_eq!(w.held(kind).requested(t0), None);
            assert_eq!(w.held(kind).requested(at(t0, 4_999)), None);
            let token = w.held(kind).requested(at(t0, 5_000)).expect("pinged");
            assert!(w.held(kind).deadline(token), "{kind:?}: no answer destroys");
            assert_eq!(w.close_requested(at(t0, 5_000)), None, "main's first close");
            w.held(kind).answered(token, &reply(token));
            assert!(!w.held(kind).deadline(token), "{kind:?}: a live page stays");
        }
    }

    /// A busy page answers late, but inside its five seconds: it stays. When the user then keeps
    /// editing, the hold starts over: the next close is a first one, and only one held five
    /// seconds after that is pinged again.
    #[test]
    fn a_late_answer_keeps_the_window_and_keep_editing_starts_a_fresh_hold() {
        for kind in ASKED {
            let t0 = Instant::now();
            let mut w = CloseWatch::default();
            w.held(kind).requested(t0);
            let token = w.held(kind).requested(at(t0, 6_000)).expect("pinged");
            // Pinged at 6.0 s, answered at 10.9 s, judged at 11.0 s.
            w.held(kind).answered(token, &reply(token));
            assert!(
                !w.held(kind).deadline(token),
                "{kind:?}: destroyed a live page"
            );
            w.cancel_quit(kind);
            assert_eq!(w.held(kind).requested(at(t0, 30_000)), None, "{kind:?}");
            assert_eq!(w.held(kind).requested(at(t0, 34_999)), None, "{kind:?}");
            let next = w
                .held(kind)
                .requested(at(t0, 35_000))
                .expect("pinged again");
            assert!(next > token && w.held(kind).deadline(next), "{kind:?}");
        }
    }

    #[test]
    fn a_quit_goes_on_when_an_asked_window_is_gone() {
        let mut w = CloseWatch::default();
        assert!(!w.asked_destroyed(WindowKind::Add), "a plain close");
        w.quit();
        assert!(w.asked_destroyed(WindowKind::DeckOptions));
        assert!(w.asked_destroyed(WindowKind::Add), "the mark stays");
        assert!(w.destroyed());
    }

    /// "Keep Editing", in any window: no quit any more, and the next close is a first one.
    #[test]
    fn keeping_a_window_drops_the_quit_and_its_pings() {
        for kind in ASKED.into_iter().chain([WindowKind::Main]) {
            let t0 = Instant::now();
            let mut w = CloseWatch::default();
            w.quit();
            w.held(kind).requested(t0);
            let token = w.held(kind).requested(at(t0, 5_000)).expect("pinged");
            w.cancel_quit(kind);
            assert!(!w.quit_pending(), "{kind:?}");
            assert!(!w.held(kind).deadline(token), "{kind:?}: a stale ping");
            assert_eq!(w.held(kind).requested(at(t0, 20_000)), None, "{kind:?}");
            assert!(!w.destroyed(), "closing main later does not quit");
        }
    }

    // ── background close sync (SYNC-CLOSE-BG-b) ──

    #[test]
    fn entering_background_hands_out_fresh_tokens() {
        let t0 = Instant::now();
        let mut w = CloseWatch::default();
        assert!(!w.in_background());
        let a = enter(&mut w, t0);
        assert!(w.in_background());
        w.left_background();
        let b = enter(&mut w, at(t0, 1_000));
        assert!(a >= 1 && b > a, "{a} then {b}");
    }

    #[test]
    fn the_watchdog_fires_only_after_45_s_while_still_in_background() {
        let t0 = Instant::now();
        let mut w = CloseWatch::default();
        let token = enter(&mut w, t0);
        assert!(!w.background_expired(token, t0));
        assert!(!w.background_expired(token, at(t0, 44_999)));
        assert!(w.background_expired(token, at(t0, 45_000)));
        assert!(w.background_expired(token, at(t0, 90_000)));
    }

    #[test]
    fn leaving_background_disarms_the_watchdog() {
        let t0 = Instant::now();
        let mut w = CloseWatch::default();
        let token = enter(&mut w, t0);
        w.left_background();
        assert!(!w.in_background());
        assert!(!w.background_expired(token, at(t0, 60_000)));
    }

    #[test]
    fn a_stale_watchdog_does_nothing() {
        let t0 = Instant::now();
        let mut w = CloseWatch::default();
        let tok1 = enter(&mut w, t0);
        w.left_background();
        let tok2 = enter(&mut w, at(t0, 10_000));
        // The first stay's watchdog wakes at 45 s and later: the stay now running is not its own.
        assert!(!w.background_expired(tok1, at(t0, 45_000)));
        assert!(!w.background_expired(tok1, at(t0, 100_000)));
        assert!(!w.background_expired(tok2, at(t0, 54_999)));
        assert!(w.background_expired(tok2, at(t0, 55_000)));
    }

    #[test]
    fn destroyed_clears_background() {
        let t0 = Instant::now();
        let mut w = CloseWatch::default();
        let token = enter(&mut w, t0);
        w.destroyed();
        assert!(!w.in_background());
        assert!(!w.background_expired(token, at(t0, 60_000)));
    }

    #[test]
    fn quit_while_in_background_waits() {
        let t0 = Instant::now();
        let mut w = CloseWatch::default();
        assert!(w.quit(), "a visible main is closed now");
        w.destroyed();
        enter(&mut w, t0);
        assert!(
            !w.quit(),
            "a hidden main is not closed again: its sync ends it"
        );
        assert!(
            w.in_background(),
            "quit leaves the stay and its watchdog alone"
        );
        assert!(w.destroyed(), "the quit is honoured once main is gone");
    }

    /// The watchdog is the last resort: the page's own bound (limit + grace) must end an
    /// incremental close sync well before it fires.
    #[test]
    fn watchdog_outlasts_the_page_bound() {
        let ts = include_str!("../../../src/features/sync/closeSync.ts");
        let ms = |name: &str| -> u64 {
            let prefix = format!("export const {name} = ");
            let line = ts
                .lines()
                .find(|l| l.starts_with(&prefix))
                .unwrap_or_else(|| panic!("{name} not found in closeSync.ts"));
            line[prefix.len()..]
                .trim_end_matches(';')
                .replace('_', "")
                .parse()
                .unwrap()
        };
        let page = ms("CLOSE_SYNC_LIMIT_MS") + ms("CLOSE_SYNC_GRACE_MS");
        assert!(BACKGROUND_WATCHDOG > Duration::from_millis(page) + Duration::from_secs(5));
    }

    #[test]
    fn background_close_sync_switch_per_os() {
        for os in ["macos", "windows", "linux"] {
            assert!(background_close_sync_on(os), "{os}");
        }
        for os in ["freebsd", "openbsd", "android", "ios", ""] {
            assert!(!background_close_sync_on(os), "{os}");
        }
        assert_eq!(
            background_close_sync(),
            background_close_sync_on(std::env::consts::OS)
        );
    }

    /// A-WIN-CLOSE-SYNC-ON: the window-level hide only. Hiding the webview itself (WebView2
    /// `IsVisible=false`), suspending it or lowering its memory level would let it be throttled or
    /// frozen mid-sync; so could changing its background throttling here.
    #[test]
    fn close_uses_window_hide_only() {
        let src = include_str!("close.rs");
        let code = src.split("#[cfg(test)]\nmod tests").next().unwrap();
        for banned in [
            ["try", "_suspend"].concat(),
            ["Try", "Suspend"].concat(),
            ["memory", "_usage"].concat(),
            ["Memory", "Usage"].concat(),
            ["background", "_throttling"].concat(),
            [".webview", "()"].concat(),
            ["as_ref()", ".hide"].concat(),
            ["Webview", "::hide"].concat(),
        ] {
            assert!(!code.contains(&banned), "close.rs uses {banned}");
        }
        assert_eq!(code.matches(".hide()").count(), 1, "one hide: main.hide()");
        assert!(code.contains("main.hide()"));
    }

    // ── fix round 1 (SYNC-CLOSE-BG-b-r1) ──

    /// D1: the user brought main back (second launch, Dock, menu) while it was hidden. The stay
    /// ends, its watchdog is disarmed, a pending quit is dropped (the user came back), and the
    /// change is reported once so the page can be told.
    #[test]
    fn reopening_while_hidden_ends_the_stay_and_drops_a_pending_quit() {
        let t0 = Instant::now();
        let mut w = CloseWatch::default();
        let token = enter(&mut w, t0);
        assert!(!w.quit(), "quit while hidden waits");
        assert!(w.left_background(), "the stay ended now");
        assert!(!w.in_background());
        assert!(!w.background_expired(token, at(t0, 60_000)));
        assert!(!w.quit_pending(), "the user came back: no quit any more");
        assert!(!w.destroyed(), "closing main later does not quit");
        assert!(
            !w.left_background(),
            "showing a visible main changes nothing"
        );
    }

    /// D1: showing main when it is not hidden keeps a quit that is going through the overlay.
    #[test]
    fn showing_a_visible_main_keeps_a_pending_quit() {
        let mut w = CloseWatch::default();
        assert!(w.quit());
        assert!(!w.left_background());
        assert!(w.quit_pending());
    }

    /// D2, one order: main is destroyed before the hide it asked for is recorded. That stay
    /// must not start, or its watchdog could destroy a later main.
    #[test]
    fn a_destroy_before_the_hide_starts_no_background() {
        let t0 = Instant::now();
        let mut w = CloseWatch::default();
        let seen = w.destroys();
        w.destroyed();
        assert_eq!(w.entered_background(t0, seen), None);
        assert!(!w.in_background());
        // A hide asked for after that destroy (a new main) starts normally.
        let seen = w.destroys();
        assert!(w.entered_background(t0, seen).is_some());
    }

    /// D2, the other order: the hide is recorded first, then main is destroyed.
    #[test]
    fn a_destroy_after_the_hide_ends_the_background() {
        let t0 = Instant::now();
        let mut w = CloseWatch::default();
        let token = enter(&mut w, t0);
        w.destroyed();
        assert!(!w.in_background());
        assert!(!w.background_expired(token, at(t0, 60_000)));
    }

    /// Finding 7: the page gives main back after a refused destroy: a quit waiting for that
    /// close is dropped, so a later close does not end the app.
    #[test]
    fn the_page_giving_main_back_drops_a_pending_quit() {
        let mut w = CloseWatch::default();
        assert!(w.quit());
        w.close_given_back();
        assert!(!w.quit_pending());
        assert!(!w.destroyed());
    }

    // ── fix round 2 (SYNC-CLOSE-BG-b-r2) ──

    /// Item 3: a reopen cancels the close, so the next close is a first close again (no ping at
    /// once), and a ping still waiting from the cancelled close destroys nothing. The same when
    /// the page gives the window back.
    #[test]
    fn a_cancelled_close_leaves_no_ping_behind() {
        let t0 = Instant::now();
        let mut w = CloseWatch::default();
        assert_eq!(w.close_requested(t0), None);
        let stale = w
            .close_requested(at(t0, 5_000))
            .expect("a held close pings");
        enter(&mut w, at(t0, 6_000));
        assert!(w.left_background(), "the reopen ended the stay");
        assert!(
            !w.deadline(stale),
            "a ping of the cancelled close destroyed main"
        );
        assert_eq!(
            w.close_requested(at(t0, 20_000)),
            None,
            "the first close after a reopen pinged at once"
        );
        let pending = w
            .close_requested(at(t0, 25_000))
            .expect("a held close pings");
        w.close_given_back();
        assert!(
            !w.deadline(pending),
            "a ping of the given-back close destroyed main"
        );
        assert_eq!(
            w.close_requested(at(t0, 40_000)),
            None,
            "the first close after a give-back pinged at once"
        );
    }

    /// Item 3: showing a main that is not hidden (a held close with the overlay) is no reopen:
    /// the held close keeps its timing, so a frozen page can still be closed.
    #[test]
    fn showing_a_visible_main_keeps_the_held_close() {
        let t0 = Instant::now();
        let mut w = CloseWatch::default();
        assert_eq!(w.close_requested(t0), None);
        assert!(!w.left_background());
        assert!(w.close_requested(at(t0, 5_000)).is_some());
    }
}
