//! Why a package was rejected. Surfaces as [`AppErrorKind::ImportFailed`] with
//! `details.reason` set to [`PackageFailure::code`] so the UI can pick an i18n string.
//!
//! [`AppErrorKind::ImportFailed`]: crate::error::AppErrorKind::ImportFailed

use serde_json::json;

use crate::error::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum PackageFailure {
    /// The file is not a readable zip archive.
    NotAPackage,
    /// An entry name is absolute, contains `..`, a drive/stream colon or a NUL (zip-slip).
    UnsafePath,
    /// More zip entries than [`ReadLimits::max_entries`](super::ReadLimits).
    TooManyEntries,
    /// Declared or decoded sizes exceed a [`ReadLimits`](super::ReadLimits) cap (zip bomb).
    TooLarge,
    /// `meta` names a version this build does not know (ANALYSIS §20.1: "too new").
    TooNew,
    /// The collection file for the detected version is absent.
    MissingCollection,
    /// Undecodable `meta`/media map, bad compression, checksum mismatch, not SQLite, …
    Corrupt,
    /// A media map name would escape the media folder.
    UnsafeMediaName,
    /// The collection's `col.ver` is neither 11 nor 18 (P08.02).
    UnsupportedSchema,
}

impl PackageFailure {
    /// Stable camelCase code placed in `details.reason`.
    pub(crate) fn code(self) -> &'static str {
        match self {
            Self::NotAPackage => "notAPackage",
            Self::UnsafePath => "unsafePath",
            Self::TooManyEntries => "tooManyEntries",
            Self::TooLarge => "tooLarge",
            Self::TooNew => "tooNew",
            Self::MissingCollection => "missingCollection",
            Self::Corrupt => "corrupt",
            Self::UnsafeMediaName => "unsafeMediaName",
            Self::UnsupportedSchema => "unsupportedSchema",
        }
    }

    /// An `ImportFailed` error with `details = { "reason": code }`.
    pub(crate) fn error(self, message: impl Into<String>) -> AppError {
        AppError::import_failed(message).with_details(json!({ "reason": self.code() }))
    }

    /// Like [`Self::error`], with extra detail fields merged in (no card content, ADR-0010).
    pub(crate) fn error_with(
        self,
        message: impl Into<String>,
        extra: serde_json::Value,
    ) -> AppError {
        let mut details = json!({ "reason": self.code() });
        if let (Some(map), serde_json::Value::Object(extra)) = (details.as_object_mut(), extra) {
            map.extend(extra);
        }
        AppError::import_failed(message).with_details(details)
    }
}

/// Maps an I/O error raised while decoding archive data to an import failure. Our own size caps
/// are reported as [`PackageFailure::TooLarge`] by the callers before this is reached.
pub(crate) fn corrupt(context: &str, err: impl std::fmt::Display) -> AppError {
    PackageFailure::Corrupt.error(format!("{context}: {err}"))
}
