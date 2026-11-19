//! `athena-core`: all domain logic for Athena (ADR-0001).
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
pub mod error;
pub mod ids;
pub mod ops;
pub mod progress;
pub mod time;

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
// pub mod cardgen; (P00.07b/c)
// pub mod cloze; (P00.07b/c)
// pub mod image_occlusion; (P00.07b/c)
// pub mod latex; (P00.07b/c)
pub mod notes;
pub mod notetype;
// pub mod template; (P00.07b/c)
// pub mod text; (P00.07b/c)

// Scheduling (owner: scheduler; `scheduler::queue` owner: queues-search).
pub mod scheduler;

// Finding and reporting (owner: queues-search).
// pub mod browser; (P00.07b/c)
// pub mod search; (P00.07b/c)
// pub mod stats; (P00.07b/c)

// Interop (owner: interop-parity).
// pub mod backup; (P00.07b/c)
// pub mod import_export; (P00.07b/c)

// Sync (owner: sync).
// pub mod media_sync; (P00.07b/c)
// pub mod sync_client; (P00.07b/c)

pub use collection::Collection;
pub use error::{AppError, AppErrorKind, Result};
pub use ops::{Op, OpChanges, OpOutput};

/// Version of the core crate, reported to the UI via `app_info`.
pub const CORE_VERSION: &str = env!("CARGO_PKG_VERSION");

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn core_version_matches_package() {
        assert_eq!(CORE_VERSION, "0.1.0");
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
