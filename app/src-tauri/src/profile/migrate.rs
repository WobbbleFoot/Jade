//! One-time app-data migration when the app id changes (BRAND-JADE-b1, A-NAME-JADE).
//!
//! The data folders are named after the app id, so renaming the product's id would otherwise
//! start the user on an empty profile. For each *root* (data, config, the webview store...) this
//! copies the old folder to the new one, proves the copy, and only then makes it visible:
//!
//! 1. old absent: nothing to do. New present: never touch either ([`Outcome::BothExist`]).
//! 2. Take a shared lock on every old `collection.lock`; a profile still open in the previous
//!    version fails with `Conflict` ("close the previous version first").
//! 3. Copy into `<new>.migrating` (lock files, `*shm` files, symlinks and special files are left
//!    out), owner-writable, fsynced.
//! 4. Verify against the original: file set, sizes, bytes of SQLite files, then core's
//!    integrity check. A failed integrity check on a byte-identical copy is a warning in the
//!    marker, not a block: the original was already damaged (Check Database exists).
//! 5. Run [`Hooks::before_commit`] once (b2: the keychain re-key).
//! 6. Write and fsync `.migrated-from.json`, then atomically rename the staging folder.
//!
//! Every root is staged and verified before any root is committed, so a failure leaves nothing
//! half-migrated. A failure removes only the staging folders this run created: **the old data is
//! never deleted, modified or moved** and the new folder stays absent (never an empty one).
//! Best-effort roots (everything but the data root) report [`Outcome::Failed`] instead of
//! aborting.
//!
//! The engine is pure over the folders it is given: tests run it on temp dirs, and b2 wires it
//! in before `Builder::build` and shows the native dialog on `Err`.

use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions, TryLockError};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};

use athena_core::AppError;
use athena_core::time::Clock;
use serde::{Deserialize, Serialize};

use super::lock::LOCK_FILE;
use super::store::COLLECTION_FILE;

/// The app id this version replaces (private: the only place that knows it).
const PREVIOUS_APP_ID: &str = "io.github.wobbblefoot.athena";
/// Marker written into every migrated folder.
pub const MARKER_FILE: &str = ".migrated-from.json";
/// Suffix of the staging folder next to the new folder.
pub const STAGING_SUFFIX: &str = ".migrating";
/// First bytes of every SQLite database file.
const SQLITE_MAGIC: &[u8] = b"SQLite format 3\0";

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
    /// No old folder: nothing to migrate.
    Absent,
    /// Both folders exist: neither was touched.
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
}

/// Result of a whole migration.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Report {
    pub roots: Vec<RootReport>,
}

/// Injection points: the integrity check and the (b2) keychain re-key.
pub struct Hooks<'a> {
    /// `Ok(true)` when the collection at the path passes; `Ok(false)` and `Err` both become a
    /// warning. Called on the staged copy only, for each `collection.db`.
    pub integrity: &'a dyn Fn(&Path) -> Result<bool, AppError>,
    /// Called once, after every root is staged and verified and before any is committed. An
    /// `Err` aborts the migration.
    pub before_commit: &'a dyn Fn() -> Result<(), AppError>,
}

impl Hooks<'static> {
    /// Core's integrity check and no re-key.
    pub fn core() -> Self {
        Hooks {
            integrity: &core_integrity_check,
            before_commit: &|| Ok(()),
        }
    }
}

/// Runs the whole migration to `new_id` on `os`.
pub fn migrate(
    os: Os,
    base: &BaseDirs,
    new_id: &str,
    clock: &dyn Clock,
    hooks: &Hooks<'_>,
) -> Result<Report, AppError> {
    migrate_roots(&roots(os, base, new_id), clock, hooks)
}

/// A root that is copied and verified in its staging folder, waiting for the commit.
struct Staged<'r> {
    root: &'r Root,
    report: usize,
    staging: PathBuf,
    tree: Tree,
    warnings: Vec<String>,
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
        let outcome = if !present(&root.old) {
            Outcome::Absent
        } else if present(&root.new) {
            Outcome::BothExist
        } else {
            match stage_root(root, hooks) {
                Ok(done) => {
                    staged.push(Staged {
                        report: report.roots.len(),
                        ..done
                    });
                    Outcome::Absent // replaced at the commit
                }
                Err(err) if root.essential => {
                    remove_all(&staged);
                    return Err(err);
                }
                Err(err) => Outcome::Failed(err),
            }
        };
        report.roots.push(RootReport {
            kind: root.kind,
            old: root.old.clone(),
            new: root.new.clone(),
            outcome,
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
        let committed = commit(done, clock);
        match committed {
            Ok(outcome) => {
                if let Some(slot) = report.roots.get_mut(done.report) {
                    slot.outcome = outcome;
                }
            }
            Err(err) => {
                // Roots committed before this one keep their marker and their data; the rest
                // (this one included) are cleaned up and retried by the next launch.
                remove_all(staged.get(index..).unwrap_or_default());
                return Err(err);
            }
        }
    }
    Ok(report)
}

/// Copy and verify one root into `<new>.migrating`. On any error the staging folder is gone.
fn stage_root<'r>(root: &'r Root, hooks: &Hooks<'_>) -> Result<Staged<'r>, AppError> {
    let tree = scan(&root.old).map_err(|e| with_context(e, root, "scan"))?;
    let staging = staging_path(&root.new).map_err(|e| with_context(e, root, "scan"))?;
    remove_path(&staging).map_err(|e| with_context(e, root, "clean-staging"))?;
    let locks = take_locks(&root.old, &tree.locks).map_err(|e| with_context(e, root, "lock"))?;

    let built = copy_tree(&root.old, &staging, &tree)
        .map_err(|e| with_context(e, root, "copy"))
        .and_then(|()| {
            verify(&root.old, &staging, &tree, hooks.integrity)
                .map_err(|e| with_context(e, root, "verify"))
        });
    match built {
        Ok(warnings) => Ok(Staged {
            root,
            report: 0,
            staging,
            tree,
            warnings,
            _locks: locks,
        }),
        Err(err) => {
            let _ = remove_path(&staging);
            Err(err)
        }
    }
}

/// Writes the marker into the staged folder and renames it into place.
fn commit(done: &Staged<'_>, clock: &dyn Clock) -> Result<Outcome, AppError> {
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
    };
    write_marker(&done.staging, &marker).map_err(|e| with_context(e, done.root, "marker"))?;
    fs::rename(&done.staging, &done.root.new)
        .map_err(|e| io_err("could not move into place", &done.root.new, e))
        .map_err(|e| with_context(e, done.root, "commit"))?;
    if let Some(parent) = done.root.new.parent() {
        sync_dir(parent);
    }
    Ok(Outcome::Migrated {
        files,
        bytes,
        skipped,
        warnings: done.warnings.clone(),
    })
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
}

fn write_marker(staging: &Path, marker: &Marker) -> Result<(), AppError> {
    let path = staging.join(MARKER_FILE);
    let json = serde_json::to_vec_pretty(marker)?;
    let mut file = File::create(&path).map_err(|e| io_err("could not write", &path, e))?;
    file.write_all(&json)
        .and_then(|()| file.sync_all())
        .map_err(|e| io_err("could not write", &path, e))?;
    sync_dir(staging);
    Ok(())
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
}

impl Tree {
    fn totals(&self) -> (u64, u64) {
        self.entries
            .values()
            .fold((0, 0), |(files, bytes), node| match node {
                Node::File(len) => (files + 1, bytes + len),
                Node::Dir => (files, bytes),
            })
    }

    fn skip(&mut self, rel: &Path, reason: &str) {
        self.skipped.push(Skipped {
            path: rel_string(rel),
            reason: reason.to_owned(),
        });
    }
}

/// Lists `root` (following only the root itself, never a link inside it).
fn scan(root: &Path) -> Result<Tree, AppError> {
    let meta = fs::metadata(root).map_err(|e| io_err("could not read", root, e))?;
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
    for entry in fs::read_dir(&dir).map_err(|e| io_err("could not read", &dir, e))? {
        let entry = entry.map_err(|e| io_err("could not read", &dir, e))?;
        let rel_path = rel.join(entry.file_name());
        let kind = entry
            .file_type()
            .map_err(|e| io_err("could not read", &entry.path(), e))?;
        if kind.is_symlink() {
            tree.skip(&rel_path, "symlink");
        } else if kind.is_dir() {
            tree.entries.insert(rel_path.clone(), Node::Dir);
            scan_dir(root, &rel_path, tree)?;
        } else if kind.is_file() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name == LOCK_FILE {
                tree.skip(&rel_path, "lock file");
                tree.locks.push(rel_path);
            } else if name.ends_with("-shm") || name.ends_with(".shm") {
                tree.skip(&rel_path, "shm file");
            } else {
                let len = entry
                    .metadata()
                    .map_err(|e| io_err("could not read", &entry.path(), e))?
                    .len();
                tree.entries.insert(rel_path, Node::File(len));
            }
        } else {
            tree.skip(&rel_path, "special file");
        }
    }
    Ok(())
}

/// A shared, read-only lock on each old profile lock. The previous version holds the exclusive
/// lock while a profile is open, so this fails exactly when it is still running.
fn take_locks(old: &Path, locks: &[PathBuf]) -> Result<Vec<File>, AppError> {
    let mut held = Vec::with_capacity(locks.len());
    for rel in locks {
        let path = old.join(rel);
        let file = File::open(&path).map_err(|e| io_err("could not open", &path, e))?;
        match file.try_lock_shared() {
            Ok(()) => held.push(file),
            Err(TryLockError::WouldBlock) => {
                return Err(AppError::conflict(
                    "a profile is still open in the previous version; close the previous \
                     version first, then start again",
                )
                .with_details(serde_json::json!({ "lock": path.display().to_string() })));
            }
            Err(TryLockError::Error(e)) => return Err(io_err("could not lock", &path, e)),
        }
    }
    Ok(held)
}

fn copy_tree(old: &Path, staging: &Path, tree: &Tree) -> Result<(), AppError> {
    if let Some(parent) = staging.parent() {
        fs::create_dir_all(parent).map_err(|e| io_err("could not create", parent, e))?;
    }
    fs::create_dir(staging).map_err(|e| io_err("could not create", staging, e))?;
    for (rel, node) in &tree.entries {
        let to = staging.join(rel);
        match node {
            Node::Dir => {
                fs::create_dir_all(&to).map_err(|e| io_err("could not create", &to, e))?;
            }
            Node::File(_) => copy_file(&old.join(rel), &to)?,
        }
    }
    sync_dir(staging);
    Ok(())
}

/// Copies one file: contents and mode (so private files stay private), made owner-writable, and
/// flushed to disk before the folder can be committed.
fn copy_file(from: &Path, to: &Path) -> Result<(), AppError> {
    fs::copy(from, to).map_err(|e| io_err("could not copy", from, e))?;
    make_owner_writable(to).map_err(|e| io_err("could not set permissions on", to, e))?;
    OpenOptions::new()
        .write(true)
        .open(to)
        .and_then(|file| file.sync_all())
        .map_err(|e| io_err("could not flush", to, e))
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
    if name.ends_with("-wal") || name.ends_with("-journal") {
        return true;
    }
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
    let col = athena_core::Collection::open(&copy, Arc::new(athena_core::time::SystemClock))?;
    let ok = col.sync_integrity_ok();
    let _ = col.close(false);
    ok
}

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

/// Whether anything (even a dangling link) is at `path`.
fn present(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok()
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

/// Removes a staging folder this engine created (or a stale one from a crashed run). Callers
/// only ever pass paths built by [`staging_path`], never an old folder.
fn remove_path(path: &Path) -> Result<(), AppError> {
    debug_assert!(path.to_string_lossy().ends_with(STAGING_SUFFIX));
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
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

/// Flushes a folder's entries to disk where the OS allows it (best effort, Unix only).
fn sync_dir(dir: &Path) {
    #[cfg(unix)]
    if let Ok(file) = File::open(dir) {
        let _ = file.sync_all();
    }
    #[cfg(not(unix))]
    let _ = dir;
}

fn rel_string(rel: &Path) -> String {
    rel.to_string_lossy().replace('\\', "/")
}

fn io_err(what: &str, path: &Path, err: std::io::Error) -> AppError {
    AppError::io(format!("{what} {}: {err}", path.display()))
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
