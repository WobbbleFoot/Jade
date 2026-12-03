//! Hidden-window IPC probe (SYNC-CLOSE-BG-a). Does a hidden window's page keep its IPC round-trips
//! and the events Rust sends it? The close-time sync in the background (SYNC-CLOSE-BG-b) hides the
//! main window and lets its page finish the sync, so it needs both.
//!
//! One window, `Builder<Wry>` with `tauri::test::mock_context` and in-memory assets (the pattern
//! of `src/shell/webview_proof.rs`). Its page reports "ready" first, then loops `probe_sleep` (3 s
//! in Rust, like a sync job), receives an event every 2 s and runs a 1 s `setTimeout` chain, and
//! reports each through `probe_seen` with its own `performance.now()`. The event is a
//! `webview.eval` call, which is the transport `emit` uses (tauri-2.12.7
//! `src/webview/mod.rs:2230`); `plugin:event|listen` itself is refused under the mock context's
//! authority (`src/ipc/authority.rs:462`). Phases: wait up to 60 s for the page's first "ready"
//! (a cold WebView2 on a slow runner took about 31 s, CI run 47179653411), then 5 s visible, 45 s
//! hidden (the length of the -b watchdog), 5 s visible again.
//!
//! Exit codes: 0 pass; 1 STALL, a gap of more than 10 s between IPC round-trips or between events
//! while hidden, or a run that never reached the end of the hidden phase (timer gaps are printed
//! only); 2 the 175 s watchdog (the run, or the app's exit, did not end); 3 the app, its window or
//! the `--cpu-load` processes could not start; 4 the window did not hide (`hide()` failed or
//! `is_visible()` was not `Ok(false)` after it); 5 the event loop ended before the phases did;
//! 6 SLOW START, the page did not report "ready" within 60 s, so no hidden phase ran (a STALL
//! therefore always means a live page went quiet while hidden); 64 a bad argument.
//!
//! The output lists every report as `rust/page` ms (Rust receipt time since launch / the page's
//! `performance.now()`): small page gaps with large Rust gaps mean late IPC, large gaps on both
//! sides a frozen renderer. The table ends with `SUMMARY <PASS|STALL|SLOW_START> ready_ms <ms|->
//! hidden_gaps_ms <ipc> <event> <timer>`, which the CI loop reads (the exit code decides).
//!
//! The table also says whether the page saw `visibilitychange` → hidden. It does not decide the
//! verdict: WebView2 keeps a hidden window's page "visible" (no event, full-rate timers), and
//! SYNC-CLOSE-BG-b uses the same `hide()`.
//!
//! ```text
//! cargo run -p jade-app --example hidden_ipc_probe                          # the default
//! cargo run -p jade-app --example hidden_ipc_probe -- --throttling disabled # macOS 14+ policy
//! cargo run -p jade-app --example hidden_ipc_probe -- --self-test-stall     # must exit 1
//! cargo run -p jade-app --example hidden_ipc_probe -- --cpu-load            # busy cores while hidden
//! ```
//!
//! `--self-test-stall` stops the events and makes `probe_sleep` take 12 s while hidden, so a run
//! shows that the check can fail. `--cpu-load` starts one busy process per core (this binary with
//! `--burn <ms>`, which spins and then exits by itself) for the hidden phase: the renderer
//! priority and EcoQoS risk of a busy laptop.
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::time::{Duration, Instant};

use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};
use tauri::utils::config::{AppDirectoriesOverride, BackgroundThrottlingPolicy};
use tauri::{Assets, Builder, Runtime, State, WebviewUrl, WebviewWindowBuilder, Wry};

const START_TIMEOUT: Duration = Duration::from_secs(60);
const READY_POLL: Duration = Duration::from_millis(20);
const VISIBLE: Duration = Duration::from_secs(5);
const HIDDEN: Duration = Duration::from_secs(45);
const MAX_GAP_MS: u128 = 10_000;
/// The longest run (start timeout and the three phases, 115 s) plus 60 s to exit.
const WATCHDOG: Duration = Duration::from_secs(175);
const SLEEP: Duration = Duration::from_secs(3);
const STALLED_SLEEP: Duration = Duration::from_secs(12);
const EVENT_EVERY: Duration = Duration::from_secs(2);
const EXIT_PASS: i32 = 0;
const EXIT_STALL: i32 = 1;
const EXIT_WATCHDOG: i32 = 2;
const EXIT_START: i32 = 3;
const EXIT_NOT_HIDDEN: i32 = 4;
const EXIT_EARLY_END: i32 = 5;
const EXIT_SLOW_START: i32 = 6;
const EXIT_USAGE: i32 = 64;

const PAGE: &str = r#"<!doctype html><html><head><meta charset="utf-8"><title>probe</title></head>
<body><script>
"use strict";
const I = window.__TAURI_INTERNALS__;
const seen = (kind) => I.invoke("probe_seen", { kind, page: performance.now() }).catch(() => {});
window.__probeEvent = () => seen("event");
document.addEventListener("visibilitychange", () => seen("visibility-" + document.visibilityState));
seen("ready");
const tick = () => { seen("timer"); setTimeout(tick, 1000); };
setTimeout(tick, 1000);
(async () => {
  for (;;) {
    try { await I.invoke("probe_sleep"); await seen("ipc"); }
    catch (e) { await seen("ipc-error"); await new Promise((r) => setTimeout(r, 1000)); }
  }
})();
</script></body></html>"#;

struct PageAssets;

impl<R: Runtime> Assets<R> for PageAssets {
    fn get(&self, key: &AssetKey) -> Option<std::borrow::Cow<'_, [u8]>> {
        (key.as_ref() == "/index.html").then_some(std::borrow::Cow::Borrowed(PAGE.as_bytes()))
    }
    fn iter(&self) -> Box<AssetsIter<'_>> {
        Box::new(std::iter::once((
            std::borrow::Cow::Borrowed("/index.html"),
            std::borrow::Cow::Borrowed(PAGE.as_bytes()),
        )))
    }
    fn csp_hashes(&self, _html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        Box::new(std::iter::empty())
    }
}

/// One report from the page: what, when Rust received it (ms since start), and the page's own
/// `performance.now()` when it sent it (none for reports Rust makes itself).
struct Report {
    kind: String,
    at: u128,
    page: Option<f64>,
}

impl Report {
    /// `rust/page` in whole ms, `-` for a missing page time.
    fn times(&self) -> String {
        match self.page {
            Some(page) => format!("{}/{page:.0}", self.at),
            None => format!("{}/-", self.at),
        }
    }
}

/// How a run ended, judged from the reports and phase marks.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Verdict {
    Pass,
    Stall,
    SlowStart,
}

impl Verdict {
    fn code(self) -> i32 {
        match self {
            Verdict::Pass => EXIT_PASS,
            Verdict::Stall => EXIT_STALL,
            Verdict::SlowStart => EXIT_SLOW_START,
        }
    }

    /// The word on the SUMMARY line.
    fn label(self) -> &'static str {
        match self {
            Verdict::Pass => "PASS",
            Verdict::Stall => "STALL",
            Verdict::SlowStart => "SLOW_START",
        }
    }
}

/// What the page reported, by Rust receipt time (ms since start), and the phase boundaries.
struct Probe {
    start: Instant,
    stall: bool,
    cpu_load: bool,
    hidden: AtomicBool,
    /// When the page's first "ready" report arrived, ms since start.
    ready: OnceLock<u128>,
    seen: Mutex<Vec<Report>>,
    /// (hidden at, shown again at, ended at), ms since start.
    phases: Mutex<[u128; 3]>,
}

impl Probe {
    fn now(&self) -> u128 {
        self.start.elapsed().as_millis()
    }

    /// Waits up to `timeout` for the page's first "ready" and returns its time; the visible
    /// phase starts then, so a slow page start can never eat into the hidden phase.
    fn wait_ready(&self, timeout: Duration) -> Option<u128> {
        let until = Instant::now() + timeout;
        loop {
            if let Some(at) = self.ready.get() {
                return Some(*at);
            }
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return None;
            }
            std::thread::sleep(READY_POLL.min(left));
        }
    }

    fn record(&self, kind: String, page: Option<f64>) {
        let at = self.now();
        self.seen
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push(Report { kind, at, page });
    }

    /// Count and largest gap of `kind` in `[from, to]`, the boundaries counting as points.
    /// Reports can be stored out of order (`probe_seen` reads the clock before the lock), so the
    /// times are sorted; a window that ends before it starts has no gap.
    fn stats(&self, kind: &str, from: u128, to: u128) -> (usize, u128) {
        let seen = self.seen.lock().unwrap_or_else(PoisonError::into_inner);
        let mut times: Vec<u128> = seen
            .iter()
            .filter(|r| r.kind == kind && (from..=to).contains(&r.at))
            .map(|r| r.at)
            .collect();
        times.sort_unstable();
        let mut gap = 0;
        let mut last = from;
        for t in times.iter().copied().chain([to]) {
            gap = gap.max(t.saturating_sub(last));
            last = t;
        }
        (times.len(), gap)
    }

    /// The observation table and the verdict. A page that never reported ready is a SLOW START
    /// (no phase ran). A phase mark that was never reached (0) ends at "now", and a run that
    /// never got to show is a STALL.
    fn report(&self, throttling: &str) -> (String, Verdict) {
        let [hide, show, end] = *self.phases.lock().unwrap_or_else(PoisonError::into_inner);
        let ready = self.ready.get().copied();
        let now = self.now();
        let reached = |mark: u128| if mark == 0 { now } else { mark };
        let (hide_at, show_at, end_at) = (reached(hide), reached(show), reached(end));
        let mark = |m: Option<u128>| m.map_or_else(|| "-".to_owned(), |m| m.to_string());
        let unless_zero = |m: u128| (m != 0).then_some(m);
        let version = tauri::webview_version().unwrap_or_else(|e| format!("unknown ({e})"));
        let mut out = format!(
            "hidden_ipc_probe, {}, webview {version}, throttling {throttling}, self-test-stall {}, \
             cpu-load {}\n\
             marks (rust ms): ready {}, hidden {}, shown {}, end {} (start timeout {} s)\n\
             | phase | ms | ipc | events | timer | largest gap ms (ipc / event / timer) |\n\
             |---|---|---|---|---|---|\n",
            std::env::consts::OS,
            self.stall,
            self.cpu_load,
            mark(ready),
            mark(unless_zero(hide)),
            mark(unless_zero(show)),
            mark(unless_zero(end)),
            START_TIMEOUT.as_secs(),
        );
        let mut stalled = hide == 0 || show == 0;
        let mut hidden_gaps = (0, 0, 0);
        for (name, from, to) in [
            ("visible", ready.unwrap_or(0), hide_at),
            ("hidden", hide_at, show_at),
            ("visible again", show_at, end_at),
        ] {
            let (ipc, ipc_gap) = self.stats("ipc", from, to);
            let (ev, ev_gap) = self.stats("event", from, to);
            let (timer, timer_gap) = self.stats("timer", from, to);
            out.push_str(&format!(
                "| {name} | {} | {ipc} | {ev} | {timer} | {ipc_gap} / {ev_gap} / {timer_gap} |\n",
                to.saturating_sub(from)
            ));
            if name == "hidden" {
                hidden_gaps = (ipc_gap, ev_gap, timer_gap);
                stalled |= ipc_gap > MAX_GAP_MS || ev_gap > MAX_GAP_MS;
            }
        }
        let mut seen = self.seen.lock().unwrap_or_else(PoisonError::into_inner);
        seen.sort_by_key(|r| r.at);
        for kind in ["ipc", "event", "timer"] {
            let times: Vec<String> = seen
                .iter()
                .filter(|r| r.kind == kind)
                .map(Report::times)
                .collect();
            out.push_str(&format!("{kind} (rust/page ms): {}\n", times.join(" ")));
        }
        let other: Vec<String> = seen
            .iter()
            .filter(|r| !matches!(r.kind.as_str(), "ipc" | "event" | "timer"))
            .map(|r| format!("{} {}", r.kind, r.times()))
            .collect();
        out.push_str(&format!(
            "other reports (kind rust/page ms): {}\n",
            other.join(", ")
        ));
        // The page starts visible, so any "hidden" report means it saw the hide.
        let saw_hidden = seen.iter().any(|r| r.kind == "visibility-hidden");
        out.push_str(&format!(
            "page saw hidden: {} ({}, visibilitychange; informational)\n",
            if saw_hidden { "yes" } else { "no" },
            std::env::consts::OS
        ));
        let verdict = if ready.is_none() {
            out.push_str(&format!(
                "RESULT: SLOW START (the page did not report ready within {} s, so no hidden \
                 phase ran; not a STALL)\n",
                START_TIMEOUT.as_secs()
            ));
            Verdict::SlowStart
        } else if show == 0 {
            out.push_str("RESULT: STALL (the run never reached the end of the hidden phase)\n");
            Verdict::Stall
        } else if stalled {
            out.push_str("RESULT: STALL (an IPC or event gap over 10 s while hidden)\n");
            Verdict::Stall
        } else {
            out.push_str("RESULT: PASS\n");
            Verdict::Pass
        };
        let (ipc_gap, ev_gap, timer_gap) = hidden_gaps;
        out.push_str(&format!(
            "SUMMARY {} ready_ms {} hidden_gaps_ms {ipc_gap} {ev_gap} {timer_gap}\n",
            verdict.label(),
            mark(ready)
        ));
        (out, verdict)
    }
}

#[tauri::command]
async fn probe_sleep(state: State<'_, Arc<Probe>>) -> Result<(), String> {
    let wait = if state.stall && state.hidden.load(Ordering::SeqCst) {
        STALLED_SLEEP
    } else {
        SLEEP
    };
    tauri::async_runtime::spawn_blocking(move || std::thread::sleep(wait))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn probe_seen(kind: String, page: Option<f64>, state: State<'_, Arc<Probe>>) {
    if kind == "ready" {
        let at = state.now();
        state.ready.get_or_init(|| at);
    }
    state.record(kind, page);
}

fn usage() -> ! {
    eprintln!(
        "usage: hidden_ipc_probe [--throttling disabled] [--self-test-stall] [--cpu-load] \
         (internal: --burn <ms>)"
    );
    std::process::exit(EXIT_USAGE);
}

fn main() {
    let mut throttling = "default".to_owned();
    let mut stall = false;
    let mut cpu_load = false;
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--self-test-stall" => stall = true,
            "--cpu-load" => cpu_load = true,
            "--throttling" if args.next().as_deref() == Some("disabled") => {
                throttling = "disabled".to_owned();
            }
            "--burn" => match args.next().and_then(|ms| ms.parse().ok()) {
                Some(ms) => {
                    burn(Duration::from_millis(ms));
                    std::process::exit(EXIT_PASS);
                }
                None => usage(),
            },
            _ => usage(),
        }
    }
    let dir = std::env::temp_dir().join(format!("jade-hidden-ipc-probe-{}", std::process::id()));
    let code = run(&dir, &throttling, stall, cpu_load);
    remove_temp(&dir);
    std::process::exit(code);
}

/// Removes the probe's app directories; a directory that was never created is fine.
fn remove_temp(dir: &Path) {
    match std::fs::remove_dir_all(dir) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
            eprintln!("could not remove {}: {e}", dir.display());
        }
        _ => {}
    }
}

/// Keeps one core busy for `length`, then returns (the `--cpu-load` child processes).
fn burn(length: Duration) {
    let until = Instant::now() + length;
    let mut n = 0_u64;
    while Instant::now() < until {
        for _ in 0..100_000 {
            n = std::hint::black_box(n.wrapping_add(1));
        }
    }
}

/// One busy process per core, each this binary with `--burn`, so it ends by itself after
/// `length` even if the probe dies. A spawn error stops the ones already started.
fn start_load(length: Duration) -> std::io::Result<Vec<Child>> {
    let exe = std::env::current_exe()?;
    let cores = std::thread::available_parallelism().map_or(2, std::num::NonZero::get);
    let mut children = Vec::with_capacity(cores);
    for _ in 0..cores {
        let child = Command::new(&exe)
            .args(["--burn", &length.as_millis().to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
        match child {
            Ok(child) => children.push(child),
            Err(e) => {
                stop_load(children);
                return Err(e);
            }
        }
    }
    Ok(children)
}

/// Ends the busy processes; one that already ended on its own is fine.
fn stop_load(children: Vec<Child>) {
    for mut child in children {
        // kill() fails only when the child has already exited; wait() then reaps it.
        let _ = child.kill();
        let _ = child.wait();
    }
}

fn run(dir: &Path, throttling: &str, stall: bool, cpu_load: bool) -> i32 {
    let mut context = tauri::test::mock_context::<Wry, _>(PageAssets);
    context.config_mut().identifier = "org.example.hidden-ipc-probe".to_owned();
    context.config_mut().app.app_directories_override =
        Some(AppDirectoriesOverride::Root(dir.to_path_buf()));

    let probe = Arc::new(Probe {
        start: Instant::now(),
        stall,
        cpu_load,
        hidden: AtomicBool::new(false),
        ready: OnceLock::new(),
        seen: Mutex::new(Vec::new()),
        phases: Mutex::new([0; 3]),
    });
    let app = match Builder::<Wry>::default()
        .manage(Arc::clone(&probe))
        .invoke_handler(tauri::generate_handler![probe_sleep, probe_seen])
        .build(context)
    {
        Ok(app) => app,
        Err(e) => {
            eprintln!("could not build the app: {e}");
            return EXIT_START;
        }
    };
    let mut builder = WebviewWindowBuilder::new(&app, "main", WebviewUrl::App("index.html".into()))
        .title("hidden ipc probe");
    if throttling == "disabled" {
        builder = builder.background_throttling(BackgroundThrottlingPolicy::Disabled);
    }
    let window = match builder.build() {
        Ok(window) => window,
        Err(e) => {
            eprintln!("could not open the window: {e}");
            return EXIT_START;
        }
    };

    let done = Arc::new(AtomicBool::new(false));
    // Events every 2 s until the run ends (none while hidden under --self-test-stall).
    let (ev_window, ev_probe, ev_done) = (window.clone(), Arc::clone(&probe), Arc::clone(&done));
    std::thread::spawn(move || {
        while !ev_done.load(Ordering::SeqCst) {
            std::thread::sleep(EVENT_EVERY);
            if ev_probe.stall && ev_probe.hidden.load(Ordering::SeqCst) {
                continue;
            }
            if let Err(e) = ev_window.eval("window.__probeEvent && window.__probeEvent()") {
                // Listed under "other reports"; the missing event shows as a gap.
                ev_probe.record(format!("eval-error: {e}"), None);
            }
        }
    });
    // The phases, then a normal exit; main reads the verdict from the table. A run that ends
    // early says why here: (exit code, the line printed after the table).
    let abort: Arc<Mutex<Option<(i32, String)>>> = Arc::new(Mutex::new(None));
    let (ph_probe, ph_done, ph_abort, handle) = (
        Arc::clone(&probe),
        Arc::clone(&done),
        Arc::clone(&abort),
        app.handle().clone(),
    );
    std::thread::spawn(move || {
        let mark = |i: usize| {
            let at = ph_probe.now();
            ph_probe
                .phases
                .lock()
                .unwrap_or_else(PoisonError::into_inner)[i] = at;
        };
        let stop = |code: i32, line: String| {
            *ph_abort.lock().unwrap_or_else(PoisonError::into_inner) = Some((code, line));
            ph_done.store(true, Ordering::SeqCst);
            handle.exit(code);
        };
        if ph_probe.wait_ready(START_TIMEOUT).is_none() {
            stop(
                EXIT_SLOW_START,
                format!(
                    "SLOW START: no ready report within {} s",
                    START_TIMEOUT.as_secs()
                ),
            );
            return;
        }
        std::thread::sleep(VISIBLE);
        let hid = match (window.hide(), window.is_visible()) {
            (Err(e), _) => Err(format!("hide() failed: {e}")),
            (Ok(()), Ok(false)) => Ok(()),
            (Ok(()), Ok(true)) => Err("is_visible() is still true after hide()".to_owned()),
            (Ok(()), Err(e)) => Err(format!("is_visible() failed after hide(): {e}")),
        };
        if let Err(why) = hid {
            stop(EXIT_NOT_HIDDEN, format!("NOT HIDDEN: {why}"));
            return;
        }
        ph_probe.hidden.store(true, Ordering::SeqCst);
        mark(0);
        let load = if ph_probe.cpu_load {
            match start_load(HIDDEN) {
                Ok(load) => {
                    ph_probe.record(format!("cpu-load {} processes", load.len()), None);
                    load
                }
                Err(e) => {
                    stop(
                        EXIT_START,
                        format!("NO LOAD: could not start --cpu-load: {e}"),
                    );
                    return;
                }
            }
        } else {
            Vec::new()
        };
        std::thread::sleep(HIDDEN);
        stop_load(load);
        if let Err(e) = window.show() {
            eprintln!("show() failed (the last phase is not really visible): {e}");
        }
        ph_probe.hidden.store(false, Ordering::SeqCst);
        mark(1);
        std::thread::sleep(VISIBLE);
        mark(2);
        ph_done.store(true, Ordering::SeqCst);
        handle.exit(EXIT_PASS);
    });
    // The watchdog prints what it has and ends the process, even if the event loop is stuck or
    // never handles the exit (so it waits for run_return, not for the phases).
    let returned = Arc::new(AtomicBool::new(false));
    let (wd_probe, wd_returned, wd_throttling, wd_dir) = (
        Arc::clone(&probe),
        Arc::clone(&returned),
        throttling.to_owned(),
        dir.to_path_buf(),
    );
    std::thread::spawn(move || {
        std::thread::sleep(WATCHDOG);
        if !wd_returned.load(Ordering::SeqCst) {
            println!(
                "{}WATCHDOG: the run did not end within {} s",
                wd_probe.report(&wd_throttling).0,
                WATCHDOG.as_secs()
            );
            remove_temp(&wd_dir);
            std::process::exit(EXIT_WATCHDOG);
        }
    });

    let code = app.run_return(|_, _| {});
    returned.store(true, Ordering::SeqCst);
    let (table, verdict) = probe.report(throttling);
    println!("{table}");
    if let Some((code, line)) = abort.lock().unwrap_or_else(PoisonError::into_inner).take() {
        println!("{line}");
        return code;
    }
    match code {
        EXIT_PASS if !done.load(Ordering::SeqCst) => {
            println!("EARLY END: the event loop ended before the phases did");
            EXIT_EARLY_END
        }
        EXIT_PASS => verdict.code(),
        other => other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A probe that started `ago` before now, whose page was ready at 0, with these reports
    /// (no page times) and phase marks.
    fn probe(ago: Duration, seen: &[(&str, u128)], phases: [u128; 3]) -> Probe {
        Probe {
            start: Instant::now().checked_sub(ago).unwrap_or_else(Instant::now),
            stall: false,
            cpu_load: false,
            hidden: AtomicBool::new(false),
            ready: OnceLock::from(0),
            seen: Mutex::new(
                seen.iter()
                    .map(|(k, t)| Report {
                        kind: (*k).to_owned(),
                        at: *t,
                        page: None,
                    })
                    .collect(),
            ),
            phases: Mutex::new(phases),
        }
    }

    /// A full-rate page between `from` and `to`: IPC every 3 s, events every 2 s, timer every 1 s.
    fn full_rate(from: u128, to: u128) -> Vec<(&'static str, u128)> {
        let mut seen = every("ipc", from, to, 3000);
        seen.extend(every("event", from, to, 2000));
        seen.extend(every("timer", from, to, 1000));
        seen
    }

    /// Reports every `step` ms in `[from, to)`.
    fn every(kind: &'static str, from: u128, to: u128, step: usize) -> Vec<(&'static str, u128)> {
        (from..to).step_by(step).map(|t| (kind, t)).collect()
    }

    #[test]
    fn reveals_bug_out_of_order_reports_underflow_the_gap() {
        // probe_seen reads now() before it takes the lock, so 3000 can be stored before 2000.
        let p = probe(Duration::ZERO, &[("ipc", 3000), ("ipc", 2000)], [0; 3]);
        // Sorted: 0 → 2000 → 3000 → 5000, largest gap 2000.
        assert_eq!(p.stats("ipc", 0, 5000), (2, 2000));
    }

    #[test]
    fn reveals_bug_a_window_ending_before_it_starts_underflows() {
        // The watchdog's report before show: the hidden window is [hide, 0].
        let p = probe(Duration::ZERO, &[], [0; 3]);
        assert_eq!(p.stats("ipc", 5000, 0), (0, 0));
    }

    #[test]
    fn reveals_bug_watchdog_before_show_is_a_stall() {
        // Hidden from 5 s, never shown again; IPC and events at full rate meanwhile.
        let mut seen = every("ipc", 5000, 20_000, 3000);
        seen.extend(every("event", 5000, 20_000, 2000));
        let p = probe(Duration::from_secs(20), &seen, [5000, 0, 0]);
        let (table, verdict) = p.report("default");
        assert_eq!(
            verdict,
            Verdict::Stall,
            "a run that never reached show must be a STALL:\n{table}"
        );
    }

    #[test]
    fn reveals_bug_a_page_that_never_got_ready_is_a_stall() {
        // CI run 47179653411: the page script started late. Now the probe never hides before
        // ready; a page that is not ready in time ends the run before any phase (marks 0).
        let p = Probe {
            ready: OnceLock::new(),
            ..probe(Duration::from_secs(60), &[], [0; 3])
        };
        let (table, verdict) = p.report("default");
        assert_eq!(verdict, Verdict::SlowStart, "{table}");
        assert_eq!(verdict.code(), 6);
        assert!(table.contains("RESULT: SLOW START"), "{table}");
    }

    #[test]
    fn reveals_bug_the_visible_phase_starts_before_the_page_is_ready() {
        let p = Probe {
            ready: OnceLock::new(),
            ..probe(Duration::ZERO, &[], [0; 3])
        };
        let started = Instant::now();
        assert_eq!(p.wait_ready(Duration::from_millis(200)), None);
        assert!(started.elapsed() >= Duration::from_millis(200));

        let p = Probe {
            ready: OnceLock::from(1234),
            ..probe(Duration::ZERO, &[], [0; 3])
        };
        assert_eq!(p.wait_ready(Duration::from_millis(200)), Some(1234));
    }

    #[test]
    fn reveals_bug_report_has_no_per_report_times() {
        let p = probe(Duration::from_secs(60), &[], [5000, 50_000, 55_000]);
        p.seen
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .extend([
                Report {
                    kind: "timer".to_owned(),
                    at: 6000,
                    page: Some(5950.4),
                },
                Report {
                    kind: "timer".to_owned(),
                    at: 7001,
                    page: Some(6951.0),
                },
                Report {
                    kind: "ready".to_owned(),
                    at: 1200,
                    page: Some(150.0),
                },
            ]);
        let (table, _) = p.report("default");
        assert!(
            table
                .lines()
                .any(|l| l == "timer (rust/page ms): 6000/5950 7001/6951"),
            "{table}"
        );
        assert!(table.contains("ready 1200/150"), "{table}");
    }

    #[test]
    fn reveals_bug_report_has_no_summary_line() {
        let p = probe(
            Duration::from_secs(60),
            &full_rate(0, 55_000),
            [5000, 50_000, 55_000],
        );
        let (table, verdict) = p.report("default");
        assert_eq!(verdict, Verdict::Pass, "{table}");
        // A whole line: the CI loop reads it with `grep '^SUMMARY '`.
        assert!(
            table
                .lines()
                .any(|l| l == "SUMMARY PASS ready_ms 0 hidden_gaps_ms 3000 2000 1000"),
            "{table}"
        );
    }

    #[test]
    fn a_live_page_that_goes_quiet_while_hidden_is_a_stall() {
        // Ready at 1 s, full rate while visible, nothing once hidden: the real STALL.
        let p = Probe {
            ready: OnceLock::from(1000),
            ..probe(
                Duration::from_secs(60),
                &full_rate(1000, 6000),
                [6000, 51_000, 56_000],
            )
        };
        let (table, verdict) = p.report("default");
        assert_eq!(verdict, Verdict::Stall, "{table}");
        assert!(
            table
                .lines()
                .any(|l| l.starts_with("SUMMARY STALL ready_ms 1000 hidden_gaps_ms 45000 ")),
            "{table}"
        );
    }

    #[test]
    fn report_says_whether_the_page_saw_hidden() {
        let saw = probe(
            Duration::from_secs(60),
            &[("visibility-hidden", 5100), ("visibility-visible", 50_100)],
            [5000, 50_000, 55_000],
        );
        let (table, _) = saw.report("default");
        assert!(table.contains("page saw hidden: yes"), "{table}");

        let blind = probe(Duration::from_secs(60), &[], [5000, 50_000, 55_000]);
        let (table, _) = blind.report("default");
        assert!(table.contains("page saw hidden: no"), "{table}");
    }
}
