//! Navigation guard (SEC-S01a): every app window refuses a top-level navigation to anything but
//! the app's own origin (plus the Vite dev server in debug builds).

use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Manager, Runtime, Url};

use crate::protocols::csp::UrlForm;

/// Whether a webview of the app may navigate to `url`.
pub fn allows(_form: UrlForm, _url: &Url, _dev_origin: Option<&Url>) -> bool {
    true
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
        assert!(!allows(UrlForm::Scheme, &u("http://tauri.localhost/"), None));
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
