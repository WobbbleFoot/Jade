//! Microphone access for the card editor's recorder (P12.06).
//!
//! macOS asks through `NSMicrophoneUsageDescription` (`Info.plist`) and the audio-input
//! entitlement (`Entitlements.plist`). WebView2 asks through its own prompt. WebKitGTK (Linux)
//! denies every media request unless the app answers `permission-request`: this module grants
//! audio capture to the windows with field editors only (the other windows never get a handler, so
//! they stay denied) and never grants video.

use tauri::Runtime;
use tauri::plugin::{Builder, TauriPlugin};

/// The windows that may record audio: the field editor's recorder is in all three.
// Platform-neutral policy, unit-tested everywhere; only the Linux handler calls it.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub const MIC_WINDOWS: [&str; 3] = ["main", "add", "browse"];

/// Whether a media-capture request is granted: audio only, from a window with a recorder.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn allow_capture(window_label: &str, wants_audio: bool, wants_video: bool) -> bool {
    MIC_WINDOWS.contains(&window_label) && wants_audio && !wants_video
}

/// Lets each window's recorder ask, as its webview is created (registered by `shell_builder`):
/// Add and Browse open long after launch.
pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("jade-microphone")
        .on_webview_ready(|webview| install(&webview))
        .build()
}

/// Installs the WebKitGTK permission handler on a window that may record.
#[cfg(target_os = "linux")]
fn install<R: Runtime>(webview: &tauri::Webview<R>) {
    use webkit2gtk::glib::Cast;
    use webkit2gtk::{
        PermissionRequestExt, SettingsExt, UserMediaPermissionRequest,
        UserMediaPermissionRequestExt, WebViewExt,
    };

    let label = webview.label().to_owned();
    if !MIC_WINDOWS.contains(&label.as_str()) {
        return;
    }
    let result = webview.with_webview(move |platform| {
        let webview = platform.inner();
        if let Some(settings) = WebViewExt::settings(&webview) {
            settings.set_enable_media_stream(true);
        }
        webview.connect_permission_request(move |_, request| {
            let Some(media) = request.downcast_ref::<UserMediaPermissionRequest>() else {
                // Geolocation, notifications, …: not handled, so WebKit denies them.
                return false;
            };
            if allow_capture(
                &label,
                media.is_for_audio_device(),
                media.is_for_video_device(),
            ) {
                request.allow();
            } else {
                request.deny();
            }
            true
        });
    });
    if let Err(err) = result {
        eprintln!("could not install the microphone permission handler: {err}");
    }
}

/// Other platforms ask the user natively; nothing to install.
#[cfg(not(target_os = "linux"))]
fn install<R: Runtime>(_webview: &tauri::Webview<R>) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn audio_only_from_the_windows_with_a_recorder() {
        for window in ["main", "add", "browse"] {
            assert!(allow_capture(window, true, false), "{window}");
            assert!(!allow_capture(window, true, true), "{window}: no camera");
            assert!(!allow_capture(window, false, false), "{window}");
        }
        for window in [
            "about",
            "settings",
            "note-types",
            "deck-options",
            "card-info",
            "stats",
            "",
        ] {
            assert!(!allow_capture(window, true, false), "{window}");
        }
    }

    /// The labels are the window manager's: a renamed window would lose its microphone.
    #[test]
    fn the_recorder_windows_exist() {
        use crate::commands::windows::WindowKind;
        use crate::shell::windows::label;
        let kinds = [WindowKind::Main, WindowKind::Add, WindowKind::Browse];
        assert_eq!(kinds.map(label), MIC_WINDOWS);
    }

    /// Source guard for wiring only a real webview can run: every webview, also one opened later,
    /// passes the hook (Add and Browse were left out while it ran once at launch).
    #[test]
    fn every_webview_passes_the_hook() {
        let lib = include_str!("../lib.rs");
        let shell = lib
            .split("pub(crate) fn shell_builder")
            .nth(1)
            .and_then(|s| s.split("\n}\n").next())
            .unwrap();
        assert!(
            shell.contains("shell::media_permission::plugin()"),
            "{shell}"
        );
    }

    #[test]
    fn macos_declares_the_microphone() {
        let plist = include_str!("../../Info.plist");
        assert!(plist.contains("NSMicrophoneUsageDescription"));
        let entitlements = include_str!("../../Entitlements.plist");
        assert!(entitlements.contains("com.apple.security.device.audio-input"));
        let conf = include_str!("../../tauri.macos.conf.json");
        assert!(conf.contains("Entitlements.plist"));
    }
}
