//! One store contract, run against every `MediaStore` (P13.05b).
//!
//! - `FsStore`: always.
//! - `S3Store` against an in-process fake S3 (checks the request is SigV4-signed): always.
//! - `S3Store` against a real MinIO: only when `ATHENA_TEST_MINIO_ENDPOINT` (plus
//!   `ATHENA_TEST_MINIO_BUCKET`, `_ACCESS_KEY`, `_SECRET_KEY`) is set; otherwise skipped with a
//!   logged reason.

#![allow(clippy::unwrap_used)]

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use athena_sync_server::Config;
use athena_sync_server::config::MediaStoreConfig;
use athena_sync_server::media::{FsStore, MediaStore, S3Config, S3Store, StoreError};

const A: &str = "a9993e364706816aba3e25717850c26c9cd0d89d"; // sha1("abc")
const B: &str = "da39a3ee5e6b4b0d3255bfef95601890afd80709"; // sha1("")

fn scratch(name: &str) -> PathBuf {
    let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR"))
        .join(format!("media-store-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    dir
}

fn contract(s: &dyn MediaStore) {
    assert_eq!(s.get(A).unwrap(), None);
    s.put(A, b"abc").unwrap();
    s.put(A, b"abc").unwrap(); // idempotent
    s.put(B, b"").unwrap();
    assert_eq!(s.get(A).unwrap().as_deref(), Some(&b"abc"[..]));
    assert_eq!(s.get(B).unwrap().as_deref(), Some(&b""[..]));
    s.retain(A).unwrap();
    s.retain(A).unwrap();
    s.release(A).unwrap();
    assert!(s.get(A).unwrap().is_some(), "still referenced");
    s.release(A).unwrap();
    assert_eq!(s.get(A).unwrap(), None, "last release deletes the blob");
    s.release(A).unwrap(); // releasing an unreferenced blob is harmless
    for bad in ["../etc/passwd", "ABC", "", &"g".repeat(40)] {
        assert!(matches!(s.put(bad, b"x"), Err(StoreError::BadKey)), "{bad}");
        assert!(matches!(s.get(bad), Err(StoreError::BadKey)));
    }
    // Clean up for reuse against a real bucket.
    s.retain(B).unwrap();
    s.release(B).unwrap();
}

#[test]
fn fs_store_meets_the_contract() {
    contract(&FsStore::open(&scratch("fs")).unwrap());
}

/// Minimal path-style S3: PUT/GET/DELETE `/bucket/key`, requires a SigV4 Authorization header.
type Objects = Arc<Mutex<HashMap<String, Vec<u8>>>>;

fn fake_s3() -> (String, Objects) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let objects: Objects = Arc::default();
    let shared = Arc::clone(&objects);
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let mut raw = Vec::new();
            let mut buf = [0u8; 4096];
            let (head_end, len) = loop {
                let n = stream.read(&mut buf).unwrap();
                raw.extend_from_slice(&buf[..n]);
                if let Some(p) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
                    let head = String::from_utf8_lossy(&raw[..p]).to_ascii_lowercase();
                    let len = head
                        .lines()
                        .find_map(|l| l.strip_prefix("content-length:"))
                        .map_or(0, |v| v.trim().parse::<usize>().unwrap());
                    if raw.len() >= p + 4 + len {
                        break (p, len);
                    }
                }
                assert!(n > 0, "client closed early");
            };
            let head = String::from_utf8_lossy(&raw[..head_end]).to_string();
            let body = raw[head_end + 4..head_end + 4 + len].to_vec();
            let mut first = head.lines().next().unwrap().split(' ');
            let (method, path) = (first.next().unwrap(), first.next().unwrap().to_owned());
            let signed = head.lines().any(|l| {
                l.starts_with("Authorization: AWS4-HMAC-SHA256 Credential=AK/")
                    && l.contains("SignedHeaders=host;x-amz-content-sha256;x-amz-date")
            });
            let (status, out) = if !signed || !path.starts_with("/bkt/") {
                (403, Vec::new())
            } else {
                let mut map = shared.lock().unwrap();
                match method {
                    "PUT" => {
                        map.insert(path, body);
                        (200, Vec::new())
                    }
                    "GET" => map
                        .get(&path)
                        .map_or((404, Vec::new()), |b| (200, b.clone())),
                    "DELETE" => {
                        map.remove(&path);
                        (204, Vec::new())
                    }
                    _ => (405, Vec::new()),
                }
            };
            let resp = format!(
                "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                out.len()
            );
            let _ = stream.write_all(resp.as_bytes());
            let _ = stream.write_all(&out);
        }
    });
    (format!("http://{addr}"), objects)
}

#[test]
fn s3_store_meets_the_contract_against_a_fake_s3() {
    let (endpoint, objects) = fake_s3();
    let s = S3Store::open(
        S3Config {
            endpoint,
            bucket: "bkt".into(),
            region: "us-east-1".into(),
            access_key: "AK".into(),
            secret_key: "SK".into(),
        },
        &scratch("s3"),
    )
    .unwrap();
    contract(&s);
    assert!(objects.lock().unwrap().is_empty() || objects.lock().unwrap().len() <= 1);
}

#[test]
fn s3_store_surfaces_auth_failures() {
    let (endpoint, _) = fake_s3();
    let s = S3Store::open(
        S3Config {
            endpoint,
            bucket: "wrong".into(), // fake rejects other buckets with 403
            region: "us-east-1".into(),
            access_key: "AK".into(),
            secret_key: "SK".into(),
        },
        &scratch("s3-403"),
    )
    .unwrap();
    assert!(s.get(A).is_err());
    assert!(s.put(A, b"abc").is_err());
}

#[test]
fn s3_store_meets_the_contract_against_minio() {
    let var = |n: &str| std::env::var(format!("ATHENA_TEST_MINIO_{n}")).ok();
    let Some(endpoint) = var("ENDPOINT") else {
        eprintln!("SKIP: ATHENA_TEST_MINIO_ENDPOINT not set (no MinIO available)");
        return;
    };
    let s = S3Store::open(
        S3Config {
            endpoint,
            bucket: var("BUCKET").unwrap_or_else(|| "athena-test".into()),
            region: "us-east-1".into(),
            access_key: var("ACCESS_KEY").unwrap_or_else(|| "minioadmin".into()),
            secret_key: var("SECRET_KEY").unwrap_or_else(|| "minioadmin".into()),
        },
        &scratch("minio"),
    )
    .unwrap();
    contract(&s);
}

fn lookup(vars: &[(&str, &str)]) -> Result<Config, athena_sync_server::config::ConfigError> {
    let m: HashMap<String, String> = vars
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
    Config::from_lookup(|k| m.get(k).cloned())
}

#[test]
fn media_store_selection_from_env() {
    assert_eq!(lookup(&[]).unwrap().media_store, MediaStoreConfig::Fs);
    assert_eq!(
        lookup(&[("MEDIA_STORE", "fs")]).unwrap().media_store,
        MediaStoreConfig::Fs
    );
    assert_eq!(
        lookup(&[("MEDIA_STORE", "gcs")]).unwrap_err().var,
        "MEDIA_STORE"
    );
    assert_eq!(
        lookup(&[("MEDIA_STORE", "s3")]).unwrap_err().var,
        "S3_ENDPOINT"
    );
    let full = [
        ("MEDIA_STORE", "s3"),
        ("S3_ENDPOINT", "http://minio:9000"),
        ("S3_BUCKET", "athena"),
        ("S3_ACCESS_KEY", "k"),
        ("S3_SECRET_KEY", "s"),
    ];
    let c = lookup(&full).unwrap();
    let MediaStoreConfig::S3(s3) = c.media_store else {
        panic!("expected s3")
    };
    assert_eq!(
        (s3.bucket.as_str(), s3.region.as_str()),
        ("athena", "us-east-1")
    );
    let mut https = full.to_vec();
    https[1] = ("S3_ENDPOINT", "https://s3.example");
    assert_eq!(lookup(&https).unwrap_err().var, "S3_ENDPOINT");
}
