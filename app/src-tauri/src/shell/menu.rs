//! The native menu bar (DESIGN_SYSTEM §6). The layout is plain data (tested on both platforms);
//! `build` turns it into a Tauri menu and `handle_menu_event` forwards every app action to the
//! frontend command bus as a typed `menu_action` event.
//!
//! macOS gets the full App/File/Edit/View/Go/Study/Window/Help bar; Linux the same minus the App
//! menu (About moves to Help, Settings to Edit, Quit to File). Windows has no native bar: its
//! in-window ••• menu is drawn by the frontend from the same catalogue, and the bus handles the
//! keyboard there.

use serde::Deserialize;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Manager, Runtime};
use tauri_specta::Event;

use super::Os;
use super::actions::{Catalogue, action_from_id, action_id, catalogue};
use super::windows::{label, open_or_focus, window_for_action};
use crate::commands::windows::WindowKind;
use crate::events::{MenuAction, MenuActionEvent};
use crate::features::Features;

/// Top-level menus and named submenus.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MenuSection {
    App,
    File,
    Edit,
    View,
    Go,
    Study,
    Flag,
    Window,
    Help,
}

impl MenuSection {
    #[cfg(test)]
    pub const ALL: [MenuSection; 9] = [
        MenuSection::App,
        MenuSection::File,
        MenuSection::Edit,
        MenuSection::View,
        MenuSection::Go,
        MenuSection::Study,
        MenuSection::Flag,
        MenuSection::Window,
        MenuSection::Help,
    ];
}

/// Items the shell handles itself where the OS has no predefined role (GTK has no Quit or
/// Close Window item), and Quit on every OS: the predefined Quit ends the app without letting
/// the main window sync first (SYNC-ON-CLOSE-P). Their menu ids are `shell.<name>`, which never
/// parse as a `MenuAction`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ShellItem {
    Quit,
    CloseWindow,
    Fullscreen,
}

impl ShellItem {
    pub const ALL: [ShellItem; 3] = [
        ShellItem::Quit,
        ShellItem::CloseWindow,
        ShellItem::Fullscreen,
    ];

    fn id(self) -> &'static str {
        match self {
            ShellItem::Quit => "shell.quit",
            ShellItem::CloseWindow => "shell.closeWindow",
            ShellItem::Fullscreen => "shell.fullscreen",
        }
    }

    fn from_id(id: &str) -> Option<ShellItem> {
        ShellItem::ALL.into_iter().find(|item| item.id() == id)
    }

    /// GTK has no Ctrl+Q / Ctrl+W roles, so the shell binds them itself.
    fn accelerator(self) -> &'static str {
        match self {
            ShellItem::Quit => "CmdOrCtrl+Q",
            ShellItem::CloseWindow => "CmdOrCtrl+W",
            ShellItem::Fullscreen => "F11",
        }
    }
}

/// OS-provided items (text editing, window management, app services).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Services,
    Hide,
    HideOthers,
    ShowAll,
    CloseWindow,
    Cut,
    Copy,
    Paste,
    SelectAll,
    Fullscreen,
    Minimize,
    Zoom,
    BringAllToFront,
}

/// One menu entry.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Item {
    Action(MenuAction),
    Shell(ShellItem),
    Role(Role),
    Separator,
    Submenu(MenuSection, Vec<Item>),
}

/// The menu bar for `os` with the features this build ships (`Os::Other` is the Linux bar;
/// Windows draws none, see [`has_native_menu_bar`]).
pub fn layout(os: Os) -> Vec<(MenuSection, Vec<Item>)> {
    layout_for(os, crate::features::shipped())
}

/// The menu bar for `os` with `features`: File › Sync (and so its accelerator) only while sync
/// is on (V1-HIDE-a); Help › Help and Keyboard Shortcuts only while their flags are on.
pub fn layout_for(os: Os, features: Features) -> Vec<(MenuSection, Vec<Item>)> {
    use Item::{Action as A, Role as R, Separator as Sep};
    use MenuAction::*;
    let mac = os == Os::Mac;

    let mut app = vec![A(About), Sep, A(OpenSettings), Sep];
    app.extend([
        R(Role::Services),
        Sep,
        R(Role::Hide),
        R(Role::HideOthers),
        R(Role::ShowAll),
    ]);
    app.extend([Sep, Item::Shell(ShellItem::Quit)]);

    let mut file = vec![
        A(OpenAdd),
        A(NewDeck),
        A(NewFilteredDeck),
        Sep,
        A(Import),
        A(Export),
    ];
    if features.sync {
        file.extend([Sep, A(Sync)]);
    }
    file.extend([Sep, A(SwitchProfile), A(CreateBackup), Sep]);
    file.extend([A(CheckDatabase), A(CheckMedia), A(EmptyCards), Sep]);
    if mac {
        file.push(R(Role::CloseWindow));
    } else {
        file.extend([
            Item::Shell(ShellItem::CloseWindow),
            Item::Shell(ShellItem::Quit),
        ]);
    }

    let mut edit = vec![
        A(Undo),
        A(Redo),
        Sep,
        R(Role::Cut),
        R(Role::Copy),
        R(Role::Paste),
    ];
    edit.extend([R(Role::SelectAll), Sep, A(Find)]);
    if !mac {
        edit.extend([Sep, A(OpenSettings)]);
    }

    let mut view = vec![A(ToggleSidebar), Sep, A(ZoomIn), A(ZoomOut), A(ZoomReset)];
    if mac {
        view.extend([Sep, R(Role::Fullscreen)]);
    } else {
        // Windows/Linux have no predefined fullscreen role: F11 is handled by the shell.
        view.extend([Sep, Item::Shell(ShellItem::Fullscreen)]);
    }

    let go = vec![
        A(GoBack),
        A(GoForward),
        Sep,
        A(GoToday),
        A(GoDecks),
        Sep,
        A(OpenMain),
        A(OpenBrowse),
        A(OpenNoteTypes),
        A(OpenStats),
        Sep,
        A(CommandPalette),
    ];

    let flags = [
        FlagRed,
        FlagOrange,
        FlagGreen,
        FlagBlue,
        FlagPink,
        FlagTurquoise,
        FlagPurple,
    ];
    let mut study = vec![A(StudyNow), A(CustomStudy), Sep, A(ShowAnswer)];
    study.extend([
        A(AnswerAgain),
        A(AnswerHard),
        A(AnswerGood),
        A(AnswerEasy),
        Sep,
    ]);
    study.extend([
        A(EditNote),
        Item::Submenu(MenuSection::Flag, flags.map(A).to_vec()),
    ]);
    study.extend([A(ToggleMark), Sep, A(BuryCard), A(BuryNote), A(SuspendCard)]);
    study.extend([
        A(SuspendNote),
        Sep,
        A(OpenCardInfo),
        A(OpenDeckOptions),
        A(ReplayAudio),
    ]);
    study.extend([A(RecordVoice), Sep, A(DeleteNote)]);

    let mut window = Vec::new();
    if mac {
        window.extend([R(Role::Minimize), R(Role::Zoom), Sep]);
    }
    // A-Q24: Browse and Statistics open in the main window; the Window menu lists only the
    // detached Browse window ("Open in New Window").
    window.push(A(OpenBrowseWindow));
    if mac {
        window.extend([Sep, R(Role::BringAllToFront)]);
    }

    // A-V1-GAPS: Help and Keyboard Shortcuts have no screen in v1, so they (and F1, Mod+/) are
    // left out while their flag is off.
    let mut help = Vec::new();
    if features.help {
        help.push(A(OpenHelp));
    }
    if features.shortcuts {
        help.push(A(ShowShortcuts));
    }
    help.push(A(ShowOnboarding));
    if !mac {
        help.extend([Sep, A(About)]);
    }

    let mut bar = Vec::new();
    if mac {
        bar.push((MenuSection::App, app));
    }
    bar.extend([
        (MenuSection::File, file),
        (MenuSection::Edit, edit),
        (MenuSection::View, view),
        (MenuSection::Go, go),
        (MenuSection::Study, study),
        (MenuSection::Window, window),
        (MenuSection::Help, help),
    ]);
    bar
}

/// Whether the running platform shows a native menu bar (DESIGN_SYSTEM §6).
pub const fn has_native_menu_bar() -> bool {
    !cfg!(target_os = "windows")
}

/// Builds the native menu bar for the running platform. Falls back to Tauri's default menu if
/// the compiled-in catalogue is invalid (prevented by the tests in `shell::actions`).
pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let cat = match catalogue() {
        Ok(cat) => cat,
        Err(err) => {
            eprintln!("{err}");
            return Menu::default(app);
        }
    };
    let os = Os::current();
    let menu = Menu::new(app)?;
    let mut kept = Kept::default();
    for (section, items) in layout(os) {
        menu.append(&submenu(app, cat, os, section, &items, &mut kept)?)?;
    }
    if let (Some(undo), Some(redo)) = (kept.undo, kept.redo) {
        app.manage(UndoMenu::new(undo, redo));
    }
    Ok(menu)
}

/// The Edit menu's Undo and Redo items while `build` makes them.
struct Kept<R: Runtime> {
    undo: Option<MenuItem<R>>,
    redo: Option<MenuItem<R>>,
}

impl<R: Runtime> Default for Kept<R> {
    fn default() -> Self {
        Kept {
            undo: None,
            redo: None,
        }
    }
}

/// The Edit menu's Undo and Redo items, kept so their text can name the change they would undo
/// ("Undo Answer Card"), as Anki's `update_undo_actions` does (qt/aqt/main.py:1277-1289)
/// (UNDO-MENU-LABEL). The items stay enabled: ⌘Z also carries a text field's own undo.
pub struct UndoMenu<R: Runtime> {
    undo: MenuItem<R>,
    redo: MenuItem<R>,
    /// The texts on show, so an unchanged pair is not sent to the OS menu again.
    shown: std::sync::Mutex<(String, String)>,
}

impl<R: Runtime> UndoMenu<R> {
    fn new(undo: MenuItem<R>, redo: MenuItem<R>) -> Self {
        let shown = (
            undo.text().unwrap_or_default(),
            redo.text().unwrap_or_default(),
        );
        UndoMenu {
            undo,
            redo,
            shown: std::sync::Mutex::new(shown),
        }
    }

    /// Shows `undo` and `redo` (already sanitized). Returns whether either text changed.
    fn set(&self, undo: String, redo: String) -> tauri::Result<bool> {
        // A poisoned lock only means an earlier set panicked mid-way: the texts are still usable.
        let mut shown = self.shown.lock().unwrap_or_else(|p| p.into_inner());
        let mut changed = false;
        if shown.0 != undo {
            self.undo.set_text(&undo)?;
            shown.0 = undo;
            changed = true;
        }
        if shown.1 != redo {
            self.redo.set_text(&redo)?;
            shown.1 = redo;
            changed = true;
        }
        Ok(changed)
    }
}

/// The longest label the menu shows; a longer one (a plugin's op name) is cut.
pub const MENU_LABEL_MAX_CHARS: usize = 120;

/// Makes text from the page safe as a native menu label: no control characters (no line breaks),
/// at most [`MENU_LABEL_MAX_CHARS`] characters, and `&` doubled so no OS reads it as a mnemonic.
pub fn sanitize_menu_label(text: &str) -> String {
    text.chars()
        .filter(|c| !c.is_control())
        .take(MENU_LABEL_MAX_CHARS)
        .collect::<String>()
        .trim()
        .replace('&', "&&")
}

/// Sets the Undo and Redo item texts (`menu_set_undo_labels`). Without a native menu bar
/// (Windows) there is nothing to set: the in-window menu reads its labels in the page. An empty
/// text falls back to the plain catalogue title ("Undo"). Returns whether anything changed.
pub fn set_undo_labels<R: Runtime>(
    app: &AppHandle<R>,
    undo: &str,
    redo: &str,
) -> Result<bool, jade_core::AppError> {
    let Some(menu) = app.try_state::<UndoMenu<R>>() else {
        return Ok(false);
    };
    let label = |text: &str, action: MenuAction| {
        let clean = sanitize_menu_label(text);
        if !clean.is_empty() {
            return Ok(clean);
        }
        catalogue()
            .map(|cat| cat.action_title(action))
            .map_err(|err| jade_core::AppError::internal(err.to_string()))
    };
    let undo = label(undo, MenuAction::Undo)?;
    let redo = label(redo, MenuAction::Redo)?;
    menu.set(undo, redo)
        .map_err(|err| jade_core::AppError::internal(format!("could not relabel Undo: {err}")))
}

fn submenu<R: Runtime>(
    app: &AppHandle<R>,
    cat: &Catalogue,
    os: Os,
    section: MenuSection,
    items: &[Item],
    kept: &mut Kept<R>,
) -> tauri::Result<Submenu<R>> {
    let sub = Submenu::new(app, cat.menu_title(section), true)?;
    for item in items {
        match item {
            Item::Action(action) => {
                let accelerator = cat.shortcut(*action, os).and_then(|s| s.accelerator());
                let title = cat.action_title(*action);
                let entry = MenuItem::with_id(
                    app,
                    action_id(*action),
                    title,
                    true,
                    accelerator.as_deref(),
                )?;
                match action {
                    MenuAction::Undo => kept.undo = Some(entry.clone()),
                    MenuAction::Redo => kept.redo = Some(entry.clone()),
                    _ => {}
                }
                sub.append(&entry)?;
            }
            Item::Shell(item) => {
                let title = cat.shell_title(*item);
                let accelerator = Some(item.accelerator());
                sub.append(&MenuItem::with_id(
                    app,
                    item.id(),
                    title,
                    true,
                    accelerator,
                )?)?;
            }
            Item::Role(role) => sub.append(&predefined(app, *role)?)?,
            Item::Separator => sub.append(&PredefinedMenuItem::separator(app)?)?,
            Item::Submenu(inner, items) => {
                sub.append(&submenu(app, cat, os, *inner, items, kept)?)?
            }
        }
    }
    Ok(sub)
}

fn predefined<R: Runtime>(app: &AppHandle<R>, role: Role) -> tauri::Result<PredefinedMenuItem<R>> {
    match role {
        Role::Services => PredefinedMenuItem::services(app, None),
        Role::Hide => PredefinedMenuItem::hide(app, None),
        Role::HideOthers => PredefinedMenuItem::hide_others(app, None),
        Role::ShowAll => PredefinedMenuItem::show_all(app, None),
        Role::CloseWindow => PredefinedMenuItem::close_window(app, None),
        Role::Cut => PredefinedMenuItem::cut(app, None),
        Role::Copy => PredefinedMenuItem::copy(app, None),
        Role::Paste => PredefinedMenuItem::paste(app, None),
        Role::SelectAll => PredefinedMenuItem::select_all(app, None),
        Role::Fullscreen => PredefinedMenuItem::fullscreen(app, None),
        Role::Minimize => PredefinedMenuItem::minimize(app, None),
        Role::Zoom => PredefinedMenuItem::maximize(app, None),
        Role::BringAllToFront => PredefinedMenuItem::bring_all_to_front(app, None),
    }
}

/// Where a menu click goes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Route {
    /// Emit `menu_action` to this window's command bus.
    Emit {
        window: String,
        action: MenuAction,
    },
    /// No window can receive it: open (or focus) a window natively instead.
    Open(WindowKind),
    Shell(ShellItem),
    Ignore,
}

/// Routes a menu id given the focused window and the open windows (pure, for tests).
pub fn route(id: &str, focused: Option<&str>, has_main: bool) -> Route {
    if let Some(item) = ShellItem::from_id(id) {
        return Route::Shell(item);
    }
    let Some(action) = action_from_id(id) else {
        return Route::Ignore;
    };
    match (focused, window_for_action(action)) {
        (Some(window), _) => Route::Emit {
            window: window.to_owned(),
            action,
        },
        (None, Some(kind)) => Route::Open(kind),
        (None, None) if has_main => Route::Emit {
            window: label(WindowKind::Main).to_owned(),
            action,
        },
        // Nothing open (macOS keeps the app alive): bring the main window back first.
        (None, None) => Route::Open(WindowKind::Main),
    }
}

/// `on_menu_event` handler: forwards app actions to the focused window's bus.
pub fn handle_menu_event<R: Runtime>(app: &AppHandle<R>, id: &str) {
    let windows = app.webview_windows();
    let focused = windows
        .iter()
        .find(|(_, window)| window.is_focused().unwrap_or(false))
        .map(|(label, _)| label.as_str());
    let has_main = windows.contains_key(label(WindowKind::Main));
    let result = match route(id, focused, has_main) {
        Route::Emit { window, action } => MenuActionEvent { action }.emit_to(app, window.as_str()),
        Route::Open(kind) => open_or_focus(app, kind).map(|_| ()),
        Route::Shell(ShellItem::Quit) => super::close::request_quit(app).map(|_| ()),
        Route::Shell(ShellItem::CloseWindow) => match focused.and_then(|l| windows.get(l)) {
            Some(window) => window.close(),
            None => Ok(()),
        },
        Route::Shell(ShellItem::Fullscreen) => match focused.and_then(|l| windows.get(l)) {
            Some(window) => window
                .is_fullscreen()
                .and_then(|on| window.set_fullscreen(!on)),
            None => Ok(()),
        },
        Route::Ignore => Ok(()),
    };
    if let Err(err) = result {
        eprintln!("menu item {id:?} failed: {err}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn actions_in(items: &[Item], out: &mut Vec<MenuAction>) {
        for item in items {
            match item {
                Item::Action(action) => out.push(*action),
                Item::Submenu(_, inner) => actions_in(inner, out),
                _ => {}
            }
        }
    }

    /// "Every menu item reaches the frontend bus": every catalogue action sits in the menu bar
    /// exactly once on each platform, unless its feature is switched off in this build
    /// (V1-HIDE-a: Sync), and every placed action routes to a `menu_action` emit. Checked for
    /// the shipped features and, as the twin that keeps the switched-off items honest, all on.
    #[test]
    fn every_action_is_in_the_menu_bar_once() {
        for features in [Features::ALL_ON, crate::features::shipped()] {
            every_action_is_in_the_menu_bar_once_with(features);
        }
    }

    /// V1 ships without sync: no Sync item (and so no ⌘⇧Y accelerator) in any native bar.
    #[test]
    fn no_sync_item_while_sync_is_off() {
        for os in [Os::Mac, Os::Other] {
            for features in [
                Features::ALL_OFF,
                Features {
                    plugins: true,
                    ..Features::ALL_OFF
                },
            ] {
                let mut placed = Vec::new();
                for (_, items) in layout_for(os, features) {
                    actions_in(&items, &mut placed);
                }
                assert!(!placed.contains(&MenuAction::Sync), "{os:?} {features:?}");
                assert!(placed.contains(&MenuAction::SwitchProfile), "{os:?}");
            }
            assert_eq!(layout(os), layout_for(os, crate::features::shipped()));
        }
    }

    /// A-V1-GAPS: with help and shortcuts off, neither item (and so neither F1 nor Mod+/) is in
    /// any native bar; with them on each is placed once; each flag works alone.
    #[test]
    fn no_help_or_shortcuts_while_off() {
        let placed_in = |os, features| {
            let mut placed = Vec::new();
            for (_, items) in layout_for(os, features) {
                actions_in(&items, &mut placed);
            }
            placed
        };
        for os in [Os::Mac, Os::Other] {
            let off = placed_in(os, Features::ALL_OFF);
            assert!(!off.contains(&MenuAction::OpenHelp), "{os:?}");
            assert!(!off.contains(&MenuAction::ShowShortcuts), "{os:?}");
            assert!(off.contains(&MenuAction::ShowOnboarding), "{os:?}");
            let help_only = placed_in(
                os,
                Features {
                    help: true,
                    ..Features::ALL_OFF
                },
            );
            assert!(help_only.contains(&MenuAction::OpenHelp), "{os:?}");
            assert!(!help_only.contains(&MenuAction::ShowShortcuts), "{os:?}");
            let keys_only = placed_in(
                os,
                Features {
                    shortcuts: true,
                    ..Features::ALL_OFF
                },
            );
            assert!(!keys_only.contains(&MenuAction::OpenHelp), "{os:?}");
            assert!(keys_only.contains(&MenuAction::ShowShortcuts), "{os:?}");
            let on = placed_in(os, Features::ALL_ON);
            for action in [MenuAction::OpenHelp, MenuAction::ShowShortcuts] {
                assert_eq!(on.iter().filter(|a| **a == action).count(), 1, "{os:?}");
            }
            // The shipped bar leaves both out too.
            assert!(!placed_in(os, crate::features::shipped()).contains(&MenuAction::OpenHelp));
        }
    }

    fn every_action_is_in_the_menu_bar_once_with(features: Features) {
        let cat = catalogue().unwrap();
        let gated = |action: &MenuAction| match action {
            MenuAction::Sync => !features.sync,
            MenuAction::OpenHelp => !features.help,
            MenuAction::ShowShortcuts => !features.shortcuts,
            _ => false,
        };
        for os in [Os::Mac, Os::Other] {
            let mut placed = Vec::new();
            for (_, items) in layout_for(os, features) {
                actions_in(&items, &mut placed);
            }
            let mut counts: HashMap<MenuAction, usize> = HashMap::new();
            for action in &placed {
                *counts.entry(*action).or_default() += 1;
            }
            for action in cat.actions.keys() {
                let want = if gated(action) { None } else { Some(&1) };
                assert_eq!(
                    counts.get(action),
                    want,
                    "{action:?} placement on {os:?} with {features:?}"
                );
            }
            let gated_count = cat.actions.keys().filter(|a| gated(a)).count();
            assert_eq!(
                counts.len(),
                cat.actions.len() - gated_count,
                "layout has uncatalogued actions"
            );
            for action in placed {
                let id = action_id(action);
                assert_eq!(
                    route(&id, Some("browse"), true),
                    Route::Emit {
                        window: "browse".into(),
                        action
                    }
                );
            }
        }
    }

    /// A-Q24: the Window menu lists detached windows only; Statistics is a main-window screen.
    #[test]
    fn window_menu_does_not_list_stats() {
        for os in [Os::Mac, Os::Other] {
            let layout = layout(os);
            let (_, window) = layout
                .iter()
                .find(|(s, _)| *s == MenuSection::Window)
                .unwrap();
            let mut placed = Vec::new();
            actions_in(window, &mut placed);
            assert!(!placed.contains(&MenuAction::OpenStats), "{os:?}");
            // A-Q24 (owner-approved test update, 2026-11-29): the Window menu lists only the
            // detached Browse window.
            assert!(placed.contains(&MenuAction::OpenBrowseWindow), "{os:?}");
            assert_eq!(
                route("openStats", None, true),
                Route::Emit {
                    window: "main".into(),
                    action: MenuAction::OpenStats
                }
            );
        }
    }

    #[test]
    fn mac_has_the_full_bar_and_linux_drops_the_app_menu() {
        let names = |os| layout(os).into_iter().map(|(s, _)| s).collect::<Vec<_>>();
        use MenuSection::*;
        assert_eq!(
            names(Os::Mac),
            vec![App, File, Edit, View, Go, Study, Window, Help]
        );
        assert_eq!(
            names(Os::Other),
            vec![File, Edit, View, Go, Study, Window, Help]
        );
        let linux_file = &layout(Os::Other)[0].1;
        assert!(linux_file.contains(&Item::Shell(ShellItem::Quit)));
        assert_eq!(ShellItem::Fullscreen.accelerator(), "F11");
        let flat = |os| {
            layout(os)
                .into_iter()
                .flat_map(|(_, i)| i)
                .collect::<Vec<_>>()
        };
        assert!(flat(Os::Other).contains(&Item::Shell(ShellItem::Fullscreen)));
        assert!(flat(Os::Mac).contains(&Item::Role(Role::Fullscreen)));
        assert!(!flat(Os::Mac).contains(&Item::Shell(ShellItem::Fullscreen)));
    }

    /// A-Q24: the Window menu has exactly one app entry, the detached Browse window.
    #[test]
    fn window_menu_lists_only_the_detached_browse_window() {
        for os in [Os::Mac, Os::Other] {
            let bar = layout(os);
            let (_, items) = bar.iter().find(|(s, _)| *s == MenuSection::Window).unwrap();
            let mut actions = Vec::new();
            actions_in(items, &mut actions);
            assert_eq!(actions, vec![MenuAction::OpenBrowseWindow], "{os:?}");
        }
    }

    #[test]
    fn routes_without_a_focused_window() {
        assert_eq!(
            route("openBrowseWindow", None, true),
            Route::Open(WindowKind::Browse)
        );
        assert_eq!(
            route("studyNow", None, true),
            Route::Emit {
                window: "main".into(),
                action: MenuAction::StudyNow
            }
        );
        assert_eq!(
            route("studyNow", None, false),
            Route::Open(WindowKind::Main)
        );
        assert_eq!(
            route("shell.quit", Some("main"), true),
            Route::Shell(ShellItem::Quit)
        );
        assert_eq!(route("not-an-action", Some("main"), true), Route::Ignore);
    }

    /// SYNC-ON-CLOSE-P: Quit is the shell's own item on every OS (never the predefined role,
    /// which ends the app without asking the main window), once, titled with the product name.
    #[test]
    fn quit_is_a_shell_item_on_every_os_and_names_the_app() {
        fn flatten(items: &[Item], out: &mut Vec<Item>) {
            for item in items {
                if let Item::Submenu(_, inner) = item {
                    flatten(inner, out);
                }
                out.push(item.clone());
            }
        }
        for os in [Os::Mac, Os::Other] {
            let mut all = Vec::new();
            for (_, items) in layout(os) {
                flatten(&items, &mut all);
            }
            let quits = all
                .iter()
                .filter(|i| **i == Item::Shell(ShellItem::Quit))
                .count();
            assert_eq!(quits, 1, "{os:?}");
            assert!(
                !all.iter()
                    .any(|i| matches!(i, Item::Role(r) if format!("{r:?}") == "Quit")),
                "{os:?} still has the predefined Quit"
            );
        }
        let title = catalogue().unwrap().shell_title(ShellItem::Quit);
        assert!(title.contains(jade_core::brand::APP_NAME), "{title}");
        assert_eq!(ShellItem::Quit.accelerator(), "CmdOrCtrl+Q");
    }

    /// UNDO-MENU-LABEL: `build` keeps the Edit menu's Undo and Redo items, so the page can name
    /// the change they would undo; an empty text is the plain title again, and an unchanged pair
    /// is not sent to the OS menu twice.
    // muda builds a real menu here, and on macOS a `muda::Menu` may only be created on the main
    // thread, which a test thread is not (CI 50289036598). Linux and Windows run it.
    #[cfg(not(target_os = "macos"))]
    #[test]
    fn undo_items_are_retained_for_relabel() {
        let app = tauri::test::mock_builder()
            .build(crate::app_context())
            .unwrap();
        let handle = app.handle();
        let _menu = build(handle).unwrap();
        let kept = handle.try_state::<UndoMenu<tauri::test::MockRuntime>>();
        let kept = kept.expect("build keeps the Undo and Redo items");
        assert_eq!(kept.undo.text().unwrap(), "Undo");
        assert_eq!(kept.redo.text().unwrap(), "Redo");

        assert!(set_undo_labels(handle, "Undo Answer Card", "Redo Bury").unwrap());
        assert_eq!(kept.undo.text().unwrap(), "Undo Answer Card");
        assert_eq!(kept.redo.text().unwrap(), "Redo Bury");
        assert!(!set_undo_labels(handle, "Undo Answer Card", "Redo Bury").unwrap());

        assert!(set_undo_labels(handle, "", "").unwrap());
        assert_eq!(kept.undo.text().unwrap(), "Undo");
        assert_eq!(kept.redo.text().unwrap(), "Redo");
    }

    /// Without a menu bar (Windows) there is nothing to relabel, and that is not an error.
    #[test]
    fn relabel_without_a_menu_is_a_no_op() {
        let app = tauri::test::mock_builder()
            .build(crate::app_context())
            .unwrap();
        assert!(!set_undo_labels(app.handle(), "Undo Bury", "Redo").unwrap());
    }

    #[test]
    fn sanitize_menu_label_strips_controls_caps_and_escapes_mnemonics() {
        assert_eq!(sanitize_menu_label("Undo Bury"), "Undo Bury");
        assert_eq!(sanitize_menu_label("Undo\nBury\u{0}\t"), "UndoBury");
        assert_eq!(
            sanitize_menu_label("Undo Find & Replace"),
            "Undo Find && Replace"
        );
        assert_eq!(sanitize_menu_label("  Undo  "), "Undo");
        let long = "x".repeat(500);
        assert_eq!(
            sanitize_menu_label(&long).chars().count(),
            MENU_LABEL_MAX_CHARS
        );
        // Cut by characters, not bytes: never in the middle of one.
        let wide = "é".repeat(500);
        assert_eq!(
            sanitize_menu_label(&wide).chars().count(),
            MENU_LABEL_MAX_CHARS
        );
    }

    #[test]
    fn shell_ids_round_trip() {
        for item in ShellItem::ALL {
            assert_eq!(ShellItem::from_id(item.id()), Some(item));
            assert_eq!(action_from_id(item.id()), None);
        }
    }
}
