//! The sync chunk decoder: arbitrary bytes under each `Content-Encoding` must give `Ok` or a
//! typed error, never a panic, and never inflate past the bound.
#![no_main]

use athena_sync_types::codec::decode_json;
use athena_sync_types::{Chunk, ChunkUpload};
use libfuzzer_sys::fuzz_target;

const MAX: usize = 1 << 20;

fuzz_target!(|data: &[u8]| {
    for encoding in [None, Some("zstd"), Some("identity")] {
        let _ = decode_json::<ChunkUpload>(data, encoding, MAX);
        let _ = decode_json::<Chunk>(data, encoding, MAX);
    }
});
