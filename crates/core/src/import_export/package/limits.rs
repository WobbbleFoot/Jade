//! Zip-bomb caps (ANALYSIS §20.1; mandatory per the interop brief).
//!
//! Declared sizes in the zip directory are checked up front, but they can lie and Latest
//! packages hide their real size inside zstd streams stored as tiny zip entries. So every read
//! is also *streamed* through a counter: per entry ([`ReadLimits::max_entry_bytes`]) and across
//! the whole reader's lifetime ([`ReadLimits::max_total_bytes`]).

const GIB: u64 = 1024 * 1024 * 1024;
const MIB: u64 = 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct ReadLimits {
    /// Maximum zip entries (media-heavy shared decks reach ~10^5 files).
    pub max_entries: usize,
    /// Maximum sum of uncompressed bytes: declared sizes at open, decoded bytes while reading.
    pub max_total_bytes: u64,
    /// Maximum decoded size of any single entry (the collection or one media file). The collection
    /// is unpacked into the temp folder, so this is the space a package may take there (NAME-CAP):
    /// less for an `.apkg`, a stranger's deck, than for a `.colpkg` ([`Self::colpkg`]).
    pub max_entry_bytes: u64,
    /// Maximum decoded size of `meta` and the media map, which are read into memory.
    pub max_metadata_bytes: u64,
    /// Maximum decoded size of one media file (SEC-IMPORT-HARDEN). Media is read into memory, so
    /// this sits far below [`Self::max_entry_bytes`]; Anki streams media and has no such cap, its
    /// sync cap is 100 MiB (anki-ref `rslib/src/sync/media/mod.rs:27`).
    pub max_media_bytes: u64,
}

impl ReadLimits {
    /// For a `.colpkg`, the user's own backup or collection: a large one must restore.
    pub(crate) fn colpkg() -> Self {
        Self {
            max_entry_bytes: 8 * GIB,
            ..Self::default()
        }
    }
}

/// For an `.apkg`.
impl Default for ReadLimits {
    fn default() -> Self {
        Self {
            max_entries: 1_000_000,
            max_total_bytes: 32 * GIB,
            max_entry_bytes: 4 * GIB,
            max_metadata_bytes: 256 * MIB,
            max_media_bytes: GIB,
        }
    }
}
