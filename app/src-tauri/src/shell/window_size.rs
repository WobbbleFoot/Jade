//! Window sizes on Linux (WINDOW-LINUX). The window-state plugin reads a window's size with its
//! shadow and title bar (tao 0.37.3, linux/window.rs, the configure event) and gives it back as the
//! size without them (`gtk_window_resize`), so every window grew each time it opened. Here both
//! sides are GTK's own: `gtk_window_get_size` returns what `gtk_window_resize` takes. The plugin
//! still keeps position, maximized and full screen.
//!
//! Sizes are kept per window label, in a file of their own: the ones in the plugin's file have
//! already grown and are not read.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::{Arc, Mutex, PoisonError};

use gtk::prelude::GtkWindowExt;
use tauri::plugin::TauriPlugin;
use tauri::{LogicalSize, Manager, RunEvent, Runtime, Window, WindowEvent};

use super::windows::{label, spec};
use crate::commands::windows::WindowKind;

const FILE: &str = "window-sizes.json";

/// Width and height in logical pixels, as GTK counts them.
type Size = (i32, i32);

#[derive(Default)]
struct Sizes(Mutex<BTreeMap<String, Size>>);

impl Sizes {
    fn with<T>(&self, f: impl FnOnce(&mut BTreeMap<String, Size>) -> T) -> T {
        f(&mut self.0.lock().unwrap_or_else(PoisonError::into_inner))
    }

    /// No file yet, or one that can't be read: every window has its default size.
    fn load(&self, dir: &Path) {
        let saved = std::fs::read(dir.join(FILE))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok());
        if let Some(saved) = saved {
            self.with(|sizes| *sizes = saved);
        }
    }

    fn save(&self, dir: &Path) -> std::io::Result<()> {
        let json = self.with(|sizes| serde_json::to_vec_pretty(sizes))?;
        std::fs::create_dir_all(dir)?;
        std::fs::write(dir.join(FILE), json)
    }
}

/// A saved size kept between the window's minimum and the largest screen.
fn fit(saved: Size, min: Size, screen: Option<Size>) -> Size {
    let (width, height) = screen.unwrap_or((i32::MAX, i32::MAX));
    (
        saved.0.min(width).max(min.0),
        saved.1.min(height).max(min.1),
    )
}

fn minimum(window: &str) -> Size {
    WindowKind::ALL
        .into_iter()
        .find(|kind| label(*kind) == window)
        .map_or((1, 1), |kind| {
            let spec = spec(kind);
            (spec.min_width as i32, spec.min_height as i32)
        })
}

fn largest_screen<R: Runtime>(window: &Window<R>) -> Option<Size> {
    let monitors = window.available_monitors().ok()?;
    monitors
        .iter()
        .map(|m| m.size().to_logical::<i32>(m.scale_factor()))
        .map(|size| (size.width, size.height))
        .max_by_key(|(width, height)| i64::from(*width) * i64::from(*height))
}

/// The size to remember: none while the window is maximized or full screen, so that it goes back
/// to the size the user gave it.
fn current<R: Runtime>(window: &Window<R>) -> Option<Size> {
    if window.is_maximized().ok()? || window.is_fullscreen().ok()? {
        return None;
    }
    let (width, height) = window.gtk_window().ok()?.size();
    (width > 0 && height > 0).then_some((width, height))
}

pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    let sizes = Arc::new(Sizes::default());
    let (loaded, ready, ended) = (Arc::clone(&sizes), Arc::clone(&sizes), sizes);
    tauri::plugin::Builder::new("window-sizes")
        .setup(move |app, _| {
            loaded.load(&app.path().app_config_dir()?);
            Ok(())
        })
        .on_window_ready(move |window| {
            if let Some(saved) = ready.with(|sizes| sizes.get(window.label()).copied()) {
                let (width, height) = fit(saved, minimum(window.label()), largest_screen(&window));
                let _ = window.set_size(LogicalSize::new(width, height));
            }
            let sizes = Arc::clone(&ready);
            let watched = window.clone();
            window.on_window_event(move |event| {
                if matches!(
                    event,
                    WindowEvent::Resized(_) | WindowEvent::CloseRequested { .. }
                ) && let Some(size) = current(&watched)
                {
                    sizes.with(|sizes| sizes.insert(watched.label().to_owned(), size));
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

    #[test]
    fn a_saved_size_stays_between_the_minimum_and_the_screen() {
        let screen = Some((1400, 1000));
        assert_eq!(fit((760, 680), (600, 480), screen), (760, 680));
        assert_eq!(fit((1660, 1408), (600, 480), screen), (1400, 1000));
        assert_eq!(fit((10, -5), (600, 480), screen), (600, 480));
        // A screen smaller than the minimum, or none known.
        assert_eq!(fit((760, 680), (600, 480), Some((500, 400))), (600, 480));
        assert_eq!(fit((760, 680), (600, 480), None), (760, 680));
    }

    #[test]
    fn every_window_kind_has_its_own_minimum() {
        assert_eq!(minimum("main"), (900, 600));
        assert_eq!(minimum("deck-options"), (600, 480));
        assert_eq!(minimum("unknown"), (1, 1));
    }

    #[test]
    fn sizes_come_back_from_the_file() {
        let dir = TempDir::new("window-sizes");
        let saved = Sizes::default();
        saved.with(|s| s.insert("add".to_owned(), (800, 700)));
        saved.save(&dir.path().join("made")).unwrap();
        let loaded = Sizes::default();
        loaded.load(&dir.path().join("made"));
        assert_eq!(loaded.with(|s| s.get("add").copied()), Some((800, 700)));
    }

    #[test]
    fn a_missing_or_broken_file_means_default_sizes() {
        let dir = TempDir::new("window-sizes-broken");
        for content in [None, Some("{"), Some(r#"{"add":[800]}"#), Some("[]")] {
            if let Some(content) = content {
                std::fs::write(dir.path().join(FILE), content).unwrap();
            }
            let sizes = Sizes::default();
            sizes.load(dir.path());
            assert!(sizes.with(|s| s.is_empty()), "{content:?}");
        }
    }
}
