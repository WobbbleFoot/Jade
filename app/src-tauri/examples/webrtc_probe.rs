//! WebRTC and preconnect links in this OS's own webview, without Jade's shell (SEC-CARD-NET-b1),
//! and the same with the dead proxy Jade's windows carry on macOS (MAC-PROXY). It exists for
//! macOS, where the tests in `src/shell/webrtc_proof.rs` can't run. The harness and what it
//! measures: `src/shell/webrtc_harness.rs`.
//!
//! ```text
//! cargo run -p jade-app --example webrtc_probe
//! cargo run -p jade-app --example webrtc_probe -- --dead-proxy
//! cargo run -p jade-app --example webrtc_probe -- -WebKitDebugPeerConnectionEnabled NO
//! ```
//!
//! `--dead-proxy` runs itself without the proxy first (the control, in its own process), then with
//! it, and judges: no preconnect link may connect, and the page, the card, its image and its sound
//! must still load. What WebRTC and the resolver do is printed without a verdict.
//!
//! `--dns-port <port>` adds links that name hosts under `webview-probe.test` and counts who asks
//! that port on 127.0.0.1 for them. On macOS a file `/etc/resolver/webview-probe.test` with
//! `nameserver 127.0.0.1` and `port <port>` sends the questions there. Don't use it without: the
//! questions then go to the machine's own resolver.
//!
//! The third form measures whether a user default turns WebRTC off (option M2). macOS reads
//! `-<key> <value>` pairs of a process's own arguments as user defaults for that process
//! (`NSArgumentDomain`), so nothing is saved to disk and the probe needs no code for it. The key
//! names are from memory and undocumented. A constructor that is still there means "these keys do
//! nothing on this macOS", not "no key can".
//!
//! Exit codes: 0 measured, and with `--dead-proxy` every check passed; 1 NOT MEASURED (a document
//! did not report, the control link did not connect or, in a control run, the top page's WebRTC
//! reached no listener, so a zero elsewhere means nothing); 3 the run failed; 4 with
//! `--dead-proxy`, a check failed; 64 a bad argument.

// The shell's own proxy setting; the rest of that file is for the shell.
#[allow(dead_code)]
#[path = "../src/shell/webrtc.rs"]
mod webrtc;
#[path = "../src/shell/webrtc_harness.rs"]
mod webrtc_harness;

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Arc;

use jade_app_lib::profile::{AppState, ProfileStore};
use jade_app_lib::protocols;
use jade_core::time::SystemClock;
use serde_json::{Value, json};
use webrtc_harness::{
    CARD_LINKS, CHANNELS, DOCS, MEDIA, Observed, Outcome, judge_proxy, media_bytes, run,
};

const DEAD_PROXY: &str = "--dead-proxy";
const DNS_PORT: &str = "--dns-port";
/// The line a control run prints for the run with the proxy.
const FACTS_LINE: &str = "FACTS ";

/// Why the numbers of a control run can't be trusted, if they can't.
fn not_measured(seen: &Observed, with_defaults: bool) -> Option<String> {
    if let Some(doc) = DOCS.into_iter().find(|doc| seen.ctor(doc).is_none()) {
        return Some(format!("the {doc} document did not report"));
    }
    if seen.connections("link-top") == 0 {
        return Some("the control preconnect link did not connect".to_owned());
    }
    if !with_defaults && seen.bytes("stun-top") == 0 {
        return Some("the top page's WebRTC reached no listener".to_owned());
    }
    None
}

/// An open profile in `dir` with the image and the sound the card asks for.
fn profile(dir: &Path) -> Result<AppState, String> {
    let store = ProfileStore::new(dir).map_err(|e| format!("no profile folder: {e:?}"))?;
    let state = AppState::new(store, Arc::new(SystemClock));
    state
        .open_on_launch()
        .map_err(|e| format!("no profile: {e:?}"))?;
    for (name, bytes) in MEDIA.into_iter().zip(media_bytes()) {
        state
            .with_col_blocking(|col| col.add_media_file(name, &bytes))
            .map_err(|e| format!("could not store {name}: {e:?}"))?;
    }
    Ok(state)
}

/// One window on the harness's pages, with or without the shell's proxy.
fn observe(proxy: bool, dns: Option<u16>) -> Result<Observed, String> {
    let dir = std::env::temp_dir().join(format!("jade-webrtc-probe-{}", std::process::id()));
    let outcome = profile(&dir.join("profile")).and_then(|state| {
        let builder = protocols::register(tauri::Builder::default()).manage(state);
        run(builder, &dir, dns, |app| {
            let window = tauri::WebviewWindowBuilder::new(app, "main", Default::default())
                .title("webrtc probe");
            // What a macOS build that carries its own page gets, on any system this runs on.
            let window = match webrtc::proxy_for(true, !proxy) {
                Some(url) => window.proxy_url(url),
                None => window,
            };
            window
                .build()
                .map(|_| ())
                .map_err(|e| format!("could not open the window: {e}"))
        })
    });
    // Only this run's own folder; a leftover in the temp folder does no harm.
    let _ = std::fs::remove_dir_all(&dir);
    outcome
}

/// What [`judge_proxy`] compares.
fn facts(seen: &Observed) -> Value {
    let docs: BTreeMap<_, _> = DOCS.map(|d| (d, seen.ctor(d).is_some())).into();
    let links: BTreeMap<_, _> = ["link-top"]
        .into_iter()
        .chain(CARD_LINKS)
        .map(|link| (link, seen.connections(link)))
        .collect();
    json!({"docs": docs, "links": links, "media": seen.card_media()})
}

/// What this program sees without the proxy, from a process of its own.
fn control(dns: Option<u16>) -> Result<Value, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut command = std::process::Command::new(exe);
    if let Some(port) = dns {
        command.args([DNS_PORT, &port.to_string()]);
    }
    let out = command
        .output()
        .map_err(|e| format!("could not start the control: {e}"))?;
    let text = String::from_utf8_lossy(&out.stdout);
    print!("{text}");
    eprint!("{}", String::from_utf8_lossy(&out.stderr));
    text.lines()
        .find_map(|line| line.strip_prefix(FACTS_LINE))
        .and_then(|facts| serde_json::from_str(facts).ok())
        .ok_or_else(|| "the control printed no numbers".to_owned())
}

fn with_dead_proxy(dns: Option<u16>) -> Result<i32, String> {
    let control = control(dns)?;
    let seen = observe(true, dns)?;
    print!("{}", seen.table("no shell, dead proxy"));
    let checks = judge_proxy(&control, &facts(&seen));
    for (what, outcome) in &checks {
        println!("RESULT: dead proxy, {what}: {outcome:?}");
    }
    let any = |wanted| checks.iter().any(|(_, outcome)| *outcome == wanted);
    Ok(if any(Outcome::Failed) {
        4
    } else if any(Outcome::NotMeasured) {
        1
    } else {
        0
    })
}

fn without_proxy(args: &[String], dns: Option<u16>) -> Result<i32, String> {
    let seen = observe(false, dns)?;
    print!(
        "{}",
        seen.table(&format!("no shell, arguments [{}]", args.join(" ")))
    );
    println!("{FACTS_LINE}{}", facts(&seen));
    let with_defaults = args.iter().any(|a| a.starts_with("-WebKit"));
    if let Some(why) = not_measured(&seen, with_defaults) {
        println!("RESULT: NOT MEASURED, {why}");
        return Ok(1);
    }
    println!("RESULT: MEASURED");
    for channel in CHANNELS {
        if seen.bytes(&format!("{channel}-top")) == 0 {
            let why = seen.untried("top", channel).unwrap_or("no error");
            println!("RESULT: {channel} NOT MEASURED, the top page sent nothing ({why})");
        }
    }
    Ok(0)
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let dns = match args.iter().position(|a| a == DNS_PORT) {
        None => None,
        Some(at) => match args.get(at + 1).and_then(|port| port.parse().ok()) {
            Some(port) => Some(port),
            None => {
                println!("RESULT: FAILED, {DNS_PORT} needs a port");
                std::process::exit(64);
            }
        },
    };
    let outcome = if args.iter().any(|a| a == DEAD_PROXY) {
        with_dead_proxy(dns)
    } else {
        without_proxy(&args, dns)
    };
    std::process::exit(outcome.unwrap_or_else(|e| {
        println!("RESULT: FAILED, {e}");
        3
    }));
}
