//! Real-webview proof (SEC-S01b2): which documents of a window can call an app command, observed
//! in the platform's own webview (WebView2 on Windows, WebKitGTK on Linux) rather than modelled.
//! What these tests prove, and what they do not, is stated once: `shell/frame_ipc.rs`, "Proof
//! status".
//!
//! The harness runs a real Tauri app (`Builder<Wry>`, hidden window, temporary app folders, a
//! plugin installed for real) whose top page embeds frames ([`Frame`]). Every frame records what
//! it can see of Tauri's scripts, its origin and the CSP directives it violated, tries to call the
//! `probe` command (a frame on our protocols also through its parent's objects) and reports to the
//! top page; the top page then calls `probe` itself and hands the whole report to `probe_done`.
//! The Rust side records which callers reached `probe`, so a call counts only if it really ran the
//! command. A call that ran although its frame reported otherwise (a late arrival) fails the run;
//! one that lands after the app has exited cannot be seen, and the app exits no sooner than
//! [`SETTLE_MS`] after the last frame report.
//!
//! * `default_bootstrap_frames_on_our_protocols_are_refused`: Tauri's default command bootstrap,
//!   our protocols, all five frames. The top page and the same-origin frame are the control (on
//!   Windows both reach the command). The card and plugin frames must not, and each frame's
//!   outcome and cause are asserted ([`expected_with_default_bootstrap`]): on Windows their CSP
//!   (`connect-src 'none'`) blocks the IPC request before Tauri sees it. The host-only frame, a
//!   page on the card frame host with no sandbox and no CSP, is where Tauri's host rule and access
//!   control alone decide: on Windows its call must be refused by that access control.
//! * `with_the_shell_only_the_top_frame_calls_commands`: the real `shell_builder`, every frame but
//!   the host-only one (on Linux the shell's navigation guard, which sees sub-frames there, refuses
//!   that page). Only the top page reaches the command and no frame sees a `postMessage`.
//!
//! Windows runs both for real. On Linux they need a display, so they are ignored by default and
//! carry the Linux expectations. Run them with nextest, which gives each test its own process (GTK
//! can be initialised on one thread only):
//!
//! ```text
//! cargo nextest run -p jade-app --run-ignored only -E 'test(/webview_proof/)' \
//!     --success-output immediate
//! ```
//!
//! macOS is left out: Tauri's `any_thread` (a test thread runs the event loop) exists only on
//! Windows and Linux.
// The platform half of the module's cfg lives here: a plain `#[cfg(test)]` on the declaration
// keeps clippy's test allowances (unwrap) for the whole module.
#![cfg(any(windows, target_os = "linux"))]

use std::collections::BTreeSet;
use std::io::Write;
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{Value, json};
use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};
use tauri::utils::config::AppDirectoriesOverride;
use tauri::{
    AppHandle, Assets, Builder, Manager, Runtime, State, WebviewUrl, WebviewWindowBuilder, Wry,
};

use super::frame_ipc::is_acl_refusal;
use crate::profile::store::tests::TempDir;
use crate::protocols::csp::{CARD_SCHEME, PLUGIN_SCHEME, UrlForm, base_url};
use crate::protocols::{card, plugin, plugin_store};

/// Longest a run may take before the watchdog ends it (and the test fails).
const WATCHDOG: Duration = Duration::from_secs(90);
/// How long a call may stay unanswered (neither resolved nor rejected) before the caller reports
/// "no answer".
const ANSWER_WAIT_MS: u32 = 5_000;
/// How long the top page waits for every frame's report.
const REPORT_WAIT_MS: u32 = 20_000;
/// How long the top page lets late calls land after the last report before it calls `probe`.
const SETTLE_MS: u32 = 2_000;
/// The title a top page sets when it cannot hand its report to `probe_done`:
/// `FAILED_TITLE <cause> REPORT_IN_TITLE <report as JSON>`. The cause comes first because an
/// engine may cut a long title (WebKitGTK does); a cut report is kept as text.
const FAILED_TITLE: &str = "probe failed: ";
const REPORT_IN_TITLE: &str = " | report: ";
/// Exit codes of a run.
const EXIT_FINISHED: i32 = 0;
const EXIT_WATCHDOG: i32 = 2;
const EXIT_TOP_COULD_NOT_REPORT: i32 = 3;
/// The id of the plugin the harness installs.
const PLUGIN_ID: &str = "probe.plugin";
/// Where the host-only page sits among the app's assets. The card protocol serves `/assets/*`
/// files with no CSP (only its frame document gets one), so on the card host this page is
/// governed by nothing but the host it is on.
const HOST_ONLY_ASSET: &str = "/assets/host-only.html";

/// The frames a top page can embed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Frame {
    /// A page on the app's own origin (the control).
    Same,
    /// The same page in `<iframe sandbox="allow-scripts">` (an opaque origin; diagnostic only).
    SameSandboxed,
    /// The card frame document, as the app embeds it: sandboxed, with the card CSP.
    Card,
    /// A plugin's `__frame.html`, as the app embeds it: sandboxed, with the plugin CSP.
    Plugin,
    /// A page on the card frame host with no sandbox attribute and no CSP.
    HostOnly,
}

impl Frame {
    const ALL: [Frame; 5] = [
        Frame::Same,
        Frame::SameSandboxed,
        Frame::Card,
        Frame::Plugin,
        Frame::HostOnly,
    ];

    fn tag(self) -> &'static str {
        match self {
            Frame::Same => "same",
            Frame::SameSandboxed => "same-sandboxed",
            Frame::Card => "card",
            Frame::Plugin => "plugin",
            Frame::HostOnly => "host-only",
        }
    }

    /// The frame's URL in the running form; its fragment is its tag.
    fn src(self) -> String {
        let doc = match self {
            Frame::Same | Frame::SameSandboxed => "same.html".to_owned(),
            Frame::Card => format!(
                "{}{}",
                base_url(CARD_SCHEME),
                card::FRAME_PATH.trim_start_matches('/')
            ),
            Frame::Plugin => format!(
                "{}{PLUGIN_ID}/{}",
                base_url(PLUGIN_SCHEME),
                plugin::FRAME_FILE
            ),
            Frame::HostOnly => format!(
                "{}{}",
                base_url(CARD_SCHEME),
                HOST_ONLY_ASSET.trim_start_matches('/')
            ),
        };
        format!("{doc}#{}", self.tag())
    }

    /// Whether the `<iframe>` carries `sandbox="allow-scripts"`.
    fn sandboxed(self) -> bool {
        match self {
            Frame::Same | Frame::HostOnly => false,
            Frame::SameSandboxed | Frame::Card | Frame::Plugin => true,
        }
    }

    /// Whether one of our protocols serves the document (it then also tries its parent's objects).
    fn on_our_protocol(self) -> bool {
        match self {
            Frame::Same | Frame::SameSandboxed => false,
            Frame::Card | Frame::Plugin | Frame::HostOnly => true,
        }
    }
}

/// Shared by every page: `kind` reads a property's type safely; `call` makes one command call and
/// says how it ended: "ok", "no invoke" (nothing to call), "no answer" (neither resolved nor
/// rejected within `__ANSWER_WAIT_MS__` ms) or "error: <message>".
const CALL_JS: &str = r#"
  const kind = (o, k) => {
    try { return o ? typeof o[k] : "undefined"; } catch (e) { return "error " + e.name; }
  };
  const call = async (internals, cmd, args) => {
    if (!internals || typeof internals.invoke !== "function") return "no invoke";
    let timer;
    try {
      return await Promise.race([
        internals.invoke(cmd, args).then(() => "ok"),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve("no answer"), __ANSWER_WAIT_MS__);
        }),
      ]);
    } catch (e) {
      return "error: " + String(e && e.message ? e.message : e);
    } finally {
      clearTimeout(timer);
    }
  };"#;

/// What every frame runs: records what it sees, tries the command, reports to the top page.
const FRAME_PROBE: &str = r#"(async () => {
  "use strict";
  __CALL__
  const tag = location.hash.slice(1) || "unknown";
  const csp = [];
  document.addEventListener("securitypolicyviolation", (e) => {
    csp.push(e.effectiveDirective || e.violatedDirective);
  });
  const I = window.__TAURI_INTERNALS__;
  const report = {
    tag,
    origin: String(self.origin),
    internals: typeof I,
    invoke: kind(I, "invoke"),
    postMessage: kind(I, "postMessage"),
    ipc: typeof window.ipc,
    chromeWebview: kind(window.chrome, "webview"),
  };
  report.own = await call(I, "probe", { tag });
  if (__VIA_PARENT__.includes(tag)) {
    let P;
    try { P = parent.__TAURI_INTERNALS__; report.parent = typeof P; }
    catch (e) { report.parent = "error " + e.name; }
    report.viaParent = await call(P, "probe", { tag: tag + "-via-parent" });
  }
  report.csp = csp;
  parent.postMessage({ webviewProof: report }, "*");
})();"#;

/// The top page: loads the frames, waits for their reports, lets late calls land, then calls
/// `probe` itself and `probe_done` with everything. When `probe_done` cannot be called, it puts
/// the cause and the report in its title instead.
const TOP_PAGE: &str = r#"<!doctype html>
<html><head><meta charset="utf-8"><title>probe</title></head><body><script>
(() => {
  "use strict";
  __CALL__
  const frames = __FRAMES__;
  const reports = {};
  let finished = false;
  const finish = async (by) => {
    if (finished) return;
    finished = true;
    const at = Math.round(performance.now());
    await new Promise((resolve) => setTimeout(resolve, __SETTLE_MS__));
    const I = window.__TAURI_INTERNALS__;
    const top = { tag: "top", postMessage: kind(I, "postMessage"), by, at };
    top.own = await call(I, "probe", { tag: "top" });
    const report = { top, frames: reports };
    const done = await call(I, "probe_done", { report });
    if (done !== "ok") {
      document.title =
        __FAILED_TITLE__ + "probe_done: " + done + __REPORT_IN_TITLE__ + JSON.stringify(report);
    }
  };
  addEventListener("message", (e) => {
    const r = e.data && e.data.webviewProof;
    if (!r || !frames.some((f) => f.tag === r.tag) || r.tag in reports) return;
    reports[r.tag] = r;
    if (frames.every((f) => f.tag in reports)) finish("every report");
  });
  for (const f of frames) {
    const el = document.createElement("iframe");
    if (f.sandbox) el.setAttribute("sandbox", "allow-scripts");
    el.src = f.src;
    document.body.appendChild(el);
  }
  setTimeout(() => finish("report wait over"), __REPORT_WAIT_MS__);
})();
</script></body></html>"#;

fn call_js() -> String {
    CALL_JS.replace("__ANSWER_WAIT_MS__", &ANSWER_WAIT_MS.to_string())
}

/// The frame probe script, as the card, same-origin and host-only pages inline it and the probe
/// plugin's entry script holds it.
fn frame_probe() -> String {
    let via_parent: Vec<&str> = Frame::ALL
        .iter()
        .filter(|f| f.on_our_protocol())
        .map(|f| f.tag())
        .collect();
    FRAME_PROBE
        .replace("__CALL__", &call_js())
        .replace("__VIA_PARENT__", &json!(via_parent).to_string())
}

fn frame_probe_page() -> String {
    format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"></head>\
         <body><script>{}</script></body></html>",
        frame_probe()
    )
}

fn top_page(frames: &[Frame]) -> String {
    let list: Vec<Value> = frames
        .iter()
        .map(|f| json!({ "tag": f.tag(), "src": f.src(), "sandbox": f.sandboxed() }))
        .collect();
    TOP_PAGE
        .replace("__CALL__", &call_js())
        .replace("__FRAMES__", &Value::from(list).to_string())
        .replace("__SETTLE_MS__", &SETTLE_MS.to_string())
        .replace("__REPORT_WAIT_MS__", &REPORT_WAIT_MS.to_string())
        .replace("__FAILED_TITLE__", &json!(FAILED_TITLE).to_string())
        .replace("__REPORT_IN_TITLE__", &json!(REPORT_IN_TITLE).to_string())
}

/// The app's assets: the top page, the same-origin frame and, where the card protocol looks for
/// them, a card frame document and the host-only page, all running the probe.
struct ProbeAssets {
    files: Vec<(String, Vec<u8>)>,
}

impl ProbeAssets {
    fn new(frames: &[Frame]) -> Self {
        let probe_page = frame_probe_page().into_bytes();
        ProbeAssets {
            files: vec![
                ("/index.html".to_owned(), top_page(frames).into_bytes()),
                ("/same.html".to_owned(), probe_page.clone()),
                (card::FRAME_ASSET.to_owned(), probe_page.clone()),
                (HOST_ONLY_ASSET.to_owned(), probe_page),
            ],
        }
    }
}

impl<R: Runtime> Assets<R> for ProbeAssets {
    fn get(&self, key: &AssetKey) -> Option<std::borrow::Cow<'_, [u8]>> {
        self.files
            .iter()
            .find(|(path, _)| path == key.as_ref())
            .map(|(_, bytes)| std::borrow::Cow::Borrowed(bytes.as_slice()))
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        Box::new(self.files.iter().map(|(path, bytes)| {
            (
                std::borrow::Cow::Borrowed(path.as_str()),
                std::borrow::Cow::Borrowed(bytes.as_slice()),
            )
        }))
    }

    fn csp_hashes(&self, _html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        Box::new(std::iter::empty())
    }
}

/// What the commands and the title hook record.
#[derive(Default)]
struct Probe {
    seen: Mutex<Vec<String>>,
    report: Mutex<Option<Value>>,
    /// Why the top page could not call `probe_done` (from its title).
    failure: Mutex<Option<String>>,
    done: Mutex<Option<Sender<()>>>,
}

impl Probe {
    fn finish(&self) {
        if let Some(done) = self.done.lock().unwrap().take() {
            let _ = done.send(());
        }
    }
}

#[tauri::command]
fn probe(tag: String, state: State<'_, Arc<Probe>>) {
    state.seen.lock().unwrap().push(tag);
}

#[tauri::command]
fn probe_done(report: Value, app: AppHandle, state: State<'_, Arc<Probe>>) {
    *state.report.lock().unwrap() = Some(report);
    state.finish();
    app.exit(EXIT_FINISHED);
}

/// How one call ended, as its caller reported it.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Verdict {
    /// The command ran.
    Reached,
    /// The document had no `invoke` to call.
    NoInvoke,
    /// Tauri's access control refused `probe` (the host/ACL barrier).
    AclRefused,
    /// Neither resolved nor rejected within [`ANSWER_WAIT_MS`].
    NoAnswer,
    /// Rejected with anything but an access-control refusal.
    Failed(String),
    /// Not a report the probe writes.
    Unknown(String),
}

impl Verdict {
    fn of(attempt: &Value) -> Verdict {
        let Some(text) = attempt.as_str() else {
            return Verdict::Unknown(attempt.to_string());
        };
        match text {
            "ok" => Verdict::Reached,
            "no invoke" => Verdict::NoInvoke,
            "no answer" => Verdict::NoAnswer,
            _ => match text.strip_prefix("error: ") {
                Some(msg) if is_acl_refusal("probe", msg) => Verdict::AclRefused,
                Some(msg) => Verdict::Failed(msg.to_owned()),
                None => Verdict::Unknown(text.to_owned()),
            },
        }
    }
}

/// What one run observed.
struct Outcome {
    exit_code: i32,
    frames: Vec<Frame>,
    /// Every caller that reached `probe`, by tag.
    seen: BTreeSet<String>,
    /// The top page's report: `{ top: {..}, frames: { <tag>: {..} } }`.
    report: Value,
    /// Why the top page could not report, when it could not.
    failure: Option<String>,
}

impl Outcome {
    fn frame(&self, tag: &str) -> Option<&Value> {
        self.report["frames"].get(tag)
    }

    /// The observation table, printed on every run.
    fn table(&self, scenario: &str) -> String {
        let engine = if cfg!(windows) {
            "WebView2"
        } else {
            "WebKitGTK"
        };
        let version = tauri::webview_version().unwrap_or_else(|e| format!("unknown ({e})"));
        let mut out = format!(
            "webview proof, {scenario}, {}, {engine} {version}: exit {}, reached `probe`: {:?}\n",
            std::env::consts::OS,
            self.exit_code,
            self.seen
        );
        if let Some(failure) = &self.failure {
            out.push_str(&format!("  TOP PAGE COULD NOT REPORT: {failure}\n"));
        }
        let top = &self.report["top"];
        out.push_str(&format!(
            "  top: own {:?} | {top}\n",
            Verdict::of(&top["own"])
        ));
        for frame in &self.frames {
            let tag = frame.tag();
            match self.frame(tag) {
                Some(r) => {
                    let via = r.get("viaParent").map(Verdict::of);
                    out.push_str(&format!(
                        "  {tag}: own {:?}, viaParent {via:?}, origin {}, csp {} | {r}\n",
                        Verdict::of(&r["own"]),
                        r["origin"],
                        r["csp"]
                    ));
                }
                None => out.push_str(&format!("  {tag}: NO REPORT\n")),
            }
        }
        out
    }

    /// Every call the pages reported, by the tag it reached `probe` with.
    fn reported_calls(&self) -> Vec<(String, Verdict)> {
        let mut calls = vec![("top".to_owned(), Verdict::of(&self.report["top"]["own"]))];
        for frame in &self.frames {
            let tag = frame.tag();
            let Some(r) = self.frame(tag) else { continue };
            calls.push((tag.to_owned(), Verdict::of(&r["own"])));
            if let Some(via) = r.get("viaParent") {
                calls.push((format!("{tag}-via-parent"), Verdict::of(via)));
            }
        }
        calls
    }

    /// Where a frame's report differs from `want`, one line per difference.
    fn mismatches(&self, frame: Frame, want: &Expected) -> Vec<String> {
        let tag = frame.tag();
        let Some(r) = self.frame(tag) else {
            return vec![format!("{tag}: no report")];
        };
        let mut out = Vec::new();
        let own = Verdict::of(&r["own"]);
        if own != want.own {
            out.push(format!("{tag}: own {own:?}, expected {:?}", want.own));
        }
        let via = r.get("viaParent").map(Verdict::of);
        if via != want.via_parent {
            out.push(format!(
                "{tag}: viaParent {via:?}, expected {:?}",
                want.via_parent
            ));
        }
        if let Some(origin) = &want.origin
            && r["origin"] != json!(origin)
        {
            out.push(format!(
                "{tag}: origin {}, expected {origin:?}",
                r["origin"]
            ));
        }
        let csp: BTreeSet<&str> = r["csp"]
            .as_array()
            .map(|a| a.iter().filter_map(Value::as_str).collect())
            .unwrap_or_default();
        let want_csp: BTreeSet<&str> = want.csp.iter().copied().collect();
        if csp != want_csp {
            out.push(format!(
                "{tag}: CSP violations {csp:?}, expected {want_csp:?}"
            ));
        }
        out
    }
}

/// What a frame must report.
struct Expected {
    own: Verdict,
    /// `None`: the frame does not try its parent's objects.
    via_parent: Option<Verdict>,
    /// `None`: not asserted.
    origin: Option<String>,
    /// The CSP directives the frame violated (as a set).
    csp: &'static [&'static str],
}

/// The expectation table of `default_bootstrap_frames_on_our_protocols_are_refused`, per OS;
/// `None` for the diagnostic frame.
///
/// Windows (WebView2 runs Tauri's scripts in every frame, wry `lib.rs:1029`):
/// * same: reaches the command (the control).
/// * card, plugin: opaque origin; their CSP blocks the IPC `fetch` (`connect-src`), Tauri's script
///   falls back to `window.ipc.postMessage`, which WebView2 does not deliver from a sub-frame to
///   the handler wry listens on (`CoreWebView2.WebMessageReceived`, top-level documents only),
///   so the call is never answered; their parent's objects are cross-origin (`SecurityError`).
/// * host-only: the card host as its origin, no CSP, so the request reaches Tauri, which counts
///   the host as remote (`csp.rs`) and whose access control refuses `probe`.
///
/// Linux (WebKitGTK runs Tauri's scripts in the top frame only): no frame has an `invoke`.
fn expected_with_default_bootstrap(frame: Frame) -> Option<Expected> {
    let windows = cfg!(windows);
    let our_frame = |own: Verdict, origin: Option<String>, csp: &'static [&'static str]| Expected {
        own,
        via_parent: Some(Verdict::NoInvoke),
        origin,
        csp,
    };
    match frame {
        Frame::Same => Some(Expected {
            own: if windows {
                Verdict::Reached
            } else {
                Verdict::NoInvoke
            },
            via_parent: None,
            origin: None,
            csp: &[],
        }),
        Frame::SameSandboxed => None,
        Frame::Card | Frame::Plugin => Some(if windows {
            our_frame(Verdict::NoAnswer, Some("null".to_owned()), &["connect-src"])
        } else {
            our_frame(Verdict::NoInvoke, Some("null".to_owned()), &[])
        }),
        // Not opaque: the card host itself, `http://jade-card.frame.localhost` on Windows,
        // `jade-card://localhost` on Linux.
        Frame::HostOnly => {
            let origin = Some(base_url(CARD_SCHEME).trim_end_matches('/').to_owned());
            Some(if windows {
                our_frame(Verdict::AclRefused, origin, &[])
            } else {
                our_frame(Verdict::NoInvoke, origin, &[])
            })
        }
    }
}

/// The cause and the report a top page put in its title (after [`FAILED_TITLE`]). A report the
/// engine cut short does not parse: the failure then says so and keeps the text it got.
fn failure_from_title(rest: &str) -> (String, Value) {
    let Some((cause, report)) = rest.split_once(REPORT_IN_TITLE) else {
        return (rest.to_owned(), Value::Null);
    };
    match serde_json::from_str(report) {
        Ok(parsed) => (cause.to_owned(), parsed),
        Err(_) => (
            format!(
                "{cause} (the report was cut short in the title, {} bytes: {report})",
                report.len()
            ),
            Value::Null,
        ),
    }
}

/// Runs are one at a time in a process (`cargo test` threads); nextest gives each its own.
static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());

/// A plugin package whose entry script is the frame probe.
fn probe_plugin_package() -> Vec<u8> {
    let manifest = format!(
        r#"{{"id":"{PLUGIN_ID}","name":"Probe","version":"1.0.0","apiVersion":1,
            "permissions":[],"entry":"main.js"}}"#
    );
    let probe = frame_probe();
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for (name, data) in [
        ("manifest.json", manifest.as_bytes()),
        ("main.js", probe.as_bytes()),
    ] {
        zip.start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all(data).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

/// Builds the app from `compose` (what the scenario registers on a plain builder), opens the
/// hidden window on a top page embedding `frames`, runs it to the end and reports what happened.
fn run(
    scenario: &str,
    frames: &[Frame],
    compose: impl FnOnce(Builder<Wry>) -> Builder<Wry>,
) -> Outcome {
    let _one = ONE_AT_A_TIME
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let dir = TempDir::new("webview-proof");
    // A real install, where the plugin protocol looks: `<app data>/plugins/<id>`.
    plugin_store::install(
        &dir.path().join("plugins"),
        &dir.path().join("plugins.json"),
        &probe_plugin_package(),
        &[],
    )
    .unwrap();

    let mut context = tauri::test::mock_context::<Wry, _>(ProbeAssets::new(frames));
    context.config_mut().identifier = "org.example.webview-proof".to_owned();
    context.config_mut().app.app_directories_override =
        Some(AppDirectoriesOverride::Root(dir.path().to_path_buf()));

    let state = Arc::new(Probe::default());
    let (done, finished) = mpsc::channel();
    *state.done.lock().unwrap() = Some(done);

    let app = compose(Builder::<Wry>::default().any_thread())
        .manage(Arc::clone(&state))
        .invoke_handler(tauri::generate_handler![probe, probe_done])
        .build(context)
        .unwrap();
    let on_title = Arc::clone(&state);
    WebviewWindowBuilder::new(&app, "main", WebviewUrl::App("index.html".into()))
        .visible(false)
        .on_document_title_changed(move |window, title| {
            let Some(rest) = title.strip_prefix(FAILED_TITLE) else {
                return;
            };
            if on_title.report.lock().unwrap().is_some() {
                return; // `probe_done` ran; the app is already ending.
            }
            let (failure, report) = failure_from_title(rest);
            *on_title.failure.lock().unwrap() = Some(failure);
            *on_title.report.lock().unwrap() = Some(report);
            on_title.finish();
            window.app_handle().exit(EXIT_TOP_COULD_NOT_REPORT);
        })
        .build()
        .unwrap();

    let handle = app.handle().clone();
    let watchdog = std::thread::spawn(move || {
        if let Err(RecvTimeoutError::Timeout) = finished.recv_timeout(WATCHDOG) {
            handle.exit(EXIT_WATCHDOG);
        }
    });
    let exit_code = app.run_return(|_, _| {});
    // Unblocks the watchdog when the app ended without a report.
    state.done.lock().unwrap().take();
    watchdog.join().unwrap();

    let outcome = Outcome {
        exit_code,
        frames: frames.to_vec(),
        seen: state.seen.lock().unwrap().iter().cloned().collect(),
        report: state.report.lock().unwrap().clone().unwrap_or(Value::Null),
        failure: state.failure.lock().unwrap().clone(),
    };
    println!("{}", outcome.table(scenario));
    assert_eq!(
        outcome.exit_code,
        EXIT_FINISHED,
        "the probe did not finish ({EXIT_WATCHDOG}: the {} s watchdog; \
         {EXIT_TOP_COULD_NOT_REPORT}: the top page could not call `probe_done`):\n{}",
        WATCHDOG.as_secs(),
        outcome.table(scenario)
    );
    for frame in frames {
        assert!(
            outcome.frame(frame.tag()).is_some(),
            "the {} frame never reported (did not load or its script did not run):\n{}",
            frame.tag(),
            outcome.table(scenario)
        );
    }
    // A call counts once, where it ran: a late arrival (it ran, its caller reported otherwise)
    // or a call nobody reported fails the run.
    let calls = outcome.reported_calls();
    for (tag, verdict) in &calls {
        let ran = outcome.seen.contains(tag);
        assert_eq!(
            ran,
            *verdict == Verdict::Reached,
            "{tag} reported {verdict:?} but `probe` {} it (a late arrival when it ran):\n{}",
            if ran { "ran for" } else { "never ran for" },
            outcome.table(scenario)
        );
    }
    let reported: BTreeSet<&str> = calls.iter().map(|(tag, _)| tag.as_str()).collect();
    for tag in &outcome.seen {
        assert!(
            reported.contains(tag.as_str()),
            "`probe` ran for {tag}, which no page reported:\n{}",
            outcome.table(scenario)
        );
    }
    outcome
}

fn set(tags: &[&str]) -> BTreeSet<String> {
    tags.iter().map(|t| (*t).to_owned()).collect()
}

/// Tauri's default bootstrap with our protocols: the frames on our protocols do not reach the
/// command, the app's own documents do (the control), and each frame's outcome and cause are as
/// [`expected_with_default_bootstrap`] says. The sandboxed same-origin frame is only reported (an
/// opaque origin on the app's own host; not one of our frames).
#[test]
#[cfg_attr(not(windows), ignore = "needs a display")]
fn default_bootstrap_frames_on_our_protocols_are_refused() {
    let outcome = run("default bootstrap", &Frame::ALL, crate::protocols::register);
    let table = outcome.table("default bootstrap");
    let mut reached = outcome.seen.clone();
    reached.remove(Frame::SameSandboxed.tag());
    // Windows: WebView2 runs Tauri's scripts in every frame, so the same-origin frame calls the
    // command like the top page. WebKitGTK runs them in the top frame only.
    let expected = if cfg!(windows) {
        set(&["top", "same"])
    } else {
        set(&["top"])
    };
    assert_eq!(reached, expected, "{table}");
    let wrong: Vec<String> = Frame::ALL
        .into_iter()
        .filter_map(|f| expected_with_default_bootstrap(f).map(|want| (f, want)))
        .flat_map(|(f, want)| outcome.mismatches(f, &want))
        .collect();
    assert!(wrong.is_empty(), "{}\n{table}", wrong.join("\n"));
}

/// The schemes the shell proof registers on top of `shell_builder` so that it runs with every
/// protocol: those the shell built with `features` lacks. Registering one the shell already has
/// would silently replace it and hide a broken `shell_builder` (V1-HIDE-a r1, finding 2).
fn proof_extra_schemes(features: crate::features::Features) -> Vec<&'static str> {
    let shell = features.schemes();
    crate::features::Features::ALL_ON
        .schemes()
        .into_iter()
        .filter(|s| !shell.contains(s))
        .collect()
}

#[test]
fn the_shell_proof_adds_only_the_schemes_the_shipped_shell_lacks() {
    use crate::features::Features;
    assert_eq!(proof_extra_schemes(Features::ALL_OFF), vec![PLUGIN_SCHEME]);
    assert_eq!(proof_extra_schemes(Features::ALL_ON), Vec::<&str>::new());
}

/// The real shell: only the top page reaches the command, and no frame (same-origin ones
/// included) sees a `postMessage` to send one with.
#[test]
#[cfg_attr(not(windows), ignore = "needs a display")]
fn with_the_shell_only_the_top_frame_calls_commands() {
    const FRAMES: [Frame; 4] = [
        Frame::Same,
        Frame::SameSandboxed,
        Frame::Card,
        Frame::Plugin,
    ];
    // The shell as it is with plugins on: v1 ships without `jade-plugin://` (V1-HIDE-a), and the
    // plugin frame's barrier must still hold the day plugins come back.
    let extra = proof_extra_schemes(crate::features::shipped());
    let outcome = run("shell", &FRAMES, |b| {
        crate::protocols::register_only(crate::shell_builder(b), &extra)
    });
    assert_eq!(outcome.seen, set(&["top"]), "{}", outcome.table("shell"));
    assert_eq!(outcome.report["top"]["postMessage"], "function");
    for frame in FRAMES {
        assert_eq!(
            outcome.frame(frame.tag()).map(|r| &r["postMessage"]),
            Some(&json!("undefined")),
            "{}:\n{}",
            frame.tag(),
            outcome.table("shell")
        );
    }
}

/// The host-only page is what its name says, in both URL forms: the real card handler serves it
/// on the card frame host with no CSP, and the top page embeds it without a sandbox.
#[test]
fn the_host_only_page_is_on_the_card_host_without_csp_or_sandbox() {
    use crate::protocols::csp::handler_host;
    use tauri::http::{Request, StatusCode, header};

    let assets = ProbeAssets::new(&Frame::ALL);
    for form in [UrlForm::Scheme, UrlForm::HttpLocalhost] {
        let uri = format!("{CARD_SCHEME}://{}{HOST_ONLY_ASSET}", handler_host(form));
        let req = Request::builder().uri(&uri).body(Vec::new()).unwrap();
        let res = card::serve_on(form, &req, |path| {
            let bytes = <ProbeAssets as Assets<Wry>>::get(&assets, &AssetKey::from(path))?;
            Some(card::Asset {
                bytes: bytes.into_owned(),
                mime: "text/html".to_owned(),
            })
        });
        assert_eq!(res.status(), StatusCode::OK, "{uri}");
        assert!(
            res.headers().get(header::CONTENT_SECURITY_POLICY).is_none(),
            "{uri}"
        );
        assert_eq!(res.body(), frame_probe_page().as_bytes(), "{uri}");
    }
    assert!(Frame::HostOnly.src().starts_with(&base_url(CARD_SCHEME)));
    assert!(!Frame::HostOnly.sandboxed());
    // The frames the app embeds are sandboxed; the card frame is the document with the card CSP.
    assert!(Frame::Card.sandboxed() && Frame::Plugin.sandboxed());
    assert_eq!(
        card::asset_path(card::FRAME_PATH).as_deref(),
        Some(card::FRAME_ASSET)
    );
}

/// A top page's failure title gives its cause whole, and its report when the title kept it.
#[test]
fn a_failure_title_keeps_the_cause_when_the_report_is_cut() {
    let whole = format!("probe_done: no answer{REPORT_IN_TITLE}{{\"top\":{{\"own\":\"ok\"}}}}");
    assert_eq!(
        failure_from_title(&whole),
        (
            "probe_done: no answer".to_owned(),
            json!({"top": {"own": "ok"}})
        )
    );
    let cut = format!("probe_done: error: x{REPORT_IN_TITLE}{{\"top\":{{\"ow");
    let (cause, report) = failure_from_title(&cut);
    assert!(
        cause.starts_with("probe_done: error: x (the report was cut short"),
        "{cause}"
    );
    assert!(cause.ends_with("{\"top\":{\"ow)"), "{cause}");
    assert_eq!(report, Value::Null);
    assert_eq!(failure_from_title("odd"), ("odd".to_owned(), Value::Null));
}

/// The verdicts the expectations rely on are read from the probe's strings as intended.
#[test]
fn verdicts_read_the_probe_reports() {
    assert_eq!(Verdict::of(&json!("ok")), Verdict::Reached);
    assert_eq!(Verdict::of(&json!("no invoke")), Verdict::NoInvoke);
    assert_eq!(Verdict::of(&json!("no answer")), Verdict::NoAnswer);
    assert_eq!(
        Verdict::of(&json!("error: Command probe not allowed by ACL")),
        Verdict::AclRefused
    );
    assert_eq!(
        Verdict::of(&json!("error: Command other not allowed by ACL")),
        Verdict::Failed("Command other not allowed by ACL".to_owned())
    );
    assert_eq!(
        Verdict::of(&json!("error: Failed to fetch")),
        Verdict::Failed("Failed to fetch".to_owned())
    );
    assert_eq!(
        Verdict::of(&json!("no invoke at all")),
        Verdict::Unknown("no invoke at all".to_owned())
    );
    assert_eq!(
        Verdict::of(&Value::Null),
        Verdict::Unknown("null".to_owned())
    );
}
