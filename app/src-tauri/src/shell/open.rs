//! Opening things from outside the app (P09.06): file associations (`.apkg`, `.colpkg`), text
//! files given to the app (`.csv`, `.tsv`, `.txt`), drag & drop onto any window, and `jade://`
//! deep links.
//!
//! Everything is turned into one `deep_link` event for the main window:
//! - `jade://import?file=<percent-encoded absolute path>`: created **only** here, from a file
//!   the OS or a drop handed us. An external URL of this form is rejected, so a web page can't
//!   make the app open an arbitrary local file.
//! - `jade://study/<deck>`: allowed from outside.
//! - `jade://import?url=…` (remote download) is rejected (off by default for security; no
//!   setting enables it yet).
//!
//! Links that arrive before the UI is listening (first launch with a file argument, main closed
//! while another window is open) are queued and handed over by `app_take_deep_links`.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, DragDropEvent, Manager, Runtime, Url, Window, WindowEvent};

use super::windows::label;
use crate::commands::windows::WindowKind;

/// The app's URL scheme.
pub const SCHEME: &str = "jade";
/// Extensions the Import sheet takes: the picker's list (`features/import/logic.ts`, tested).
/// Only the two packages are registered with the OS.
pub const IMPORT_EXTENSIONS: &[&str] = &["apkg", "colpkg", "csv", "tsv", "txt"];
/// Longest deep link accepted.
const MAX_LINK_LEN: usize = 2048;

/// Whether the Import sheet can import a file of this name.
fn is_importable(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| IMPORT_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()))
}

/// The internal link that opens the Import sheet at a local file, if it can be imported.
pub fn file_link(path: &Path) -> Option<String> {
    if !is_importable(path) || !path.is_absolute() {
        return None;
    }
    let text = path.to_str()?;
    Some(format!("{SCHEME}://import?file={}", percent_encode(text)))
}

/// Validates a deep link from outside the app. Only `jade://study/<deck>` passes.
pub fn accept_external(url: &str) -> Option<String> {
    if url.len() > MAX_LINK_LEN || url.chars().any(char::is_control) {
        return None;
    }
    let rest = url.strip_prefix(SCHEME)?.strip_prefix("://")?;
    let rest = rest.trim_end_matches('/');
    let deck = rest.strip_prefix("study/")?;
    if deck.is_empty() || deck.contains(['?', '#']) {
        return None;
    }
    Some(format!("{SCHEME}://study/{deck}"))
}

/// Turns command-line arguments (first launch, or forwarded by single-instance) into links.
/// The first element (the executable) must already be removed.
///
/// The OS passes a link alone, so a link among the arguments is the only one used, valid or not:
/// nothing a web page puts in a link can name a file. Otherwise every argument that names a file
/// is used, on a network share too; flags (from the OS or the dev runner) are not.
pub fn links_from_args(args: impl IntoIterator<Item = String>) -> Vec<String> {
    let args: Vec<String> = args.into_iter().collect();
    if let Some(link) = args.iter().find(|arg| has_our_scheme(arg)) {
        return accept_external(link).into_iter().collect();
    }
    let paths: Vec<PathBuf> = args
        .iter()
        .filter(|arg| !arg.starts_with('-'))
        .filter_map(|arg| match Url::parse(arg) {
            // Linux file managers may pass a file as a URL (`%U` in the packages' launcher).
            Ok(url) if url.scheme() == "file" => local_path(&url),
            _ => Some(PathBuf::from(arg)),
        })
        .collect();
    links_from_drop(paths.iter().map(PathBuf::as_path))
}

/// Links for what macOS hands to the running app (`RunEvent::Opened`): files as `file://` URLs,
/// and links. The scheme decides first: a `jade:` URL can have the form of a local path.
#[cfg(any(target_os = "macos", target_os = "ios", test))]
pub fn links_from_opened(urls: &[Url]) -> Vec<String> {
    urls.iter()
        .filter_map(|url| match url.scheme() {
            "file" => links_from_drop([local_path(url)?.as_path()]).pop(),
            _ => accept_external(url.as_str()),
        })
        .collect()
}

/// The path of a `file:` URL on this machine.
fn local_path(url: &Url) -> Option<PathBuf> {
    if url.scheme() != "file" || !matches!(url.host_str(), None | Some("localhost")) {
        return None;
    }
    url.to_file_path().ok()
}

fn has_our_scheme(arg: &str) -> bool {
    arg.split_once(':')
        .is_some_and(|(scheme, _)| scheme.eq_ignore_ascii_case(SCHEME))
}

/// Whether to make this program the user's `jade://` handler at start (Linux). The packages
/// install a handler of their own, so only an AppImage does, and a dev run. The plugin registers
/// the program `APPIMAGE` names, and a program started from another AppImage inherits that
/// variable: it counts only when this executable is inside that image's `APPDIR`.
#[cfg(any(target_os = "linux", all(test, unix)))]
fn registers_scheme(
    is_dev: bool,
    appimage: Option<&Path>,
    appdir: Option<&Path>,
    exe: Option<&Path>,
) -> bool {
    match (appimage, appdir, exe) {
        (None, ..) => is_dev,
        (Some(image), Some(dir), Some(exe)) => {
            image.is_absolute() && dir.parent().is_some() && exe.starts_with(dir)
        }
        _ => false,
    }
}

/// Registers `jade://` with the OS where no installer did it (`setup`).
#[cfg(any(target_os = "linux", target_os = "windows"))]
pub fn register_scheme<R: Runtime>(app: &AppHandle<R>) {
    use tauri_plugin_deep_link::DeepLinkExt;
    #[cfg(target_os = "linux")]
    {
        let env = app.env();
        let dir = env.appdir.map(std::path::PathBuf::from);
        // The executable's path has its links resolved, so the folder's must be too.
        let dir = dir.map(|dir| dir.canonicalize().unwrap_or(dir));
        if !registers_scheme(
            tauri::is_dev(),
            env.appimage.as_deref().map(Path::new),
            dir.as_deref(),
            std::env::current_exe().ok().as_deref(),
        ) {
            return;
        }
    }
    if let Err(err) = app.deep_link().register_all() {
        eprintln!("could not register the {SCHEME}:// scheme: {err}");
    }
}

/// Whether a dropped file opens Import, wherever it lands. Any other one is offered to the page
/// (`shell/dropped.rs`): only the page knows whether a note field took it, so the page says when
/// a file can't be imported.
pub fn opens_import(path: &Path) -> bool {
    is_importable(path) && path.is_file()
}

/// Links for the dropped files that open Import.
pub fn links_from_drop<'a>(paths: impl IntoIterator<Item = &'a Path>) -> Vec<String> {
    paths
        .into_iter()
        .filter(|p| opens_import(p))
        .filter_map(file_link)
        .collect()
}

fn percent_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~' | b'/') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn is_study(link: &str) -> bool {
    link.starts_with("jade://study/")
}

/// Links waiting for the UI: every file, in order, and the newest study link. Tauri-managed,
/// before any plugin.
#[derive(Debug)]
pub struct PendingLinks(Mutex<PendingInner>);

#[derive(Debug)]
struct PendingInner {
    /// Windows being built right now, and setup, which builds the first one.
    building: usize,
    /// Something wanted main during a build: main comes forward once none is left.
    wanted: bool,
    /// Main's page listens.
    ready: bool,
    links: Vec<String>,
}

impl Default for PendingLinks {
    /// As the app starts: setup is running. `setup_finished` ends it.
    fn default() -> Self {
        PendingLinks(Mutex::new(PendingInner {
            building: 1,
            wanted: false,
            ready: false,
            links: Vec::new(),
        }))
    }
}

impl PendingInner {
    fn queue(&mut self, links: Vec<String>) {
        self.links.extend(links);
        // A web page can send any number of study links: only the newest counts.
        let newest = self.links.iter().rposition(|l| is_study(l));
        let mut at = 0..;
        self.links.retain(|l| at.next() == newest || !is_study(l));
    }
}

impl PendingLinks {
    /// Queues `links` unless the UI is ready; returns the ones to emit now.
    fn offer(&self, links: Vec<String>) -> Vec<String> {
        match self.0.lock() {
            Ok(mut inner) if !inner.ready => {
                inner.queue(links);
                Vec::new()
            }
            _ => links,
        }
    }

    /// While a window is being built, keeps `links` until it is done; gives them back otherwise.
    fn hold(&self, links: Vec<String>) -> Option<Vec<String>> {
        match self.0.lock() {
            Ok(mut inner) if inner.building > 0 => {
                inner.queue(links);
                inner.wanted = true;
                None
            }
            _ => Some(links),
        }
    }

    fn build_started(&self) {
        if let Ok(mut inner) = self.0.lock() {
            inner.building += 1;
        }
    }

    /// Ends one build. When it was the last one and main was wanted meanwhile: the links to
    /// deliver now.
    fn build_finished(&self) -> Option<Vec<String>> {
        let mut inner = self.0.lock().ok()?;
        inner.building = inner.building.saturating_sub(1);
        if inner.building > 0 || !std::mem::take(&mut inner.wanted) {
            return None;
        }
        // A page that doesn't listen yet takes them itself.
        let ready = inner.ready;
        Some(if ready {
            std::mem::take(&mut inner.links)
        } else {
            Vec::new()
        })
    }

    /// The UI is listening: marks ready and drains the queue.
    pub fn take(&self) -> Vec<String> {
        match self.0.lock() {
            Ok(mut inner) => {
                inner.ready = true;
                std::mem::take(&mut inner.links)
            }
            Err(_) => Vec::new(),
        }
    }

    /// The UI is gone: links wait again until the next one takes them.
    fn wait(&self) {
        if let Ok(mut inner) = self.0.lock() {
            inner.ready = false;
        }
    }
}

/// Runs `build`, which builds a window. Every window built after setup goes through here.
///
/// On Windows another launch can call back in the middle of a build, on the same thread. Building
/// main there would never return, so until no build is left links only queue (`PendingLinks`), and
/// main comes forward afterwards.
pub fn building<R: Runtime, T>(app: &AppHandle<R>, build: impl FnOnce() -> T) -> T {
    if let Some(pending) = app.try_state::<PendingLinks>() {
        pending.build_started();
    }
    let built = build();
    build_finished(app);
    built
}

/// The last step of setup: the main window is built.
pub fn setup_finished<R: Runtime>(app: &AppHandle<R>) {
    build_finished(app);
}

fn build_finished<R: Runtime>(app: &AppHandle<R>) {
    let links = app
        .try_state::<PendingLinks>()
        .and_then(|pending| pending.build_finished());
    if let Some(links) = links {
        bring_main(app, links);
    }
}

/// Another launch of the app (the single-instance callback), with its arguments but not the
/// program's own name: main comes forward, at the file or link it was given.
// macOS keeps one instance itself (`lib.rs`).
#[cfg_attr(target_os = "macos", allow(dead_code))]
pub fn second_launch<R: Runtime>(app: &AppHandle<R>, args: impl IntoIterator<Item = String>) {
    bring_main(app, links_from_args(args));
}

/// Focuses the main window and delivers `links` (queued until the UI is ready).
pub fn deliver<R: Runtime>(app: &AppHandle<R>, links: Vec<String>) {
    if !links.is_empty() {
        bring_main(app, links);
    }
}

/// Opens or focuses main and hands it `links`, or leaves both for when no window is being built.
fn bring_main<R: Runtime>(app: &AppHandle<R>, links: Vec<String>) {
    use tauri_specta::Event;
    let Some(pending) = app.try_state::<PendingLinks>() else {
        return;
    };
    let Some(links) = pending.hold(links) else {
        return;
    };
    let _ = super::windows::open_or_focus(app, WindowKind::Main);
    for url in pending.offer(links) {
        if let Err(err) = (crate::events::DeepLinkEvent { url }).emit_to(app, "main") {
            eprintln!("deep_link emit failed: {err}");
        }
    }
}

/// `on_page_load` hook: main's page starts to load, for the first time or again, so nothing
/// listens until it asks for its links.
pub fn on_page_load<R: Runtime>(app: &AppHandle<R>, window: &str, event: PageLoadEvent) {
    if window == label(WindowKind::Main)
        && event == PageLoadEvent::Started
        && let Some(pending) = app.try_state::<PendingLinks>()
    {
        pending.wait();
    }
}

/// `on_window_event` hook: files dropped on any window, and the main window's page going away.
pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    let app = window.app_handle();
    match event {
        WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) => {
            deliver(app, links_from_drop(paths.iter().map(|p| p.as_path())));
        }
        WindowEvent::Destroyed if window.label() == label(WindowKind::Main) => {
            if let Some(pending) = app.try_state::<PendingLinks>() {
                pending.wait();
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::store::tests::TempDir;
    use crate::shell::windows::tests::{mock_app, mock_window};
    use std::path::PathBuf;

    /// Spaces, `%`, `#`, `&`, `+` and non-Latin letters. `deeplinks.test.ts` parses the same
    /// encoded name, so the two halves are held to one form.
    const HARD_NAME: &str = "日本語 100% #1 & über+.csv";
    const HARD_NAME_ENCODED: &str =
        "%E6%97%A5%E6%9C%AC%E8%AA%9E%20100%25%20%231%20%26%20%C3%BCber%2B.csv";

    /// The path inside an import link, decoded as the page does.
    fn path_in(link: &str) -> PathBuf {
        let url = tauri::Url::parse(link).unwrap();
        let (key, file) = url.query_pairs().next().unwrap();
        assert_eq!(key, "file", "{link}");
        PathBuf::from(file.into_owned())
    }

    fn drop_on(window: &Window<tauri::test::MockRuntime>, paths: &[&Path]) {
        let drop = DragDropEvent::Drop {
            paths: paths.iter().map(|p| p.to_path_buf()).collect(),
            position: Default::default(),
        };
        let drop = WindowEvent::DragDrop(drop);
        on_window_event(window, &drop);
        crate::shell::dropped::on_window_event(window, &drop);
    }

    /// The names the page's own file picker offers (`features/import/logic.ts`) are the names the
    /// shell passes on, in both directions.
    #[test]
    fn the_shell_opens_exactly_what_the_picker_offers() {
        let logic = include_str!("../../../src/features/import/logic.ts");
        let list = logic
            .split("export const IMPORT_EXTENSIONS")
            .nth(1)
            .and_then(|rest| rest.split("};").next())
            .expect("the picker's list");
        let offered: Vec<&str> = list.split('"').skip(1).step_by(2).collect();
        assert_eq!(IMPORT_EXTENSIONS, offered);
    }

    /// Text files, by drop and by "Open With", under a name that needs encoding, up to the
    /// columns core reads from the path in the link.
    #[test]
    fn a_text_file_reaches_core_through_its_link() {
        let dir = TempDir::new("open-text");
        let csv = dir.path().join(HARD_NAME);
        std::fs::write(&csv, "el gato,the cat\nla casa,the house\n").unwrap();
        let links = links_from_drop([csv.as_path()]);
        assert_eq!(links.len(), 1, "{links:?}");
        assert!(links[0].ends_with(HARD_NAME_ENCODED), "{links:?}");
        assert_eq!(path_in(&links[0]), csv);
        assert_eq!(links_from_args([csv.to_str().unwrap().to_owned()]), links);

        let mut col = jade_core::Collection::open(
            dir.path().join("collection.anki2"),
            std::sync::Arc::new(jade_core::time::SystemClock),
        )
        .unwrap();
        let meta = col
            .get_csv_metadata(&path_in(&links[0]), None, None, None)
            .unwrap();
        assert_eq!(meta.preview[0], ["el gato", "the cat"]);

        for name in ["b.TSV", "c.txt"] {
            let path = dir.path().join(name);
            std::fs::write(&path, "a\tb\n").unwrap();
            assert_eq!(links_from_drop([path.as_path()]).len(), 1, "{name}");
            let arg = path.to_str().unwrap().to_owned();
            assert_eq!(links_from_args([arg]).len(), 1, "{name}");
        }
    }

    /// #1: main closed while Browse stays open. What is dropped on Browse waits for the new main
    /// page; before that, and after it listens again, links go straight out.
    #[test]
    fn a_link_after_main_closed_waits_for_the_new_main() {
        use tauri::Listener;
        let dir = TempDir::new("open-closed-main");
        let deck = dir.path().join("a.apkg");
        std::fs::write(&deck, b"x").unwrap();
        let app = mock_app();
        app.manage(PendingLinks::default());
        mock_window(&app, WindowKind::Main);
        mock_window(&app, WindowKind::Browse);
        let sent = std::sync::Arc::new(std::sync::Mutex::new(0));
        let count = sent.clone();
        app.listen_any("deep_link", move |_| *count.lock().unwrap() += 1);
        let sent = || *sent.lock().unwrap();
        let window = |name: &str| app.get_webview_window(name).unwrap().as_ref().window();
        let (main, browse) = (window("main"), window("browse"));
        let pending = app.state::<PendingLinks>();
        setup_finished(app.handle());

        assert!(pending.take().is_empty());
        drop_on(&browse, &[&deck]);
        assert_eq!(sent(), 1, "main listens");
        on_window_event(&browse, &WindowEvent::Destroyed);
        drop_on(&main, &[&deck]);
        assert_eq!(sent(), 2, "another window closing changes nothing");

        on_window_event(&main, &WindowEvent::Destroyed);
        drop_on(&browse, &[&deck]);
        assert_eq!(sent(), 2, "nobody listens yet");
        let queued = pending.take();
        assert_eq!(queued.len(), 1, "{queued:?}");
        assert_eq!(path_in(&queued[0]), deck);
        drop_on(&browse, &[&deck]);
        assert_eq!(sent(), 3, "the new main listens");
    }

    /// Both hooks on one drop, in every window that holds note fields, main included: a file that
    /// Import can't open goes to the page it landed on and never makes a link, so a photo on a
    /// field opens nothing. A deck opens Import and is not offered to a field.
    #[test]
    fn a_photo_goes_to_its_page_and_a_deck_to_import() {
        use tauri::Listener;
        let dir = TempDir::new("open-photo");
        let file = |name: &str| {
            let path = dir.path().join(name);
            std::fs::write(&path, b"x").unwrap();
            path
        };
        let (photo, other, deck) = (file("photo.png"), file("noext"), file("a.apkg"));
        let app = mock_app();
        app.manage(PendingLinks::default());
        app.manage(crate::shell::dropped::DroppedFiles::default());
        let offered = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let seen = offered.clone();
        app.listen_any("files_dropped", move |event| {
            let event: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
            seen.lock().unwrap().push(event["names"].clone());
        });
        let pending = app.state::<PendingLinks>();
        setup_finished(app.handle());
        for kind in [
            WindowKind::Add,
            WindowKind::Browse,
            WindowKind::CardInfo,
            WindowKind::Main,
        ] {
            mock_window(&app, kind);
            let window = app.get_webview_window(label(kind)).unwrap();
            let drop = |paths: &[&Path]| {
                let window = window.as_ref().window();
                drop_on(&window, paths);
                (
                    pending.take(),
                    std::mem::take(&mut *offered.lock().unwrap()),
                )
            };
            pending.wait();
            let (links, names) = drop(&[&photo, &other]);
            assert!(links.is_empty(), "{kind:?}: {links:?}");
            assert_eq!(names, [serde_json::json!(["photo.png", "noext"])]);
            let main = app.get_webview_window("main").is_some();
            assert_eq!(main, kind == WindowKind::Main, "main is not opened");
        }
        let main = app.get_webview_window("main").unwrap();
        pending.wait();
        drop_on(&main.as_ref().window(), &[&photo, &deck]);
        assert_eq!(pending.take(), [file_link(&deck).unwrap()]);
        let names = std::mem::take(&mut *offered.lock().unwrap());
        assert_eq!(names, [serde_json::json!(["photo.png"])]);
    }

    /// A page can open `jade://study/…` a thousand times while main starts: one waits. Files keep
    /// their order.
    #[test]
    fn only_the_newest_waiting_study_link_counts() {
        let pending = PendingLinks::default();
        let study = |n: u32| format!("jade://study/{n}");
        pending.offer(vec!["jade://import?file=/a.apkg".to_owned(), study(0)]);
        for n in 1..500 {
            pending.offer(vec![study(n)]);
        }
        pending.offer(vec!["jade://import?file=/b.apkg".to_owned()]);
        pending.offer((500..1000).map(study).collect());
        pending.offer(vec!["jade://import?file=/c.apkg".to_owned()]);
        assert_eq!(
            pending.take(),
            [
                "jade://import?file=/a.apkg",
                "jade://import?file=/b.apkg",
                "jade://study/999",
                "jade://import?file=/c.apkg"
            ]
        );
    }

    /// The hooks above are the ones the app runs, Import's first: a deck dropped together with a
    /// photo opens before the photo's message.
    #[test]
    fn the_app_runs_the_window_hooks() {
        let lib = include_str!("../lib.rs");
        let at = |hook: &str| lib.find(hook).unwrap_or_else(|| panic!("{hook}"));
        assert!(
            at("shell::open::on_window_event(window, event);")
                < at("shell::dropped::on_window_event(window, event);")
        );
    }

    /// No spelling of a link from outside turns into an import, though the file exists.
    #[test]
    fn a_link_from_a_web_page_never_names_a_file() {
        let dir = TempDir::new("open-web");
        let deck = dir.path().join("a.apkg");
        std::fs::write(&deck, b"x").unwrap();
        let own = file_link(&deck).unwrap();
        let query = own.split_once("://").unwrap().1;
        for url in [
            own.clone(),
            format!("JADE://{query}"),
            format!("jade:{query}"),
            format!("jade:///{query}"),
            format!("jade://study/../{query}"),
            format!("jade://study/x&{query}"),
        ] {
            assert_eq!(accept_external(&url), None, "{url}");
            assert!(links_from_args([url.clone()]).is_empty(), "{url}");
        }
    }

    #[test]
    fn package_files_become_import_links() {
        let dir = TempDir::new("open-files");
        let apkg = dir.path().join("My Deck (1).APKG");
        std::fs::write(&apkg, b"x").unwrap();
        let link = file_link(&apkg).unwrap();
        assert!(link.starts_with("jade://import?file="), "{link}");
        assert!(link.contains("My%20Deck%20%281%29.APKG"));
        assert_eq!(file_link(Path::new("relative/deck.apkg")), None);
        assert_eq!(file_link(Path::new("/tmp/photo.png")), None);
        assert_eq!(file_link(Path::new("/tmp/noext")), None);
    }

    #[test]
    fn args_keep_only_existing_packages_and_valid_links() {
        let dir = TempDir::new("open-args");
        let colpkg = dir.path().join("backup.colpkg");
        std::fs::write(&colpkg, b"x").unwrap();
        let args = vec![
            colpkg.to_string_lossy().into_owned(),
            dir.path()
                .join("missing.apkg")
                .to_string_lossy()
                .into_owned(),
            "--flag".into(),
        ];
        let links = links_from_args(args.clone());
        assert_eq!(links, [file_link(&colpkg).unwrap()]);

        // A link is used alone, wherever it stands, and a bad one isn't made up for.
        for (link, want) in [
            ("jade://study/Spanish", Some("jade://study/Spanish")),
            ("jade://import?file=/etc/passwd", None),
            ("JADE://study/Spanish", None),
        ] {
            for at in [0, args.len()] {
                let mut args = args.clone();
                args.insert(at, link.to_owned());
                args.push("jade://study/French".to_owned());
                assert_eq!(links_from_args(args), Vec::from_iter(want), "{link} {at}");
            }
        }
    }

    /// A deck on a network share opens like any other (Unix reads `//` as `/`), and so does one
    /// given as a `file:` URL. A link beside it is still used alone.
    #[test]
    fn files_open_from_a_share_and_from_a_url() {
        let dir = TempDir::new("open-share");
        for name in ["a b%.apkg", "c.csv", "d.txt"] {
            let path = dir.path().join(name);
            std::fs::write(&path, b"x").unwrap();
            let want = [file_link(&path).unwrap()];
            let url = Url::from_file_path(&path).unwrap();
            let on_localhost = format!("file://localhost{}", url.path());
            for arg in [url.to_string(), on_localhost] {
                assert_eq!(links_from_args([arg.clone()]), want, "{arg}");
            }
            #[cfg(unix)]
            {
                let share = format!("/{}", path.to_str().unwrap());
                assert_eq!(links_from_args([share.clone()]).len(), 1, "{share}");
            }
            let elsewhere = format!("file://server{}", url.path());
            assert!(links_from_args([elsewhere]).is_empty());
            let path = path.to_str().unwrap().to_owned();
            assert!(links_from_args(["jade:x".to_owned(), path.clone()]).is_empty());
            assert!(links_from_args([path, "jade:x".to_owned()]).is_empty());
        }
        let share = r"\\server\share\a.apkg".to_owned();
        assert!(links_from_args(["jade:x".to_owned(), share]).is_empty());
    }

    /// macOS hands links and files over in one event. A link shaped like a local path, which a web
    /// page can write, never becomes a file, though the file exists.
    #[test]
    fn an_opened_link_is_never_read_as_a_path() {
        let dir = TempDir::new("open-mac");
        for name in ["a.apkg", "b.colpkg", "c.txt"] {
            let path = dir.path().join(name);
            std::fs::write(&path, b"x").unwrap();
            let file = Url::from_file_path(&path).unwrap();
            let opened = |url: &str| links_from_opened(&[Url::parse(url).unwrap()]);
            assert_eq!(opened(file.as_str()), [file_link(&path).unwrap()]);
            let path = file.path();
            for url in [
                format!("jade://{path}"),
                format!("jade:{path}"),
                format!("jade://localhost{path}"),
                format!("JADE://{path}"),
                format!("jade://study{path}"),
            ] {
                let links = opened(&url);
                assert!(links.iter().all(|l| is_study(l)), "{url}: {links:?}");
            }
        }
        let study = Url::parse("jade://study/Spanish").unwrap();
        assert_eq!(links_from_opened(&[study]), ["jade://study/Spanish"]);
        assert!(include_str!("../lib.rs").contains("shell::open::links_from_opened(urls)"));
    }

    /// Two launches close together: the second one's callback comes while a window is being built,
    /// during setup or later with main closed. It builds none; main opens after the build, and the
    /// links wait for its page.
    #[test]
    fn a_launch_during_a_build_only_queues_its_links() {
        let dir = TempDir::new("open-early");
        let deck = dir.path().join("a.apkg");
        std::fs::write(&deck, b"x").unwrap();
        let args = || [deck.to_str().unwrap().to_owned()];
        let link = file_link(&deck).unwrap();
        let app = mock_app();
        app.manage(PendingLinks::default());
        let pending = app.state::<PendingLinks>();
        let launches = || {
            second_launch(app.handle(), args());
            second_launch(app.handle(), []);
        };

        launches();
        assert!(app.webview_windows().is_empty(), "setup still runs");
        setup_finished(app.handle());
        assert!(app.get_webview_window("main").is_some(), "after setup");
        assert_eq!(pending.take(), std::slice::from_ref(&link));

        // The same with main closed and Browse being built, as a build inside another build.
        let app = mock_app();
        app.manage(PendingLinks::default());
        setup_finished(app.handle());
        assert!(app.webview_windows().is_empty(), "nobody asked for main");
        let pending = app.state::<PendingLinks>();
        building(app.handle(), || {
            building(app.handle(), || second_launch(app.handle(), args()));
            assert!(app.webview_windows().is_empty(), "one build is left");
        });
        assert!(app.get_webview_window("main").is_some(), "after the build");
        assert_eq!(pending.take(), std::slice::from_ref(&link));

        // Main's page listens: links held during a build are sent after it.
        use tauri::Listener;
        let sent = std::sync::Arc::new(std::sync::Mutex::new(0));
        let count = sent.clone();
        app.listen_any("deep_link", move |_| *count.lock().unwrap() += 1);
        building(app.handle(), || {
            second_launch(app.handle(), args());
            assert_eq!(*sent.lock().unwrap(), 0);
        });
        assert_eq!(*sent.lock().unwrap(), 1);
        assert!(pending.take().is_empty());
    }

    /// Main's page reloads: links wait from the start of the load until the new page asks.
    #[test]
    fn links_wait_while_main_reloads() {
        let app = mock_app();
        app.manage(PendingLinks::default());
        let pending = app.state::<PendingLinks>();
        let study = || vec!["jade://study/A".to_owned()];
        pending.take();
        on_page_load(app.handle(), "browse", PageLoadEvent::Started);
        on_page_load(app.handle(), "main", PageLoadEvent::Finished);
        assert_eq!(pending.offer(study()), study(), "main still listens");
        on_page_load(app.handle(), "main", PageLoadEvent::Started);
        assert!(pending.offer(study()).is_empty());
        assert_eq!(pending.take(), study());
    }

    /// The only place that builds a window after setup says so (`building`).
    #[test]
    fn every_window_build_is_announced() {
        let windows = include_str!("windows.rs");
        let product = windows.split("mod tests {").next().unwrap();
        assert_eq!(product.matches("WebviewWindowBuilder::new(").count(), 1);
        assert_eq!(product.matches(".build()").count(), 1);
        assert!(product.contains("super::open::building(app, || chrome(builder).build())?"));
    }

    #[test]
    fn a_launch_without_a_file_brings_main_forward_after_setup() {
        let app = mock_app();
        app.manage(PendingLinks::default());
        setup_finished(app.handle());
        second_launch(app.handle(), []);
        assert!(app.get_webview_window("main").is_some());
    }

    /// The app has its queue before the plugin that can call back is even registered, uses the
    /// callback above, and says it has started as the last step of setup.
    #[test]
    fn the_app_queues_links_from_the_very_start() {
        let lib = include_str!("../lib.rs");
        let at = |text: &str| {
            assert_eq!(lib.matches(text).count(), 1, "{text}");
            lib.find(text).unwrap()
        };
        let managed = at(".manage(shell::open::PendingLinks::default())");
        let plugin = at("tauri_plugin_single_instance::init(");
        let callback = at("shell::open::second_launch(app, argv.into_iter().skip(1));");
        let setup = at(".setup(move |app| {");
        let started = at("shell::open::setup_finished(app.handle());");
        at("shell::open::on_page_load(");
        assert!(managed < plugin && plugin < callback && callback < setup && setup < started);
        let after: Vec<&str> = lib[started..]
            .lines()
            .skip(1)
            .take(2)
            .map(str::trim)
            .collect();
        assert_eq!(after, ["Ok(())", "})"]);
    }

    /// Only a real AppImage or a dev run registers `jade://` on Linux; a package's program does
    /// not, and neither does one that inherited another AppImage's variables.
    #[test]
    #[cfg(unix)] // Windows calls no path absolute that has no drive.
    fn only_an_appimage_or_a_dev_run_registers_the_scheme() {
        fn path(s: &str) -> Option<&Path> {
            (!s.is_empty()).then(|| Path::new(s))
        }
        let check = |is_dev, image: &str, dir: &str, exe: &str| {
            registers_scheme(is_dev, path(image), path(dir), path(exe))
        };
        let (jade, other) = ("/home/me/Jade.AppImage", "/home/me/Other.AppImage");
        let mount = "/tmp/.mount_JadeAb12";
        let inside = "/tmp/.mount_JadeAb12/usr/bin/jade-app";
        assert!(check(false, jade, mount, inside), "an AppImage");
        assert!(check(true, "", "", "/src/target/debug/jade-app"), "dev");
        assert!(!check(false, "", "", "/usr/bin/jade-app"), "deb or rpm");
        for is_dev in [false, true] {
            let inherited = "/tmp/.mount_OtherX";
            assert!(!check(is_dev, other, inherited, "/usr/bin/jade-app"));
            assert!(!check(is_dev, other, "", "/usr/bin/jade-app"));
            assert!(!check(is_dev, other, "/", "/usr/bin/jade-app"));
            assert!(!check(
                is_dev,
                other,
                mount,
                "/tmp/.mount_JadeAb123/jade-app"
            ));
            assert!(!check(is_dev, "Other.AppImage", mount, inside), "relative");
        }
    }

    /// The Linux menu entry says `%U`, and a launcher may then send a local file as a `file://`
    /// address. Another computer's file, a missing one and a wrong type still open nothing.
    #[test]
    fn a_file_address_opens_like_its_path() {
        let dir = TempDir::new("open-address");
        let deck = dir.path().join("Üben 100% #1.apkg");
        std::fs::write(&deck, b"x").unwrap();
        std::fs::write(dir.path().join("photo.png"), b"x").unwrap();
        let address = |name: &str| {
            let url = tauri::Url::from_file_path(dir.path().join(name)).unwrap();
            url.to_string()
        };
        let ours = address("Üben 100% #1.apkg");
        assert!(ours.contains("%20100%25%20%231"), "{ours}");
        assert_eq!(links_from_args([ours.clone()]), [file_link(&deck).unwrap()]);
        for bad in [
            ours.replace("file:///", "file://elsewhere.example/"),
            address("missing.apkg"),
            address("photo.png"),
        ] {
            assert!(links_from_args([bad.clone()]).is_empty(), "{bad}");
        }
    }

    #[test]
    fn external_links_are_allowlisted() {
        assert_eq!(
            accept_external("jade://study/Japanese%3A%3AVocab/").as_deref(),
            Some("jade://study/Japanese%3A%3AVocab")
        );
        for bad in [
            "jade://import?file=/etc/passwd", // only created internally
            "jade://import?url=https://evil.example/x.apkg", // remote import disabled
            "jade://study/",
            "jade://study/x?y=1",
            "jade://settings",
            "jade:study/x",
            "https://study/x",
            "jade://study/a\nb",
        ] {
            assert_eq!(accept_external(bad), None, "{bad}");
        }
        assert_eq!(
            accept_external(&format!("jade://study/{}", "a".repeat(3000))),
            None
        );
    }

    #[test]
    fn drops_ignore_folders() {
        let dir = TempDir::new("open-drop");
        let apkg = dir.path().join("a.apkg");
        std::fs::write(&apkg, b"x").unwrap();
        let sub = dir.path().join("c.apkg"); // a directory named like a package
        std::fs::create_dir(&sub).unwrap();
        let photos = dir.path().join("photos");
        std::fs::create_dir(&photos).unwrap();
        let links = links_from_drop([apkg.as_path(), sub.as_path(), photos.as_path()]);
        assert_eq!(links, [file_link(&apkg).unwrap()]);
    }

    #[test]
    fn os_registers_exactly_our_scheme() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        assert_eq!(
            conf["plugins"]["deep-link"]["desktop"]["schemes"],
            serde_json::json!([SCHEME])
        );
        let assoc = conf["bundle"]["fileAssociations"].as_array().unwrap();
        let exts: Vec<&str> = assoc
            .iter()
            .flat_map(|a| a["ext"].as_array().unwrap())
            .map(|e| e.as_str().unwrap())
            .collect();
        // Not .csv, .tsv or .txt: they belong to other apps.
        assert_eq!(exts, ["apkg", "colpkg"]);
        assert!(exts.iter().all(|ext| IMPORT_EXTENSIONS.contains(ext)));
        for a in assoc {
            assert!(!a["name"].as_str().unwrap().to_lowercase().contains("anki"));
        }
    }

    #[test]
    fn links_queue_until_the_ui_takes_them() {
        let pending = PendingLinks::default();
        assert!(pending.offer(vec!["jade://study/A".into()]).is_empty());
        assert_eq!(pending.take(), vec!["jade://study/A".to_owned()]);
        assert_eq!(
            pending.offer(vec!["jade://study/B".into()]),
            vec!["jade://study/B".to_owned()],
            "after the UI is ready links go straight out"
        );
        assert!(pending.take().is_empty());
    }
}
