//! Where imported add-on data (`other`) lives (A-P08.04, P08.07).
//!
//! Each note type's, deck's and preset's blob is kept opaque in the `config` table under
//! `athena.interop.other.<kind>.<id>`, hex-encoded in a JSON string. Nothing reads it except
//! the exporters, which write it back unchanged. Using config rows keeps the note type, deck and
//! preset models (and their storage) untouched, and the rows ride along with undo, `.colpkg`
//! backups and sync like any other config key. Stale rows of deleted objects are harmless and
//! skipped on export (only existing objects are exported).

use super::foreign::{MAX_OTHER_BYTES, OtherKind};
use crate::collection::Collection;
use crate::error::Result;
use crate::ids::Usn;

/// Prefix of the config keys holding `other` blobs.
pub(crate) const OTHER_KEY_PREFIX: &str = "athena.interop.other.";

fn key(kind: OtherKind, id: i64) -> String {
    let kind = match kind {
        OtherKind::Notetype => "notetype",
        OtherKind::Deck => "deck",
        OtherKind::Preset => "preset",
    };
    format!("{OTHER_KEY_PREFIX}{kind}.{id}")
}

fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn from_hex(text: &str) -> Option<Vec<u8>> {
    if !text.len().is_multiple_of(2) {
        return None;
    }
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(text.get(i..i + 2)?, 16).ok())
        .collect()
}

impl Collection {
    /// Stores (or with `None`/empty, removes) an object's `other` blob. Call inside `transact`.
    /// Blobs over the 64 KiB cap are never stored (the readers drop them first).
    pub(crate) fn set_other_blob(
        &mut self,
        kind: OtherKind,
        id: i64,
        blob: Option<&[u8]>,
    ) -> Result<()> {
        let key = key(kind, id);
        match blob {
            Some(bytes) if !bytes.is_empty() && bytes.len() <= MAX_OTHER_BYTES => {
                let json = serde_json::to_string(&to_hex(bytes))?;
                let mtime = self.now_secs();
                self.storage
                    .set_config_text(&key, &json, Usn::PENDING, mtime)
            }
            _ => self.storage.remove_config_key(&key).map(|_| ()),
        }
    }

    /// An object's stored `other` blob.
    pub(crate) fn other_blob(&self, kind: OtherKind, id: i64) -> Result<Option<Vec<u8>>> {
        Ok(self
            .storage
            .get_config_text(&key(kind, id))?
            .and_then(|json| serde_json::from_str::<String>(&json).ok())
            .and_then(|hex| from_hex(&hex)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hex_round_trips() {
        let bytes: Vec<u8> = (0..=255).collect();
        assert_eq!(from_hex(&to_hex(&bytes)), Some(bytes));
        assert_eq!(from_hex("abc"), None);
        assert_eq!(from_hex("zz"), None);
    }
}
