//! Wire types shared by the Athena sync client and server (`docs/SYNC_PROTOCOL.md`, "Athena Sync
//! v1").
//!
//! This crate is the single definition of the protocol's JSON shapes. The client engine
//! (`athena-core::sync_client`, P13.06) and the server (`athena-sync-server`, P13.02+) both use
//! these types, and `tests/schema_snapshot.rs` compares their JSON Schema against the committed
//! `schema/sync-v1.schema.json`, so neither side can change the wire format by accident.
//!
//! Layout:
//! - [`error`]: the error body and its six kinds (SYNC_PROTOCOL §2).
//! - [`account`]: register/login/refresh/logout/password reset/account (§3).
//! - [`collection`] and [`rows`]: meta, incremental sync, sanity, finish, full sync (§4).
//! - [`media`]: media sync (§5).
//! - [`conflict`]: the shared "which row wins" rule (§4.2 step 3–4).
//! - [`codec`]: JSON bodies with zstd for bodies over 1 KB (§2).
//! - [`endpoints`]: the endpoint table (method, path, body types).
//! - [`schema`]: the combined JSON Schema used by the snapshot test.

pub mod account;
pub mod codec;
pub mod collection;
pub mod conflict;
pub mod endpoints;
pub mod error;
pub mod media;
pub mod rows;
pub mod schema;

pub use account::*;
pub use collection::*;
pub use error::{ApiError, ErrorKind, ErrorResponse};
pub use media::*;
pub use rows::*;

/// Protocol version sent in [`VERSION_HEADER`] on every request (SYNC_PROTOCOL §2).
///
/// Bump it for any change that an older peer can't read. Additive optional fields don't need a
/// bump (receivers ignore unknown fields), but every change shows up in the schema snapshot.
pub const PROTOCOL_VERSION: u32 = 1;

/// Request header carrying [`PROTOCOL_VERSION`]. Unsupported or missing → `426`.
pub const VERSION_HEADER: &str = "X-Athena-Sync-Version";

/// Auth scheme for `Authorization: Bearer <access_token>`.
pub const AUTH_SCHEME: &str = "Bearer";

/// Whether a [`VERSION_HEADER`] value names the version this build speaks.
///
/// Missing, malformed or different versions are all unsupported; the server answers `426`.
pub fn is_supported_version(header: Option<&str>) -> bool {
    header
        .and_then(|value| value.trim().parse::<u32>().ok())
        .is_some_and(|version| version == PROTOCOL_VERSION)
}

/// A JSON object with no fields (`{}`), used for requests and responses without content.
#[derive(
    Debug,
    Clone,
    Copy,
    Default,
    PartialEq,
    Eq,
    serde::Serialize,
    serde::Deserialize,
    schemars::JsonSchema,
)]
pub struct Empty {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_header_accepts_only_current_version() {
        // SYNC_PROTOCOL §2: unsupported versions are rejected with 426.
        assert!(is_supported_version(Some("1")));
        assert!(is_supported_version(Some(" 1 ")));
        assert!(!is_supported_version(None));
        assert!(!is_supported_version(Some("")));
        assert!(!is_supported_version(Some("2")));
        assert!(!is_supported_version(Some("0")));
        assert!(!is_supported_version(Some("v1")));
    }

    #[test]
    fn empty_is_an_empty_object() {
        assert_eq!(serde_json::to_string(&Empty {}).unwrap(), "{}");
        let parsed: Empty = serde_json::from_str(r#"{"ignored": true}"#).unwrap();
        assert_eq!(parsed, Empty {});
    }
}
