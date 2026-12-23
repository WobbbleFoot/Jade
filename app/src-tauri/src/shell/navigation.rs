//! Navigation guard (SEC-S01a): every app window refuses a navigation to anything but the app's
//! own origin (plus the Vite dev server in dev builds), so no document of ours, a plugin's
//! packaged page or a remote page can become the window's own top-level page. Tauri allows every
//! navigation when the app registers no handler (tauri `manager/webview.rs`: the handler is
//! optional, then the plugins' hook, then `true`), so without this guard nothing refused them.
//!
//! The engine's hook carries no frame information. WebView2 (Windows) reports top-level
//! navigations only, so there the guard is exact. WebKit (macOS, Linux) and the Android WebView
//! also report sub-frame loads through the same callback, with no way to tell them apart:
//! refusing the three frame documents the app embeds (the card frame, the custom scheduling
//! script's sandbox and a plugin's `__frame.html`) would break them, so exactly those URLs, in the
//! running platform's URL form, pass there and everything else is refused. They are harmless as
//! top-level pages: the card frame and the script sandbox do nothing without their host, and a
//! plugin's frame document runs no plugin script outside a frame (`plugin_sdk.js`). Whether WebKit really reports sub-frames is to be
//! probed on a real webview; if it does not, delete the exception (`Platform::reports_sub_frames`).
//!
//! Framework behaviour the guard cannot change: a URL the `url` crate cannot parse is allowed
//! without reaching any guard; a webview that is not yet in Tauri's store skips the plugin hook;
//! windows opened by `window.open` or `target=_blank` do not pass through this hook on any OS.

use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Manager, Runtime, Url};

use crate::protocols::csp::{CARD_SCHEME, PLUGIN_SCHEME, UrlForm, base_url_for};
use crate::protocols::{card, plugin};

/// The plugin's name in Tauri's store (what a test looks it up by).
pub const GUARD_NAME: &str = "navigation-guard";

/// What the running webview engine tells the navigation hook, and how it spells our URLs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Platform {
    /// How the engine addresses our custom schemes and the app's own pages.
    pub form: UrlForm,
    /// Whether the hook is also called for sub-frame loads (all engines but WebView2).
    pub reports_sub_frames: bool,
}

impl Platform {
    /// WebView2: top-level navigations only (`NavigationStarting`).
    pub const WINDOWS: Platform = Platform {
        form: UrlForm::HttpLocalhost,
        reports_sub_frames: false,
    };
    /// WKWebView and WebKitGTK: every frame.
    pub const WEBKIT: Platform = Platform {
        form: UrlForm::Scheme,
        reports_sub_frames: true,
    };
    /// The Android WebView, which uses the http URL form like WebView2.
    pub const ANDROID: Platform = Platform {
        form: UrlForm::HttpLocalhost,
        reports_sub_frames: true,
    };

    /// The platform of the running binary.
    pub const fn current() -> Platform {
        if cfg!(target_os = "windows") {
            Platform::WINDOWS
        } else if cfg!(target_os = "android") {
            Platform::ANDROID
        } else {
            Platform::WEBKIT
        }
    }
}

/// Whether a webview of the app may navigate to `url`. `dev_origin` is the dev server's URL in
/// dev builds, `None` otherwise (see [`dev_origin`]).
pub fn allows(platform: Platform, url: &Url, dev_origin: Option<&Url>) -> bool {
    is_app_origin(platform.form, url)
        || dev_origin.is_some_and(|dev| same_origin(url, dev))
        || matches!(url.as_str(), "about:blank" | "about:srcdoc")
        || (platform.reports_sub_frames && is_embedded_frame_document(platform.form, url))
}

/// The dev server's URL when this is a dev build (Tauri's own flag, `tauri::is_dev()`, which is
/// the absence of the `custom-protocol` feature that `tauri build` turns on), else `None`.
fn dev_origin(is_dev: bool, configured: Option<&Url>) -> Option<&Url> {
    if is_dev { configured } else { None }
}

/// Plain `scheme://host` with no port, user or password.
fn bare(url: &Url) -> bool {
    url.port().is_none() && url.username().is_empty() && url.password().is_none()
}

/// The app's own pages: `tauri://localhost` (WebKit) or `http://tauri.localhost` (WebView2,
/// Android; the app does not set `useHttpsScheme`, `app_serves_over_http` pins that). The other
/// form's origin is not one: on WebKit `tauri.localhost` is an ordinary loopback host.
fn is_app_origin(form: UrlForm, url: &Url) -> bool {
    bare(url)
        && match form {
            UrlForm::Scheme => url.scheme() == "tauri" && url.host_str() == Some("localhost"),
            UrlForm::HttpLocalhost => {
                url.scheme() == "http" && url.host_str() == Some("tauri.localhost")
            }
        }
}

fn same_origin(a: &Url, b: &Url) -> bool {
    a.scheme() == b.scheme()
        && a.host_str() == b.host_str()
        && a.port_or_known_default() == b.port_or_known_default()
}

/// Whether `url` is on the origin of our protocol `scheme` in `form`, with no port or user.
fn on_protocol_origin(form: UrlForm, scheme: &str, url: &Url) -> bool {
    Url::parse(&base_url_for(form, scheme)).is_ok_and(|base| {
        bare(url) && url.scheme() == base.scheme() && url.host_str() == base.host_str()
    })
}

/// Exactly the documents the app puts in an iframe, in `form`. A fragment is ignored (a
/// same-document navigation such as `href="#x"` inside a card is reported by WebKit as a
/// navigation to `frame.html#x`), except on the script sandbox, which has no links; a query is not.
fn is_embedded_frame_document(form: UrlForm, url: &Url) -> bool {
    if url.query().is_some() {
        return false;
    }
    if on_protocol_origin(form, CARD_SCHEME, url) {
        return url.path() == card::FRAME_PATH
            || (url.path() == card::SCRIPT_SANDBOX_PATH && url.fragment().is_none());
    }
    if on_protocol_origin(form, PLUGIN_SCHEME, url) {
        return plugin::split_path(url.path()).is_some_and(|(_, rel)| rel == plugin::FRAME_FILE);
    }
    false
}

/// The guard as a Tauri plugin: its `on_navigation` hook runs for every webview, the config-made
/// main window included. Every plugin's hook is consulted whatever the order of registration and
/// a refusal from any of them wins.
pub fn guard<R: Runtime>() -> TauriPlugin<R> {
    guard_for(Platform::current(), tauri::is_dev())
}

/// [`guard`] with the platform and the dev flag as arguments, so tests can drive both.
pub fn guard_for<R: Runtime>(platform: Platform, is_dev: bool) -> TauriPlugin<R> {
    Builder::new(GUARD_NAME)
        .on_navigation(move |webview, url| {
            let config = webview.app_handle().config();
            allows(
                platform,
                url,
                dev_origin(is_dev, config.build.dev_url.as_ref()),
            )
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::windows::WindowKind;
    use crate::protocols::csp::{MEDIA_SCHEME, PROTOCOL_SCHEMES};
    use crate::shell::windows::label;
    use tauri::WebviewWindowBuilder;
    use tauri::plugin::Plugin;
    use tauri::test::{MockRuntime, mock_builder};

    const PLATFORMS: [Platform; 3] = [Platform::WINDOWS, Platform::WEBKIT, Platform::ANDROID];

    fn u(s: &str) -> Url {
        s.parse().unwrap()
    }

    fn app_origin(form: UrlForm) -> Url {
        match form {
            UrlForm::Scheme => u("tauri://localhost/index.html?window=add"),
            UrlForm::HttpLocalhost => u("http://tauri.localhost/index.html?window=add"),
        }
    }

    fn at(form: UrlForm, scheme: &str, path: &str) -> Url {
        u(&format!("{}{path}", base_url_for(form, scheme)))
    }

    /// Documents that must never become a top-level page, whatever the platform.
    fn never_top_level(form: UrlForm) -> Vec<Url> {
        let mut out = vec![
            // A plugin's own packaged files, not only the generated frame document.
            at(form, PLUGIN_SCHEME, "demo.plugin/page.html"),
            at(form, PLUGIN_SCHEME, "demo.plugin/logo.svg"),
            at(form, PLUGIN_SCHEME, "demo.plugin/main.js"),
            at(form, PLUGIN_SCHEME, "__sdk.js"),
            at(form, CARD_SCHEME, "assets/cardFrame-abc.js"),
            at(form, MEDIA_SCHEME, "a.png"),
            at(form, MEDIA_SCHEME, "page.html"),
            u("https://example.com/"),
            u("http://example.com/phish"),
            u("http://localhost:1/"),
            u("file:///etc/passwd"),
            u("data:text/html,x"),
            u("blob:null/00000000-0000-0000-0000-000000000000"),
            u("javascript:void(0)"),
            u("ipc://localhost/x"),
            // Look-alikes of the app origin.
            u("tauri://localhost.evil.example/"),
            u("tauri://localhost:8080/"),
            u("http://tauri.localhost.evil.example/"),
            u("https://evil.example/tauri.localhost"),
            // The app's own origin spelled with the scheme the app does not use.
            u("https://tauri.localhost/"),
        ];
        // The old, non-frame host of our protocols (local to Tauri on Windows).
        for scheme in [CARD_SCHEME, PLUGIN_SCHEME, MEDIA_SCHEME] {
            out.push(u(&format!("http://{scheme}.localhost/frame.html")));
        }
        out
    }

    #[test]
    fn the_app_origin_is_allowed_and_nothing_like_it() {
        for platform in PLATFORMS {
            let form = platform.form;
            assert!(allows(platform, &app_origin(form), None), "{platform:?}");
            assert!(allows(platform, &u("about:blank"), None));
            assert!(allows(platform, &u("about:srcdoc"), None));
            for bad in never_top_level(form) {
                assert!(!allows(platform, &bad, None), "{platform:?} allowed {bad}");
            }
        }
        // The other form's app origin is not an origin of this platform.
        assert!(!allows(
            Platform::WEBKIT,
            &u("http://tauri.localhost/"),
            None
        ));
        assert!(!allows(Platform::WINDOWS, &u("tauri://localhost/"), None));
        // The app is served over http, not https (no `useHttpsScheme`).
        assert!(!allows(
            Platform::WINDOWS,
            &u("https://tauri.localhost/index.html"),
            None
        ));
    }

    /// The scheme the app origin uses on Windows and Android comes from Tauri's config: it is
    /// `http` unless a window sets `useHttpsScheme`, and none does. If one ever does, the guard's
    /// origin test has to follow.
    #[test]
    fn app_serves_over_http() {
        let context = crate::app_context::<MockRuntime>();
        assert!(
            context
                .config()
                .app
                .windows
                .iter()
                .all(|w| !w.use_https_scheme),
            "a window uses https: update `is_app_origin`"
        );
    }

    #[test]
    fn the_dev_server_is_allowed_only_when_given_and_only_exactly() {
        let dev = u("http://localhost:1420/");
        for platform in PLATFORMS {
            assert!(allows(
                platform,
                &u("http://localhost:1420/index.html"),
                Some(&dev)
            ));
            assert!(!allows(
                platform,
                &u("http://localhost:1420/index.html"),
                None
            ));
            assert!(!allows(platform, &u("http://localhost:1421/"), Some(&dev)));
            assert!(!allows(platform, &u("http://localhost/"), Some(&dev)));
            assert!(!allows(platform, &u("https://localhost:1420/"), Some(&dev)));
            assert!(!allows(
                platform,
                &u("http://localhost.evil.example:1420/"),
                Some(&dev)
            ));
        }
    }

    /// The dev server is offered only to a dev build, by Tauri's own flag and not by the cargo
    /// profile: a release profile with the dev feature, or a debug profile with
    /// `custom-protocol`, would otherwise differ.
    #[test]
    fn the_dev_server_is_offered_only_to_dev_builds() {
        let dev = u("http://localhost:1420/");
        assert_eq!(dev_origin(true, Some(&dev)), Some(&dev));
        assert_eq!(dev_origin(false, Some(&dev)), None);
        assert_eq!(dev_origin(true, None), None);
        assert_eq!(dev_origin(false, None), None);

        let app = mock_builder()
            .build(crate::app_context::<MockRuntime>())
            .unwrap();
        let w = WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let configured = w.app_handle().config().build.dev_url.clone();
        assert_eq!(
            configured.as_ref(),
            Some(&dev),
            "the config names the dev server"
        );
        let on_dev_server = u("http://localhost:1420/index.html");
        let platform = Platform::current();
        for is_dev in [true, false] {
            let mut plugin = guard_for::<MockRuntime>(platform, is_dev);
            assert_eq!(
                plugin.on_navigation(w.as_ref(), &on_dev_server),
                is_dev,
                "is_dev = {is_dev}"
            );
        }
        // `guard()` hands the hook Tauri's own flag.
        let mut plugin = guard::<MockRuntime>();
        assert_eq!(
            plugin.on_navigation(w.as_ref(), &on_dev_server),
            tauri::is_dev()
        );
    }

    /// Navigating a window to a frame document of ours is refused. On Windows (WebView2 reports
    /// top-level navigations only) every document of every protocol is refused.
    #[test]
    fn a_window_refuses_navigation_to_each_protocols_frame_document() {
        let platform = Platform::WINDOWS;
        let form = platform.form;
        for url in [
            at(form, CARD_SCHEME, "frame.html"),
            at(form, CARD_SCHEME, "script-sandbox.html"),
            at(form, PLUGIN_SCHEME, "demo.plugin/__frame.html"),
            at(form, MEDIA_SCHEME, "a.png"),
        ] {
            assert!(!allows(platform, &url, None), "{url}");
        }
    }

    /// SCRIPT-SANDBOX-CSP: the custom scheduling sandbox passes at exactly one URL, in each engine's
    /// own form.
    #[test]
    fn the_script_sandbox_passes_at_exactly_its_own_url() {
        for (platform, other) in [
            (Platform::WEBKIT, UrlForm::HttpLocalhost),
            (Platform::ANDROID, UrlForm::Scheme),
        ] {
            let form = platform.form;
            let ok = at(form, CARD_SCHEME, "script-sandbox.html");
            assert!(allows(platform, &ok, None), "{platform:?} refused {ok}");
            for no in [
                at(form, CARD_SCHEME, "script-sandbox.html?x=1"),
                at(form, CARD_SCHEME, "script-sandbox.html?"),
                at(form, CARD_SCHEME, "script-sandbox.html#x"),
                at(form, CARD_SCHEME, "script-sandbox.html/"),
                at(form, CARD_SCHEME, "script-sandbox.html/x"),
                at(form, CARD_SCHEME, "script-sandbox.html.js"),
                at(form, CARD_SCHEME, "script-sandbox"),
                at(form, CARD_SCHEME, "Script-Sandbox.html"),
                at(form, CARD_SCHEME, "script-sandbox%2Ehtml"),
                at(form, CARD_SCHEME, "assets/script-sandbox.html"),
                at(form, MEDIA_SCHEME, "script-sandbox.html"),
                at(form, PLUGIN_SCHEME, "script-sandbox.html"),
                at(form, PLUGIN_SCHEME, "demo.plugin/script-sandbox.html"),
                at(other, CARD_SCHEME, "script-sandbox.html"),
                u("http://jade-card.localhost/script-sandbox.html"),
            ] {
                assert!(!allows(platform, &no, None), "{platform:?} allowed {no}");
            }
        }
    }

    /// WebKit (macOS, Linux) reports sub-frame navigations to the same handler, with no way to
    /// tell them from top-level ones, so exactly the two frame documents the app embeds pass.
    /// Everything else of ours is refused.
    #[test]
    fn webkit_lets_only_the_two_embedded_frame_documents_through() {
        let platform = Platform::WEBKIT;
        let form = platform.form;
        assert!(allows(platform, &at(form, CARD_SCHEME, "frame.html"), None));
        assert!(allows(
            platform,
            &at(form, PLUGIN_SCHEME, "demo.plugin/__frame.html"),
            None
        ));
        for no in [
            at(form, CARD_SCHEME, "frame.html?x=1"),
            at(form, CARD_SCHEME, "index.html"),
            at(form, PLUGIN_SCHEME, "Bad Id/__frame.html"),
            at(form, PLUGIN_SCHEME, "demo.plugin/__frame.html?x=1"),
            at(form, PLUGIN_SCHEME, "demo.plugin/__frame.htm"),
            at(form, PLUGIN_SCHEME, "demo.plugin/sub/__frame.html"),
            at(form, MEDIA_SCHEME, "frame.html"),
            // The other platform's spelling of the same documents is not a document of this one.
            at(UrlForm::HttpLocalhost, CARD_SCHEME, "frame.html"),
            at(
                UrlForm::HttpLocalhost,
                PLUGIN_SCHEME,
                "demo.plugin/__frame.html",
            ),
        ] {
            assert!(!allows(platform, &no, None), "{no}");
        }
    }

    /// A same-document navigation inside a card (`href="#x"`) is reported by WebKit as a
    /// navigation of the frame to its own URL plus a fragment; refusing it would break in-page
    /// anchors. A query is still refused.
    #[test]
    fn a_fragment_does_not_make_an_embedded_frame_document_another_url() {
        for platform in [Platform::WEBKIT, Platform::ANDROID] {
            let form = platform.form;
            for ok in [
                at(form, CARD_SCHEME, "frame.html#x"),
                at(form, CARD_SCHEME, "frame.html#"),
                at(form, CARD_SCHEME, "frame.html#a/b?c=d"),
                at(form, PLUGIN_SCHEME, "demo.plugin/__frame.html#x"),
            ] {
                assert!(allows(platform, &ok, None), "{platform:?} refused {ok}");
            }
            for no in [
                at(form, CARD_SCHEME, "frame.html?x=1#y"),
                at(form, CARD_SCHEME, "frame.html?#y"),
                at(form, CARD_SCHEME, "index.html#x"),
                at(form, PLUGIN_SCHEME, "demo.plugin/__frame.html?x#y"),
                at(form, PLUGIN_SCHEME, "demo.plugin/page.html#x"),
                at(form, MEDIA_SCHEME, "frame.html#x"),
            ] {
                assert!(!allows(platform, &no, None), "{platform:?} allowed {no}");
            }
        }
        // WebView2 never reports a fragment navigation of a frame, and a top-level one is refused.
        assert!(!allows(
            Platform::WINDOWS,
            &at(UrlForm::HttpLocalhost, CARD_SCHEME, "frame.html#x"),
            None
        ));
    }

    /// The Android WebView reports sub-frame loads and spells our origins in the http frame-host
    /// form, so the two embedded documents pass in that form and in no other.
    #[test]
    fn android_lets_the_two_embedded_documents_through_in_its_own_url_form() {
        let platform = Platform::ANDROID;
        let form = platform.form;
        assert_eq!(form, UrlForm::HttpLocalhost);
        assert!(allows(platform, &at(form, CARD_SCHEME, "frame.html"), None));
        assert!(allows(
            platform,
            &at(form, PLUGIN_SCHEME, "demo.plugin/__frame.html"),
            None
        ));
        for no in [
            u("http://jade-card.localhost/frame.html"),
            u("http://jade-plugin.localhost/demo.plugin/__frame.html"),
            u("https://jade-card.frame.localhost/frame.html"),
            u("http://jade-card.frame.localhost:8080/frame.html"),
            u("jade-card://localhost/frame.html"),
            u("jade-plugin://localhost/demo.plugin/__frame.html"),
            at(form, MEDIA_SCHEME, "frame.html"),
            at(form, CARD_SCHEME, "frame.html?x=1"),
        ] {
            assert!(!allows(platform, &no, None), "{no}");
        }
    }

    /// Every engine is classified: Windows is the only one that reports top-level loads alone.
    #[test]
    fn only_windows_is_top_level_only() {
        for (platform, reports) in [
            (Platform::WINDOWS, false),
            (Platform::WEBKIT, true),
            (Platform::ANDROID, true),
        ] {
            assert_eq!(platform.reports_sub_frames, reports, "{platform:?}");
        }
        assert_eq!(Platform::WINDOWS.form, Platform::ANDROID.form);
        let current = Platform::current();
        assert_eq!(
            current.form == UrlForm::HttpLocalhost,
            crate::protocols::csp::uses_http_localhost_form()
        );
        assert_eq!(current.reports_sub_frames, !cfg!(target_os = "windows"));
    }

    /// The hook is registered for every webview, so every window label gets the same answer.
    #[test]
    fn every_window_runs_the_guard() {
        let app = mock_builder()
            .build(crate::app_context::<MockRuntime>())
            .unwrap();
        let mut plugin = guard::<MockRuntime>();
        let platform = Platform::current();
        for kind in WindowKind::ALL {
            let w = WebviewWindowBuilder::new(&app, label(kind), Default::default())
                .build()
                .unwrap();
            let webview = w.as_ref();
            assert!(
                plugin.on_navigation(webview, &app_origin(platform.form)),
                "{}",
                label(kind)
            );
            for bad in never_top_level(platform.form) {
                assert!(
                    !plugin.on_navigation(webview, &bad),
                    "{} allowed {bad}",
                    label(kind)
                );
            }
        }
    }

    /// The guard is part of the app the shell builds: `crate::shell_builder` (which `run()`
    /// calls, pinned below) registers it, and it is found in Tauri's plugin store by name. A
    /// plain Tauri app has no such plugin, so the probe tells the two apart.
    #[test]
    fn the_shell_registers_the_guard() {
        let plain = mock_builder()
            .build(crate::app_context::<MockRuntime>())
            .unwrap();
        assert!(!plain.handle().remove_plugin(GUARD_NAME), "probe is blind");

        let shell = crate::shell_builder(mock_builder())
            .build(crate::app_context::<MockRuntime>())
            .unwrap();
        assert!(shell.handle().remove_plugin(GUARD_NAME));
        assert!(
            !shell.handle().remove_plugin(GUARD_NAME),
            "registered twice"
        );

        // `run()` builds on `shell_builder`, and registers single-instance before it (that
        // plugin's documentation wants to be first).
        let lib = include_str!("../lib.rs");
        let run = lib
            .split("pub fn run()")
            .nth(1)
            .and_then(|r| r.split("\n#[cfg(test)]").next())
            .unwrap_or_default();
        let shell_at = run
            .find("shell_builder(")
            .expect("run() must call shell_builder");
        let single_at = run
            .find("tauri_plugin_single_instance::init")
            .expect("run() registers single-instance");
        assert!(single_at < shell_at, "single-instance must come first");
        assert!(
            !run.contains("navigation::guard"),
            "register the guard through shell_builder only"
        );
    }

    /// Every protocol the app registers is classified for the guard: its frame documents are
    /// refused as top-level pages on Windows, whatever the scheme.
    #[test]
    fn every_protocol_is_refused_as_a_top_level_page_on_windows() {
        for scheme in PROTOCOL_SCHEMES {
            let url = at(UrlForm::HttpLocalhost, scheme, "x/frame.html");
            assert!(!allows(Platform::WINDOWS, &url, None), "{url}");
        }
    }
}
