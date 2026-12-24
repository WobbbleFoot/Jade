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
    BaseDirs, Hooks, Moved, News, Os, Outcome, Report, at_start, news, reason, settle,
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
        News::BroughtBack(_) | News::LeftAlone(_) => MessageDialogButtons::OkCustom(ok),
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
                && let News::Moved(moved) = &news
                && let Err(err) = handle.opener().reveal_item_in_dir(&moved.data.old)
            {
                eprintln!("could not show {}: {err}", moved.data.old.display());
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
        title: "Moving your data to a new folder…".into(),
        body: format!(
            "Your cards are copied, and the old folder stays as it is. This happens only once and \
             can take a few minutes. {APP_NAME} opens by itself when it’s done."
        ),
    }
}

fn news_words(news: &News) -> Words {
    match news {
        News::Moved(moved) => Words {
            title: "Your data has moved".into(),
            body: moved_body(moved),
        },
        News::BroughtBack(data) => Words {
            title: "These are your older cards".into(),
            body: format!(
                "{APP_NAME} brought them in from the old folder:\n{}\n\nThe new folder wasn’t \
                 there any more, so your latest changes aren’t in them.",
                data.old.display(),
            ),
        },
        News::LeftAlone(data) => Words {
            title: format!("{APP_NAME} found older data"),
            body: format!(
                "There are also cards from an older version in:\n{}\n\nNothing was changed. \
                 {APP_NAME} goes on using the cards in:\n{}\n\nTo use the older ones instead, \
                 close {APP_NAME}, rename the second folder, then open {APP_NAME} again.",
                data.old.display(),
                data.new.display(),
            ),
        },
    }
}

fn moved_body(moved: &Moved) -> String {
    let mut folders = moved.data.old.display().to_string();
    for other in &moved.others {
        folders.push_str(&format!("\n{}", other.display()));
    }
    let (folder, is, copy, it) = if moved.others.is_empty() {
        ("folder", "is", ", as a copy", "it")
    } else {
        ("folders", "are", ", as copies", "them")
    };
    // Neither is true in every case.
    let complete = moved.not_found.is_empty();
    let cards = match (moved.no_cards, complete) {
        (true, _) => "",
        (_, true) => "All your cards are in a new folder now. ",
        (_, false) => "Your cards are in a new folder now. ",
    };
    let copy = if complete && !moved.shares_folders {
        copy
    } else {
        ""
    };
    let shared = if moved.shares_folders {
        format!(
            "Media or backups on another disk weren’t copied. {APP_NAME} goes on using them \
             there, so don’t delete those.\n\n"
        )
    } else {
        String::new()
    };
    let then = if complete {
        format!(
            "{APP_NAME} doesn’t use the old {folder} any more. Once you’ve checked that all your \
             cards are here, you can delete {it}."
        )
    } else {
        format!(
            "Not found in the old folder: {}. If they’re on another disk, keep the old folder.",
            moved.not_found.join(", ")
        )
    };
    format!(
        "{cards}The old {folder} {is} still there{copy}:\n{folders}\n\n\
         {shared}{then}"
    )
}

/// Why the app can't start with the user's cards, what to do, and where the cards are.
fn why_not(err: &AppError) -> Words {
    let detail = |key: &str| {
        let details = err.details.as_ref()?;
        Some(details.get(key)?.as_str()?.to_owned())
    };
    let path = detail("path").unwrap_or_default();
    let again = format!("then open {APP_NAME} again.");
    let reason = detail("reason").unwrap_or_default();
    let why = match reason.as_str() {
        reason::IN_USE => {
            format!("An older version of the app is still open. Close it, {again}")
        }
        reason::NO_SPACE => {
            let needed = err.details.as_ref().and_then(|d| d["needed"].as_u64());
            let needed = needed.map_or(String::new(), |bytes| {
                format!(" {APP_NAME} needs {} for the move.", size(bytes))
            });
            format!("There isn’t enough free space on the disk.{needed} Make room, {again}")
        }
        reason::NO_ACCESS => format!(
            "{APP_NAME} isn’t allowed to use this place:\n{path}\n\nMake sure that the disk isn’t \
             read-only and that the folder is yours, {again}"
        ),
        reason::NOT_CONNECTED => {
            format!(
                "Your data is on a disk that isn’t connected:\n{path}\n\nConnect the disk, {again}"
            )
        }
        reason::LINK => format!(
            "This is a link, and {APP_NAME} can’t move it:\n{path}\n\nPut the real file or folder \
             in its place, {again}"
        ),
        reason::NEW_IS_LINK => format!(
            "The new folder is a link that doesn’t lead to any cards:\n{path}\n\nRemove the link, \
             {again}"
        ),
        reason::STRAY_LINK => {
            format!("This link is in the way:\n{path}\n\nRemove the link, {again}")
        }
        reason::EMPTIED | reason::NO_CARDS => {
            let older = detail("olderPath");
            let instead = match &older {
                Some(older) if reason == reason::EMPTIED => format!(
                    "There are also cards from an older version in:\n{older}\n\nTo use those \
                     instead, rename the first folder, {again} Your latest changes aren’t in them."
                ),
                // Without the folder there is nothing to look for.
                folder => format!(
                    "To start without them, rename this folder, {again}\n{}",
                    folder.as_deref().unwrap_or(&path)
                ),
            };
            format!(
                "Your cards were in this folder, but they aren’t there now:\n{path}\n\nIf it’s on \
                 another disk, connect that disk, {again}\n\n{instead}"
            )
        }
        _ => format!(
            "Restart the computer, {again} If this message comes back, this is what went \
             wrong:\n{}",
            err.message
        ),
    };
    // Without an old path no move was tried: the cards were in the new folder.
    let Some(old) = detail("oldPath") else {
        return Words {
            title: format!("{APP_NAME} can’t find your cards"),
            body: why,
        };
    };
    let first = match reason.as_str() {
        // The cards are on that disk, not in the old folder.
        reason::NOT_CONNECTED => None,
        // Perhaps the disk is failing: nobody can promise that the cards are safe.
        "" => Some("Nothing in the old folder was changed."),
        _ => Some(
            "Your cards are safe. They’re still in the old folder, and nothing in it was changed.",
        ),
    };
    Words {
        title: format!("{APP_NAME} couldn’t move your data"),
        body: match first {
            Some(first) => format!("{first}\n\n{why}\n\nThe old folder:\n{old}"),
            None => why,
        },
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

    fn failed(mut details: serde_json::Value, old: bool) -> Words {
        if old {
            details["oldPath"] = "/home/me/old.id".into();
        }
        let words =
            why_not(&AppError::io("could not copy /x: broken").with_details(details.clone()));
        assert!(!words.body.contains('\''), "{}", words.body);
        assert!(words.body.contains("then open"), "{}", words.body);
        // The place the user has to look at.
        let path = details["path"].as_str().unwrap_or_default();
        assert!(words.body.contains(path), "{}", words.body);
        words
    }

    /// A move that failed says where the cards are, why it failed and what to do.
    #[test]
    fn a_failed_move_says_why_what_to_do_and_where_the_cards_are() {
        for (details, needle) in [
            (serde_json::json!({ "reason": reason::IN_USE }), "Close it"),
            (
                serde_json::json!({ "reason": reason::NO_SPACE, "needed": 5_320_000_001_u64 }),
                "needs 5.4 GB for the move. Make room",
            ),
            (
                serde_json::json!({ "reason": reason::NO_SPACE, "path": "" }),
                "free space on the disk. Make room",
            ),
            (
                serde_json::json!({ "reason": reason::NO_ACCESS, "path": "/home/me/x" }),
                "read-only",
            ),
            (
                serde_json::json!({ "reason": reason::LINK, "path": "/p/Ann" }),
                "Put the real file",
            ),
            (
                serde_json::json!({ "reason": reason::NEW_IS_LINK, "path": "/n" }),
                "Remove the link",
            ),
            (
                serde_json::json!({ "reason": reason::STRAY_LINK, "path": "/n.lock" }),
                "Remove the link",
            ),
        ] {
            let words = failed(details, true);
            assert_eq!(words.title, format!("{APP_NAME} couldn’t move your data"));
            assert!(words.body.starts_with("Your cards are safe."));
            assert!(words.body.contains(needle), "{needle}: {}", words.body);
            assert!(words.body.ends_with("The old folder:\n/home/me/old.id"));
        }
    }

    /// Perhaps the disk is failing.
    #[test]
    fn an_unknown_failure_does_not_promise_that_the_cards_are_safe() {
        let words = failed(serde_json::json!({}), true);
        assert!(!words.body.contains("safe"), "{}", words.body);
        assert!(
            words
                .body
                .starts_with("Nothing in the old folder was changed.\n\nRestart"),
            "{}",
            words.body
        );
        for needle in [
            "could not copy /x: broken",
            "\n\nThe old folder:\n/home/me/old.id",
        ] {
            assert!(words.body.contains(needle), "{}", words.body);
        }
    }

    /// The cards are not in the old folder, so nothing says that they are.
    #[test]
    fn cards_on_another_disk_are_not_said_to_be_in_the_old_folder() {
        let away = serde_json::json!({ "reason": reason::NOT_CONNECTED, "path": "/p/Ann" });
        let emptied = serde_json::json!({
            "reason": reason::EMPTIED, "path": "/home/me/new.id", "olderPath": "/home/me/old.id",
        });
        let moving = failed(away.clone(), true);
        assert_eq!(moving.title, format!("{APP_NAME} couldn’t move your data"));
        for words in [moving, failed(away, false), failed(emptied.clone(), false)] {
            assert!(!words.body.contains("safe"), "{}", words.body);
            assert!(words.body.contains("onnect"), "{}", words.body);
        }
        // Nothing else to offer than to start without them.
        for (details, folder) in [
            (
                serde_json::json!({ "reason": reason::EMPTIED, "path": "/home/me/new.id" }),
                "/home/me/new.id",
            ),
            (
                serde_json::json!({
                    "reason": reason::NO_CARDS,
                    "path": "/home/me/old.id/profiles",
                    "olderPath": "/home/me/old.id",
                }),
                "/home/me/old.id",
            ),
        ] {
            let words = failed(details, false);
            assert_eq!(words.title, format!("{APP_NAME} can’t find your cards"));
            assert!(!words.body.contains("older version"), "{}", words.body);
            let start = "To start without them, rename this folder, then open";
            assert!(words.body.contains(start), "{}", words.body);
            assert!(
                words.body.ends_with(&format!("again.\n{folder}")),
                "{}",
                words.body
            );
        }
        let words = failed(emptied, false);
        assert_eq!(words.title, format!("{APP_NAME} can’t find your cards"));
        for needle in [
            "older version in:\n/home/me/old.id\n\n",
            "latest changes aren’t in them.",
        ] {
            assert!(words.body.contains(needle), "{}", words.body);
        }
    }

    fn moved() -> Moved {
        Moved {
            data: data(),
            others: Vec::new(),
            not_found: Vec::new(),
            no_cards: false,
            shares_folders: false,
        }
    }

    #[test]
    fn a_plain_move_says_that_the_old_folder_is_a_copy_and_can_go() {
        assert_eq!(
            moved_body(&moved()),
            format!(
                "All your cards are in a new folder now. The old folder is still there, as a \
                 copy:\n/home/me/old.id\n\n{APP_NAME} doesn’t use the old folder any more. Once \
                 you’ve checked that all your cards are here, you can delete it."
            )
        );
        // Every old folder has its line, or the user leaves the others behind.
        let others = vec![
            "/home/me/.config/old.id".into(),
            "/home/me/web/old.id".into(),
        ];
        let body = moved_body(&Moved { others, ..moved() });
        for needle in [
            "The old folders are still there, as copies:\n/home/me/old.id\n\
             /home/me/.config/old.id\n/home/me/web/old.id\n\n",
            "doesn’t use the old folders any more.",
            "you can delete them.",
        ] {
            assert!(body.contains(needle), "{body}");
        }
    }

    #[test]
    fn a_move_without_a_used_profile_names_it_and_says_to_keep_the_old_folder() {
        let not_found = vec!["Ann".into(), "Zoe".into()];
        let body = moved_body(&Moved {
            not_found,
            ..moved()
        });
        assert!(
            body.starts_with("Your cards are in a new folder now."),
            "{body}"
        );
        let keep = "Not found in the old folder: Ann, Zoe. If they’re on another disk, keep the \
                    old folder.";
        assert!(body.ends_with(keep), "{body}");
        assert!(!body.contains("delete") && !body.contains("copy"), "{body}");
        // Only its backups came along: nothing to say about cards.
        let body = moved_body(&Moved {
            not_found: vec!["Ann".into()],
            no_cards: true,
            ..moved()
        });
        let all = "The old folder is still there:
/home/me/old.id

Not found in the old folder: Ann. If they’re on another disk, keep the old folder.";
        assert_eq!(body, all);
    }

    #[test]
    fn a_folder_that_both_versions_use_is_not_called_a_copy() {
        let body = moved_body(&Moved {
            shares_folders: true,
            ..moved()
        });
        assert!(!body.contains("as a copy"), "{body}");
        assert!(body.contains("weren’t copied"), "{body}");
        // "It" is the old folder, never the one on the other disk.
        assert!(
            body.contains("so don’t delete those.\n\n")
                && body.contains("doesn’t use the old folder any more."),
            "{body}"
        );
        assert!(body.ends_with("you can delete it."), "{body}");
    }

    #[test]
    fn older_cards_that_were_left_alone_are_named_with_both_folders() {
        let words = news_words(&News::BroughtBack(data()));
        for needle in [
            "from the old folder:\n/home/me/old.id\n\n",
            "latest changes aren’t in them.",
        ] {
            assert!(words.body.contains(needle), "{}", words.body);
        }
        assert!(!words.body.contains("delete"), "{}", words.body);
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
