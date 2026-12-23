//! WebRTC and direct network access off at the engine, for every webview (SEC-CARD-NET, pre-v1
//! audit F1; SEC-CARD-PRECONNECT).
//!
//! `connect-src 'none'` doesn't cover WebRTC's ICE traffic (STUN/TURN), and Chromium ignores the
//! CSP `webrtc 'block'` directive (measured, Chrome for Testing 159, report SEC-CARD-NET), and so
//! does WebKitGTK 2.54.5 (`webrtc_proof.rs`, which checks these settings in real webviews). A
//! srcdoc child of the card frame gets fresh constructors, so a JS shim isn't a boundary either.
//! Jade has no WebRTC use (the recorder needs `getUserMedia` only), so each engine turns it off:
//! - WebView2 (Windows): [`WEBVIEW2_BROWSER_ARGS`] on every window: no UDP that bypasses a
//!   proxy, and a proxy that nothing answers, so TURN and ICE over TCP to any non-loopback host
//!   fail. Both are needed: the policy leaves TCP open, the proxy leaves UDP open. The policy's
//!   switch has two names (SEC-WIN-STUN): full browsers (Chrome, Edge) read
//!   `--webrtc-ip-handling-policy`; headless shell reads only the `--force-` form, which Jade
//!   shipped before and which stopped no UDP in WebView2. Measured in full Chromium
//!   (`card-frame.security.spec.ts`); in WebView2 itself only the Windows CI run of
//!   `webrtc_proof.rs` can show it. A runtime too old for the switch ignores it silently.
//!   Residual: Chromium never proxies loopback, so a TURN-over-TCP connection to a service on
//!   127.0.0.1 still opens (measured, 113 bytes). Side effect: nothing in the webview can reach
//!   the internet, so online speech voices can't speak (`card-frame/tts.ts` skips them).
//! - WebKitGTK (Linux): `enable-webrtc` (default TRUE since 2.38) set to false on every webview,
//!   and [`DEAD_PROXY`], because `<link rel=preconnect>` ignores the CSP: a card could reach any
//!   host, and put data in its name. Loopback goes to the proxy too, except `localhost` in dev
//!   builds (the Vite server). Our custom schemes never use the network. Nothing else in the
//!   app's pages needs it: their CSP allows no other host.
//! - WKWebView (macOS): nothing yet. WebRTC is on, and nothing here stops preconnect links
//!   either (SEC-CARD-NET-b; preconnect is an accepted residual for v1).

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
--webrtc-ip-handling-policy=disable_non_proxied_udp --proxy-server=http://127.0.0.1:9";

/// WebKitGTK's proxy for every web request: nothing answers there (the discard port), as in
/// [`WEBVIEW2_BROWSER_ARGS`].
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
const DEAD_PROXY: &str = "http://127.0.0.1:9";

/// The hosts WebKitGTK may reach without the proxy: the Vite server, in dev builds only.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn direct_hosts(is_dev: bool) -> &'static [&'static str] {
    if is_dev { &["localhost"] } else { &[] }
}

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
///
/// The proxy belongs to the website data manager, which Tauri's windows share: the first window
/// sets it for all, and each later one sets the same value again. It applies to connections made
/// from then on. This hook runs before the first document exists, so there are none earlier
/// (`webrtc_proof.rs` checks the first page's own link).
#[cfg(target_os = "linux")]
fn disable<R: Runtime>(webview: &tauri::Webview<R>) {
    use webkit2gtk::{
        NetworkProxyMode, NetworkProxySettings, SettingsExt, WebViewExt, WebsiteDataManagerExt,
    };
    // stderr is the shell's error channel (no log crate); the label names the exposed window.
    let label = webview.label().to_owned();
    let still_on = move |what: &str, why: &str| {
        eprintln!("error: {what} still on in webview {label}: {why}");
    };
    let report = still_on.clone();
    let result = webview.with_webview(move |platform| {
        let view = platform.inner();
        match WebViewExt::settings(&view) {
            Some(settings) => settings.set_enable_webrtc(false),
            None => report("WebRTC is", "the webview has no settings"),
        }
        match view.website_data_manager() {
            Some(manager) => {
                let hosts = direct_hosts(tauri::is_dev());
                let mut proxy = NetworkProxySettings::new(Some(DEAD_PROXY), hosts);
                manager.set_network_proxy_settings(NetworkProxyMode::Custom, Some(&mut proxy));
            }
            None => report("the network is", "the webview has no website data manager"),
        }
    });
    if let Err(err) = result {
        still_on("WebRTC and the network are", &err.to_string());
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
                "--webrtc-ip-handling-policy=disable_non_proxied_udp",
                "--proxy-server=http://127.0.0.1:9",
            ]
        );
    }

    /// The Vite server (`devUrl`) is the only host that skips the dead proxy, in dev builds only.
    #[test]
    fn only_a_dev_build_reaches_localhost_directly() {
        assert_eq!(direct_hosts(false), Vec::<&str>::new());
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        let dev = tauri::Url::parse(conf["build"]["devUrl"].as_str().unwrap()).unwrap();
        assert_eq!(direct_hosts(true), [dev.host_str().unwrap()]);
        assert!(WEBVIEW2_BROWSER_ARGS.ends_with(DEAD_PROXY));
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
