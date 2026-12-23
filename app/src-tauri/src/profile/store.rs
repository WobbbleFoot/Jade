//! Profile folders under the app-data dir (P09.01).
//!
//! Layout: `<root>/profiles/<name>/collection.db` (+ `collection.media/`, `collection.lock`,
//! `backups/`) and `<root>/profiles.json` holding the last-used profile and open stamps.
//! Pure filesystem logic; no Tauri types, so it is unit-tested with temp dirs.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use jade_core::AppError;
use serde::{Deserialize, Serialize};

use crate::commands::profiles::ProfileInfo;

/// Collection file name inside a profile folder.
pub const COLLECTION_FILE: &str = "collection.db";
/// Backup folder name inside a profile folder.
pub const BACKUP_DIR: &str = "backups";
/// Index file name in the root.
pub const INDEX_FILE: &str = "profiles.json";
/// Start of the hidden folder name a removed profile gets until it is deleted.
const REMOVED_PREFIX: &str = ".removed-";
/// Start of the second name a backup has while it is being restored (not `.athena-*`: the next
/// backup deletes such files by their age).
pub(crate) const PINNED_PREFIX: &str = ".restoring-";
/// Longest accepted profile name, in characters.
const MAX_NAME_CHARS: usize = 64;

/// `profiles.json`.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Index {
    last_used: Option<String>,
    /// Profile name → last opened (seconds since the epoch).
    last_opened: BTreeMap<String, i64>,
}

/// Profiles rooted at one directory (the OS app-data dir in the app, a temp dir in tests).
#[derive(Debug, Clone)]
pub struct ProfileStore {
    root: PathBuf,
}

impl ProfileStore {
    /// A store under `root`; creates `root/profiles` if missing.
    pub fn new(root: impl Into<PathBuf>) -> Result<Self, AppError> {
        let store = Self { root: root.into() };
        fs::create_dir_all(store.profiles_dir())?;
        Ok(store)
    }

    fn profiles_dir(&self) -> PathBuf {
        self.root.join("profiles")
    }

    fn index_path(&self) -> PathBuf {
        self.root.join(INDEX_FILE)
    }

    /// Folder of profile `name` (validated).
    pub fn dir(&self, name: &str) -> Result<PathBuf, AppError> {
        Ok(self.profiles_dir().join(validate_name(name)?))
    }

    /// `collection.db` of profile `name`.
    pub fn collection_path(&self, name: &str) -> Result<PathBuf, AppError> {
        Ok(self.dir(name)?.join(COLLECTION_FILE))
    }

    /// Backup folder of profile `name`.
    pub fn backup_dir(&self, name: &str) -> Result<PathBuf, AppError> {
        Ok(self.dir(name)?.join(BACKUP_DIR))
    }

    /// Whether `name` never held a collection, as far as we can tell: it was not opened before
    /// and has no backups. Only then may a missing or empty collection file become a new one.
    pub fn is_new(&self, name: &str) -> Result<bool, AppError> {
        let no_backups = match fs::read_dir(self.backup_dir(name)?) {
            Ok(mut entries) => entries.next().is_none(),
            Err(err) => err.kind() == std::io::ErrorKind::NotFound,
        };
        Ok(no_backups && !self.read_index().last_opened.contains_key(name))
    }

    fn read_index(&self) -> Index {
        // A missing or corrupt index loses "last used" and which profiles were opened; never
        // block startup on it.
        fs::read(self.index_path())
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    fn write_index(&self, index: &Index) -> Result<(), AppError> {
        let tmp = self.root.join(format!("{INDEX_FILE}.tmp"));
        fs::write(&tmp, serde_json::to_vec_pretty(index)?)?;
        fs::rename(tmp, self.index_path())?;
        Ok(())
    }

    fn names(&self) -> Result<Vec<String>, AppError> {
        let mut names = Vec::new();
        for entry in fs::read_dir(self.profiles_dir())? {
            let entry = entry?;
            if entry.file_type()?.is_dir()
                && let Some(name) = entry.file_name().to_str()
                && validate_name(name).is_ok()
            {
                names.push(name.to_owned());
            }
        }
        Ok(names)
    }

    fn find(&self, name: &str) -> Result<Option<String>, AppError> {
        let wanted = name.to_lowercase();
        Ok(self
            .names()?
            .into_iter()
            .find(|n| n.to_lowercase() == wanted))
    }

    fn require(&self, name: &str) -> Result<(), AppError> {
        validate_name(name)?;
        if self.names()?.iter().any(|n| n == name) {
            Ok(())
        } else {
            Err(AppError::not_found(format!("no profile named \"{name}\""))
                .with_details(serde_json::json!({ "profile": name })))
        }
    }

    /// All profiles, last used first, then most recently opened, then by name.
    pub fn list(&self) -> Result<Vec<ProfileInfo>, AppError> {
        let index = self.read_index();
        let mut out: Vec<ProfileInfo> = self
            .names()?
            .into_iter()
            .map(|name| ProfileInfo {
                last_opened: index.last_opened.get(&name).copied(),
                name,
            })
            .collect();
        out.sort_by(|a, b| {
            let a_last = index.last_used.as_deref() == Some(a.name.as_str());
            let b_last = index.last_used.as_deref() == Some(b.name.as_str());
            b_last
                .cmp(&a_last)
                .then(b.last_opened.cmp(&a.last_opened))
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        Ok(out)
    }

    /// The profile to open on launch: the last used one, else the first; `None` only if there never
    /// was one. The folder of a used one can be gone. Opening it says so, which a launch into
    /// another or a new profile would hide.
    pub fn last_used(&self) -> Result<Option<String>, AppError> {
        let index = self.read_index();
        let mut opened = index.last_opened;
        opened.retain(|name, _| validate_name(name).is_ok());
        if let Some(name) = index.last_used.filter(|name| opened.contains_key(name)) {
            return Ok(Some(name));
        }
        if let Some(first) = self.list()?.into_iter().next() {
            return Ok(Some(first.name));
        }
        let latest = opened.into_iter().max_by_key(|(_, stamp)| *stamp);
        Ok(latest.map(|(name, _)| name))
    }

    /// Creates an empty profile folder. Names are unique case-insensitively.
    pub fn create(&self, name: &str) -> Result<(), AppError> {
        let name = validate_name(name)?;
        if self.find(name)?.is_some() {
            return Err(already_exists(name));
        }
        // An earlier profile of this name whose folder was deleted by hand: this one is new.
        let mut index = self.read_index();
        if index.last_opened.remove(name).is_some() {
            self.write_index(&index)?;
        }
        fs::create_dir_all(self.profiles_dir().join(name))?;
        Ok(())
    }

    /// Whether `old` may be renamed to `new`; changes nothing.
    pub fn check_rename(&self, old: &str, new: &str) -> Result<(), AppError> {
        self.require(old)?;
        validate_name(new)?;
        // A case-only rename of the same profile is allowed.
        if let Some(existing) = self.find(new)?
            && existing != old
        {
            return Err(already_exists(new));
        }
        Ok(())
    }

    /// Renames a profile folder and its index entries. The caller ensures it is not open.
    pub fn rename(&self, old: &str, new: &str) -> Result<(), AppError> {
        self.check_rename(old, new)?;
        if old == new {
            return Ok(());
        }
        let from = self.profiles_dir().join(old);
        let to = self.profiles_dir().join(new);
        if existing_case_only(old, new) {
            // Case-insensitive filesystems: go through a temporary name.
            let tmp = self
                .profiles_dir()
                .join(format!(".rename-{}", std::process::id()));
            fs::rename(&from, &tmp)?;
            // The list hides the temporary name: never leave the profile there.
            fs::rename(&tmp, &to).inspect_err(|_| {
                let _ = fs::rename(&tmp, &from);
            })?;
        } else {
            fs::rename(&from, &to)?;
        }
        let mut index = self.read_index();
        if index.last_used.as_deref() == Some(old) {
            index.last_used = Some(new.to_owned());
        }
        // Without a stamp it was never opened, whatever once had the new name.
        match index.last_opened.remove(old) {
            Some(stamp) => index.last_opened.insert(new.to_owned(), stamp),
            None => index.last_opened.remove(new),
        };
        // Renamed but not in the index, the next launch would look for the old name.
        self.write_index(&index).inspect_err(|_| {
            let _ = fs::rename(&to, &from);
        })
    }

    /// Removes a profile: from here on it is gone from the list and the index. Returns its folder,
    /// under a hidden name, for the caller to delete ([`ProfileStore::clean_up`] finishes a delete
    /// that was cut off). The caller ensures it is not open.
    pub fn remove(&self, name: &str) -> Result<PathBuf, AppError> {
        self.require(name)?;
        let dir = self.profiles_dir().join(name);
        let numbered = |n: u32| self.profiles_dir().join(format!("{REMOVED_PREFIX}{n}"));
        let mut n = 0;
        while numbered(n).exists() {
            n += 1;
        }
        let hidden = numbered(n);
        fs::rename(&dir, &hidden)?;
        let mut index = self.read_index();
        if index.last_used.as_deref() == Some(name) {
            index.last_used = None;
        }
        index.last_opened.remove(name);
        self.write_index(&index).inspect_err(|_| {
            let _ = fs::rename(&hidden, &dir);
        })?;
        Ok(hidden)
    }

    /// Finishes what an earlier run was stopped in: removed profiles are deleted, and a backup that
    /// was being restored has only its own name again.
    pub fn clean_up(&self) {
        delete_folders(&self.profiles_dir(), REMOVED_PREFIX);
        for name in self.names().unwrap_or_default() {
            let backups = self.profiles_dir().join(name).join(BACKUP_DIR);
            for entry in fs::read_dir(&backups).into_iter().flatten().flatten() {
                if let Some(own) = entry
                    .file_name()
                    .to_string_lossy()
                    .strip_prefix(PINNED_PREFIX)
                {
                    unpin(&entry.path(), &backups.join(own));
                }
            }
        }
    }

    /// Deletes the copies core makes to try a file with a `-journal` on
    /// (`storage/sqlite.rs`, `try_on_a_copy`), left by a start that was killed. Only under the
    /// profile's lock: nobody else is using one then.
    pub fn delete_trial_copies(&self, name: &str) -> Result<(), AppError> {
        delete_folders(&self.dir(name)?, &format!("{COLLECTION_FILE}.check-"));
        Ok(())
    }

    /// Records `name` as last used, opened at `now_secs`.
    pub fn mark_opened(&self, name: &str, now_secs: i64) -> Result<(), AppError> {
        self.require(name)?;
        let mut index = self.read_index();
        index.last_used = Some(name.to_owned());
        index.last_opened.insert(name.to_owned(), now_secs);
        self.write_index(&index)
    }
}

/// Takes the second name `pinned` from a backup, which keeps its `own` name or gets it back.
pub(crate) fn unpin(pinned: &Path, own: &Path) {
    let _ = if own.exists() {
        fs::remove_file(pinned)
    } else {
        fs::rename(pinned, own)
    };
}

/// Deletes the folders in `parent` whose names start with `prefix`. What can't be deleted now is
/// left for the next time.
fn delete_folders(parent: &Path, prefix: &str) {
    for entry in fs::read_dir(parent).into_iter().flatten().flatten() {
        let ours = entry.file_name().to_string_lossy().starts_with(prefix);
        // Not through a link: `file_type` doesn't follow it.
        if ours && entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

fn existing_case_only(old: &str, new: &str) -> bool {
    old != new && old.to_lowercase() == new.to_lowercase()
}

fn already_exists(name: &str) -> AppError {
    AppError::conflict(format!("a profile named \"{name}\" already exists"))
        .with_details(serde_json::json!({ "profile": name }))
}

/// Profile names become folder names: reject anything that could escape `profiles/` or is
/// invalid on any desktop OS (Windows is the strictest).
pub fn validate_name(name: &str) -> Result<&str, AppError> {
    let invalid = |why: &str| {
        Err(
            AppError::invalid_input(format!("invalid profile name: {why}"))
                .with_details(serde_json::json!({ "field": "name" })),
        )
    };
    if name.trim().is_empty() {
        return invalid("empty");
    }
    if name != name.trim() {
        return invalid("leading or trailing spaces");
    }
    if name.chars().count() > MAX_NAME_CHARS {
        return invalid("too long");
    }
    if name.starts_with('.') || name.ends_with('.') {
        return invalid("starts or ends with a dot");
    }
    if name.chars().any(|c| {
        c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
    }) {
        return invalid("contains a reserved character");
    }
    let stem = name.split('.').next().unwrap_or(name).to_ascii_uppercase();
    const RESERVED: [&str; 4] = ["CON", "PRN", "AUX", "NUL"];
    let numbered = (stem.starts_with("COM") || stem.starts_with("LPT"))
        && stem.len() == 4
        && stem.as_bytes()[3].is_ascii_digit();
    if RESERVED.contains(&stem.as_str()) || numbered {
        return invalid("reserved by the operating system");
    }
    Ok(name)
}

/// Whether `path` lies inside `root` lexically.
#[cfg(test)]
pub fn is_inside(root: &std::path::Path, path: &std::path::Path) -> bool {
    path.starts_with(root)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use jade_core::AppErrorKind;

    /// A self-deleting temp dir (no extra dev-dependency).
    pub(crate) struct TempDir(PathBuf);

    impl TempDir {
        pub(crate) fn new(tag: &str) -> Self {
            use std::sync::atomic::{AtomicU32, Ordering};
            static N: AtomicU32 = AtomicU32::new(0);
            let path = std::env::temp_dir().join(format!(
                "jade-{tag}-{}-{}",
                std::process::id(),
                N.fetch_add(1, Ordering::Relaxed)
            ));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
        pub(crate) fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn names(store: &ProfileStore) -> Vec<String> {
        store.list().unwrap().into_iter().map(|p| p.name).collect()
    }

    #[test]
    fn create_list_and_last_used_order() {
        let dir = TempDir::new("store");
        let store = ProfileStore::new(dir.path()).unwrap();
        assert!(store.list().unwrap().is_empty());
        assert_eq!(store.last_used().unwrap(), None);
        store.create("User 1").unwrap();
        store.create("bob").unwrap();
        store.create("Alice").unwrap();
        assert_eq!(names(&store), ["Alice", "bob", "User 1"]);
        store.mark_opened("bob", 100).unwrap();
        store.mark_opened("User 1", 50).unwrap();
        assert_eq!(names(&store), ["User 1", "bob", "Alice"]);
        assert_eq!(store.last_used().unwrap().as_deref(), Some("User 1"));
        assert_eq!(store.list().unwrap()[1].last_opened, Some(100));
    }

    #[test]
    fn duplicates_are_case_insensitive() {
        let dir = TempDir::new("store");
        let store = ProfileStore::new(dir.path()).unwrap();
        store.create("User 1").unwrap();
        let err = store.create("user 1").unwrap_err();
        assert_eq!(err.kind, AppErrorKind::Conflict);
    }

    #[test]
    fn rename_moves_folder_and_index() {
        let dir = TempDir::new("store");
        let store = ProfileStore::new(dir.path()).unwrap();
        store.create("a").unwrap();
        store.create("b").unwrap();
        fs::write(store.collection_path("a").unwrap(), b"x").unwrap();
        store.mark_opened("a", 7).unwrap();
        assert_eq!(
            store.rename("a", "b").unwrap_err().kind,
            AppErrorKind::Conflict
        );
        store.rename("a", "c").unwrap();
        assert!(store.collection_path("c").unwrap().exists());
        assert_eq!(store.last_used().unwrap().as_deref(), Some("c"));
        assert_eq!(store.list().unwrap()[0].last_opened, Some(7));
        store.rename("c", "C").unwrap();
        assert_eq!(names(&store), ["C", "b"]);
        assert_eq!(
            store.rename("missing", "x").unwrap_err().kind,
            AppErrorKind::NotFound
        );
    }

    #[test]
    fn remove_deletes_data_and_index() {
        let dir = TempDir::new("store");
        let store = ProfileStore::new(dir.path()).unwrap();
        store.create("a").unwrap();
        store.mark_opened("a", 1).unwrap();
        store.remove("a").unwrap();
        assert!(!store.dir("a").unwrap().exists());
        assert!(store.list().unwrap().is_empty());
        assert_eq!(store.remove("a").unwrap_err().kind, AppErrorKind::NotFound);
    }

    #[test]
    fn corrupt_index_is_ignored() {
        let dir = TempDir::new("store");
        let store = ProfileStore::new(dir.path()).unwrap();
        store.create("a").unwrap();
        fs::write(dir.path().join(INDEX_FILE), b"{not json").unwrap();
        assert_eq!(names(&store), ["a"]);
        store.mark_opened("a", 3).unwrap();
        assert_eq!(store.list().unwrap()[0].last_opened, Some(3));
    }

    #[test]
    fn names_cannot_escape_or_be_reserved() {
        for bad in [
            "", " ", " a", "a ", "..", ".", ".hidden", "a.", "a/b", "a\\b", "../x", "C:", "a*",
            "con", "NUL.txt", "com1", "LPT9", "a\u{0}b",
        ] {
            let err = validate_name(bad).unwrap_err();
            assert_eq!(err.kind, AppErrorKind::InvalidInput, "{bad:?}");
        }
        for good in ["User 1", "Ünïcødé", "a.b", "console", "com10"] {
            assert!(validate_name(good).is_ok(), "{good:?}");
        }
        assert!(validate_name(&"x".repeat(65)).is_err());
        let dir = TempDir::new("store");
        let store = ProfileStore::new(dir.path()).unwrap();
        assert!(store.create("../evil").is_err());
        assert!(is_inside(dir.path(), &store.dir("ok").unwrap()));
    }
}
