//! One-time app-data migration when the app id changes (BRAND-JADE-b1, A-NAME-JADE).
//!
//! STUB: types and signatures only; the red run of the tests runs against this.

use std::path::{Path, PathBuf};

use athena_core::AppError;
use athena_core::time::Clock;
use serde::{Deserialize, Serialize};

/// The app id this version replaces (private: the only place that knows it).
const PREVIOUS_APP_ID: &str = "io.github.wobbblefoot.athena";
/// Marker written into every migrated folder.
pub const MARKER_FILE: &str = ".migrated-from.json";
/// Suffix of the staging folder next to the new folder.
pub const STAGING_SUFFIX: &str = ".migrating";

/// The OS family, so root derivation is testable for all three on one machine.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Os {
    Linux,
    MacOs,
    Windows,
}

/// The OS base folders the app folders live under.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BaseDirs {
    pub data: PathBuf,
    pub config: PathBuf,
    pub data_local: PathBuf,
    pub home: PathBuf,
}

/// What a root holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RootKind {
    Data,
    Config,
    LocalData,
    WebKitStore,
}

/// One old folder and the new folder it moves to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Root {
    pub kind: RootKind,
    pub old: PathBuf,
    pub new: PathBuf,
    pub essential: bool,
}

/// A file or folder left out of the copy.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Skipped {
    pub path: String,
    pub reason: String,
}

/// What happened to one root.
#[derive(Debug, Clone, PartialEq)]
pub enum Outcome {
    Absent,
    BothExist,
    Migrated {
        files: u64,
        bytes: u64,
        skipped: Vec<Skipped>,
        warnings: Vec<String>,
    },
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
    pub integrity: &'a dyn Fn(&Path) -> Result<bool, AppError>,
    pub before_commit: &'a dyn Fn() -> Result<(), AppError>,
}

impl BaseDirs {
    /// The real OS folders (reads the environment only; touches nothing).
    pub fn from_system() -> Result<Self, AppError> {
        Err(AppError::not_implemented("BRAND-JADE-b1"))
    }
}

impl Os {
    /// The OS this binary runs on.
    pub fn current() -> Self {
        Os::Linux
    }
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

/// The roots to migrate to `new_id` on `os`.
pub fn roots(_os: Os, _base: &BaseDirs, _new_id: &str) -> Vec<Root> {
    Vec::new()
}

/// Runs the whole migration for `new_id`.
pub fn migrate(
    os: Os,
    base: &BaseDirs,
    new_id: &str,
    clock: &dyn Clock,
    hooks: &Hooks<'_>,
) -> Result<Report, AppError> {
    migrate_roots(&roots(os, base, new_id), clock, hooks)
}

/// Migrates the given roots.
pub fn migrate_roots(
    _roots: &[Root],
    _clock: &dyn Clock,
    _hooks: &Hooks<'_>,
) -> Result<Report, AppError> {
    Err(AppError::not_implemented("BRAND-JADE-b1"))
}

/// Everything under a root that the copy keeps, and what it leaves out.
#[derive(Debug, Default)]
struct Tree {
    entries: std::collections::BTreeMap<PathBuf, Node>,
    skipped: Vec<Skipped>,
    locks: Vec<PathBuf>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Node {
    Dir,
    File(u64),
}

fn scan(_root: &Path) -> Result<Tree, AppError> {
    Err(AppError::not_implemented("BRAND-JADE-b1"))
}

/// Compares `staging` with `old` (file set, sizes, SQLite bytes) and runs the integrity check;
/// returns the warnings.
fn verify(
    _old: &Path,
    _staging: &Path,
    _tree: &Tree,
    _integrity: &dyn Fn(&Path) -> Result<bool, AppError>,
) -> Result<Vec<String>, AppError> {
    Err(AppError::not_implemented("BRAND-JADE-b1"))
}

/// Core's `PRAGMA integrity_check` on a scratch copy of the collection at `db`.
pub fn core_integrity_check(_db: &Path) -> Result<bool, AppError> {
    Err(AppError::not_implemented("BRAND-JADE-b1"))
}

#[cfg(test)]
mod tests;
