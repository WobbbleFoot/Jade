//! What the user sees when the data moves to the folders of the new app id (BRAND-JADE-b2). The
//! move itself is `profile::migrate`.
//!
//! It runs first in `run()`, before Tauri, the web view, the window state or single-instance can
//! create any of those folders. So no window of the app exists yet, and what must be said is said
//! in native dialogs:
//!
//! - A move that takes longer than a moment: a notice, shown by a second process of this program
//!   ([`NOTICE_ARG`]) that ends with the move. The first one is busy copying, and an event loop can
//!   only run once in a process.
//! - A move that failed: why, where the data still is, and what to do. Then the app ends. It never
//!   starts on an empty folder.
//! - Where the old data still is: once, over the running app ([`tell`]). Either it was moved and is
//!   a copy now, which only the user deletes, or it was left alone because this version already has
//!   profiles of its own.
//!
//! Like the menu's titles, the words are the English catalogue.

use std::io;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::thread::JoinHandle;
use std::time::Duration;

use jade_core::AppError;
use jade_core::brand::{APP_ID, APP_NAME};
use jade_core::time::SystemClock;
use tauri::{AppHandle, Runtime};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

use crate::profile::migrate::{
    BaseDirs, Hooks, News, Os, Outcome, Report, at_start, news, reason, settle,
};

/// Makes this program show the notice and nothing else.
const NOTICE_ARG: &str = "--moving-data-notice";
/// A move that is done before this shows nothing.
const PATIENCE: Duration = Duration::from_secs(1);

/// The first thing the app does: moves the data of the previous version, once. Doesn't return
/// when that failed. Returns what the user has to hear when the app runs ([`tell`]).
pub fn move_data() -> Option<News> {
    if std::env::args_os().nth(1).is_some_and(|a| a == NOTICE_ARG) {
        show_notice();
    }
    let os = Os::current();
    let base = match BaseDirs::from_system() {
        Ok(base) => base,
        Err(err) => {
            // Without them Tauri finds no folder for the profiles either, and says so.
            eprintln!("could not look for older data: {}", err.message);
            return None;
        }
    };
    match at_start(os, &base, APP_ID, &SystemClock, &Hooks::core(), || {
        Notice::start(PATIENCE, notice_process)
    }) {
        Ok(report) => log(&report),
        Err(err) => {
            eprintln!("could not move the data: {err:?}");
            show_and_exit(why_not(&err), MessageDialogKind::Error, 1);
        }
    }
    news(os, &base, APP_ID)
}

/// No logger yet; stderr as everywhere in the shell.
fn log(report: &Report) {
    for root in &report.roots {
        let (old, new) = (root.old.display(), root.new.display());
        match &root.outcome {
            Outcome::Migrated { files, bytes, .. } => {
                eprintln!("copied {files} files ({bytes} bytes) from {old} to {new}");
            }
            // Window sizes or the web view's own store: the app starts without them.
            Outcome::Failed(err) => eprintln!("could not copy {old} to {new}: {}", err.message),
            Outcome::Absent | Outcome::BothExist => {}
        }
        if let Some(aside) = &root.set_aside {
            eprintln!("{new} had no profile; it is {} now", aside.display());
        }
    }
}

/// Over the running app: where the old data still is.
pub fn tell<R: Runtime>(app: &AppHandle<R>, news: News) {
    let words = news_words(&news);
    let ok = "OK".to_owned();
    let buttons = match news {
        // Closing the dialog counts as the second one.
        News::Moved(_) => MessageDialogButtons::OkCancelCustom("Show in Folder".into(), ok),
        News::LeftAlone(_) => MessageDialogButtons::OkCustom(ok),
    };
    let handle = app.clone();
    app.dialog()
        .message(words.body)
        .title(words.title)
        .kind(MessageDialogKind::Info)
        .buttons(buttons)
        .show(move |first| {
            if let Err(err) = settle(&news) {
                eprintln!("the older data will be mentioned again: {}", err.message);
            }
            if first
                && let News::Moved(data) = &news
                && let Err(err) = handle.opener().reveal_item_in_dir(&data.old)
            {
                eprintln!("could not show {}: {err}", data.old.display());
            }
        });
}

// ---------------------------------------------------------------------------------------------
// The words
// ---------------------------------------------------------------------------------------------

#[derive(Debug, PartialEq, Eq)]
struct Words {
    title: String,
    body: String,
}

fn moving_words() -> Words {
    Words {
        title: "Moving your data to its new place…".into(),
        body: format!(
            "This happens only once and can take a few minutes. {APP_NAME} opens by itself when \
             it is done."
        ),
    }
}

fn news_words(news: &News) -> Words {
    match news {
        News::Moved(data) => Words {
            title: "Your data has moved".into(),
            body: format!(
                "{APP_NAME} now keeps your cards in a new folder. The old folder is still there, \
                 as a copy:\n{}\n\n{APP_NAME} doesn't use it any more. When you have seen that \
                 all your cards are here, you can delete it.",
                data.old.display(),
            ),
        },
        News::LeftAlone(data) => Words {
            title: format!("{APP_NAME} found older data"),
            body: format!(
                "There are cards from an older version in:\n{}\n\nThey were left as they are, \
                 because {APP_NAME} already has cards in:\n{}\n\nTo use the older ones instead, \
                 close {APP_NAME}, rename the second folder, and open {APP_NAME} again.",
                data.old.display(),
                data.new.display(),
            ),
        },
    }
}

/// Why the data could not be moved, what to do, and where it still is.
fn why_not(err: &AppError) -> Words {
    let detail = |key: &str| {
        let details = err.details.as_ref()?;
        Some(details.get(key)?.as_str()?.to_owned())
    };
    let path = detail("path").unwrap_or_default();
    let again = format!("then open {APP_NAME} again.");
    let why = match detail("reason").as_deref() {
        Some(reason::IN_USE) => {
            format!("An older version of the app is still open. Close it, {again}")
        }
        Some(reason::NO_SPACE) => {
            let needed = err.details.as_ref().and_then(|d| d["needed"].as_u64());
            let needed = needed.map_or(String::new(), |bytes| {
                format!(" {APP_NAME} needs {} for the move.", size(bytes))
            });
            format!("There isn't enough free space on the disk.{needed} Make room, {again}")
        }
        Some(reason::NO_ACCESS) => format!(
            "{APP_NAME} isn't allowed to use this place:\n{path}\n\nMake sure that the disk isn't \
             read-only and that the folder is yours, {again}"
        ),
        Some(reason::NOT_CONNECTED) => {
            format!("This is on a disk that isn't connected:\n{path}\n\nConnect the disk, {again}")
        }
        Some(reason::LINK) => format!(
            "This is a link, and {APP_NAME} can't move it:\n{path}\n\nPut the real file or folder \
             in its place, {again}"
        ),
        Some(reason::NEW_IS_LINK) => {
            format!("This is a link that leads to no cards:\n{path}\n\nRemove the link, {again}")
        }
        _ => format!(
            "Restart the computer, {again} If this message comes back, this is what went \
             wrong:\n{}",
            err.message
        ),
    };
    let safe = detail("oldPath").map_or(String::new(), |old| {
        format!("\n\nYour cards are safe. Nothing in the old folder was changed:\n{old}")
    });
    Words {
        title: format!("{APP_NAME} couldn't move your data"),
        body: format!("{why}{safe}"),
    }
}

/// Rounded up, in the units file managers use.
fn size(bytes: u64) -> String {
    const MB: u64 = 1_000_000;
    if bytes < 1000 * MB {
        format!("{} MB", bytes.div_ceil(MB))
    } else {
        let tenths = bytes.div_ceil(100 * MB);
        format!("{}.{} GB", tenths / 10, tenths % 10)
    }
}

// ---------------------------------------------------------------------------------------------
// The dialogs before the app
// ---------------------------------------------------------------------------------------------

/// Shows a dialog without the app, then ends the process.
fn show_and_exit(words: Words, kind: MessageDialogKind, code: i32) -> ! {
    let mut context = crate::app_context::<tauri::Wry>();
    // No window: its web view would create the new folder.
    context.config_mut().app.windows.clear();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(move |app| {
            // The notice is not a second app in the Dock.
            #[cfg(target_os = "macos")]
            if code == 0 {
                app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            }
            let handle = app.handle().clone();
            app.dialog()
                .message(words.body)
                .title(words.title)
                .kind(kind)
                .buttons(MessageDialogButtons::OkCustom("OK".into()))
                .show(move |_| handle.exit(code));
            Ok(())
        })
        .build(context);
    match app {
        Ok(app) => app.run(|_, _| {}),
        Err(err) => eprintln!("could not show a dialog: {err}"),
    }
    std::process::exit(code)
}

/// The second process: shows the notice until the user closes it or the move ends.
fn show_notice() -> ! {
    std::thread::spawn(|| {
        // The app holds the other end. It closes when the move ends, and when the app does.
        let _ = io::copy(&mut io::stdin(), &mut io::sink());
        std::process::exit(0);
    });
    show_and_exit(moving_words(), MessageDialogKind::Info, 0)
}

fn notice_process() -> io::Result<Child> {
    Command::new(std::env::current_exe()?)
        .arg(NOTICE_ARG)
        .stdin(Stdio::piped())
        .spawn()
}

/// The notice of a running move. Dropped, it is gone from the screen.
struct Notice {
    done: Option<Sender<()>>,
    thread: Option<JoinHandle<()>>,
}

impl Notice {
    /// Shows it (`show`) once the move has taken `patience`.
    fn start(
        patience: Duration,
        show: impl FnOnce() -> io::Result<Child> + Send + 'static,
    ) -> Self {
        let (done, moved) = channel();
        let thread = std::thread::spawn(move || until(&moved, patience, show));
        Self {
            done: Some(done),
            thread: Some(thread),
        }
    }
}

fn until(moved: &Receiver<()>, patience: Duration, show: impl FnOnce() -> io::Result<Child>) {
    if moved.recv_timeout(patience) != Err(RecvTimeoutError::Timeout) {
        return;
    }
    match show() {
        Ok(mut child) => {
            // Nothing is ever sent: this returns when the notice is dropped.
            let _ = moved.recv();
            let _ = child.kill();
            let _ = child.wait();
        }
        // The move goes on without it.
        Err(err) => eprintln!("could not show that the data is being moved: {err}"),
    }
}

impl Drop for Notice {
    fn drop(&mut self) {
        drop(self.done.take());
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::migrate::{Root, RootKind};
    use std::path::PathBuf;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicU32, Ordering};

    fn data() -> Root {
        Root {
            kind: RootKind::Data,
            old: PathBuf::from("/home/me/old.id"),
            new: PathBuf::from("/home/me/new.id"),
            essential: true,
        }
    }

    fn failed(details: serde_json::Value) -> Words {
        let mut details = details;
        details["oldPath"] = "/home/me/old.id".into();
        why_not(&AppError::io("could not copy /x: broken").with_details(details))
    }

    /// Every message says where the cards are and what to do next.
    #[test]
    fn a_failed_move_says_why_what_to_do_and_where_the_cards_are() {
        for (details, needles) in [
            (
                serde_json::json!({ "reason": reason::IN_USE }),
                &["older version", "Close it"][..],
            ),
            (
                serde_json::json!({ "reason": reason::NO_SPACE, "needed": 5_320_000_001_u64 }),
                &["free space", "needs 5.4 GB", "Make room"],
            ),
            (
                serde_json::json!({ "reason": reason::NO_SPACE, "path": "/x" }),
                &["free space on the disk. Make room"],
            ),
            (
                serde_json::json!({ "reason": reason::NO_ACCESS, "path": "/home/me/new.id" }),
                &["/home/me/new.id", "read-only"],
            ),
            (
                serde_json::json!({ "reason": reason::NOT_CONNECTED, "path": "/p/Ann" }),
                &["/p/Ann", "Connect the disk"],
            ),
            (
                serde_json::json!({ "reason": reason::LINK, "path": "/p/Ann" }),
                &["/p/Ann", "is a link"],
            ),
            (
                serde_json::json!({ "reason": reason::NEW_IS_LINK, "path": "/n" }),
                &["/n", "Remove the link"],
            ),
            (
                serde_json::json!({}),
                &["Restart", "could not copy /x: broken"],
            ),
        ] {
            let words = failed(details);
            assert_eq!(words.title, format!("{APP_NAME} couldn't move your data"));
            for needle in needles {
                assert!(words.body.contains(needle), "{needle}: {}", words.body);
            }
            for always in ["then open", "Your cards are safe", "/home/me/old.id"] {
                assert!(words.body.contains(always), "{always}: {}", words.body);
            }
        }
    }

    #[test]
    fn the_news_names_the_folders_and_what_the_user_can_do() {
        let words = news_words(&News::Moved(data()));
        for needle in ["/home/me/old.id", "as a copy", "you can delete it"] {
            assert!(words.body.contains(needle), "{}", words.body);
        }
        let words = news_words(&News::LeftAlone(data()));
        for needle in ["/home/me/old.id", "/home/me/new.id", "rename"] {
            assert!(words.body.contains(needle), "{}", words.body);
        }
    }

    #[test]
    fn sizes_are_rounded_up() {
        assert_eq!(size(1), "1 MB");
        assert_eq!(size(34_000_001), "35 MB");
        assert_eq!(size(999_000_000), "999 MB");
        assert_eq!(size(1_000_000_000), "1.0 GB");
        assert_eq!(size(5_300_000_001), "5.4 GB");
    }

    #[test]
    fn a_quick_move_shows_nothing() {
        let shown = Arc::new(AtomicU32::new(0));
        let count = Arc::clone(&shown);
        let notice = Notice::start(Duration::from_secs(600), move || {
            count.fetch_add(1, Ordering::SeqCst);
            Err(io::Error::other("not in a test"))
        });
        drop(notice);
        assert_eq!(shown.load(Ordering::SeqCst), 0);
    }

    /// The notice is there while the data moves, and is gone afterwards.
    #[cfg(target_os = "linux")]
    #[test]
    fn the_notice_ends_with_the_move() {
        let (pid, shown) = channel();
        let notice = Notice::start(Duration::ZERO, move || {
            let child = Command::new("cat").stdin(Stdio::piped()).spawn()?;
            let _ = pid.send(child.id());
            Ok(child)
        });
        let pid = shown.recv().unwrap();
        let running = || std::path::Path::new(&format!("/proc/{pid}")).exists();
        assert!(running());
        drop(notice);
        assert!(!running());
    }
}
