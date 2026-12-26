//! `jade-core`: all domain logic for Jade (ADR-0001).
//!
//! Tauri commands, the CLI and the sync server are thin adapters over this crate.
//! The module list is master-owned (see `docs/orchestration/ORCHESTRATION.md` §1); module →
//! owner agent → public items is documented in `docs/contracts/core-api.md`.
//!
//! Contract stubs return [`AppErrorKind::NotImplemented`] naming the step that implements them
//! (see the [`stub!`] macro). Public signatures change only through an approved CCR.

/// Contract stub: discards the given arguments and returns
/// `Err(AppError::not_implemented(step))`. Replace the whole call when implementing the step.
#[macro_export]
macro_rules! stub {
    ($step:literal $(, $arg:expr)* $(,)?) => {{
        $(let _ = &$arg;)*
        return Err($crate::error::AppError::not_implemented($step));
    }};
}

// Shared contract files (owner: master).
pub mod brand;
mod edits;
pub mod error;
pub mod ids;
pub mod ops;
pub mod progress;
pub mod time;

// Limits on content from outside, shared by every module below (owner: core-storage).
mod limits;

// Storage layer (owner: core-storage).
pub mod cards;
pub mod collection;
pub mod config;
pub mod dbcheck;
pub mod deckconfig;
pub mod decks;
pub mod media;
pub mod revlog;
pub mod storage;
pub mod tags;
pub mod undo;

// Note content (owner: templates).
pub mod cardgen;
pub mod cloze;
pub mod image_occlusion;
pub mod latex;
pub mod notes;
pub mod notetype;
pub mod template;
pub mod text;

// Scheduling (owner: scheduler; `scheduler::queue` owner: queues-search).
pub mod scheduler;

// Finding and reporting (owner: queues-search).
pub mod browser;
pub mod search;
pub mod stats;

// Interop (owner: interop-parity).
pub mod backup;
pub mod import_export;

// Sync (owner: sync).
pub mod media_sync;
pub mod sync_client;

pub use collection::Collection;
pub use error::{AppError, AppErrorKind, Result};
pub use ops::{Op, OpChanges, OpOutput};

/// Version of the core crate, reported to the UI via `app_info`.
pub const CORE_VERSION: &str = env!("CARGO_PKG_VERSION");

#[cfg(test)]
#[path = "../tests/it/heavy.rs"]
mod heavy_cases;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn core_version_matches_package() {
        assert_eq!(CORE_VERSION, "1.0.0");
    }

    fn stubbed(value: u32) -> Result<u32> {
        stub!("P99.99", value)
    }

    #[test]
    fn stub_macro_returns_not_implemented_with_step() {
        let err = stubbed(3).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::NotImplemented);
        assert_eq!(err.details, Some(serde_json::json!({ "step": "P99.99" })));
    }
}
