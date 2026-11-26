//! Origins of our custom schemes and the CSPs built from them (P09.04, ADR-0006).
//!
//! WebView2 (Windows) and Android expose a custom scheme `x` as `http://x.localhost/…`; WebKit
//! (macOS, Linux, iOS) uses `x://localhost/…`. Every URL and CSP source list comes from here so
//! both forms are always covered.

/// Media files of the open profile.
pub const MEDIA_SCHEME: &str = "athena-media";
/// The sandboxed card-frame bundle.
pub const CARD_SCHEME: &str = "athena-card";
/// Installed plugins' files and their generated sandbox frame (P14.01).
pub const PLUGIN_SCHEME: &str = "athena-plugin";

/// Whether this build's webview uses the `http://<scheme>.localhost` form.
pub const fn uses_http_localhost_form() -> bool {
    cfg!(any(target_os = "windows", target_os = "android"))
}

/// The base URL (with trailing slash) the running webview uses for `scheme`.
pub fn base_url(scheme: &str) -> String {
    if uses_http_localhost_form() {
        format!("http://{scheme}.localhost/")
    } else {
        format!("{scheme}://localhost/")
    }
}

/// CSP source expressions matching `scheme` in both URL forms.
pub fn sources(scheme: &str) -> String {
    format!("{scheme}: http://{scheme}.localhost")
}

/// CSP of `frame.html` (ARCHITECTURE ADR-0006; values from prompts P09.04).
pub fn card_frame_csp() -> String {
    let media = sources(MEDIA_SCHEME);
    let card = sources(CARD_SCHEME);
    [
        "default-src 'none'".to_owned(),
        format!("img-src {media} data: blob:"),
        format!("media-src {media} blob:"),
        format!("font-src {media} data:"),
        format!("style-src 'unsafe-inline' {media}"),
        format!("script-src 'unsafe-inline' 'unsafe-eval' {card} {media}"),
        "connect-src 'none'".to_owned(),
        "frame-src 'none'".to_owned(),
        "form-action 'none'".to_owned(),
        "base-uri 'none'".to_owned(),
    ]
    .join("; ")
}

/// CSP of a plugin's `__frame.html` (P14.01, docs/PLUGINS.md). No network, no IPC, no eval, no
/// nested frames; scripts only from the plugin scheme; plus a `sandbox` directive so the
/// document is sandboxed even if it were navigated to directly.
pub fn plugin_frame_csp() -> String {
    let plugin = sources(PLUGIN_SCHEME);
    [
        "default-src 'none'".to_owned(),
        format!("script-src {plugin}"),
        format!("style-src 'unsafe-inline' {plugin}"),
        format!("img-src {plugin} data: blob:"),
        format!("font-src {plugin} data:"),
        "connect-src 'none'".to_owned(),
        "frame-src 'none'".to_owned(),
        "object-src 'none'".to_owned(),
        "form-action 'none'".to_owned(),
        "base-uri 'none'".to_owned(),
        "sandbox allow-scripts".to_owned(),
    ]
    .join("; ")
}

/// CSP sent with media files: never executable as a document, even if navigated to directly.
pub const MEDIA_RESPONSE_CSP: &str = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

/// The app windows' CSP (tauri.conf.json `app.security.csp`). No `unsafe-eval`; Tauri adds
/// hashes for its own scripts at build time.
pub fn app_csp() -> String {
    let media = sources(MEDIA_SCHEME);
    let card = sources(CARD_SCHEME);
    let plugin = sources(PLUGIN_SCHEME);
    [
        "default-src 'self'".to_owned(),
        "script-src 'self'".to_owned(),
        "style-src 'self' 'unsafe-inline'".to_owned(),
        format!("img-src 'self' data: blob: {media}"),
        format!("media-src 'self' blob: {media}"),
        "font-src 'self' data:".to_owned(),
        "connect-src ipc: http://ipc.localhost".to_owned(),
        format!("frame-src {card} {plugin}"),
        "object-src 'none'".to_owned(),
        "base-uri 'none'".to_owned(),
        "form-action 'none'".to_owned(),
    ]
    .join("; ")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn directive<'a>(csp: &'a str, name: &str) -> &'a str {
        csp.split(';')
            .map(str::trim)
            .find(|d| d.split_whitespace().next() == Some(name))
            .unwrap_or_else(|| panic!("missing {name} in {csp}"))
    }

    #[test]
    fn sources_cover_both_webview_forms() {
        assert_eq!(
            sources("athena-media"),
            "athena-media: http://athena-media.localhost"
        );
        let base = base_url(MEDIA_SCHEME);
        assert!(base == "athena-media://localhost/" || base == "http://athena-media.localhost/");
    }

    #[test]
    fn card_csp_matches_adr_0006() {
        let csp = card_frame_csp();
        assert_eq!(directive(&csp, "default-src"), "default-src 'none'");
        assert_eq!(directive(&csp, "connect-src"), "connect-src 'none'");
        assert_eq!(directive(&csp, "frame-src"), "frame-src 'none'");
        let script = directive(&csp, "script-src");
        assert!(script.contains("athena-card:") && script.contains("http://athena-card.localhost"));
        assert!(!csp.contains("ipc:"), "the card frame must never reach IPC");
        assert!(!csp.contains("'self'"));
    }

    #[test]
    fn plugin_csp_blocks_network_ipc_eval_and_nesting() {
        let csp = plugin_frame_csp();
        assert_eq!(directive(&csp, "default-src"), "default-src 'none'");
        assert_eq!(directive(&csp, "connect-src"), "connect-src 'none'");
        assert_eq!(directive(&csp, "frame-src"), "frame-src 'none'");
        assert_eq!(directive(&csp, "sandbox"), "sandbox allow-scripts");
        let script = directive(&csp, "script-src");
        assert!(
            script.contains("athena-plugin:") && script.contains("http://athena-plugin.localhost")
        );
        assert!(!script.contains("unsafe") && !script.contains("'self'"));
        for forbidden in [
            "ipc:",
            "http://ipc.localhost",
            "athena-media",
            "athena-card",
            "https:",
            "*",
        ] {
            assert!(!csp.contains(forbidden), "{forbidden}");
        }
        assert!(!csp.contains("allow-same-origin"));
    }

    #[test]
    fn app_csp_has_no_eval_and_frames_only_cards() {
        let csp = app_csp();
        assert!(!csp.contains("unsafe-eval"));
        assert_eq!(
            directive(&csp, "frame-src"),
            "frame-src athena-card: http://athena-card.localhost athena-plugin: http://athena-plugin.localhost"
        );
        assert_eq!(directive(&csp, "object-src"), "object-src 'none'");
    }

    #[test]
    fn tauri_conf_uses_the_generated_app_csp() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        assert_eq!(conf["app"]["security"]["csp"], app_csp());
    }
}
