//! Opening things from outside the app (P09.06): file associations (`.apkg`, `.colpkg`),
//! drag & drop onto any window, and `athena://` deep links.
//!
//! Everything is turned into one `deep_link` event for the main window:
//! - `athena://import?file=<percent-encoded absolute path>`: created **only** here, from a file
//!   the OS or a drop handed us. An external URL of this form is rejected, so a web page can't
//!   make the app open an arbitrary local file.
//! - `athena://study/<deck>`: allowed from outside.
//! - `athena://import?url=…` (remote download) is rejected (off by default for security; no
//!   setting enables it yet).
//!
//! Links that arrive before the UI is listening (first launch with a file argument) are
//! queued and handed over by `app_take_deep_links`.

use std::path::Path;
use std::sync::Mutex;

/// The app's URL scheme.
pub const SCHEME: &str = "athena";
/// Package extensions routed to the Import sheet (`.athenaplugin` later, P14.01).
pub const IMPORT_EXTENSIONS: &[&str] = &["apkg", "colpkg"];
/// Longest deep link accepted.
const MAX_LINK_LEN: usize = 2048;

/// The internal link that opens the Import sheet for a local package, if `path` is one.
pub fn file_link(path: &Path) -> Option<String> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    if !IMPORT_EXTENSIONS.contains(&ext.as_str()) || !path.is_absolute() {
        return None;
    }
    let text = path.to_str()?;
    Some(format!("{SCHEME}://import?file={}", percent_encode(text)))
}

/// Validates a deep link from outside the app. Only `athena://study/<deck>` passes.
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
pub fn links_from_args(args: impl IntoIterator<Item = String>) -> Vec<String> {
    args.into_iter()
        .filter_map(|arg| {
            if arg.starts_with(&format!("{SCHEME}:")) {
                accept_external(&arg)
            } else if arg.starts_with('-') {
                None // flags (e.g. from the OS or the dev runner)
            } else {
                let path = Path::new(&arg);
                path.is_file().then(|| file_link(path)).flatten()
            }
        })
        .collect()
}

/// Links for dropped paths (directories and unsupported files are ignored).
pub fn links_from_drop<'a>(paths: impl IntoIterator<Item = &'a Path>) -> Vec<String> {
    paths
        .into_iter()
        .filter(|p| p.is_file())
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

/// Links waiting for the UI. Tauri-managed.
#[derive(Debug, Default)]
pub struct PendingLinks(Mutex<PendingInner>);

#[derive(Debug, Default)]
struct PendingInner {
    ready: bool,
    links: Vec<String>,
}

impl PendingLinks {
    /// Queues `links` unless the UI is ready; returns the ones to emit now.
    pub fn offer(&self, links: Vec<String>) -> Vec<String> {
        match self.0.lock() {
            Ok(mut inner) if !inner.ready => {
                inner.links.extend(links);
                Vec::new()
            }
            _ => links,
        }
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
}

/// Focuses the main window and delivers `links` (queued until the UI is ready).
pub fn deliver(app: &tauri::AppHandle, links: Vec<String>) {
    use tauri::Manager;
    use tauri_specta::Event;
    if links.is_empty() {
        return;
    }
    let _ = super::windows::open_or_focus(app, crate::commands::windows::WindowKind::Main);
    let Some(pending) = app.try_state::<PendingLinks>() else {
        return;
    };
    for url in pending.offer(links) {
        if let Err(err) = (crate::events::DeepLinkEvent { url }).emit_to(app, "main") {
            eprintln!("deep_link emit failed: {err}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::store::tests::TempDir;

    #[test]
    fn package_files_become_import_links() {
        let dir = TempDir::new("open-files");
        let apkg = dir.path().join("My Deck (1).APKG");
        std::fs::write(&apkg, b"x").unwrap();
        let link = file_link(&apkg).unwrap();
        assert!(link.starts_with("athena://import?file="), "{link}");
        assert!(link.contains("My%20Deck%20%281%29.APKG"));
        assert_eq!(file_link(Path::new("relative/deck.apkg")), None);
        assert_eq!(file_link(Path::new("/tmp/notes.txt")), None);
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
            "athena://study/Spanish".into(),
            "athena://import?file=/etc/passwd".into(),
        ];
        let links = links_from_args(args);
        assert_eq!(links.len(), 2, "{links:?}");
        assert!(links[0].starts_with("athena://import?file="));
        assert_eq!(links[1], "athena://study/Spanish");
    }

    #[test]
    fn external_links_are_allowlisted() {
        assert_eq!(
            accept_external("athena://study/Japanese%3A%3AVocab/").as_deref(),
            Some("athena://study/Japanese%3A%3AVocab")
        );
        for bad in [
            "athena://import?file=/etc/passwd", // only created internally
            "athena://import?url=https://evil.example/x.apkg", // remote import disabled
            "athena://study/",
            "athena://study/x?y=1",
            "athena://settings",
            "athena:study/x",
            "https://study/x",
            "athena://study/a\nb",
        ] {
            assert_eq!(accept_external(bad), None, "{bad}");
        }
        assert_eq!(
            accept_external(&format!("athena://study/{}", "a".repeat(3000))),
            None
        );
    }

    #[test]
    fn drops_ignore_folders_and_other_files() {
        let dir = TempDir::new("open-drop");
        let apkg = dir.path().join("a.apkg");
        let txt = dir.path().join("b.txt");
        std::fs::write(&apkg, b"x").unwrap();
        std::fs::write(&txt, b"x").unwrap();
        let sub = dir.path().join("c.apkg"); // a directory named like a package
        std::fs::create_dir(&sub).unwrap();
        let links = links_from_drop([apkg.as_path(), txt.as_path(), sub.as_path()]);
        assert_eq!(links.len(), 1);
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
        assert_eq!(exts, IMPORT_EXTENSIONS);
        for a in assoc {
            assert!(!a["name"].as_str().unwrap().to_lowercase().contains("anki"));
        }
    }

    #[test]
    fn links_queue_until_the_ui_takes_them() {
        let pending = PendingLinks::default();
        assert!(pending.offer(vec!["athena://study/A".into()]).is_empty());
        assert_eq!(pending.take(), vec!["athena://study/A".to_owned()]);
        assert_eq!(
            pending.offer(vec!["athena://study/B".into()]),
            vec!["athena://study/B".to_owned()],
            "after the UI is ready links go straight out"
        );
        assert!(pending.take().is_empty());
    }
}
