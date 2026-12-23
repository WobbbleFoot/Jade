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
//! macOS is left out for the reason `webview_proof.rs` gives; `examples/webrtc_probe.rs` measures
//! the bare engine there.
#![cfg(any(windows, target_os = "linux"))]

use std::sync::Arc;

use jade_core::time::SystemClock;
use serde_json::json;
use tauri::{AppHandle, Builder, WebviewUrl, WebviewWindowBuilder, Wry};

use super::webrtc_harness::{CARD_LINKS, DOCS, MEDIA, Observed, run};
use crate::commands::windows::WindowKind;
use crate::profile::store::tests::TempDir;
use crate::profile::{AppState, ProfileStore};

fn observe(
    scenario: &str,
    builder: Builder<Wry>,
    open: impl FnOnce(&AppHandle<Wry>) -> Result<(), String>,
) -> Observed {
    let dir = TempDir::new("webrtc-proof");
    let seen = run(builder.any_thread(), dir.path(), open).unwrap();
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

/// Whether this engine shows WebRTC and preconnect traffic at all when nothing stops it, from a process of its
/// own. Without that, "nothing arrived" says nothing, so the tests below fail.
fn assert_the_control_shows_it() {
    let out = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "--ignored", "--nocapture"])
        .arg("shell::webrtc_proof::webrtc_control_without_the_shell")
        .output()
        .unwrap();
    let text = String::from_utf8_lossy(&out.stdout);
    assert!(
        out.status.success() && text.contains("1 passed"),
        "NOT MEASURED: the control shows no WebRTC or preconnect on this engine\n{text}{}",
        String::from_utf8_lossy(&out.stderr)
    );
}

/// Linux: no document has a constructor. Windows: they all do, and none reaches the network.
fn assert_webrtc_is_off(seen: &Observed, scenario: &str) {
    let table = seen.table(scenario);
    for doc in DOCS {
        let want = if cfg!(windows) {
            "function"
        } else {
            "undefined"
        };
        assert_eq!(seen.ctor(doc), Some(want), "{doc}\n{table}");
        for method in ["stun", "turn"] {
            let got = seen.received(&format!("{method}-{doc}"));
            assert_eq!(got, 0, "{method} from {doc}\n{table}");
        }
    }
}

/// No link connects, the top page's included: the engine setting covers the whole webview.
fn assert_no_preconnect(seen: &Observed, table: &str) {
    for link in ["link-top"].into_iter().chain(CARD_LINKS) {
        assert_eq!(seen.received(link), 0, "{link}\n{table}");
    }
}

/// The control: without the shell every document has WebRTC and reaches the STUN listener, and
/// preconnect links connect.
#[test]
#[ignore = "opens a real webview"]
fn webrtc_control_without_the_shell() {
    let seen = bare();
    let table = seen.table("control");
    for doc in DOCS {
        assert_eq!(seen.ctor(doc), Some("function"), "{doc}\n{table}");
        assert!(seen.received(&format!("stun-{doc}")) > 0, "{doc}\n{table}");
    }
    // The preconnect control. Whether the card's own links connect too is known for WebKitGTK only.
    assert!(seen.received("link-top") > 0, "{table}");
    if cfg!(target_os = "linux") {
        for link in CARD_LINKS {
            assert_eq!(seen.received(link), 1, "{link}\n{table}");
        }
    }
}

#[test]
#[ignore = "opens a real webview"]
fn webrtc_is_off_in_every_document() {
    assert_the_control_shows_it();
    let scenario = "shell";
    let seen = observe(scenario, crate::shell_builder(Builder::default()), |app| {
        open_hidden(app, true)
    });
    assert_webrtc_is_off(&seen, scenario);
}

/// Secondary windows are built on a pool thread (the async `windows_open`), so the plugin's hook
/// reaches the event loop as a task of its own, after the webview exists. This checks that it still
/// lands before the first document gets its globals.
#[test]
#[ignore = "opens a real webview"]
fn webrtc_is_off_in_a_window_opened_off_the_main_thread() {
    assert_the_control_shows_it();
    let scenario = "shell, window opened off the main thread";
    let seen = observe(scenario, crate::shell_builder(Builder::default()), |app| {
        let app = app.clone();
        std::thread::spawn(move || {
            super::windows::open_or_focus(&app, WindowKind::Browse).unwrap();
        });
        Ok(())
    });
    assert_webrtc_is_off(&seen, scenario);
    assert_no_preconnect(&seen, &seen.table(scenario));
}

/// Files the engine really decodes: a 1x1 GIF and a tenth of a second of silence.
pub(super) fn media_bytes() -> [Vec<u8>; 2] {
    let gif =
        b"GIF89a\x01\0\x01\0\x80\0\0\0\0\0\xff\xff\xff,\0\0\0\0\x01\0\x01\0\0\x02\x02D\x01\0;";
    let (rate, samples) = (8000u32, 800u32);
    let mut wav = b"RIFF".to_vec();
    wav.extend((36 + samples).to_le_bytes());
    wav.extend(b"WAVEfmt \x10\0\0\0\x01\0\x01\0"); // PCM, mono
    wav.extend(rate.to_le_bytes());
    wav.extend(rate.to_le_bytes());
    wav.extend(b"\x01\0\x08\0data"); // one byte a sample
    wav.extend(samples.to_le_bytes());
    wav.extend(vec![0x80; samples as usize]);
    [gif.to_vec(), wav]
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
    assert_the_control_shows_it();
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
