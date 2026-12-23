//! Window sizes and positions on Linux (WINDOW-LINUX). The window-state plugin reads a window's size
//! with its shadow and title bar (tao 0.37.3, linux/window.rs, the configure event) and gives it back
//! as the size without them (`gtk_window_resize`), so every window grew each time it opened. Here
//! both sides are GTK's own: `gtk_window_get_size` returns what `gtk_window_resize` takes. The
//! position is here too, because only the size tells whether a window still shows on a screen
//! (the plugin alone would test its top left corner). The plugin keeps maximized and full screen.
//!
//! Kept per window label, in a file of their own: the sizes in the plugin's file have already
//! grown and are not read.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::{Arc, Mutex, PoisonError};

use gtk::gdk::WindowState;
use gtk::prelude::{GtkWindowExt, WidgetExt};
use serde::{Deserialize, Serialize};
use tauri::plugin::TauriPlugin;
use tauri::{LogicalSize, Manager, PhysicalPosition, RunEvent, Runtime, Window, WindowEvent};

use super::windows::{label, spec};
use crate::commands::windows::WindowKind;

const FILE: &str = "window-sizes.json";

/// Width and height in logical pixels, as GTK counts them.
type Size = (i32, i32);

/// Where a window was, while it was neither maximized nor full screen.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
struct Place {
    size: Size,
    /// The top left corner in physical pixels. Wayland tells no window its position and ignores
    /// this one.
    at: (i32, i32),
}

#[derive(Default)]
struct Places(Mutex<BTreeMap<String, Place>>);

impl Places {
    fn with<T>(&self, f: impl FnOnce(&mut BTreeMap<String, Place>) -> T) -> T {
        f(&mut self.0.lock().unwrap_or_else(PoisonError::into_inner))
    }

    /// No file yet, or one that can't be read: every window has its default size.
    fn load(&self, dir: &Path) {
        let saved = std::fs::read(dir.join(FILE))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok());
        if let Some(saved) = saved {
            self.with(|places| *places = saved);
        }
    }

    fn save(&self, dir: &Path) -> std::io::Result<()> {
        let json = self.with(|places| serde_json::to_vec_pretty(places))?;
        std::fs::create_dir_all(dir)?;
        std::fs::write(dir.join(FILE), json)
    }
}

/// A screen in physical pixels, with its scale.
#[derive(Debug, Clone, Copy)]
struct Screen {
    at: (i32, i32),
    size: Size,
    scale: f64,
}

/// A saved size kept between the window's minimum and the largest screen.
fn fit(saved: Size, min: Size, screens: &[Screen]) -> Size {
    let logical = |s: &Screen| {
        let side = |px: i32| (f64::from(px) / s.scale) as i32;
        (side(s.size.0), side(s.size.1))
    };
    let (width, height) = screens
        .iter()
        .map(logical)
        .max_by_key(|(width, height)| i64::from(*width) * i64::from(*height))
        .unwrap_or((i32::MAX, i32::MAX));
    (
        saved.0.min(width).max(min.0),
        saved.1.min(height).max(min.1),
    )
}

/// Whether a window at `place` shows on `screen`, however little of it.
fn shows(place: Place, screen: &Screen) -> bool {
    let along = |at: i32, length: i32, from: i32, screen_length: i32| {
        let length = (f64::from(length) * screen.scale) as i32;
        at < from.saturating_add(screen_length) && at.saturating_add(length) > from
    };
    along(place.at.0, place.size.0, screen.at.0, screen.size.0)
        && along(place.at.1, place.size.1, screen.at.1, screen.size.1)
}

/// The default and the least size of the window with this label.
fn sizes_of(window: &str) -> Option<(Size, Size)> {
    let kind = WindowKind::ALL.into_iter().find(|k| label(*k) == window)?;
    let s = spec(kind);
    Some((
        (s.width as i32, s.height as i32),
        (s.min_width as i32, s.min_height as i32),
    ))
}

fn screens<R: Runtime>(window: &Window<R>) -> Vec<Screen> {
    let monitors = window.available_monitors().unwrap_or_default();
    let to_screen = |m: &tauri::Monitor| Screen {
        at: (m.position().x, m.position().y),
        size: (m.size().width as i32, m.size().height as i32),
        scale: m.scale_factor(),
    };
    monitors.iter().map(to_screen).collect()
}

/// Where the window is now, unless it is maximized or full screen: it then goes back to the place
/// the user gave it. The state is GTK's, since the window manager can change it without the app.
fn current<R: Runtime>(window: &Window<R>) -> Option<Place> {
    let gtk = window.gtk_window().ok()?;
    let state = gtk.window()?.state();
    if state.intersects(WindowState::MAXIMIZED | WindowState::FULLSCREEN) {
        return None;
    }
    let size = gtk.size();
    let at = window.outer_position().ok()?;
    (size.0 > 0 && size.1 > 0).then_some(Place {
        size,
        at: (at.x, at.y),
    })
}

/// A new window shows at its default size before it takes the saved one. If it is maximized in
/// between, the saved size is never seen: `waiting` keeps the default from replacing it.
fn worth_keeping(size: Size, default: Option<Size>, waiting: &mut bool) -> bool {
    if *waiting && Some(size) == default {
        return false;
    }
    *waiting = false;
    true
}

pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    let places = Arc::new(Places::default());
    let (loaded, ready, ended) = (Arc::clone(&places), Arc::clone(&places), places);
    tauri::plugin::Builder::new("window-sizes")
        .setup(move |app, _| {
            loaded.load(&app.path().app_config_dir()?);
            Ok(())
        })
        .on_window_ready(move |window| {
            let (default, min) = sizes_of(window.label()).unzip();
            let saved = ready.with(|places| places.get(window.label()).copied());
            if let Some(saved) = saved {
                let screens = screens(&window);
                let (width, height) = fit(saved.size, min.unwrap_or((1, 1)), &screens);
                let _ = window.set_size(LogicalSize::new(width, height));
                if screens.iter().any(|screen| shows(saved, screen)) {
                    let _ = window.set_position(PhysicalPosition::new(saved.at.0, saved.at.1));
                }
            }
            let waiting = Mutex::new(saved.is_some());
            let places = Arc::clone(&ready);
            let watched = window.clone();
            window.on_window_event(move |event| {
                if matches!(
                    event,
                    WindowEvent::Resized(_)
                        | WindowEvent::Moved(_)
                        | WindowEvent::CloseRequested { .. }
                ) && let Some(place) = current(&watched)
                    && worth_keeping(
                        place.size,
                        default,
                        &mut waiting.lock().unwrap_or_else(PoisonError::into_inner),
                    )
                {
                    places.with(|places| places.insert(watched.label().to_owned(), place));
                }
            });
        })
        .on_event(move |app, event| {
            if let RunEvent::Exit = event
                && let Err(err) = app
                    .path()
                    .app_config_dir()
                    .map_err(|err| err.to_string())
                    .and_then(|dir| ended.save(&dir).map_err(|err| err.to_string()))
            {
                eprintln!("could not save the window sizes: {err}");
            }
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::store::tests::TempDir;

    const SCREEN: Screen = Screen {
        at: (0, 0),
        size: (1400, 1000),
        scale: 1.0,
    };

    #[test]
    fn a_saved_size_stays_between_the_minimum_and_the_screen() {
        let min = (600, 480);
        assert_eq!(fit((760, 680), min, &[SCREEN]), (760, 680));
        assert_eq!(fit((1660, 1408), min, &[SCREEN]), (1400, 1000));
        assert_eq!(fit((10, -5), min, &[SCREEN]), (600, 480));
        // A screen smaller than the minimum, one with a scale, or none known.
        let small = Screen {
            size: (500, 400),
            ..SCREEN
        };
        assert_eq!(fit((760, 680), min, &[small]), (600, 480));
        let dense = Screen {
            size: (2800, 2000),
            scale: 2.0,
            ..SCREEN
        };
        assert_eq!(fit((1660, 1408), min, &[dense]), (1400, 1000));
        assert_eq!(fit((760, 680), min, &[]), (760, 680));
    }

    #[test]
    fn a_window_partly_off_a_screen_still_shows_on_it() {
        let place = |x, y| Place {
            size: (760, 680),
            at: (x, y),
        };
        for shown in [(0, 0), (-1, 100), (-759, 100), (1399, 999), (100, -679)] {
            assert!(shows(place(shown.0, shown.1), &SCREEN), "{shown:?}");
        }
        for gone in [(-760, 100), (1400, 100), (100, 1000), (100, -680)] {
            assert!(!shows(place(gone.0, gone.1), &SCREEN), "{gone:?}");
        }
        let second = Screen {
            at: (1400, 0),
            scale: 2.0,
            ..SCREEN
        };
        assert!(shows(place(1400, 0), &second));
        // At scale 2 the window is 1520 physical pixels wide.
        assert!(shows(place(-119, 0), &second));
        assert!(!shows(place(-120, 0), &second));
    }

    #[test]
    fn the_default_size_does_not_replace_a_saved_one_that_was_not_seen_yet() {
        let default = Some((760, 680));
        let mut waiting = true;
        assert!(!worth_keeping((760, 680), default, &mut waiting));
        // The saved size, or the one the window manager gave instead: from then on all count.
        assert!(worth_keeping((900, 700), default, &mut waiting));
        assert!(worth_keeping((760, 680), default, &mut waiting));
        // Nothing saved: the default counts at once.
        assert!(worth_keeping((760, 680), default, &mut false));
    }

    #[test]
    fn every_window_kind_has_its_own_sizes() {
        assert_eq!(sizes_of("main"), Some(((1200, 800), (900, 600))));
        assert_eq!(sizes_of("deck-options"), Some(((760, 680), (600, 480))));
        assert_eq!(sizes_of("unknown"), None);
    }

    #[test]
    fn places_come_back_from_the_file() {
        let dir = TempDir::new("window-sizes");
        let place = Place {
            size: (800, 700),
            at: (-20, 30),
        };
        let saved = Places::default();
        saved.with(|p| p.insert("add".to_owned(), place));
        saved.save(&dir.path().join("made")).unwrap();
        let loaded = Places::default();
        loaded.load(&dir.path().join("made"));
        assert_eq!(loaded.with(|p| p.get("add").copied()), Some(place));
    }

    #[test]
    fn a_missing_or_broken_file_means_default_sizes() {
        let dir = TempDir::new("window-sizes-broken");
        for content in [None, Some("{"), Some(r#"{"add":[800,700]}"#), Some("[]")] {
            if let Some(content) = content {
                std::fs::write(dir.path().join(FILE), content).unwrap();
            }
            let places = Places::default();
            places.load(dir.path());
            assert!(places.with(|p| p.is_empty()), "{content:?}");
        }
    }
}
