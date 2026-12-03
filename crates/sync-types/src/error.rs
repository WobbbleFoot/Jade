//! Error body and kinds (SYNC_PROTOCOL §2).
//!
//! Every non-2xx JSON response has the body `{ "error": { "kind": "...", "message": "..." } }`.
//! Clients branch on `kind`; `message` is for logs and is never shown verbatim to the user.
//! Messages must never contain card content (SYNC_PROTOCOL §7).

use std::fmt;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::collection::FullSyncReason;

/// The six error kinds of SYNC_PROTOCOL §2.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ErrorKind {
    /// Bad credentials, missing/expired/revoked token, registration disabled, rate limited.
    Auth,
    /// Another sync holds the user's lock, unknown/expired session, out-of-order `seq`, a media
    /// upload busy (another device's upload, or the server's upload slots; SYNC_PROTOCOL §5).
    Conflict,
    /// The collections can't be merged; carries a [`FullSyncReason`] in `reason`.
    FullSyncRequired,
    /// Over quota or over a size limit.
    Quota,
    /// Malformed request, failed validation, unsupported protocol version.
    Invalid,
    /// Anything else (the server's fault).
    Server,
}

impl ErrorKind {
    /// Every kind, in declaration order.
    pub const ALL: [ErrorKind; 6] = [
        ErrorKind::Auth,
        ErrorKind::Conflict,
        ErrorKind::FullSyncRequired,
        ErrorKind::Quota,
        ErrorKind::Invalid,
        ErrorKind::Server,
    ];

    /// The wire name (`"full_sync_required"`, …).
    pub fn as_str(self) -> &'static str {
        match self {
            ErrorKind::Auth => "auth",
            ErrorKind::Conflict => "conflict",
            ErrorKind::FullSyncRequired => "full_sync_required",
            ErrorKind::Quota => "quota",
            ErrorKind::Invalid => "invalid",
            ErrorKind::Server => "server",
        }
    }

    /// The usual HTTP status for this kind (SYNC_PROTOCOL §2.1). The server may use a more
    /// specific one: `429` for rate-limited `auth`, `403` for disabled registration, `426` for an
    /// unsupported protocol version (`invalid`), `404` for unknown resources (`invalid`), `503`
    /// for a media upload when the server is busy (`conflict`), `408` for a media upload body
    /// that took too long (`invalid`).
    pub fn default_status(self) -> u16 {
        match self {
            ErrorKind::Auth => 401,
            ErrorKind::Conflict | ErrorKind::FullSyncRequired => 409,
            ErrorKind::Quota => 413,
            ErrorKind::Invalid => 400,
            ErrorKind::Server => 500,
        }
    }
}

impl fmt::Display for ErrorKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// The `error` object of an error response.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct ApiError {
    pub kind: ErrorKind,
    /// Human-readable detail for logs. Never contains card content.
    pub message: String,
    /// Set only when `kind` is `full_sync_required`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<FullSyncReason>,
}

impl ApiError {
    pub fn new(kind: ErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
            reason: None,
        }
    }

    /// A `full_sync_required` error with its reason.
    pub fn full_sync_required(reason: FullSyncReason, message: impl Into<String>) -> Self {
        Self {
            kind: ErrorKind::FullSyncRequired,
            message: message.into(),
            reason: Some(reason),
        }
    }
}

impl fmt::Display for ApiError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self.reason {
            Some(reason) => write!(f, "{} ({}): {}", self.kind, reason.as_str(), self.message),
            None => write!(f, "{}: {}", self.kind, self.message),
        }
    }
}

impl std::error::Error for ApiError {}

/// The full error response body: `{ "error": { ... } }`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct ErrorResponse {
    pub error: ApiError,
}

impl ErrorResponse {
    pub fn new(kind: ErrorKind, message: impl Into<String>) -> Self {
        Self {
            error: ApiError::new(kind, message),
        }
    }
}

impl From<ApiError> for ErrorResponse {
    fn from(error: ApiError) -> Self {
        Self { error }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn error_body_wire_shape() {
        // SYNC_PROTOCOL §2: { "error": { "kind": "...", "message": "..." } }
        let body = ErrorResponse::new(ErrorKind::Auth, "token expired");
        assert_eq!(
            serde_json::to_string(&body).unwrap(),
            r#"{"error":{"kind":"auth","message":"token expired"}}"#
        );
    }

    #[test]
    fn full_sync_required_carries_reason() {
        let body: ErrorResponse =
            ApiError::full_sync_required(FullSyncReason::SanityFailed, "counts differ").into();
        let json = serde_json::to_string(&body).unwrap();
        assert_eq!(
            json,
            r#"{"error":{"kind":"full_sync_required","message":"counts differ","reason":"sanity_failed"}}"#
        );
        let back: ErrorResponse = serde_json::from_str(&json).unwrap();
        assert_eq!(back, body);
    }

    #[test]
    fn all_six_kinds_have_spec_names() {
        // SYNC_PROTOCOL §2 lists exactly these kinds.
        let names: Vec<String> = ErrorKind::ALL
            .iter()
            .map(|kind| {
                serde_json::to_value(kind)
                    .unwrap()
                    .as_str()
                    .unwrap()
                    .to_owned()
            })
            .collect();
        assert_eq!(
            names,
            [
                "auth",
                "conflict",
                "full_sync_required",
                "quota",
                "invalid",
                "server"
            ]
        );
        for kind in ErrorKind::ALL {
            assert_eq!(serde_json::to_value(kind).unwrap(), kind.as_str());
        }
    }

    #[test]
    fn default_statuses() {
        assert_eq!(ErrorKind::Auth.default_status(), 401);
        assert_eq!(ErrorKind::Conflict.default_status(), 409);
        assert_eq!(ErrorKind::FullSyncRequired.default_status(), 409);
        assert_eq!(ErrorKind::Quota.default_status(), 413);
        assert_eq!(ErrorKind::Invalid.default_status(), 400);
        assert_eq!(ErrorKind::Server.default_status(), 500);
    }

    #[test]
    fn unknown_kind_is_rejected() {
        let parsed =
            serde_json::from_str::<ErrorResponse>(r#"{"error":{"kind":"nope","message":""}}"#);
        assert!(parsed.is_err());
    }

    #[test]
    fn display_is_log_friendly() {
        let err = ApiError::full_sync_required(FullSyncReason::SchemaChanged, "scm differs");
        assert_eq!(
            err.to_string(),
            "full_sync_required (schema_changed): scm differs"
        );
        assert_eq!(
            ApiError::new(ErrorKind::Quota, "over").to_string(),
            "quota: over"
        );
    }
}
