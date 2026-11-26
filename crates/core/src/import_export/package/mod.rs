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

// Later steps import the other types through these modules (e.g. `package::media::PackageMediaEntry`).
pub(crate) mod error;
pub(crate) mod limits;
pub(crate) mod media;
pub(crate) mod proto;
pub(crate) mod reader;
pub(crate) mod tempfile;

#[cfg(test)]
pub(crate) mod test_writer;
#[cfg(test)]
mod tests;

pub(crate) use reader::PackageReader;
