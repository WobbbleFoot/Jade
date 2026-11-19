//! `.apkg`/`.colpkg` package reading (P08.01, ANALYSIS §20.1 RULE).
//!
//! [`PackageReader`] opens a zip safely (no absolute or `..` entry names, capped entry count and
//! uncompressed size), detects the [`PackageVersion`](super::PackageVersion) from `meta` (or the
//! collection file name for pre-2.1.50 packages), extracts the real collection to a temp file
//! (zstd-decoded for Latest, never the dummy `collection.anki2`), and decodes the media map
//! (legacy JSON or Latest protobuf). Media files are decoded lazily, one at a time.
//!
//! Everything here is crate-private; P08.02 (collection reading), P08.03 (merge) and P08.05
//! (`.colpkg`) build on it.

// The reader's extraction and media APIs are consumed by P08.02/P08.03/P08.05; until those land,
// only version detection is reachable from non-test code.
#![allow(dead_code)]

mod error;
mod limits;
mod media;
pub(crate) mod proto;
mod reader;
mod tempfile;

#[cfg(test)]
mod test_writer;
#[cfg(test)]
mod tests;

pub(crate) use error::PackageFailure;
pub(crate) use limits::ReadLimits;
pub(crate) use media::PackageMediaEntry;
pub(crate) use reader::{PackageReader, collection_file_name};
pub(crate) use tempfile::TempFile;
