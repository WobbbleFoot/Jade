//! WebRTC off at the engine, for every webview (SEC-CARD-NET, pre-v1 audit F1).
//!
//! `connect-src 'none'` doesn't cover WebRTC's ICE traffic (STUN/TURN), and Chromium ignores the
//! CSP `webrtc 'block'` directive (measured, Chrome for Testing 159, report SEC-CARD-NET). A
//! srcdoc child of the card frame gets fresh constructors, so a JS shim isn't a boundary either.
//! Jade has no WebRTC use (the recorder needs `getUserMedia` only), so each engine turns it off:
//! - WebView2 (Windows): [`WEBVIEW2_BROWSER_ARGS`] on every window: no UDP that bypasses a
//!   proxy, and a proxy that nothing answers, so TURN over TCP to any non-loopback host fails.
//!   Residual: Chromium never proxies loopback, so a TURN-over-TCP connection to a service on
//!   127.0.0.1 still opens (measured, 113 bytes). Side effect: nothing in the webview can reach
//!   the internet, so online speech voices can't speak (`card-frame/tts.ts` skips them).
//! - WebKitGTK (Linux): `enable-webrtc` (default TRUE since 2.38) set to false on every webview.
//! - WKWebView (macOS): not here yet, see SEC-CARD-NET-b.

use tauri::Runtime;
use tauri::plugin::{Builder, TauriPlugin};

/// The WebView2 browser arguments of every Jade window. A custom value replaces wry's defaults
/// (`wry-0.57.3/src/webview2/mod.rs:334-361`), so they are repeated first: wry's
/// `--disable-features` list and `--autoplay-policy=no-user-gesture-required`, which wry adds
/// because `autoplay` defaults to true (`src/lib.rs:881`); without it a card's sound can't play
/// until the user clicks inside the card. wry's proxy flag needs `proxy_url`, which Jade doesn't
/// set. Every window must use the same string:
/// WebView2 refuses webviews with different arguments on one data directory (Tauri
/// `additionalBrowserArgs` docs). `tauri.windows.conf.json` (main) and `windows::chrome` (every
/// other window) use it; tests pin both, and the Playwright fixture
/// `app/e2e/fixtures/webview2-browser-args.txt` the WebRTC probe launches Chromium with.
/// `*.localhost` (our custom schemes, `ipc.localhost`, the dev server) is loopback, which
/// Chromium never sends to a proxy.
// Read by Windows builds and by the tests on every OS.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub const WEBVIEW2_BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
--autoplay-policy=no-user-gesture-required \
--force-webrtc-ip-handling-policy=disable_non_proxied_udp --proxy-server=http://127.0.0.1:9";

const PLUGIN_NAME: &str = "jade-webrtc-off";

/// Turns WebRTC off in every webview as it is created (registered by `shell_builder`).
pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    Builder::new(PLUGIN_NAME)
        .on_webview_ready(|webview| disable(&webview))
        .build()
}

/// WebKitGTK: `enable-webrtc` off. The setting is read when a document's globals are created, so
/// the card and plugin frames (created later, inside this webview) never get
/// `RTCPeerConnection`. `enable-media-stream` stays as `media_permission` sets it, so the
/// recorder's `getUserMedia` keeps working.
#[cfg(target_os = "linux")]
fn disable<R: Runtime>(webview: &tauri::Webview<R>) {
    use webkit2gtk::{SettingsExt, WebViewExt};
    let label = webview.label().to_owned();
    let result = webview.with_webview(|platform| {
        if let Some(settings) = WebViewExt::settings(&platform.inner()) {
            settings.set_enable_webrtc(false);
        }
    });
    if let Err(err) = result {
        // stderr is the shell's error channel (no log crate); the label names the exposed window.
        eprintln!("error: WebRTC is still on in webview {label}: {err}");
    }
}

/// Windows uses [`WEBVIEW2_BROWSER_ARGS`] at creation; macOS follows in SEC-CARD-NET-b.
#[cfg(not(target_os = "linux"))]
fn disable<R: Runtime>(_webview: &tauri::Webview<R>) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn webview2_args_keep_wry_defaults_and_turn_webrtc_off() {
        let args: Vec<&str> = WEBVIEW2_BROWSER_ARGS.split(' ').collect();
        assert_eq!(
            args,
            [
                "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection",
                "--autoplay-policy=no-user-gesture-required",
                "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
                "--proxy-server=http://127.0.0.1:9",
            ]
        );
    }

    /// The Playwright WebRTC probe launches Chromium with exactly the shipped arguments.
    #[test]
    fn e2e_fixture_pins_the_webview2_args() {
        let fixture = include_str!("../../../e2e/fixtures/webview2-browser-args.txt");
        assert_eq!(fixture.trim_end(), WEBVIEW2_BROWSER_ARGS);
    }

    /// The main window comes from `tauri.windows.conf.json`; it must carry the same string as the
    /// windows `windows::chrome` builds.
    #[test]
    fn windows_config_main_window_uses_the_shared_args() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.windows.conf.json")).unwrap();
        let windows = conf["app"]["windows"].as_array().unwrap();
        assert!(!windows.is_empty());
        for w in windows {
            assert_eq!(w["additionalBrowserArgs"], WEBVIEW2_BROWSER_ARGS, "{w}");
        }
        let base: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        for w in base["app"]["windows"].as_array().unwrap() {
            assert!(
                w.get("additionalBrowserArgs").is_none(),
                "set it in tauri.windows.conf.json only"
            );
        }
    }

    /// Source guards for wiring that only a real webview can run: the window builder passes the
    /// args on Windows, and the shared shell composition registers the plugin (so the real-webview
    /// proof, which builds the same composition, gets it too).
    #[test]
    fn every_window_and_webview_is_wired() {
        let windows = include_str!("windows.rs");
        assert!(
            windows.contains(".additional_browser_args(super::webrtc::WEBVIEW2_BROWSER_ARGS)"),
            "windows::chrome must pass the shared args"
        );
        let lib = include_str!("../lib.rs");
        let shell = lib
            .split("pub(crate) fn shell_builder")
            .nth(1)
            .and_then(|s| s.split("\n}\n").next())
            .unwrap();
        assert!(shell.contains("shell::webrtc::plugin()"), "{shell}");
    }
}
