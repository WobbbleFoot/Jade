//! Test-only builders for synthetic packages of every version (ANALYSIS §20.1 layouts).
//!
//! These live here rather than in `athena-testkit` because the testkit crate has no `zip`/`zstd`
//! dependencies yet (see the P08.01 report). Real Anki-exported fixtures arrive with P05.06a.

use std::io::Write;
use std::path::{Path, PathBuf};

use prost::Message;
use sha1::{Digest, Sha1};
use zip::CompressionMethod;
use zip::write::{SimpleFileOptions, ZipWriter};

use super::proto::{MediaEntries, MediaEntry, PackageMetadata};
use crate::import_export::PackageVersion;

/// A temp directory removed on drop.
pub(super) struct TestDir(PathBuf);

impl TestDir {
    pub(super) fn new() -> Self {
        let path =
            std::env::temp_dir().join(format!("athena-p0801-test-{:016x}", rand::random::<u64>()));
        std::fs::create_dir(&path).unwrap();
        Self(path)
    }

    pub(super) fn path(&self) -> &Path {
        &self.0
    }

    pub(super) fn file(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }

    pub(super) fn entries(&self) -> usize {
        std::fs::read_dir(&self.0).unwrap().count()
    }
}

impl Drop for TestDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[derive(Clone, Copy)]
pub(super) enum Method {
    Stored,
    Deflated,
}

/// Writes a zip with the given raw entries, in order.
pub(super) fn write_zip(path: &Path, entries: &[(&str, &[u8], Method)]) {
    let mut zip = ZipWriter::new(std::fs::File::create(path).unwrap());
    for (name, data, method) in entries {
        let method = match method {
            Method::Stored => CompressionMethod::Stored,
            Method::Deflated => CompressionMethod::Deflated,
        };
        let options = SimpleFileOptions::default()
            .compression_method(method)
            .large_file(data.len() > u32::MAX as usize);
        zip.start_file(*name, options).unwrap();
        zip.write_all(data).unwrap();
    }
    zip.finish().unwrap();
}

/// A real SQLite database with one table `marker(v)` holding `marker`, so tests can prove which
/// collection file was extracted.
pub(super) fn sqlite_with_marker(marker: &str) -> Vec<u8> {
    let dir = TestDir::new();
    let path = dir.file("db.sqlite");
    {
        let db = rusqlite::Connection::open(&path).unwrap();
        db.execute_batch("PRAGMA journal_mode = DELETE; CREATE TABLE marker (v TEXT);")
            .unwrap();
        db.execute("INSERT INTO marker (v) VALUES (?1)", [marker])
            .unwrap();
    }
    std::fs::read(&path).unwrap()
}

pub(super) fn read_marker(path: &Path) -> String {
    let db = rusqlite::Connection::open(path).unwrap();
    db.query_row("SELECT v FROM marker", [], |row| row.get(0))
        .unwrap()
}

pub(super) fn zstd(data: &[u8]) -> Vec<u8> {
    zstd::encode_all(data, 0).unwrap()
}

pub(super) fn meta(version: i32) -> Vec<u8> {
    PackageMetadata { version }.encode_to_vec()
}

pub(super) fn sha1(data: &[u8]) -> [u8; 20] {
    Sha1::digest(data).into()
}

/// Builds a package laid out the way Anki writes each version.
pub(super) struct PackageSpec {
    version: PackageVersion,
    /// Write `meta` (modern Anki always does; pre-2.1.50 packages never did).
    with_meta: bool,
    /// Add the dummy `collection.anki2` next to the real collection (modern Anki does).
    with_dummy: bool,
    media: Vec<(String, Vec<u8>)>,
}

impl PackageSpec {
    pub(super) fn new(version: PackageVersion) -> Self {
        Self {
            version,
            with_meta: version == PackageVersion::Latest,
            with_dummy: version != PackageVersion::Legacy1,
            media: Vec::new(),
        }
    }

    pub(super) fn with_meta(mut self, with_meta: bool) -> Self {
        self.with_meta = with_meta;
        self
    }

    pub(super) fn with_dummy(mut self, with_dummy: bool) -> Self {
        self.with_dummy = with_dummy;
        self
    }

    pub(super) fn media(mut self, name: &str, data: &[u8]) -> Self {
        self.media.push((name.to_string(), data.to_vec()));
        self
    }

    /// The marker stored in the real collection.
    pub(super) fn marker(&self) -> String {
        format!("real {:?}", self.version)
    }

    pub(super) fn write(&self, path: &Path) {
        let real = sqlite_with_marker(&self.marker());
        let dummy = sqlite_with_marker("dummy collection.anki2");
        let latest = self.version == PackageVersion::Latest;
        let mut owned: Vec<(String, Vec<u8>, Method)> = Vec::new();
        if self.with_meta {
            owned.push((
                "meta".into(),
                meta(version_number(self.version)),
                Method::Stored,
            ));
        }
        match self.version {
            PackageVersion::Legacy1 => {
                owned.push(("collection.anki2".into(), real, Method::Deflated));
            }
            PackageVersion::Legacy2 => {
                owned.push(("collection.anki21".into(), real, Method::Deflated));
            }
            PackageVersion::Latest => {
                owned.push(("collection.anki21b".into(), zstd(&real), Method::Stored));
            }
        }
        if self.with_dummy && self.version != PackageVersion::Legacy1 {
            owned.push(("collection.anki2".into(), dummy, Method::Deflated));
        }
        let media_map = if latest {
            let entries = MediaEntries {
                entries: self
                    .media
                    .iter()
                    .map(|(name, data)| MediaEntry {
                        name: name.clone(),
                        size: u32::try_from(data.len()).unwrap(),
                        sha1: sha1(data).to_vec(),
                        legacy_zip_filename: None,
                    })
                    .collect(),
            };
            zstd(&entries.encode_to_vec())
        } else {
            let map: serde_json::Map<String, serde_json::Value> = self
                .media
                .iter()
                .enumerate()
                .map(|(index, (name, _))| (index.to_string(), name.clone().into()))
                .collect();
            serde_json::to_vec(&map).unwrap()
        };
        owned.push(("media".into(), media_map, Method::Stored));
        for (index, (_, data)) in self.media.iter().enumerate() {
            let data = if latest { zstd(data) } else { data.clone() };
            owned.push((index.to_string(), data, Method::Stored));
        }
        let entries: Vec<(&str, &[u8], Method)> = owned
            .iter()
            .map(|(name, data, method)| (name.as_str(), data.as_slice(), *method))
            .collect();
        write_zip(path, &entries);
    }
}

pub(super) fn version_number(version: PackageVersion) -> i32 {
    match version {
        PackageVersion::Legacy1 => 1,
        PackageVersion::Legacy2 => 2,
        PackageVersion::Latest => 3,
    }
}
