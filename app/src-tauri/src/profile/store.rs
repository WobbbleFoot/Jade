//! Profile folders under the app-data dir (P09.01).
//!
//! Layout: `<root>/profiles/<name>/collection.db` (+ `collection.media/`, `collection.lock`,
//! `backups/`) and `<root>/profiles.json` holding the last-used profile and open stamps.
//! Pure filesystem logic; no Tauri types, so it is unit-tested with temp dirs.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

use jade_core::AppError;
use serde::{Deserialize, Serialize};

use super::lock::CollectionLock;
use crate::commands::profiles::ProfileInfo;

/// Collection file name inside a profile folder.
pub const COLLECTION_FILE: &str = "collection.db";
/// Folder of all profiles inside the root.
pub(super) const PROFILES_DIR: &str = "profiles";
/// Backup folder name inside a profile folder.
pub const BACKUP_DIR: &str = "backups";
/// Index file name in the root.
pub const INDEX_FILE: &str = "profiles.json";
/// Start of the hidden folder name a removed profile gets until it is deleted.
pub(super) const REMOVED_PREFIX: &str = ".removed-";
/// Holds a profile, under its old name, while a rename changes only the case of that name.
pub(super) const RENAMING_DIR: &str = ".renaming";
/// Start of the hidden name such a profile had before [`RENAMING_DIR`], in no released version. It
/// doesn't say whose it is, so it is only reported.
const OLD_RENAMING_PREFIX: &str = ".rename-";
/// Start of the second name a backup has while it is being restored (not the backup job's own prefix: the next
/// backup deletes such files by their age).
pub(crate) const PINNED_PREFIX: &str = ".restoring-";
/// Start of the name of a copy that is to become one. Never complete, so never put back.
pub(crate) const PINNING_PREFIX: &str = ".pinning-";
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

impl Index {
    /// A missing or corrupt index loses "last used" and which profiles were opened; never block
    /// startup on it.
    fn read(root: &Path) -> Self {
        fs::read(root.join(INDEX_FILE))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    /// Drops what is known about `name`.
    fn forget(&mut self, name: &str) {
        if self.last_used.as_deref() == Some(name) {
            self.last_used = None;
        }
        self.last_opened.remove(name);
    }

    /// Moves what is known about `old` to `new`.
    fn rename(&mut self, old: &str, new: &str) {
        if self.last_used.as_deref() == Some(old) {
            self.last_used = Some(new.to_owned());
        }
        // Without a stamp it was never opened, whatever once had the new name.
        match self.last_opened.remove(old) {
            Some(stamp) => self.last_opened.insert(new.to_owned(), stamp),
            None => self.last_opened.remove(new),
        };
    }
}

/// The profiles that were used in the data folder `root`, by its index alone, in order.
pub(super) fn used_profiles(root: &Path) -> Vec<String> {
    let index = Index::read(root);
    let mut names: BTreeSet<String> = index.last_opened.into_keys().collect();
    names.extend(index.last_used);
    names.into_iter().collect()
}

/// What a case-only rename has done so far.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Step {
    /// The folder to hide the profile in exists.
    Prepared,
    /// The profile is in it.
    Hidden,
    /// The profile has its new name.
    Renamed,
    /// The index has it too.
    Indexed,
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
        create_private_dir(&store.profiles_dir())?;
        store.repair_renames();
        for entry in fs::read_dir(store.profiles_dir())?.flatten() {
            if entry
                .file_name()
                .to_string_lossy()
                .starts_with(OLD_RENAMING_PREFIX)
            {
                eprintln!("whose profile is this? {}", entry.path().display());
            }
        }
        #[cfg(unix)]
        store.tighten();
        Ok(store)
    }

    /// [`Self::finish_renames`], which never stops its caller: a profile that can't be put back now
    /// can be later.
    fn repair_renames(&self) {
        if let Err(err) = self.finish_renames() {
            eprintln!("could not finish a profile rename: {}", err.message);
        }
    }

    /// Finishes a case-only rename that was cut off: a hidden profile gets its old name back, and
    /// an index that still has the old name of a renamed folder follows it.
    fn finish_renames(&self) -> Result<(), AppError> {
        let aside = self.profiles_dir().join(RENAMING_DIR);
        if !aside.exists() && self.stale_cases(&self.read_index())?.is_empty() {
            return Ok(());
        }
        // Taken by a rename that is still running, in another copy of the app: it ends by itself.
        let Ok(_lock) = CollectionLock::acquire(&self.root) else {
            return Ok(());
        };
        // Read again: only now nobody else changes any of it.
        for (hidden, name) in self.hidden_by_rename()? {
            if self.find(&name)?.is_some() {
                eprintln!("a profile has the name of {}", hidden.display());
            } else {
                fs::rename(&hidden, self.profiles_dir().join(&name))?;
            }
        }
        // Only when empty.
        let _ = fs::remove_dir(&aside);
        let mut index = self.read_index();
        let stale = self.stale_cases(&index)?;
        for (old, new) in &stale {
            if index.last_opened.contains_key(new) {
                // The folder's profile has its own entry, so the other one's profile is gone.
                index.forget(old);
            } else {
                index.rename(old, new);
            }
        }
        if stale.is_empty() {
            return Ok(());
        }
        self.write_index(&index)
    }

    /// The profiles in [`RENAMING_DIR`], with their names.
    fn hidden_by_rename(&self) -> Result<Vec<(PathBuf, String)>, AppError> {
        let aside = self.profiles_dir().join(RENAMING_DIR);
        if !aside.exists() {
            return Ok(Vec::new());
        }
        let mut hidden = Vec::new();
        for entry in fs::read_dir(aside)? {
            let entry = entry?;
            let name = entry.file_name().to_str().map(str::to_owned);
            if let Some(name) = name.filter(|n| validate_name(n).is_ok()) {
                hidden.push((entry.path(), name));
            }
        }
        Ok(hidden)
    }

    /// Names in the index whose folder differs from them only in case, with the folder's name. Not
    /// a folder that never held a collection: a rename doesn't leave one for a used profile.
    fn stale_cases(&self, index: &Index) -> Result<Vec<(String, String)>, AppError> {
        let folders = self.names()?;
        // Each name once: moving it a second time would drop its stamp.
        let known: BTreeSet<_> = index.last_opened.keys().chain(&index.last_used).collect();
        let mut stale = Vec::new();
        for name in known.into_iter().filter(|name| !folders.contains(name)) {
            let mut same = folders.iter().filter(|f| existing_case_only(name, f));
            if let (Some(folder), None) = (same.next(), same.next())
                && (self.collection_path(folder)?.exists() || !self.no_backups(folder)?)
            {
                stale.push((name.clone(), folder.clone()));
            }
        }
        Ok(stale)
    }

    /// Takes the access of other users away from the root and the profile folders that already
    /// existed (MEDIA-RESPONSE-CAP). A folder that belongs to someone else stays as it is, and a
    /// failure (a disk without permissions) never stops the start.
    #[cfg(unix)]
    fn tighten(&self) {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        let profiles = self.names().unwrap_or_default();
        let open: Vec<_> = [self.root.clone(), self.profiles_dir()]
            .into_iter()
            .chain(profiles.iter().map(|n| self.profiles_dir().join(n)))
            .filter_map(|dir| fs::metadata(&dir).ok().map(|meta| (dir, meta)))
            .filter(|(_, meta)| meta.mode() & 0o077 != 0)
            .collect();
        if open.is_empty() {
            return;
        }
        let me = self.own_uid();
        for (dir, meta) in open {
            let tightened = match &me {
                Ok(uid) if *uid == meta.uid() => {
                    fs::set_permissions(&dir, fs::Permissions::from_mode(meta.mode() & 0o7700))
                }
                Ok(_) => Err(std::io::Error::other("it belongs to another user")),
                Err(err) => Err(std::io::Error::new(err.kind(), err.to_string())),
            };
            if let Err(err) = tightened {
                eprintln!("could not make {} private: {err}", dir.display());
            }
        }
    }

    /// This process's user, read from a file it creates in the root (the standard library has no
    /// call for it).
    #[cfg(unix)]
    fn own_uid(&self) -> std::io::Result<u32> {
        use std::os::unix::fs::MetadataExt;
        let probe = self.root.join(format!(".owner-{}", std::process::id()));
        let _ = fs::remove_file(&probe);
        let uid = fs::File::create_new(&probe)?.metadata().map(|m| m.uid());
        let _ = fs::remove_file(&probe);
        uid
    }

    fn profiles_dir(&self) -> PathBuf {
        self.root.join(PROFILES_DIR)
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

    /// The first of these that exists: the collection file, its backups, its folder, the folder of
    /// all profiles.
    pub fn whats_left(&self, name: &str) -> Result<PathBuf, AppError> {
        let kept = [
            self.collection_path(name)?,
            self.backup_dir(name)?,
            self.dir(name)?,
        ];
        let kept = kept.into_iter().find(|path| path.exists());
        Ok(kept.unwrap_or_else(|| self.profiles_dir()))
    }

    /// Whether `name` never held a collection, as far as we can tell: it was not opened before
    /// and has no backups. Only then may a missing or empty collection file become a new one.
    pub fn is_new(&self, name: &str) -> Result<bool, AppError> {
        Ok(self.no_backups(name)? && !self.read_index().last_opened.contains_key(name))
    }

    /// Whether `name` has no backups. One whose backups can't be read may have some.
    fn no_backups(&self, name: &str) -> Result<bool, AppError> {
        Ok(match fs::read_dir(self.backup_dir(name)?) {
            Ok(mut entries) => entries.next().is_none(),
            Err(err) => err.kind() == std::io::ErrorKind::NotFound,
        })
    }

    fn read_index(&self) -> Index {
        Index::read(&self.root)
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
        self.repair_renames();
        // A profile that is still hidden keeps its name, or it could never come back.
        let hidden = self.hidden_by_rename()?;
        let is_hidden = |(_, held): &(PathBuf, String)| held.to_lowercase() == name.to_lowercase();
        if self.find(name)?.is_some() || hidden.iter().any(is_hidden) {
            return Err(already_exists(name));
        }
        // An earlier profile of this name, in any case, whose folder was deleted by hand: this one
        // is new.
        let before = self.read_index();
        let mut index = before.clone();
        let known = before.last_opened.keys().chain(&before.last_used);
        for old in known.filter(|old| old.to_lowercase() == name.to_lowercase()) {
            index.forget(old);
        }
        if index != before {
            self.write_index(&index)?;
        }
        create_private_dir(&self.profiles_dir().join(name))?;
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
        self.rename_with(old, new, &|_| {})
    }

    /// [`Self::rename`], which tells `at` about each step of a case-only rename once it is done.
    /// Tests cut it off there.
    fn rename_with(&self, old: &str, new: &str, at: &dyn Fn(Step)) -> Result<(), AppError> {
        self.check_rename(old, new)?;
        if old == new {
            return Ok(());
        }
        let from = self.profiles_dir().join(old);
        let to = self.profiles_dir().join(new);
        let mut lock = None;
        if existing_case_only(old, new) {
            // Case-insensitive filesystems: go through another folder. The list hides it, so if
            // this is cut off, the next start puts the profile back (`finish_renames`), and the
            // lock keeps a start from doing that now.
            lock = Some(CollectionLock::acquire(&self.root)?);
            let aside = self.profiles_dir().join(RENAMING_DIR);
            create_private_dir(&aside)?;
            at(Step::Prepared);
            let hidden = aside.join(old);
            fs::rename(&from, &hidden)?;
            at(Step::Hidden);
            // Never leave the profile there.
            fs::rename(&hidden, &to).inspect_err(|_| {
                let _ = fs::rename(&hidden, &from);
            })?;
            at(Step::Renamed);
            let _ = fs::remove_dir(&aside);
        } else {
            fs::rename(&from, &to)?;
        }
        let mut index = self.read_index();
        index.rename(old, new);
        // Renamed but not in the index, the next launch would look for the old name.
        self.write_index(&index).inspect_err(|_| {
            let _ = fs::rename(&to, &from);
        })?;
        at(Step::Indexed);
        drop(lock);
        Ok(())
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

    /// Deletes what an earlier run left of removed profiles. Can take long, and needs no lock:
    /// nothing uses a hidden folder.
    pub fn clean_up(&self) {
        delete_folders(&self.profiles_dir(), REMOVED_PREFIX);
    }

    /// Clears what a killed run left in a profile. Only under the profile's lock: nobody else is
    /// using any of it then.
    ///
    /// These are the copies core makes to try a file with a `-journal` on (`storage/sqlite.rs`,
    /// `try_on_a_copy`), and the second names of backups that were being restored.
    pub fn tidy(&self, name: &str) -> Result<(), AppError> {
        delete_folders(&self.dir(name)?, &format!("{COLLECTION_FILE}.check-"));
        let backups = self.backup_dir(name)?;
        for entry in fs::read_dir(&backups).into_iter().flatten().flatten() {
            let file = entry.file_name();
            let file = file.to_string_lossy();
            if let Some(own) = file.strip_prefix(PINNED_PREFIX) {
                unpin(&entry.path(), &backups.join(own));
            } else if file.starts_with(PINNING_PREFIX) {
                let _ = fs::remove_file(entry.path());
            }
        }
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

/// `fs::create_dir_all`, but only this user can enter the folders it creates (Unix).
pub(super) fn create_private_dir(path: &Path) -> std::io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(path)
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

    #[cfg(unix)]
    fn mode(path: &Path) -> u32 {
        use std::os::unix::fs::PermissionsExt;
        fs::metadata(path).unwrap().permissions().mode() & 0o777
    }

    /// MEDIA-RESPONSE-CAP: other users of the machine can't look into the data folder. (With the
    /// usual umask, 022, the folders would be 0755.)
    #[cfg(unix)]
    #[test]
    fn new_folders_are_private() {
        let dir = TempDir::new("private-new");
        let root = dir.path().join("data");
        let store = ProfileStore::new(&root).unwrap();
        store.create("Ann").unwrap();
        for path in [&root, &root.join("profiles"), &root.join("profiles/Ann")] {
            assert_eq!(mode(path), 0o700, "{}", path.display());
        }
    }

    /// Folders from before are tightened at start; what other users could not do anyway, and
    /// folders that are not a profile, stay as they are.
    #[cfg(unix)]
    #[test]
    fn existing_folders_are_tightened_at_start() {
        use std::os::unix::fs::PermissionsExt;
        let dir = TempDir::new("private-old");
        let root = dir.path().join("data");
        let elsewhere = dir.path().join("elsewhere");
        let profiles = root.join("profiles");
        for (path, bits) in [
            (&root, 0o755),
            (&profiles, 0o775),
            (&profiles.join("Ann"), 0o755),
            (&profiles.join("Bob"), 0o500),
            (&elsewhere, 0o755),
        ] {
            fs::create_dir_all(path).unwrap();
            fs::set_permissions(path, fs::Permissions::from_mode(0o700)).unwrap();
            if path != &profiles && path != &root {
                fs::set_permissions(path, fs::Permissions::from_mode(bits)).unwrap();
            }
        }
        std::os::unix::fs::symlink(&elsewhere, profiles.join("Link")).unwrap();
        for (path, bits) in [(&profiles, 0o775), (&root, 0o755)] {
            fs::set_permissions(path, fs::Permissions::from_mode(bits)).unwrap();
        }

        ProfileStore::new(&root).unwrap();
        assert_eq!(mode(&root), 0o700);
        assert_eq!(mode(&profiles), 0o700);
        assert_eq!(mode(&profiles.join("Ann")), 0o700);
        assert_eq!(mode(&profiles.join("Bob")), 0o500);
        assert_eq!(mode(&elsewhere), 0o755, "a link is not followed");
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

    /// A store with a used profile "ann" whose collection holds "x", and a second one.
    fn store_with_ann(dir: &TempDir) -> ProfileStore {
        let store = ProfileStore::new(dir.path()).unwrap();
        store.create("bob").unwrap();
        store.create("ann").unwrap();
        fs::write(store.collection_path("ann").unwrap(), b"x").unwrap();
        store.mark_opened("bob", 3).unwrap();
        store.mark_opened("ann", 7).unwrap();
        store
    }

    /// The profile is there under `name` alone, with its data, its stamp and as the last used one.
    fn assert_whole(store: &ProfileStore, name: &str, when: &str) {
        assert_eq!(names(store), [name, "bob"], "{when}");
        assert_eq!(store.last_used().unwrap().as_deref(), Some(name), "{when}");
        let list = store.list().unwrap();
        assert_eq!(list[0].last_opened, Some(7), "{when}");
        assert_eq!(list[1].last_opened, Some(3), "{when}");
        let collection = store.collection_path(name).unwrap();
        assert_eq!(fs::read(collection).unwrap(), b"x", "{when}");
        assert_eq!(store.read_index().last_opened.len(), 2, "{when}");
        let hidden: Vec<_> = fs::read_dir(store.profiles_dir())
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .filter(|n| n.starts_with('.'))
            .collect();
        assert!(hidden.is_empty(), "{when}: {hidden:?}");
    }

    /// SAFE-EDGES: a rename that is cut off after any step loses nothing. The panic stands for the
    /// end of the process: nothing after it runs, and the lock goes.
    #[test]
    fn a_case_only_rename_cut_off_anywhere_is_put_right_at_the_next_start() {
        for (stop, name) in [
            (Step::Prepared, "ann"),
            (Step::Hidden, "ann"),
            (Step::Renamed, "Ann"),
            (Step::Indexed, "Ann"),
        ] {
            let when = format!("cut off at {stop:?}");
            let dir = TempDir::new("rename-cut");
            let store = store_with_ann(&dir);
            let cut = std::panic::catch_unwind(|| {
                store.rename_with("ann", "Ann", &|step| {
                    if step == stop {
                        panic!("{step:?}, as the test wants");
                    }
                })
            });
            assert!(cut.is_err(), "{when}");
            if stop == Step::Hidden {
                assert_eq!(names(&store), ["bob"], "{when}: nobody sees it");
            }
            assert_whole(&ProfileStore::new(dir.path()).unwrap(), name, &when);
            // And the rename works now.
            let store = ProfileStore::new(dir.path()).unwrap();
            store.rename(name, "ANN").unwrap();
            assert_whole(&store, "ANN", &when);
        }
    }

    /// The start itself can be cut off between the folder and the index.
    #[test]
    fn a_start_cut_off_while_it_puts_a_profile_back_is_finished_by_the_next() {
        let dir = TempDir::new("rename-twice");
        let store = store_with_ann(&dir);
        let profiles = store.profiles_dir();
        fs::create_dir(profiles.join(RENAMING_DIR)).unwrap();
        // The profile is back; the empty folder and half an index are left.
        fs::write(dir.path().join(format!("{INDEX_FILE}.tmp")), b"{\"last").unwrap();
        assert_whole(
            &ProfileStore::new(dir.path()).unwrap(),
            "ann",
            "folder left",
        );
    }

    /// While another copy of the app renames, a start leaves its profile alone.
    #[test]
    fn a_start_waits_for_a_rename_that_is_still_running() {
        let dir = TempDir::new("rename-busy");
        let store = store_with_ann(&dir);
        let seen = std::cell::Cell::new(false);
        store
            .rename_with("ann", "Ann", &|step| {
                if step == Step::Hidden {
                    let other = ProfileStore::new(dir.path()).unwrap();
                    assert_eq!(names(&other), ["bob"]);
                    seen.set(true);
                }
            })
            .unwrap();
        assert!(seen.get());
        assert_whole(&store, "Ann", "after");
    }

    /// The hidden name used before says nothing about the profile, so nobody guesses: the folder
    /// stays as it is, even if just one profile is missing.
    #[test]
    fn a_folder_with_the_earlier_hidden_name_is_left_alone() {
        let dir = TempDir::new("rename-old");
        let store = store_with_ann(&dir);
        let hidden = store.profiles_dir().join(".rename-4242");
        fs::rename(store.profiles_dir().join("ann"), &hidden).unwrap();
        let store = ProfileStore::new(dir.path()).unwrap();
        assert_eq!(names(&store), ["bob"]);
        assert_eq!(fs::read(hidden.join(COLLECTION_FILE)).unwrap(), b"x");
    }

    /// "ann" was used, its folder was deleted by hand, and "Ann" is a new profile: it gets nothing
    /// of the old one, or its missing collection would count as lost and it could not be opened.
    #[test]
    fn a_new_profile_takes_nothing_from_a_deleted_one_of_another_case() {
        let dir = TempDir::new("case-new");
        let store = store_with_ann(&dir);
        fs::remove_dir_all(store.dir("ann").unwrap()).unwrap();
        store.create("Ann").unwrap();
        let store = ProfileStore::new(dir.path()).unwrap();
        assert!(store.is_new("Ann").unwrap());
        assert_eq!(store.last_used().unwrap().as_deref(), Some("bob"));
        let index = store.read_index();
        assert_eq!(index.last_used, None);
        assert_eq!(index.last_opened.into_keys().collect::<Vec<_>>(), ["bob"]);
    }

    /// The same with an index that `create` didn't clean (an earlier build, or a folder made by
    /// hand): the start gives an empty folder no stamp.
    #[test]
    fn a_start_gives_an_empty_folder_no_stamp_of_another_case() {
        let dir = TempDir::new("case-empty");
        let store = store_with_ann(&dir);
        fs::remove_dir_all(store.dir("ann").unwrap()).unwrap();
        fs::create_dir(store.profiles_dir().join("Ann")).unwrap();
        let store = ProfileStore::new(dir.path()).unwrap();
        assert!(store.is_new("Ann").unwrap());
        // With a backup it did hold a collection: the stamp follows, and nothing starts it anew.
        let backups = store.backup_dir("Ann").unwrap();
        fs::create_dir(&backups).unwrap();
        fs::write(backups.join("one.colpkg"), b"b").unwrap();
        let store = ProfileStore::new(dir.path()).unwrap();
        assert_eq!(store.last_used().unwrap().as_deref(), Some("Ann"));
        assert_eq!(store.read_index().last_opened.get("Ann"), Some(&7));
    }

    /// A folder with its own stamp keeps it; only the entry without a folder goes.
    #[test]
    fn a_start_keeps_the_own_stamp_of_a_folder() {
        let dir = TempDir::new("case-both");
        let store = store_with_ann(&dir);
        fs::rename(store.dir("ann").unwrap(), store.dir("Ann").unwrap()).unwrap();
        let mut index = store.read_index();
        index.last_opened.insert("Ann".into(), 9);
        store.write_index(&index).unwrap();
        let index = ProfileStore::new(dir.path()).unwrap().read_index();
        assert_eq!(index.last_opened.get("Ann"), Some(&9));
        assert_eq!(index.last_opened.get("ann"), None);
        assert_eq!(index.last_used, None);
    }

    /// The start could not put "ann" back. A new profile must not take its name, in any case; once
    /// the way is free, `create` puts it back itself.
    #[test]
    fn a_new_profile_cannot_take_the_name_of_a_hidden_one() {
        let dir = TempDir::new("case-hidden");
        let store = store_with_ann(&dir);
        let aside = store.profiles_dir().join(RENAMING_DIR);
        fs::create_dir(&aside).unwrap();
        fs::rename(store.dir("ann").unwrap(), aside.join("ann")).unwrap();
        let busy = CollectionLock::acquire(dir.path()).unwrap();
        for name in ["ann", "Ann"] {
            let err = store.create(name).unwrap_err();
            assert_eq!(err.kind, AppErrorKind::Conflict, "{name}");
        }
        store.create("eve").unwrap();
        fs::remove_dir(store.dir("eve").unwrap()).unwrap();
        drop(busy);
        let err = store.create("Ann").unwrap_err();
        assert_eq!(err.kind, AppErrorKind::Conflict);
        assert_whole(&store, "ann", "put back by create");
    }

    /// Never over another profile, and never a guess between two folders.
    #[test]
    fn putting_a_profile_back_replaces_nothing() {
        let dir = TempDir::new("rename-taken");
        let store = store_with_ann(&dir);
        let aside = store.profiles_dir().join(RENAMING_DIR);
        fs::create_dir_all(aside.join("ANN")).unwrap();
        fs::write(aside.join("ANN").join(COLLECTION_FILE), b"y").unwrap();
        let store = ProfileStore::new(dir.path()).unwrap();
        assert_eq!(names(&store), ["ann", "bob"]);
        assert_eq!(
            fs::read(store.collection_path("ann").unwrap()).unwrap(),
            b"x"
        );
        assert_eq!(
            fs::read(aside.join("ANN").join(COLLECTION_FILE)).unwrap(),
            b"y"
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
