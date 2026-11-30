//! Frames and the command ACL (SEC-S01a). Tauri gives a URL the hosting window's command
//! authority when it counts the URL as local to the app. These tests pin, from both sides, why the
//! documents of our custom protocols (card, plugin, media) are expected to get no authority on
//! Windows (expected to hold until the Windows proof of SEC-S01b has run):
//!
//! * Tauri's side: the Windows origins of our protocols are not local (`is_local_url`, modelled in
//!   [`tauri_counts_as_local`] and checked against the real `Webview::on_message` of the running
//!   platform, so the model is re-validated on every OS CI runs).
//! * wry's side: it still routes those origins to our handlers (prefix rule, modelled in
//!   [`wry_routes`], plus one request per handler as the handler sees it).
//!
//! The URL classification is a pure function of the platform, so the Windows behaviour is tested on
//! every OS. What only the Windows CI job can assert is marked "WINDOWS-ONLY" below.

use std::collections::BTreeSet;

use serde_json::Value;
use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{INVOKE_KEY, MockRuntime, mock_builder};
use tauri::webview::InvokeRequest;
use tauri::{App, Url, WebviewWindow, WebviewWindowBuilder};

use crate::commands::windows::WindowKind;
use crate::protocols::csp::{
    CARD_SCHEME, MEDIA_SCHEME, PLUGIN_SCHEME, PROTOCOL_SCHEMES, UrlForm, base_url_for,
};
use crate::shell::capability_lock::tests::{per_window, registry};
use crate::shell::windows::label;

/// A model of tauri-2.12.7 `src/webview/mod.rs` `Webview::is_local_url` (without the dev-server
/// clause): the app's own origin, or a registered custom protocol, in the platform's URL form.
fn tauri_counts_as_local(form: UrlForm, url: &Url, registered: &[&str]) -> bool {
    match form {
        UrlForm::Scheme => {
            (url.scheme() == "tauri" && url.domain() == Some("localhost"))
                || registered.contains(&url.scheme())
        }
        UrlForm::HttpLocalhost => {
            let http = matches!(url.scheme(), "http" | "https");
            let app = http && url.domain() == Some("tauri.localhost");
            let protocol = url
                .domain()
                .and_then(|d| d.strip_suffix(".localhost"))
                .is_some_and(|p| registered.contains(&p));
            app || (http && protocol)
        }
    }
}

/// A model of wry-0.57.3 `src/custom_protocol_workaround.rs` `is_work_around_uri`: WebView2
/// hands a request to the handler of `protocol` when the URI starts with `http://<protocol>.`.
fn wry_routes(uri: &str, protocol: &str) -> bool {
    uri.strip_prefix("http://")
        .and_then(|rest| rest.strip_prefix(protocol))
        .and_then(|rest| rest.strip_prefix('.'))
        .is_some()
}

/// wry `revert_uri_work_around`: what the handler's `Request::uri()` holds on Windows.
fn as_handler_sees(uri: &str, protocol: &str) -> String {
    uri.replace(&format!("http://{protocol}."), &format!("{protocol}://"))
}

fn url(s: &str) -> Url {
    s.parse().unwrap()
}

/// The app's own origin in `form`.
fn app_origin(form: UrlForm) -> Url {
    match form {
        UrlForm::Scheme => url("tauri://localhost/index.html"),
        UrlForm::HttpLocalhost => url("http://tauri.localhost/index.html"),
    }
}

/// Every URL of a document of ours that a frame or a navigation can have, in both forms.
fn frame_urls() -> Vec<Url> {
    let mut out = Vec::new();
    for form in [UrlForm::Scheme, UrlForm::HttpLocalhost] {
        for scheme in PROTOCOL_SCHEMES {
            for path in [
                "",
                "frame.html",
                "demo.plugin/__frame.html",
                "a.js",
                "x%20y.png",
            ] {
                out.push(url(&format!("{}{path}", base_url_for(form, scheme))));
            }
        }
    }
    out
}

fn app() -> App<MockRuntime> {
    crate::protocols::register(mock_builder())
        .build(crate::app_context())
        .unwrap()
}

fn window(app: &App<MockRuntime>, label: &str) -> WebviewWindow<MockRuntime> {
    WebviewWindowBuilder::new(app, label, Default::default())
        .build()
        .unwrap()
}

/// Whether `msg` is one of Tauri's own access-control refusals. Tauri words every refusal
/// "... not allowed ..." (debug builds, `ipc/authority.rs` `resolve_access_message`: "not allowed
/// on window", "not allowed on origin", "not allowed. <detail>") or "Command <cmd> not allowed by
/// ACL" (release builds, `webview/mod.rs`); `the_models_match_the_vendored_sources` pins those
/// strings in the vendored source. Any other error, such as "Command x not found" or an argument
/// error of a real handler, is NOT a refusal: the command got past the access control.
fn is_acl_refusal(msg: &str) -> bool {
    msg.contains(" not allowed")
}

/// Whether Tauri's access control refused `cmd` called from a document at `from`. The test app has
/// no invoke handler for app commands, so one that passes the check ends in "not found"; core
/// plugin commands have real handlers, so one that passes may fail on its arguments instead.
fn refused(w: &WebviewWindow<MockRuntime>, cmd: &str, from: &Url) -> bool {
    let res = tauri::test::get_ipc_response(
        w,
        InvokeRequest {
            cmd: cmd.into(),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: from.clone(),
            body: InvokeBody::default(),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        },
    );
    match res {
        Err(Value::String(msg)) => is_acl_refusal(&msg),
        Err(_) | Ok(_) => false,
    }
}

/// App commands plus plugin commands (derived from the capability files, plus the core ones).
fn all_commands() -> Vec<String> {
    let mut cmds: BTreeSet<String> = registry().into_iter().collect();
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
    for entry in std::fs::read_dir(dir).unwrap() {
        let cap: Value =
            serde_json::from_str(&std::fs::read_to_string(entry.unwrap().path()).unwrap()).unwrap();
        for p in cap["permissions"].as_array().unwrap() {
            let Some(p) = p.as_str().filter(|p| !p.starts_with("cmds-")) else {
                continue;
            };
            let parts: Vec<_> = p.split(':').collect();
            let (plugin, cmd) = match parts.as_slice() {
                [plugin, cmd] => (*plugin, *cmd),
                ["core", plugin, cmd] => (*plugin, *cmd),
                _ => continue,
            };
            if let Some(cmd) = cmd.strip_prefix("allow-") {
                cmds.insert(format!("plugin:{plugin}|{}", cmd.replace('-', "_")));
            }
        }
    }
    for extra in [
        "plugin:event|listen",
        "plugin:event|emit",
        "plugin:window|close",
        "plugin:webview|create_webview",
        "plugin:app|version",
        "plugin:opener|open_url",
        "plugin:dialog|open",
        "plugin:deep-link|get_current",
        "plugin:path|resolve_directory",
        "plugin:resources|close",
    ] {
        cmds.insert(extra.to_owned());
    }
    cmds.into_iter().collect()
}

#[test]
fn frame_hosts_are_not_local_to_tauri() {
    let registered = PROTOCOL_SCHEMES;
    // Tauri's rule, for Windows, on every OS: no document of ours is local, the app's origin is.
    for scheme in PROTOCOL_SCHEMES {
        let frame = url(&format!(
            "{}frame.html",
            base_url_for(UrlForm::HttpLocalhost, scheme)
        ));
        assert!(
            !tauri_counts_as_local(UrlForm::HttpLocalhost, &frame, &registered),
            "{frame} would be local to Tauri on Windows"
        );
        // The control that makes the pin mean something: the plain `<scheme>.localhost` host is
        // exactly what Tauri counts as local, so the frame host differs from it on purpose.
        let plain = url(&format!("http://{scheme}.localhost/frame.html"));
        assert!(tauri_counts_as_local(
            UrlForm::HttpLocalhost,
            &plain,
            &registered
        ));
    }
    assert!(tauri_counts_as_local(
        UrlForm::HttpLocalhost,
        &app_origin(UrlForm::HttpLocalhost),
        &registered
    ));
    assert!(tauri_counts_as_local(
        UrlForm::Scheme,
        &app_origin(UrlForm::Scheme),
        &registered
    ));

    // The model against the real Tauri of the running platform (WINDOWS-ONLY for the Windows
    // half): same verdict for every URL form, so the model above can be trusted for the other OS.
    let app = app();
    let w = window(&app, "main");
    let mut urls = frame_urls();
    for scheme in PROTOCOL_SCHEMES {
        urls.push(url(&format!("http://{scheme}.localhost/frame.html")));
    }
    urls.extend([
        app_origin(UrlForm::Scheme),
        app_origin(UrlForm::HttpLocalhost),
        url("https://example.com/"),
        url("http://localhost:1/"),
        url("about:blank"),
    ]);
    for u in urls {
        // `app_info` is in the base command group of every window; with the real ACL a local
        // document gets through to dispatch and a remote one is refused.
        let real_local = !refused(&w, "app_info", &u);
        assert_eq!(
            real_local,
            tauri_counts_as_local(UrlForm::current(), &u, &registered),
            "model and Tauri disagree about {u} on this platform"
        );
    }
}

#[test]
fn frame_origins_refuse_every_command() {
    let app = app();
    let commands = all_commands();
    assert!(commands.len() > 100);
    // Every frame URL form, from the window with the widest authority.
    let w = window(&app, "main");
    for u in frame_urls() {
        let windows_form = u.scheme() == "http";
        let local_to_tauri = tauri_counts_as_local(UrlForm::current(), &u, &PROTOCOL_SCHEMES);
        if windows_form {
            // Why the real refusal below holds on Windows too, where this host is one Tauri could
            // have counted as local: it does not (pinned against the real Tauri by
            // `frame_hosts_are_not_local_to_tauri` on a Windows runner).
            assert!(
                !tauri_counts_as_local(UrlForm::HttpLocalhost, &u, &PROTOCOL_SCHEMES),
                "{u} would be local to Tauri on Windows, so every command would be allowed"
            );
        }
        for cmd in &commands {
            let r = refused(&w, cmd, &u);
            // `http://<scheme>.frame.localhost` is refused on every platform; the scheme form is
            // refused wherever Tauri does not count it as local (WINDOWS-ONLY: there it is not
            // even a URL of ours). On macOS/Linux Tauri counts the scheme form as local, so the
            // access control does not refuse it: the one barrier there is that the engine keeps
            // the invoke key out of sub-frames, and the navigation guard keeps these documents out
            // of top level (shell/navigation.rs). That case is pinned by the model test above.
            if windows_form || !local_to_tauri {
                assert!(r, "{cmd} was not refused for {u}");
            }
        }
    }
}

#[test]
fn app_origin_still_allowed_per_window() {
    let app = app();
    let origin = app_origin(UrlForm::current());
    let windows = per_window();
    let all = registry();
    for kind in WindowKind::ALL {
        let w = window(&app, label(kind));
        let granted = &windows[label(kind)];
        for cmd in &all {
            assert_eq!(
                refused(&w, cmd, &origin),
                !granted.contains(cmd),
                "{cmd} from the app origin in window {}",
                label(kind)
            );
        }
    }
}

#[test]
fn every_registered_protocol_has_a_frame_host() {
    // The constants `protocols::register` passes, read from its source.
    let register = include_str!("../protocols/mod.rs");
    let csp = include_str!("../protocols/csp.rs");
    let calls = register.matches("uri_scheme_protocol(").count();
    let mut registered = BTreeSet::new();
    for part in register.split("uri_scheme_protocol(").skip(1) {
        let name = part
            .trim_start()
            .strip_prefix("csp::")
            .and_then(|r| {
                r.split(|c: char| !(c.is_ascii_uppercase() || c == '_'))
                    .next()
            })
            .expect("every protocol is registered with a `csp::<NAME>_SCHEME` constant");
        let decl = format!("pub const {name}: &str = \"");
        let value = csp
            .split(&decl)
            .nth(1)
            .and_then(|r| r.split('"').next())
            .unwrap_or_else(|| panic!("{name} is not declared in csp.rs"));
        registered.insert(value.to_owned());
    }
    assert_eq!(registered.len(), calls, "a scheme is registered twice");
    let classified: BTreeSet<_> = PROTOCOL_SCHEMES.iter().map(|s| (*s).to_owned()).collect();
    assert_eq!(
        registered, classified,
        "csp::PROTOCOL_SCHEMES must list exactly the registered schemes"
    );
    for scheme in PROTOCOL_SCHEMES {
        let base = base_url_for(UrlForm::HttpLocalhost, scheme);
        assert_eq!(base, format!("http://{scheme}.frame.localhost/"));
        assert!(!tauri_counts_as_local(
            UrlForm::HttpLocalhost,
            &url(&base),
            &PROTOCOL_SCHEMES
        ));
    }
}

/// wry's side of the pin (condition 2): the frame host still starts with the prefix wry routes,
/// the handlers answer on it, and none of them compares the host.
#[test]
fn frame_hosts_still_route_to_our_handlers() {
    use crate::protocols::{card, media, plugin};
    for scheme in PROTOCOL_SCHEMES {
        let base = base_url_for(UrlForm::HttpLocalhost, scheme);
        assert!(wry_routes(&base, scheme), "{base}");
        for other in PROTOCOL_SCHEMES.into_iter().filter(|o| *o != scheme) {
            assert!(
                !wry_routes(&base, other),
                "{base} would also route to {other}"
            );
        }
    }
    let seen = |scheme: &str, path: &str| {
        as_handler_sees(
            &format!("{}{path}", base_url_for(UrlForm::HttpLocalhost, scheme)),
            scheme,
        )
    };
    let get = |uri: String| {
        tauri::http::Request::builder()
            .uri(uri)
            .body(Vec::new())
            .unwrap()
    };
    // The handler sees host `frame.localhost` (after wry's revert) and answers.
    let uri = seen(CARD_SCHEME, "frame.html");
    assert!(uri.starts_with("athena-card://frame.localhost/"), "{uri}");
    let res = card::serve_on(UrlForm::HttpLocalhost, &get(uri), |_| {
        Some(card::Asset {
            bytes: b"<!doctype html>".to_vec(),
            mime: "text/html".into(),
        })
    });
    assert_eq!(res.status(), 200);

    let uri = seen(PLUGIN_SCHEME, "demo.plugin/__frame.html");
    let res = plugin::serve_on(UrlForm::HttpLocalhost, &get(uri), |_| {
        let manifest = crate::protocols::plugin_manifest::parse_manifest(
            br#"{"id":"demo.plugin","name":"P","version":"1.0.0","apiVersion":1,"entry":"main.js"}"#,
        )
        .unwrap();
        Some(plugin::PluginFiles {
            manifest,
            read: Box::new(|_| None),
        })
    });
    assert_eq!(res.status(), 200);

    let dir = crate::profile::store::tests::TempDir::new("frame-host-media");
    std::fs::write(dir.path().join("a.png"), b"\x89PNG\r\n\x1a\nrest").unwrap();
    let uri = seen(MEDIA_SCHEME, "a.png");
    let root = dir.path().to_path_buf();
    let res = media::serve_on(UrlForm::HttpLocalhost, &get(uri), |n| Some(root.join(n)));
    assert_eq!(res.status(), 200);
}

/// Only Tauri's own refusal text counts as a refusal (SEC-S01a r1). The cases are the strings of
/// `resolve_access_message` and of the release-build refusal; the others are what a command that
/// got past the access control can answer.
#[test]
fn only_tauris_refusal_text_counts_as_a_refusal() {
    for refusal in [
        "app_info not allowed on window \"main\", webview \"main\", URL: http://x.frame.localhost/\n\nallowed on: [windows: \"main\", URL: local]",
        "plugin:event|emit not allowed on origin [http://x.frame.localhost/]. Please create a capability",
        "plugin:app|version not allowed. Command not found",
        "plugin:nope|x not allowed. Plugin not found",
        "Command plugin:app|version not allowed by ACL",
    ] {
        assert!(is_acl_refusal(refusal), "{refusal}");
    }
    for passed in [
        "Command app_info not found",
        "invalid args `event` for command `emit`: missing required key event",
        "unknown window",
        "resource id 1 is invalid",
        "",
    ] {
        assert!(!is_acl_refusal(passed), "{passed}");
    }
}

/// The positive control for the core plugin commands: the app's own origin, in the window that
/// holds the permission, gets `plugin:app|version` through the access control, so `refused` does
/// not answer "refused" for everything. The frame origins are refused for the same command.
#[test]
fn a_core_plugin_command_passes_from_the_app_origin_and_not_from_a_frame() {
    let app = app();
    let w = window(&app, "main");
    let cmd = "plugin:app|version";
    assert!(!refused(&w, cmd, &app_origin(UrlForm::current())));
    for scheme in PROTOCOL_SCHEMES {
        let frame = url(&format!(
            "{}frame.html",
            base_url_for(UrlForm::HttpLocalhost, scheme)
        ));
        assert!(refused(&w, cmd, &frame), "{frame}");
    }
}

/// Reads `rel` from the vendored source of the locked `name` crate.
fn vendored(name: &str, rel: &str) -> String {
    let version = locked_version(name);
    let home = std::env::var_os("CARGO_HOME")
        .map(std::path::PathBuf::from)
        .or_else(|| {
            std::env::var_os("HOME")
                .or_else(|| std::env::var_os("USERPROFILE"))
                .map(|h| std::path::PathBuf::from(h).join(".cargo"))
        })
        .expect("no cargo home");
    let registry = home.join("registry").join("src");
    for entry in std::fs::read_dir(&registry).unwrap().flatten() {
        let file = entry.path().join(format!("{name}-{version}")).join(rel);
        if file.is_file() {
            return std::fs::read_to_string(file).unwrap();
        }
    }
    panic!(
        "{name}-{version}/{rel} not found under {}",
        registry.display()
    );
}

/// The version `Cargo.lock` pins for the crate `name`.
fn locked_version(name: &str) -> String {
    let lock = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../Cargo.lock");
    let text = std::fs::read_to_string(lock).unwrap();
    let mut lines = text.lines();
    while let Some(line) = lines.next() {
        if line == format!("name = \"{name}\"") {
            let version = lines.next().unwrap_or_default();
            return version
                .strip_prefix("version = \"")
                .and_then(|v| v.strip_suffix('"'))
                .unwrap_or_default()
                .to_owned();
        }
    }
    panic!("{name} is not in Cargo.lock");
}

/// The source with all whitespace removed, so formatting changes do not matter.
fn squash(source: &str) -> String {
    let squashed: String = source.chars().filter(|c| !c.is_whitespace()).collect();
    // A trailing comma before a closing bracket is formatting too.
    squashed.replace(",)", ")")
}

/// The two models above are copies of private rules; this pins the versions they were read from.
#[test]
fn the_pinned_networking_stack_is_the_one_the_models_were_read_from() {
    for (name, version) in [
        ("tauri", "2.12.7"),
        ("wry", "0.57.3"),
        ("tauri-runtime-wry", "2.12.5"),
    ] {
        assert_eq!(
            locked_version(name),
            version,
            "re-read is_local_url and custom_protocol_workaround before changing this"
        );
    }
}

/// The models (`tauri_counts_as_local`, `wry_routes`, `as_handler_sees`) and the refusal
/// classifier are copies of rules in the vendored source: this fails when the source no longer
/// contains the lines they were written from, whatever the version string says.
#[test]
fn the_models_match_the_vendored_sources() {
    let wry = squash(&vendored("wry", "src/custom_protocol_workaround.rs"));
    for line in [
        // is_work_around_uri: the prefix `{http|https}://{protocol}.`
        ".strip_prefix(http_or_https).and_then(|rest|rest.strip_prefix(\"://\")).and_then(|rest|rest.strip_prefix(protocol)).and_then(|rest|rest.strip_prefix(\".\")).is_some()",
        "format!(\"{http_or_https}://{protocol}.\")",
        // revert_uri_work_around: the handler sees `{protocol}://`
        "uri.replace(&work_around_uri_prefix(http_or_https,protocol),&original_uri_prefix(protocol))",
        "format!(\"{protocol}://\")",
    ] {
        assert!(wry.contains(&squash(line)), "wry no longer has: {line}");
    }
    // WebView2 routes by that prefix and nothing else of the host.
    let webview2 = squash(&vendored("wry", "src/webview2/mod.rs"));
    assert!(webview2.contains(&squash(
        "let filter = HSTRING::from(format!(\"{work_around_uri}*\"));"
    )));

    let tauri = squash(&vendored("tauri", "src/webview/mod.rs"));
    for line in [
        // is_local_url, Windows and Android branch
        "let scheme = scheme == self.manager().tauri_protocol_url(uses_https).scheme();",
        ".and_then(|d| d.strip_suffix(\".localhost\"))",
        ".map(|protocol| protocols.contains_key(protocol))",
        "scheme && protocol",
        // the other platforms: any URL of a registered scheme
        "let local = protocols.contains_key(scheme);",
        // the refusals `is_acl_refusal` classifies
        "not allowed by ACL",
    ] {
        assert!(tauri.contains(&squash(line)), "tauri no longer has: {line}");
    }
    let authority = vendored("tauri", "src/ipc/authority.rs");
    for text in [
        "not allowed on window",
        "not allowed on origin",
        "not allowed. {permission_error_detail}",
    ] {
        assert!(authority.contains(text), "tauri no longer words: {text}");
    }
}
