//! Files dropped on a window that Import can't open (DROP-MEDIA).
//!
//! Tauri's native handler takes every file drop, so the page never sees one. The shell remembers
//! the files of each window's last drop and tells that window their names and the drop point; the
//! page asks for the ones a field takes by index. It never names a path, so it can only add files
//! of a drop on that very window, and each drop only once. That does not mean the user chose the
//! file by name: a link or `file://` address dragged from a web page may arrive as a dropped file
//! too, so that page can suggest which file. Only the user's drop adds it.

use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use jade_core::{AppError, AppErrorKind};
use serde::Serialize;
use specta::Type;
use tauri::{DragDropEvent, Manager, Runtime, State, WindowEvent};
use tauri_specta::Event;

use crate::events::FilesDroppedEvent;
use crate::profile::{AppState, with_col};

/// The largest media file a field takes, dropped or picked: it is held in memory whole. The page
/// reads it from the bindings. Also the reference's limit for one media file (rslib/src/sync/media/mod.rs:27).
pub const MAX_MEDIA_FILE_BYTES: u32 = 100 * 1024 * 1024;

/// What became of one dropped file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum DroppedMedia {
    /// In the media folder, under this name.
    Stored { name: String },
    /// Over `MAX_MEDIA_FILE_BYTES`.
    TooLarge,
    /// Not a file, unreadable, or not stored.
    Failed,
}

/// The files of each window's last drop, by window label. Tauri-managed.
#[derive(Debug, Default)]
pub struct DroppedFiles(Mutex<Inner>);

#[derive(Debug, Default)]
struct Inner {
    last_id: u32,
    drops: HashMap<String, (u32, Vec<PathBuf>)>,
}

impl DroppedFiles {
    /// Remembers the files of a drop on `window` that don't open Import by themselves, in
    /// place of its previous drop. `None` when nothing is left.
    fn offer(&self, window: &str, paths: &[PathBuf], x: i32, y: i32) -> Option<FilesDroppedEvent> {
        let files: Vec<PathBuf> = paths
            .iter()
            .filter(|p| !super::open::opens_import(p))
            .cloned()
            .collect();
        if files.is_empty() {
            return None;
        }
        let names = files.iter().map(|p| file_name(p)).collect();
        let mut inner = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        inner.last_id = inner.last_id.wrapping_add(1);
        let drop_id = inner.last_id;
        inner.drops.insert(window.to_owned(), (drop_id, files));
        Some(FilesDroppedEvent {
            drop_id,
            names,
            x,
            y,
        })
    }

    /// Hands over the files of `window`'s last drop, if it is still `drop_id`.
    fn take(&self, window: &str, drop_id: u32) -> Option<Vec<PathBuf>> {
        let mut inner = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if inner.drops.get(window)?.0 != drop_id {
            return None;
        }
        inner.drops.remove(window).map(|(_, files)| files)
    }
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// `on_window_event` hook: tells `window` which files were dropped on it, and where.
pub fn on_window_event<R: Runtime>(window: &tauri::Window<R>, event: &WindowEvent) {
    let WindowEvent::DragDrop(DragDropEvent::Drop {
        paths,
        position: at,
    }) = event
    else {
        return;
    };
    let Some(dropped) = window.try_state::<DroppedFiles>() else {
        return;
    };
    let (x, y) = (at.x.round() as i32, at.y.round() as i32);
    if let Some(event) = dropped.offer(window.label(), paths, x, y)
        && let Err(err) = event.emit_to(window, window.label())
    {
        eprintln!("files_dropped emit failed: {err}");
    }
}

/// Adds files of the calling window's last drop to the media folder: the ones at `indexes` of
/// `files_dropped`'s names. One answer per index.
#[tauri::command]
#[specta::specta]
pub async fn editor_add_dropped_media(
    window: tauri::Window,
    state: State<'_, AppState>,
    dropped: State<'_, DroppedFiles>,
    drop_id: u32,
    indexes: Vec<u32>,
) -> Result<Vec<DroppedMedia>, AppError> {
    add_dropped(&state, &dropped, window.label(), drop_id, &indexes).await
}

async fn add_dropped(
    state: &AppState,
    dropped: &DroppedFiles,
    window: &str,
    drop_id: u32,
    indexes: &[u32],
) -> Result<Vec<DroppedMedia>, AppError> {
    let files = dropped
        .take(window, drop_id)
        .ok_or_else(|| AppError::new(AppErrorKind::NotFound, "these dropped files are gone"))?;
    // Each file asks for the collection anew.
    let state = &state.pinned();
    let mut stored = Vec::with_capacity(indexes.len());
    for index in indexes {
        let path = usize::try_from(*index).ok().and_then(|i| files.get(i));
        stored.push(match path {
            Some(path) => add_file(state, path.clone())
                .await
                .unwrap_or(DroppedMedia::Failed),
            None => DroppedMedia::Failed,
        });
    }
    Ok(stored)
}

/// Reads a file, or `None` when it is over [`MAX_MEDIA_FILE_BYTES`].
fn read_file(path: &Path) -> Result<Option<Vec<u8>>, AppError> {
    let limit = u64::from(MAX_MEDIA_FILE_BYTES);
    let file = std::fs::File::open(path).map_err(unreadable)?;
    if file.metadata().map_err(unreadable)?.len() > limit {
        return Ok(None);
    }
    read_at_most(file, limit)
}

/// Reads all of `source`, or `None` when it is over `limit`, at most one byte past it: a file can grow after its
/// size was checked, and some files don't tell their size.
fn read_at_most(source: impl Read, limit: u64) -> Result<Option<Vec<u8>>, AppError> {
    let mut data = Vec::new();
    source
        .take(limit + 1)
        .read_to_end(&mut data)
        .map_err(unreadable)?;
    Ok((data.len() as u64 <= limit).then_some(data))
}

fn unreadable(err: std::io::Error) -> AppError {
    AppError::invalid_input(format!("could not read the file: {err}"))
}

/// Copies one file into the media folder. It is read before the collection is locked.
async fn add_file(state: &AppState, path: PathBuf) -> Result<DroppedMedia, AppError> {
    let name = file_name(&path);
    let data = state
        .run_blocking(move |_| {
            if !path.is_file() {
                return Err(AppError::invalid_input("not a file"));
            }
            read_file(&path)
        })
        .await?;
    let Some(data) = data else {
        return Ok(DroppedMedia::TooLarge);
    };
    let name = with_col(state, move |col| col.add_user_media_file(&name, &data)).await?;
    Ok(DroppedMedia::Stored { name })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{ProfileStore, store::tests::TempDir};
    use jade_core::time::{FixedClock, TimestampMillis};
    use std::sync::Arc;

    fn profile(dir: &TempDir) -> AppState {
        let state = AppState::new(
            ProfileStore::new(dir.path()).unwrap(),
            Arc::new(FixedClock::new(TimestampMillis(1_700_000_000_000))),
        );
        state.open_on_launch().unwrap();
        state
    }

    fn file(dir: &TempDir, name: &str, data: &[u8]) -> PathBuf {
        let path = dir.path().join(name);
        std::fs::write(&path, data).unwrap();
        path
    }

    fn add(
        state: &AppState,
        dropped: &DroppedFiles,
        window: &str,
        id: u32,
        indexes: &[u32],
    ) -> Result<Vec<DroppedMedia>, AppError> {
        tauri::async_runtime::block_on(add_dropped(state, dropped, window, id, indexes))
    }

    fn stored(name: &str) -> DroppedMedia {
        DroppedMedia::Stored {
            name: name.to_owned(),
        }
    }

    /// A drop to a real collection: the bytes land in its media folder under the name the core
    /// gives them, and only the files asked for are added.
    #[test]
    fn a_dropped_picture_is_stored_under_the_cores_name() {
        let (home, desk) = (TempDir::new("drop-home"), TempDir::new("drop-desk"));
        let state = profile(&home);
        state
            .with_col_blocking(|col| col.add_media_file("cat.png", b"another cat"))
            .unwrap();
        let dropped = DroppedFiles::default();
        let paths = [
            file(&desk, "cat.png", b"cat"),
            file(&desk, "notes.exe", b"no"),
            file(&desk, "meow.mp3", b"meow"),
        ];
        let event = dropped.offer("add", &paths, 12, 34).unwrap();
        assert_eq!(event.names, ["cat.png", "notes.exe", "meow.mp3"]);
        assert_eq!((event.x, event.y), (12, 34));

        let added = add(&state, &dropped, "add", event.drop_id, &[0, 2, 9]).unwrap();
        // A taken name with other content gets the content's SHA-1 (ANKI_ANALYSIS §15).
        let cat = "cat-9d989e8d27dc9e0ec3389fc855f142c3d40f0c50.png";
        assert_eq!(
            added,
            [stored(cat), stored("meow.mp3"), DroppedMedia::Failed]
        );
        state
            .with_col_blocking(|col| {
                assert_eq!(std::fs::read(col.media_file_path(cat)?).unwrap(), b"cat");
                assert!(!col.media_file_path("notes.exe")?.exists());
                Ok(())
            })
            .unwrap();
    }

    /// The profile is switched while the files are being stored: none goes into the other one's
    /// media folder.
    #[test]
    fn a_switch_between_two_files_ends_the_drop() {
        use std::time::Duration;

        let (home, desk) = (TempDir::new("drop-home6"), TempDir::new("drop-desk6"));
        let state = profile(&home);
        state.create("Other").unwrap();
        let dropped = Arc::new(DroppedFiles::default());
        let paths = [
            file(&desk, "cat.png", b"cat"),
            file(&desk, "dog.png", b"dog"),
        ];
        let id = dropped.offer("add", &paths, 0, 0).unwrap().drop_id;
        // The switch waits for this backup while it closes the first profile, and the files wait
        // for the switch.
        let backup = state
            .with_profile_blocking(|_, folder, col| col.start_backup(folder, true))
            .unwrap()
            .unwrap();
        let switch = {
            let state = state.clone();
            std::thread::spawn(move || state.open("Other"))
        };
        while !home.path().join("profiles/Other/collection.db").exists() {
            std::thread::sleep(Duration::from_millis(5));
        }
        let adding = {
            let (state, dropped) = (state.clone(), dropped.clone());
            std::thread::spawn(move || add(&state, &dropped, "add", id, &[0, 1]))
        };
        std::thread::sleep(Duration::from_millis(300));
        backup
            .run(&jade_core::progress::JobContext::none())
            .unwrap();
        switch.join().unwrap().unwrap();
        let added = adding.join().unwrap().unwrap();
        assert_eq!(added, [DroppedMedia::Failed, DroppedMedia::Failed]);
        state
            .with_col_blocking(|col| {
                for name in ["cat.png", "dog.png"] {
                    assert!(!col.media_file_path(name)?.exists(), "{name}");
                }
                Ok(())
            })
            .unwrap();
    }

    /// A dropped sound's tag reads back as its name, as for a picked file (MEDIA-NAMES).
    #[test]
    fn a_dropped_sound_gets_a_name_its_tag_can_carry() {
        let (home, desk) = (TempDir::new("drop-home5"), TempDir::new("drop-desk5"));
        let state = profile(&home);
        let dropped = DroppedFiles::default();
        let paths = [file(&desk, "song[1].mp3", b"song")];
        let id = dropped.offer("add", &paths, 0, 0).unwrap().drop_id;
        let added = add(&state, &dropped, "add", id, &[0]).unwrap();
        assert_eq!(added, [stored("song1.mp3")]);
    }

    /// A file over the limit is refused by its size and says so, and the files after it are still
    /// added.
    #[test]
    fn a_huge_file_adds_nothing_and_the_rest_goes_on() {
        let (home, desk) = (TempDir::new("drop-home4"), TempDir::new("drop-desk4"));
        let state = profile(&home);
        let dropped = DroppedFiles::default();
        let huge = desk.path().join("huge.mp4");
        std::fs::File::create(&huge)
            .unwrap()
            .set_len(u64::from(MAX_MEDIA_FILE_BYTES) + 1) // sparse
            .unwrap();
        let paths = [huge, file(&desk, "cat.png", b"cat")];
        let id = dropped.offer("add", &paths, 0, 0).unwrap().drop_id;
        assert_eq!(
            add(&state, &dropped, "add", id, &[0, 1]).unwrap(),
            [DroppedMedia::TooLarge, stored("cat.png")]
        );
    }

    /// A source that never ends stops one byte over the limit; exactly the limit is fine.
    #[test]
    fn reading_stops_at_the_limit() {
        let read = read_at_most(&b"12345"[..], 5).unwrap();
        assert_eq!(read.as_deref(), Some(&b"12345"[..]));
        assert_eq!(read_at_most(&b"123456"[..], 5).unwrap(), None);
        assert_eq!(read_at_most(std::io::repeat(0), 5).unwrap(), None);
    }

    /// Only the window it was dropped on may take a drop, once, and only its last one.
    #[test]
    fn a_drop_is_taken_once_by_its_own_window() {
        let (home, desk) = (TempDir::new("drop-home2"), TempDir::new("drop-desk2"));
        let state = profile(&home);
        let dropped = DroppedFiles::default();
        let paths = [file(&desk, "a.png", b"a")];
        let old = dropped.offer("add", &paths, 0, 0).unwrap().drop_id;
        let id = dropped.offer("add", &paths, 0, 0).unwrap().drop_id;
        for (window, id) in [("browse", id), ("add", old)] {
            let err = add(&state, &dropped, window, id, &[0]).unwrap_err();
            assert_eq!(err.kind, AppErrorKind::NotFound, "{window} {id}");
        }
        assert_eq!(
            add(&state, &dropped, "add", id, &[0]).unwrap(),
            [stored("a.png")]
        );
        assert!(add(&state, &dropped, "add", id, &[0]).is_err());
    }

    /// A deck file opens Import wherever it lands, so no field is offered it.
    #[test]
    fn packages_are_left_to_import_and_folders_add_nothing() {
        let (home, desk) = (TempDir::new("drop-home3"), TempDir::new("drop-desk3"));
        let state = profile(&home);
        let dropped = DroppedFiles::default();
        let deck = file(&desk, "Spanish.apkg", b"zip");
        assert_eq!(
            dropped.offer("add", std::slice::from_ref(&deck), 0, 0),
            None
        );
        assert_eq!(
            super::super::open::links_from_drop([deck.as_path()]).len(),
            1
        );

        let folder = desk.path().join("pictures.png");
        std::fs::create_dir(&folder).unwrap();
        let event = dropped.offer("add", &[deck, folder], 0, 0).unwrap();
        assert_eq!(event.names, ["pictures.png"]);
        assert_eq!(
            add(&state, &dropped, "add", event.drop_id, &[0]).unwrap(),
            [DroppedMedia::Failed]
        );
    }
}
