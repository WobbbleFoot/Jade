//! Webview motion probe (WEBVIEW-MOTION-PROBE, A-NAV-JITTER). How smooth is a screen change in
//! the real Tauri webview on this OS? The owner sees jitter when moving between Today and Decks;
//! this measures the frame times of the same kind of change outside the app, so the designer can
//! tell what the engine gives and what the app costs.
//!
//! One window (1280×800, focused, visible), `Builder<Wry>` with `tauri::test::mock_context` and an
//! in-memory page (the pattern of `hidden_ipc_probe.rs`). The page mirrors the app frame in its
//! dark scheme (`app/src/design/theme.css:432-436,500-598`, `tokens.css:166-181,261-293,540-555`):
//! a black page with a fixed full-window tint layer (the app's `--tint-image` stops at
//! `--tint-opacity` 0.1, like `PageTint`), `:root` out of the view transition and the `screen`
//! group clipped and not animated, a fixed 52 px translucent toolbar whose `backdrop-filter` (and
//! `-webkit-`) `saturate(180%) blur(20px)` is toggled by a class, and a `<main>` of 20 elements in
//! `data-enter` groups 1/2/3 that rise in (opacity 0 and 8 px, 240 ms `cubic-bezier(0.2,0.8,0.2,1)`, delays
//! 0/30/60 ms). One change replaces main's children inside a `requestAnimationFrame` callback and
//! records every rAF delta from that trigger frame until 400 ms later (240 + 60 + 100), then idles
//! 200 ms. Scenarios: `idle` (1 s of rAF; p50 is the refresh interval), `blur` (10 changes, toolbar
//! blurred), `noblur` (10 changes, no blur) and `vt_blur` (10 changes in
//! `document.startViewTransition`, 120 ms out / 240 ms in, measured until `finished` + 100 ms; only
//! where the engine has view transitions).
//!
//! The page reports `probe_info` first (view transitions, `CSS.supports` for both backdrop-filter
//! spellings, visibility, focus, prefers-reduced-motion, devicePixelRatio, inner size, user agent);
//! `window.onerror` and unhandled rejections report through `probe_info` with an `error`. Rust
//! waits up to 60 s for the info (or an error) and then up to 60 s for `probe_done`.
//!
//! Exit codes: 0 complete (under `--self-test-jank`: jank seen in every change of blur, noblur and,
//! with view transitions, vt_blur);
//! 1 incomplete, a page error, or jank not seen under the self-test; 2 the 150 s watchdog; 3 the
//! app or its window could not start; 5 the event loop ended before the run did (the window was
//! closed); 6 SLOW START, no page info within 60 s; 64 a bad argument.
//!
//! The output is a header (OS, webview version, page info, on Linux the
//! `WEBKIT_DISABLE_COMPOSITING_MODE` / `WEBKIT_DISABLE_DMABUF_RENDERER` values), a markdown table
//! per scenario and a last line `SUMMARY os=… webview=… vt=… rm=…
//! idle=p50/p95/max/over33/frames/worst,…/changes_over blur=… noblur=… vt_blur=… selftest=on|off`
//! (`-` for a scenario that was not measured, `rm` the page's prefers-reduced-motion), which CI
//! copies into the step summary. Percentiles are nearest-rank; `over33` counts deltas strictly
//! over 33 ms (a dropped frame at 60 Hz); `worst,…` is each change's worst delta in order (`-` for
//! a change with no valid delta) and `changes_over` how many changes had one over 33 ms (idle's 1 s
//! window counts as one change).
//!
//! ```text
//! cargo run -p jade-app --example webview_motion_probe                    # the measurement
//! cargo run -p jade-app --example webview_motion_probe -- --self-test-jank # must exit 0 with jank
//! ```
//!
//! `--self-test-jank` makes the page busy-wait 50 ms on every other frame during a change, so a run
//! shows that the measurement can see jank on this engine: every change of every change scenario
//! must have a delta over 33 ms (exit 1 "JANK NOT SEEN" otherwise, naming the counts).
use std::fmt::Write as _;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use serde::Deserialize;
use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};
use tauri::utils::config::AppDirectoriesOverride;
use tauri::{Assets, Builder, Runtime, State, WebviewUrl, WebviewWindowBuilder, Wry};

const START_TIMEOUT: Duration = Duration::from_secs(60);
const DONE_TIMEOUT: Duration = Duration::from_secs(60);
const POLL: Duration = Duration::from_millis(20);
/// The start and done timeouts (120 s) plus 30 s to exit.
const WATCHDOG: Duration = Duration::from_secs(150);
/// A frame delta over this is a dropped frame at 60 Hz.
const JANK_MS: f64 = 33.0;
const SCENARIOS: [&str; 4] = ["idle", "blur", "noblur", "vt_blur"];
const EXIT_COMPLETE: i32 = 0;
const EXIT_FAILED: i32 = 1;
const EXIT_WATCHDOG: i32 = 2;
const EXIT_START: i32 = 3;
const EXIT_EARLY_END: i32 = 5;
const EXIT_SLOW_START: i32 = 6;
const EXIT_USAGE: i32 = 64;

const PAGE: &str = r#"<!doctype html><html><head><meta charset="utf-8"><title>probe</title><style>
:root {
  color-scheme: dark; font: 15px/1.4 system-ui, sans-serif; view-transition-name: none;
  --tint-glaukos: #6fa39b; --tint-gold: #d2ac47; --tint-olive: #8c9a4e;
}
html, body { margin: 0; min-height: 100%; }
body { color: #e8ece9; background-color: #000; }
.tint {
  position: fixed; inset: 0; z-index: -1; pointer-events: none; opacity: 0.1;
  background-image:
    radial-gradient(90% 75% at 0% 0%, var(--tint-glaukos),
      color-mix(in srgb, var(--tint-glaukos) 62%, transparent) 25%,
      color-mix(in srgb, var(--tint-glaukos) 30%, transparent) 45%,
      color-mix(in srgb, var(--tint-glaukos) 9%, transparent) 62%, transparent 76%),
    radial-gradient(70% 60% at 100% 0%, var(--tint-gold),
      color-mix(in srgb, var(--tint-gold) 62%, transparent) 25%,
      color-mix(in srgb, var(--tint-gold) 30%, transparent) 45%,
      color-mix(in srgb, var(--tint-gold) 9%, transparent) 62%, transparent 76%),
    radial-gradient(100% 70% at 55% 100%, var(--tint-olive),
      color-mix(in srgb, var(--tint-olive) 62%, transparent) 25%,
      color-mix(in srgb, var(--tint-olive) 30%, transparent) 45%,
      color-mix(in srgb, var(--tint-olive) 9%, transparent) 62%, transparent 76%);
}
header {
  position: fixed; inset: 0 0 auto 0; height: 52px; z-index: 1;
  display: flex; align-items: center; padding: 0 16px;
  background: color-mix(in srgb, #1d1d1f 72%, transparent);
  border-bottom: 1px solid rgb(255 255 255 / 0.08);
}
header.blur {
  backdrop-filter: saturate(180%) blur(20px);
  -webkit-backdrop-filter: saturate(180%) blur(20px);
}
main {
  padding: 72px 24px 24px; display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px;
  view-transition-name: screen;
}
main h1 { grid-column: 1 / -1; margin: 0; font-size: 28px; }
main p { grid-column: 1 / -1; margin: 0; color: #a9b3ad; }
.tile {
  height: 96px; padding: 12px; border-radius: 12px;
  background: rgb(255 255 255 / 0.06); border: 1px solid rgb(255 255 255 / 0.1);
  box-shadow: 0 1px 2px rgb(0 0 0 / 0.3);
}
[data-enter] { animation: rise 240ms cubic-bezier(0.2, 0.8, 0.2, 1) both; }
[data-enter="2"] { animation-delay: 30ms; }
[data-enter="3"] { animation-delay: 60ms; }
@keyframes rise { from { opacity: 0; translate: 0 8px; } }
::view-transition-group(screen) { overflow: clip; animation: none; }
::view-transition-old(screen) { animation: fade-out 120ms cubic-bezier(0.4, 0, 0.6, 1) both; }
::view-transition-new(screen) { animation: fade-in 240ms cubic-bezier(0.2, 0.8, 0.2, 1) both; }
@keyframes fade-out { to { opacity: 0; } }
@keyframes fade-in { from { opacity: 0; } }
</style></head>
<body><div class="tint" aria-hidden="true"></div><header>Toolbar</header><main></main><script>
"use strict";
const I = window.__TAURI_INTERNALS__;
const call = (cmd, args) => I.invoke(cmd, args);
const fail = (e) => call("probe_info", { error: String((e && (e.stack || e.message)) || e) }).catch(() => {});
window.onerror = (msg, src, line, col, err) => { fail(err || msg + " at " + line + ":" + col); };
window.addEventListener("unhandledrejection", (ev) => fail(ev.reason));
const raf = () => new Promise((r) => requestAnimationFrame(r));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const busy = (ms) => { const end = performance.now() + ms; while (performance.now() < end) {} };
const header = document.querySelector("header");
const main = document.querySelector("main");
const SETTLE = 240 + 60 + 100;
let screen = 0;
function fill() {
  screen += 1;
  const h = document.createElement("h1");
  h.dataset.enter = "1";
  h.textContent = "Screen " + screen;
  const p = document.createElement("p");
  p.dataset.enter = "2";
  p.textContent = "18 decks, " + (screen * 7) % 300 + " cards due today";
  const els = [h, p];
  for (let i = 0; i < 18; i += 1) {
    const d = document.createElement("div");
    d.className = "tile";
    d.dataset.enter = "3";
    d.textContent = "Deck " + (screen * 18 + i);
    els.push(d);
  }
  main.replaceChildren(...els);
}
// rAF deltas from the trigger frame t0 until stop(t) (a 3 s cap); under the self-test a 50 ms
// busy-wait on every other frame.
async function frames(t0, stop, jank) {
  const d = [];
  let last = t0;
  for (let i = 0; ; i += 1) {
    const t = await raf();
    d.push(t - last);
    last = t;
    if (jank && i % 2 === 0) busy(50);
    if (stop(t) || t - t0 > 3000) return d;
  }
}
async function change(jank) {
  const t0 = await raf();
  fill();
  return frames(t0, (t) => t >= t0 + SETTLE, jank);
}
async function vtChange(jank) {
  const t0 = await raf();
  const vt = document.startViewTransition(fill);
  let end = Infinity;
  vt.finished.catch(() => {}).finally(() => { end = performance.now() + 100; });
  return frames(t0, (t) => t >= end, jank);
}
(async () => {
  const vt = typeof document.startViewTransition === "function";
  const info = {
    vt,
    backdrop: CSS.supports("backdrop-filter", "blur(1px)"),
    webkitBackdrop: CSS.supports("-webkit-backdrop-filter", "blur(1px)"),
    visibility: document.visibilityState,
    focus: document.hasFocus(),
    reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
    dpr: window.devicePixelRatio,
    width: window.innerWidth,
    height: window.innerHeight,
    ua: navigator.userAgent,
  };
  const jank = await call("probe_info", { info });
  fill();
  await sleep(500);
  const t0 = await raf();
  await call("probe_frames", { scenario: "idle", deltas: await frames(t0, (t) => t >= t0 + 1000, false) });
  const runs = [["blur", true, change], ["noblur", false, change]];
  if (vt) runs.push(["vt_blur", true, vtChange]);
  for (const [scenario, blur, run] of runs) {
    header.classList.toggle("blur", blur);
    await sleep(200);
    for (let i = 0; i < 10; i += 1) {
      await call("probe_frames", { scenario, deltas: await run(jank) });
      await sleep(200);
    }
  }
  await call("probe_done");
})().catch(fail);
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

/// Frame-time statistics of a series of deltas, in ms (nearest-rank percentiles).
#[derive(Debug, Clone, Copy, PartialEq)]
struct FrameStats {
    p50: f64,
    p95: f64,
    max: f64,
    /// Deltas strictly over [`JANK_MS`].
    over_33: usize,
    frames: usize,
}

impl FrameStats {
    /// `p50/p95/max/over33/frames`, the SUMMARY form.
    fn compact(&self) -> String {
        format!(
            "{:.1}/{:.1}/{:.1}/{}/{}",
            self.p50, self.p95, self.max, self.over_33, self.frames
        )
    }
}

/// The statistics of `deltas`, ignoring non-finite and negative ones; `None` when none is left.
fn frame_stats(deltas: &[f64]) -> Option<FrameStats> {
    let mut sorted: Vec<f64> = deltas
        .iter()
        .copied()
        .filter(|d| d.is_finite() && *d >= 0.0)
        .collect();
    sorted.sort_by(f64::total_cmp);
    let n = sorted.len();
    let max = *sorted.last()?;
    // Nearest rank: the smallest value with at least p % of the values at or below it. n ≥ 1
    // here (`last()?` above), so the clamped index is always in bounds.
    let rank = |p: usize| sorted[(p * n).div_ceil(100).clamp(1, n) - 1];
    Some(FrameStats {
        p50: rank(50),
        p95: rank(95),
        max,
        over_33: sorted.iter().filter(|d| **d > JANK_MS).count(),
        frames: n,
    })
}

/// Each change's worst delta, in order (`None` for a change with no valid delta, so there is one
/// entry per change), and how many of those are over [`JANK_MS`]: whether the dropped frames hit
/// one change or many.
fn change_worsts(changes: &[Vec<f64>]) -> (Vec<Option<f64>>, usize) {
    let worsts: Vec<Option<f64>> = changes
        .iter()
        .map(|c| frame_stats(c).map(|s| s.max))
        .collect();
    let over = worsts.iter().flatten().filter(|w| **w > JANK_MS).count();
    (worsts, over)
}

/// One scenario: the statistics of all its deltas, and each change's worst delta.
#[derive(Debug, Clone, PartialEq)]
struct ScenarioStats {
    all: FrameStats,
    /// One entry per change; `None` when the change had no valid delta.
    worst_per_change: Vec<Option<f64>>,
    /// Changes whose worst delta is over [`JANK_MS`].
    changes_over: usize,
}

impl ScenarioStats {
    fn worsts(&self, sep: &str) -> String {
        let worsts: Vec<String> = self
            .worst_per_change
            .iter()
            .map(|w| w.map_or_else(|| "-".to_owned(), |w| format!("{w:.1}")))
            .collect();
        worsts.join(sep)
    }

    /// `p50/p95/max/over33/frames/worst,…/changes_over`, the SUMMARY form.
    fn compact(&self) -> String {
        format!(
            "{}/{}/{}",
            self.all.compact(),
            self.worsts(","),
            self.changes_over
        )
    }
}

/// What the page says about itself before it measures.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PageInfo {
    vt: bool,
    backdrop: bool,
    webkit_backdrop: bool,
    visibility: String,
    focus: bool,
    /// The OS asks for reduced motion. The probe animates anyway; the app would crossfade only.
    reduced_motion: bool,
    dpr: f64,
    width: f64,
    height: f64,
    ua: String,
}

/// Everything the page reported.
#[derive(Debug, Default)]
struct Outcome {
    info: Option<PageInfo>,
    /// Per scenario, in the order they first arrived, its changes: one `probe_frames` call each.
    frames: Vec<(String, Vec<Vec<f64>>)>,
    errors: Vec<String>,
    done: bool,
}

impl Outcome {
    /// One change's deltas, after the scenario's earlier changes.
    fn record(&mut self, scenario: String, deltas: Vec<f64>) {
        match self.frames.iter_mut().find(|(name, _)| *name == scenario) {
            Some((_, changes)) => changes.push(deltas),
            None => self.frames.push((scenario, vec![deltas])),
        }
    }

    fn stats(&self, scenario: &str) -> Option<ScenarioStats> {
        let (_, changes) = self.frames.iter().find(|(name, _)| name == scenario)?;
        let all = frame_stats(&changes.concat())?;
        let (worst_per_change, changes_over) = change_worsts(changes);
        Some(ScenarioStats {
            all,
            worst_per_change,
            changes_over,
        })
    }
}

/// The start wait ends at the page's info or at its first error: a page that fails before it
/// reports would otherwise wait out the 60 s and read as a slow start.
fn started(outcome: &Outcome) -> bool {
    outcome.info.is_some() || !outcome.errors.is_empty()
}

/// Main (after the event loop) and the watchdog both print the report; only the first claim
/// wins, so it is printed once.
fn claim_report(reported: &AtomicBool) -> bool {
    reported
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_ok()
}

fn yes_no(b: bool) -> &'static str {
    if b { "yes" } else { "no" }
}

/// The last output line, which CI copies into the step summary. Spaces in the webview version
/// become `_` so the line stays `key=value` words.
fn summary_line(os: &str, webview: &str, outcome: &Outcome, self_test: bool) -> String {
    let webview: String = webview
        .chars()
        .map(|c| if c.is_whitespace() { '_' } else { c })
        .collect();
    let vt = outcome.info.as_ref().map_or("-", |i| yes_no(i.vt));
    let rm = outcome
        .info
        .as_ref()
        .map_or("-", |i| yes_no(i.reduced_motion));
    let mut line = format!("SUMMARY os={os} webview={webview} vt={vt} rm={rm}");
    for name in SCENARIOS {
        let value = outcome
            .stats(name)
            .map_or_else(|| "-".to_owned(), |s| s.compact());
        let _ = write!(line, " {name}={value}");
    }
    line.push_str(if self_test {
        " selftest=on"
    } else {
        " selftest=off"
    });
    line
}

/// Exit code and the RESULT line. A page error wins over everything else, even a missing info
/// (the page failed before it could report). Under the self-test every change of every change
/// scenario (not `idle`, which has no change and so no injected jank) must show a delta over
/// 33 ms; blur and noblur, and vt_blur when the page has view transitions, must be measured.
fn verdict(outcome: &Outcome, self_test: bool) -> (i32, String) {
    if !outcome.errors.is_empty() {
        return (
            EXIT_FAILED,
            format!(
                "PAGE ERROR: {} error(s), listed above",
                outcome.errors.len()
            ),
        );
    }
    if outcome.info.is_none() {
        return (
            EXIT_SLOW_START,
            format!(
                "SLOW START: the page did not report within {} s",
                START_TIMEOUT.as_secs()
            ),
        );
    }
    if !outcome.done {
        return (
            EXIT_FAILED,
            format!(
                "INCOMPLETE: the page did not finish within {} s",
                DONE_TIMEOUT.as_secs()
            ),
        );
    }
    if !self_test {
        return (EXIT_COMPLETE, "COMPLETE".to_owned());
    }
    // The page always runs blur and noblur, and vt_blur where it has view transitions.
    let vt = outcome.info.as_ref().is_some_and(|i| i.vt);
    let mut missed: Vec<String> = Vec::new();
    let mut unmeasured: Vec<&str> = Vec::new();
    for name in SCENARIOS.iter().filter(|name| **name != "idle") {
        match outcome.stats(name) {
            Some(s) if s.changes_over < s.worst_per_change.len() => missed.push(format!(
                "{name} ({}/{} changes)",
                s.changes_over,
                s.worst_per_change.len()
            )),
            Some(_) => {}
            None if *name != "vt_blur" || vt => unmeasured.push(name),
            None => {}
        }
    }
    if missed.is_empty() && unmeasured.is_empty() {
        return (
            EXIT_COMPLETE,
            "COMPLETE (self-test: jank seen in every change of every change scenario)".to_owned(),
        );
    }
    let mut line = "JANK NOT SEEN".to_owned();
    if !missed.is_empty() {
        let _ = write!(line, " in {}", missed.join(", "));
    }
    if !unmeasured.is_empty() {
        let _ = write!(line, "; not measured: {}", unmeasured.join(", "));
    }
    (EXIT_FAILED, line)
}

/// On Linux the two WebKitGTK switches that change how it composites, `unset` when not set.
fn linux_env() -> Option<String> {
    cfg!(target_os = "linux").then(|| {
        [
            "WEBKIT_DISABLE_COMPOSITING_MODE",
            "WEBKIT_DISABLE_DMABUF_RENDERER",
        ]
        .iter()
        .map(|k| {
            format!(
                "{k}={}",
                std::env::var(k).unwrap_or_else(|_| "unset".to_owned())
            )
        })
        .collect::<Vec<_>>()
        .join(", ")
    })
}

/// The header, the table, the errors, the RESULT and SUMMARY lines; and the exit code. (Writing to
/// a `String` cannot fail, so the `write!` results are dropped.)
fn report(
    os: &str,
    webview: &str,
    env: Option<&str>,
    outcome: &Outcome,
    self_test: bool,
) -> (String, i32) {
    let mut out = String::new();
    let _ = writeln!(
        out,
        "webview_motion_probe, {os}, webview {webview}, self-test-jank {}",
        if self_test { "on" } else { "off" }
    );
    match &outcome.info {
        Some(i) => {
            let _ = writeln!(
                out,
                "page: view transitions {}, backdrop-filter {}, -webkit-backdrop-filter {}, \
                 visibility {}, focus {}, prefers-reduced-motion {}, devicePixelRatio {}, \
                 inner {}x{}\nua: {}",
                yes_no(i.vt),
                yes_no(i.backdrop),
                yes_no(i.webkit_backdrop),
                i.visibility,
                yes_no(i.focus),
                yes_no(i.reduced_motion),
                i.dpr,
                i.width,
                i.height,
                i.ua
            );
        }
        None => out.push_str("page: no info\n"),
    }
    if let Some(env) = env {
        let _ = writeln!(out, "env: {env}");
    }
    out.push_str(
        "| scenario | frames | p50 ms | p95 ms | max ms | over 33 ms | worst per change ms \
         | changes over 33 ms |\n|---|---|---|---|---|---|---|---|\n",
    );
    for name in SCENARIOS {
        match outcome.stats(name) {
            Some(s) => {
                let _ = writeln!(
                    out,
                    "| {name} | {} | {:.1} | {:.1} | {:.1} | {} | {} | {}/{} |",
                    s.all.frames,
                    s.all.p50,
                    s.all.p95,
                    s.all.max,
                    s.all.over_33,
                    s.worsts(", "),
                    s.changes_over,
                    s.worst_per_change.len()
                );
            }
            None => {
                let _ = writeln!(out, "| {name} | - | - | - | - | - | - | - |");
            }
        }
    }
    for e in &outcome.errors {
        let _ = writeln!(out, "page error: {e}");
    }
    let (code, line) = verdict(outcome, self_test);
    let _ = writeln!(out, "RESULT: {line}");
    let _ = writeln!(out, "{}", summary_line(os, webview, outcome, self_test));
    (out, code)
}

struct Probe {
    self_test: bool,
    outcome: Mutex<Outcome>,
}

impl Probe {
    fn outcome(&self) -> std::sync::MutexGuard<'_, Outcome> {
        self.outcome.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Waits up to `timeout` for `until` to hold; false on timeout.
    fn wait(&self, timeout: Duration, until: impl Fn(&Outcome) -> bool) -> bool {
        let end = Instant::now() + timeout;
        loop {
            if until(&self.outcome()) {
                return true;
            }
            let left = end.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return false;
            }
            std::thread::sleep(POLL.min(left));
        }
    }

    fn report(&self) -> (String, i32) {
        let webview = tauri::webview_version().unwrap_or_else(|e| format!("unknown ({e})"));
        let env = linux_env();
        report(
            std::env::consts::OS,
            &webview,
            env.as_deref(),
            &self.outcome(),
            self.self_test,
        )
    }
}

/// The page's info (first call) or an error; returns whether to inject jank.
#[tauri::command]
fn probe_info(info: Option<PageInfo>, error: Option<String>, state: State<'_, Arc<Probe>>) -> bool {
    let mut outcome = state.outcome();
    if let Some(info) = info {
        outcome.info.get_or_insert(info);
    }
    if let Some(error) = error {
        outcome.errors.push(error);
    }
    state.self_test
}

#[tauri::command]
fn probe_frames(scenario: String, deltas: Vec<f64>, state: State<'_, Arc<Probe>>) {
    state.outcome().record(scenario, deltas);
}

#[tauri::command]
fn probe_done(state: State<'_, Arc<Probe>>) {
    state.outcome().done = true;
}

fn usage() -> ! {
    eprintln!("usage: webview_motion_probe [--self-test-jank]");
    std::process::exit(EXIT_USAGE);
}

fn main() {
    let mut self_test = false;
    for arg in std::env::args().skip(1) {
        match arg.as_str() {
            "--self-test-jank" => self_test = true,
            _ => usage(),
        }
    }
    let dir =
        std::env::temp_dir().join(format!("jade-webview-motion-probe-{}", std::process::id()));
    let code = run(&dir, self_test);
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

fn run(dir: &Path, self_test: bool) -> i32 {
    let mut context = tauri::test::mock_context::<Wry, _>(PageAssets);
    context.config_mut().identifier = "org.example.webview-motion-probe".to_owned();
    context.config_mut().app.app_directories_override =
        Some(AppDirectoriesOverride::Root(dir.to_path_buf()));

    let probe = Arc::new(Probe {
        self_test,
        outcome: Mutex::new(Outcome::default()),
    });
    let app = match Builder::<Wry>::default()
        .manage(Arc::clone(&probe))
        .invoke_handler(tauri::generate_handler![
            probe_info,
            probe_frames,
            probe_done
        ])
        .build(context)
    {
        Ok(app) => app,
        Err(e) => {
            eprintln!("could not build the app: {e}");
            return EXIT_START;
        }
    };
    let window = match WebviewWindowBuilder::new(&app, "main", WebviewUrl::App("index.html".into()))
        .title("webview motion probe")
        .inner_size(1280.0, 800.0)
        .visible(true)
        .focused(true)
        .build()
    {
        Ok(window) => window,
        Err(e) => {
            eprintln!("could not open the window: {e}");
            return EXIT_START;
        }
    };
    if let Err(e) = window.set_focus() {
        eprintln!("set_focus() failed (the page may report focus no): {e}");
    }

    // Waits for the page's info (or an error), then for its end (or an error), then exits; main
    // reads the verdict from what the page reported.
    let over = Arc::new(AtomicBool::new(false));
    let (ph_probe, ph_over, handle) = (Arc::clone(&probe), Arc::clone(&over), app.handle().clone());
    std::thread::spawn(move || {
        if ph_probe.wait(START_TIMEOUT, started) {
            ph_probe.wait(DONE_TIMEOUT, |o| o.done || !o.errors.is_empty());
        }
        ph_over.store(true, Ordering::SeqCst);
        handle.exit(EXIT_COMPLETE);
    });
    // The watchdog prints what it has and ends the process, even if the event loop is stuck. It
    // and main claim the one report: whoever is first prints it.
    let reported = Arc::new(AtomicBool::new(false));
    let (wd_probe, wd_reported, wd_dir) =
        (Arc::clone(&probe), Arc::clone(&reported), dir.to_path_buf());
    std::thread::spawn(move || {
        std::thread::sleep(WATCHDOG);
        if claim_report(&wd_reported) {
            println!(
                "{}WATCHDOG: the run did not end within {} s",
                wd_probe.report().0,
                WATCHDOG.as_secs()
            );
            remove_temp(&wd_dir);
            std::process::exit(EXIT_WATCHDOG);
        }
    });

    let code = app.run_return(|_, _| {});
    if !claim_report(&reported) {
        // The watchdog is printing its report and ends the process with its own exit code.
        loop {
            std::thread::park();
        }
    }
    let (table, verdict_code) = probe.report();
    println!("{table}");
    if !over.load(Ordering::SeqCst) {
        println!("EARLY END: the event loop ended before the run did (was the window closed?)");
        return EXIT_EARLY_END;
    }
    match code {
        EXIT_COMPLETE => verdict_code,
        other => other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stats(p50: f64, p95: f64, max: f64, over_33: usize, frames: usize) -> FrameStats {
        FrameStats {
            p50,
            p95,
            max,
            over_33,
            frames,
        }
    }

    /// A finished run with page info and these changes, recorded as `probe_frames` records them
    /// (one entry is one change; a repeated scenario gets another change).
    fn outcome(changes: &[(&str, &[f64])]) -> Outcome {
        let mut o = Outcome {
            info: Some(PageInfo::default()),
            done: true,
            ..Outcome::default()
        };
        for (name, deltas) in changes {
            o.record((*name).to_owned(), deltas.to_vec());
        }
        o
    }

    #[test]
    fn reveals_per_change_worst_delta_and_changes_over_33() {
        // Two dropped frames in one change are one hitch, not two; a change with no valid delta
        // still counts as a change and shows as `-` (PROBE-SELFTEST-STRICT item 4).
        let o = outcome(&[
            ("blur", &[16.7, 35.0, 40.0, 17.0]),
            ("blur", &[17.0, 16.0]),
            ("blur", &[f64::NAN]),
            ("blur", &[33.0, 50.0]),
        ]);
        let s = o.stats("blur");
        assert_eq!(
            s.as_ref()
                .map(|s| (s.worsts(", "), s.worst_per_change.len(), s.changes_over)),
            Some(("40.0, 17.0, -, 50.0".to_owned(), 4, 2))
        );
        // All deltas still count together for the frame statistics.
        assert_eq!(s.map(|s| s.all), Some(stats(17.0, 50.0, 50.0, 3, 8)));
    }

    #[test]
    fn frame_stats_of_a_known_series() {
        let s = frame_stats(&[16.7, 16.6, 16.8, 50.0, 16.7, 33.0, 33.4, 16.7, 16.6, 100.0]);
        // Sorted: 16.6 16.6 16.7 16.7 16.7 16.8 33.0 33.4 50.0 100.0; p50 is rank 5, p95 rank 10.
        assert_eq!(s, Some(stats(16.7, 100.0, 100.0, 3, 10)));
    }

    #[test]
    fn frame_stats_counts_strictly_over_33() {
        assert_eq!(frame_stats(&[33.0]).map(|s| s.over_33), Some(0));
        assert_eq!(frame_stats(&[33.01]).map(|s| s.over_33), Some(1));
    }

    #[test]
    fn frame_stats_ignores_non_finite_and_negative_deltas() {
        let s = frame_stats(&[f64::NAN, -1.0, 16.7, f64::INFINITY, f64::NEG_INFINITY, 20.0]);
        assert_eq!(s, Some(stats(16.7, 20.0, 20.0, 0, 2)));
        assert_eq!(frame_stats(&[]), None);
        assert_eq!(frame_stats(&[f64::NAN, -3.0]), None);
    }

    #[test]
    fn summary_line_has_every_scenario_and_dash_for_missing() {
        let mut o = outcome(&[
            ("idle", &[16.6, 16.7, 16.8]),
            ("blur", &[16.7, 40.0]),
            ("blur", &[17.0]),
        ]);
        if let Some(info) = o.info.as_mut() {
            info.reduced_motion = true;
        }
        assert_eq!(
            summary_line("linux", "2.48.3", &o, false),
            "SUMMARY os=linux webview=2.48.3 vt=no rm=yes idle=16.7/16.8/16.8/0/3/16.8/0 \
             blur=17.0/40.0/40.0/1/3/40.0,17.0/1 noblur=- vt_blur=- selftest=off"
        );
        // No page info: vt and rm unknown; a version with spaces stays one word; self-test on.
        let none = Outcome::default();
        assert_eq!(
            summary_line("windows", "unknown (no runtime)", &none, true),
            "SUMMARY os=windows webview=unknown_(no_runtime) vt=- rm=- idle=- blur=- noblur=- \
             vt_blur=- selftest=on"
        );
        // It is a whole line of the report, which CI greps with '^SUMMARY '; the table has the
        // per-change columns and the header the reduced-motion flag.
        let (table, _) = report("linux", "2.48.3", None, &o, false);
        assert!(
            table
                .lines()
                .any(|l| l == "| blur | 3 | 17.0 | 40.0 | 40.0 | 1 | 40.0, 17.0 | 1/2 |"),
            "{table}"
        );
        assert!(table.contains("prefers-reduced-motion yes"), "{table}");
        assert!(
            table
                .lines()
                .any(|l| l == summary_line("linux", "2.48.3", &o, false)),
            "{table}"
        );
    }

    #[test]
    fn no_ready_is_slow_start_exit_6() {
        let o = Outcome::default();
        let (code, line) = verdict(&o, false);
        assert_eq!(code, 6);
        assert!(line.starts_with("SLOW START"), "{line}");
    }

    #[test]
    fn reveals_error_without_info_is_page_error_exit_1() {
        // The page threw before it could report: that is a page error, not a slow start, and the
        // start wait ends at once instead of waiting out the 60 s.
        let o = Outcome {
            errors: vec!["ReferenceError: x".to_owned()],
            ..Outcome::default()
        };
        assert!(started(&o));
        let (code, line) = verdict(&o, false);
        assert_eq!(code, 1);
        assert!(line.starts_with("PAGE ERROR"), "{line}");
        assert!(!started(&Outcome::default()));
    }

    #[test]
    fn reveals_only_one_thread_prints_the_report() {
        // Main (after the event loop) and the watchdog race to print; exactly one may win.
        let reported = AtomicBool::new(false);
        assert!(claim_report(&reported));
        assert!(!claim_report(&reported));

        let reported = Arc::new(AtomicBool::new(false));
        let barrier = Arc::new(std::sync::Barrier::new(8));
        let winners: usize = (0..8)
            .map(|_| {
                let (reported, barrier) = (Arc::clone(&reported), Arc::clone(&barrier));
                std::thread::spawn(move || {
                    barrier.wait();
                    claim_report(&reported)
                })
            })
            .collect::<Vec<_>>()
            .into_iter()
            .map(|t| t.join().unwrap_or(false))
            .filter(|won| *won)
            .count();
        assert_eq!(winners, 1);
    }

    #[test]
    fn ready_but_no_done_is_incomplete_exit_1() {
        let mut o = outcome(&[("idle", &[16.7])]);
        o.done = false;
        let (code, line) = verdict(&o, false);
        assert_eq!(code, 1);
        assert!(line.starts_with("INCOMPLETE"), "{line}");

        // A page error fails the run even if it finished.
        let mut o = outcome(&[("idle", &[16.7])]);
        o.errors.push("ReferenceError: x".to_owned());
        let (code, line) = verdict(&o, false);
        assert_eq!(code, 1);
        assert!(line.starts_with("PAGE ERROR"), "{line}");

        let (code, line) = verdict(&outcome(&[("idle", &[16.7])]), false);
        assert_eq!((code, line.as_str()), (0, "COMPLETE"));
    }

    #[test]
    fn self_test_jank_must_be_seen() {
        // Idle has no change, so no injected jank: only the change scenarios count.
        let seen = outcome(&[
            ("idle", &[16.7, 16.7]),
            ("blur", &[16.7, 66.0]),
            ("noblur", &[50.0]),
        ]);
        assert_eq!(verdict(&seen, true).0, 0, "{}", verdict(&seen, true).1);

        let missed = outcome(&[("blur", &[16.7, 66.0]), ("noblur", &[16.7, 16.8])]);
        let (code, line) = verdict(&missed, true);
        assert_eq!(code, 1);
        assert!(line.starts_with("JANK NOT SEEN"), "{line}");
        assert!(line.contains("noblur"), "{line}");

        // No change scenario measured at all is not a pass either.
        let (code, _) = verdict(&outcome(&[("idle", &[16.7])]), true);
        assert_eq!(code, 1);
    }

    #[test]
    fn reveals_self_test_needs_jank_in_every_change() {
        // The page injects 50 ms on every other frame of every change, so a change without a
        // delta over 33 ms means the measurement missed it; one janky change must not carry the
        // scenario (PROBE-SELFTEST-STRICT item 2).
        let one_of_two = outcome(&[
            ("blur", &[16.7, 66.0]),
            ("blur", &[16.7, 16.8]),
            ("noblur", &[50.0]),
        ]);
        let (code, line) = verdict(&one_of_two, true);
        assert_eq!(code, 1, "{line}");
        assert!(
            line.starts_with("JANK NOT SEEN in blur (1/2 changes)"),
            "{line}"
        );

        // A change with no valid delta is a change where no jank was seen.
        let unmeasured_change = outcome(&[
            ("blur", &[16.7, 66.0]),
            ("blur", &[f64::NAN]),
            ("noblur", &[50.0]),
        ]);
        let (code, line) = verdict(&unmeasured_change, true);
        assert_eq!(code, 1, "{line}");
        assert!(
            line.starts_with("JANK NOT SEEN in blur (1/2 changes)"),
            "{line}"
        );
    }

    #[test]
    fn reveals_change_without_valid_delta_is_counted() {
        // The table's denominator and the SUMMARY worst list count every change, `-` for one
        // with no valid delta (PROBE-SELFTEST-STRICT item 4).
        let o = outcome(&[
            ("blur", &[16.7, 35.0, 40.0, 17.0]),
            ("blur", &[17.0, 16.0]),
            ("blur", &[f64::NAN]),
            ("blur", &[33.0, 50.0]),
        ]);
        let (table, _) = report("linux", "2.48.3", None, &o, false);
        assert!(
            table
                .lines()
                .any(|l| l == "| blur | 8 | 17.0 | 50.0 | 50.0 | 3 | 40.0, 17.0, -, 50.0 | 2/4 |"),
            "{table}"
        );
        assert!(
            summary_line("linux", "2.48.3", &o, false)
                .contains(" blur=17.0/50.0/50.0/3/8/40.0,17.0,-,50.0/2 "),
            "{}",
            summary_line("linux", "2.48.3", &o, false)
        );
    }

    #[test]
    fn reveals_self_test_needs_every_change_scenario() {
        // blur and noblur always run; vt_blur runs where the engine has view transitions. One
        // that never arrived (or arrived with no valid delta) is not a pass.
        let (code, line) = verdict(&outcome(&[("blur", &[16.7, 66.0])]), true);
        assert_eq!(code, 1, "{line}");
        assert!(line.starts_with("JANK NOT SEEN"), "{line}");
        assert!(line.contains("not measured: noblur"), "{line}");

        let (code, line) = verdict(
            &outcome(&[("blur", &[16.7, 66.0]), ("noblur", &[f64::NAN])]),
            true,
        );
        assert_eq!(code, 1, "{line}");
        assert!(line.contains("not measured: noblur"), "{line}");

        let mut vt = outcome(&[("blur", &[16.7, 66.0]), ("noblur", &[50.0])]);
        if let Some(info) = vt.info.as_mut() {
            info.vt = true;
        }
        let (code, line) = verdict(&vt, true);
        assert_eq!(code, 1, "{line}");
        assert!(line.contains("not measured: vt_blur"), "{line}");

        vt.record("vt_blur".to_owned(), vec![16.7, 70.0]);
        let (code, line) = verdict(&vt, true);
        assert_eq!(code, 0, "{line}");
    }
}
