//! Real-webview proof that the custom scheduling sandbox runs under the app's own CSP
//! (SCRIPT-SANDBOX-CSP). The page is the built `script-sandbox.html`, served by the card protocol;
//! the host half of its protocol is written out here, because the app's own (`runner.ts`) is not a
//! file of its own in the build. Its URL is a unit test there, and e2e drives it.
//!
//! Needs `app/dist` and a display, like `card_media_proof.rs`. How to run it: `webrtc_proof.rs`, with
//! `test(/script_sandbox_proof/)`.
#![cfg(any(windows, target_os = "linux"))]

use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};

use serde_json::{Value, json};
use tauri::Builder;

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
const control = new Promise((resolve) => {
  if (!__CONTROL__) { resolve(null); return; }
  const frame = document.createElement("iframe");
  addEventListener("message", (e) => {
    if (e.source === frame.contentWindow) resolve(e.data);
  });
  frame.src = __CONTROL__;
  document.body.appendChild(frame);
  setTimeout(() => resolve("no answer"), 30000);
});
Promise.all([
  sandbox((frame) => { frame.src = __URL__; }),
  sandbox((frame) => { frame.srcdoc = __DOCUMENT__; }),
  control,
]).then(([served, srcdoc, control]) =>
  window.__TAURI_INTERNALS__.invoke("probe_done", { docs: { served, srcdoc, control } }));
"#;

/// Where the control page sits: the card protocol serves `/assets/*` with no CSP, and the app's CSP
/// lets a frame of that origin in.
const CONTROL_ASSET: &str = "/assets/control.html";

/// The control: this webview, on this machine, does reach the listener from a page without a CSP.
/// It asks until an answer comes back, so the run waits for the connection, not for a moment.
/// Any one connection is enough: this page's request, its preconnect link, or the one in the
/// window's page. An engine that asks the user before a request to the local network (newer
/// Chromium) could hold up the first, but `webrtc_proof.rs` sees preconnects get through there.
const CONTROL_PAGE: &str = r#"<!doctype html><html><head>
<link rel="preconnect" href="http://__TARGET__"></head><body><script>
(async () => {
  for (;;) {
    try {
      await fetch("http://__TARGET__/", { mode: "no-cors", cache: "no-store" });
      parent.postMessage("reached", "*");
      return;
    } catch { await new Promise((retry) => setTimeout(retry, 500)); }
  }
})();
</script></body></html>"#;

/// Counts the connections to a port of this machine's LAN address, and answers each.
fn listener() -> (String, Arc<AtomicUsize>) {
    let listener = TcpListener::bind((lan_address(), 0)).unwrap();
    let address = listener.local_addr().unwrap().to_string();
    let seen = Arc::new(AtomicUsize::new(0));
    let count = Arc::clone(&seen);
    std::thread::spawn(move || {
        while let Ok((mut stream, _)) = listener.accept() {
            count.fetch_add(1, SeqCst);
            // A preconnect sends nothing, so one thread each: it must not hold up the next.
            std::thread::spawn(move || {
                let _ = stream.read(&mut [0; 2048]);
                let _ = stream.write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                );
            });
        }
    });
    (address, seen)
}

/// Runs `script` in the served page and in a `srcdoc` copy of it, under the app's CSP. With the
/// `shell`, the app as shipped; without it, also without Jade's WebView2 arguments, whose dead
/// proxy hides every connection, and with the control page reaching for `control`.
fn observe(scenario: &str, script: &str, shell: bool, control: Option<&str>) -> Value {
    let document = std::fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../dist")
            .join(SCRIPT_SANDBOX_PATH.trim_start_matches('/')),
    )
    .expect("NOT MEASURED: run `pnpm -C app exec vite build` first");
    let url = base_url(CARD_SCHEME) + SCRIPT_SANDBOX_PATH.trim_start_matches('/');
    let control_url =
        control.map(|_| base_url(CARD_SCHEME) + CONTROL_ASSET.trim_start_matches('/'));
    let control_page = CONTROL_PAGE.replace("__TARGET__", control.unwrap_or_default());
    let probe = PROBE_JS
        .replace("__SCRIPT__", &json!(script).to_string())
        .replace("__URL__", &json!(url).to_string())
        .replace("__CONTROL__", &json!(control_url).to_string())
        .replace("__DOCUMENT__", &json!(document).to_string());
    let link = control.map_or(String::new(), |target| {
        format!("<link rel=\"preconnect\" href=\"http://{target}\">")
    });
    let top = format!(
        "<!doctype html><html><head>{link}</head><body><script src=\"/probe.js\"></script></body></html>"
    );
    let assets = Built::with(
        SCRIPT_SANDBOX_PATH,
        vec![
            ("/index.html", top),
            ("/probe.js", probe),
            (CONTROL_ASSET, control_page),
        ],
    );
    let builder = if shell {
        crate::shell_builder(Builder::default())
    } else {
        crate::protocols::register(Builder::default())
    };
    let dir = TempDir::new("script-sandbox-proof");
    let seen = run_page(
        builder.any_thread(),
        dir.path(),
        assets,
        Some(app_csp()),
        |app| open_hidden(app, shell),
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
    let seen = observe("shell", script, true, None);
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
/// the worker's prelude can't take away, and the page's policy refuses it. "NOT MEASURED" means the
/// control page got no answer; any other failure is a hole.
#[test]
#[ignore = "opens a real webview"]
fn a_custom_script_cannot_reach_the_network() {
    let (target, reached) = listener();
    let (control_target, control) = listener();
    let script = format!(
        "try {{ await import(\"http://{target}/x.js\"); customData.good.net = \"loaded\"; }} \
         catch (e) {{ customData.good.net = \"refused\"; }}"
    );
    let seen = observe("no shell", &script, false, Some(&control_target));
    let (reached, control) = (reached.load(SeqCst), control.load(SeqCst));
    println!("SUMMARY connections: the script {reached}, the control {control}");
    assert_eq!(reached, 0, "the script reached the network: {seen}");
    assert!(
        control > 0,
        "NOT MEASURED: the control page got no answer: {seen}"
    );
    assert_eq!(
        seen["served"]["customData"]["good"]["net"], "refused",
        "{seen}"
    );
}
