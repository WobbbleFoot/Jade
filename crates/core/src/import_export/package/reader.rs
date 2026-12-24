//! Opening a package, validating it, detecting its version and extracting the collection
//! (ANALYSIS §20.1 RULE).

use std::fs::File;
use std::io::{self, Read, Write};
use std::path::Path;

use prost::Message;
use serde_json::json;
use sha1::{Digest, Sha1};
use zip::ZipArchive;
use zip::result::ZipError;

use super::error::{PackageFailure, corrupt};
use super::limits::ReadLimits;
use super::proto::PackageMetadata;
use super::proto::package_metadata::Version;
use super::tempfile::TempFile;
use crate::error::Result;
use crate::import_export::PackageVersion;

/// The zip entry holding the package's collection for `version` (ANALYSIS §20.1 table).
pub(crate) fn collection_file_name(version: PackageVersion) -> &'static str {
    match version {
        PackageVersion::Legacy1 => "collection.anki2",
        PackageVersion::Legacy2 => "collection.anki21",
        PackageVersion::Latest => "collection.anki21b",
    }
}

const META: &str = "meta";
pub(super) const MEDIA_MAP: &str = "media";
const SQLITE_HEADER: &[u8; 16] = b"SQLite format 3\0";
/// SQLite keeps a table's `CREATE` text as written. This is how every Jade version so far wrote
/// this one (`SCHEMA_11` in `export/mod.rs`); Anki's spreads over several lines
/// (`storage/schema11.sql`, `schema18_downgrade.sql`). It recognises backups that already exist,
/// so it must not change.
const JADE_DUMMY_TABLE: &[u8] =
    b"CREATE TABLE graves (usn integer NOT NULL, oid integer NOT NULL, type integer NOT NULL)";
const COPY_BUFFER: usize = 64 * 1024;

/// A validated, version-detected package. Reading methods take `&mut self` because the zip
/// reader seeks; decoded bytes are counted against [`ReadLimits::max_total_bytes`] for the
/// lifetime of the reader.
pub(crate) struct PackageReader {
    archive: ZipArchive<File>,
    version: PackageVersion,
    limits: ReadLimits,
    decoded_total: u64,
}

impl std::fmt::Debug for PackageReader {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PackageReader")
            .field("version", &self.version)
            .field("entries", &self.archive.len())
            .field("decoded_total", &self.decoded_total)
            .finish_non_exhaustive()
    }
}

impl PackageReader {
    /// Opens an `.apkg` with the default [`ReadLimits`].
    pub(crate) fn open(path: &Path) -> Result<Self> {
        Self::open_with_limits(path, ReadLimits::default())
    }

    /// Opens a `.colpkg` with [`ReadLimits::colpkg`].
    pub(crate) fn open_colpkg(path: &Path) -> Result<Self> {
        Self::open_with_limits(path, ReadLimits::colpkg())
    }

    /// Opens and validates `path`: every entry name is checked for zip-slip, the entry count and
    /// declared sizes are capped, the version is detected and the matching collection file must
    /// exist. Nothing is extracted yet.
    pub(crate) fn open_with_limits(path: &Path, limits: ReadLimits) -> Result<Self> {
        let file = File::open(path)?;
        let mut archive = ZipArchive::new(file).map_err(|err| {
            PackageFailure::NotAPackage.error(format!("not a zip archive: {err}"))
        })?;
        validate_entries(&mut archive, &limits)?;
        let version = detect_version(&mut archive, &limits)?;
        let collection = collection_file_name(version);
        if archive.index_for_name(collection).is_none() {
            return Err(PackageFailure::MissingCollection.error_with(
                format!("package has no {collection}"),
                json!({ "file": collection }),
            ));
        }
        Ok(Self {
            archive,
            version,
            limits,
            decoded_total: 0,
        })
    }

    pub(crate) fn version(&self) -> PackageVersion {
        self.version
    }

    pub(crate) fn limits(&self) -> ReadLimits {
        self.limits
    }

    /// Latest packages zstd-compress the collection, the media map and every media file.
    pub(crate) fn is_zstd(&self) -> bool {
        self.version == PackageVersion::Latest
    }

    /// Extracts the real collection (never the dummy `collection.anki2` when a newer file is
    /// present) into a new temp file in the system temp folder.
    pub(crate) fn extract_collection(&mut self) -> Result<TempFile> {
        self.extract_collection_in(&std::env::temp_dir())
    }

    /// Like [`Self::extract_collection`], into `dir` (e.g. next to the profile, so a later
    /// rename stays on one filesystem). The result is checked to be an SQLite file.
    pub(crate) fn extract_collection_in(&mut self, dir: &Path) -> Result<TempFile> {
        let name = collection_file_name(self.version);
        // 0600 on Unix: the collection holds the user's cards (Anki's `NamedTempFile`).
        let (temp, mut file) = TempFile::create_private_in(dir, ".anki2")?;
        let zstd = self.is_zstd();
        let cap = self.limits.max_entry_bytes;
        let written = self.copy_entry(name, &mut file, zstd, None, cap, None)?;
        file.sync_all()?;
        drop(file);
        let Some(written) = written else {
            return Err(PackageFailure::MissingCollection.error(format!("package has no {name}")));
        };
        if written < SQLITE_HEADER.len() as u64 || !has_sqlite_header(temp.path())? {
            return Err(PackageFailure::Corrupt.error(format!("{name} is not an SQLite database")));
        }
        Ok(temp)
    }

    /// Whether the zip has entry `name`; a media map can list files it doesn't have.
    pub(crate) fn has_entry(&self, name: &str) -> bool {
        self.archive.index_for_name(name).is_some()
    }

    /// Whether Jade wrote this package: its stand-in `collection.anki2` holds Jade's own table
    /// text ([`JADE_DUMMY_TABLE`]). A package Anki made has Anki's there, also when the collection
    /// in it once came from Jade. An unreadable stand-in is not Jade's.
    pub(crate) fn written_by_jade(&mut self) -> bool {
        // Without a newer collection file, `collection.anki2` is the collection itself.
        self.version != PackageVersion::Legacy1
            && matches!(
                self.read_metadata_entry(collection_file_name(PackageVersion::Legacy1), false),
                Ok(Some(db)) if db
                    .windows(JADE_DUMMY_TABLE.len())
                    .any(|part| part == JADE_DUMMY_TABLE)
            )
    }

    /// Reads a small entry (`meta`, media map) fully into memory, zstd-decoding it if asked.
    /// `None` if the entry does not exist.
    pub(super) fn read_metadata_entry(
        &mut self,
        name: &str,
        zstd: bool,
    ) -> Result<Option<Vec<u8>>> {
        read_small_entry(
            &mut self.archive,
            name,
            zstd,
            self.limits.max_metadata_bytes,
        )
    }

    /// Streams entry `name` into `out`, zstd-decoding if `zstd`, under `cap`, the per-entry and
    /// the remaining total caps; feeds `hasher` with the decoded bytes. With a `declared` size,
    /// the copy stops as soon as more comes out (corrupt) instead of decoding the rest.
    /// `None` if absent. On error, `out` may hold partial data and must be discarded.
    pub(super) fn copy_entry(
        &mut self,
        name: &str,
        out: &mut dyn Write,
        zstd: bool,
        hasher: Option<&mut Sha1>,
        cap: u64,
        declared: Option<u64>,
    ) -> Result<Option<u64>> {
        let remaining = self
            .limits
            .max_total_bytes
            .saturating_sub(self.decoded_total);
        let limit = self.limits.max_entry_bytes.min(cap).min(remaining);
        let caps = Caps { limit, declared };
        let mut entry = match self.archive.by_name(name) {
            Ok(entry) => entry,
            Err(ZipError::FileNotFound) => return Ok(None),
            Err(err) => return Err(corrupt(&format!("reading {name}"), err)),
        };
        let written = if zstd {
            let mut decoder = zstd::stream::read::Decoder::new(&mut entry)
                .map_err(|err| corrupt(&format!("decompressing {name}"), err))?;
            copy_capped(&mut decoder, out, caps, hasher, name)?
        } else {
            copy_capped(&mut entry, out, caps, hasher, name)?
        };
        self.decoded_total = self.decoded_total.saturating_add(written);
        Ok(Some(written))
    }
}

/// Zip-slip and declared-size checks over the whole central directory (ANALYSIS §20.1).
fn validate_entries(archive: &mut ZipArchive<File>, limits: &ReadLimits) -> Result<()> {
    if archive.len() > limits.max_entries {
        return Err(PackageFailure::TooManyEntries.error_with(
            format!(
                "package has {} entries (limit {})",
                archive.len(),
                limits.max_entries
            ),
            json!({ "limit": limits.max_entries }),
        ));
    }
    let mut declared: u64 = 0;
    for index in 0..archive.len() {
        let entry = archive
            .by_index_raw(index)
            .map_err(|err| corrupt("reading the zip directory", err))?;
        let safe = match entry.name() {
            Ok(name) => is_safe_entry_name(&name) && entry.enclosed_name().is_some(),
            Err(_) => false,
        };
        if !safe {
            return Err(PackageFailure::UnsafePath.error_with(
                format!("zip entry {index} has an unsafe path"),
                json!({ "index": index }),
            ));
        }
        if entry.size() > limits.max_entry_bytes {
            return Err(too_large(index, limits.max_entry_bytes));
        }
        declared = declared.saturating_add(entry.size());
        if declared > limits.max_total_bytes {
            return Err(too_large(index, limits.max_total_bytes));
        }
    }
    Ok(())
}

fn too_large(index: usize, limit: u64) -> crate::error::AppError {
    PackageFailure::TooLarge.error_with(
        format!("package exceeds the size limit of {limit} bytes at entry {index}"),
        json!({ "limit": limit }),
    )
}

/// Rejects absolute paths (`/x`, `\x`, `C:…`), any `..` component, NUL bytes and colons
/// (drive letters, NTFS streams). Anki packages only contain flat names like `meta` or `12`.
pub(super) fn is_safe_entry_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with(['/', '\\'])
        && !name.contains(['\0', ':'])
        && name.split(['/', '\\']).all(|component| component != "..")
}

/// ANALYSIS §20.1 detection order: `meta` if present (unknown/0 → too new), else
/// `collection.anki21` → Legacy 2, else Legacy 1.
fn detect_version(archive: &mut ZipArchive<File>, limits: &ReadLimits) -> Result<PackageVersion> {
    let Some(bytes) = read_small_entry(archive, META, false, limits.max_metadata_bytes)? else {
        return Ok(if archive.index_for_name("collection.anki21").is_some() {
            PackageVersion::Legacy2
        } else {
            PackageVersion::Legacy1
        });
    };
    let meta =
        PackageMetadata::decode(bytes.as_slice()).map_err(|err| corrupt("decoding meta", err))?;
    match Version::try_from(meta.version) {
        Ok(Version::Legacy1) => Ok(PackageVersion::Legacy1),
        Ok(Version::Legacy2) => Ok(PackageVersion::Legacy2),
        Ok(Version::Latest) => Ok(PackageVersion::Latest),
        Ok(Version::Unknown) | Err(_) => Err(PackageFailure::TooNew.error_with(
            format!(
                "package version {} was made by a newer version",
                meta.version
            ),
            json!({ "version": meta.version }),
        )),
    }
}

fn read_small_entry(
    archive: &mut ZipArchive<File>,
    name: &str,
    zstd: bool,
    limit: u64,
) -> Result<Option<Vec<u8>>> {
    let mut entry = match archive.by_name(name) {
        Ok(entry) => entry,
        Err(ZipError::FileNotFound) => return Ok(None),
        Err(err) => return Err(corrupt(&format!("reading {name}"), err)),
    };
    let mut buf = Vec::new();
    if zstd {
        let mut decoder = zstd::stream::read::Decoder::new(&mut entry)
            .map_err(|err| corrupt(&format!("decompressing {name}"), err))?;
        copy_capped(&mut decoder, &mut buf, Caps::limit(limit), None, name)?;
    } else {
        copy_capped(&mut entry, &mut buf, Caps::limit(limit), None, name)?;
    }
    Ok(Some(buf))
}

/// How much one copy may decode: `limit` (a cap, so more is [`PackageFailure::TooLarge`]) and the
/// size the package `declared` for the entry (more than that is [`PackageFailure::Corrupt`]).
#[derive(Debug, Clone, Copy)]
struct Caps {
    limit: u64,
    declared: Option<u64>,
}

impl Caps {
    fn limit(limit: u64) -> Self {
        Self {
            limit,
            declared: None,
        }
    }
}

/// Copies `src` to `dst`, failing as soon as more bytes come out than `caps` allow: past a
/// declared size below the limit it is corruption, past the limit [`PackageFailure::TooLarge`]
/// (zip/zstd bombs). Nothing past either is written. Read errors are corruption; write errors
/// are I/O.
fn copy_capped(
    src: &mut dyn Read,
    dst: &mut dyn Write,
    caps: Caps,
    mut hasher: Option<&mut Sha1>,
    what: &str,
) -> Result<u64> {
    let Caps { limit, declared } = caps;
    let mut buf = vec![0u8; COPY_BUFFER];
    let mut total: u64 = 0;
    loop {
        let read = match src.read(&mut buf) {
            Ok(0) => break,
            Ok(read) => read,
            Err(err) if err.kind() == io::ErrorKind::Interrupted => continue,
            Err(err) => return Err(corrupt(&format!("reading {what}"), err)),
        };
        total = total.saturating_add(read as u64);
        if declared.is_some_and(|size| size < limit && total > size) {
            return Err(PackageFailure::Corrupt.error(format!(
                "{what} is larger than the size the package records"
            )));
        }
        if total > limit {
            return Err(PackageFailure::TooLarge.error_with(
                format!("{what} decodes to more than {limit} bytes"),
                json!({ "limit": limit }),
            ));
        }
        let chunk = &buf[..read];
        if let Some(hasher) = hasher.as_deref_mut() {
            hasher.update(chunk);
        }
        dst.write_all(chunk)?;
    }
    Ok(total)
}

fn has_sqlite_header(path: &Path) -> Result<bool> {
    let mut header = [0u8; 16];
    File::open(path)?.read_exact(&mut header)?;
    Ok(&header == SQLITE_HEADER)
}
