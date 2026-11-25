//! Media sync messages (SYNC_PROTOCOL §5).
//!
//! File batches travel as zip archives (`application/zip`). Each archive holds
//! [`MEDIA_MANIFEST_NAME`] (a JSON [`MediaManifest`]) and one entry per file that has content,
//! named by the file's index in the manifest (`"0"`, `"1"`, …). Entries with `sha1: null` are
//! deletions and have no zip entry. Real filenames never become zip paths, which rules out
//! zip-slip by construction; receivers still check names with [`is_safe_media_filename`].

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Name of the manifest entry inside a media zip.
pub const MEDIA_MANIFEST_NAME: &str = "manifest.json";

/// Most files (manifest entries) in one media zip.
pub const MAX_MEDIA_FILES_PER_ZIP: usize = 25;

/// Most uncompressed file bytes in one media zip: 100 MiB.
pub const MAX_MEDIA_ZIP_BYTES: u64 = 100 * 1024 * 1024;

/// Longest accepted media filename, in UTF-8 bytes (a common filesystem limit).
pub const MAX_MEDIA_FILENAME_BYTES: usize = 255;

/// Answer to `POST /v1/media/begin`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct MediaBeginResponse {
    /// The server's current media usn.
    pub media_usn: i32,
}

/// Query of `GET /v1/media/changes?since=…`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct MediaChangesQuery {
    /// The client's `last_media_usn`; the server lists entries with `usn > since`.
    pub since: i32,
}

/// One entry of the server's per-user media table.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct MediaChange {
    pub fname: String,
    /// Lowercase hex SHA-1 of the content; `None` = deleted.
    pub sha1: Option<String>,
    pub usn: i32,
}

/// Answer to `GET /v1/media/changes`, ordered by `usn` ascending.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct MediaChangesResponse {
    pub changes: Vec<MediaChange>,
}

/// `POST /v1/media/download`: at most [`MAX_MEDIA_FILES_PER_ZIP`] names. Answered with a media
/// zip; names the server no longer has come back as deletions.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct MediaDownloadRequest {
    pub fnames: Vec<String>,
}

/// One file in a media zip manifest.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct MediaManifestEntry {
    pub fname: String,
    /// Lowercase hex SHA-1 of the zip entry named by this entry's index; `None` = deleted (no
    /// zip entry). The receiver verifies the hash.
    pub sha1: Option<String>,
}

/// The [`MEDIA_MANIFEST_NAME`] entry of a media zip.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct MediaManifest {
    pub entries: Vec<MediaManifestEntry>,
}

impl MediaManifest {
    /// Zip entry name holding the content of `entries[index]`.
    pub fn zip_entry_name(index: usize) -> String {
        index.to_string()
    }
}

/// Answer to `POST /v1/media/upload`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct MediaUploadResponse {
    /// Manifest entries applied.
    pub processed: u32,
    /// The server's media usn after the upload.
    pub media_usn: i32,
}

/// `POST /v1/media/sanity`: number of live (non-deleted) media files on the client.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct MediaSanityRequest {
    pub file_count: u64,
}

/// Answer to [`MediaSanityRequest`]. On `mismatch` the client resets its `last_media_usn` to 0 so
/// the next media sync compares everything again.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum MediaSanityResponse {
    Ok,
    Mismatch { server_file_count: u64 },
}

/// Whether `sha1` is 40 lowercase hex digits.
pub fn is_valid_sha1_hex(sha1: &str) -> bool {
    sha1.len() == 40
        && sha1
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Whether a media filename is safe to create on every desktop platform: non-empty, at most
/// [`MAX_MEDIA_FILENAME_BYTES`], a single path component (no `/` or `\`), not `.`/`..`, no
/// control characters, none of `:*?"<>|`, and no trailing dot or space (Windows).
pub fn is_safe_media_filename(name: &str) -> bool {
    if name.is_empty() || name.len() > MAX_MEDIA_FILENAME_BYTES || name == "." || name == ".." {
        return false;
    }
    if name.ends_with('.') || name.ends_with(' ') {
        return false;
    }
    !name.chars().any(|c| {
        c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn sha1_format() {
        assert!(is_valid_sha1_hex(
            "da39a3ee5e6b4b0d3255bfef95601890afd80709"
        ));
        assert!(!is_valid_sha1_hex(
            "DA39A3EE5E6B4B0D3255BFEF95601890AFD80709"
        ));
        assert!(!is_valid_sha1_hex(
            "da39a3ee5e6b4b0d3255bfef95601890afd8070"
        ));
        assert!(!is_valid_sha1_hex(
            "da39a3ee5e6b4b0d3255bfef95601890afd8070g"
        ));
        assert!(!is_valid_sha1_hex(""));
    }

    #[test]
    fn safe_filenames() {
        // SYNC_PROTOCOL §7: zip-slip and per-user path isolation.
        for ok in [
            "a.jpg",
            "über straße.mp3",
            "x..y.png",
            ".hidden",
            "日本語.png",
        ] {
            assert!(is_safe_media_filename(ok), "{ok}");
        }
        for bad in [
            "",
            ".",
            "..",
            "../x.jpg",
            "a/b.jpg",
            "a\\b.jpg",
            "/etc/passwd",
            "C:x",
            "a\0b",
            "a\nb",
            "trailing.",
            "trailing ",
            "q?.png",
            "pipe|.png",
        ] {
            assert!(!is_safe_media_filename(bad), "{bad:?}");
        }
        assert!(is_safe_media_filename(
            &"a".repeat(MAX_MEDIA_FILENAME_BYTES)
        ));
        assert!(!is_safe_media_filename(
            &"a".repeat(MAX_MEDIA_FILENAME_BYTES + 1)
        ));
    }

    #[test]
    fn manifest_wire_shape() {
        let manifest = MediaManifest {
            entries: vec![
                MediaManifestEntry {
                    fname: "a.jpg".into(),
                    sha1: Some("da39a3ee5e6b4b0d3255bfef95601890afd80709".into()),
                },
                MediaManifestEntry {
                    fname: "gone.png".into(),
                    sha1: None,
                },
            ],
        };
        assert_eq!(
            serde_json::to_value(&manifest).unwrap(),
            json!({"entries": [
                {"fname": "a.jpg", "sha1": "da39a3ee5e6b4b0d3255bfef95601890afd80709"},
                {"fname": "gone.png", "sha1": null}
            ]})
        );
        assert_eq!(MediaManifest::zip_entry_name(0), "0");
        assert_eq!(MediaManifest::zip_entry_name(24), "24");
    }

    #[test]
    fn media_sanity_shapes() {
        assert_eq!(
            serde_json::to_value(MediaSanityResponse::Ok).unwrap(),
            json!({"status": "ok"})
        );
        assert_eq!(
            serde_json::to_value(MediaSanityResponse::Mismatch {
                server_file_count: 3
            })
            .unwrap(),
            json!({"status": "mismatch", "server_file_count": 3})
        );
    }

    #[test]
    fn batch_limits_match_spec() {
        // SYNC_PROTOCOL §5 step 3: ≤ 25 files / 100 MB per batch.
        assert_eq!(MAX_MEDIA_FILES_PER_ZIP, 25);
        assert_eq!(MAX_MEDIA_ZIP_BYTES, 104_857_600);
    }
}
