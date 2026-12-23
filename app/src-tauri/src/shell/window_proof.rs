//! Real-window proof that a window opened again on Linux has its menu bar, its shortcuts and its
//! size (WINDOW-LINUX): the app's own menu, window memory and `open_or_focus`, on empty pages.
//!
//! Ignored by default, since it needs a display. How to run it: `webrtc_proof.rs`, with
//! `test(/window_proof/)`.
#![cfg(target_os = "linux")]

use std::sync::mpsc::channel;
use std::time::{Duration, Instant};

use gtk::gdk::WindowState;
use gtk::prelude::*;
use tauri::utils::config::AppDirectoriesOverride;
use tauri::{AppHandle, Builder, LogicalSize, Manager, RunEvent, WebviewWindow, WindowEvent, Wry};

use super::windows::{label, on_loop, open_or_focus, spec};
use crate::commands::windows::WindowKind;
use crate::profile::store::tests::TempDir;

const KIND: WindowKind = WindowKind::DeckOptions;
/// Closed windows' addresses came back within 12 openings in most sessions of the app itself.
const MOST_OPENINGS: usize = 200;

/// Runs `test` beside the event loop of an app with Jade's menu and window memory.
fn with_app(test: impl FnOnce(&AppHandle<Wry>) + Send + 'static) {
    let dir = TempDir::new("window-proof");
    let mut context = tauri::test::mock_context::<Wry, _>(tauri::test::noop_assets());
    context.config_mut().identifier = "org.example.window-proof".to_owned();
    context.config_mut().app.app_directories_override =
        Some(AppDirectoriesOverride::Root(dir.path().to_path_buf()));
    let app = crate::window_memory(Builder::default().any_thread())
        .menu(super::menu::build)
        .build(context)
        .unwrap();
    let handle = app.handle().clone();
    let (done, result) = channel();
    std::thread::spawn(move || {
        let run = std::panic::AssertUnwindSafe(|| test(&handle));
        let _ = done.send(std::panic::catch_unwind(run));
        handle.exit(0);
    });
    app.run_return(|_, event| {
        // The last window closing must not end the app: the test opens another.
        if let RunEvent::ExitRequested {
            code: None, api, ..
        } = event
        {
            api.prevent_exit();
        }
    });
    if let Err(panic) = result.recv().unwrap() {
        std::panic::resume_unwind(panic);
    }
}

fn until(what: &str, mut ready: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(10);
    while !ready() {
        assert!(Instant::now() < end, "never saw {what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// Reads the GTK window on the event loop, the only thread allowed to.
fn on_gtk<T: Send + 'static>(
    app: &AppHandle<Wry>,
    read: impl FnOnce(&gtk::ApplicationWindow, &gtk::Box) -> T + Send + 'static,
) -> T {
    on_loop(app, |app| {
        let window = app.get_webview_window(label(KIND)).unwrap();
        read(
            &window.gtk_window().unwrap(),
            &window.default_vbox().unwrap(),
        )
    })
    .unwrap()
}

fn size(app: &AppHandle<Wry>) -> (i32, i32) {
    on_gtk(app, |window, _| window.size())
}

fn menu_bars(app: &AppHandle<Wry>) -> usize {
    on_gtk(app, |_, content| {
        let children = content.children();
        children.iter().filter(|c| c.is::<gtk::MenuBar>()).count()
    })
}

/// Whether Ctrl+K, the palette's shortcut, does something in the window.
fn shortcut_works(app: &AppHandle<Wry>) -> bool {
    on_gtk(app, |window, _| {
        let key = *gtk::gdk::keys::constants::k;
        gtk::accel_groups_activate(window, key, gtk::gdk::ModifierType::CONTROL_MASK)
    })
}

fn open(app: &AppHandle<Wry>) -> WebviewWindow<Wry> {
    let window = open_or_focus(app, KIND).unwrap();
    let handle = app.clone();
    until("the window on screen", move || {
        on_gtk(&handle, |window, _| window.is_mapped())
    });
    window
}

fn close(app: &AppHandle<Wry>, window: &WebviewWindow<Wry>) {
    window.close().unwrap();
    until("the window gone", || {
        app.get_webview_window(label(KIND)).is_none()
    });
}

#[test]
#[ignore = "opens real windows"]
fn a_window_at_a_closed_ones_address_has_its_menu() {
    with_app(|app| {
        let mut closed = std::collections::HashSet::new();
        for n in 1..=MOST_OPENINGS {
            let window = open(app);
            let address = on_gtk(app, |window, _| window.as_ptr() as usize);
            let again = !closed.insert(address);
            assert_eq!(
                menu_bars(app),
                1,
                "opening {n}, address used before: {again}"
            );
            until(&format!("Ctrl+K working in opening {n}"), || {
                shortcut_works(app)
            });
            close(app, &window);
            if again {
                println!("SUMMARY window menu: opening {n} had a closed window's address");
                return;
            }
        }
        panic!("NOT MEASURED: no address came back in {MOST_OPENINGS} openings");
    });
}

/// "Discard your changes?", then Keep Editing: the close was refused, and nothing is missing.
#[test]
#[ignore = "opens real windows"]
fn a_window_kept_open_keeps_its_menu() {
    with_app(|app| {
        let window = open(app);
        let (asked, was_asked) = channel();
        window.on_window_event(move |event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = asked.send(());
            }
        });
        for _ in 0..2 {
            window.close().unwrap();
            was_asked.recv_timeout(Duration::from_secs(10)).unwrap();
            assert_eq!(menu_bars(app), 1);
            until("Ctrl+K working", || shortcut_works(app));
        }
    });
}

fn state(app: &AppHandle<Wry>) -> WindowState {
    on_gtk(app, |window, _| window.window().map(|w| w.state())).unwrap_or_else(WindowState::empty)
}

/// Waits for a state only a window manager can give. False on X11 without one (CI's `xvfb-run`),
/// where there is nothing to measure.
fn given_by_the_window_manager(app: &AppHandle<Wry>, wanted: WindowState) -> bool {
    let end = Instant::now() + Duration::from_secs(10);
    while Instant::now() < end {
        if state(app).contains(wanted) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(
        on_gtk(app, |window, _| window.display().backend().is_x11()),
        "never {wanted:?}"
    );
    println!("SUMMARY window size: NOT MEASURED, no window manager for {wanted:?}");
    false
}

/// Opens the window, gives it a size of the user's and returns both.
fn open_resized(app: &AppHandle<Wry>) -> (WebviewWindow<Wry>, (i32, i32)) {
    let window = open(app);
    let given = (spec(KIND).width as i32 + 40, spec(KIND).height as i32 + 30);
    window.set_size(LogicalSize::new(given.0, given.1)).unwrap();
    until("the new size", || size(app) == given);
    (window, given)
}

/// The window shows at its default size before it is maximized again: that one must not replace
/// the user's, which only shows once the window is no longer maximized.
#[test]
#[ignore = "opens real windows"]
fn a_window_reopened_maximized_goes_back_to_the_size_the_user_gave_it() {
    with_app(|app| {
        let (mut window, given) = open_resized(app);
        window.maximize().unwrap();
        for _ in 0..4 {
            if !given_by_the_window_manager(app, WindowState::MAXIMIZED) {
                return;
            }
            std::thread::sleep(Duration::from_millis(500));
            close(app, &window);
            window = open(app);
        }
        assert!(given_by_the_window_manager(app, WindowState::MAXIMIZED));
        window.unmaximize().unwrap();
        until("the window's own state", || {
            !state(app).contains(WindowState::MAXIMIZED)
        });
        std::thread::sleep(Duration::from_millis(500));
        assert_eq!(size(app), given);
        close(app, &window);
        let _window = open(app);
        until("the size it was given", || size(app) == given);
    });
}

/// Full screen from the window manager, which the app didn't ask for and doesn't know of.
#[test]
#[ignore = "opens real windows"]
fn full_screen_from_the_window_manager_is_not_the_users_size() {
    with_app(|app| {
        let (window, given) = open_resized(app);
        on_gtk(app, |window, _| window.fullscreen());
        if !given_by_the_window_manager(app, WindowState::FULLSCREEN) {
            return;
        }
        std::thread::sleep(Duration::from_millis(500));
        close(app, &window);
        let _window = open(app);
        std::thread::sleep(Duration::from_millis(500));
        assert_eq!(size(app), given);
    });
}

#[test]
#[ignore = "opens real windows"]
fn a_window_opens_again_at_the_size_the_user_gave_it() {
    with_app(|app| {
        let window = open(app);
        let default = (spec(KIND).width as i32, spec(KIND).height as i32);
        until("the default size", || size(app) == default);
        close(app, &window);
        let window = open(app);
        // Any growth comes with the first configure events: give it the time to show.
        std::thread::sleep(Duration::from_millis(500));
        assert_eq!(size(app), default, "opened again");

        let given = (default.0 + 40, default.1 + 30);
        window.set_size(LogicalSize::new(given.0, given.1)).unwrap();
        until("the new size", || size(app) == given);
        close(app, &window);
        for n in 1..=3 {
            let window = open(app);
            until("the size it was given", || size(app) == given);
            std::thread::sleep(Duration::from_millis(500));
            assert_eq!(size(app), given, "opening {n} after the resize");
            close(app, &window);
        }
    });
}
