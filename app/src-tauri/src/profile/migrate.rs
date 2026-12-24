//! One-time app-data migration when the app id changes (BRAND-JADE-b, A-NAME-JADE).
//!
//! The data folders are named after the app id, so the new id would otherwise start the user on an
//! empty profile. For each *root* (data, config, the web view's store...) this copies the old
//! folder to the new one, proves the copy, and only then makes it visible:
//!
//! 1. What to do ([`plan`]). Old absent or without a profile: nothing, and nothing is written, so a
//!    later start can still move. Used profiles without a collection or a backup: the start says so and
//!    ends, because a copy without cards would pass for the finished move. New present: never touch either
//!    ([`Outcome::BothExist`]), except a new data folder that was never in use while the old one has
//!    profiles: the user must not get an empty app, so it moves aside (step 7). One that was in use
//!    and has no profile now is not replaced: its disk may be away, so the start says so and ends.
//! 2. Take a shared lock on every old `collection.lock`; a profile still open in the previous
//!    version fails with `Conflict`.
//! 3. Copy into `<new>.migrating`, once the disk has room for all of it. Lock files, SQLite's
//!    `-shm` files and special files are left out. Folders are private, files owner-writable and with their
//!    times. A link stays a link to the same place, so media on another disk stay there. Only a
//!    link that leads to a collection is followed: this version must never write in the old one's.
//! 4. Verify against the original: file set, sizes, link targets, bytes of SQLite files, that the
//!    original did not change meanwhile, then core's integrity check. A failed integrity check on a
//!    byte-identical copy is a warning in the marker, not a block: the original was already damaged
//!    (Check Database exists).
//! 5. Flush it all to disk.
//! 6. Run [`Hooks::before_commit`] once. Nothing uses it in v1 (`sync_auth.rs`, "The app id").
//! 7. Write and fsync `.migrated-from.json`, then atomically rename the staging folder. A new
//!    folder that is in the way is renamed to `<new>.set-aside`, never deleted.
//!
//! Every root is staged and verified before any root is committed, so a failure leaves nothing
//! half-migrated. A failure removes only the staging folders this run created: **the old data is
//! never deleted, modified or moved** and the new folder stays absent (never an empty one).
//! Best-effort roots (everything but the data root) report [`Outcome::Failed`] instead of
//! aborting, whichever step fails.
//!
//! The engine is pure over the folders it is given: tests run it on temp dirs. [`start`] decides
//! when it runs, `shell/moving.rs` says what the user must know.

use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File, OpenOptions, TryLockError};
use std::io::{ErrorKind, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, AtomicUsize, Ordering};
use std::time::{Duration, SystemTime};

use jade_core::AppError;
use jade_core::backup::list_backups;
use jade_core::time::Clock;
use serde::{Deserialize, Serialize};

use super::lock::LOCK_FILE;
use super::store::{
    BACKUP_DIR, COLLECTION_FILE, PROFILES_DIR, REMOVED_PREFIX, RENAMING_DIR, create_private_dir,
    used_profiles,
};

pub mod start;
pub use start::{Moved, News, at_start, news, settle};

/// The app id this version replaces (private: the only place that knows it).
const PREVIOUS_APP_ID: &str = "io.github.wobbblefoot.athena";
/// Marker written into every migrated folder.
pub const MARKER_FILE: &str = ".migrated-from.json";
/// Suffix of the staging folder next to the new folder.
pub const STAGING_SUFFIX: &str = ".migrating";
/// Suffix of a new folder without a profile that was in the way.
pub const ASIDE_SUFFIX: &str = ".set-aside";
/// Suffix of the file that says that the new data folder was in use ([`used_path`]).
pub const USED_SUFFIX: &str = ".moved";
/// Free space the copy must leave.
const SPARE_BYTES: u64 = 32 * 1024 * 1024;
/// A small file takes a whole block of the disk.
const BLOCK_BYTES: u64 = 4096;
/// Media folder name inside a profile folder.
const MEDIA_DIR: &str = "collection.media";
/// First bytes of every SQLite database file.
const SQLITE_MAGIC: &[u8] = b"SQLite format 3\0";

/// `details.reason` of an error the user can do something about. `details.path` is the place.
pub mod reason {
    /// A profile is open in the previous version.
    pub const IN_USE: &str = "inUse";
    /// The disk is too full; `details.needed` in bytes, if that was known before the copy.
    pub const NO_SPACE: &str = "noSpace";
    /// Not allowed, or a read-only disk.
    pub const NO_ACCESS: &str = "noAccess";
    /// A link to a place that is not there, or a network folder that doesn't answer.
    pub const NOT_CONNECTED: &str = "notConnected";
    /// A link that can neither be kept nor followed.
    pub const LINK: &str = "link";
    /// The new folder is a link to a place without a profile.
    pub const NEW_IS_LINK: &str = "newIsLink";
    /// A link where the move needs a file of its own.
    pub const STRAY_LINK: &str = "strayLink";
    /// The new folder held profiles and has none now. `details.olderPath` is the old folder, if it
    /// has some.
    pub const EMPTIED: &str = "emptied";
    /// The old profiles have no collection now. `details.olderPath` is the old folder.
    pub const NO_CARDS: &str = "noCards";
}

/// The OS family, so root derivation is testable for all three on one machine.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Os {
    Linux,
    MacOs,
    Windows,
}

impl Os {
    /// The OS this binary runs on.
    pub fn current() -> Self {
        if cfg!(target_os = "macos") {
            Os::MacOs
        } else if cfg!(windows) {
            Os::Windows
        } else {
            Os::Linux
        }
    }
}

/// The OS base folders the per-app folders live under (what Tauri's path API is built on).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BaseDirs {
    /// `app_data_dir`'s parent: `~/.local/share`, `~/Library/Application Support`, `%APPDATA%`.
    pub data: PathBuf,
    /// `app_config_dir`'s parent (window state): `~/.config`, same as `data` on macOS/Windows.
    pub config: PathBuf,
    /// `app_local_data_dir`'s parent: `%LOCALAPPDATA%` (WebView2), same as `data` elsewhere.
    pub data_local: PathBuf,
    /// The user's home folder (the macOS WebKit store lives in `~/Library/WebKit`).
    pub home: PathBuf,
}

impl BaseDirs {
    /// The real OS folders. Reads the environment only; touches nothing on disk.
    pub fn from_system() -> Result<Self, AppError> {
        let missing = |what: &str| AppError::internal(format!("cannot locate the {what} folder"));
        Ok(Self {
            data: dirs::data_dir().ok_or_else(|| missing("data"))?,
            config: dirs::config_dir().ok_or_else(|| missing("config"))?,
            data_local: dirs::data_local_dir().ok_or_else(|| missing("local data"))?,
            home: dirs::home_dir().ok_or_else(|| missing("home"))?,
        })
    }
}

/// What a root holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RootKind {
    /// Profiles, backups, settings, and the webview store on Linux. Essential.
    Data,
    /// Window state (Linux).
    Config,
    /// WebView2's store (Windows).
    LocalData,
    /// WKWebView's store (macOS), best effort.
    WebKitStore,
}

/// One old folder and the new folder it moves to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Root {
    pub kind: RootKind,
    pub old: PathBuf,
    pub new: PathBuf,
    /// A failure aborts the whole migration (data root); otherwise it is only reported.
    pub essential: bool,
}

/// The roots that move from [`PREVIOUS_APP_ID`] to `new_id` on `os`. Empty when the id has not
/// changed. Roots that resolve to the same old folder (macOS/Windows config, Linux local data)
/// appear once.
pub fn roots(os: Os, base: &BaseDirs, new_id: &str) -> Vec<Root> {
    let mut out = Vec::new();
    if new_id == PREVIOUS_APP_ID {
        return out;
    }
    let mut add = |kind, old: PathBuf, new: PathBuf, essential| {
        if !out.iter().any(|r: &Root| r.old == old) {
            out.push(Root {
                kind,
                old,
                new,
                essential,
            });
        }
    };
    let pair = |dir: &Path| (dir.join(PREVIOUS_APP_ID), dir.join(new_id));
    let (old, new) = pair(&base.data);
    add(RootKind::Data, old, new, true);
    let (old, new) = pair(&base.config);
    add(RootKind::Config, old, new, false);
    let (old, new) = pair(&base.data_local);
    add(RootKind::LocalData, old, new, false);
    if os == Os::MacOs {
        let webkit = base.home.join("Library/WebKit");
        add(
            RootKind::WebKitStore,
            webkit.join(PREVIOUS_APP_ID).join("WebsiteData"),
            webkit.join(new_id).join("WebsiteData"),
            false,
        );
    }
    out
}

/// A file or folder left out of the copy.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Skipped {
    /// Relative to the root, with `/` separators.
    pub path: String,
    pub reason: String,
}

/// What happened to one root.
#[derive(Debug, Clone, PartialEq)]
pub enum Outcome {
    /// No old folder, or a data folder without a profile: nothing to migrate.
    Absent,
    /// Both folders exist, or the new one is in use: neither was touched.
    BothExist,
    /// Copied, verified, marked and committed.
    Migrated {
        files: u64,
        bytes: u64,
        skipped: Vec<Skipped>,
        warnings: Vec<String>,
    },
    /// A best-effort root that could not be migrated (staging removed, new absent).
    Failed(AppError),
}

/// Result for one root.
#[derive(Debug, Clone, PartialEq)]
pub struct RootReport {
    pub kind: RootKind,
    pub old: PathBuf,
    pub new: PathBuf,
    pub outcome: Outcome,
    /// Where the new folder went that was in the way.
    pub set_aside: Option<PathBuf>,
}

/// Result of a whole migration.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Report {
    pub roots: Vec<RootReport>,
}

/// Where a move can break off. Only tests do something there: fail, or kill the process.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    /// The staging folder exists, empty.
    Staging,
    /// The file, folder or link with this number is next.
    Copying(usize),
    /// Everything is copied.
    Verifying,
    /// Everything is proven, not yet flushed.
    Flushing,
    /// This root's marker is next.
    Marker,
    /// A new folder that is in the way is next.
    Clearing,
    /// The way is clear and the staging folder complete.
    Renaming,
    /// This root is in place.
    Done,
}

/// Injection points: the integrity check, the disk's room, a step before the commit, and faults.
pub struct Hooks<'a> {
    /// `Ok(true)` when the collection at the path passes; `Ok(false)` and `Err` both become a
    /// warning. Called on the staged copy only, for each `collection.db`.
    pub integrity: &'a dyn Fn(&Path) -> Result<bool, AppError>,
    /// Called once, after every root is staged and verified and before any is committed. An
    /// `Err` aborts the migration.
    pub before_commit: &'a dyn Fn() -> Result<(), AppError>,
    /// Whether the disk that holds this (staging) folder has room for that many more bytes.
    pub room: &'a dyn Fn(&Path, u64) -> Result<bool, AppError>,
    /// Called at every [`Step`]. An `Err` is a failure of that step.
    pub at: &'a dyn Fn(RootKind, Step) -> Result<(), AppError>,
}

impl Hooks<'static> {
    /// Core's integrity check, the real disk, nothing else.
    pub fn core() -> Self {
        Hooks {
            integrity: &core_integrity_check,
            before_commit: &|| Ok(()),
            room: &has_room,
            at: &|_, _| Ok(()),
        }
    }
}

/// What to do with a root.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Move {
    No(Outcome),
    /// Copy it. `replaces`: a new folder without a profile is there and has to go aside.
    Yes {
        replaces: bool,
    },
}

/// Looks at both folders of a root and changes nothing.
///
/// A new data folder that was in use is never replaced, whatever it looks like now: the newer cards
/// may be on a disk that is away, and the old copy must not take their place. It was in use when it
/// has the marker, when its list names a profile, when it holds anything of one, or when
/// [`used_path`] says so.
pub(crate) fn plan(root: &Root) -> Result<Move, AppError> {
    let (old, new) = (&root.old, &root.new);
    if root.kind != RootKind::Data {
        return Ok(match (present(old)?, present(new)?) {
            (false, _) => Move::No(Outcome::Absent),
            (true, true) => Move::No(Outcome::BothExist),
            (true, false) => Move::Yes { replaces: false },
        });
    }
    // These errors don't name the old folder: the cards may not be there.
    for place in [new.clone(), new.join(PROFILES_DIR)] {
        if present(&place)? && fs::metadata(&place).is_err() {
            return Err(not_connected(&place));
        }
    }
    let there = present(new)?;
    if there && in_use(new) {
        // Whatever has become of the old one: a finished move doesn't need it any more.
        return Ok(Move::No(Outcome::BothExist));
    }
    let look = |e| with_context(e, root, "look");
    if there && present(&used_path(new))? {
        // Also without an old folder: the app must not start empty where a disk was mounted.
        let older = holds_profiles(old)
            .unwrap_or(false)
            .then_some(old.as_path());
        let what = "held profiles and is empty now";
        return Err(no_cards(reason::EMPTIED, new, what, older));
    }
    if !present(old).map_err(look)? {
        return Ok(Move::No(Outcome::Absent));
    }
    // Not a finished move: when the old folder's disk is back, the next start does it.
    let holds = match holds_profiles(old) {
        // Not a folder at all: the scan says so.
        Err(e) if e.kind() == ErrorKind::NotADirectory => true,
        holds => holds.map_err(|e| look(read_err(old, e)))?,
    };
    match (there, holds || !used_profiles(old).is_empty()) {
        (false, false) => return Ok(Move::No(Outcome::Absent)),
        (true, false) => return Ok(Move::No(Outcome::BothExist)),
        (false, true) => return Ok(Move::Yes { replaces: false }),
        (true, true) => {}
    }
    if fs::symlink_metadata(new).is_ok_and(|meta| meta.is_symlink()) {
        let what = "is a link that leads to no profile";
        return Err(look(refused(reason::NEW_IS_LINK, new, what)));
    }
    Ok(Move::Yes { replaces: true })
}

/// Whether this version has worked with this data folder. One that can't be read counts: the app
/// reports it, as at any start.
pub(crate) fn in_use(new: &Path) -> bool {
    present(new).unwrap_or(true)
        && (present(&new.join(MARKER_FILE)).unwrap_or(true)
            || !used_profiles(new).is_empty()
            || holds_profiles(new).unwrap_or(true))
}

/// Whether a data folder holds anything of a profile: a link among the profiles, or any file in
/// their folders but for lock files and an empty collection (a first launch that was cut off). The
/// folder of the profiles counts too when it is a link: what
/// it leads to may be away.
pub(crate) fn holds_profiles(data: &Path) -> std::io::Result<bool> {
    fn any(dir: &Path) -> std::io::Result<bool> {
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let (name, meta) = (entry.file_name(), entry.metadata()?);
            let found = if meta.is_dir() {
                any(&entry.path())?
            } else {
                name != LOCK_FILE && !(name == COLLECTION_FILE && meta.is_file() && meta.len() == 0)
            };
            if found {
                return Ok(true);
            }
        }
        Ok(false)
    }
    // Through a link that leads nowhere this is an error: what is there can't be known.
    if !fs::metadata(data)?.is_dir() {
        // Windows calls a path below a file "not found".
        return Err(ErrorKind::NotADirectory.into());
    }
    let profiles = data.join(PROFILES_DIR);
    match fs::symlink_metadata(&profiles) {
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
        Ok(meta) if meta.is_symlink() => Ok(true),
        Ok(_) => {
            for entry in fs::read_dir(&profiles)? {
                let entry = entry?;
                let kind = entry.file_type()?;
                // A file here is nobody's profile (a file manager's own, say).
                if kind.is_symlink() || kind.is_dir() && any(&entry.path())? {
                    return Ok(true);
                }
            }
            Ok(false)
        }
    }
}

/// The file next to a new data folder that was in use: `<new>.moved`. The folder alone can't tell,
/// because it is empty while the disk is away that is mounted on it.
pub(crate) fn used_path(new: &Path) -> PathBuf {
    let mut path = new.as_os_str().to_os_string();
    path.push(USED_SUFFIX);
    PathBuf::from(path)
}

/// A root that is copied and verified in its staging folder, waiting for the commit.
struct Staged<'r> {
    root: &'r Root,
    report: usize,
    staging: PathBuf,
    /// A new folder without a profile has to go aside first.
    replaces: bool,
    tree: Tree,
    warnings: Vec<String>,
    /// Profiles in the old list that have no collection in the old folder.
    not_found: Vec<String>,
    /// Shared locks on the old profiles, held until the migration returns.
    _locks: Vec<File>,
}

/// Migrates the given roots (see the module docs for the order and the failure rules).
pub fn migrate_roots(
    roots: &[Root],
    clock: &dyn Clock,
    hooks: &Hooks<'_>,
) -> Result<Report, AppError> {
    let mut report = Report::default();
    let mut staged: Vec<Staged<'_>> = Vec::new();

    // Phase 1: stage and verify every root that needs it.
    for root in roots {
        let done = plan(root).and_then(|plan| match plan {
            Move::No(outcome) => Ok(Err(outcome)),
            Move::Yes { replaces } => stage_root(root, replaces, hooks).map(Ok),
        });
        let outcome = match done {
            Ok(Ok(done)) => {
                staged.push(Staged {
                    report: report.roots.len(),
                    ..done
                });
                Outcome::Absent // replaced at the commit
            }
            Ok(Err(outcome)) => outcome,
            Err(err) if root.essential => {
                remove_all(&staged);
                return Err(err);
            }
            Err(err) => Outcome::Failed(err),
        };
        report.roots.push(RootReport {
            kind: root.kind,
            old: root.old.clone(),
            new: root.new.clone(),
            outcome,
            set_aside: None,
        });
    }

    // Phase 2: the one hook between "everything verified" and "anything visible".
    if staged.is_empty() {
        return Ok(report);
    }
    if let Err(err) = (hooks.before_commit)() {
        let anchor = staged
            .iter()
            .find(|s| s.root.essential)
            .or_else(|| staged.first())
            .map(|s| s.root);
        remove_all(&staged);
        return Err(match anchor {
            Some(root) => with_context(err, root, "before-commit"),
            None => err,
        });
    }

    // Phase 3: marker, then the atomic rename, root by root.
    for index in 0..staged.len() {
        let Some(done) = staged.get(index) else { break };
        let (outcome, set_aside) = match commit(done, clock, hooks) {
            Ok(committed) => committed,
            Err(err) if done.root.essential => {
                // The data root is the first: nothing is in place yet (`roots`).
                remove_all(staged.get(index..).unwrap_or_default());
                return Err(err);
            }
            // The profiles are in place. The app starts without its window sizes.
            Err(err) => {
                let _ = remove_path(&done.staging);
                (Outcome::Failed(err), None)
            }
        };
        if let Some(slot) = report.roots.get_mut(done.report) {
            slot.outcome = outcome;
            slot.set_aside = set_aside;
        }
    }
    Ok(report)
}

/// Copy and verify one root into `<new>.migrating`. On any error the staging folder is gone.
fn stage_root<'r>(
    root: &'r Root,
    replaces: bool,
    hooks: &Hooks<'_>,
) -> Result<Staged<'r>, AppError> {
    let context = |step: &'static str| move |e| with_context(e, root, step);
    let tree = scan_to_move(root).map_err(context("scan"))?;
    let backed_up = tree.backed_up(&root.old);
    if root.kind == RootKind::Data && tree.collections().next().is_none() && backed_up.is_empty() {
        // A copy without cards would pass for the finished move, and the cards would never follow.
        // With backups the app opens on its recovery screen, which offers them.
        let what = "has no collection and no backup now";
        let profiles = root.old.join(PROFILES_DIR);
        return Err(no_cards(reason::NO_CARDS, &profiles, what, Some(&root.old)));
    }
    let staging = staging_path(&root.new).map_err(context("scan"))?;
    remove_path(&staging).map_err(context("clean-staging"))?;
    let locks = take_locks(&root.old, &tree.locks).map_err(context("lock"))?;

    let at = |step| (hooks.at)(root.kind, step);
    let build = || {
        create_staging(&staging)
            .and_then(|()| at(Step::Staging))
            .and_then(|()| check_room(&staging, &tree, hooks))
            .map_err(context("staging"))?;
        copy_tree(&root.old, &staging, &tree, &at).map_err(context("copy"))?;
        let warnings = at(Step::Verifying)
            .and_then(|()| verify(&root.old, &staging, &tree, hooks.integrity))
            .and_then(|warnings| {
                if scan_to_move(root)?.entries == tree.entries {
                    Ok(warnings)
                } else {
                    // Only the previous version writes there.
                    let what = "changed while it was copied";
                    Err(refused(reason::IN_USE, &root.old, what))
                }
            })
            .map_err(context("verify"))?;
        at(Step::Flushing)
            .and_then(|()| flush_tree(&staging, &tree))
            .map_err(context("flush"))?;
        Ok(warnings)
    };
    match build() {
        Ok(mut warnings) => {
            let used = used_profiles(&root.old).into_iter().chain(backed_up);
            let not_found = tree.without_collection(&used.collect());
            warnings.extend(not_found.iter().map(|name| {
                format!("{name} was used, but there is no collection of it in the old folder")
            }));
            Ok(Staged {
                root,
                report: 0,
                staging,
                replaces,
                tree,
                warnings,
                not_found,
                _locks: locks,
            })
        }
        Err(err) => {
            let _ = remove_path(&staging);
            Err(err)
        }
    }
}

/// What the copy of `root` will hold: its files, and its links with the targets they get.
fn scan_to_move(root: &Root) -> Result<Tree, AppError> {
    let mut tree = scan(&root.old)?;
    let real = fs::canonicalize(&root.old).map_err(|e| read_err(&root.old, e))?;
    for (rel, node) in &mut tree.entries {
        if let Node::Link { target, .. } = node {
            *target = new_target(root, &real, rel, target);
        }
    }
    Ok(tree)
}

/// Where the copy of the link `rel` leads: to the same place, or, when that is inside the old
/// folder, to the copy of it. The new version must not need the old folder.
fn new_target(root: &Root, old_real: &Path, rel: &Path, target: &Path) -> PathBuf {
    let link = root.old.join(rel);
    let real = fs::canonicalize(&link).ok();
    // Without following anything: for a link that leads nowhere now (a disk that is not connected).
    let written = normalized(&link.parent().unwrap_or(&root.old).join(target));
    let inside = real
        .as_deref()
        .and_then(|real| real.strip_prefix(old_real).ok())
        .or_else(|| written.strip_prefix(&root.old).ok());
    match inside {
        Some(inside) => root.new.join(inside),
        None if target.is_absolute() => target.to_owned(),
        None => real.unwrap_or(written),
    }
}

/// `path` without `.` and `..`, by its text alone.
fn normalized(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for part in path.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            part => out.push(part),
        }
    }
    out
}

/// Writes the marker into the staged folder and renames it into place. Also returns where a new
/// folder went that was in the way.
fn commit(
    done: &Staged<'_>,
    clock: &dyn Clock,
    hooks: &Hooks<'_>,
) -> Result<(Outcome, Option<PathBuf>), AppError> {
    let new = &done.root.new;
    let at = |step| (hooks.at)(done.root.kind, step);
    let (files, bytes) = done.tree.totals();
    let skipped = done.tree.skipped.clone();
    let marker = Marker {
        version: 1,
        from_id: PREVIOUS_APP_ID.to_owned(),
        from: done.root.old.display().to_string(),
        kind: done.root.kind,
        migrated_at: clock.now_secs().0,
        files,
        bytes,
        skipped: skipped.clone(),
        warnings: done.warnings.clone(),
        told: false,
        collections: done.tree.collections().count(),
        again: present(&used_path(new)).unwrap_or(false),
        not_found: done.not_found.clone(),
        shares_folders: done.tree.shares_a_folder(new),
    };
    at(Step::Marker)
        .and_then(|()| write_marker(&done.staging, &marker))
        .map_err(|e| with_context(e, done.root, "marker"))?;
    let aside = if done.replaces {
        at(Step::Clearing)
            .and_then(|()| clear_the_way(new))
            .map_err(|e| with_context(e, done.root, "set-aside"))?
    } else {
        None
    };
    at(Step::Renaming)
        .and_then(|()| {
            patiently(WINDOWS_TRIES, || fs::rename(&done.staging, new))
                .map_err(|e| io_err("could not move into place", new, e))
        })
        .map_err(|e| {
            if let Some(aside) = &aside {
                let _ = patiently(WINDOWS_TRIES, || fs::rename(aside, new));
            }
            with_context(e, done.root, "commit")
        })?;
    if let Some(parent) = new.parent() {
        let _ = sync_dir(parent);
    }
    // In place: whatever happens here is no failure of the move.
    let _ = at(Step::Done);
    let outcome = Outcome::Migrated {
        files,
        bytes,
        skipped,
        warnings: done.warnings.clone(),
    };
    Ok((outcome, aside))
}

/// Takes a new folder without a profile out of the way: an empty one is removed, any other keeps
/// all it has under another name, which is returned.
fn clear_the_way(new: &Path) -> Result<Option<PathBuf>, AppError> {
    // Removes an empty folder only.
    if fs::remove_dir(new).is_ok() {
        return Ok(None);
    }
    let named = |n: u32| {
        let mut name = new.as_os_str().to_os_string();
        name.push(ASIDE_SUFFIX);
        if n > 0 {
            name.push(format!("-{n}"));
        }
        PathBuf::from(name)
    };
    let mut n = 0;
    while present(&named(n))? {
        n += 1;
    }
    let aside = named(n);
    patiently(WINDOWS_TRIES, || fs::rename(new, &aside))
        .map_err(|e| io_err("could not rename", new, e))?;
    Ok(Some(aside))
}

/// `.migrated-from.json`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Marker {
    version: u32,
    from_id: String,
    from: String,
    kind: RootKind,
    migrated_at: i64,
    files: u64,
    bytes: u64,
    skipped: Vec<Skipped>,
    warnings: Vec<String>,
    /// Whether the user knows that the old folder is still there ([`news`]).
    told: bool,
    /// How many collections came along. None only with backups.
    collections: usize,
    /// The new folder had been in use and was gone: these are older cards than the user had.
    again: bool,
    /// For what they are told: used profiles that were not in the old folder...
    not_found: Vec<String>,
    /// ...and whether a folder in it is a link, so that it is no full copy.
    shares_folders: bool,
}

fn write_marker(staging: &Path, marker: &Marker) -> Result<(), AppError> {
    let path = staging.join(MARKER_FILE);
    write_new(&path, &serde_json::to_vec_pretty(marker)?)?;
    sync_dir(staging).map_err(|e| io_err("could not flush", staging, e))
}

/// Writes a file that was not there: never over another one, never through a link.
fn write_new(path: &Path, bytes: &[u8]) -> Result<(), AppError> {
    File::create_new(path)
        .and_then(|mut file| file.write_all(bytes).and_then(|()| file.sync_all()))
        .map_err(|e| io_err("could not write", path, e))
}

// ---------------------------------------------------------------------------------------------
// The tree, and the copy
// ---------------------------------------------------------------------------------------------

/// Everything under a root that the copy keeps, and what it leaves out.
#[derive(Debug, Default)]
struct Tree {
    /// Relative path → what it is. Parents sort before their children.
    entries: BTreeMap<PathBuf, Node>,
    skipped: Vec<Skipped>,
    /// Relative paths of the `collection.lock` files (also listed in `skipped`).
    locks: Vec<PathBuf>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Node {
    Dir,
    File(u64),
    /// Leads to `target`. `dir`: a folder link, which is another kind on Windows.
    Link {
        target: PathBuf,
        dir: bool,
    },
}

impl Tree {
    fn totals(&self) -> (u64, u64) {
        self.entries
            .values()
            .fold((0, 0), |(files, bytes), node| match node {
                Node::File(len) => (files + 1, bytes + len),
                Node::Dir | Node::Link { .. } => (files, bytes),
            })
    }

    /// Bytes the copy takes, with the second copy of the largest collection that the integrity
    /// check needs.
    fn room_needed(&self) -> u64 {
        let on_disk = |len: u64| len.div_ceil(BLOCK_BYTES) * BLOCK_BYTES;
        let mut all = SPARE_BYTES;
        let mut largest = 0;
        for (rel, node) in &self.entries {
            let Node::File(len) = node else {
                all += BLOCK_BYTES;
                continue;
            };
            all += on_disk(*len);
            if rel.file_name().is_some_and(|n| n == COLLECTION_FILE) {
                let wal = rel.with_file_name(format!("{COLLECTION_FILE}-wal"));
                let wal = match self.entries.get(&wal) {
                    Some(Node::File(len)) => on_disk(*len),
                    _ => 0,
                };
                largest = largest.max(on_disk(*len) + wal);
            }
        }
        all + largest
    }

    /// The names of the profiles that have a collection here. An empty file is none.
    fn collections(&self) -> impl Iterator<Item = String> {
        self.entries.iter().filter_map(|(rel, node)| {
            let is_one = matches!(node, Node::File(len) if *len > 0)
                && rel.starts_with(PROFILES_DIR)
                && rel.file_name().is_some_and(|name| name == COLLECTION_FILE);
            let profile = rel.parent()?.file_name()?.to_string_lossy();
            // Not what a cut-off deletion left behind.
            (is_one && !profile.starts_with(REMOVED_PREFIX)).then(|| profile.into_owned())
        })
    }

    /// The profiles in the folder `old` that have a backup the app can offer, in their folder or
    /// through a link.
    fn backed_up(&self, old: &Path) -> Vec<String> {
        let folders = self.entries.keys().filter(|rel| {
            rel.starts_with(PROFILES_DIR) && rel.file_name().is_some_and(|name| name == BACKUP_DIR)
        });
        let offers = |rel: &&PathBuf| {
            list_backups(&old.join(rel)).is_ok_and(|all| all.iter().any(|b| b.size_bytes > 0))
        };
        folders
            .filter(offers)
            .filter_map(|rel| Some(rel.parent()?.file_name()?.to_string_lossy().into_owned()))
            .filter(|name| !name.starts_with(REMOVED_PREFIX))
            .collect()
    }

    /// The `names` of profiles that have no collection here.
    fn without_collection(&self, names: &BTreeSet<String>) -> Vec<String> {
        // A rename that was cut off can have left another case in the list.
        let found: BTreeSet<_> = self.collections().map(|name| name.to_lowercase()).collect();
        let missing = |name: &&String| !found.contains(&name.to_lowercase());
        names.iter().filter(missing).cloned().collect()
    }

    /// Whether a folder of the old data is a link to another place, which both versions use now.
    fn shares_a_folder(&self, new: &Path) -> bool {
        self.entries.values().any(
            |node| matches!(node, Node::Link { target, dir: true } if !target.starts_with(new)),
        )
    }

    fn skip(&mut self, rel: &Path, reason: &str) {
        self.skipped.push(Skipped {
            path: rel_string(rel),
            reason: reason.to_owned(),
        });
    }
}

/// Lists `root`, following the root itself and links that lead to a collection, no others.
fn scan(root: &Path) -> Result<Tree, AppError> {
    let meta = fs::metadata(root).map_err(|e| read_err(root, e))?;
    if !meta.is_dir() {
        return Err(AppError::invalid_input(format!(
            "{} is not a folder",
            root.display()
        )));
    }
    let mut tree = Tree::default();
    scan_dir(root, Path::new(""), &mut tree)?;
    tree.skipped.sort_by(|a, b| a.path.cmp(&b.path));
    tree.locks.sort();
    Ok(tree)
}

fn scan_dir(root: &Path, rel: &Path, tree: &mut Tree) -> Result<(), AppError> {
    let dir = root.join(rel);
    for entry in fs::read_dir(&dir).map_err(|e| read_err(&dir, e))? {
        let entry = entry.map_err(|e| read_err(&dir, e))?;
        let (path, rel_path) = (entry.path(), rel.join(entry.file_name()));
        let mut kind = entry.file_type().map_err(|e| read_err(&path, e))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        // The new folder gets one of its own.
        if rel_path == Path::new(MARKER_FILE) {
            tree.skip(&rel_path, "marker");
            continue;
        }
        if name == LOCK_FILE && !kind.is_dir() {
            tree.skip(&rel_path, "lock file");
            tree.locks.push(rel_path);
            continue;
        }
        if kind.is_symlink() {
            match through_link(&rel_path) {
                Through::Keep => {
                    let target = fs::read_link(&path).map_err(|e| read_err(&path, e))?;
                    let dir = leads_to_a_folder(&path, kind);
                    tree.entries.insert(rel_path, Node::Link { target, dir });
                    continue;
                }
                Through::Refuse => {
                    return Err(refused(reason::LINK, &path, "is a link to a collection"));
                }
                // From here on it is what it leads to.
                Through::Follow => {
                    kind = fs::metadata(&path)
                        .map_err(|e| read_err(&path, e))?
                        .file_type();
                }
            }
        }
        if kind.is_dir() {
            tree.entries.insert(rel_path.clone(), Node::Dir);
            scan_dir(root, &rel_path, tree)?;
        } else if kind.is_file() {
            // SQLite makes it again for every database. Any other file with such a name is the user's.
            let beside = name.strip_suffix("-shm").map(|db| dir.join(db));
            if beside.is_some_and(|db| is_sqlite(&db)) && !rel.ends_with(MEDIA_DIR) {
                tree.skip(&rel_path, "shm file");
            } else {
                let len = fs::metadata(&path).map_err(|e| read_err(&path, e))?.len();
                tree.entries.insert(rel_path, Node::File(len));
            }
        } else {
            tree.skip(&rel_path, "special file");
        }
    }
    Ok(())
}

/// What becomes of a link in the old folder.
#[derive(Debug, PartialEq, Eq)]
enum Through {
    /// It stays a link (a media or backup folder on another disk).
    Keep,
    /// The copy gets what it leads to.
    Follow,
    Refuse,
}

/// By its place alone, so that it doesn't depend on whether its target can be reached now.
fn through_link(rel: &Path) -> Through {
    let parts: Vec<_> = rel.iter().map(|part| part.to_string_lossy()).collect();
    match parts.iter().map(AsRef::as_ref).collect::<Vec<&str>>()[..] {
        // As a link, the new version would write in the old one's collection.
        [PROFILES_DIR] | [PROFILES_DIR, _] | [PROFILES_DIR, RENAMING_DIR, _] => Through::Follow,
        // SQLite keeps the write-ahead log next to the real file, where this copy can't see it.
        [PROFILES_DIR, _, file] | [PROFILES_DIR, RENAMING_DIR, _, file]
            if file.starts_with(COLLECTION_FILE) =>
        {
            Through::Refuse
        }
        _ => Through::Keep,
    }
}

#[cfg(windows)]
fn leads_to_a_folder(_: &Path, kind: fs::FileType) -> bool {
    std::os::windows::fs::FileTypeExt::is_symlink_dir(&kind)
}

#[cfg(not(windows))]
fn leads_to_a_folder(link: &Path, _: fs::FileType) -> bool {
    link.is_dir()
}

/// A shared, read-only lock on each old profile lock. The previous version holds the exclusive
/// lock while a profile is open, so this fails exactly when it is still running.
fn take_locks(old: &Path, locks: &[PathBuf]) -> Result<Vec<File>, AppError> {
    let mut held = Vec::with_capacity(locks.len());
    for rel in locks {
        let path = old.join(rel);
        let file = File::open(&path).map_err(|e| read_err(&path, e))?;
        match file.try_lock_shared() {
            Ok(()) => held.push(file),
            Err(TryLockError::WouldBlock) => {
                return Err(AppError::conflict(
                    "a profile is still open in the previous version; close the previous \
                     version first, then start again",
                )
                .with_details(serde_json::json!({
                    "reason": reason::IN_USE,
                    "lock": path.display().to_string(),
                })));
            }
            Err(TryLockError::Error(e)) => return Err(io_err("could not lock", &path, e)),
        }
    }
    Ok(held)
}

fn create_staging(staging: &Path) -> Result<(), AppError> {
    // An error names the folder around it, which the user can find.
    let parent = staging.parent().unwrap_or(staging);
    create_private_dir(parent).map_err(|e| io_err("could not create", parent, e))?;
    new_private_dir(staging).map_err(|e| io_err("could not create a folder in", parent, e))
}

/// One folder that was not there, and that only this user can enter (Unix).
fn new_private_dir(path: &Path) -> std::io::Result<()> {
    // `mut` for the mode on Unix.
    #[allow(unused_mut)]
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(path)
}

/// Refuses a copy that the disk can't hold, before it is begun.
fn check_room(staging: &Path, tree: &Tree, hooks: &Hooks<'_>) -> Result<(), AppError> {
    let needed = tree.room_needed();
    if (hooks.room)(staging, needed)? {
        return Ok(());
    }
    Err(
        AppError::io(format!("not enough free space: {needed} bytes are needed"))
            .with_details(serde_json::json!({ "reason": reason::NO_SPACE, "needed": needed })),
    )
}

fn copy_tree(
    old: &Path,
    staging: &Path,
    tree: &Tree,
    at: &dyn Fn(Step) -> Result<(), AppError>,
) -> Result<(), AppError> {
    for (n, (rel, node)) in tree.entries.iter().enumerate() {
        at(Step::Copying(n))?;
        let to = staging.join(rel);
        match node {
            Node::Dir => {
                new_private_dir(&to).map_err(|e| io_err("could not create", &to, e))?;
            }
            Node::File(_) => copy_file(&old.join(rel), &to)?,
            Node::Link { target, dir } => make_link(target, &to, *dir).map_err(|e| {
                refused(
                    reason::LINK,
                    &old.join(rel),
                    &format!("can't be linked again: {e}"),
                )
            })?,
        }
    }
    Ok(())
}

/// Copies one file: contents, mode (so private files stay private) and time, made owner-writable.
/// `fs::copy` shares the blocks where the file system can (APFS, Btrfs): a write to either file
/// never shows in the other.
fn copy_file(from: &Path, to: &Path) -> Result<(), AppError> {
    let modified = fs::metadata(from).and_then(|meta| meta.modified());
    // On Windows the web view of the previous version holds its files for a moment after it ended.
    patiently(WINDOWS_TRIES, || fs::copy(from, to)).map_err(|e| copy_err(from, to, e))?;
    make_owner_writable(to).map_err(|e| io_err("could not set permissions on", to, e))?;
    if let Ok(modified) = modified {
        // The media scan reads a file again when its time changed: slower, nothing worse.
        let _ = set_modified(to, modified);
    }
    Ok(())
}

fn set_modified(path: &Path, time: SystemTime) -> std::io::Result<()> {
    OpenOptions::new()
        .write(true)
        .open(path)?
        .set_modified(time)
}

#[cfg(unix)]
fn make_link(target: &Path, link: &Path, _: bool) -> std::io::Result<()> {
    std::os::unix::fs::symlink(target, link)
}

/// Windows lets a normal user do this in developer mode only.
#[cfg(windows)]
fn make_link(target: &Path, link: &Path, dir: bool) -> std::io::Result<()> {
    if dir {
        std::os::windows::fs::symlink_dir(target, link)
    } else {
        std::os::windows::fs::symlink_file(target, link)
    }
}

/// Files flushed at a time. One by one, 20,000 pictures took over a minute; together, they share
/// the disk's writes.
const FLUSHERS: usize = 32;

/// Puts the whole copy on the disk: files first, then the folders that name them, deepest first.
fn flush_tree(staging: &Path, tree: &Tree) -> Result<(), AppError> {
    let files = tree.entries.iter();
    let files: Vec<PathBuf> = files
        .filter(|(_, node)| matches!(node, Node::File(_)))
        .map(|(rel, _)| staging.join(rel))
        .collect();
    let next = AtomicUsize::new(0);
    let flush = || {
        while let Some(path) = files.get(next.fetch_add(1, Ordering::Relaxed)) {
            OpenOptions::new()
                .write(true)
                .open(path)
                .and_then(|file| file.sync_all())
                .map_err(|e| io_err("could not flush", path, e))?;
        }
        Ok(())
    };
    std::thread::scope(|scope| {
        let count = files.len().min(FLUSHERS);
        let threads: Vec<_> = (0..count).map(|_| scope.spawn(flush)).collect();
        let lost = |_| Err(AppError::internal("a flush ended early"));
        let mut results = threads.into_iter().map(|t| t.join().unwrap_or_else(lost));
        results.find(Result::is_err).unwrap_or(Ok(()))
    })?;
    let folders = tree.entries.iter().rev();
    let folders = folders.filter(|(_, node)| **node == Node::Dir);
    for dir in folders
        .map(|(rel, _)| staging.join(rel))
        .chain([staging.to_owned()])
    {
        sync_dir(&dir).map_err(|e| io_err("could not flush", &dir, e))?;
    }
    Ok(())
}

#[cfg(unix)]
fn make_owner_writable(path: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let mut perms = fs::metadata(path)?.permissions();
    let mode = perms.mode();
    if mode & 0o200 == 0 {
        perms.set_mode(mode | 0o200);
        fs::set_permissions(path, perms)?;
    }
    Ok(())
}

#[cfg(not(unix))]
fn make_owner_writable(path: &Path) -> std::io::Result<()> {
    let mut perms = fs::metadata(path)?.permissions();
    if perms.readonly() {
        perms.set_readonly(false);
        fs::set_permissions(path, perms)?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------------------------

/// Compares `staging` with `old` (file set, sizes, bytes of SQLite files and WALs), then runs
/// the integrity check on each staged `collection.db`. Mismatches are errors; integrity
/// failures are returned as warnings.
fn verify(
    old: &Path,
    staging: &Path,
    tree: &Tree,
    integrity: &dyn Fn(&Path) -> Result<bool, AppError>,
) -> Result<Vec<String>, AppError> {
    let staged = scan(staging)?;
    if let Some(extra) = staged.skipped.first() {
        return Err(mismatch(&extra.path, "is in the copy but was not copied"));
    }
    for (rel, node) in &tree.entries {
        match (node, staged.entries.get(rel)) {
            (_, None) => return Err(mismatch(&rel_string(rel), "is missing from the copy")),
            (Node::Dir, Some(Node::Dir)) => {}
            (Node::Link { target: want, .. }, Some(Node::Link { target: got, .. })) => {
                if want != got {
                    return Err(mismatch(&rel_string(rel), "leads to another place"));
                }
            }
            (Node::File(want), Some(Node::File(got))) if want == got => {}
            (Node::File(want), Some(Node::File(got))) => {
                return Err(mismatch(
                    &rel_string(rel),
                    &format!("has {got} bytes in the copy but {want} in the original"),
                ));
            }
            _ => return Err(mismatch(&rel_string(rel), "changed kind in the copy")),
        }
    }
    if let Some(rel) = staged
        .entries
        .keys()
        .find(|k| !tree.entries.contains_key(*k))
    {
        return Err(mismatch(
            &rel_string(rel),
            "is in the copy but not in the original",
        ));
    }

    let mut warnings = Vec::new();
    for (rel, node) in &tree.entries {
        if !matches!(node, Node::File(_)) || !needs_byte_check(&old.join(rel)) {
            continue;
        }
        let same = same_bytes(&old.join(rel), &staging.join(rel))
            .map_err(|e| io_err("could not compare", &old.join(rel), e))?;
        if !same {
            return Err(mismatch(&rel_string(rel), "differs from the original"));
        }
        if rel.file_name().is_some_and(|n| n == COLLECTION_FILE) {
            let problem = match integrity(&staging.join(rel)) {
                Ok(true) => continue,
                Ok(false) => "failed the integrity check".to_owned(),
                Err(err) => format!("could not be checked ({})", err.message),
            };
            warnings.push(format!(
                "{} {problem}; the copy is byte-identical to the original, so the original \
                 was already damaged (run Check Database)",
                rel_string(rel)
            ));
        }
    }
    Ok(warnings)
}

fn mismatch(path: &str, what: &str) -> AppError {
    AppError::io(format!("verification failed: {path} {what}"))
        .with_details(serde_json::json!({ "file": path }))
}

/// SQLite databases and their write-ahead logs are compared byte for byte; everything else
/// (media, backups) by size.
fn needs_byte_check(path: &Path) -> bool {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy())
        .unwrap_or_default();
    name.ends_with("-wal") || name.ends_with("-journal") || is_sqlite(path)
}

fn is_sqlite(path: &Path) -> bool {
    let mut head = [0u8; 16];
    File::open(path)
        .and_then(|mut file| file.read_exact(&mut head))
        .is_ok_and(|()| head == SQLITE_MAGIC)
}

fn same_bytes(a: &Path, b: &Path) -> std::io::Result<bool> {
    let (mut a, mut b) = (File::open(a)?, File::open(b)?);
    let (mut left, mut right) = (vec![0u8; 64 * 1024], vec![0u8; 64 * 1024]);
    loop {
        let n = read_full(&mut a, &mut left)?;
        let m = read_full(&mut b, &mut right)?;
        if n != m || left.get(..n) != right.get(..m) {
            return Ok(false);
        }
        if n == 0 {
            return Ok(true);
        }
    }
}

/// Fills `buf` unless the file ends first; returns the byte count.
fn read_full(file: &mut File, buf: &mut [u8]) -> std::io::Result<usize> {
    let mut filled = 0;
    while let Some(rest) = buf.get_mut(filled..).filter(|r| !r.is_empty()) {
        match file.read(rest)? {
            0 => break,
            n => filled += n,
        }
    }
    Ok(filled)
}

/// Core's `PRAGMA integrity_check` on a scratch copy of the collection at `db` (opening a
/// collection can write: schema upgrades, WAL files; the staged copy must stay untouched).
/// The scratch folder sits next to `db` (same disk, never a small temp partition) and is
/// removed afterwards.
pub fn core_integrity_check(db: &Path) -> Result<bool, AppError> {
    static COUNTER: AtomicU32 = AtomicU32::new(0);
    let parent = db
        .parent()
        .ok_or_else(|| AppError::invalid_input("collection path has no folder"))?;
    let scratch = parent.join(format!(
        ".verify-{}-{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    let result = check_in_scratch(db, &scratch);
    let _ = fs::remove_dir_all(&scratch);
    result
}

fn check_in_scratch(db: &Path, scratch: &Path) -> Result<bool, AppError> {
    fs::create_dir(scratch).map_err(|e| io_err("could not create", scratch, e))?;
    let copy = scratch.join(COLLECTION_FILE);
    fs::copy(db, &copy).map_err(|e| io_err("could not copy", db, e))?;
    let wal = PathBuf::from(format!("{}-wal", db.display()));
    if wal.is_file() {
        let to = PathBuf::from(format!("{}-wal", copy.display()));
        fs::copy(&wal, &to).map_err(|e| io_err("could not copy", &wal, e))?;
    }
    let col = jade_core::Collection::open(&copy, Arc::new(jade_core::time::SystemClock))?;
    let ok = col.sync_integrity_ok();
    let _ = col.close();
    ok
}

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

/// How often [`patiently`] tries again. Windows refuses to rename a folder while another program
/// reads a file in it, as a virus scanner does with new files, and to open a file that is being
/// deleted: up to 20 seconds.
const WINDOWS_TRIES: u32 = if cfg!(windows) { 100 } else { 0 };

/// Does it, and again after a moment while it is refused, up to `tries` times.
fn patiently<T>(mut tries: u32, mut act: impl FnMut() -> std::io::Result<T>) -> std::io::Result<T> {
    loop {
        match act() {
            Err(err) if tries > 0 && is_refused(&err) => {
                tries -= 1;
                std::thread::sleep(Duration::from_millis(200));
            }
            done => return done,
        }
    }
}

fn is_refused(err: &std::io::Error) -> bool {
    /// Another program has the file open, or a part of it, and doesn't share it
    /// (`ERROR_SHARING_VIOLATION`, `ERROR_LOCK_VIOLATION`).
    const IN_USE: [i32; 2] = [32, 33];
    err.kind() == ErrorKind::PermissionDenied
        || (cfg!(windows)
            && err
                .raw_os_error()
                .is_some_and(|code| IN_USE.contains(&code)))
}

/// Whether anything (even a dangling link) is at `path`. One that can't be looked at is an error,
/// not absent.
fn present(path: &Path) -> Result<bool, AppError> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(false),
        Err(e) => Err(io_err("could not read", path, e)),
    }
}

/// `<new>.migrating`, next to `new` so the final rename stays on one filesystem.
fn staging_path(new: &Path) -> Result<PathBuf, AppError> {
    let (Some(parent), Some(name)) = (new.parent(), new.file_name()) else {
        return Err(AppError::invalid_input(format!(
            "{} has no parent folder",
            new.display()
        )));
    };
    let mut staging = name.to_os_string();
    staging.push(STAGING_SUFFIX);
    Ok(parent.join(staging))
}

/// Removes a staging folder this engine created (or a stale one from a crashed run), and refuses
/// every other path: nothing else here deletes a folder with something in it. Links inside are
/// removed, never what they lead to.
fn remove_path(path: &Path) -> Result<(), AppError> {
    let ours = path
        .file_name()
        .is_some_and(|name| name.to_string_lossy().ends_with(STAGING_SUFFIX));
    if !ours {
        return Err(AppError::internal(format!(
            "refused to remove {}: it is not a staging folder",
            path.display()
        )));
    }
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        Err(e) => Err(io_err("could not inspect", path, e)),
        Ok(meta) if meta.is_dir() => {
            fs::remove_dir_all(path).map_err(|e| io_err("could not remove", path, e))
        }
        Ok(_) => fs::remove_file(path).map_err(|e| io_err("could not remove", path, e)),
    }
}

fn remove_all(staged: &[Staged<'_>]) {
    for done in staged {
        let _ = remove_path(&done.staging);
    }
}

/// Flushes a folder's entries to disk. Windows and some file systems can't, which is no error.
fn sync_dir(dir: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    match File::open(dir)?.sync_all() {
        Err(e) if !matches!(e.kind(), ErrorKind::InvalidInput | ErrorKind::Unsupported) => {
            return Err(e);
        }
        _ => {}
    }
    #[cfg(not(unix))]
    let _ = dir;
    Ok(())
}

fn rel_string(rel: &Path) -> String {
    rel.to_string_lossy().replace('\\', "/")
}

fn io_err(what: &str, path: &Path, err: std::io::Error) -> AppError {
    let reason = match err.kind() {
        ErrorKind::StorageFull | ErrorKind::QuotaExceeded => reason::NO_SPACE,
        ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem => reason::NO_ACCESS,
        ErrorKind::NotConnected
        | ErrorKind::StaleNetworkFileHandle
        | ErrorKind::HostUnreachable
        | ErrorKind::NetworkUnreachable => reason::NOT_CONNECTED,
        _ => return AppError::io(format!("{what} {}: {err}", path.display())),
    };
    AppError::io(format!("{what} {}: {err}", path.display())).with_details(serde_json::json!({
        "reason": reason,
        "path": path.display().to_string(),
    }))
}

/// `path` could not be read. If it is a link, its target is gone.
fn read_err(path: &Path, err: std::io::Error) -> AppError {
    if err.kind() == ErrorKind::NotFound
        && fs::symlink_metadata(path).is_ok_and(|meta| meta.is_symlink())
    {
        return not_connected(path);
    }
    io_err("could not read", path, err)
}

fn not_connected(link: &Path) -> AppError {
    let what = "is a link to a place that is not there";
    refused(reason::NOT_CONNECTED, link, what)
}

/// A copy that failed: at the file it was made from when that can't be read, else at the new one.
fn copy_err(from: &Path, to: &Path, err: std::io::Error) -> AppError {
    let path = if File::open(from).is_ok() { to } else { from };
    io_err("could not copy", path, err)
}

fn refused(reason: &str, path: &Path, what: &str) -> AppError {
    AppError::conflict(format!("{} {what}", path.display())).with_details(serde_json::json!({
        "reason": reason,
        "path": path.display().to_string(),
    }))
}

/// The cards were at `path` and are not there now. `older` is an old folder to speak of.
fn no_cards(reason: &str, path: &Path, what: &str, older: Option<&Path>) -> AppError {
    let mut err = refused(reason, path, what);
    if let (Some(details), Some(older)) = (&mut err.details, older) {
        details["olderPath"] = older.display().to_string().into();
    }
    err
}

/// Whether the disk that holds `dir` has room for `needed` more bytes. Unknown counts as yes: a
/// disk that fills up during the copy is an error like any other.
#[cfg(target_os = "linux")]
fn has_room(dir: &Path, needed: u64) -> Result<bool, AppError> {
    use gtk::gio::prelude::{FileExt, VfsExt};
    let Some(dir) = dir.to_str() else {
        return Ok(true);
    };
    // The local files only: the default would start the desktop's network file systems.
    let file = gtk::gio::Vfs::local().file_for_path(dir);
    let free = file
        .query_filesystem_info("filesystem::free", gtk::gio::Cancellable::NONE)
        .ok()
        .filter(|info| info.has_attribute("filesystem::free"))
        .map(|info| info.attribute_uint64("filesystem::free"));
    Ok(free.is_none_or(|free| free >= needed))
}

/// NTFS gives a file its room when its length is set.
#[cfg(windows)]
fn has_room(dir: &Path, needed: u64) -> Result<bool, AppError> {
    let probe = dir.join(".room");
    let file = File::create_new(&probe).map_err(|e| io_err("could not create", &probe, e))?;
    let fits = file.set_len(needed);
    drop(file);
    fs::remove_file(&probe).map_err(|e| io_err("could not remove", &probe, e))?;
    Ok(!fits.is_err_and(|e| e.kind() == ErrorKind::StorageFull))
}

/// macOS copies by sharing blocks (`copy_file`), which takes next to no room on the same disk, and
/// the standard library can't ask how much there is.
#[cfg(not(any(target_os = "linux", windows)))]
fn has_room(_: &Path, _: u64) -> Result<bool, AppError> {
    Ok(true)
}

/// Adds the old folder and the failing step to an error, for the startup dialog.
fn with_context(mut err: AppError, root: &Root, step: &str) -> AppError {
    let mut details = match err.details.take() {
        Some(serde_json::Value::Object(map)) => map,
        _ => serde_json::Map::new(),
    };
    details.insert("oldPath".into(), root.old.display().to_string().into());
    details.insert("step".into(), step.into());
    err.details = Some(serde_json::Value::Object(details));
    err
}

#[cfg(test)]
mod tests;
