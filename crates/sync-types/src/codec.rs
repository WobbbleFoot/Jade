//! JSON body encoding with zstd for large bodies (SYNC_PROTOCOL §2).
//!
//! Bodies larger than [`COMPRESSION_THRESHOLD`] bytes of JSON are zstd-compressed and sent with
//! `Content-Encoding: zstd`. Decoding always takes a size limit that applies to the
//! *decompressed* size, so a small compressed body can't expand into gigabytes (zip-bomb guard,
//! SYNC_PROTOCOL §7).

use std::fmt;
use std::io::Read;

use serde::Serialize;
use serde::de::DeserializeOwned;

use crate::error::ErrorKind;

/// JSON bodies longer than this many bytes are compressed ("> 1 KB").
pub const COMPRESSION_THRESHOLD: usize = 1024;

/// zstd level for bodies (zstd's default; fast and good enough for JSON).
pub const ZSTD_LEVEL: i32 = 3;

/// `Content-Encoding` value for compressed bodies.
pub const CONTENT_ENCODING_ZSTD: &str = "zstd";

/// `Content-Type` of JSON bodies.
pub const CONTENT_TYPE_JSON: &str = "application/json";

/// `Content-Type` of full-sync collection uploads and downloads (a zstd-compressed SQLite file).
pub const CONTENT_TYPE_ZSTD: &str = "application/zstd";

/// `Content-Type` of media batches and `.colpkg` exports.
pub const CONTENT_TYPE_ZIP: &str = "application/zip";

/// Default decompressed size limit for JSON bodies: 64 MiB. A 500-row chunk of large notes fits
/// comfortably; anything bigger is a bug or an attack.
pub const DEFAULT_MAX_JSON_BYTES: usize = 64 * 1024 * 1024;

/// An encoded JSON body ready to send.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EncodedBody {
    pub bytes: Vec<u8>,
    /// Whether `bytes` is zstd-compressed.
    pub zstd: bool,
}

impl EncodedBody {
    /// The `Content-Encoding` header to send, if any.
    pub fn content_encoding(&self) -> Option<&'static str> {
        self.zstd.then_some(CONTENT_ENCODING_ZSTD)
    }
}

/// Why a body couldn't be encoded or decoded.
#[derive(Debug)]
pub enum CodecError {
    /// Invalid JSON, or JSON that doesn't match the expected type.
    Json(serde_json::Error),
    /// Corrupt zstd data.
    Zstd(std::io::Error),
    /// The (decompressed) body is larger than the limit.
    TooLarge { limit: usize },
    /// A `Content-Encoding` other than `zstd` or `identity`.
    UnsupportedEncoding(String),
}

impl CodecError {
    /// The protocol error kind to answer with (SYNC_PROTOCOL §2).
    pub fn kind(&self) -> ErrorKind {
        match self {
            CodecError::TooLarge { .. } => ErrorKind::Quota,
            CodecError::Json(_) | CodecError::Zstd(_) | CodecError::UnsupportedEncoding(_) => {
                ErrorKind::Invalid
            }
        }
    }
}

impl fmt::Display for CodecError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            CodecError::Json(err) => write!(f, "invalid JSON body: {err}"),
            CodecError::Zstd(err) => write!(f, "invalid zstd body: {err}"),
            CodecError::TooLarge { limit } => write!(f, "body larger than {limit} bytes"),
            CodecError::UnsupportedEncoding(encoding) => {
                write!(f, "unsupported content encoding {encoding:?}")
            }
        }
    }
}

impl std::error::Error for CodecError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            CodecError::Json(err) => Some(err),
            CodecError::Zstd(err) => Some(err),
            CodecError::TooLarge { .. } | CodecError::UnsupportedEncoding(_) => None,
        }
    }
}

/// Serializes `value` to JSON, compressing it when it is larger than [`COMPRESSION_THRESHOLD`].
pub fn encode_json<T: Serialize + ?Sized>(value: &T) -> Result<EncodedBody, CodecError> {
    let json = serde_json::to_vec(value).map_err(CodecError::Json)?;
    if json.len() > COMPRESSION_THRESHOLD {
        Ok(EncodedBody {
            bytes: compress(&json)?,
            zstd: true,
        })
    } else {
        Ok(EncodedBody {
            bytes: json,
            zstd: false,
        })
    }
}

/// Parses a JSON body sent with the given `Content-Encoding` header value (`None`, `identity` or
/// `zstd`, case-insensitive). `max_len` bounds the decompressed size.
pub fn decode_json<T: DeserializeOwned>(
    bytes: &[u8],
    content_encoding: Option<&str>,
    max_len: usize,
) -> Result<T, CodecError> {
    let compressed = match content_encoding.map(str::trim) {
        None | Some("") => false,
        Some(encoding) if encoding.eq_ignore_ascii_case("identity") => false,
        Some(encoding) if encoding.eq_ignore_ascii_case(CONTENT_ENCODING_ZSTD) => true,
        Some(other) => return Err(CodecError::UnsupportedEncoding(other.to_owned())),
    };
    if compressed {
        let json = decompress_bounded(bytes, max_len)?;
        serde_json::from_slice(&json).map_err(CodecError::Json)
    } else {
        if bytes.len() > max_len {
            return Err(CodecError::TooLarge { limit: max_len });
        }
        serde_json::from_slice(bytes).map_err(CodecError::Json)
    }
}

/// zstd-compresses `bytes` at [`ZSTD_LEVEL`].
pub fn compress(bytes: &[u8]) -> Result<Vec<u8>, CodecError> {
    zstd::stream::encode_all(bytes, ZSTD_LEVEL).map_err(CodecError::Zstd)
}

/// Decompresses zstd data, failing with [`CodecError::TooLarge`] as soon as the output would
/// exceed `max_len` bytes.
pub fn decompress_bounded(bytes: &[u8], max_len: usize) -> Result<Vec<u8>, CodecError> {
    let decoder = zstd::stream::read::Decoder::new(bytes).map_err(CodecError::Zstd)?;
    let cap = u64::try_from(max_len).unwrap_or(u64::MAX).saturating_add(1);
    let mut out = Vec::new();
    decoder
        .take(cap)
        .read_to_end(&mut out)
        .map_err(CodecError::Zstd)?;
    if out.len() > max_len {
        return Err(CodecError::TooLarge { limit: max_len });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Chunk, MetaRequest, NoteRow};

    fn meta() -> MetaRequest {
        MetaRequest {
            client_version: "athena/test".into(),
            scm: 1,
            modified: 2,
            last_sync_usn: 3,
            empty: false,
            pending_changes: true,
            want_counts: false,
        }
    }

    fn big_chunk() -> Chunk {
        let note = NoteRow {
            id: 1,
            guid: "g".into(),
            notetype_id: 2,
            mtime: 3,
            usn: -1,
            tags: vec!["t".into()],
            fields: vec!["some field text that repeats".into(); 4],
        };
        Chunk {
            seq: 0,
            done: true,
            notes: vec![note; 100],
            ..Chunk::default()
        }
    }

    #[test]
    fn small_bodies_stay_plain_json() {
        // SYNC_PROTOCOL §2: only bodies > 1 KB are compressed.
        let body = encode_json(&meta()).unwrap();
        assert!(!body.zstd);
        assert_eq!(body.content_encoding(), None);
        let back: MetaRequest = decode_json(&body.bytes, None, DEFAULT_MAX_JSON_BYTES).unwrap();
        assert_eq!(back, meta());
    }

    #[test]
    fn large_bodies_are_zstd_and_round_trip() {
        let chunk = big_chunk();
        let body = encode_json(&chunk).unwrap();
        assert!(body.zstd);
        assert_eq!(body.content_encoding(), Some("zstd"));
        assert!(body.bytes.len() < serde_json::to_vec(&chunk).unwrap().len());
        let back: Chunk = decode_json(&body.bytes, Some("ZSTD"), DEFAULT_MAX_JSON_BYTES).unwrap();
        assert_eq!(back, chunk);
    }

    #[test]
    fn threshold_is_strictly_greater_than_1024() {
        // A JSON string of n chars serializes to n + 2 bytes (the quotes).
        let at_limit = "x".repeat(COMPRESSION_THRESHOLD - 2);
        assert_eq!(
            serde_json::to_vec(&at_limit).unwrap().len(),
            COMPRESSION_THRESHOLD
        );
        assert!(!encode_json(&at_limit).unwrap().zstd);
        let over = "x".repeat(COMPRESSION_THRESHOLD - 1);
        assert!(encode_json(&over).unwrap().zstd);
    }

    #[test]
    fn identity_encoding_is_plain() {
        let json = serde_json::to_vec(&meta()).unwrap();
        let back: MetaRequest = decode_json(&json, Some("identity"), 1 << 20).unwrap();
        assert_eq!(back, meta());
    }

    #[test]
    fn decompression_bomb_is_rejected() {
        // SYNC_PROTOCOL §7: body limits apply after decompression.
        let zeros = vec![b' '; 8 * 1024 * 1024];
        let bomb = compress(&zeros).unwrap();
        assert!(bomb.len() < 64 * 1024);
        let err = decode_json::<serde_json::Value>(&bomb, Some("zstd"), 1024 * 1024).unwrap_err();
        assert!(matches!(err, CodecError::TooLarge { limit } if limit == 1024 * 1024));
        assert_eq!(err.kind(), ErrorKind::Quota);
    }

    #[test]
    fn plain_body_over_limit_is_rejected() {
        let json = serde_json::to_vec(&meta()).unwrap();
        let err = decode_json::<MetaRequest>(&json, None, json.len() - 1).unwrap_err();
        assert!(matches!(err, CodecError::TooLarge { .. }));
        assert!(decode_json::<MetaRequest>(&json, None, json.len()).is_ok());
    }

    #[test]
    fn decompressed_exactly_at_limit_is_accepted() {
        let data = vec![b'a'; 4096];
        let packed = compress(&data).unwrap();
        assert_eq!(decompress_bounded(&packed, 4096).unwrap(), data);
        assert!(matches!(
            decompress_bounded(&packed, 4095),
            Err(CodecError::TooLarge { limit: 4095 })
        ));
    }

    #[test]
    fn bad_inputs_are_invalid() {
        let err = decode_json::<MetaRequest>(b"{}", Some("gzip"), 1024).unwrap_err();
        assert!(matches!(err, CodecError::UnsupportedEncoding(ref e) if e == "gzip"));
        assert_eq!(err.kind(), ErrorKind::Invalid);

        let err = decode_json::<MetaRequest>(b"not zstd", Some("zstd"), 1024).unwrap_err();
        assert!(matches!(err, CodecError::Zstd(_)));
        assert_eq!(err.kind(), ErrorKind::Invalid);

        let err = decode_json::<MetaRequest>(b"{\"scm\": 1}", None, 1024).unwrap_err();
        assert!(matches!(err, CodecError::Json(_)));
        assert_eq!(err.kind(), ErrorKind::Invalid);
        assert!(err.to_string().starts_with("invalid JSON body"));
    }
}
