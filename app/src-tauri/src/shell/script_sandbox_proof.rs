//! Real-webview proof that the custom scheduling sandbox runs under the app's own CSP
//! (SCRIPT-SANDBOX-CSP). The page is the built `script-sandbox.html`, served by the card protocol;
//! the host half of its protocol is written out here, because the app's own (`runner.ts`) is not a
//! file of its own in the build. Its URL is a unit test there, and e2e drives it.
//!
//! Needs `app/dist` and a display, like `card_media_proof.rs`. How to run it: `webrtc_proof.rs`, with
//! `test(/script_sandbox_proof/)`.
#![cfg(any(windows, target_os = "linux"))]

use std::net::TcpListener;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};

use serde_json::{Value, json};
use tauri::{Builder, Wry};

use super::card_media_proof::Built;
use super::webrtc_harness::{lan_address, run_page};
use super::webrtc_proof::open_hidden;
use crate::profile::store::tests::TempDir;
use crate::protocols::card::SCRIPT_SANDBOX_PATH;
use crate::protocols::csp::{CARD_SCHEME, app_csp, base_url};

/// A file of its own, because the app's CSP allows no inline script. `sandbox` loads a sandbox
/// frame and runs `SCRIPT` in it, as `runner.ts` does, and says how that ended.
const PROBE_JS: &str = r#"
const SCRIPT = __SCRIPT__;
const sandbox = (set) => new Promise((resolve) => {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  addEventListener("message", (e) => {
    if (e.source !== frame.contentWindow) return;
    if (e.data.type === "jade-sched-ready") {
      const input = { states: { good: 1 }, customData: { good: {} }, ctx: {} };
      frame.contentWindow.postMessage(
        { type: "jade-sched-run", id: 1, script: SCRIPT, input, timeoutMs: 4000 }, "*");
    }
    if (e.data.type === "jade-sched-result") resolve(e.data.reply);
  });
  set(frame);
  document.body.appendChild(frame);
  setTimeout(() => resolve("never ready"), 8000);
});
Promise.all([
  sandbox((frame) => { frame.src = __URL__; }),
  sandbox((frame) => { frame.srcdoc = __DOCUMENT__; }),
]).then(([served, srcdoc]) =>
  window.__TAURI_INTERNALS__.invoke("probe_done", { docs: { served, srcdoc } }));
"#;

/// Counts the connections to a port of this machine's LAN address.
fn listener() -> (String, Arc<AtomicUsize>) {
    let listener = TcpListener::bind((lan_address(), 0)).unwrap();
    let address = listener.local_addr().unwrap().to_string();
    let seen = Arc::new(AtomicUsize::new(0));
    let count = Arc::clone(&seen);
    std::thread::spawn(move || {
        while listener.accept().is_ok() {
            count.fetch_add(1, SeqCst);
        }
    });
    (address, seen)
}

/// Runs `script` in the served page and in a `srcdoc` copy of it, under the app's CSP. The window's
/// page has a preconnect link to `link`, which no CSP stops.
fn observe(scenario: &str, builder: Builder<Wry>, script: &str, link: &str) -> Value {
    let document = std::fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../dist")
            .join(SCRIPT_SANDBOX_PATH.trim_start_matches('/')),
    )
    .expect("NOT MEASURED: run `pnpm -C app exec vite build` first");
    let url = base_url(CARD_SCHEME) + SCRIPT_SANDBOX_PATH.trim_start_matches('/');
    let probe = PROBE_JS
        .replace("__SCRIPT__", &json!(script).to_string())
        .replace("__URL__", &json!(url).to_string())
        .replace("__DOCUMENT__", &json!(document).to_string());
    let top = format!(
        "<!doctype html><html><head><link rel=\"preconnect\" href=\"http://{link}\"></head>\
         <body><script src=\"/probe.js\"></script></body></html>"
    );
    let assets = Built::with(
        SCRIPT_SANDBOX_PATH,
        vec![("/index.html", top), ("/probe.js", probe)],
    );
    let dir = TempDir::new("script-sandbox-proof");
    let seen = run_page(
        builder.any_thread(),
        dir.path(),
        assets,
        Some(app_csp()),
        |app| open_hidden(app, true),
    )
    .unwrap();
    println!("SUMMARY script sandbox under the app's CSP, {scenario}: {seen}");
    seen
}

/// The shipped shell, its navigation guard included: a script changes a state and sees no Tauri.
/// The control is the page as it was, in a `srcdoc` frame, which inherits the app's CSP.
#[test]
#[ignore = "opens a real webview"]
fn a_custom_script_runs_under_the_apps_csp() {
    let script = "states.good = 42; \
        customData.good.tauri = typeof __TAURI_INTERNALS__ + typeof document;";
    let builder = crate::shell_builder(Builder::default());
    let seen = observe("shell", builder, script, "127.0.0.1:9");
    let served = &seen["served"];
    assert_eq!(served["ok"], true, "{seen}");
    assert_eq!(served["states"]["good"], 42, "{seen}");
    assert_eq!(
        served["customData"]["good"]["tauri"], "undefinedundefined",
        "{seen}"
    );
    assert_eq!(seen["srcdoc"], "never ready", "{seen}");
}

/// Without the shell, whose dead proxy would hide a hole in the CSP: `import()` is the one loader
/// the worker's prelude can't take away, and the page's policy refuses it. The control link, in the
/// window's own page, shows that the listeners do see this webview connect.
#[test]
#[ignore = "opens a real webview"]
fn a_custom_script_cannot_reach_the_network() {
    let (target, reached) = listener();
    let (link, control) = listener();
    let script = format!(
        "try {{ await import(\"http://{target}/x.js\"); customData.good.net = \"loaded\"; }} \
         catch (e) {{ customData.good.net = \"refused\"; }}"
    );
    let builder = crate::protocols::register(Builder::default());
    let seen = observe("no shell", builder, &script, &link);
    assert_eq!(
        seen["served"]["customData"]["good"]["net"], "refused",
        "{seen}"
    );
    assert!(
        control.load(SeqCst) > 0,
        "NOT MEASURED: the control link did not connect"
    );
    assert_eq!(reached.load(SeqCst), 0, "the script reached the network");
}
