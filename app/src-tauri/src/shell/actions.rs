//! The action catalogue: one table (`app/src/platform/actions.json`) shared by the native menus
//! (here) and the frontend command bus (`app/src/platform/`). It holds every action's title and
//! shortcut, plus menu and window titles. DESIGN_SYSTEM §6: shortcuts are written once with a
//! `Mod` key (⌘ on macOS, Ctrl elsewhere); `shortcutOther` overrides the non-mac binding.
//!
//! Titles are the English catalogue; `{app}` expands to `brand::APP_NAME`. Full i18n is P15.05.

use std::collections::HashMap;
use std::sync::OnceLock;

use serde::Deserialize;

use super::Os;
use super::menu::{MenuSection, ShellItem};
use crate::commands::windows::WindowKind;
use crate::events::MenuAction;

/// The shared table, compiled in so the menus never depend on a file at runtime.
const CATALOGUE_JSON: &str = include_str!("../../../src/platform/actions.json");

/// One action's title and shortcut(s).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ActionSpec {
    pub title: String,
    #[serde(default)]
    pub shortcut: Option<String>,
    /// Non-mac override (e.g. ⌘⌃S has no Ctrl+Ctrl equivalent).
    #[serde(default)]
    pub shortcut_other: Option<String>,
    /// A screen uses this key too (⌘B is Bold in an editor), so the page gets it first and the
    /// native item has no accelerator, like a bare key (KEYS-GUARD).
    #[serde(default)]
    pub page_key: bool,
}

impl ActionSpec {
    /// The shortcut string that applies on `os`.
    pub fn shortcut_for(&self, os: Os) -> Option<&str> {
        match os {
            Os::Other => self.shortcut_other.as_deref().or(self.shortcut.as_deref()),
            Os::Mac => self.shortcut.as_deref(),
        }
    }
}

/// The parsed `actions.json`.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Catalogue {
    pub menus: HashMap<MenuSection, String>,
    pub windows: HashMap<WindowKind, String>,
    pub shell: HashMap<ShellItem, String>,
    pub actions: HashMap<MenuAction, ActionSpec>,
}

impl Catalogue {
    /// Parses a catalogue (only `actions.json` in production; tests feed variants).
    pub fn parse(json: &str) -> Result<Catalogue, String> {
        serde_json::from_str(json).map_err(|err| format!("invalid action catalogue: {err}"))
    }

    /// The display title of an action, with `{app}` expanded. Falls back to the id.
    pub fn action_title(&self, action: MenuAction) -> String {
        match self.actions.get(&action) {
            Some(spec) => expand(&spec.title),
            None => action_id(action),
        }
    }

    /// The title of a menu.
    pub fn menu_title(&self, section: MenuSection) -> String {
        self.menus
            .get(&section)
            .map(|title| expand(title))
            .unwrap_or_else(|| format!("{section:?}"))
    }

    /// The title of a window.
    pub fn window_title(&self, kind: WindowKind) -> String {
        self.windows
            .get(&kind)
            .map(|title| expand(title))
            .unwrap_or_else(|| jade_core::brand::APP_NAME.to_owned())
    }

    /// The title of a shell-handled item (Quit, Close Window on Linux).
    pub fn shell_title(&self, item: ShellItem) -> String {
        self.shell
            .get(&item)
            .map(|title| expand(title))
            .unwrap_or_else(|| format!("{item:?}"))
    }

    /// The parsed shortcut of an action on `os`, if it has one.
    pub fn shortcut(&self, action: MenuAction, os: Os) -> Option<Shortcut> {
        let text = self.actions.get(&action)?.shortcut_for(os)?;
        Shortcut::parse(text)
            .ok()
            .filter(|shortcut| shortcut.is_valid_on(os))
    }

    /// The accelerator of an action's native menu item on `os`: none for a bare key and none for a
    /// `page_key`, which the frontend's keyboard layer handles (`app/src/platform/bus.ts`).
    pub fn accelerator(&self, action: MenuAction, os: Os) -> Option<String> {
        if self.actions.get(&action)?.page_key {
            return None;
        }
        self.shortcut(action, os)?.accelerator()
    }
}

/// The catalogue compiled into this binary (parsed once).
pub fn catalogue() -> Result<&'static Catalogue, String> {
    static CATALOGUE: OnceLock<Result<Catalogue, String>> = OnceLock::new();
    CATALOGUE
        .get_or_init(|| Catalogue::parse(CATALOGUE_JSON))
        .as_ref()
        .map_err(Clone::clone)
}

fn expand(title: &str) -> String {
    title.replace("{app}", jade_core::brand::APP_NAME)
}

/// The wire name of an action: native menu item id, `actions.json` key and bus action name.
pub fn action_id(action: MenuAction) -> String {
    match serde_json::to_value(action) {
        Ok(serde_json::Value::String(id)) => id,
        // Unit variants always serialise to strings; keep a readable fallback anyway.
        _ => format!("{action:?}"),
    }
}

/// Parses a wire name back into an action.
pub fn action_from_id(id: &str) -> Option<MenuAction> {
    serde_json::from_value(serde_json::Value::String(id.to_owned())).ok()
}

/// A parsed shortcut: modifiers plus one key, e.g. `Mod+Shift+N`, `Space`, `*`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Shortcut {
    /// ⌘ on macOS, Ctrl elsewhere.
    pub primary: bool,
    /// The literal Control key (⌃). Only meaningful on macOS, where it differs from `Mod`.
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
    /// `A`–`Z`, `0`–`9`, a punctuation character, or a named key (`Space`, `Enter`, `F1`…).
    pub key: String,
}

/// Named keys accepted by the table (W3C `KeyboardEvent.key` names, except `Space`).
const NAMED_KEYS: &[&str] = &[
    "Space",
    "Enter",
    "Backspace",
    "Delete",
    "Escape",
    "Tab",
    "ArrowUp",
    "ArrowDown",
    "ArrowLeft",
    "ArrowRight",
    "Home",
    "End",
    "PageUp",
    "PageDown",
];

/// Punctuation keys a native accelerator can carry (muda's named codes).
const ACCELERATOR_PUNCTUATION: &[char] = &['[', ']', ',', '.', '/', '\\', ';', '\'', '`', '-', '='];

impl Shortcut {
    /// Parses `Mod+Ctrl+Alt+Shift+<key>` (modifiers in any order, each at most once).
    pub fn parse(text: &str) -> Result<Shortcut, String> {
        let bad = |why: &str| Err(format!("bad shortcut {text:?}: {why}"));
        let mut parts: Vec<&str> = text.split('+').collect();
        // `Mod++` is not used; a trailing empty part means the key itself is missing.
        let Some(key) = parts.pop() else {
            return bad("empty");
        };
        let mut shortcut = Shortcut {
            primary: false,
            ctrl: false,
            alt: false,
            shift: false,
            key: key.to_owned(),
        };
        for part in parts {
            let flag = match part {
                "Mod" => &mut shortcut.primary,
                "Ctrl" => &mut shortcut.ctrl,
                "Alt" => &mut shortcut.alt,
                "Shift" => &mut shortcut.shift,
                _ => return bad("unknown modifier"),
            };
            if *flag {
                return bad("repeated modifier");
            }
            *flag = true;
        }
        if !is_valid_key(key) {
            return bad("unknown key");
        }
        Ok(shortcut)
    }

    /// True when a modifier other than Shift is held; only those become native accelerators.
    /// Bare keys (Space, 1–4, `*`, E…) belong to the webview so they never steal typing.
    pub fn has_command_modifier(&self) -> bool {
        self.primary || self.ctrl || self.alt
    }

    /// The Tauri/muda accelerator string, or `None` for bare keys (handled by the bus).
    pub fn accelerator(&self) -> Option<String> {
        if !self.has_command_modifier() {
            return None;
        }
        let mut parts: Vec<&str> = Vec::new();
        if self.primary {
            parts.push("CmdOrCtrl");
        }
        if self.ctrl {
            parts.push("Ctrl");
        }
        if self.alt {
            parts.push("Alt");
        }
        if self.shift {
            parts.push("Shift");
        }
        let key = if self.key.chars().count() == 1 {
            self.key.to_uppercase()
        } else {
            self.key.clone()
        };
        Some(format!("{}+{key}", parts.join("+")))
    }

    /// Valid on `os`: off macOS, `Mod` already is Ctrl, so `Mod+Ctrl` is ambiguous.
    pub fn is_valid_on(&self, os: Os) -> bool {
        let accelerator_key_ok = !self.has_command_modifier() || accelerator_key(&self.key);
        accelerator_key_ok && !(os == Os::Other && self.primary && self.ctrl)
    }

    /// Canonical form used to detect collisions on one platform.
    #[cfg(test)]
    pub fn canonical(&self, os: Os) -> String {
        let control = self.ctrl || (os == Os::Other && self.primary);
        let command = os == Os::Mac && self.primary;
        format!(
            "{}{}{}{}{}",
            if command { "Cmd+" } else { "" },
            if control { "Ctrl+" } else { "" },
            if self.alt { "Alt+" } else { "" },
            if self.shift { "Shift+" } else { "" },
            self.key.to_uppercase()
        )
    }
}

fn is_valid_key(key: &str) -> bool {
    let mut chars = key.chars();
    match (chars.next(), chars.next()) {
        (Some(c), None) => c.is_ascii_graphic() && !c.is_ascii_lowercase(),
        _ => NAMED_KEYS.contains(&key) || is_function_key(key),
    }
}

fn is_function_key(key: &str) -> bool {
    key.strip_prefix('F')
        .and_then(|n| n.parse::<u8>().ok())
        .is_some_and(|n| (1..=12).contains(&n))
}

/// Keys a native accelerator supports (letters, digits, muda's punctuation, named keys).
fn accelerator_key(key: &str) -> bool {
    let mut chars = key.chars();
    match (chars.next(), chars.next()) {
        (Some(c), None) => c.is_ascii_alphanumeric() || ACCELERATOR_PUNCTUATION.contains(&c),
        _ => NAMED_KEYS.contains(&key) || is_function_key(key),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    fn all_actions() -> Vec<MenuAction> {
        let mut actions: Vec<MenuAction> = catalogue().unwrap().actions.keys().copied().collect();
        actions.sort_by_key(|a| action_id(*a));
        actions
    }

    #[test]
    fn catalogue_parses_and_has_every_title() {
        let cat = catalogue().unwrap();
        assert_eq!(
            cat.menus.len(),
            MenuSection::ALL.len(),
            "a menu title is missing"
        );
        assert_eq!(
            cat.windows.len(),
            WindowKind::ALL.len(),
            "a window title is missing"
        );
        assert_eq!(
            cat.shell.len(),
            ShellItem::ALL.len(),
            "a shell item title is missing"
        );
        for spec in cat.actions.values() {
            assert!(!spec.title.trim().is_empty());
        }
        assert_eq!(
            cat.window_title(WindowKind::Main),
            jade_core::brand::APP_NAME
        );
    }

    #[test]
    fn catalogue_rejects_unknown_actions() {
        let json = CATALOGUE_JSON.replace("\"openStats\"", "\"openNowhere\"");
        assert!(Catalogue::parse(&json).is_err());
    }

    /// DESIGN_SYSTEM §6: one table, valid and collision-free on both platforms.
    #[test]
    fn shortcuts_are_valid_and_unique_per_platform() {
        let cat = catalogue().unwrap();
        for os in [Os::Mac, Os::Other] {
            let mut seen: HashMap<String, MenuAction> = HashMap::new();
            for action in all_actions() {
                let Some(text) = cat.actions[&action].shortcut_for(os) else {
                    continue;
                };
                let shortcut = Shortcut::parse(text).unwrap();
                assert!(
                    shortcut.is_valid_on(os),
                    "{action:?}: {text} invalid on {os:?}"
                );
                if let Some(other) = seen.insert(shortcut.canonical(os), action) {
                    panic!("{action:?} and {other:?} share {text} on {os:?}");
                }
            }
        }
    }

    #[test]
    fn action_ids_round_trip() {
        let actions = all_actions();
        let ids: HashSet<String> = actions.iter().map(|a| action_id(*a)).collect();
        assert_eq!(ids.len(), actions.len());
        for action in actions {
            assert_eq!(action_from_id(&action_id(action)), Some(action));
        }
        assert_eq!(action_id(MenuAction::OpenAdd), "openAdd");
        assert_eq!(action_from_id("shell.quit"), None);
    }

    #[test]
    fn parses_shortcuts() {
        let s = Shortcut::parse("Mod+Shift+N").unwrap();
        assert!(s.primary && s.shift && !s.ctrl && !s.alt);
        assert_eq!(s.key, "N");
        assert_eq!(Shortcut::parse("Space").unwrap().key, "Space");
        assert_eq!(Shortcut::parse("Mod+-").unwrap().key, "-");
        assert!(Shortcut::parse("Mod+Mod+A").is_err());
        assert!(Shortcut::parse("Hyper+A").is_err());
        assert!(Shortcut::parse("Mod+n").is_err(), "letters are upper case");
        assert!(Shortcut::parse("Mod+").is_err());
        assert!(Shortcut::parse("F13").is_err());
    }

    #[test]
    fn accelerators_use_cmd_or_ctrl_and_skip_bare_keys() {
        let acc = |s: &str| Shortcut::parse(s).unwrap().accelerator();
        assert_eq!(acc("Mod+Shift+N").as_deref(), Some("CmdOrCtrl+Shift+N"));
        assert_eq!(acc("Mod+Ctrl+S").as_deref(), Some("CmdOrCtrl+Ctrl+S"));
        assert_eq!(acc("Mod+Backspace").as_deref(), Some("CmdOrCtrl+Backspace"));
        assert_eq!(acc("Mod+[").as_deref(), Some("CmdOrCtrl+["));
        assert_eq!(acc("Space"), None);
        assert_eq!(acc("Shift+V"), None);
        assert_eq!(acc("F1"), None);
        assert!(
            !Shortcut::parse("Mod+Ctrl+S")
                .unwrap()
                .is_valid_on(Os::Other)
        );
        assert!(!Shortcut::parse("Mod+*").unwrap().is_valid_on(Os::Mac));
    }

    /// KEYS-GUARD: a native accelerator takes the key before the page sees it, so a key a screen
    /// also uses has none; every other command shortcut keeps its own. Read from the shipped
    /// table, which `bus.test.ts` reads too: a key has one owner, never two and never none.
    #[test]
    fn keys_the_page_owns_have_no_accelerator_and_the_rest_do() {
        let cat = catalogue().unwrap();
        for os in [Os::Mac, Os::Other] {
            let mut page = Vec::new();
            for action in all_actions() {
                let Some(shortcut) = cat.shortcut(action, os) else {
                    continue;
                };
                if cat.actions[&action].page_key {
                    assert_eq!(cat.accelerator(action, os), None, "{action:?} on {os:?}");
                    page.push(action_id(action));
                } else {
                    assert_eq!(cat.accelerator(action, os), shortcut.accelerator());
                }
            }
            assert_eq!(
                page,
                [
                    "deleteNote",
                    "find",
                    "flagBlue",
                    "flagGreen",
                    "flagOrange",
                    "flagPink",
                    "flagPurple",
                    "flagRed",
                    "flagTurquoise",
                    "openBrowse",
                ],
                "{os:?}"
            );
        }
    }

    #[test]
    fn other_platforms_use_the_override() {
        let cat = catalogue().unwrap();
        let mac = cat.shortcut(MenuAction::ToggleSidebar, Os::Mac).unwrap();
        let other = cat.shortcut(MenuAction::ToggleSidebar, Os::Other).unwrap();
        assert!(mac.ctrl && mac.primary);
        assert!(other.alt && !other.ctrl);
    }
}
