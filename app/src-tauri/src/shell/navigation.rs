//! Navigation guard (SEC-S01a): every app window refuses a navigation to anything but the app's
//! own origin (plus the Vite dev server in debug builds), so no document of ours, a plugin's
//! packaged page or a remote page can become the window's own top-level page. Tauri allows every
//! navigation when the app registers no handler (tauri `manager/webview.rs`: the handler is
//! optional, then the plugins' hook, then `true`), so without this guard nothing refused them.
//!
//! The engine's hook has no frame information. WebView2 reports top-level navigations only, so on
//! Windows the guard is exact. WebKit (macOS, Linux) also reports sub-frame loads through the same
//! callback, with no way to tell them apart: refusing the two frame documents the app embeds
//! (the card frame and a plugin's `__frame.html`) would break every card and plugin, so exactly
//! those two URLs pass on WebKit and everything else is refused. Whether WebKit really reports
//! sub-frames is to be probed on a real webview; if it does not, delete the exception
//! (`embeds_frame_documents`).

use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Manager, Runtime, Url};

use crate::protocols::csp::{CARD_SCHEME, PLUGIN_SCHEME, UrlForm};
use crate::protocols::{card, plugin};

/// Whether this form's webview reports sub-frame navigations to the navigation hook.
const fn embeds_frame_documents(form: UrlForm) -> bool {
    matches!(form, UrlForm::Scheme)
}

/// Whether a webview of the app may navigate to `url`. `dev_origin` is the dev server's URL in
/// debug builds, `None` in release builds.
pub fn allows(form: UrlForm, url: &Url, dev_origin: Option<&Url>) -> bool {
    is_app_origin(form, url)
        || dev_origin.is_some_and(|dev| same_origin(url, dev))
        || matches!(url.as_str(), "about:blank" | "about:srcdoc")
        || (embeds_frame_documents(form) && is_embedded_frame_document(url))
}

/// Plain `scheme://host` with no port, user or password.
fn bare(url: &Url) -> bool {
    url.port().is_none() && url.username().is_empty() && url.password().is_none()
}

/// The app's own pages: `tauri://localhost` (WebKit) or `http(s)://tauri.localhost` (WebView2).
/// The other form's origin is not one: on WebKit `tauri.localhost` is an ordinary loopback host.
fn is_app_origin(form: UrlForm, url: &Url) -> bool {
    bare(url)
        && match form {
            UrlForm::Scheme => url.scheme() == "tauri" && url.host_str() == Some("localhost"),
            UrlForm::HttpLocalhost => {
                matches!(url.scheme(), "http" | "https")
                    && url.host_str() == Some("tauri.localhost")
            }
        }
}

fn same_origin(a: &Url, b: &Url) -> bool {
    a.scheme() == b.scheme()
        && a.host_str() == b.host_str()
        && a.port_or_known_default() == b.port_or_known_default()
}

/// Exactly the two documents the app puts in an iframe, in the WebKit URL form.
fn is_embedded_frame_document(url: &Url) -> bool {
    if !bare(url)
        || url.host_str() != Some("localhost")
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return false;
    }
    match url.scheme() {
        s if s == CARD_SCHEME => url.path() == card::FRAME_PATH,
        s if s == PLUGIN_SCHEME => {
            plugin::split_path(url.path()).is_some_and(|(_, rel)| rel == plugin::FRAME_FILE)
        }
        _ => false,
    }
}

/// The guard as a Tauri plugin: its `on_navigation` hook runs for every webview, the config-made
/// main window included.
pub fn guard<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("navigation-guard")
        .on_navigation(|webview, url| {
            let dev = cfg!(debug_assertions)
                .then(|| webview.app_handle().config().build.dev_url.clone())
                .flatten();
            allows(UrlForm::current(), url, dev.as_ref())
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::windows::WindowKind;
    use crate::protocols::csp::{CARD_SCHEME, MEDIA_SCHEME, PLUGIN_SCHEME, base_url_for};
    use crate::shell::windows::label;
    use tauri::WebviewWindowBuilder;
    use tauri::plugin::Plugin;
    use tauri::test::{MockRuntime, mock_builder};

    const BOTH: [UrlForm; 2] = [UrlForm::Scheme, UrlForm::HttpLocalhost];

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
        ];
        // The old, non-frame host of our protocols (local to Tauri on Windows).
        for scheme in [CARD_SCHEME, PLUGIN_SCHEME, MEDIA_SCHEME] {
            out.push(u(&format!("http://{scheme}.localhost/frame.html")));
        }
        out
    }

    #[test]
    fn the_app_origin_is_allowed_and_nothing_like_it() {
        for form in BOTH {
            assert!(allows(form, &app_origin(form), None), "{form:?}");
            assert!(allows(form, &u("about:blank"), None));
            assert!(allows(form, &u("about:srcdoc"), None));
            for bad in never_top_level(form) {
                assert!(!allows(form, &bad, None), "{form:?} allowed {bad}");
            }
        }
        // The other form's app origin is not an origin of this platform.
        assert!(!allows(
            UrlForm::Scheme,
            &u("http://tauri.localhost/"),
            None
        ));
        assert!(!allows(
            UrlForm::HttpLocalhost,
            &u("tauri://localhost/"),
            None
        ));
    }

    #[test]
    fn the_dev_server_is_allowed_only_when_given_and_only_exactly() {
        let dev = u("http://localhost:1420/");
        for form in BOTH {
            assert!(allows(
                form,
                &u("http://localhost:1420/index.html"),
                Some(&dev)
            ));
            assert!(!allows(form, &u("http://localhost:1420/index.html"), None));
            assert!(!allows(form, &u("http://localhost:1421/"), Some(&dev)));
            assert!(!allows(form, &u("http://localhost/"), Some(&dev)));
            assert!(!allows(form, &u("https://localhost:1420/"), Some(&dev)));
            assert!(!allows(
                form,
                &u("http://localhost.evil.example:1420/"),
                Some(&dev)
            ));
        }
    }

    /// Navigating a window to a frame document of ours is refused. On Windows (WebView2 reports
    /// top-level navigations only) every document of every protocol is refused.
    #[test]
    fn a_window_refuses_navigation_to_each_protocols_frame_document() {
        let form = UrlForm::HttpLocalhost;
        for url in [
            at(form, CARD_SCHEME, "frame.html"),
            at(form, PLUGIN_SCHEME, "demo.plugin/__frame.html"),
            at(form, MEDIA_SCHEME, "a.png"),
        ] {
            assert!(!allows(form, &url, None), "{url}");
        }
    }

    /// WebKit (macOS, Linux) reports sub-frame navigations to the same handler, with no way to
    /// tell them from top-level ones, so exactly the two frame documents the app embeds pass.
    /// Everything else of ours is refused.
    #[test]
    fn webkit_lets_only_the_two_embedded_frame_documents_through() {
        let form = UrlForm::Scheme;
        assert!(allows(form, &at(form, CARD_SCHEME, "frame.html"), None));
        assert!(allows(
            form,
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
        ] {
            assert!(!allows(form, &no, None), "{no}");
        }
    }

    /// The hook is registered for every webview, so every window label gets the same answer.
    #[test]
    fn every_window_runs_the_guard() {
        let app = mock_builder()
            .build(crate::app_context::<MockRuntime>())
            .unwrap();
        let mut plugin = guard::<MockRuntime>();
        let form = UrlForm::current();
        for kind in WindowKind::ALL {
            let w = WebviewWindowBuilder::new(&app, label(kind), Default::default())
                .build()
                .unwrap();
            let webview = w.as_ref();
            assert!(
                plugin.on_navigation(webview, &app_origin(form)),
                "{}",
                label(kind)
            );
            for bad in never_top_level(form) {
                assert!(
                    !plugin.on_navigation(webview, &bad),
                    "{} allowed {bad}",
                    label(kind)
                );
            }
        }
    }
}
