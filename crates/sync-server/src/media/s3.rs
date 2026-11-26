//! S3-compatible blob store (`MEDIA_STORE=s3`, P13.05b).
//!
//! Path-style requests (`<endpoint>/<bucket>/<sha1>`) signed with AWS Signature V4, which MinIO,
//! Ceph, R2 and S3 all accept. Reference counts stay in a local `refs.db` next to the data
//! directory (same as [`super::FsStore`]); only the blob bytes live in the bucket.
//!
//! The HTTP client is a minimal std one for `http://` endpoints (the usual MinIO-on-the-compose-
//! network case). `https://` endpoints are refused until a TLS client crate is approved.

use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;

use athena_sync_types::is_valid_sha1_hex;
use rusqlite::{Connection, OptionalExtension};
use sha2::{Digest, Sha256};

use super::MediaStore;
use super::store::StoreError;

const MAX_BLOB_RESPONSE: usize = 64 * 1024 * 1024;

/// S3 connection settings. `Debug` never prints the secret.
#[derive(Clone, PartialEq, Eq)]
pub struct S3Config {
    /// `http://host:port`.
    pub endpoint: String,
    pub bucket: String,
    pub region: String,
    pub access_key: String,
    pub secret_key: String,
}

impl std::fmt::Debug for S3Config {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("S3Config")
            .field("endpoint", &self.endpoint)
            .field("bucket", &self.bucket)
            .field("region", &self.region)
            .field("access_key", &self.access_key)
            .field("secret_key", &"<redacted>")
            .finish()
    }
}

#[derive(Debug)]
pub struct S3Store {
    cfg: S3Config,
    host: String,
    refs: Mutex<Connection>,
}

impl S3Store {
    /// `refs_root` holds `refs.db`.
    pub fn open(cfg: S3Config, refs_root: &Path) -> Result<Self, StoreError> {
        let host = cfg
            .endpoint
            .strip_prefix("http://")
            .map(|h| h.trim_end_matches('/').to_owned())
            .ok_or_else(|| other("S3_ENDPOINT must be http:// (TLS client not available)"))?;
        std::fs::create_dir_all(refs_root)?;
        let refs = Connection::open(refs_root.join("refs.db"))?;
        refs.execute_batch(
            "CREATE TABLE IF NOT EXISTS refs (sha1 TEXT PRIMARY KEY, count INTEGER NOT NULL)",
        )?;
        Ok(Self {
            cfg,
            host,
            refs: Mutex::new(refs),
        })
    }

    fn key(sha1: &str) -> Result<&str, StoreError> {
        if is_valid_sha1_hex(sha1) {
            Ok(sha1)
        } else {
            Err(StoreError::BadKey)
        }
    }

    fn request(&self, method: &str, sha1: &str, body: &[u8]) -> Result<(u16, Vec<u8>), StoreError> {
        let path = format!("/{}/{}", self.cfg.bucket, sha1);
        let (amz_date, _) = amz_now();
        let headers = sign(&self.cfg, &self.host, method, &path, body, &amz_date);
        let mut req = format!("{method} {path} HTTP/1.1\r\n");
        for (k, v) in &headers {
            req.push_str(&format!("{k}: {v}\r\n"));
        }
        req.push_str(&format!(
            "Content-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        ));
        let mut stream = TcpStream::connect(&self.host)?;
        stream.set_read_timeout(Some(Duration::from_secs(60)))?;
        stream.set_write_timeout(Some(Duration::from_secs(60)))?;
        stream.write_all(req.as_bytes())?;
        stream.write_all(body)?;
        let mut raw = Vec::new();
        stream
            .take(MAX_BLOB_RESPONSE as u64 + 64 * 1024)
            .read_to_end(&mut raw)?;
        parse_response(&raw)
    }
}

fn other(msg: &str) -> StoreError {
    StoreError::Io(std::io::Error::other(msg.to_owned()))
}

/// `(status, body)` of an HTTP/1.1 response read to EOF.
fn parse_response(raw: &[u8]) -> Result<(u16, Vec<u8>), StoreError> {
    let split = raw
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .ok_or_else(|| other("malformed S3 response"))?;
    let head = String::from_utf8_lossy(&raw[..split]).to_string();
    let body = &raw[split + 4..];
    let status = head
        .lines()
        .next()
        .and_then(|l| l.split(' ').nth(1))
        .and_then(|s| s.parse::<u16>().ok())
        .ok_or_else(|| other("malformed S3 status line"))?;
    let lower = head.to_ascii_lowercase();
    if lower.contains("transfer-encoding: chunked") {
        return Ok((status, dechunk(body)?));
    }
    let len = lower
        .lines()
        .find_map(|l| l.strip_prefix("content-length:"))
        .and_then(|v| v.trim().parse::<usize>().ok());
    match len {
        Some(n) if n <= body.len() => Ok((status, body[..n].to_vec())),
        Some(_) => Err(other("truncated S3 response")),
        None => Ok((status, body.to_vec())),
    }
}

fn dechunk(mut body: &[u8]) -> Result<Vec<u8>, StoreError> {
    let mut out = Vec::new();
    loop {
        let eol = body
            .windows(2)
            .position(|w| w == b"\r\n")
            .ok_or_else(|| other("bad chunked body"))?;
        let size = usize::from_str_radix(
            String::from_utf8_lossy(&body[..eol])
                .split(';')
                .next()
                .unwrap_or("")
                .trim(),
            16,
        )
        .map_err(|_| other("bad chunk size"))?;
        body = &body[eol + 2..];
        if size == 0 {
            return Ok(out);
        }
        if body.len() < size + 2 {
            return Err(other("truncated chunk"));
        }
        out.extend_from_slice(&body[..size]);
        body = &body[size + 2..];
    }
}

impl MediaStore for S3Store {
    fn put(&self, sha1: &str, data: &[u8]) -> Result<(), StoreError> {
        Self::key(sha1)?;
        // Content-addressed: an existing object is identical, skip the upload.
        if self.get(sha1)?.is_some() {
            return Ok(());
        }
        match self.request("PUT", sha1, data)? {
            (200..=299, _) => Ok(()),
            (s, _) => Err(other(&format!("S3 PUT failed with status {s}"))),
        }
    }

    fn get(&self, sha1: &str) -> Result<Option<Vec<u8>>, StoreError> {
        Self::key(sha1)?;
        match self.request("GET", sha1, &[])? {
            (200, body) => Ok(Some(body)),
            (404, _) => Ok(None),
            (s, _) => Err(other(&format!("S3 GET failed with status {s}"))),
        }
    }

    fn retain(&self, sha1: &str) -> Result<(), StoreError> {
        Self::key(sha1)?;
        let refs = self.refs.lock().map_err(|_| StoreError::Poisoned)?;
        refs.execute(
            "INSERT INTO refs (sha1, count) VALUES (?1, 1)
             ON CONFLICT(sha1) DO UPDATE SET count = count + 1",
            [sha1],
        )?;
        Ok(())
    }

    fn release(&self, sha1: &str) -> Result<(), StoreError> {
        Self::key(sha1)?;
        let refs = self.refs.lock().map_err(|_| StoreError::Poisoned)?;
        refs.execute("UPDATE refs SET count = count - 1 WHERE sha1 = ?1", [sha1])?;
        let left: Option<i64> = refs
            .query_row("SELECT count FROM refs WHERE sha1 = ?1", [sha1], |r| {
                r.get(0)
            })
            .optional()?;
        if left.is_none_or(|n| n <= 0) {
            refs.execute("DELETE FROM refs WHERE sha1 = ?1", [sha1])?;
            match self.request("DELETE", sha1, &[])? {
                (200..=299 | 404, _) => {}
                (s, _) => return Err(other(&format!("S3 DELETE failed with status {s}"))),
            }
        }
        Ok(())
    }
}

// ---- SigV4 ----

fn amz_now() -> (String, String) {
    // Always real time: S3 rejects skewed signatures, even if the app clock is a test clock.
    use crate::clock::Clock;
    let secs = u64::try_from(crate::clock::SystemClock.now_secs()).unwrap_or(0);
    amz_format(secs)
}

/// `("YYYYMMDDTHHMMSSZ", "YYYYMMDD")` for a unix time.
fn amz_format(secs: u64) -> (String, String) {
    let days = i64::try_from(secs / 86_400).unwrap_or(0);
    let rem = secs % 86_400;
    // Civil-from-days (Howard Hinnant).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    let date = format!("{y:04}{m:02}{d:02}");
    let stamp = format!(
        "{date}T{:02}{:02}{:02}Z",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60
    );
    (stamp, date)
}

pub(crate) fn hmac_sha256(key: &[u8], msg: &[u8]) -> [u8; 32] {
    let mut k = [0u8; 64];
    if key.len() > 64 {
        k[..32].copy_from_slice(&Sha256::digest(key));
    } else {
        k[..key.len()].copy_from_slice(key);
    }
    let mut inner = Sha256::new();
    inner.update(k.map(|b| b ^ 0x36));
    inner.update(msg);
    let mut outer = Sha256::new();
    outer.update(k.map(|b| b ^ 0x5c));
    outer.update(inner.finalize());
    outer.finalize().into()
}

pub(crate) fn signing_key(secret: &str, date: &str, region: &str, service: &str) -> [u8; 32] {
    let k = hmac_sha256(format!("AWS4{secret}").as_bytes(), date.as_bytes());
    let k = hmac_sha256(&k, region.as_bytes());
    let k = hmac_sha256(&k, service.as_bytes());
    hmac_sha256(&k, b"aws4_request")
}

/// Request headers (including `Authorization`). The path is already URL-safe (bucket + hex).
fn sign(
    cfg: &S3Config,
    host: &str,
    method: &str,
    path: &str,
    body: &[u8],
    amz_date: &str,
) -> Vec<(String, String)> {
    let date = &amz_date[..8];
    let payload = hex::encode(Sha256::digest(body));
    let canonical = format!(
        "{method}\n{path}\n\nhost:{host}\nx-amz-content-sha256:{payload}\nx-amz-date:{amz_date}\n\nhost;x-amz-content-sha256;x-amz-date\n{payload}"
    );
    let scope = format!("{date}/{}/s3/aws4_request", cfg.region);
    let to_sign = format!(
        "AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}",
        hex::encode(Sha256::digest(canonical.as_bytes()))
    );
    let key = signing_key(&cfg.secret_key, date, &cfg.region, "s3");
    let sig = hex::encode(hmac_sha256(&key, to_sign.as_bytes()));
    vec![
        ("Host".into(), host.to_owned()),
        ("x-amz-content-sha256".into(), payload),
        ("x-amz-date".into(), amz_date.to_owned()),
        (
            "Authorization".into(),
            format!(
                "AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature={sig}",
                cfg.access_key
            ),
        ),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hmac_matches_rfc4231_case_2() {
        let mac = hmac_sha256(b"Jefe", b"what do ya want for nothing?");
        assert_eq!(
            hex::encode(mac),
            "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
        );
    }

    #[test]
    fn signing_key_matches_aws_documentation_example() {
        let k = signing_key(
            "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
            "20150830",
            "us-east-1",
            "iam",
        );
        assert_eq!(
            hex::encode(k),
            "c4afb1cc5771d871763a393e44b703571b55cc28424d1a5e86da6ed3c154a4b9"
        );
    }

    #[test]
    fn amz_dates() {
        assert_eq!(amz_format(0).0, "19700101T000000Z");
        assert_eq!(
            amz_format(1_440_936_000).0,
            "20150830T123600Z".replace("3600", "0000")
        );
        assert_eq!(amz_format(1_709_210_096).1, "20240229");
    }

    #[test]
    fn https_endpoint_is_refused_and_secret_is_redacted() {
        let cfg = S3Config {
            endpoint: "https://s3.example".into(),
            bucket: "b".into(),
            region: "r".into(),
            access_key: "a".into(),
            secret_key: "hunter2".into(),
        };
        assert!(!format!("{cfg:?}").contains("hunter2"));
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target/test-scratch/s3-https");
        assert!(S3Store::open(cfg, &dir).is_err());
    }

    #[test]
    fn parses_chunked_and_sized_responses() {
        let (s, b) = parse_response(b"HTTP/1.1 200 OK\r\nContent-Length: 3\r\n\r\nabcXX").unwrap();
        assert_eq!((s, b.as_slice()), (200, &b"abc"[..]));
        let (s, b) = parse_response(
            b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nab\r\n1\r\nc\r\n0\r\n\r\n",
        )
        .unwrap();
        assert_eq!((s, b.as_slice()), (200, &b"abc"[..]));
        assert!(parse_response(b"HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\nabc").is_err());
    }
}
