//! The package media map and lazy media decoding (ANALYSIS §20.1 RULE).
//!
//! Legacy: `media` = JSON `{"0": "a.jpg", …}`, files stored as-is under `0`, `1`, ….
//! Latest: `media` = zstd(protobuf `MediaEntries`), entry `i` stored zstd-compressed under `i`
//! (or `legacy_zip_filename`).

use std::collections::HashMap;
use std::io::Write;

use prost::Message;
use serde::de::{Deserialize, Deserializer, IgnoredAny, MapAccess, Visitor};
use serde_json::json;
use sha1::{Digest, Sha1};

use super::error::{PackageFailure, corrupt};
use super::proto::{MediaEntries, MediaEntryCount};
use super::reader::{MEDIA_MAP, PackageReader};
use crate::error::Result;

/// One media file listed in a package. `name` is the raw name from the package, only checked
/// for separators, `.`, `..` and NUL here; it is never a safe path on its own. Both importers
/// normalise it before writing: `.apkg` through `Collection::add_media_file`, `.colpkg` in the
/// restore (`colpkg::media_target`, SEC-COLPKG-MEDIA-NAME). The `.apkg` `renamed` map is keyed
/// by this raw name.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PackageMediaEntry {
    /// File name in the collection's media folder.
    pub name: String,
    /// Zip entry holding the data (`"0"`, `"1"`, …).
    pub zip_name: String,
    /// Uncompressed size, when the package records it (Latest).
    pub size: Option<u64>,
    /// SHA-1 of the uncompressed data, when the package records it (Latest).
    pub sha1: Option<[u8; 20]>,
}

impl PackageReader {
    /// Decodes the media map. A package without a `media` entry has no media.
    pub(crate) fn media_entries(&mut self) -> Result<Vec<PackageMediaEntry>> {
        let zstd = self.is_zstd();
        let Some(raw) = self.read_metadata_entry(MEDIA_MAP, zstd)? else {
            return Ok(Vec::new());
        };
        // Counted first: an entry takes a few bytes here but far more once decoded.
        let count = if zstd {
            count_latest_entries(&raw)?
        } else {
            count_legacy_entries(&raw)?
        };
        if count > self.limits().max_entries {
            return Err(PackageFailure::TooManyEntries.error_with(
                "media map lists too many files",
                json!({ "limit": self.limits().max_entries }),
            ));
        }
        if zstd {
            parse_latest_media_map(&raw)
        } else {
            parse_legacy_media_map(&raw)
        }
    }

    /// Streams one media file into `out` (zstd-decoded for Latest), verifying the recorded size
    /// and SHA-1 when present, and refusing a file over [`max_media_bytes`](super::limits::ReadLimits::max_media_bytes) as
    /// `tooLarge`. `None` if the zip lacks the file (some legacy packages list files
    /// they do not contain). On error `out` may hold partial data and must be discarded.
    pub(crate) fn copy_media(
        &mut self,
        entry: &PackageMediaEntry,
        out: &mut dyn Write,
    ) -> Result<Option<u64>> {
        let zstd = self.is_zstd();
        let mut hasher = entry.sha1.map(|_| Sha1::new());
        // Media is read into memory, so it has its own cap (SEC-IMPORT-HARDEN); past a recorded
        // size the copy stops at once rather than decoding the rest only to refuse it.
        let cap = self.limits().max_media_bytes;
        let Some(written) =
            self.copy_entry(&entry.zip_name, out, zstd, hasher.as_mut(), cap, entry.size)?
        else {
            return Ok(None);
        };
        if entry.size.is_some_and(|size| size != written) {
            return Err(PackageFailure::Corrupt.error_with(
                "media file size does not match the media map",
                json!({ "zipName": entry.zip_name }),
            ));
        }
        if let (Some(expected), Some(hasher)) = (entry.sha1, hasher)
            && hasher.finalize().as_slice() != expected.as_slice()
        {
            return Err(PackageFailure::Corrupt.error_with(
                "media file checksum does not match the media map",
                json!({ "zipName": entry.zip_name }),
            ));
        }
        Ok(Some(written))
    }

    /// [`Self::copy_media`] into memory. Never preallocates from the recorded size, which a
    /// hostile package controls.
    pub(crate) fn read_media(&mut self, entry: &PackageMediaEntry) -> Result<Option<Vec<u8>>> {
        let mut buf = Vec::new();
        Ok(self.copy_media(entry, &mut buf)?.map(|_| buf))
    }
}

/// The number of entries in a Latest map, without storing them.
fn count_latest_entries(raw: &[u8]) -> Result<usize> {
    MediaEntryCount::decode(raw)
        .map(|map| map.entries.len())
        .map_err(|err| corrupt("decoding the media map", err))
}

/// The number of entries in a legacy (JSON) map, without storing them.
fn count_legacy_entries(raw: &[u8]) -> Result<usize> {
    struct EntryCount(usize);
    impl<'de> Deserialize<'de> for EntryCount {
        fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
            struct Counter;
            impl<'de> Visitor<'de> for Counter {
                type Value = EntryCount;
                fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                    f.write_str("a map of media files")
                }
                fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<EntryCount, A::Error> {
                    let mut count = 0;
                    while map.next_entry::<IgnoredAny, IgnoredAny>()?.is_some() {
                        count += 1;
                    }
                    Ok(EntryCount(count))
                }
            }
            deserializer.deserialize_map(Counter)
        }
    }
    if is_blank(raw) {
        return Ok(0);
    }
    serde_json::from_slice(raw)
        .map(|EntryCount(count)| count)
        .map_err(|err| corrupt("decoding the media map", err))
}

fn is_blank(raw: &[u8]) -> bool {
    raw.iter().all(u8::is_ascii_whitespace)
}

/// `{"0": "a.jpg", "3": "b.mp3"}`, sorted by index; gaps are allowed. Empty input = no media.
fn parse_legacy_media_map(raw: &[u8]) -> Result<Vec<PackageMediaEntry>> {
    if is_blank(raw) {
        return Ok(Vec::new());
    }
    let map: HashMap<String, String> =
        serde_json::from_slice(raw).map_err(|err| corrupt("decoding the media map", err))?;
    let mut entries = Vec::with_capacity(map.len());
    for (key, name) in map {
        let index: u32 = key
            .parse()
            .map_err(|err| corrupt("media map key is not an index", err))?;
        check_media_name(&name)?;
        entries.push((index, name));
    }
    entries.sort_unstable_by_key(|(index, _)| *index);
    Ok(entries
        .into_iter()
        .map(|(index, name)| PackageMediaEntry {
            name,
            zip_name: index.to_string(),
            size: None,
            sha1: None,
        })
        .collect())
}

fn parse_latest_media_map(raw: &[u8]) -> Result<Vec<PackageMediaEntry>> {
    let decoded =
        MediaEntries::decode(raw).map_err(|err| corrupt("decoding the media map", err))?;
    decoded
        .entries
        .into_iter()
        .enumerate()
        .map(|(index, entry)| {
            check_media_name(&entry.name)?;
            let sha1 = match entry.sha1.len() {
                0 => None,
                _ => Some(<[u8; 20]>::try_from(entry.sha1.as_slice()).map_err(|_| {
                    PackageFailure::Corrupt.error("media map has a malformed SHA-1")
                })?),
            };
            let zip_name = match entry.legacy_zip_filename {
                Some(original) => original.to_string(),
                None => index.to_string(),
            };
            Ok(PackageMediaEntry {
                name: entry.name,
                zip_name,
                size: Some(u64::from(entry.size)),
                sha1,
            })
        })
        .collect()
}

/// A media name must be a single plain file name (no separators, `.`/`..`, or NUL).
fn check_media_name(name: &str) -> Result<()> {
    let safe = !name.is_empty() && name != "." && name != ".." && !name.contains(['/', '\\', '\0']);
    if safe {
        Ok(())
    } else {
        Err(PackageFailure::UnsafeMediaName.error("media map has an unsafe file name"))
    }
}
