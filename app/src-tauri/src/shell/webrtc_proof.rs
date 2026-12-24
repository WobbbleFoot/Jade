//! Real-webview proof that WebRTC is off in every document of a Jade window (SEC-CARD-NET-b1),
//! and that preconnect links in a card open no connection (SEC-CARD-PRECONNECT). The harness and
//! what it measures: `webrtc_harness.rs`.
//!
//! The tests that open a window are ignored by default: they need a display, and CI runs them in
//! their own report-only step. nextest gives each its own process (GTK initialises on one thread):
//!
//! ```text
//! cargo nextest run -p jade-app --lib --run-ignored only -E 'test(/webrtc_proof/)' \
//!     --no-fail-fast --success-output immediate
//! ```
//!
//! macOS is left out for the reason `webview_proof.rs` gives; `examples/webrtc_probe.rs` runs the
//! harness there, bare and with the dead proxy.
#![cfg(any(windows, target_os = "linux"))]

use std::collections::BTreeMap;
use std::sync::Arc;

use jade_core::time::SystemClock;
use serde_json::json;
use tauri::{AppHandle, Builder, WebviewUrl, WebviewWindowBuilder, Wry};

use super::webrtc_harness::{
    CARD_LINKS, CHANNELS, DOCS, Extras, MEDIA, Observed, Outcome, judge_far, judge_proxy,
    judge_script, media_bytes, run,
};
use crate::commands::windows::WindowKind;
use crate::profile::store::tests::TempDir;
use crate::profile::{AppState, ProfileStore};

fn observe(
    scenario: &str,
    builder: Builder<Wry>,
    open: impl FnOnce(&AppHandle<Wry>) -> Result<(), String>,
) -> Observed {
    let dir = TempDir::new("webrtc-proof");
    let seen = run(builder.any_thread(), dir.path(), Extras::default(), open).unwrap();
    println!("{}", seen.table(scenario));
    seen
}

/// Opens a hidden window as a plain Tauri app would; `shell` adds the arguments Jade's own
/// windows carry on Windows.
pub(super) fn open_hidden(app: &AppHandle<Wry>, shell: bool) -> Result<(), String> {
    let builder =
        WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into())).visible(false);
    #[cfg(windows)]
    let builder = if shell {
        builder.additional_browser_args(super::webrtc::WEBVIEW2_BROWSER_ARGS)
    } else {
        builder
    };
    #[cfg(not(windows))]
    let _ = shell;
    builder.build().map(|_| ()).map_err(|e| e.to_string())
}

/// The engine as it comes, with Jade's protocols only.
fn bare() -> Observed {
    observe(
        "control, without the shell",
        crate::protocols::register(Builder::default()),
        |app| open_hidden(app, false),
    )
}

/// What one listener received: TCP connections and bytes.
type Received = (usize, usize);

/// What the control saw, from a process of its own.
struct Control {
    /// Its test passed: every document and the preconnect link sent what they must.
    passed: bool,
    received: BTreeMap<String, Received>,
    output: String,
}

/// The line the control prints for [`control`].
const CONTROL_LINE: &str = "CONTROL ";

fn channel_names() -> impl Iterator<Item = String> {
    CHANNELS
        .into_iter()
        .flat_map(|channel| DOCS.map(|doc| format!("{channel}-{doc}")))
}

fn received(seen: &Observed) -> BTreeMap<String, Received> {
    channel_names()
        .map(|name| {
            let got = (seen.connections(&name), seen.bytes(&name));
            (name, got)
        })
        .collect()
}

/// What this engine sends when nothing stops it.
fn control() -> Control {
    let out = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "--ignored", "--nocapture"])
        .arg("shell::webrtc_proof::webrtc_control_without_the_shell")
        .output()
        .unwrap();
    let text = String::from_utf8_lossy(&out.stdout);
    let received = text
        .lines()
        .find_map(|line| line.split_once(CONTROL_LINE))
        .and_then(|(_, map)| serde_json::from_str(map).ok())
        .unwrap_or_default();
    Control {
        passed: out.status.success() && text.contains("1 passed"),
        received,
        output: format!("{text}{}", String::from_utf8_lossy(&out.stderr)),
    }
}

impl Control {
    /// Without a control that sends, "nothing arrived" says nothing.
    fn assert_passed(&self) {
        assert!(
            self.passed,
            "NOT MEASURED: the control doesn't send on every channel it must on this engine\n{}",
            self.output
        );
    }
}

/// What a channel's two numbers together say.
#[derive(Debug, PartialEq)]
enum Verdict {
    Blocked,
    Sent,
    /// The control sent nothing, or the page never got to try, so a zero proves nothing.
    NotMeasured,
}

fn verdict(control: Received, shell: Received, untried: Option<&str>) -> Verdict {
    if shell != (0, 0) {
        Verdict::Sent
    } else if control.1 == 0 || untried.is_some() {
        Verdict::NotMeasured
    } else {
        Verdict::Blocked
    }
}

/// One line per channel and document; CI puts the `SUMMARY` lines on the run's page.
fn verdict_line(name: &str, control: Received, shell: Received, untried: Option<&str>) -> String {
    let words = match verdict(control, shell, untried) {
        Verdict::Blocked => "ok",
        Verdict::Sent => "LEAK",
        Verdict::NotMeasured => "NOT MEASURED",
    };
    let connections = match shell.0 {
        0 => String::new(),
        n => format!(" in {n} connections"),
    };
    let why = untried.map_or(String::new(), |why| format!(", not tried: {why}"));
    format!(
        "SUMMARY RESULT {name}: {words}, {} bytes{connections} (control {} bytes{why})",
        shell.1, control.1
    )
}

#[test]
fn a_zero_counts_only_when_the_control_sent_bytes() {
    assert_eq!(verdict((0, 120), (0, 0), None), Verdict::Blocked);
    assert_eq!(verdict((0, 0), (0, 0), None), Verdict::NotMeasured);
    // A control connection without a byte is not enough, but any contact with the shell is a leak.
    assert_eq!(verdict((1, 0), (0, 0), None), Verdict::NotMeasured);
    assert_eq!(verdict((1, 28), (1, 0), None), Verdict::Sent);
    assert_eq!(verdict((0, 0), (0, 120), None), Verdict::Sent);
    // The page's own script failed there: nothing was tried.
    assert_eq!(
        verdict((0, 120), (0, 0), Some("TypeError")),
        Verdict::NotMeasured
    );
    assert_eq!(
        verdict_line("stun-card", (0, 0), (0, 0), None),
        "SUMMARY RESULT stun-card: NOT MEASURED, 0 bytes (control 0 bytes)"
    );
    assert_eq!(
        verdict_line("icetcp-card", (1, 28), (2, 56), None),
        "SUMMARY RESULT icetcp-card: LEAK, 56 bytes in 2 connections (control 28 bytes)"
    );
}

/// The macOS check (`examples/webrtc_probe.rs --dead-proxy`) passes only on what the control showed.
#[test]
fn the_proxy_check_needs_a_control_that_connects() {
    let facts = |links: usize, ran: bool, media: &str| {
        json!({
            "docs": {"top": ran, "card": ran, "srcdoc": ran},
            "links": {"link-top": links, "link-card-markup": links, "link-card-script": links,
                      "link-srcdoc": links},
            "media": {"image": media, "sound": media},
        })
    };
    let all = |control, proxy| {
        let checks = judge_proxy(&control, &proxy);
        assert_eq!(checks.len(), 9);
        let outcome = |c: &(String, Outcome)| c.1;
        let (links, loads) = checks.split_at(4);
        let same = |part: &[(String, Outcome)]| {
            assert!(part.iter().all(|c| c.1 == part[0].1), "{part:?}");
            outcome(&part[0])
        };
        (same(links), same(loads))
    };
    use Outcome::{Failed, NotMeasured, Ok};
    let good = || facts(1, true, "loaded");
    assert_eq!(all(good(), facts(0, true, "loaded")), (Ok, Ok));
    assert_eq!(all(good(), good()), (Failed, Ok));
    assert_eq!(all(good(), facts(0, false, "error")), (Ok, Failed));
    // The control shows nothing: a zero with the proxy proves nothing, but a connection still fails.
    let nothing = || facts(0, false, "error");
    assert_eq!(all(nothing(), nothing()), (NotMeasured, NotMeasured));
    assert_eq!(all(nothing(), good()), (Failed, Ok));
    assert_eq!(all(json!(null), json!(null)), (NotMeasured, NotMeasured));
}

/// The same for `--no-constructors`: a zero, a refusal or a silence counts only next to a control
/// that shows the way in works.
#[test]
fn the_constructor_check_needs_a_control_that_sends() {
    let facts = |ctors: serde_json::Value, sent: usize| {
        let sent: BTreeMap<_, _> = CHANNELS.map(|c| (format!("{c}-late"), sent)).into();
        json!({"ctors": ctors, "sent": sent})
    };
    let judge = |doc, control: &serde_json::Value, script| {
        let checks = judge_script(&[doc], control, &script);
        checks.into_iter().map(|c| c.1).collect::<Vec<_>>()
    };
    use Outcome::{Failed, NotMeasured, Ok};
    let late = |ctor: &str, sent| facts(json!({"late": ctor}), sent);
    let control = late("function", 100);
    assert_eq!(judge("late", &control, late("undefined", 0)), [Ok, Ok]);
    assert_eq!(judge("late", &control, late("function", 0)), [Failed, Ok]);
    assert_eq!(judge("late", &control, late("undefined", 1)), [Ok, Failed]);
    assert_eq!(judge("late", &control, json!(null)), [NotMeasured; 2]);
    assert_eq!(
        judge("late", &json!(null), late("undefined", 0)),
        [NotMeasured; 2]
    );
    // One channel of the control is enough, none is not.
    let mut quiet = late("function", 0);
    quiet["sent"]["icetcp-late"] = json!(1);
    assert_eq!(judge("late", &quiet, late("undefined", 0)), [Ok, Ok]);
    assert_eq!(judge("late", &quiet, late("undefined", 1)), [Ok, Failed]);
    let quiet = late("function", 0);
    assert_eq!(
        judge("late", &quiet, late("undefined", 0)),
        [Ok, NotMeasured]
    );

    let ctors = |map| facts(map, 0);
    let open = ctors(json!({"blank-top": "function", "js-top": "function"}));
    let nothing = json!(null);
    let blank = |ctor: &str| ctors(json!({"blank": ctor}));
    assert_eq!(judge("blank", &open, blank("refused")), [Ok]);
    assert_eq!(judge("blank", &nothing, blank("refused")), [NotMeasured]);
    assert_eq!(judge("blank", &open, blank("function")), [Failed]);
    // Open to the card, even if there is no constructor in it now.
    assert_eq!(judge("blank", &open, blank("undefined")), [Failed]);
    assert_eq!(judge("blank", &open, nothing.clone()), [NotMeasured]);
    let ran = || ctors(json!({"js-top": "undefined"}));
    assert_eq!(judge("js-markup", &open, ran()), [Ok]);
    assert_eq!(judge("js-markup", &nothing, ran()), [NotMeasured]);
    assert_eq!(judge("js-markup", &open, nothing.clone()), [NotMeasured]);
    let leaked = ctors(json!({"js-top": "undefined", "js-markup": "undefined"}));
    assert_eq!(judge("js-markup", &open, leaked), [Failed]);
}

/// `--far` passes only on a capture that shows the control and ran to the end.
#[test]
fn the_outside_address_check_needs_a_complete_capture() {
    // A line as macOS prints it.
    let syn = |ip: &str, port: u16, flags: &str| {
        format!(
            "00:43:17.390279 IP 192.168.64.7.60153 > {ip}.{port}: Flags [{flags}], seq 1257005707, \
             win 65535, options [mss 1460], length 0\n"
        )
    };
    let control = syn("192.0.2.2", 80, "SEW") + &syn("192.0.2.2", 443, "S");
    let end = syn("192.0.2.3", 80, "S");
    let full = format!("{control}{end}");
    let asked = |lines: &[&str]| lines.iter().map(|l| (*l).to_owned()).collect::<Vec<_>>();
    let connect = asked(&["CONNECT 192.0.2.1:443 HTTP/1.1"]);
    let judge = |packets: &str, asked: &[String]| {
        let checks = judge_far("192.0.2.1".parse().unwrap(), packets, asked);
        checks.into_iter().map(|c| c.1).collect::<Vec<_>>()
    };
    use Outcome::{Failed, NotMeasured, Ok};
    assert_eq!(judge(&full, &connect), [Ok, Ok, Ok]);
    // One direct packet fails, whatever else the capture shows.
    let direct = syn("192.0.2.1", 443, "SEW");
    assert_eq!(
        judge(&format!("{full}{direct}"), &connect),
        [Ok, Failed, Ok]
    );
    assert_eq!(judge(&direct, &connect), [NotMeasured, Failed, Ok]);
    // No capture, no control, a control on one port only, a capture that stopped early.
    assert_eq!(judge("", &connect), [NotMeasured, NotMeasured, Ok]);
    assert_eq!(judge(&end, &connect), [NotMeasured, NotMeasured, Ok]);
    let one = syn("192.0.2.2", 80, "S") + &end;
    assert_eq!(judge(&one, &connect), [Ok, NotMeasured, Ok]);
    assert_eq!(judge(&control, &connect), [NotMeasured, NotMeasured, Ok]);
    // Nobody asked the proxy, or only for other addresses.
    let other = asked(&[
        "CONNECT 192.0.2.10:443 HTTP/1.1",
        "a connection without a request",
    ]);
    assert_eq!(judge(&full, &other), [Ok, Ok, NotMeasured]);
}

/// The channels the control must send on in every document: all of them in WebView2. WebKitGTK is
/// asked for STUN only (`webrtc_harness.rs`), because the proof there is that no document has a
/// constructor; the other lines say NOT MEASURED.
fn must_send() -> &'static [&'static str] {
    if cfg!(windows) { &CHANNELS } else { &["stun"] }
}

/// Linux: no document has a constructor. Windows: they all do, and none reaches the network.
fn assert_webrtc_is_off(control: &Control, seen: &Observed, scenario: &str) {
    let shell = received(seen);
    let sent = |name: &str| control.received.get(name).copied().unwrap_or_default();
    // All of them before the first assertion, so one leak doesn't hide the other numbers.
    println!("SUMMARY RESULT window: {scenario}");
    for channel in CHANNELS {
        for doc in DOCS {
            let name = format!("{channel}-{doc}");
            let untried = seen.untried(doc, channel);
            println!(
                "{}",
                verdict_line(&name, sent(&name), shell[&name], untried)
            );
        }
    }
    control.assert_passed();
    let table = seen.table(scenario);
    let want = if cfg!(windows) {
        "function"
    } else {
        "undefined"
    };
    for doc in DOCS {
        assert_eq!(seen.ctor(doc), Some(want), "{doc}\n{table}");
        for channel in CHANNELS {
            let name = format!("{channel}-{doc}");
            let got = verdict(sent(&name), shell[&name], seen.untried(doc, channel));
            let unmeasured_is_fine = !must_send().contains(&channel);
            assert!(
                got == Verdict::Blocked || (got == Verdict::NotMeasured && unmeasured_is_fine),
                "{name}: {got:?}\n{table}"
            );
        }
    }
}

/// No link connects, the top page's included: the engine setting covers the whole webview.
fn assert_no_preconnect(seen: &Observed, table: &str) {
    for link in ["link-top"].into_iter().chain(CARD_LINKS) {
        assert_eq!(seen.connections(link), 0, "{link}\n{table}");
    }
}

/// The control: without the shell every document has WebRTC and sends bytes on every channel
/// ([`must_send`]), and preconnect links connect.
#[test]
#[ignore = "opens a real webview"]
fn webrtc_control_without_the_shell() {
    let seen = bare();
    let table = seen.table("control");
    println!("{CONTROL_LINE}{}", json!(received(&seen)));
    for doc in DOCS {
        assert_eq!(seen.ctor(doc), Some("function"), "{doc}\n{table}");
        for channel in must_send() {
            let name = format!("{channel}-{doc}");
            assert!(seen.bytes(&name) > 0, "NOT MEASURED: {name}\n{table}");
        }
    }
    // The preconnect control. Whether the card's own links connect too is known for WebKitGTK only.
    assert!(seen.connections("link-top") > 0, "{table}");
    if cfg!(target_os = "linux") {
        for link in CARD_LINKS {
            assert_eq!(seen.connections(link), 1, "{link}\n{table}");
        }
    }
}

#[test]
#[ignore = "opens a real webview"]
fn webrtc_is_off_in_every_document() {
    let control = control();
    let scenario = "shell";
    let seen = observe(scenario, crate::shell_builder(Builder::default()), |app| {
        open_hidden(app, true)
    });
    assert_webrtc_is_off(&control, &seen, scenario);
}

/// Secondary windows are built on a pool thread (the async `windows_open`), so the plugin's hook
/// reaches the event loop as a task of its own, after the webview exists. This checks that it still
/// lands before the first document gets its globals.
#[test]
#[ignore = "opens a real webview"]
fn webrtc_is_off_in_a_window_opened_off_the_main_thread() {
    let control = control();
    let scenario = "shell, window opened off the main thread";
    let seen = observe(scenario, crate::shell_builder(Builder::default()), |app| {
        let app = app.clone();
        std::thread::spawn(move || {
            super::windows::open_or_focus(&app, WindowKind::Browse).unwrap();
        });
        Ok(())
    });
    assert_webrtc_is_off(&control, &seen, scenario);
    assert_no_preconnect(&seen, &seen.table(scenario));
}

/// An open profile in `dir` whose media folder holds `files`.
pub(super) fn profile_with_media(dir: &TempDir, files: &[(&str, Vec<u8>)]) -> AppState {
    let state = AppState::new(
        ProfileStore::new(dir.path()).unwrap(),
        Arc::new(SystemClock),
    );
    state.open_on_launch().unwrap();
    for (name, bytes) in files {
        let stored = state.with_col_blocking(|col| col.add_media_file(name, bytes));
        assert_eq!(stored.unwrap(), *name);
    }
    state
}

/// SEC-CARD-PRECONNECT: the page, its IPC (the report itself), the card frame and the card's media
/// all work with the shell, and no preconnect link opens a connection.
#[test]
#[ignore = "opens a real webview"]
fn a_card_loads_its_media_but_preconnects_to_nothing() {
    control().assert_passed();
    let dir = TempDir::new("webrtc-proof-profile");
    let files: Vec<_> = MEDIA.into_iter().zip(media_bytes()).collect();
    let state = profile_with_media(&dir, &files);
    let builder = crate::shell_builder(Builder::default()).manage(state);
    let seen = observe("shell, card with media", builder, |app| {
        open_hidden(app, true)
    });
    let table = seen.table("preconnect");
    assert_eq!(
        *seen.card_media(),
        json!({"image": "loaded", "sound": "loaded"}),
        "{table}"
    );
    assert_no_preconnect(&seen, &table);
}
