//! Origins of our custom schemes and the CSPs built from them (P09.04, ADR-0006).
//!
//! WebView2 (Windows) and Android expose a custom scheme `x` as an `http://` host; WebKit
//! (macOS, Linux, iOS) uses `x://localhost/…`. Every URL and CSP source list comes from here, so
//! each platform gets its own form and only that one.
//!
//! Why the `http://` host is `x.frame.localhost` and not `x.localhost` (SEC-S01a): Tauri counts a
//! URL as local to the app, and gives it the hosting window's command authority, when its scheme
//! or (on Windows and Android) its host minus `.localhost` is a protocol the app registered. With
//! `x.frame.localhost` the host minus `.localhost` is `x.frame`, which is not registered, so Tauri
//! is expected to treat every document on our protocols as remote and its access control to refuse
//! every command (no capability has a `remote` entry). wry still routes the request to our
//! handler, because it only tests the prefix `http://x.`. Both halves are pinned by tests in
//! `shell/frame_ipc.rs`, against the vendored sources. The old host `x.localhost` is answered by
//! nothing. On macOS and Linux Tauri counts any URL of a registered scheme as local, and the
//! engine keeps Tauri's scripts out of sub-frames. On every OS the command bootstrap runs only in
//! a window's top-level document (`shell/ipc_bootstrap.rs`), so frames are expected to face two
//! barriers on every OS; what the real-webview tests prove is stated once, in
//! `shell/frame_ipc.rs` ("Proof status"). The navigation guard
//! (`shell/navigation.rs`) keeps our documents from being the window's own page.
//!
//! Each policy names only the running platform's form of our origins (`sources_for`): the
//! `x:` scheme sources on WebKit, the frame host on Windows and Android. The per-platform config
//! files carry the matching strings (`tauri.windows.conf.json`, `tauri.android.conf.json`).

/// Media files of the open profile.
pub const MEDIA_SCHEME: &str = "jade-media";
/// The sandboxed card-frame bundle.
pub const CARD_SCHEME: &str = "jade-card";
/// Installed plugins' files and their generated sandbox frame (P14.01).
pub const PLUGIN_SCHEME: &str = "jade-plugin";

/// Every custom protocol the app registers (`protocols::register`). A test fails when a
/// registered scheme is missing here, so no protocol can be added without getting a frame host.
pub const PROTOCOL_SCHEMES: [&str; 3] = [MEDIA_SCHEME, CARD_SCHEME, PLUGIN_SCHEME];

/// The host label that keeps the Windows/Android origins of our protocols out of Tauri's
/// "local" set (see the module comment). Shared by every protocol, media included.
pub const FRAME_HOST_LABEL: &str = "frame";

/// How the running webview addresses a custom scheme.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UrlForm {
    /// `x://localhost/…` (WebKit: macOS, Linux, iOS).
    Scheme,
    /// `http://x.<host>/…` (WebView2 on Windows, Android).
    HttpLocalhost,
}

impl UrlForm {
    /// The form of the running binary.
    pub const fn current() -> Self {
        if uses_http_localhost_form() {
            UrlForm::HttpLocalhost
        } else {
            UrlForm::Scheme
        }
    }
}

/// Whether this build's webview uses the `http://` host form.
pub const fn uses_http_localhost_form() -> bool {
    cfg!(any(target_os = "windows", target_os = "android"))
}

/// The host of `scheme`'s origin in `form`.
pub fn origin_host(form: UrlForm, scheme: &str) -> String {
    match form {
        UrlForm::Scheme => "localhost".to_owned(),
        UrlForm::HttpLocalhost => format!("{scheme}.{FRAME_HOST_LABEL}.localhost"),
    }
}

/// The base URL (with trailing slash) `form` uses for `scheme`.
pub fn base_url_for(form: UrlForm, scheme: &str) -> String {
    let host = origin_host(form, scheme);
    match form {
        UrlForm::Scheme => format!("{scheme}://{host}/"),
        UrlForm::HttpLocalhost => format!("http://{host}/"),
    }
}

/// The base URL (with trailing slash) the running webview uses for `scheme`.
pub fn base_url(scheme: &str) -> String {
    base_url_for(UrlForm::current(), scheme)
}

/// The host a protocol handler sees in `form`. wry rewrites `http://x.<rest>` to `x://<rest>`
/// before calling the handler (wry `custom_protocol_workaround::revert_uri_work_around`), so the
/// Windows frame host arrives as `frame.localhost` and the old host as plain `localhost`.
pub const fn handler_host(form: UrlForm) -> &'static str {
    match form {
        UrlForm::Scheme => "localhost",
        // `frame.localhost` = `FRAME_HOST_LABEL` + ".localhost" (a test pins the equality).
        UrlForm::HttpLocalhost => "frame.localhost",
    }
}

/// The CSP source expression matching `scheme` in the URL form `form` and in no other: the
/// scheme source on WebKit, the frame host on Windows and Android. The other form's source would
/// name something that is not ours there (on WebKit `x.frame.localhost` is an ordinary loopback
/// name, on WebView2 a `x:` URL is never requested).
pub fn sources_for(form: UrlForm, scheme: &str) -> String {
    match form {
        UrlForm::Scheme => format!("{scheme}:"),
        UrlForm::HttpLocalhost => base_url_for(form, scheme).trim_end_matches('/').to_owned(),
    }
}

/// CSP of `frame.html` (ARCHITECTURE ADR-0006; values from prompts P09.04).
pub fn card_frame_csp() -> String {
    card_frame_csp_for(UrlForm::current())
}

/// [`card_frame_csp`] for a given URL form (the platform is an argument so both are tested).
pub fn card_frame_csp_for(form: UrlForm) -> String {
    let media = sources_for(form, MEDIA_SCHEME);
    let card = sources_for(form, CARD_SCHEME);
    [
        "default-src 'none'".to_owned(),
        format!("img-src {media} data: blob:"),
        format!("media-src {media} blob:"),
        format!("font-src {media} data:"),
        format!("style-src 'unsafe-inline' {media}"),
        format!("script-src 'unsafe-inline' 'unsafe-eval' {card} {media}"),
        "connect-src 'none'".to_owned(),
        // SEC-CARD-NET (audit F1): connect-src doesn't cover WebRTC's ICE traffic.
        "webrtc 'block'".to_owned(),
        "frame-src 'none'".to_owned(),
        "object-src 'none'".to_owned(),
        "form-action 'none'".to_owned(),
        // The runtime resolves a note's bare file names (`<img src="x.png">`, `[sound:x.mp3]`) with
        // `<base href=mediaBase>`, so that one origin must be allowed (CARD-MEDIA-BASE). A card can
        // add a base of its own or change that one, but only to a media URL: relative names still
        // reach nothing but media files, which it can name in full anyway.
        format!("base-uri {media}"),
        // P15.03: sandboxed even if the document were navigated to outside the iframe.
        "sandbox allow-scripts".to_owned(),
    ]
    .join("; ")
}

/// CSP of `script-sandbox.html`, the custom scheduling script's page (SCRIPT-SANDBOX-CSP). It names
/// none of our origins, so it is the same in both URL forms. `'unsafe-inline'` is the page's own
/// script; the user's runs in a worker made from a `blob:`, which inherits this policy. The text is
/// `SANDBOX_RESPONSE_CSP` in `custom-scheduling/sandbox-source.ts`; a fixture pins the two together.
pub const SCRIPT_SANDBOX_CSP: &str = "default-src 'none'; script-src 'unsafe-inline' blob:; \
worker-src blob:; connect-src 'none'; webrtc 'block'; img-src 'none'; style-src 'none'; \
font-src 'none'; media-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; \
sandbox allow-scripts";

/// CSP of a plugin's `__frame.html` (P14.01, docs/PLUGINS.md). No network, no `ipc:` source, no
/// eval, no nested frames; scripts only from the plugin scheme; plus a `sandbox` directive so the
/// document is sandboxed even if it were navigated to directly. A CSP stops exfiltration; it is
/// not what keeps the frame from Tauri's commands (see the module comment).
pub fn plugin_frame_csp() -> String {
    plugin_frame_csp_for(UrlForm::current())
}

/// [`plugin_frame_csp`] for a given URL form.
pub fn plugin_frame_csp_for(form: UrlForm) -> String {
    let plugin = sources_for(form, PLUGIN_SCHEME);
    [
        "default-src 'none'".to_owned(),
        format!("script-src {plugin}"),
        format!("style-src 'unsafe-inline' {plugin}"),
        format!("img-src {plugin} data: blob:"),
        format!("font-src {plugin} data:"),
        "connect-src 'none'".to_owned(),
        // SEC-CARD-NET (audit F1): connect-src doesn't cover WebRTC's ICE traffic.
        "webrtc 'block'".to_owned(),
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
    app_csp_for(UrlForm::current(), crate::features::shipped())
}

/// [`app_csp`] for a given URL form and feature set. Frames may come only from the registered
/// frame protocols: `jade-plugin` is a source only while plugins are on (V1-HIDE-a r1). On
/// WebView2 an allowed but unregistered `http://jade-plugin.frame.localhost` would go to loopback.
pub fn app_csp_for(form: UrlForm, features: crate::features::Features) -> String {
    let media = sources_for(form, MEDIA_SCHEME);
    let schemes = features.schemes();
    let frames: Vec<String> = [CARD_SCHEME, PLUGIN_SCHEME]
        .into_iter()
        .filter(|s| schemes.contains(s))
        .map(|s| sources_for(form, s))
        .collect();
    let frames = frames.join(" ");
    [
        "default-src 'self'".to_owned(),
        "script-src 'self'".to_owned(),
        "style-src 'self' 'unsafe-inline'".to_owned(),
        format!("img-src 'self' data: blob: {media}"),
        format!("media-src 'self' blob: {media}"),
        "font-src 'self' data:".to_owned(),
        "connect-src ipc: http://ipc.localhost".to_owned(),
        format!("frame-src {frames}"),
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
    dev_app_csp_for(UrlForm::current(), crate::features::shipped())
}

/// [`dev_app_csp`] for a given URL form and feature set.
pub fn dev_app_csp_for(form: UrlForm, features: crate::features::Features) -> String {
    app_csp_for(form, features)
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
    use crate::features::{Features, shipped};

    const BOTH: [UrlForm; 2] = [UrlForm::Scheme, UrlForm::HttpLocalhost];

    /// `tauri.conf.json` as the platform with URL form `form` sees it: the base file (WebKit
    /// form), with the per-platform file's `app.security` merged over it for the http form
    /// (Tauri merges `tauri.<platform>.conf.json` as a JSON merge patch).
    fn conf_for(form: UrlForm) -> serde_json::Value {
        let mut conf: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        if form == UrlForm::HttpLocalhost {
            let windows: serde_json::Value =
                serde_json::from_str(include_str!("../../tauri.windows.conf.json")).unwrap();
            let android: serde_json::Value =
                serde_json::from_str(include_str!("../../tauri.android.conf.json")).unwrap();
            assert_eq!(
                windows["app"]["security"], android["app"]["security"],
                "Windows and Android share the http form"
            );
            for key in ["csp", "devCsp"] {
                conf["app"]["security"][key] = windows["app"]["security"][key].clone();
            }
        }
        conf
    }

    #[test]
    fn app_csp_is_strict_and_has_no_remote_origins() {
        for form in BOTH {
            let csp = app_csp_for(form, Features::ALL_ON);
            assert_eq!(directive(&csp, "default-src"), "default-src 'self'");
            assert_eq!(directive(&csp, "script-src"), "script-src 'self'");
            assert_eq!(
                directive(&csp, "connect-src"),
                "connect-src ipc: http://ipc.localhost"
            );
            // Never a web source: a file that is really a playlist must have nowhere to go.
            let media = directive(&csp, "media-src");
            assert!(
                [
                    "media-src 'self' blob: jade-media:",
                    "media-src 'self' blob: http://jade-media.frame.localhost",
                ]
                .contains(&media),
                "{form:?}: {media}"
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
    }

    #[test]
    fn dev_csp_only_relaxes_scripts_and_connect_for_the_dev_server() {
        for form in BOTH {
            assert_eq!(
                conf_for(form)["app"]["security"]["devCsp"],
                dev_app_csp_for(form, shipped()),
                "{form:?}"
            );
            for features in [Features::ALL_ON, Features::ALL_OFF] {
                let (prod, dev) = (app_csp_for(form, features), dev_app_csp_for(form, features));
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
        }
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
                // Owner-approved (A-FIXTURE-SCAN, 2026-12-02): test data; only tests use it.
                || name.contains("/__fixtures__/")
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

    /// Owner-approved (A-FIXTURE-SCAN, 2026-12-02): `__fixtures__` folders hold test data and are
    /// left out of the scan above, so only tests may use them. No other frontend file names one,
    /// so fixture data never ships in the app.
    #[test]
    fn only_tests_use_fixture_folders() {
        fn walk(dir: &std::path::Path, out: &mut Vec<String>) {
            for e in std::fs::read_dir(dir).unwrap().flatten() {
                let p = e.path();
                let name = p.to_string_lossy().replace('\\', "/");
                if p.is_dir() {
                    walk(&p, out);
                } else if !name.contains(".test.")
                    && !name.contains("/test/")
                    && !name.contains("/__fixtures__/")
                    && matches!(
                        p.extension().and_then(|x| x.to_str()),
                        Some("ts" | "tsx" | "js" | "jsx" | "mjs")
                    )
                    && std::fs::read_to_string(&p)
                        .unwrap_or_default()
                        .contains("__fixtures__")
                {
                    out.push(name);
                }
            }
        }
        let src = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../src");
        let mut bad = Vec::new();
        walk(&src, &mut bad);
        assert!(bad.is_empty(), "fixture folder in app files: {bad:#?}");
    }

    fn directive<'a>(csp: &'a str, name: &str) -> &'a str {
        csp.split(';')
            .map(str::trim)
            .find(|d| d.split_whitespace().next() == Some(name))
            .unwrap_or_else(|| panic!("missing {name} in {csp}"))
    }

    /// A policy names the running platform's form of our origins and no other: on WebKit the
    /// `<scheme>:` sources only, on Windows and Android the frame host only. The http host is an
    /// ordinary loopback name on WebKit (a source for it would let a frame make requests to
    /// whatever listens there), and the scheme sources mean nothing on WebView2.
    #[test]
    fn sources_name_the_running_form_only() {
        assert_eq!(sources_for(UrlForm::Scheme, "jade-media"), "jade-media:");
        assert_eq!(
            sources_for(UrlForm::HttpLocalhost, "jade-media"),
            "http://jade-media.frame.localhost"
        );
        for form in BOTH {
            for csp in [
                app_csp_for(form, Features::ALL_ON),
                dev_app_csp_for(form, Features::ALL_ON),
                app_csp_for(form, Features::ALL_OFF),
                dev_app_csp_for(form, Features::ALL_OFF),
                card_frame_csp_for(form),
                plugin_frame_csp_for(form),
            ] {
                for scheme in PROTOCOL_SCHEMES {
                    let scheme_source = format!("{scheme}:");
                    let http_source = format!("http://{scheme}.");
                    let names = |s: &str| csp.split_whitespace().any(|t| t.starts_with(s));
                    match form {
                        UrlForm::Scheme => assert!(!csp.contains(&http_source), "{csp}"),
                        UrlForm::HttpLocalhost => assert!(!names(&scheme_source), "{csp}"),
                    }
                }
            }
        }
        let base = base_url(MEDIA_SCHEME);
        assert!(base == "jade-media://localhost/" || base == "http://jade-media.frame.localhost/");
    }

    /// The policies this binary ships name our origins only in the URL form this target's webview
    /// serves them from, and the app policy names exactly the shipped schemes in that form (no
    /// `jade-plugin` source while plugins are off, V1-HIDE-a r1). Written against
    /// the API every version of this module has, so it runs on the policies as built.
    #[test]
    fn csp_lists_only_the_url_form_this_target_serves() {
        let http = uses_http_localhost_form();
        for csp in [
            app_csp(),
            dev_app_csp(),
            card_frame_csp(),
            plugin_frame_csp(),
        ] {
            let tokens: Vec<&str> = csp.split([';', ' ']).filter(|t| !t.is_empty()).collect();
            for scheme in [MEDIA_SCHEME, CARD_SCHEME, PLUGIN_SCHEME] {
                let served = base_url(scheme);
                let served = served.trim_end_matches('/');
                let scheme_form = format!("{scheme}:");
                let http_form = format!("http://{scheme}.");
                for t in &tokens {
                    let ours = t.starts_with(&scheme_form) || t.starts_with(&http_form);
                    let in_served_form = if http {
                        *t == served
                    } else {
                        *t == scheme_form
                    };
                    assert!(!ours || in_served_form, "{t} in {csp}");
                }
            }
        }
        for app in [app_csp(), dev_app_csp()] {
            for scheme in PROTOCOL_SCHEMES {
                let served = if http {
                    base_url(scheme).trim_end_matches('/').to_owned()
                } else {
                    format!("{scheme}:")
                };
                assert_eq!(
                    app.split([';', ' ']).any(|t| t == served),
                    shipped().schemes().contains(&scheme),
                    "{served} in {app}"
                );
            }
        }
    }

    /// SEC-S01a: only the frame host is ever allowed as a source; the plain `<scheme>.localhost`
    /// host (local to Tauri on Windows) appears in no policy.
    #[test]
    fn no_policy_names_the_plain_localhost_host() {
        for form in BOTH {
            for csp in [
                app_csp_for(form, Features::ALL_ON),
                dev_app_csp_for(form, Features::ALL_ON),
                app_csp_for(form, Features::ALL_OFF),
                dev_app_csp_for(form, Features::ALL_OFF),
                card_frame_csp_for(form),
                plugin_frame_csp_for(form),
            ] {
                for scheme in PROTOCOL_SCHEMES {
                    assert!(
                        !csp.contains(&format!("http://{scheme}.localhost")),
                        "{csp}"
                    );
                }
            }
        }
        assert!(
            app_csp_for(UrlForm::HttpLocalhost, Features::ALL_ON)
                .contains("http://jade-plugin.frame.localhost")
        );
    }

    /// The host of each URL form, and the host a handler sees after wry's rewrite.
    #[test]
    fn hosts_per_url_form() {
        for scheme in PROTOCOL_SCHEMES {
            assert_eq!(
                base_url_for(UrlForm::Scheme, scheme),
                format!("{scheme}://localhost/")
            );
            assert_eq!(
                base_url_for(UrlForm::HttpLocalhost, scheme),
                format!("http://{scheme}.{FRAME_HOST_LABEL}.localhost/")
            );
        }
        assert_eq!(handler_host(UrlForm::Scheme), "localhost");
        assert_eq!(
            handler_host(UrlForm::HttpLocalhost),
            format!("{FRAME_HOST_LABEL}.localhost")
        );
        assert_eq!(
            UrlForm::current() == UrlForm::HttpLocalhost,
            uses_http_localhost_form()
        );
    }

    #[test]
    fn card_csp_matches_adr_0006() {
        for form in BOTH {
            let csp = card_frame_csp_for(form);
            assert_eq!(directive(&csp, "default-src"), "default-src 'none'");
            assert_eq!(directive(&csp, "connect-src"), "connect-src 'none'");
            assert_eq!(directive(&csp, "frame-src"), "frame-src 'none'");
            let script = directive(&csp, "script-src");
            match form {
                UrlForm::Scheme => assert!(script.contains("jade-card:"), "{script}"),
                UrlForm::HttpLocalhost => {
                    assert!(
                        script.contains("http://jade-card.frame.localhost"),
                        "{script}"
                    )
                }
            }
            assert!(!csp.contains("ipc:"), "the card frame must never reach IPC");
            assert!(!csp.contains("'self'"));
            // P15.03: opaque origin even when loaded as a top-level document; no plugins.
            assert_eq!(directive(&csp, "sandbox"), "sandbox allow-scripts");
            assert_eq!(directive(&csp, "object-src"), "object-src 'none'");
        }
    }

    /// CARD-MEDIA-BASE: the card runtime sets `<base href=mediaBase>`, so the media origin, and
    /// nothing else, is an allowed base. The plugin frame and the app set none.
    #[test]
    fn only_the_card_frame_may_set_a_base_and_only_to_media() {
        for (form, base) in [
            (UrlForm::Scheme, "base-uri jade-media:"),
            (
                UrlForm::HttpLocalhost,
                "base-uri http://jade-media.frame.localhost",
            ),
        ] {
            assert_eq!(directive(&card_frame_csp_for(form), "base-uri"), base);
            for csp in [plugin_frame_csp_for(form), app_csp_for(form, shipped())] {
                assert_eq!(directive(&csp, "base-uri"), "base-uri 'none'");
            }
        }
    }

    /// SEC-CARD-NET (audit F1): `connect-src 'none'` does not cover WebRTC, so card and plugin
    /// script could send data out through ICE (STUN/TURN). Both frame policies carry the CSP
    /// `webrtc 'block'` directive exactly once, in both URL forms.
    #[test]
    fn frame_csps_block_webrtc() {
        for form in BOTH {
            for csp in [card_frame_csp_for(form), plugin_frame_csp_for(form)] {
                assert_eq!(directive(&csp, "webrtc"), "webrtc 'block'", "{csp}");
                let count = csp
                    .split(';')
                    .filter(|d| d.split_whitespace().next() == Some("webrtc"))
                    .count();
                assert_eq!(count, 1, "{csp}");
            }
        }
    }

    /// SEC-CARD-NET: the Playwright WebRTC probe (`app/e2e/card-frame.security.spec.ts`) serves its
    /// frame with this fixture as the CSP, so the browser test measures the policy we ship.
    #[test]
    fn e2e_fixture_pins_the_card_frame_csp() {
        let fixture = include_str!("../../../e2e/fixtures/card-frame-csp.txt");
        assert_eq!(fixture.trim_end(), card_frame_csp_for(UrlForm::Scheme));
    }

    /// SCRIPT-SANDBOX-CSP: the dev server and the e2e specs use the policy the app ships.
    #[test]
    fn e2e_fixture_pins_the_script_sandbox_csp() {
        let fixture = include_str!("../../../e2e/fixtures/script-sandbox-csp.txt");
        assert_eq!(fixture.trim_end(), SCRIPT_SANDBOX_CSP);
    }

    /// The sandbox page can reach no origin at all, ours included, and the app may embed it.
    #[test]
    fn script_sandbox_csp_names_no_origin() {
        for forbidden in ["jade-", "ipc:", "http", "ws:", "'self'", "unsafe-eval", "*"] {
            assert!(!SCRIPT_SANDBOX_CSP.contains(forbidden), "{forbidden}");
        }
        for form in BOTH {
            let frames = directive(&app_csp_for(form, shipped()), "frame-src").to_owned();
            assert!(frames.contains(&sources_for(form, CARD_SCHEME)), "{frames}");
        }
    }

    #[test]
    fn plugin_csp_blocks_network_ipc_eval_and_nesting() {
        for form in BOTH {
            let csp = plugin_frame_csp_for(form);
            assert_eq!(directive(&csp, "default-src"), "default-src 'none'");
            assert_eq!(directive(&csp, "connect-src"), "connect-src 'none'");
            assert_eq!(directive(&csp, "frame-src"), "frame-src 'none'");
            assert_eq!(directive(&csp, "sandbox"), "sandbox allow-scripts");
            let script = directive(&csp, "script-src");
            match form {
                UrlForm::Scheme => assert_eq!(script, "script-src jade-plugin:"),
                UrlForm::HttpLocalhost => {
                    assert_eq!(script, "script-src http://jade-plugin.frame.localhost")
                }
            }
            assert!(!script.contains("unsafe") && !script.contains("'self'"));
            for forbidden in [
                "ipc:",
                "http://ipc.localhost",
                "jade-media",
                "jade-card",
                "https:",
                "*",
            ] {
                assert!(!csp.contains(forbidden), "{forbidden}");
            }
            assert!(!csp.contains("allow-same-origin"));
        }
    }

    #[test]
    fn app_csp_has_no_eval_and_frames_only_cards() {
        for (form, features, frame_src) in [
            (
                UrlForm::Scheme,
                Features::ALL_ON,
                "frame-src jade-card: jade-plugin:",
            ),
            (
                UrlForm::HttpLocalhost,
                Features::ALL_ON,
                "frame-src http://jade-card.frame.localhost http://jade-plugin.frame.localhost",
            ),
            (UrlForm::Scheme, Features::ALL_OFF, "frame-src jade-card:"),
            (
                UrlForm::HttpLocalhost,
                Features::ALL_OFF,
                "frame-src http://jade-card.frame.localhost",
            ),
        ] {
            for csp in [app_csp_for(form, features), dev_app_csp_for(form, features)] {
                assert!(!csp.contains("unsafe-eval"));
                assert_eq!(directive(&csp, "frame-src"), frame_src, "{features:?}");
                assert_eq!(directive(&csp, "object-src"), "object-src 'none'");
            }
        }
    }

    /// V1-HIDE-a r1 (finding 1): with plugins off `jade-plugin` is not registered, so no app
    /// policy may allow it as a source. On WebView2 an allowed but unregistered
    /// `http://jade-plugin.frame.localhost` source would be requested from loopback.
    #[test]
    fn app_csp_drops_the_plugin_frame_source_while_plugins_are_off() {
        let sync_only = Features {
            sync: true,
            ..Features::ALL_OFF
        };
        for form in BOTH {
            for features in [Features::ALL_OFF, sync_only, shipped()] {
                if features.plugins {
                    continue;
                }
                for csp in [app_csp_for(form, features), dev_app_csp_for(form, features)] {
                    assert!(!csp.contains(PLUGIN_SCHEME), "{form:?} {features:?}: {csp}");
                }
            }
            let on = app_csp_for(form, Features::ALL_ON);
            assert!(
                directive(&on, "frame-src").contains(&sources_for(form, PLUGIN_SCHEME)),
                "{on}"
            );
        }
    }

    /// The shipped policy of each platform is the generated one: the base config for WebKit, the
    /// per-platform files for Windows and Android, and the config Tauri compiled into this build.
    #[test]
    fn tauri_conf_uses_the_generated_app_csp() {
        for form in BOTH {
            assert_eq!(
                conf_for(form)["app"]["security"]["csp"],
                app_csp_for(form, shipped()),
                "{form:?}"
            );
        }
        let context = crate::app_context::<tauri::test::MockRuntime>();
        let compiled = serde_json::to_value(&context.config().app.security.csp).unwrap();
        assert_eq!(compiled, serde_json::Value::String(app_csp()));
    }
}
