//! Profiles and the open-collection lifecycle (P09.01, ADR-0007/0008).
//!
//! - [`store`]: profile folders under the app-data dir plus `profiles.json` (last used).
//! - [`lock`]: an OS file lock so two processes never open one collection.
//! - [`state`]: [`AppState`], the Tauri-managed open profile behind a `Mutex`, and
//!   [`with_col`] which runs core calls on `spawn_blocking`.
//! - [`ops`]: [`mutate`] (with_col + `op_changes` broadcast) and the command pattern.

#[cfg(test)]
mod data_safety;
pub mod jobs;
pub mod lock;
// BRAND-JADE-b1: the engine is complete and tested but nothing calls it until b2 wires startup.
#[allow(dead_code)]
pub mod migrate;
#[cfg(test)]
mod op_changes_fixture;
pub mod ops;
pub mod periodic;
pub mod state;
pub mod store;

#[allow(unused_imports)] // consumed by feature commands as owners wire their bodies.
pub use jobs::{JobRegistry, mutate_job, with_col_job};
#[allow(unused_imports)]
pub use ops::mutate;
#[allow(unused_imports)]
pub use state::{AppState, with_col};
pub use store::ProfileStore;

/// Name of the profile created on first run.
pub const DEFAULT_PROFILE: &str = "User 1";
