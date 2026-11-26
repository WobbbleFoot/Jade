//! The network side of sync, behind [`SyncTransport`] so the engine can be driven by any HTTP
//! stack (the app shell, tests, a fault-injecting wrapper).
//!
//! [`HttpTransport`] is a small blocking HTTP/1.1 client on `std::net` (one request per
//! connection). It speaks plain `http://` only; `https://` needs a TLS dependency, requested in
//! the P13.06 report. It never logs: requests carry bearer tokens and card content.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::time::Duration;

use athena_sync_types::{PROTOCOL_VERSION, VERSION_HEADER};

use crate::error::{AppError, Result};

/// One HTTP request. `path` includes any query string.
#[derive(Clone, PartialEq, Eq)]
pub struct SyncRequest {
    pub method: &'static str,
    pub path: String,
    pub body: Vec<u8>,
    pub content_type: Option<&'static str>,
    pub content_encoding: Option<&'static str>,
    /// Bearer token (never printed by `Debug`).
    pub bearer: Option<String>,
}

impl std::fmt::Debug for SyncRequest {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SyncRequest")
            .field("method", &self.method)
            .field("path", &self.path)
            .field("body_len", &self.body.len())
            .finish_non_exhaustive()
    }
}

/// One HTTP response.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyncResponse {
    pub status: u16,
    pub content_encoding: Option<String>,
    pub body: Vec<u8>,
}

/// Sends sync requests to the server. Implementations must not log bodies or tokens.
pub trait SyncTransport: Send + Sync {
    fn send(&self, request: SyncRequest) -> Result<SyncResponse>;
}

/// Largest response accepted (a full collection download).
const MAX_RESPONSE_BYTES: usize = 4 * 1024 * 1024 * 1024;
const IO_TIMEOUT: Duration = Duration::from_secs(120);

/// Blocking HTTP/1.1 over `std::net`, `http://` endpoints only.
#[derive(Debug, Clone)]
pub struct HttpTransport {
    host: String,
    port: u16,
    prefix: String,
}

impl HttpTransport {
    /// `endpoint` like `http://host:port` or `http://host/prefix`.
    pub fn new(endpoint: &str) -> Result<Self> {
        let rest = if let Some(rest) = endpoint.strip_prefix("http://") {
            rest
        } else if endpoint.starts_with("https://") {
            return Err(AppError::invalid_input(
                "https sync endpoints are not supported yet",
            ));
        } else {
            return Err(AppError::invalid_input("sync endpoint must be an http URL"));
        };
        let (authority, prefix) = match rest.find('/') {
            Some(i) => (&rest[..i], rest[i..].trim_end_matches('/')),
            None => (rest, ""),
        };
        let (host, port) = match authority.rsplit_once(':') {
            Some((host, port)) if !host.is_empty() => (
                host,
                port.parse()
                    .map_err(|_| AppError::invalid_input("bad port in sync endpoint"))?,
            ),
            _ => (authority, 80),
        };
        if host.is_empty() {
            return Err(AppError::invalid_input("sync endpoint has no host"));
        }
        Ok(Self {
            host: host.to_owned(),
            port,
            prefix: prefix.to_owned(),
        })
    }
}

fn net_err(err: std::io::Error) -> AppError {
    AppError::io(format!("sync connection failed: {}", err.kind()))
}

impl SyncTransport for HttpTransport {
    fn send(&self, request: SyncRequest) -> Result<SyncResponse> {
        let mut stream = TcpStream::connect((self.host.as_str(), self.port)).map_err(net_err)?;
        stream.set_read_timeout(Some(IO_TIMEOUT)).map_err(net_err)?;
        stream
            .set_write_timeout(Some(IO_TIMEOUT))
            .map_err(net_err)?;
        let mut head = format!(
            "{} {}{} HTTP/1.1\r\nHost: {}\r\nConnection: close\r\n{VERSION_HEADER}: {PROTOCOL_VERSION}\r\n\
             Content-Length: {}\r\n",
            request.method,
            self.prefix,
            request.path,
            self.host,
            request.body.len()
        );
        if let Some(ctype) = request.content_type {
            head.push_str(&format!("Content-Type: {ctype}\r\n"));
        }
        if let Some(encoding) = request.content_encoding {
            head.push_str(&format!("Content-Encoding: {encoding}\r\n"));
        }
        if let Some(token) = &request.bearer {
            head.push_str(&format!("Authorization: Bearer {token}\r\n"));
        }
        head.push_str("\r\n");
        stream.write_all(head.as_bytes()).map_err(net_err)?;
        stream.write_all(&request.body).map_err(net_err)?;
        stream.flush().map_err(net_err)?;
        read_response(BufReader::new(stream))
    }
}

fn bad_response() -> AppError {
    AppError::io("malformed response from the sync server")
}

/// Parses an HTTP/1.1 response (content-length, chunked, or read-to-close bodies).
pub(crate) fn read_response(mut reader: impl BufRead) -> Result<SyncResponse> {
    let mut line = String::new();
    reader.read_line(&mut line).map_err(net_err)?;
    let status: u16 = line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .ok_or_else(bad_response)?;
    let mut length = None;
    let mut chunked = false;
    let mut content_encoding = None;
    loop {
        line.clear();
        if reader.read_line(&mut line).map_err(net_err)? == 0 {
            return Err(bad_response());
        }
        let header = line.trim_end();
        if header.is_empty() {
            break;
        }
        let Some((name, value)) = header.split_once(':') else {
            return Err(bad_response());
        };
        let value = value.trim();
        if name.eq_ignore_ascii_case("content-length") {
            length = Some(value.parse::<usize>().map_err(|_| bad_response())?);
        } else if name.eq_ignore_ascii_case("transfer-encoding") {
            chunked = value.to_ascii_lowercase().contains("chunked");
        } else if name.eq_ignore_ascii_case("content-encoding") {
            content_encoding = Some(value.to_owned());
        }
    }
    let mut body = Vec::new();
    if chunked {
        loop {
            line.clear();
            reader.read_line(&mut line).map_err(net_err)?;
            let size_hex = line.trim().split(';').next().unwrap_or("");
            let size = usize::from_str_radix(size_hex, 16).map_err(|_| bad_response())?;
            if size == 0 {
                break;
            }
            if body.len().saturating_add(size) > MAX_RESPONSE_BYTES {
                return Err(bad_response());
            }
            let start = body.len();
            body.resize(start + size, 0);
            reader.read_exact(&mut body[start..]).map_err(net_err)?;
            line.clear();
            reader.read_line(&mut line).map_err(net_err)?;
        }
    } else if let Some(length) = length {
        if length > MAX_RESPONSE_BYTES {
            return Err(bad_response());
        }
        body.resize(length, 0);
        reader.read_exact(&mut body).map_err(net_err)?;
    } else {
        reader
            .take(MAX_RESPONSE_BYTES as u64)
            .read_to_end(&mut body)
            .map_err(net_err)?;
    }
    Ok(SyncResponse {
        status,
        content_encoding,
        body,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn endpoint_parsing() {
        let t = HttpTransport::new("http://127.0.0.1:8080/").unwrap();
        assert_eq!(
            (t.host.as_str(), t.port, t.prefix.as_str()),
            ("127.0.0.1", 8080, "")
        );
        let t = HttpTransport::new("http://sync.example/athena/").unwrap();
        assert_eq!(
            (t.host.as_str(), t.port, t.prefix.as_str()),
            ("sync.example", 80, "/athena")
        );
        assert!(HttpTransport::new("https://x").is_err());
        assert!(HttpTransport::new("ftp://x").is_err());
        assert!(HttpTransport::new("http://:9").is_err());
    }

    #[test]
    fn parses_length_and_chunked_bodies() {
        let raw = b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nContent-Encoding: zstd\r\n\r\nhi";
        let r = read_response(&raw[..]).unwrap();
        assert_eq!((r.status, r.body.as_slice()), (200, &b"hi"[..]));
        assert_eq!(r.content_encoding.as_deref(), Some("zstd"));
        let raw = b"HTTP/1.1 409 Conflict\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n2\r\nde\r\n0\r\n\r\n";
        let r = read_response(&raw[..]).unwrap();
        assert_eq!((r.status, r.body.as_slice()), (409, &b"abcde"[..]));
        let raw = b"HTTP/1.1 200 OK\r\n\r\nrest";
        assert_eq!(read_response(&raw[..]).unwrap().body, b"rest");
        assert!(read_response(&b"garbage"[..]).is_err());
    }

    #[test]
    fn debug_hides_the_token() {
        let req = SyncRequest {
            method: "GET",
            path: "/x".into(),
            body: vec![],
            content_type: None,
            content_encoding: None,
            bearer: Some("secret-token".into()),
        };
        assert!(!format!("{req:?}").contains("secret-token"));
    }
}
