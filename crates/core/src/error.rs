//! The single error type crossing every boundary (core API, IPC, CLI). ARCHITECTURE §5.
//!
//! Serialises as `{ "kind": "NotFound", "message": "…", "details": {…}? }`.
//! Messages are developer-facing English; the UI maps `kind` (+ `details`) to i18n strings.
//! Never put card content in messages or details (ADR-0010).
//!
//! Owner: master (shared contract file).

use serde::{Deserialize, Serialize};

/// `Result` with [`AppError`].
pub type Result<T, E = AppError> = std::result::Result<T, E>;

/// What went wrong, coarse enough for the UI to react to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub enum AppErrorKind {
    /// The requested object does not exist.
    NotFound,
    /// The caller passed invalid input (bad name, out-of-range value, …).
    InvalidInput,
    /// The change conflicts with existing state (duplicate, stale mtime, …).
    Conflict,
    /// SQLite or schema error.
    Db,
    /// Filesystem error.
    Io,
    /// An import could not be completed.
    ImportFailed,
    /// A card template failed to parse or render.
    TemplateError,
    /// A search string failed to parse.
    SearchError,
    /// Sync credentials were rejected.
    SyncAuth,
    /// Sync needs a full up/download or hit a conflict.
    SyncConflict,
    /// A long job was cancelled.
    Interrupted,
    /// Contract stub: the step that implements this has not merged yet (P00.07).
    NotImplemented,
    /// A bug or an unexpected state.
    Internal,
}

/// The error returned by every fallible core function and Tauri command.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, thiserror::Error)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[error("{kind:?}: {message}")]
pub struct AppError {
    /// Category the UI switches on.
    pub kind: AppErrorKind,
    /// Developer-facing description (English, no card content).
    pub message: String,
    /// Optional structured context, e.g. `{ "step": "P03.05" }` or `{ "field": "name" }`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "specta", specta(optional))]
    pub details: Option<serde_json::Value>,
}

impl AppError {
    /// An error of `kind` with `message` and no details.
    pub fn new(kind: AppErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
            details: None,
        }
    }

    /// Attaches structured details.
    #[must_use]
    pub fn with_details(mut self, details: serde_json::Value) -> Self {
        self.details = Some(details);
        self
    }

    /// [`AppErrorKind::NotFound`].
    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new(AppErrorKind::NotFound, message)
    }

    /// [`AppErrorKind::InvalidInput`].
    pub fn invalid_input(message: impl Into<String>) -> Self {
        Self::new(AppErrorKind::InvalidInput, message)
    }

    /// [`AppErrorKind::Conflict`].
    pub fn conflict(message: impl Into<String>) -> Self {
        Self::new(AppErrorKind::Conflict, message)
    }

    /// [`AppErrorKind::Db`].
    pub fn db(message: impl Into<String>) -> Self {
        Self::new(AppErrorKind::Db, message)
    }

    /// [`AppErrorKind::Io`].
    pub fn io(message: impl Into<String>) -> Self {
        Self::new(AppErrorKind::Io, message)
    }

    /// [`AppErrorKind::ImportFailed`].
    pub fn import_failed(message: impl Into<String>) -> Self {
        Self::new(AppErrorKind::ImportFailed, message)
    }

    /// [`AppErrorKind::TemplateError`].
    pub fn template(message: impl Into<String>) -> Self {
        Self::new(AppErrorKind::TemplateError, message)
    }

    /// [`AppErrorKind::SearchError`].
    pub fn search(message: impl Into<String>) -> Self {
        Self::new(AppErrorKind::SearchError, message)
    }

    /// [`AppErrorKind::SyncAuth`].
    pub fn sync_auth(message: impl Into<String>) -> Self {
        Self::new(AppErrorKind::SyncAuth, message)
    }

    /// [`AppErrorKind::SyncConflict`].
    pub fn sync_conflict(message: impl Into<String>) -> Self {
        Self::new(AppErrorKind::SyncConflict, message)
    }

    /// [`AppErrorKind::Interrupted`].
    pub fn interrupted() -> Self {
        Self::new(AppErrorKind::Interrupted, "the operation was cancelled")
    }

    /// [`AppErrorKind::Internal`].
    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(AppErrorKind::Internal, message)
    }

    /// Contract stub for an API whose implementing step (e.g. `"P03.05"`) has not merged yet.
    pub fn not_implemented(step: &str) -> Self {
        Self::new(
            AppErrorKind::NotImplemented,
            format!("not implemented yet ({step})"),
        )
        .with_details(serde_json::json!({ "step": step }))
    }
}

impl From<std::io::Error> for AppError {
    fn from(err: std::io::Error) -> Self {
        let kind = match err.kind() {
            std::io::ErrorKind::NotFound => AppErrorKind::NotFound,
            std::io::ErrorKind::Interrupted => AppErrorKind::Interrupted,
            _ => AppErrorKind::Io,
        };
        Self::new(kind, err.to_string())
    }
}

impl From<serde_json::Error> for AppError {
    fn from(err: serde_json::Error) -> Self {
        Self::internal(format!("JSON error: {err}"))
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn serialises_kind_message_and_omits_empty_details() {
        let err = AppError::not_found("card 42 not found");
        assert_eq!(
            serde_json::to_value(&err).unwrap(),
            json!({ "kind": "NotFound", "message": "card 42 not found" })
        );
    }

    #[test]
    fn serialises_details_when_present() {
        let err = AppError::invalid_input("bad deck name").with_details(json!({ "field": "name" }));
        assert_eq!(
            serde_json::to_value(&err).unwrap(),
            json!({ "kind": "InvalidInput", "message": "bad deck name", "details": { "field": "name" } })
        );
    }

    #[test]
    fn round_trips_through_json() {
        let err = AppError::sync_conflict("full sync required").with_details(json!({ "x": 1 }));
        let back: AppError = serde_json::from_str(&serde_json::to_string(&err).unwrap()).unwrap();
        assert_eq!(back, err);
        let bare: AppError = serde_json::from_str(r#"{"kind":"Db","message":"locked"}"#).unwrap();
        assert_eq!(bare, AppError::db("locked"));
    }

    #[test]
    fn every_kind_serialises_to_its_variant_name() {
        let kinds = [
            (AppErrorKind::NotFound, "NotFound"),
            (AppErrorKind::InvalidInput, "InvalidInput"),
            (AppErrorKind::Conflict, "Conflict"),
            (AppErrorKind::Db, "Db"),
            (AppErrorKind::Io, "Io"),
            (AppErrorKind::ImportFailed, "ImportFailed"),
            (AppErrorKind::TemplateError, "TemplateError"),
            (AppErrorKind::SearchError, "SearchError"),
            (AppErrorKind::SyncAuth, "SyncAuth"),
            (AppErrorKind::SyncConflict, "SyncConflict"),
            (AppErrorKind::Interrupted, "Interrupted"),
            (AppErrorKind::NotImplemented, "NotImplemented"),
            (AppErrorKind::Internal, "Internal"),
        ];
        for (kind, name) in kinds {
            assert_eq!(serde_json::to_value(kind).unwrap(), json!(name));
        }
    }

    #[test]
    fn not_implemented_names_the_step() {
        let err = AppError::not_implemented("P03.05");
        assert_eq!(err.kind, AppErrorKind::NotImplemented);
        assert_eq!(err.details, Some(json!({ "step": "P03.05" })));
        assert_eq!(
            err.to_string(),
            "NotImplemented: not implemented yet (P03.05)"
        );
    }

    #[test]
    fn io_errors_map_to_kinds() {
        let missing = std::io::Error::new(std::io::ErrorKind::NotFound, "gone");
        assert_eq!(AppError::from(missing).kind, AppErrorKind::NotFound);
        let denied = std::io::Error::new(std::io::ErrorKind::PermissionDenied, "no");
        assert_eq!(AppError::from(denied).kind, AppErrorKind::Io);
    }
}
