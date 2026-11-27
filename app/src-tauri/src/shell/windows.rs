//! The window manager (DESIGN_SYSTEM §4, §6): one singleton window per [`WindowKind`] with
//! open-or-focus semantics. Size and position persist per window label through the window-state
//! plugin, which restores every window when it becomes ready and saves on move/resize/close.
//!
//! Chrome per platform: macOS overlay title bar with inset traffic lights and the sidebar
//! material; Windows 11 Mica; Linux opaque native decorations.

use tauri::{AppHandle, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use super::actions::catalogue;
use crate::commands::windows::WindowKind;
use crate::events::MenuAction;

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

/// Opens the window of `kind`, or brings the existing one to the front.
pub fn open_or_focus<R: Runtime>(
    app: &AppHandle<R>,
    kind: WindowKind,
) -> tauri::Result<WebviewWindow<R>> {
    if let Some(window) = app.get_webview_window(label(kind)) {
        window.unminimize()?;
        window.show()?;
        window.set_focus()?;
        return Ok(window);
    }
    let geometry = spec(kind);
    let title = match catalogue() {
        Ok(cat) => cat.window_title(kind),
        Err(_) => athena_core::brand::APP_NAME.to_owned(),
    };
    let builder = WebviewWindowBuilder::new(app, label(kind), WebviewUrl::App(url(kind).into()))
        .title(title)
        .inner_size(geometry.width, geometry.height)
        .min_inner_size(geometry.min_width, geometry.min_height);
    let window = chrome(builder).build()?;
    window.set_focus()?;
    Ok(window)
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
        ))
        .effects(effects(tauri::window::Effect::Sidebar));
    #[cfg(target_os = "windows")]
    let builder = builder
        .transparent(true)
        .effects(effects(tauri::window::Effect::Mica));
    builder
}

/// Traffic-light inset under the overlay title bar (matches `tauri.macos.conf.json`).
#[cfg(any(target_os = "macos", test))]
const TRAFFIC_LIGHT_X: f64 = 16.0;
#[cfg(any(target_os = "macos", test))]
const TRAFFIC_LIGHT_Y: f64 = 20.0;

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn effects(effect: tauri::window::Effect) -> tauri::utils::config::WindowEffectsConfig {
    tauri::utils::config::WindowEffectsConfig {
        effects: vec![effect],
        state: Some(tauri::window::EffectState::FollowsWindowActiveState),
        ..Default::default()
    }
}

#[cfg(test)]
mod tests {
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
            assert_eq!(window["title"], athena_core::brand::APP_NAME, "{file}");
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
            serde_json::json!(["core:default", "core:window:allow-start-dragging"])
        );
    }

    /// P11.16: import/export pickers live in the main window only, with explicit permissions.
    #[test]
    fn main_window_has_only_the_import_export_plugin_permissions() {
        let perms: Vec<String> = conf("capabilities/default.json")["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p.as_str().unwrap().to_owned())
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
                let p = p.as_str().unwrap();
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
