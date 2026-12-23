//! Hand-written prost messages mirroring Anki's `proto/anki/import_export.proto`
//! (ANALYSIS §20.1 RULE: same field numbers). Reference: `crates/core/proto/anki_interop.proto`.
//!
//! There is no `prost-build` step; keep the tags in sync with the reference file by hand.

/// `anki.import_export.PackageMetadata` — the `meta` zip entry.
#[derive(Clone, PartialEq, prost::Message)]
pub(crate) struct PackageMetadata {
    /// `Version version = 1;`
    #[prost(enumeration = "package_metadata::Version", tag = "1")]
    pub version: i32,
}

pub(crate) mod package_metadata {
    /// `anki.import_export.PackageMetadata.Version`.
    #[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, prost::Enumeration)]
    #[repr(i32)]
    pub(crate) enum Version {
        Unknown = 0,
        Legacy1 = 1,
        Legacy2 = 2,
        Latest = 3,
    }
}

/// `anki.import_export.MediaEntries` — the (zstd-compressed) `media` entry of a Latest package.
#[derive(Clone, PartialEq, prost::Message)]
pub(crate) struct MediaEntries {
    /// `repeated MediaEntry entries = 1;`
    #[prost(message, repeated, tag = "1")]
    pub entries: Vec<MediaEntry>,
}

/// [`MediaEntries`] read only for its length: decoding `()` skips an entry and stores nothing.
#[derive(Clone, PartialEq, prost::Message)]
pub(crate) struct MediaEntryCount {
    #[prost(message, repeated, tag = "1")]
    pub entries: Vec<()>,
}

/// `anki.import_export.MediaEntries.MediaEntry`.
#[derive(Clone, PartialEq, prost::Message)]
pub(crate) struct MediaEntry {
    /// `string name = 1;`
    #[prost(string, tag = "1")]
    pub name: String,
    /// `uint32 size = 2;` — uncompressed size.
    #[prost(uint32, tag = "2")]
    pub size: u32,
    /// `bytes sha1 = 3;` — SHA-1 of the uncompressed file.
    #[prost(bytes = "vec", tag = "3")]
    pub sha1: Vec<u8>,
    /// `optional uint32 legacy_zip_filename = 255;`
    #[prost(uint32, optional, tag = "255")]
    pub legacy_zip_filename: Option<u32>,
}

#[cfg(test)]
mod tests {
    use prost::Message;

    use super::package_metadata::Version;
    use super::*;

    /// Golden bytes produced by Anki 26.09.4's generated Python classes:
    /// `PackageMetadata(version=3).SerializeToString()`.
    #[test]
    fn package_metadata_matches_anki_wire_format() {
        let meta = PackageMetadata {
            version: Version::Latest as i32,
        };
        assert_eq!(meta.encode_to_vec(), [0x08, 0x03]);
        let back = PackageMetadata::decode(&[0x08u8, 0x03][..]).unwrap();
        assert_eq!(back.version(), Version::Latest);
    }

    /// Golden bytes produced by Anki 26.09.4's generated Python classes for
    /// `MediaEntries(entries=[MediaEntry(name='a.jpg', size=3, sha1=bytes(range(20)),
    /// legacy_zip_filename=7), MediaEntry(name='b.mp3', size=0)])`.
    #[test]
    fn media_entries_match_anki_wire_format() {
        let golden = hex(
            "0a220a05612e6a706710031a14000102030405060708090a0b0c0d0e0f10111213f80f07\
             0a070a05622e6d7033",
        );
        let entries = MediaEntries {
            entries: vec![
                MediaEntry {
                    name: "a.jpg".into(),
                    size: 3,
                    sha1: (0u8..20).collect(),
                    legacy_zip_filename: Some(7),
                },
                MediaEntry {
                    name: "b.mp3".into(),
                    size: 0,
                    sha1: vec![],
                    legacy_zip_filename: None,
                },
            ],
        };
        assert_eq!(entries.encode_to_vec(), golden);
        assert_eq!(MediaEntries::decode(golden.as_slice()).unwrap(), entries);
    }

    #[test]
    fn unknown_version_values_survive_decoding_as_raw_ints() {
        let meta = PackageMetadata::decode(&[0x08u8, 0x04][..]).unwrap();
        assert_eq!(meta.version, 4);
        assert!(Version::try_from(meta.version).is_err());
    }

    fn hex(s: &str) -> Vec<u8> {
        let s: String = s.split_whitespace().collect();
        (0..s.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
            .collect()
    }
}
