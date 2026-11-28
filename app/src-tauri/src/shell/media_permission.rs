//! Microphone access for the card editor's recorder (P12.06).
//!
//! macOS asks through `NSMicrophoneUsageDescription` (`Info.plist`) and the audio-input
//! entitlement (`Entitlements.plist`). WebView2 asks through its own prompt. WebKitGTK (Linux)
//! denies every media request unless the app answers `permission-request`: this module grants
//! audio capture to the main window only (secondary windows never get a handler, so they stay
//! denied) and never grants video.

/// The one window that may record audio.
// Platform-neutral policy, unit-tested everywhere; only the Linux handler calls it.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub const MIC_WINDOW: &str = "main";

/// Whether a media-capture request is granted: audio only, from the main window.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn allow_capture(window_label: &str, wants_audio: bool, wants_video: bool) -> bool {
    window_label == MIC_WINDOW && wants_audio && !wants_video
}

/// Installs the WebKitGTK permission handler on the main window.
#[cfg(target_os = "linux")]
pub fn install(app: &tauri::AppHandle) {
    use tauri::Manager;
    use webkit2gtk::glib::Cast;
    use webkit2gtk::{
        PermissionRequestExt, SettingsExt, UserMediaPermissionRequest,
        UserMediaPermissionRequestExt, WebViewExt,
    };

    let Some(window) = app.get_webview_window(MIC_WINDOW) else {
        return;
    };
    let result = window.with_webview(|platform| {
        let webview = platform.inner();
        if let Some(settings) = WebViewExt::settings(&webview) {
            settings.set_enable_media_stream(true);
        }
        webview.connect_permission_request(|_, request| {
            let Some(media) = request.downcast_ref::<UserMediaPermissionRequest>() else {
                // Geolocation, notifications, …: not handled, so WebKit denies them.
                return false;
            };
            if allow_capture(
                MIC_WINDOW,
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
pub fn install(_app: &tauri::AppHandle) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn audio_only_from_the_main_window() {
        assert!(allow_capture("main", true, false));
        assert!(!allow_capture("main", true, true), "no camera");
        assert!(!allow_capture("main", false, false));
        assert!(!allow_capture("browse", true, false), "main window only");
        assert!(!allow_capture("about", true, false));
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
