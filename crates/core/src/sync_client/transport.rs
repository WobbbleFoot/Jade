//! The network side of sync, behind [`SyncTransport`] so the engine can be driven by any HTTP
//! stack (the app shell, tests, a fault-injecting wrapper).
//!
//! [`HttpTransport`] speaks `http://` through a small blocking HTTP/1.1 client on `std::net`
//! (LAN / behind a proxy) and `https://` through `ureq` with rustls and the webpki root store.
//! TLS certificate verification is always on; there is no way to turn it off. It never logs:
//! requests carry bearer tokens and card content.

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

/// Blocking HTTP client: `http://` over `std::net`, `https://` over rustls (verified).
#[derive(Debug, Clone)]
pub struct HttpTransport {
    host: String,
    port: u16,
    prefix: String,
    /// `Some` for `https://`: the TLS agent and the base URL (`https://host[:port]/prefix`).
    tls: Option<(ureq::Agent, String)>,
}

impl HttpTransport {
    /// `endpoint` like `http://host:port` or `http://host/prefix`.
    pub fn new(endpoint: &str) -> Result<Self> {
        let (rest, https) = if let Some(rest) = endpoint.strip_prefix("http://") {
            (rest, false)
        } else if let Some(rest) = endpoint.strip_prefix("https://") {
            (rest, true)
        } else {
            return Err(AppError::invalid_input("sync endpoint must be an http URL"));
        };
        let (authority, prefix) = match rest.find('/') {
            Some(i) => (&rest[..i], rest[i..].trim_end_matches('/')),
            None => (rest, ""),
        };
        let (host, port) = match authority.rsplit_once(':') {
            Some((host, port)) => (
                host,
                port.parse()
                    .map_err(|_| AppError::invalid_input("bad port in sync endpoint"))?,
            ),
            None => (authority, if https { 443 } else { 80 }),
        };
        if host.is_empty() {
            return Err(AppError::invalid_input("sync endpoint has no host"));
        }
        let tls = if https {
            Some((
                tls_agent(ureq::tls::RootCerts::WebPki),
                format!("https://{authority}{prefix}"),
            ))
        } else {
            None
        };
        Ok(Self {
            host: host.to_owned(),
            port,
            prefix: prefix.to_owned(),
            tls,
        })
    }

    /// Tests only: trust `roots` (DER certificates) instead of the webpki store. Not available
    /// outside tests, so production code cannot weaken verification.
    #[cfg(test)]
    fn with_test_roots(mut self, roots: &[&[u8]]) -> Self {
        if let Some((agent, _)) = &mut self.tls {
            let certs: Vec<_> = roots
                .iter()
                .map(|der| ureq::tls::Certificate::from_der(der).to_owned())
                .collect();
            *agent = tls_agent(ureq::tls::RootCerts::new_with_certs(&certs));
        }
        self
    }
}

/// An agent that verifies server certificates against `roots`. Redirects are off so a bearer
/// token is never replayed to another host.
fn tls_agent(roots: ureq::tls::RootCerts) -> ureq::Agent {
    ureq::Agent::config_builder()
        .tls_config(ureq::tls::TlsConfig::builder().root_certs(roots).build())
        .http_status_as_error(false)
        .max_redirects(0)
        .timeout_global(Some(IO_TIMEOUT))
        .build()
        .into()
}

fn tls_err(err: &ureq::Error) -> AppError {
    // Never include the URL or request details (tokens); the error kind is enough.
    match err {
        // A failed handshake surfaces as `Rustls`, or as an `InvalidData` io error wrapping it.
        ureq::Error::Tls(_) | ureq::Error::Rustls(_) => tls_failed(),
        ureq::Error::Io(e) if e.kind() == std::io::ErrorKind::InvalidData => tls_failed(),
        ureq::Error::Io(e) => net_err_kind(e.kind()),
        _ => AppError::io("sync connection failed"),
    }
}

fn tls_failed() -> AppError {
    AppError::io("secure connection to the sync server failed (certificate not trusted?)")
}

fn send_tls(agent: &ureq::Agent, base: &str, request: SyncRequest) -> Result<SyncResponse> {
    let mut builder = ureq::http::Request::builder()
        .method(request.method)
        .uri(format!("{base}{}", request.path))
        .header(VERSION_HEADER, PROTOCOL_VERSION.to_string());
    if let Some(ctype) = request.content_type {
        builder = builder.header("Content-Type", ctype);
    }
    if let Some(encoding) = request.content_encoding {
        builder = builder.header("Content-Encoding", encoding);
    }
    if let Some(token) = &request.bearer {
        builder = builder.header("Authorization", format!("Bearer {token}"));
    }
    let http_request = builder
        .body(request.body)
        .map_err(|_| AppError::invalid_input("bad sync request"))?;
    let response = agent.run(http_request).map_err(|e| tls_err(&e))?;
    let status = response.status().as_u16();
    let content_encoding = response
        .headers()
        .get("content-encoding")
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    let body = response
        .into_body()
        .into_with_config()
        .limit(MAX_RESPONSE_BYTES as u64)
        .read_to_vec()
        .map_err(|e| tls_err(&e))?;
    Ok(SyncResponse {
        status,
        content_encoding,
        body,
    })
}

fn net_err(err: std::io::Error) -> AppError {
    net_err_kind(err.kind())
}

fn net_err_kind(kind: std::io::ErrorKind) -> AppError {
    AppError::io(format!("sync connection failed: {kind}"))
}

impl SyncTransport for HttpTransport {
    fn send(&self, request: SyncRequest) -> Result<SyncResponse> {
        if let Some((agent, base)) = &self.tls {
            return send_tls(agent, base, request);
        }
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
        assert!(HttpTransport::new("https://x").is_ok());
        assert_eq!(HttpTransport::new("https://x").unwrap().port, 443);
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

    // ---- https: a local rustls server; verification must reject untrusted certs -------------

    use std::net::TcpListener;
    use std::sync::Arc;

    const CA: &[u8] = include_bytes!("testdata/ca.der");
    const LEAF: &[u8] = include_bytes!("testdata/leaf.der");
    const LEAF_KEY: &[u8] = include_bytes!("testdata/leaf.key.der");
    const SELF: &[u8] = include_bytes!("testdata/self.der");
    const SELF_KEY: &[u8] = include_bytes!("testdata/self.key.der");

    /// Serves one `200 ok` reply per connection with the given cert. Returns the endpoint.
    fn tls_server(cert: &'static [u8], key: &'static [u8], connections: usize) -> String {
        use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let config = rustls::ServerConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_no_client_auth()
            .with_single_cert(
                vec![CertificateDer::from(cert)],
                PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key)),
            )
            .unwrap();
        let config = Arc::new(config);
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for _ in 0..connections {
                let Ok((mut tcp, _)) = listener.accept() else {
                    return;
                };
                let mut conn = rustls::ServerConnection::new(config.clone()).unwrap();
                let mut tls = rustls::Stream::new(&mut conn, &mut tcp);
                let mut buf = [0u8; 4096];
                // A failed handshake (untrusted client) just errors here; ignore it.
                if tls.read(&mut buf).is_ok() {
                    let _ = tls.write_all(
                        b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok",
                    );
                    let _ = tls.flush();
                    conn.send_close_notify();
                    let _ = conn.complete_io(&mut tcp);
                }
            }
        });
        format!("https://localhost:{port}")
    }

    fn get() -> SyncRequest {
        SyncRequest {
            method: "GET",
            path: "/v1/ping".into(),
            body: vec![],
            content_type: None,
            content_encoding: None,
            bearer: Some("secret-token".into()),
        }
    }

    // SYNC_PROTOCOL §7: certificate verification is always on.
    #[test]
    fn https_rejects_a_self_signed_certificate() {
        let endpoint = tls_server(SELF, SELF_KEY, 2);
        // Default roots (webpki): the self-signed cert is not trusted.
        let err = HttpTransport::new(&endpoint)
            .unwrap()
            .send(get())
            .unwrap_err();
        assert!(!err.message.contains("secret-token"), "{err:?}");
        // Even when another CA is trusted, the self-signed leaf still fails.
        let err = HttpTransport::new(&endpoint)
            .unwrap()
            .with_test_roots(&[CA])
            .send(get())
            .unwrap_err();
        assert!(err.message.contains("secure connection"), "{err:?}");
    }

    #[test]
    fn https_accepts_a_certificate_from_a_trusted_test_ca() {
        let endpoint = tls_server(LEAF, LEAF_KEY, 1);
        let transport = HttpTransport::new(&endpoint)
            .unwrap()
            .with_test_roots(&[CA]);
        let response = transport.send(get()).unwrap();
        assert_eq!(
            (response.status, response.body.as_slice()),
            (200, &b"ok"[..])
        );
    }

    #[test]
    fn https_rejects_the_test_ca_leaf_without_the_test_root() {
        let endpoint = tls_server(LEAF, LEAF_KEY, 1);
        assert!(HttpTransport::new(&endpoint).unwrap().send(get()).is_err());
    }
}
