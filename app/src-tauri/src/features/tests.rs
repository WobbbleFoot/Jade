//! V1-HIDE-a tests (a)-(d) and (f). (e) is in `shell/capability_lock.rs`, (g) in `shell/menu.rs`.

use serde_json::{Value, json};
use tauri::ipc::{Invoke, InvokeResponseBody};
use tauri::test::{MockRuntime, mock_builder};
use tauri::{App, Manager, Url};

use super::*;
use crate::protocols::csp::{CARD_SCHEME, PLUGIN_SCHEME, PROTOCOL_SCHEMES, UrlForm};
use crate::shell::capability_lock::tests::registry;
use crate::shell::frame_ipc::{app_origin, call, refused, window};

// (a) The flag file.

#[test]
fn a_v1_ships_with_sync_plugins_help_and_shortcuts_off() {
    assert_eq!(shipped(), Features::ALL_OFF);
    assert!(!shipped().help && !shipped().shortcuts);
    assert_eq!(
        Features::parse(r#"{"sync": true, "plugins": false, "help": false, "shortcuts": true}"#),
        Features {
            sync: true,
            plugins: false,
            help: false,
            shortcuts: true
        }
    );
}

/// A broken or unexpected flag file never turns a feature on: it ships everything off.
#[test]
fn a_a_bad_flag_file_switches_everything_off() {
    for bad in [
        "",
        "not json",
        r#"{"sync": true}"#,
        // The two-flag file of before A-V1-GAPS no longer parses.
        r#"{"sync": true, "plugins": true}"#,
        r#"{"sync": true, "plugins": true, "help": true, "shortcuts": true, "extra": true}"#,
        r#"{"sync": "yes", "plugins": true, "help": true, "shortcuts": true}"#,
        r#"[true, true]"#,
    ] {
        assert_eq!(Features::parse(bad), Features::ALL_OFF, "{bad:?}");
    }
}

// (b) Which commands each feature owns.

#[test]
fn b_every_sync_and_plugin_command_belongs_to_its_feature_and_nothing_else_does() {
    let mut sync = Vec::new();
    let mut plugins = Vec::new();
    for cmd in registry() {
        match Feature::of_command(&cmd) {
            Some(Feature::Sync) => sync.push(cmd),
            Some(Feature::Plugins) => plugins.push(cmd),
            Some(Feature::Help | Feature::Shortcuts) => {
                panic!("{cmd}: help and shortcuts are menu items, not commands")
            }
            None => assert!(
                !cmd.contains("sync") && !cmd.starts_with("plugins"),
                "{cmd} is not gated"
            ),
        }
    }
    assert_eq!(
        sync,
        [
            "sync_collection",
            "sync_full",
            "sync_full_sync_summary",
            "sync_login",
            "sync_logout",
            "sync_media",
            "sync_register",
            "sync_status",
            "sync_whoami",
            "windows_close_sync_background",
        ]
    );
    assert_eq!(
        plugins,
        [
            "plugins_approve",
            "plugins_inspect",
            "plugins_install",
            "plugins_list",
            "plugins_set_enabled",
            "plugins_uninstall",
        ]
    );
    assert_eq!(
        Features::ALL_OFF.off_for("sync_status"),
        Some(Feature::Sync)
    );
    assert_eq!(
        Features::ALL_OFF.off_for("plugins_list"),
        Some(Feature::Plugins)
    );
    assert_eq!(Features::ALL_OFF.off_for("decks_tree"), None);
    assert_eq!(Features::ALL_ON.off_for("sync_status"), None);
    assert_eq!(
        Features {
            sync: true,
            ..Features::ALL_OFF
        }
        .off_for("plugins_list"),
        Some(Feature::Plugins)
    );
}

// (c) The invoke guard.

/// An app whose handler answers every command it is handed with "ran", behind the guard, with
/// every feature's grants added so Tauri's access control lets the call through to the guard.
fn guarded_app(features: Features) -> App<MockRuntime> {
    let handler = |invoke: Invoke<MockRuntime>| {
        invoke.resolver.resolve("ran");
        true
    };
    let app = mock_builder()
        .invoke_handler(guard(features, handler))
        .build(crate::app_context())
        .unwrap();
    for grant in Features::ALL_ON.runtime_grants() {
        app.add_capability(grant.capability()).unwrap();
    }
    app
}

fn ran(res: &Result<InvokeResponseBody, Value>) -> bool {
    matches!(res, Ok(InvokeResponseBody::Json(body)) if body == "\"ran\"")
}

#[test]
fn c_the_guard_refuses_a_switched_off_feature_with_not_implemented() {
    let app = guarded_app(Features::ALL_OFF);
    let main = window(&app, "main");
    let origin = app_origin(UrlForm::current());
    for (cmd, feature) in [
        ("sync_status", "sync"),
        ("sync_whoami", "sync"),
        ("windows_close_sync_background", "sync"),
        ("plugins_list", "plugins"),
        ("plugins_install", "plugins"),
    ] {
        let err = call(&main, cmd, &origin).expect_err(cmd);
        assert_eq!(err["kind"], "NotImplemented", "{cmd}: {err}");
        assert_eq!(
            err["message"],
            format!("{feature} is not in this build"),
            "{cmd}"
        );
        assert_eq!(err["details"], json!({ "feature": feature }), "{cmd}");
    }
    // Everything else reaches the handler.
    assert!(ran(&call(&main, "app_info", &origin)));
    assert!(ran(&call(&main, "decks_tree", &origin)));
}

#[test]
fn c_the_guard_lets_a_switched_on_feature_through() {
    let app = guarded_app(Features::ALL_ON);
    let main = window(&app, "main");
    let origin = app_origin(UrlForm::current());
    for cmd in [
        "sync_status",
        "windows_close_sync_background",
        "plugins_list",
    ] {
        assert!(ran(&call(&main, cmd, &origin)), "{cmd}");
    }
    let half = guarded_app(Features {
        sync: true,
        ..Features::ALL_OFF
    });
    let main = window(&half, "main");
    assert!(ran(&call(&main, "sync_status", &origin)));
    assert_eq!(
        call(&main, "plugins_list", &origin).unwrap_err()["kind"],
        "NotImplemented"
    );
}

/// `run()` installs the guard over the real handler, with the shipped features.
#[test]
fn c_run_installs_the_guard_with_the_shipped_features() {
    let lib = include_str!("../lib.rs");
    assert!(
        lib.contains(
            ".invoke_handler(features::guard(features::shipped(), builder.invoke_handler()))"
        ),
        "run() must wrap the invoke handler in the feature guard"
    );
    // No second install that would replace the guarded handler.
    let installs = lib
        .lines()
        .filter(|l| l.trim_start().starts_with(".invoke_handler("))
        .count();
    assert_eq!(installs, 1);
}

// (d) The runtime grants resolve against the app's own permission sets.

#[test]
fn d_runtime_grants_reach_exactly_their_windows() {
    let app = mock_builder().build(crate::app_context()).unwrap();
    let origin = app_origin(UrlForm::current());
    let main = window(&app, "main");
    let settings = window(&app, "settings");
    let stats = window(&app, "stats");
    // Before: no window holds a sync or plugin command (the static capabilities drop them).
    for cmd in [
        "sync_status",
        "plugins_list",
        "windows_close_sync_background",
    ] {
        assert!(refused(&main, cmd, &origin), "main {cmd} before the grants");
        assert!(refused(&settings, cmd, &origin), "settings {cmd}");
    }
    for grant in Features::ALL_ON.runtime_grants() {
        app.add_capability(grant.capability()).unwrap();
    }
    for cmd in [
        "sync_status",
        "sync_full",
        "plugins_list",
        "plugins_install",
    ] {
        assert!(!refused(&main, cmd, &origin), "main {cmd}");
        assert!(!refused(&settings, cmd, &origin), "settings {cmd}");
        assert!(refused(&stats, cmd, &origin), "stats {cmd}");
    }
    assert!(!refused(&main, "windows_close_sync_background", &origin));
    assert!(refused(&settings, "windows_close_sync_background", &origin));
    // The grants are per feature.
    assert_eq!(Features::ALL_OFF.runtime_grants(), []);
    let sync_only = Features {
        sync: true,
        ..Features::ALL_OFF
    }
    .runtime_grants();
    assert!(
        sync_only
            .iter()
            .all(|g| g.permissions.iter().all(|p| p.starts_with("cmds-sync")))
    );
    assert_eq!(sync_only.len(), 2);
}

// (f) The plugin protocol.

/// The plain host of `scheme` in this platform's URL form, which Tauri counts as local exactly
/// when `scheme` is a registered protocol (see `shell/frame_ipc.rs`).
fn plain(scheme: &str) -> Url {
    let s = match UrlForm::current() {
        UrlForm::Scheme => format!("{scheme}://localhost/frame.html"),
        UrlForm::HttpLocalhost => format!("http://{scheme}.localhost/frame.html"),
    };
    s.parse().unwrap()
}

#[test]
fn f_the_shell_registers_the_plugin_protocol_only_when_plugins_are_on() {
    assert_eq!(Features::ALL_ON.schemes(), PROTOCOL_SCHEMES);
    assert!(!Features::ALL_OFF.schemes().contains(&PLUGIN_SCHEME));
    assert_eq!(
        Features::ALL_OFF.schemes().len(),
        PROTOCOL_SCHEMES.len() - 1
    );

    let shell = crate::shell_builder(mock_builder())
        .build(crate::app_context::<MockRuntime>())
        .unwrap();
    let w = window(&shell, "main");
    // The control: the card protocol is registered, so its plain host is local.
    assert!(!refused(&w, "app_info", &plain(CARD_SCHEME)));
    // v1: no plugin protocol.
    assert!(refused(&w, "app_info", &plain(PLUGIN_SCHEME)));

    let on = crate::protocols::register_only(mock_builder(), &Features::ALL_ON.schemes())
        .build(crate::app_context::<MockRuntime>())
        .unwrap();
    let w = window(&on, "main");
    assert!(!refused(&w, "app_info", &plain(PLUGIN_SCHEME)));
}
