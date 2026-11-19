//! `athena-core`: all domain logic for Athena (ADR-0001).
//!
//! Tauri commands, the CLI and the sync server are thin adapters over this crate.
//! The module list is master-owned (see `docs/orchestration/ORCHESTRATION.md` §1).

pub mod brand;
pub mod error;
pub mod ids;
pub mod time;

pub use error::{AppError, AppErrorKind, Result};

/// Version of the core crate, reported to the UI via `app_info`.
pub const CORE_VERSION: &str = env!("CARGO_PKG_VERSION");

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn core_version_matches_package() {
        assert_eq!(CORE_VERSION, "0.1.0");
    }
}
