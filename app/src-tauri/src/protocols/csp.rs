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
        "object-src 'none'".to_owned(),
        "form-action 'none'".to_owned(),
        "base-uri 'none'".to_owned(),
        // P15.03: sandboxed even if the document were navigated to outside the iframe.
        "sandbox allow-scripts".to_owned(),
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

/// Dev-only CSP (`devCsp`): the production policy plus exactly what Vite needs (inline React
/// Fast Refresh preamble, HMR websocket and dev-server fetches on the fixed dev port). Never
/// shipped: release builds use `app_csp()`.
pub fn dev_app_csp() -> String {
    app_csp()
        .replace(
            "script-src 'self'",
            "script-src 'self' 'unsafe-inline' http://localhost:1420",
        )
        .replace(
            "connect-src ipc: http://ipc.localhost",
            "connect-src ipc: http://ipc.localhost http://localhost:1420 ws://localhost:1420 ws://localhost:1421",
        )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_csp_is_strict_and_has_no_remote_origins() {
        let csp = app_csp();
        assert_eq!(directive(&csp, "default-src"), "default-src 'self'");
        assert_eq!(directive(&csp, "script-src"), "script-src 'self'");
        assert_eq!(
            directive(&csp, "connect-src"),
            "connect-src ipc: http://ipc.localhost"
        );
        for d in csp.split(';').map(str::trim) {
            for tok in d.split_whitespace().skip(1) {
                assert!(
                    !tok.starts_with("https:") && !tok.starts_with("ws") && tok != "*",
                    "remote source {tok} in {d}"
                );
                if let Some(rest) = tok.strip_prefix("http://") {
                    assert!(
                        rest.ends_with(".localhost"),
                        "non-custom http source {tok} in {d}"
                    );
                }
            }
        }
    }

    #[test]
    fn dev_csp_only_relaxes_scripts_and_connect_for_the_dev_server() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        assert_eq!(conf["app"]["security"]["devCsp"], dev_app_csp());
        let (prod, dev) = (app_csp(), dev_app_csp());
        for name in [
            "default-src",
            "style-src",
            "img-src",
            "media-src",
            "font-src",
            "frame-src",
            "object-src",
            "base-uri",
            "form-action",
        ] {
            assert_eq!(directive(&prod, name), directive(&dev, name), "{name}");
        }
        assert!(!dev.contains("unsafe-eval") && !dev.contains("https:"));
    }

    /// The main window must not make outbound requests: no network APIs or remote URLs in the
    /// shipped frontend source (tests and the dev gallery excluded), on top of the CSP's
    /// `connect-src` allowing only IPC.
    #[test]
    fn frontend_source_makes_no_outbound_requests() {
        fn walk(dir: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
            for e in std::fs::read_dir(dir).unwrap().flatten() {
                let p = e.path();
                if p.is_dir() {
                    walk(&p, out);
                } else if matches!(
                    p.extension().and_then(|x| x.to_str()),
                    Some("ts" | "tsx" | "css" | "html")
                ) {
                    out.push(p);
                }
            }
        }
        let app = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut files = Vec::new();
        walk(&app.join("src"), &mut files);
        files.push(app.join("index.html"));
        let banned = [
            "fetch(",
            "new WebSocket",
            "XMLHttpRequest",
            "sendBeacon",
            "new EventSource",
            "https://",
            "@import url(",
        ];
        let mut bad = Vec::new();
        for f in files {
            let name = f.to_string_lossy().replace('\\', "/");
            // Owner-approved scope (2026-11-29): mocks, gallery fixtures and string tables hold
            // display text (e.g. an example server address), not requests. Every request API
            // above is still banned in all other frontend source.
            if name.contains(".test.")
                || name.contains("dev-gallery")
                || name.contains("/test/")
                || name.contains("/ipc/mock/")
                || name.ends_with("gallery.tsx")
                || name.ends_with("strings.ts")
                // Owner-approved (2026-11-29): the custom-scheduling sandbox's deny-list names the
                // request APIs it hides from user scripts; it blocks requests, it doesn't make them.
                || name.ends_with("custom-scheduling/sandbox-source.ts")
            {
                continue;
            }
            let text = std::fs::read_to_string(&f).unwrap_or_default();
            for b in banned {
                // Owner-approved (2026-11-29): match `fetch(` only as a whole word, so method
                // names such as `prefetch(` aren't flagged; every real `fetch(` call still is.
                let hit = text.match_indices(b).any(|(i, _)| {
                    b != "fetch("
                        || !text[..i]
                            .chars()
                            .next_back()
                            .is_some_and(|c| c.is_alphanumeric() || c == '_' || c == '$')
                });
                if hit {
                    bad.push(format!("{name}: {b}"));
                }
            }
        }
        assert!(bad.is_empty(), "outbound-request patterns: {bad:#?}");
    }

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
        // P15.03: opaque origin even when loaded as a top-level document; no plugins.
        assert_eq!(directive(&csp, "sandbox"), "sandbox allow-scripts");
        assert_eq!(directive(&csp, "object-src"), "object-src 'none'");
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
