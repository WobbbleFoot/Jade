//! P15.02: the wire codec and every wire type survive hostile input (gate G3). Seeded, so a
//! failure names its seed. Valid messages are checked to still round-trip first.
#![allow(clippy::unwrap_used)]

use athena_sync_types::codec::{decode_json, decompress_bounded, encode_json};
use athena_sync_types::{Chunk, ChunkUpload, MetaRequest, SmallChanges, StartRequest};

/// Tiny seeded xorshift (this crate has no `rand` dependency).
struct StdRng(u64);

impl StdRng {
    fn seed_from_u64(seed: u64) -> Self {
        Self(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1)
    }
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn random_range(&mut self, r: std::ops::Range<usize>) -> usize {
        r.start + (self.next() as usize) % (r.end - r.start)
    }
    fn byte(&mut self) -> u8 {
        (self.next() >> 24) as u8
    }
}

const MAX: usize = 1 << 20;

fn mutate(rng: &mut StdRng, bytes: &[u8]) -> Vec<u8> {
    let mut out = bytes.to_vec();
    match rng.random_range(0..5) {
        0 if !out.is_empty() => {
            let i = rng.random_range(0..out.len());
            out[i] ^= 1u8 << rng.random_range(0..8);
        }
        1 if !out.is_empty() => out.truncate(rng.random_range(0..out.len())),
        2 => out = (0..rng.random_range(0..256)).map(|_| rng.byte()).collect(),
        3 => out = b"[".repeat(rng.random_range(1..100_000)),
        _ => out.extend((0..rng.random_range(1..32)).map(|_| rng.byte())),
    }
    out
}

fn round_trip<T: serde::Serialize + serde::de::DeserializeOwned + PartialEq + std::fmt::Debug>(
    value: &T,
) -> Vec<u8> {
    let encoded = encode_json(value).unwrap();
    let enc = encoded.content_encoding();
    let back: T = decode_json(&encoded.bytes, enc, MAX).unwrap();
    assert_eq!(&back, value, "valid messages must keep round-tripping");
    encoded.bytes
}

#[test]
fn data_safety_codec_valid_round_trips_and_hostile_input_never_panics() {
    let chunk = ChunkUpload {
        session_id: "s".into(),
        chunk: Chunk::default(),
    };
    let seeds = [
        round_trip(&StartRequest { last_sync_usn: 3 }),
        round_trip(&chunk),
        round_trip(&SmallChanges::default()),
    ];
    // Seeds 0..cases: a reduced run is a prefix of the full 3000.
    let cases = super::heavy::scale(3000, 100);
    for seed in 0..cases as u64 {
        let mut rng = StdRng::seed_from_u64(seed);
        let base = &seeds[rng.random_range(0..seeds.len())];
        let bytes = mutate(&mut rng, base);
        for enc in [None, Some("zstd"), Some("identity"), Some("gzip"), Some("")] {
            let _ = decode_json::<StartRequest>(&bytes, enc, MAX);
            let _ = decode_json::<ChunkUpload>(&bytes, enc, MAX);
            let _ = decode_json::<SmallChanges>(&bytes, enc, MAX);
            let _ = decode_json::<MetaRequest>(&bytes, enc, MAX);
            let _ = decode_json::<serde_json::Value>(&bytes, enc, MAX);
        }
        let _ = decompress_bounded(&bytes, 4096);
    }
}

#[test]
fn data_safety_codec_zstd_bomb_is_bounded() {
    let bomb = athena_sync_types::codec::compress(&vec![0u8; 32 * 1024 * 1024]).unwrap();
    assert!(bomb.len() < 64 * 1024);
    assert!(decompress_bounded(&bomb, 1 << 20).is_err());
    assert!(decode_json::<serde_json::Value>(&bomb, Some("zstd"), 1 << 20).is_err());
}
