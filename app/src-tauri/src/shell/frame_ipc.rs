//! Frames and the command ACL (SEC-S01a). Tauri gives a URL the hosting window's command
//! authority when it counts the URL as local to the app. These tests pin, from both sides, why the
//! documents of our custom protocols (card, plugin, media) are expected to get no authority on
//! Windows. With the top-frame-only command bootstrap (`shell/ipc_bootstrap.rs`) frames are
//! expected to face two barriers on every OS (see "Proof status" below for what is proven):
//!
//! * Tauri's side: the Windows origins of our protocols are not local (`is_local_url`, modelled in
//!   [`tauri_counts_as_local`] and checked against the real `Webview::on_message` of the running
//!   platform, so the model is re-validated on every OS CI runs).
//! * wry's side: it still routes those origins to our handlers (prefix rule, modelled in
//!   [`wry_routes`], plus one request per handler as the handler sees it).
//!
//! The URL classification is a pure function of the platform, so the Windows behaviour is tested on
//! every OS. What only the Windows CI job can assert is marked "WINDOWS-ONLY" below.
//!
//! Proof status (SEC-S01b2; the one statement of it, the other places point here). The tests in
//! this file check models against the vendored sources, not a webview. In a real webview only
//! `shell/webview_proof.rs` proves anything, and on Windows only once its tests pass on a Windows
//! runner. Then it proves exactly this:
//!
//! * The bootstrap barrier: with the real shell only a window's top-level document gets
//!   `postMessage` and reaches a command (`with_the_shell_only_the_top_frame_calls_commands`).
//! * Card and plugin frames, as the app embeds them, do not reach a command, and why is asserted
//!   per frame (`default_bootstrap_frames_on_our_protocols_are_refused`). On Windows their CSP
//!   (`connect-src 'none'`) blocks the IPC request before Tauri sees it, so these two frames do
//!   not test the host barrier.
//! * The host/ACL barrier (the frame host counted as remote, then refused by Tauri's access
//!   control) is proven only by that test's host-only frame, a page on the card frame host with
//!   no sandbox and no CSP, whose call Tauri must refuse. Nothing else proves it.

use std::collections::BTreeSet;

use serde_json::Value;
use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponseBody};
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
pub(crate) fn app_origin(form: UrlForm) -> Url {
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
                "script-sandbox.html",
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

pub(crate) fn window(app: &App<MockRuntime>, label: &str) -> WebviewWindow<MockRuntime> {
    WebviewWindowBuilder::new(app, label, Default::default())
        .build()
        .unwrap()
}

/// Whether `msg` is one of Tauri's own access-control refusals of `cmd`, and nothing else. The
/// texts are tauri-2.12.7's, pinned in its source by `the_models_match_the_vendored_sources`:
/// * debug builds (`ipc/authority.rs` `resolve_access_message`) start with the command as Tauri
///   prints it (an app command as is, a plugin command `<plugin>.<command>`), followed by
///   " not allowed on window \"", " not allowed on origin [", " not allowed. " or
///   " explicitly denied on origin ";
/// * release builds (`webview/mod.rs`) answer exactly "Command <cmd> not allowed by ACL".
///
/// Any other error, such as "Command x not found", an argument error of a real handler, a
/// handler's own message that happens to say "not allowed", or a refusal of another command, is
/// NOT a refusal of `cmd`.
pub(super) fn is_acl_refusal(cmd: &str, msg: &str) -> bool {
    if msg == format!("Command {cmd} not allowed by ACL") {
        return true;
    }
    let name = match cmd
        .strip_prefix("plugin:")
        .and_then(|rest| rest.split_once('|'))
    {
        Some((plugin, command)) => format!("{plugin}.{command}"),
        None => cmd.to_owned(),
    };
    msg.strip_prefix(name.as_str()).is_some_and(|rest| {
        [
            " not allowed on window \"",
            " not allowed on origin [",
            " not allowed. ",
            " explicitly denied on origin ",
        ]
        .iter()
        .any(|tail| rest.starts_with(tail))
    })
}

/// What Tauri answers when `cmd` is called from a document at `from` in `w`.
pub(crate) fn call(
    w: &WebviewWindow<MockRuntime>,
    cmd: &str,
    from: &Url,
) -> Result<InvokeResponseBody, Value> {
    tauri::test::get_ipc_response(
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
    )
}

/// The error of `plugin:opener|open_url` for a `link` that must not open (STUDY-WIRE B).
pub(crate) fn open_url_error(w: &WebviewWindow<MockRuntime>, link: &str, from: &Url) -> String {
    let request = InvokeRequest {
        cmd: "plugin:opener|open_url".into(),
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: from.clone(),
        body: InvokeBody::Json(serde_json::json!({ "url": link })),
        headers: Default::default(),
        invoke_key: INVOKE_KEY.to_string(),
    };
    match tauri::test::get_ipc_response(w, request) {
        Err(Value::String(msg)) => msg,
        other => panic!("{link}: {other:?}"),
    }
}

/// Whether Tauri's access control refused `cmd` called from a document at `from`. The test app has
/// no invoke handler for app commands, so one that passes the check ends in "not found"; core
/// plugin commands have real handlers, so one that passes may fail on its arguments instead.
pub(crate) fn refused(w: &WebviewWindow<MockRuntime>, cmd: &str, from: &Url) -> bool {
    match call(w, cmd, from) {
        Err(Value::String(msg)) => is_acl_refusal(cmd, &msg),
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
            // access control does not refuse it: there the engine keeps Tauri's scripts out of
            // sub-frames and the command bootstrap runs only at top level (shell/ipc_bootstrap.rs),
            // and the navigation guard keeps these documents out of top level
            // (shell/navigation.rs). That case is pinned by the model test above.
            if windows_form || !local_to_tauri {
                assert!(r, "{cmd} was not refused for {u}");
            }
        }
    }
}

/// G16: the windows with a card preview may open web pages, their card frames may not. The access
/// control refuses a frame's own call there as in main (the same limits as in the test above).
#[test]
fn frame_origins_open_no_link_in_any_window() {
    let app = app();
    for kind in WindowKind::ALL {
        let w = window(&app, label(kind));
        for u in frame_urls() {
            if u.scheme() == "http"
                || !tauri_counts_as_local(UrlForm::current(), &u, &PROTOCOL_SCHEMES)
            {
                assert!(
                    refused(&w, "plugin:opener|open_url", &u),
                    "{u} in {}",
                    label(kind)
                );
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
    assert!(uri.starts_with("jade-card://frame.localhost/"), "{uri}");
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

/// Only Tauri's own refusal of that very command counts as a refusal (SEC-S01a r1, made exact in
/// r2). The refusals are the texts `resolve_access_message` (debug builds; plugin commands named
/// `<plugin>.<command>`) and the release build produce; the others are what a command that got
/// past the access control can answer, or a refusal of a different command.
#[test]
fn only_tauris_refusal_text_counts_as_a_refusal() {
    let mut wrong = Vec::new();
    for (cmd, refusal) in [
        (
            "app_info",
            "app_info not allowed on window \"main\", webview \"main\", URL: http://x.frame.localhost/\n\nallowed on: [windows: \"main\", URL: local]\n\nreferenced by: capability: main, permission: cmds-base",
        ),
        (
            "plugin:event|emit",
            "event.emit not allowed on origin [remote: http://x.frame.localhost/]. Please create a capability that has this origin on the context field.\n\nFound matches for: - context: [local], referenced by: capability: main, permission: core:event:default\n\nPermissions associated with this command: core:event:allow-emit, core:event:default",
        ),
        (
            "plugin:app|version",
            "app.version not allowed. Command not found",
        ),
        ("plugin:nope|x", "nope.x not allowed. Plugin not found"),
        (
            "app_info",
            "app_info explicitly denied on origin remote: http://x.frame.localhost/\n\nreferenced by: capability: c, permission: p",
        ),
        (
            "plugin:app|version",
            "Command plugin:app|version not allowed by ACL",
        ),
        ("app_info", "Command app_info not allowed by ACL"),
    ] {
        if !is_acl_refusal(cmd, refusal) {
            wrong.push(format!("missed refusal of {cmd}: {refusal:?}"));
        }
    }
    for (cmd, passed) in [
        ("app_info", "Command app_info not found"),
        (
            "plugin:event|emit",
            "invalid args `event` for command `emit`: missing required key event",
        ),
        ("plugin:window|close", "unknown window"),
        ("plugin:resources|close", "resource id 1 is invalid"),
        ("app_info", ""),
        // A handler's own error that merely says "not allowed" got past the access control.
        (
            "plugin:fs|read_file",
            "forbidden path: /x, path not allowed on the configured scope",
        ),
        ("export_csv", "the operation is not allowed. Try again"),
        ("app_info", "app_info: not allowed"),
        ("app_info", "app_info not allowed"),
        ("app_info", "Command app_info not allowed by ACL."),
        // Tauri's words, but about another command.
        (
            "app_info",
            "windows_open not allowed on window \"main\", webview \"main\", URL: local",
        ),
        ("app_info", "Command windows_open not allowed by ACL"),
        (
            "plugin:app|version",
            "app.name not allowed. Command not found",
        ),
        // The raw command name is not how the debug build names a plugin command.
        (
            "plugin:app|version",
            "plugin:app|version not allowed. Command not found",
        ),
    ] {
        if is_acl_refusal(cmd, passed) {
            wrong.push(format!("not a refusal of {cmd}: {passed:?}"));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// The positive control for the core plugin commands: the app's own origin, in the window that
/// holds the permission, gets `plugin:app|version` through the access control and its real handler
/// answers, so `refused` does not answer "refused" for everything. The frame origins are refused
/// for the same command.
#[test]
fn a_core_plugin_command_passes_from_the_app_origin_and_not_from_a_frame() {
    let app = app();
    let w = window(&app, "main");
    let cmd = "plugin:app|version";
    let origin = app_origin(UrlForm::current());
    assert!(!refused(&w, cmd, &origin));
    let answer = call(&w, cmd, &origin).map(|body| body.deserialize::<String>().unwrap());
    assert_eq!(
        answer,
        Ok(app.package_info().version.to_string()),
        "the handler itself answered"
    );
    // A core plugin command whose real handler fails on the missing arguments: an error from past
    // the access control, which `refused` must not count as a refusal.
    let emit = "plugin:event|emit";
    let Err(Value::String(err)) = call(&w, emit, &origin) else {
        panic!("{emit} without arguments should fail in its handler");
    };
    assert!(!refused(&w, emit, &origin), "{err}");
    for scheme in PROTOCOL_SCHEMES {
        let frame = url(&format!(
            "{}frame.html",
            base_url_for(UrlForm::HttpLocalhost, scheme)
        ));
        assert!(refused(&w, cmd, &frame), "{frame}");
        assert!(refused(&w, emit, &frame), "{frame}");
    }
}

/// SYNC-ON-CLOSE-P, through the real ACL: the main window's own page may destroy its window (the
/// close sync ends that way), no secondary window may, and a card or plugin frame inside main may
/// not either.
#[test]
fn main_may_destroy_its_window_and_no_other_window_may() {
    let app = app();
    let cmd = "plugin:window|destroy";
    let origin = app_origin(UrlForm::current());
    for kind in WindowKind::ALL {
        if kind == WindowKind::Main {
            continue;
        }
        let w = window(&app, label(kind));
        assert!(refused(&w, cmd, &origin), "{} may destroy", label(kind));
    }
    let main = window(&app, label(WindowKind::Main));
    for scheme in PROTOCOL_SCHEMES {
        let frame = url(&format!(
            "{}frame.html",
            base_url_for(UrlForm::HttpLocalhost, scheme)
        ));
        assert!(refused(&main, cmd, &frame), "{frame} may destroy main");
    }
    // Last: when the ACL lets it through, the mock window is really destroyed.
    assert!(!refused(&main, cmd, &origin), "main may not destroy itself");
}

/// Reads `rel` from the vendored source of the locked `name` crate.
pub(crate) fn vendored(name: &str, rel: &str) -> String {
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

/// The version requirement `app/src-tauri/Cargo.toml` gives `name` in `section`, as written
/// (`name = "x"` or `name = { version = "x", .. }`).
fn manifest_requirement(section: &str, name: &str) -> Option<String> {
    let manifest = include_str!("../../Cargo.toml");
    let mut in_section = false;
    for line in manifest.lines().map(str::trim) {
        if line.starts_with('[') {
            in_section = line == section;
            continue;
        }
        let Some(rest) = line
            .strip_prefix(name)
            .map(str::trim_start)
            .and_then(|r| r.strip_prefix('='))
        else {
            continue;
        };
        if !in_section {
            continue;
        }
        let rest = rest.trim();
        let quoted = match rest.strip_prefix('{') {
            Some(table) => table
                .split("version")
                .nth(1)?
                .trim_start()
                .strip_prefix('=')?,
            None => rest,
        };
        return quoted
            .trim_start()
            .strip_prefix('"')?
            .split('"')
            .next()
            .map(str::to_owned);
    }
    None
}

/// A dependency update cannot move the networking stack the models were read from: the manifest
/// asks for exactly the locked versions, so `cargo update` cannot change them without an edit to
/// the manifest (and to the lockfile pin above).
#[test]
fn the_manifest_pins_the_networking_stack_exactly() {
    for (section, name) in [
        ("[dependencies]", "tauri"),
        ("[dependencies]", "wry"),
        ("[dependencies]", "tauri-runtime-wry"),
        ("[dev-dependencies]", "tauri"),
    ] {
        let wanted = format!("={}", locked_version(name));
        assert_eq!(
            manifest_requirement(section, name).as_deref(),
            Some(wanted.as_str()),
            "{section} {name}: re-read is_local_url and custom_protocol_workaround before changing this"
        );
    }
    // The reader itself: a known exact pin and a known missing entry.
    assert_eq!(
        manifest_requirement("[dependencies]", "tauri-plugin-deep-link").as_deref(),
        Some("=2.6.3")
    );
    assert_eq!(manifest_requirement("[dev-dependencies]", "wry"), None);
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
        // How a refusal names the command: an app command as is, a plugin one `<plugin>.<cmd>`.
        "format!(\"{key}.{command_name}\")",
        // The four refusals `is_acl_refusal` accepts, each starting with that name.
        "\"{command_pretty_name} explicitly denied on origin {origin}",
        "\"{command_pretty_name} not allowed on window \\\"{window}\\\", webview \\\"{webview}\\\", URL: {}",
        "\"{command_pretty_name} not allowed on origin [{origin}]. Please create a capability",
        "format!(\"{command_pretty_name} not allowed. {permission_error_detail}\")",
    ] {
        assert!(authority.contains(text), "tauri no longer words: {text}");
    }
    // The release build's refusal names the raw command.
    assert!(tauri.contains(&squash(
        ".reject(format!(\"Command {} not allowed by ACL\", request.cmd));"
    )));
}
