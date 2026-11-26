//! Typed sync error reasons (CCR-27). Every error the sync client returns carries
//! `AppError.details.reason`, one of the camelCase strings below, so the UI never has to parse
//! messages. A full-sync reason from the server is kept apart in `details.fullSyncReason`.

use crate::error::{AppError, AppErrorKind};

pub const SERVER_TOO_OLD: &str = "serverTooOld";
pub const AUTH_FAILED: &str = "authFailed";
pub const NETWORK: &str = "network";
pub const CONFLICT_FULL_SYNC_REQUIRED: &str = "conflictFullSyncRequired";
pub const BUSY: &str = "busy";
pub const CLOCK_SKEW: &str = "clockSkew";
pub const QUOTA: &str = "quota";
pub const REGISTRATION_CLOSED: &str = "registrationClosed";
pub const RATE_LIMITED: &str = "rateLimited";
pub const CANCELLED: &str = "cancelled";
pub const INVALID_SERVER_URL: &str = "invalidServerUrl";
pub const WEAK_PASSWORD: &str = "weakPassword";
pub const SERVER: &str = "server";
pub const OTHER: &str = "other";

/// Sets `details.reason` (keeping any other details).
#[must_use]
pub fn with_reason(mut err: AppError, reason: &str) -> AppError {
    let mut map = match err.details.take() {
        Some(serde_json::Value::Object(map)) => map,
        _ => serde_json::Map::new(),
    };
    map.insert("reason".to_owned(), reason.into());
    err.details = Some(serde_json::Value::Object(map));
    err
}

/// The typed reason of an error, if one was set.
pub fn reason_of(err: &AppError) -> Option<&str> {
    err.details.as_ref()?.get("reason")?.as_str()
}

/// Fills in a reason from the error kind when none was set. Applied at the public entry points.
#[must_use]
pub fn ensure_reason(err: AppError) -> AppError {
    if reason_of(&err).is_some() {
        return err;
    }
    let reason = match err.kind {
        AppErrorKind::SyncAuth => AUTH_FAILED,
        AppErrorKind::SyncConflict => BUSY,
        AppErrorKind::Interrupted => CANCELLED,
        AppErrorKind::Io => NETWORK,
        AppErrorKind::InvalidInput => INVALID_SERVER_URL,
        _ => OTHER,
    };
    with_reason(err, reason)
}
