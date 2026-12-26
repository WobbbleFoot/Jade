//! The window manager (DESIGN_SYSTEM §4, §6): one singleton window per [`WindowKind`] with
//! open-or-focus semantics. Size and position persist per window label through the window-state
//! plugin, which restores every window when it becomes ready and saves on move/resize/close.
//!
//! Chrome per platform: macOS overlay title bar with inset traffic lights and the sidebar
//! material; Windows 11 Mica; Linux opaque native decorations.

use std::collections::HashMap;
use std::sync::Mutex;

use tauri::{AppHandle, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_specta::Event;

use super::actions::catalogue;
use crate::commands::windows::{WindowKind, WindowTarget};
use crate::events::{MenuAction, WindowTargetChangedEvent};

/// Fixed geometry of a window kind (logical pixels).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct WindowSpec {
    pub width: f64,
    pub height: f64,
    pub min_width: f64,
    pub min_height: f64,
}

/// The label of a window: its identity for open-or-focus, capabilities and saved state.
pub const fn label(kind: WindowKind) -> &'static str {
    match kind {
        WindowKind::Main => "main",
        WindowKind::Add => "add",
        WindowKind::Browse => "browse",
        WindowKind::NoteTypes => "note-types",
        WindowKind::Settings => "settings",
        WindowKind::CardInfo => "card-info",
        WindowKind::DeckOptions => "deck-options",
        WindowKind::Stats => "stats",
        WindowKind::About => "about",
    }
}

/// The geometry of a window kind. `Main` must match `tauri.conf.json` (tested).
pub const fn spec(kind: WindowKind) -> WindowSpec {
    let (width, height, min_width, min_height) = match kind {
        WindowKind::Main => (1200.0, 800.0, 900.0, 600.0),
        WindowKind::Add => (720.0, 640.0, 520.0, 420.0),
        WindowKind::Browse => (1100.0, 720.0, 760.0, 480.0),
        WindowKind::NoteTypes => (820.0, 600.0, 640.0, 420.0),
        WindowKind::Settings => (680.0, 560.0, 560.0, 420.0),
        WindowKind::CardInfo => (560.0, 640.0, 420.0, 400.0),
        WindowKind::DeckOptions => (760.0, 680.0, 600.0, 480.0),
        WindowKind::Stats => (960.0, 720.0, 640.0, 480.0),
        WindowKind::About => (480.0, 640.0, 400.0, 480.0),
    };
    WindowSpec {
        width,
        height,
        min_width,
        min_height,
    }
}

/// The page a window loads. The frontend reads `?window=` to pick its root view.
pub fn url(kind: WindowKind) -> String {
    match kind {
        WindowKind::Main => "index.html".to_owned(),
        other => format!("index.html?window={}", label(other)),
    }
}

/// The window a menu action opens, if it is a pure "open window" action.
pub const fn window_for_action(action: MenuAction) -> Option<WindowKind> {
    match action {
        MenuAction::OpenMain => Some(WindowKind::Main),
        MenuAction::OpenAdd => Some(WindowKind::Add),
        MenuAction::OpenBrowseWindow => Some(WindowKind::Browse),
        MenuAction::OpenNoteTypes => Some(WindowKind::NoteTypes),
        MenuAction::OpenSettings => Some(WindowKind::Settings),
        MenuAction::About => Some(WindowKind::About),
        // A-Q24: Statistics opens in the main window only (the bus routes it there).
        // Card Info and Deck Options need a card/deck chosen by the focused screen.
        _ => None,
    }
}

/// The window the macOS Dock icon (`RunEvent::Reopen`) opens: main, only when no window is
/// visible (the macOS convention; a hidden background close sync counts as not visible).
#[cfg(any(target_os = "macos", test))]
pub const fn reopen_target(has_visible_windows: bool) -> Option<WindowKind> {
    if has_visible_windows {
        None
    } else {
        Some(WindowKind::Main)
    }
}

/// Runs `f` on the event-loop thread and returns its result: at once when called there, else once
/// the loop gets to it, the calling thread waiting. Window changes that must be ordered with
/// `Reopen`, menu events and the close-sync watchdog go through here. Never call it from a thread
/// the event loop itself waits on.
pub(crate) fn on_loop<R: Runtime, T: Send + 'static>(
    app: &AppHandle<R>,
    f: impl FnOnce(&AppHandle<R>) -> T + Send + 'static,
) -> tauri::Result<T> {
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let _ = tx.send(f(&handle));
    })?;
    // A loop that ends before running the task drops it, and the sender with it: no endless wait.
    rx.recv().map_err(|_| tauri::Error::FailedToReceiveMessage)
}

/// What each window was last opened for (OPTIONS-WINDOW b): the deck named by whoever opened it, or
/// nothing. Tauri-managed. Not `curDeck`: Study's queue follows that, and a plain "Add Note" has to
/// differ from "Add cards to this deck".
#[derive(Debug, Default)]
pub struct Targets(Mutex<HashMap<WindowKind, WindowTarget>>);

impl Targets {
    /// Only Add and Deck Options are opened for a deck; for any other window it means nothing.
    fn set(&self, kind: WindowKind, target: Option<WindowTarget>) {
        if let Ok(mut targets) = self.0.lock() {
            match target {
                Some(target) if matches!(kind, WindowKind::Add | WindowKind::DeckOptions) => {
                    targets.insert(kind, target)
                }
                _ => targets.remove(&kind),
            };
        }
    }

    fn get(&self, kind: WindowKind) -> Option<WindowTarget> {
        self.0.lock().ok()?.get(&kind).copied()
    }
}

/// Opens or focuses the window of `kind` for `target` (`None`: no deck was named). The target is
/// stored first, so a new page finds it; a page already open is told to read it again.
pub fn open_for<R: Runtime>(
    app: &AppHandle<R>,
    kind: WindowKind,
    target: Option<WindowTarget>,
) -> tauri::Result<WebviewWindow<R>> {
    if let Some(targets) = app.try_state::<Targets>() {
        targets.set(kind, target);
    }
    let already_open = app.get_webview_window(label(kind)).is_some();
    let window = open_or_focus(app, kind)?;
    if already_open {
        WindowTargetChangedEvent.emit_to(app, label(kind))?;
    }
    Ok(window)
}

/// Forgets every target: another collection is open, where the same id is another deck or none.
pub fn forget_targets<R: Runtime>(app: &AppHandle<R>) {
    if let Some(targets) = app.try_state::<Targets>()
        && let Ok(mut targets) = targets.0.lock()
    {
        targets.clear();
    }
}

/// The deck the window labelled `caller` was last opened for. It may be deleted since: the page
/// treats an unknown deck as none.
pub fn target<R: Runtime>(app: &AppHandle<R>, caller: &str) -> Option<WindowTarget> {
    let kind = WindowKind::ALL.into_iter().find(|k| label(*k) == caller)?;
    app.try_state::<Targets>()?.get(kind)
}

/// Opens the window of `kind`, or brings the existing one to the front.
pub fn open_or_focus<R: Runtime>(
    app: &AppHandle<R>,
    kind: WindowKind,
) -> tauri::Result<WebviewWindow<R>> {
    if kind == WindowKind::Main {
        // Off-loop callers (the single-instance callback, the async `windows_open`): showing main
        // and ending its background stay run on the event loop, in order with the watchdog's
        // check there, so a watchdog already queued cannot destroy the main just brought back
        // between the two (SYNC-CLOSE-BG-b-r2 item 2).
        return on_loop(app, |app| open_or_focus_here(app, WindowKind::Main))?;
    }
    open_or_focus_here(app, kind)
}

/// [`open_or_focus`] on the calling thread.
fn open_or_focus_here<R: Runtime>(
    app: &AppHandle<R>,
    kind: WindowKind,
) -> tauri::Result<WebviewWindow<R>> {
    if let Some(window) = app.get_webview_window(label(kind)) {
        window.unminimize()?;
        window.show()?;
        if kind == WindowKind::Main {
            // Shown again (second launch, Dock, menu, a full sync starting): main is in use, so
            // its background close-sync watchdog must not destroy it (SYNC-CLOSE-BG-b). Only once
            // it is really shown: a main still hidden keeps its watchdog.
            super::close::left_background(app);
        }
        window.set_focus()?;
        return Ok(window);
    }
    let geometry = spec(kind);
    let title = match catalogue() {
        Ok(cat) => cat.window_title(kind),
        Err(_) => jade_core::brand::APP_NAME.to_owned(),
    };
    let builder = WebviewWindowBuilder::new(app, label(kind), WebviewUrl::App(url(kind).into()))
        .title(title)
        .inner_size(geometry.width, geometry.height)
        .min_inner_size(geometry.min_width, geometry.min_height);
    let window = super::open::building(app, || chrome(builder).build())?;
    #[cfg(target_os = "linux")]
    attach_menu(app, &window)?;
    if kind == WindowKind::Main {
        // A new main: a background stay left by the one before it (a hide that lost the race
        // with its destroy) must not let its watchdog destroy this one (SYNC-CLOSE-BG-b-r1 D2).
        super::close::left_background(app);
    }
    window.set_focus()?;
    Ok(window)
}

/// Gives a new window the app's menu bar and shortcuts a second time (WINDOW-LINUX). The menu
/// library (muda 0.20.0, gtk/mod.rs:125-139) knows windows by address and never forgets a closed one, so
/// a new window at a closed one's address is taken for it and gets neither. `set_menu` first takes
/// the menu off this address, which drops that entry. It is done here, and not when a window
/// closes, because a close can be refused (unsaved work) and then the window must keep its menu.
/// GTK then prints one "gtk_accel_group_detach" warning: the closed window's shortcuts went with it.
#[cfg(target_os = "linux")]
fn attach_menu<R: Runtime>(app: &AppHandle<R>, window: &WebviewWindow<R>) -> tauri::Result<()> {
    if let Some(menu) = app.menu() {
        window.set_menu(menu)?;
    }
    Ok(())
}

/// Platform chrome (DESIGN_SYSTEM §6). Mirrors `tauri.<platform>.conf.json` for the main window.
fn chrome<'a, R: Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
) -> WebviewWindowBuilder<'a, R, M> {
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(
            TRAFFIC_LIGHT_X,
            TRAFFIC_LIGHT_Y,
        ));
    // Every window's web traffic goes to the dead proxy (macOS builds; `shell/webrtc.rs`).
    let builder = match super::webrtc::dead_proxy() {
        Some(proxy) => builder.proxy_url(proxy),
        None => builder,
    };
    // SEC-CARD-NET: the same WebView2 arguments as the main window (`shell/webrtc.rs`).
    #[cfg(target_os = "windows")]
    let builder = builder
        .transparent(true)
        .additional_browser_args(super::webrtc::WEBVIEW2_BROWSER_ARGS);
    // Before the page paints, the window shows this instead of white (WINDOW-BACKGROUND).
    #[cfg(not(target_os = "windows"))]
    let builder = builder.background_color(WINDOW_BACKGROUND);
    // Not in tests: they build windows on MockRuntime, whose macOS window handle is a dangling
    // `&()`, and Tauri applies effects through that handle (SIGSEGV, SYNC-CLOSE-BG-b-mac).
    #[cfg(not(test))]
    let builder = match platform_effects() {
        Some(window_effects) => builder.effects(window_effects),
        None => builder,
    };
    builder
}

/// The window material of [`chrome`] on this OS (DESIGN_SYSTEM §6): sidebar on macOS, Mica on
/// Windows, none on Linux. Mirrors `windowEffects` in `tauri.<platform>.conf.json`.
fn platform_effects() -> Option<tauri::utils::config::WindowEffectsConfig> {
    if cfg!(target_os = "macos") {
        Some(effects(tauri::window::Effect::Sidebar))
    } else if cfg!(target_os = "windows") {
        Some(effects(tauri::window::Effect::Mica))
    } else {
        None
    }
}

/// The native window colour before the page's first paint, on Linux and macOS: the default dark
/// `--bg-window` (black, owner 2026-12-05), the same as main's `backgroundColor` in
/// `tauri.conf.json` and `tauri.macos.conf.json` (tested). The page then paints its own theme
/// colour at once (`public/appearance-boot.js`). Windows keeps its transparent Mica window.
#[cfg(any(not(target_os = "windows"), test))]
const WINDOW_BACKGROUND: tauri::window::Color = tauri::window::Color(0, 0, 0, 255);

/// Traffic-light inset under the overlay title bar (matches `tauri.macos.conf.json`).
#[cfg(any(target_os = "macos", test))]
const TRAFFIC_LIGHT_X: f64 = 16.0;
#[cfg(any(target_os = "macos", test))]
const TRAFFIC_LIGHT_Y: f64 = 20.0;

fn effects(effect: tauri::window::Effect) -> tauri::utils::config::WindowEffectsConfig {
    tauri::utils::config::WindowEffectsConfig {
        effects: vec![effect],
        state: Some(tauri::window::EffectState::FollowsWindowActiveState),
        ..Default::default()
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use serde_json::Value;

    fn conf(file: &str) -> Value {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(file);
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    #[test]
    fn labels_are_unique_and_stable() {
        let labels: std::collections::HashSet<_> = WindowKind::ALL.map(label).into();
        assert_eq!(labels.len(), WindowKind::ALL.len());
        assert_eq!(label(WindowKind::NoteTypes), "note-types");
        assert_eq!(url(WindowKind::Main), "index.html");
        assert_eq!(
            url(WindowKind::DeckOptions),
            "index.html?window=deck-options"
        );
    }

    #[test]
    fn specs_fit_their_minimums() {
        for kind in WindowKind::ALL {
            let s = spec(kind);
            assert!(
                s.width >= s.min_width && s.height >= s.min_height,
                "{kind:?}"
            );
        }
    }

    /// The main window is declared in the Tauri configs; they must agree with `spec(Main)`.
    #[test]
    fn main_window_configs_match_the_spec() {
        let main = spec(WindowKind::Main);
        for file in [
            "tauri.conf.json",
            "tauri.macos.conf.json",
            "tauri.windows.conf.json",
        ] {
            let window = &conf(file)["app"]["windows"][0];
            assert_eq!(window["label"], "main", "{file}");
            assert_eq!(window["title"], jade_core::brand::APP_NAME, "{file}");
            assert_eq!(window["width"].as_f64(), Some(main.width), "{file}");
            assert_eq!(window["height"].as_f64(), Some(main.height), "{file}");
            assert_eq!(window["minWidth"].as_f64(), Some(main.min_width), "{file}");
            assert_eq!(
                window["minHeight"].as_f64(),
                Some(main.min_height),
                "{file}"
            );
        }
        let mac = &conf("tauri.macos.conf.json")["app"]["windows"][0];
        assert_eq!(mac["titleBarStyle"], "Overlay");
        assert_eq!(
            mac["trafficLightPosition"]["x"].as_f64(),
            Some(TRAFFIC_LIGHT_X)
        );
        assert_eq!(
            mac["trafficLightPosition"]["y"].as_f64(),
            Some(TRAFFIC_LIGHT_Y)
        );
        assert_eq!(mac["windowEffects"]["effects"][0], "sidebar");
        let win = &conf("tauri.windows.conf.json")["app"]["windows"][0];
        assert_eq!(win["windowEffects"]["effects"][0], "mica");
    }

    /// WINDOW-BACKGROUND: the colour a window shows before the page paints is the main window's
    /// `backgroundColor` on Linux and macOS (the default dark `--bg-window`, black, owner
    /// 2026-12-05; `app/src/design/window-background.test.ts` pins it to tokens.css). Windows keeps
    /// its transparent Mica window and sets none.
    #[test]
    fn window_background_matches_the_main_window_configs() {
        for file in ["tauri.conf.json", "tauri.macos.conf.json"] {
            let color: tauri::window::Color =
                serde_json::from_value(conf(file)["app"]["windows"][0]["backgroundColor"].clone())
                    .unwrap_or_else(|e| panic!("{file}: {e}"));
            assert_eq!(color, WINDOW_BACKGROUND, "{file}");
        }
        let win = &conf("tauri.windows.conf.json")["app"]["windows"][0];
        assert!(win.get("backgroundColor").is_none());
        assert_eq!(win["transparent"], true);
    }

    /// `chrome()` gives every product window the same colour, except on Windows (Mica).
    #[test]
    fn chrome_sets_the_window_background_off_windows() {
        let src = include_str!("windows.rs");
        let body = src
            .split("fn chrome<")
            .nth(1)
            .and_then(|rest| rest.split("\n}\n").next())
            .expect("chrome");
        let call = body
            .find(".background_color(WINDOW_BACKGROUND)")
            .expect("background_color call");
        assert!(
            body[..call].contains("#[cfg(not(target_os = \"windows\"))]"),
            "{body}"
        );
        assert_eq!(body.matches(".background_color(").count(), 1, "{body}");
    }

    /// A permission entry's identifier: a plain string, or an object that adds a scope to one.
    fn permission_id(entry: &Value) -> &str {
        entry
            .as_str()
            .or_else(|| entry["identifier"].as_str())
            .unwrap()
    }

    /// Least privilege: every window has exactly one capability file, and secondary windows get
    /// only `core:default` + dragging (no fs/dialog/opener until a step needs them).
    #[test]
    fn security_capabilities_cover_every_window() {
        let main = conf("capabilities/default.json");
        assert_eq!(main["windows"], serde_json::json!(["main"]));
        let secondary = conf("capabilities/secondary.json");
        let expected: Vec<&str> = WindowKind::ALL
            .into_iter()
            .filter(|k| *k != WindowKind::Main)
            .map(label)
            .collect();
        assert_eq!(secondary["windows"], serde_json::json!(expected));
        assert_eq!(
            secondary["permissions"],
            serde_json::json!([
                "core:default",
                "core:window:allow-start-dragging",
                "core:webview:allow-set-webview-zoom"
            ])
        );
    }

    /// P11.16: import/export pickers live in the main window only, with explicit permissions.
    #[test]
    fn main_window_has_only_the_import_export_plugin_permissions() {
        let perms: Vec<String> = conf("capabilities/default.json")["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| permission_id(p).to_owned())
            .collect();
        for needed in [
            "dialog:allow-open",
            "dialog:allow-save",
            "opener:allow-reveal-item-in-dir",
        ] {
            assert!(perms.iter().any(|p| p == needed), "{needed}");
        }
        for broad in ["dialog:default", "opener:default"] {
            assert!(!perms.iter().any(|p| p == broad), "{broad} is too broad");
        }
        let secondary = conf("capabilities/secondary.json").to_string();
        assert!(!secondary.contains("dialog:") && !secondary.contains("opener:"));
    }

    /// P15.03: no capability may grant filesystem, shell or HTTP access, reach remote origins
    /// (which is how a card or plugin frame could get IPC) or target every window.
    #[test]
    fn security_no_capability_grants_fs_shell_http_remote_or_wildcard_windows() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
        let mut seen = 0;
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            let cap: Value =
                serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
            seen += 1;
            assert!(cap.get("remote").is_none(), "{path:?} has remote access");
            for w in cap["windows"].as_array().unwrap() {
                let w = w.as_str().unwrap();
                assert!(!w.contains('*'), "{path:?} targets a wildcard window");
            }
            for p in cap["permissions"].as_array().unwrap() {
                let p = permission_id(p);
                for banned in ["fs:", "shell:", "http:", "process:", "global-shortcut:"] {
                    assert!(!p.starts_with(banned), "{path:?} grants {p}");
                }
                if p.ends_with(":default") {
                    assert!(
                        ["core:default", "window-state:default"].contains(&p),
                        "{path:?}: {p} is too broad"
                    );
                }
            }
        }
        assert!(seen >= 3, "capability files not found");
    }

    /// STUDY-WIRE B: card links (main, and the windows with a card preview, G16) and the About
    /// window's links open in the system browser. Main also opens `mailto:`, which the page asks
    /// about first (A-MAILTO-ASK); the others, web pages only.
    /// It is the one scoped entry anywhere, so no other permission can hide in an object, and never
    /// the bare permission, which has no scope in the file to read.
    #[test]
    fn security_only_main_previews_and_about_open_links_web_pages_and_mail_from_main() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
        let mut holders = Vec::new();
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            let cap: Value =
                serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
            for p in cap["permissions"].as_array().unwrap() {
                if let Some(name) = p.as_str() {
                    assert!(
                        !name.starts_with("opener:")
                            || (name == "opener:allow-reveal-item-in-dir"
                                && cap["windows"] == serde_json::json!(["main"])),
                        "{path:?} grants {name}"
                    );
                    continue;
                }
                let mut allow = vec!["http://*", "https://*"];
                if cap["windows"] == serde_json::json!(["main"]) {
                    allow.push("mailto:*");
                }
                let allow: Vec<Value> = allow
                    .into_iter()
                    .map(|url| serde_json::json!({ "url": url }))
                    .collect();
                assert_eq!(
                    *p,
                    serde_json::json!({ "identifier": "opener:allow-open-url", "allow": allow }),
                    "{path:?}"
                );
                holders.push(cap["windows"].clone());
            }
        }
        holders.sort_by_key(Value::to_string);
        let expected = ["about", "add", "browse", "main", "note-types"];
        assert_eq!(holders, expected.map(|label| serde_json::json!([label])));
    }

    /// G16: all that Add, Browse and Note Types get from the opener plugin, in every file that names
    /// them: web pages. No mail, no Show in Folder.
    #[test]
    fn security_preview_windows_open_web_pages_and_nothing_else() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
        for label in ["add", "browse", "note-types"] {
            let mut grants = Vec::new();
            for entry in std::fs::read_dir(&dir).unwrap() {
                let cap: Value =
                    serde_json::from_str(&std::fs::read_to_string(entry.unwrap().path()).unwrap())
                        .unwrap();
                if cap["windows"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|w| w == label)
                {
                    let all = cap["permissions"].as_array().unwrap().iter();
                    grants.extend(
                        all.filter(|p| permission_id(p).starts_with("opener:"))
                            .cloned(),
                    );
                }
            }
            assert_eq!(
                grants,
                [serde_json::json!({
                    "identifier": "opener:allow-open-url",
                    "allow": [{ "url": "http://*" }, { "url": "https://*" }],
                })],
                "{label}"
            );
        }
    }

    /// The same through the real plugin and the real capability files: in main, the windows with a
    /// card preview and About a call reaches the plugin, whose scope refuses everything but a web
    /// page (and, in main, a mail address); in the other windows the access control refuses it. (An allowed URL would start a
    /// browser or a mail program, so none is opened here.)
    #[test]
    fn security_open_url_refuses_other_schemes_and_other_windows() {
        use crate::shell::frame_ipc::{app_origin, open_url_error, window};
        let app = tauri::test::mock_builder()
            .plugin(tauri_plugin_opener::init())
            .build(effect_free(crate::app_context()))
            .unwrap();
        let origin = app_origin(crate::protocols::csp::UrlForm::current());
        for kind in WindowKind::ALL {
            let w = window(&app, label(kind));
            for url in [
                "mailto:a@example.org",
                "mailtos:a@example.org",
                "x-mailto:a@example.org",
                "file:///etc/passwd",
                "tel:1",
                "jade://deck/1",
                "javascript:alert(1)",
            ] {
                if kind == WindowKind::Main && url.starts_with("mailto:") {
                    continue; // allowed there
                }
                let err = open_url_error(&w, url, &origin);
                let by_scope = err.starts_with("Not allowed to open url");
                let may_open = matches!(
                    kind,
                    WindowKind::Main
                        | WindowKind::Add
                        | WindowKind::Browse
                        | WindowKind::NoteTypes
                        | WindowKind::About
                );
                assert_eq!(by_scope, may_open, "{url} in {}: {err}", label(kind));
            }
        }
    }

    #[test]
    fn reopen_target_follows_the_macos_convention() {
        assert_eq!(reopen_target(false), Some(WindowKind::Main));
        assert_eq!(reopen_target(true), None);
    }

    /// `ctx` with no window effects on any configured window. MockRuntime's macOS window handle
    /// points at a `&()` (`tauri-2.12.7/src/test/mock_runtime.rs:860`), and Tauri applies window
    /// effects through it (`window/mod.rs:443` → `vibrancy/macos.rs`): an AppKit message to an
    /// invalid pointer, SIGSEGV. A running mock app creates main from the config at `Ready`
    /// (`tauri.macos.conf.json` has the sidebar effect), so every mock app goes through this.
    fn effect_free<R: Runtime>(mut ctx: tauri::Context<R>) -> tauri::Context<R> {
        for window in &mut ctx.config_mut().app.windows {
            window.window_effects = None;
        }
        ctx
    }

    /// SYNC-CLOSE-BG-b-mac: a mock app's configured windows carry no effects, whatever this OS's
    /// config merged in (on Linux there is none to clear, so the test adds macOS's first).
    #[test]
    fn mock_apps_configure_no_window_effects() {
        let mut ctx = crate::app_context::<tauri::test::MockRuntime>();
        let sidebar: tauri::utils::config::WindowEffectsConfig = serde_json::from_value(
            conf("tauri.macos.conf.json")["app"]["windows"][0]["windowEffects"].clone(),
        )
        .unwrap();
        ctx.config_mut().app.windows[0].window_effects = Some(sidebar);
        let ctx = effect_free(ctx);
        assert!(!ctx.config().app.windows.is_empty());
        assert!(
            ctx.config()
                .app
                .windows
                .iter()
                .all(|w| w.window_effects.is_none())
        );
        let app = mock_app();
        assert!(
            app.config()
                .app
                .windows
                .iter()
                .all(|w| w.window_effects.is_none())
        );
    }

    /// The effects `chrome()` gives a product window are the ones this OS's config gives main
    /// (sidebar on macOS, Mica on Windows, none on Linux). Tests build windows without them.
    #[test]
    fn product_window_effects_match_the_main_window_config() {
        let file = if cfg!(target_os = "macos") {
            Some("tauri.macos.conf.json")
        } else if cfg!(target_os = "windows") {
            Some("tauri.windows.conf.json")
        } else {
            None
        };
        let expected = file.map(|file| {
            serde_json::from_value::<tauri::utils::config::WindowEffectsConfig>(
                conf(file)["app"]["windows"][0]["windowEffects"].clone(),
            )
            .unwrap()
        });
        assert_eq!(platform_effects(), expected);
        assert_eq!(
            effects(tauri::window::Effect::Sidebar),
            serde_json::from_value(
                conf("tauri.macos.conf.json")["app"]["windows"][0]["windowEffects"].clone()
            )
            .unwrap()
        );
        assert_eq!(
            effects(tauri::window::Effect::Mica),
            serde_json::from_value(
                conf("tauri.windows.conf.json")["app"]["windows"][0]["windowEffects"].clone()
            )
            .unwrap()
        );
    }

    /// `chrome()` adds effects only outside tests (the MockRuntime SIGSEGV above): a structural
    /// check, since a builder's effects cannot be read back.
    #[test]
    fn chrome_adds_no_effects_in_tests() {
        let src = include_str!("windows.rs");
        let body = src
            .split("fn chrome<")
            .nth(1)
            .and_then(|rest| rest.split("\n}\n").next())
            .expect("chrome");
        let gate = body.find("#[cfg(not(test))]").expect("a not(test) gate");
        let effects = body.find(".effects(").expect("effects");
        assert!(gate < effects, "{body}");
        assert_eq!(body.matches(".effects(").count(), 1, "{body}");
    }

    pub(crate) fn mock_app() -> tauri::App<tauri::test::MockRuntime> {
        let app = tauri::test::mock_builder()
            .build(effect_free(crate::app_context()))
            .unwrap();
        app.manage(super::super::close::Watch::default());
        app.manage(Targets::default());
        tauri_specta::Builder::<tauri::test::MockRuntime>::new()
            .events(crate::events::all())
            .mount_events(&app);
        app
    }

    /// Counts `close_sync_reopened` events sent to main.
    fn reopened_events(
        app: &tauri::App<tauri::test::MockRuntime>,
    ) -> std::sync::Arc<std::sync::atomic::AtomicUsize> {
        use tauri::Listener;
        let seen = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let count = seen.clone();
        app.listen_any("close_sync_reopened", move |_| {
            count.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        });
        seen
    }

    pub(crate) fn mock_window(app: &tauri::App<tauri::test::MockRuntime>, kind: WindowKind) {
        WebviewWindowBuilder::new(app, label(kind), Default::default())
            .build()
            .unwrap();
    }

    /// Second launch (single-instance), the Dock and the menu all reach `open_or_focus(Main)`:
    /// showing main must disarm the background watchdog, or it would destroy a window in use.
    #[test]
    fn open_or_focus_main_leaves_background() {
        use super::super::close;
        assert!(
            close::background_close_sync(),
            "these tests run where the background close sync is on (macOS, Windows, Linux)"
        );
        let app = mock_app();
        mock_window(&app, WindowKind::Main);
        let handle = app.handle();
        assert!(close::close_sync_background(handle, "main", true).unwrap());
        assert!(close::in_background(handle));
        open_or_focus(handle, WindowKind::Main).unwrap();
        assert!(!close::in_background(handle));
        // Leaving through the command (a full sync started) shows main the same way.
        assert!(close::close_sync_background(handle, "main", true).unwrap());
        assert!(close::in_background(handle));
        assert!(!close::close_sync_background(handle, "main", false).unwrap());
        assert!(!close::in_background(handle));
    }

    /// D1: reopening main while it is hidden cancels the close. The page is told (one event to
    /// main), the stay ends and a pending quit is dropped. Showing a visible main tells nothing.
    #[test]
    fn reopening_hidden_main_tells_its_page_and_cancels_the_close() {
        use super::super::close;
        assert!(close::background_close_sync());
        let app = mock_app();
        mock_window(&app, WindowKind::Main);
        let seen = reopened_events(&app);
        let handle = app.handle();
        assert!(close::close_sync_background(handle, "main", true).unwrap());
        close::request_quit(handle).unwrap();
        assert!(close::quit_pending(handle));
        open_or_focus(handle, WindowKind::Main).unwrap();
        assert_eq!(seen.load(std::sync::atomic::Ordering::SeqCst), 1);
        assert!(!close::in_background(handle));
        assert!(
            !close::quit_pending(handle),
            "the user came back: no quit any more"
        );
        open_or_focus(handle, WindowKind::Main).unwrap();
        assert_eq!(seen.load(std::sync::atomic::Ordering::SeqCst), 1);
    }

    /// D2: a background stay left over from a main that is gone (a lost hide/destroy race)
    /// ends when a new main is created, so its watchdog cannot destroy the new one.
    #[test]
    fn a_new_main_window_ends_a_stale_background_stay() {
        use super::super::close;
        let app = mock_app();
        let handle = app.handle();
        close::stale_background(handle);
        assert!(close::in_background(handle));
        assert!(handle.get_webview_window("main").is_none());
        open_or_focus(handle, WindowKind::Main).unwrap();
        assert!(handle.get_webview_window("main").is_some());
        assert!(!close::in_background(handle));
    }

    /// Finding 5: Quit while main is hidden marks the quit and returns: main is neither closed
    /// nor shown, and its stay (and watchdog) keeps running.
    #[test]
    fn quit_while_hidden_only_marks_the_quit() {
        use super::super::close;
        assert!(close::background_close_sync());
        let app = mock_app();
        mock_window(&app, WindowKind::Main);
        let handle = app.handle();
        assert!(close::close_sync_background(handle, "main", true).unwrap());
        // A MockRuntime that is not running never closes a registered window, so what Quit did
        // is asserted from its answer (r1: the window check alone passed with the `if` deleted).
        assert_eq!(
            close::request_quit(handle).unwrap(),
            close::Quit::WaitsForBackground
        );
        assert!(handle.get_webview_window("main").is_some());
        assert!(
            close::in_background(handle),
            "the stay and its watchdog keep running"
        );
        assert!(
            close::quit_pending(handle),
            "the app exits once main is destroyed"
        );
    }

    /// OPTIONS-WINDOW b: opening a window for a deck leaves the deck for its page to read. A page
    /// already open is told, it alone; "no deck named" clears the last one.
    #[test]
    fn a_window_reads_the_deck_it_was_opened_for() {
        use jade_core::ids::DeckId;
        use std::sync::Arc;
        use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
        use tauri::Listener;
        let app = mock_app();
        let handle = app.handle();
        let for_deck = |deck, suggested| {
            let deck = DeckId(deck);
            Some(WindowTarget { deck, suggested })
        };
        let named = |deck| for_deck(deck, false);
        assert_eq!(target(handle, "add"), None);
        let count = |window: WebviewWindow<tauri::test::MockRuntime>| {
            let seen = Arc::new(AtomicUsize::new(0));
            let counter = seen.clone();
            window.listen("window_target_changed", move |_| {
                counter.fetch_add(1, SeqCst);
            });
            seen
        };
        let add = count(open_for(handle, WindowKind::Add, named(7)).unwrap());
        let options = count(open_for(handle, WindowKind::DeckOptions, named(9)).unwrap());
        assert_eq!(target(handle, "add"), named(7));
        assert_eq!(target(handle, "deck-options"), named(9));
        assert_eq!(target(handle, "browse"), None);
        assert_eq!(target(handle, "nowhere"), None);
        assert_eq!(add.load(SeqCst), 0, "a new page reads it when it loads");

        open_for(handle, WindowKind::Add, named(8)).unwrap();
        assert_eq!(target(handle, "add"), named(8));
        open_for(handle, WindowKind::Add, None).unwrap();
        assert_eq!(target(handle, "add"), None);
        assert_eq!(add.load(SeqCst), 2, "an open page is told each time");
        assert_eq!(options.load(SeqCst), 0, "and no other window is");
        open_for(handle, WindowKind::Add, for_deck(6, true)).unwrap();
        assert_eq!(target(handle, "add"), for_deck(6, true), "only suggested");
        assert_eq!(target(handle, "deck-options"), named(9));

        // A window that shows no deck stores none.
        open_for(handle, WindowKind::Browse, named(7)).unwrap();
        assert_eq!(target(handle, "browse"), None);
        // Another profile, or a restored collection: the ids mean something else there.
        forget_targets(handle);
        assert_eq!(target(handle, "deck-options"), None);
    }

    /// OPTIONS-WINDOW b: Quit asks Deck Options, Add, Note Types and Browse, one at a time, then
    /// main. A mock window never goes away by itself, so each step starts with the windows still
    /// open.
    #[test]
    fn quit_asks_the_windows_with_unsaved_work_one_at_a_time_then_main() {
        use super::super::close::{self, Quit};
        use WindowKind::{Add, Browse, DeckOptions, Main, NoteTypes, Settings};
        let steps: [(&[WindowKind], Option<WindowKind>, Quit); 5] = [
            (
                &[Main, Settings, Browse, NoteTypes, Add, DeckOptions],
                None,
                Quit::Asks(DeckOptions),
            ),
            (
                &[Main, Settings, Browse, NoteTypes, Add, DeckOptions],
                Some(DeckOptions),
                Quit::Asks(Add),
            ),
            (
                &[Main, Settings, Browse, NoteTypes, Add],
                Some(Add),
                Quit::Asks(NoteTypes),
            ),
            (
                &[Main, Settings, Browse, NoteTypes],
                Some(NoteTypes),
                Quit::Asks(Browse),
            ),
            (&[Main, Settings, Browse], Some(Browse), Quit::ClosesMain),
        ];
        for (open, gone, expected) in steps {
            let app = mock_app();
            for kind in open {
                mock_window(&app, *kind);
            }
            let handle = app.handle();
            let first = close::request_quit(handle).unwrap();
            let did = match gone {
                None => first,
                Some(kind) => close::window_destroyed(handle, kind)
                    .expect("quitting")
                    .unwrap(),
            };
            assert_eq!(did, expected, "after {gone:?} closed");
            assert!(close::quit_pending(handle));
        }
    }

    /// Main can go first (its hidden close sync ends): the app stays until the others are asked.
    #[test]
    fn main_gone_during_a_quit_does_not_skip_an_open_window() {
        use super::super::close::{self, Quit};
        let app = mock_app();
        mock_window(&app, WindowKind::Main);
        mock_window(&app, WindowKind::Add);
        let handle = app.handle();
        close::request_quit(handle).unwrap();
        let next = close::window_destroyed(handle, WindowKind::Main);
        assert_eq!(
            next.expect("quitting").unwrap(),
            Quit::Asks(WindowKind::Add)
        );
        assert!(close::quit_pending(handle));
    }

    /// "Keep Editing" ends the quit; a window that has no question can't.
    #[test]
    fn keep_editing_drops_the_quit() {
        use super::super::close;
        let app = mock_app();
        mock_window(&app, WindowKind::Main);
        mock_window(&app, WindowKind::Add);
        let handle = app.handle();
        close::request_quit(handle).unwrap();
        close::cancel_quit(handle, "settings");
        assert!(close::quit_pending(handle));
        close::cancel_quit(handle, "add");
        assert!(!close::quit_pending(handle));
        assert!(close::window_destroyed(handle, WindowKind::Add).is_none());
        assert!(close::window_destroyed(handle, WindowKind::Main).is_none());
    }

    /// Finding 7: the page gives main back after a refused destroy (`background` false): a quit
    /// that was waiting for that close is dropped.
    #[test]
    fn main_given_back_by_its_page_drops_a_pending_quit() {
        use super::super::close;
        let app = mock_app();
        mock_window(&app, WindowKind::Main);
        let handle = app.handle();
        close::request_quit(handle).unwrap();
        assert!(close::quit_pending(handle));
        assert!(!close::close_sync_background(handle, "main", false).unwrap());
        assert!(!close::quit_pending(handle));
    }

    /// Finding 3 (structural: a mock window's `show()` cannot fail): an existing main leaves its
    /// background stay only after `show()` succeeded, so a failed show keeps the watchdog.
    #[test]
    fn main_leaves_background_only_after_it_is_shown() {
        let src = include_str!("windows.rs");
        let body = src
            .split("fn open_or_focus_here")
            .nth(1)
            .and_then(|rest| rest.split("let geometry").next())
            .expect("open_or_focus");
        let show = body.find("window.show()?").expect("show");
        let leave = body.find("left_background").expect("left_background");
        assert!(show < leave, "{body}");
    }

    // ── fix round 2 (SYNC-CLOSE-BG-b-r2): what runs on the event loop ──

    type MockHandle = tauri::AppHandle<tauri::test::MockRuntime>;

    /// Runs a MockRuntime event loop on this thread (it built the app, so it is the loop's "main"
    /// thread) while `scenario` runs on another thread, as the single-instance callback and async
    /// commands do. The mock loop handles at most one queued message a second. Once the scenario
    /// returns, its windows are destroyed, which ends the loop. Returns the scenario's result and
    /// whether the loop ended before that (main destroyed while the scenario still ran).
    fn off_loop<T: Send + 'static>(
        app: tauri::App<tauri::test::MockRuntime>,
        scenario: impl FnOnce(&MockHandle) -> T + Send + 'static,
    ) -> (std::thread::Result<T>, bool) {
        use std::sync::Arc;
        use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
        let (tx, rx) = std::sync::mpsc::channel();
        let done = Arc::new(AtomicBool::new(false));
        let early = Arc::new(AtomicBool::new(false));
        let (finished, ended_early) = (done.clone(), early.clone());
        let mut scenario = Some(scenario);
        app.run(move |handle, event| match event {
            tauri::RunEvent::Ready => {
                if let Some(scenario) = scenario.take() {
                    let (handle, tx, finished) = (handle.clone(), tx.clone(), finished.clone());
                    std::thread::spawn(move || {
                        let out = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                            scenario(&handle)
                        }));
                        finished.store(true, SeqCst);
                        let _ = tx.send(out);
                        for window in handle.webview_windows().into_values() {
                            let _ = window.destroy();
                        }
                    });
                }
            }
            tauri::RunEvent::ExitRequested { .. } if !finished.load(SeqCst) => {
                ended_early.store(true, SeqCst);
            }
            _ => {}
        });
        let out = rx
            .recv_timeout(std::time::Duration::from_secs(60))
            .expect("the scenario ended");
        (out, early.load(SeqCst))
    }

    /// Holds the running loop in a task until the returned sender is dropped: whatever is posted
    /// to the loop meanwhile waits behind it.
    fn block_loop(handle: &MockHandle) -> std::sync::mpsc::Sender<()> {
        let (gate, wait) = std::sync::mpsc::channel::<()>();
        let (started, running) = std::sync::mpsc::channel();
        handle
            .run_on_main_thread(move || {
                let _ = started.send(());
                let _ = wait.recv();
            })
            .unwrap();
        running.recv().unwrap();
        gate
    }

    /// Posts a sentinel task to the running loop and waits for it: true once everything queued
    /// before it has run, false when the loop ended first (it drops the task with its sender).
    fn drain_loop(handle: &MockHandle) -> bool {
        let (ran, wait) = std::sync::mpsc::channel();
        if handle
            .run_on_main_thread(move || {
                let _ = ran.send(());
            })
            .is_err()
        {
            return false;
        }
        wait.recv().is_ok()
    }

    const SETTLE: std::time::Duration = std::time::Duration::from_millis(400);

    /// Item 2: a second launch (single-instance thread) or `windows_open` (pool thread) shows main
    /// on the event loop, so the stay ends in order with the watchdog's check there: while the
    /// loop is busy the stay is still running and the page is not told yet.
    #[test]
    fn an_open_off_the_event_loop_shows_main_on_it() {
        use super::super::close;
        let app = mock_app();
        // Running the app creates main from tauri.conf.json (setup, at Ready).
        let seen = reopened_events(&app);
        let (out, early) = off_loop(app, move |handle| {
            assert!(close::close_sync_background(handle, "main", true).unwrap());
            let gate = block_loop(handle);
            let opener = {
                let handle = handle.clone();
                std::thread::spawn(move || open_or_focus(&handle, WindowKind::Main).map(|_| ()))
            };
            std::thread::sleep(SETTLE);
            let while_busy = (
                close::in_background(handle),
                seen.load(std::sync::atomic::Ordering::SeqCst),
            );
            drop(gate);
            opener.join().unwrap().unwrap();
            let after = (
                close::in_background(handle),
                seen.load(std::sync::atomic::Ordering::SeqCst),
            );
            (while_busy, after)
        });
        assert!(!early);
        let (while_busy, after) = out.unwrap();
        assert_eq!(
            while_busy,
            (true, 0),
            "the stay ended off the event loop, unordered with the watchdog"
        );
        assert_eq!(after, (false, 1));
    }

    /// Item 2: the page's hide request (pool thread) begins the stay and hides main in one step on
    /// the event loop, so a reopen there comes before both or after both, never in between.
    #[test]
    fn a_hide_off_the_event_loop_begins_the_stay_on_it() {
        use super::super::close;
        let app = mock_app();
        // Running the app creates main from tauri.conf.json (setup, at Ready).
        let (out, early) = off_loop(app, |handle| {
            let gate = block_loop(handle);
            let hider = {
                let handle = handle.clone();
                std::thread::spawn(move || close::close_sync_background(&handle, "main", true))
            };
            std::thread::sleep(SETTLE);
            let while_busy = close::in_background(handle);
            drop(gate);
            let hidden = hider.join().unwrap().unwrap();
            (while_busy, hidden, close::in_background(handle))
        });
        assert!(!early);
        assert_eq!(
            out.unwrap(),
            (false, true, true),
            "the stay began off the event loop, apart from the hide"
        );
    }

    /// Finding 4 (behavioural, replaces the r1 source test): the watchdog's check and destroy run
    /// on the event loop. A reopen handled before the loop reaches the watchdog's queued check
    /// wins: main is not destroyed.
    #[test]
    fn the_watchdog_decides_on_the_event_loop() {
        use super::super::close;
        let app = mock_app();
        // Running the app creates main from tauri.conf.json (setup, at Ready).
        let (out, early) = off_loop(app, |handle| {
            let gate = block_loop(handle);
            let armed = close::arm_expired_watchdog(handle, std::time::Duration::from_millis(50));
            // The watchdog thread wakes while the loop is busy.
            std::thread::sleep(SETTLE);
            // The user came back first.
            close::left_background(handle);
            drop(gate);
            // The loop runs its queue in order: once the first sentinel ran, so did the
            // watchdog's check; once the second ran, so did a destroy that check queued.
            (armed.is_some(), drain_loop(handle), drain_loop(handle))
        });
        let (armed, first, second) = out.unwrap();
        assert!(armed, "a stay to watch");
        assert!(
            first && second,
            "the loop ended before its sentinels ran: the watchdog destroyed main"
        );
        assert!(
            !early,
            "the watchdog destroyed main after the user brought it back"
        );
    }

    /// Item 1: the destroy count is read before main is looked up. A main destroyed during the
    /// lookup (the page's command ran off the loop, `Destroyed` on it) starts no stay, so no
    /// watchdog can destroy the next main.
    #[test]
    fn a_main_destroyed_during_the_lookup_starts_no_stay() {
        use super::super::close;
        assert!(close::background_close_sync());
        let app = mock_app();
        mock_window(&app, WindowKind::Main);
        let handle = app.handle();
        let main = handle.get_webview_window("main").unwrap();
        let token = close::begin_background_with(handle, |app| {
            close::on_window_event(&main.as_ref().window(), &tauri::WindowEvent::Destroyed);
            app.get_webview_window("main")
        });
        assert_eq!(token, None, "a stay began for a destroyed main");
        assert!(!close::in_background(handle));
    }

    /// Only main's page may hide main for its close sync.
    #[test]
    fn background_is_refused_off_main() {
        use super::super::close;
        let app = mock_app();
        mock_window(&app, WindowKind::Main);
        mock_window(&app, WindowKind::Browse);
        let handle = app.handle();
        for caller in ["browse", "settings", "card-frame", ""] {
            assert!(!close::close_sync_background(handle, caller, true).unwrap());
            assert!(!close::in_background(handle), "{caller}");
        }
    }

    #[test]
    fn about_has_its_own_window() {
        assert_eq!(label(WindowKind::About), "about");
        assert_eq!(url(WindowKind::About), "index.html?window=about");
        assert_eq!(
            window_for_action(MenuAction::About),
            Some(WindowKind::About)
        );
        assert_eq!(window_for_action(MenuAction::OpenStats), None);
    }

    #[test]
    fn only_open_actions_map_to_windows() {
        assert_eq!(
            window_for_action(MenuAction::OpenBrowseWindow),
            Some(WindowKind::Browse)
        );
        // A-Q24: plain Browse (Mod+B) is an in-main navigation, never a window.
        assert_eq!(window_for_action(MenuAction::OpenBrowse), None);
        assert_eq!(
            window_for_action(MenuAction::OpenSettings),
            Some(WindowKind::Settings)
        );
        assert_eq!(window_for_action(MenuAction::OpenCardInfo), None);
        assert_eq!(window_for_action(MenuAction::Undo), None);
    }

    /// A-Q24: the detached Browse window is a singleton (one label, so open-or-focus) with the
    /// secondary (least-privilege) capability only, and loads the Browser root view.
    #[test]
    fn detached_browse_window_is_a_least_privilege_singleton() {
        assert_eq!(label(WindowKind::Browse), "browse");
        assert_eq!(url(WindowKind::Browse), "index.html?window=browse");
        let secondary = conf("capabilities/secondary.json");
        assert!(
            secondary["windows"]
                .as_array()
                .unwrap()
                .contains(&serde_json::json!("browse"))
        );
        let main = conf("capabilities/default.json");
        assert!(
            !main["windows"]
                .as_array()
                .unwrap()
                .contains(&serde_json::json!("browse"))
        );
    }
}
