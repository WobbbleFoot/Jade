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

use jade_sync_types::{PROTOCOL_VERSION, VERSION_HEADER};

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
/// Bodies at least this big are sent with `Expect: 100-continue` (except on Windows, see
/// [`sends_expect`]), so a refusal (401, 413, …) arrives before the body is uploaded
/// (SYNC_PROTOCOL §2).
const EXPECT_CONTINUE_MIN_BYTES: usize = 1024 * 1024;

/// Whether a body of `len` bytes is announced with `Expect: 100-continue`, on both the `http://`
/// and the `https://` path. Never on Windows: waiting for `100 Continue` means a socket read
/// that may time out, and Windows leaves a socket whose receive hit `SO_RCVTIMEO` in an
/// indeterminate state (Microsoft's SOL_SOCKET documentation), yet the body would then be sent
/// on it. ureq 3.4.2 reuses the socket the same way (`tcp.rs:267-284`, `run.rs:441-480`).
fn sends_expect(len: usize) -> bool {
    !cfg!(windows) && len >= EXPECT_CONTINUE_MIN_BYTES
}

/// `417 Expectation Failed`: the server or a proxy refused `Expect`. The request is repeated
/// once without it (RFC 9110 §10.1.1).
const EXPECTATION_FAILED: u16 = 417;
/// How long the `http://` client waits for `100 Continue` before sending the body anyway (a
/// server or proxy that ignores `Expect`). Same as ureq's default for `https://`.
const AWAIT_100: Duration = Duration::from_secs(1);
/// Most interim (1xx) responses accepted before the final one, so a broken or hostile server
/// cannot keep the client reading them forever.
const MAX_INTERIM: usize = 16;

/// Blocking HTTP client: `http://` over `std::net`, `https://` over rustls (verified).
#[derive(Debug, Clone)]
pub struct HttpTransport {
    host: String,
    port: u16,
    prefix: String,
    /// `Some` for `https://`: the TLS agent and the base URL (`https://host[:port]/prefix`).
    tls: Option<(ureq::Agent, String)>,
    /// How long the `http://` client waits for `100 Continue` ([`AWAIT_100`]; tests change it).
    await_100: Duration,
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
            await_100: AWAIT_100,
        })
    }

    /// Tests only: wait `wait` for `100 Continue` over `http://`.
    #[cfg(test)]
    fn with_await_100(mut self, wait: Duration) -> Self {
        self.await_100 = wait;
        self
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
///
/// The connector is ureq's default chain for this build (CONNECT proxy, TCP, rustls; ureq
/// 3.4.2 `unversioned/transport/mod.rs:352-397`, minus its two warn-only links) with
/// [`SeesContinue`] at the end.
fn tls_agent(roots: ureq::tls::RootCerts) -> ureq::Agent {
    use ureq::unversioned::transport::{
        ConnectProxyConnector, Connector, RustlsConnector, TcpConnector,
    };
    let config = ureq::Agent::config_builder()
        .tls_config(ureq::tls::TlsConfig::builder().root_certs(roots).build())
        .http_status_as_error(false)
        .max_redirects(0)
        .timeout_global(Some(IO_TIMEOUT))
        .build();
    let connector =
        ().chain(ConnectProxyConnector::default())
            .chain(TcpConnector::default())
            .chain(RustlsConnector::default())
            .chain(SeesContinue);
    ureq::Agent::with_parts(
        config,
        connector,
        ureq::unversioned::resolver::DefaultResolver::default(),
    )
}

thread_local! {
    /// Whether the `https://` reply on this thread began with `100 Continue` ([`SeesContinue`]).
    static SAW_CONTINUE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// The last link of the `https://` connector chain. ureq consumes a `100 Continue` itself and
/// does not report it, so this link notes it in [`SAW_CONTINUE`] when the input it receives
/// starts with one. A thread-local ties the note to the request: ureq runs a blocking call's
/// connection I/O on the calling thread.
#[derive(Debug)]
struct SeesContinue;

impl<In: ureq::unversioned::transport::Transport> ureq::unversioned::transport::Connector<In>
    for SeesContinue
{
    type Out = Watched<In>;

    fn connect(
        &self,
        _details: &ureq::unversioned::transport::ConnectionDetails,
        chained: Option<In>,
    ) -> std::result::Result<Option<Watched<In>>, ureq::Error> {
        Ok(chained.map(Watched))
    }
}

/// A transport that passes everything through and watches the input for `100 Continue`.
#[derive(Debug)]
struct Watched<T>(T);

impl<T: ureq::unversioned::transport::Transport> ureq::unversioned::transport::Transport
    for Watched<T>
{
    fn buffers(&mut self) -> &mut dyn ureq::unversioned::transport::Buffers {
        self.0.buffers()
    }

    fn transmit_output(
        &mut self,
        amount: usize,
        timeout: ureq::unversioned::transport::NextTimeout,
    ) -> std::result::Result<(), ureq::Error> {
        self.0.transmit_output(amount, timeout)
    }

    fn await_input(
        &mut self,
        timeout: ureq::unversioned::transport::NextTimeout,
    ) -> std::result::Result<bool, ureq::Error> {
        let progress = self.0.await_input(timeout)?;
        if is_continue(self.0.buffers().input()) {
            SAW_CONTINUE.with(|saw| saw.set(true));
        }
        Ok(progress)
    }

    fn is_open(&mut self) -> bool {
        self.0.is_open()
    }

    fn is_tls(&self) -> bool {
        self.0.is_tls()
    }
}

/// Whether `input` starts with a `100` status line (`HTTP/1.x 100 Continue`, or no reason).
fn is_continue(input: &[u8]) -> bool {
    let Some(line) = input.get(..13) else {
        return false;
    };
    line.starts_with(b"HTTP/1.") && &line[8..12] == b" 100" && matches!(line[12], b' ' | b'\r')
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

fn send_tls(
    agent: &ureq::Agent,
    base: &str,
    request: &SyncRequest,
    expect: bool,
) -> Result<Attempt> {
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
    if !expect {
        let http_request = builder
            .body(request.body.as_slice())
            .map_err(|_| AppError::invalid_input("bad sync request"))?;
        let response = agent.run(http_request).map_err(|e| tls_err(&e))?;
        return Ok(Attempt {
            response: tls_response(response)?,
            continued: false,
        });
    }
    // ureq waits for `100 Continue` (up to 1 s), skips the body on a final status it notices,
    // and sends the body after a 100 or once the wait runs out. It reads the body only as it
    // sends it, so a reader that checks [`SAW_CONTINUE`] at its first read tells whether a 100
    // came before the body. A reader has no size, so the length is declared here (ureq keeps
    // a declared Content-Length instead of switching to chunked).
    SAW_CONTINUE.with(|saw| saw.set(false));
    let mut body = Tracked {
        rest: request.body.as_slice(),
        after_continue: None,
    };
    let http_request = builder
        .header("Expect", "100-continue")
        .header("Content-Length", request.body.len().to_string())
        .body(ureq::SendBody::from_reader(&mut body))
        .map_err(|_| AppError::invalid_input("bad sync request"))?;
    let response = agent.run(http_request).map_err(|e| tls_err(&e))?;
    Ok(Attempt {
        response: tls_response(response)?,
        continued: body.after_continue == Some(true),
    })
}

/// A request body that records, at ureq's first read of it, whether `100 Continue` had come.
struct Tracked<'a> {
    rest: &'a [u8],
    /// `None` until the first read; then whether [`SAW_CONTINUE`] was set at that moment.
    after_continue: Option<bool>,
}

impl Read for Tracked<'_> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        if self.after_continue.is_none() {
            self.after_continue = Some(SAW_CONTINUE.with(std::cell::Cell::get));
        }
        self.rest.read(buf)
    }
}

fn tls_response(response: ureq::http::Response<ureq::Body>) -> Result<SyncResponse> {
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
        let expect = sends_expect(request.body.len());
        let attempt = self.send_once(&request, expect)?;
        // A 417 refuses `Expect` unless `100 Continue` came first: it then arrived before the
        // body, or after a body sent only because the wait for a 100 ran out. After a 100 the
        // body went out on the server's word, so a 417 is its answer and resending would upload
        // the body twice (SYNC_PROTOCOL §2). Once only: a 417 to the plain request is the
        // server's answer too.
        if expect && !attempt.continued && attempt.response.status == EXPECTATION_FAILED {
            return Ok(self.send_once(&request, false)?.response);
        }
        Ok(attempt.response)
    }
}

/// The outcome of one attempt: the final response, and whether the server sent `100 Continue`
/// before the body went out (false for a request without `Expect`).
struct Attempt {
    response: SyncResponse,
    continued: bool,
}

impl HttpTransport {
    /// One attempt on a new connection (or ureq's pool), with or without `Expect`.
    fn send_once(&self, request: &SyncRequest, expect: bool) -> Result<Attempt> {
        match &self.tls {
            Some((agent, base)) => send_tls(agent, base, request, expect),
            None => self.send_http(request, expect),
        }
    }

    fn send_http(&self, request: &SyncRequest, expect: bool) -> Result<Attempt> {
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
        if expect {
            head.push_str("Expect: 100-continue\r\n");
        }
        head.push_str("\r\n");
        stream.write_all(head.as_bytes()).map_err(net_err)?;
        stream.flush().map_err(net_err)?;
        let mut reader = BufReader::new(stream.try_clone().map_err(net_err)?);
        let continued = if expect {
            match await_100(&mut reader, &stream, self.await_100)? {
                Awaited::Continue => true,
                Awaited::Silence => false,
                Awaited::Refused(refusal) => {
                    // The server answered from the headers: the body is never sent.
                    return Ok(Attempt {
                        response: read_body(reader, refusal)?,
                        continued: false,
                    });
                }
            }
        } else {
            false
        };
        stream.write_all(&request.body).map_err(net_err)?;
        stream.flush().map_err(net_err)?;
        Ok(Attempt {
            response: read_response(reader)?,
            continued,
        })
    }
}

/// What the server sent after a request head with `Expect: 100-continue`.
enum Awaited {
    /// `100 Continue`: send the body.
    Continue,
    /// Nothing within the wait (a server or proxy that ignores `Expect`): send the body anyway.
    Silence,
    /// A final response head instead: the body is not sent.
    Refused(Head),
}

/// Waits up to `wait` for the server's answer to a request head with `Expect: 100-continue`.
fn await_100(
    reader: &mut BufReader<TcpStream>,
    stream: &TcpStream,
    wait: Duration,
) -> Result<Awaited> {
    for _ in 0..=MAX_INTERIM {
        stream.set_read_timeout(Some(wait)).map_err(net_err)?;
        let eof = reader.fill_buf().map(|buf| buf.is_empty());
        stream.set_read_timeout(Some(IO_TIMEOUT)).map_err(net_err)?;
        match eof {
            // Silence: a server or proxy that ignores `Expect`.
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) =>
            {
                return Ok(Awaited::Silence);
            }
            Err(e) => return Err(net_err(e)),
            Ok(true) => return Err(bad_response()),
            Ok(false) => {}
        }
        let head = read_head(&mut *reader)?;
        match head.status {
            100 => return Ok(Awaited::Continue),
            // Another interim response (103 Early Hints, …): keep waiting.
            status if is_interim(status) => {}
            _ => return Ok(Awaited::Refused(head)),
        }
    }
    Err(bad_response())
}

fn bad_response() -> AppError {
    AppError::io("malformed response from the sync server")
}

/// A 1xx response that a final response follows. 101 (an upgrade we never ask for) is final.
fn is_interim(status: u16) -> bool {
    (100..200).contains(&status) && status != 101
}

/// A parsed response status line and the headers we use.
struct Head {
    status: u16,
    length: Option<usize>,
    chunked: bool,
    content_encoding: Option<String>,
}

/// Parses an HTTP/1.1 response (content-length, chunked, or read-to-close bodies), skipping
/// interim 1xx responses.
pub(crate) fn read_response(mut reader: impl BufRead) -> Result<SyncResponse> {
    for _ in 0..=MAX_INTERIM {
        let head = read_head(&mut reader)?;
        if !is_interim(head.status) {
            return read_body(reader, head);
        }
    }
    Err(bad_response())
}

fn read_head(mut reader: impl BufRead) -> Result<Head> {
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
    Ok(Head {
        status,
        length,
        chunked,
        content_encoding,
    })
}

fn read_body(mut reader: impl BufRead, head: Head) -> Result<SyncResponse> {
    let Head {
        status,
        length,
        chunked,
        content_encoding,
    } = head;
    let mut line = String::new();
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
        let t = HttpTransport::new("http://sync.example/jade/").unwrap();
        assert_eq!(
            (t.host.as_str(), t.port, t.prefix.as_str()),
            ("sync.example", 80, "/jade")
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

    // ---- Expect: 100-continue (SYNC-EXPECT-CONTINUE, SYNC_PROTOCOL §2) ----------------------

    #[test]
    fn interim_responses_are_skipped() {
        let raw = b"HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 103 Early Hints\r\nLink: x\r\n\r\n\
                    HTTP/1.1 201 Created\r\nContent-Length: 2\r\n\r\nhi";
        let r = read_response(&raw[..]).unwrap();
        assert_eq!((r.status, r.body.as_slice()), (201, &b"hi"[..]));
        // A server that never stops sending interim responses is cut off.
        let mut endless = b"HTTP/1.1 100 Continue\r\n\r\n".repeat(MAX_INTERIM + 1);
        endless.extend_from_slice(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n");
        assert!(read_response(&endless[..]).is_err());
    }

    /// What a fake server saw: the request head (lowercased) and the body bytes it received.
    struct Seen {
        head: String,
        body_bytes: usize,
    }

    /// Reads one request head, byte by byte so no body byte is consumed.
    fn read_request_head(stream: &mut TcpStream) -> String {
        let mut head = Vec::new();
        let mut byte = [0u8; 1];
        while !head.ends_with(b"\r\n\r\n") {
            stream.read_exact(&mut byte).unwrap();
            head.push(byte[0]);
        }
        String::from_utf8(head).unwrap().to_ascii_lowercase()
    }

    fn content_length(head: &str) -> usize {
        head.lines()
            .find_map(|l| l.strip_prefix("content-length: "))
            .unwrap()
            .trim()
            .parse()
            .unwrap()
    }

    /// Reads what the client still sends until it closes (or 5 s pass).
    fn drain(stream: &mut TcpStream) -> usize {
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut total = 0;
        let mut buf = [0u8; 65536];
        while let Ok(n) = stream.read(&mut buf) {
            if n == 0 {
                break;
            }
            total += n;
        }
        total
    }

    /// A one-connection `http://` server: `reply` gets the stream after the head was read and
    /// returns the body bytes it read.
    fn fake_server(
        reply: impl FnOnce(&mut TcpStream, &str) -> usize + Send + 'static,
    ) -> (String, std::sync::mpsc::Receiver<Seen>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let head = read_request_head(&mut stream);
            let body_bytes = reply(&mut stream, &head);
            let _ = tx.send(Seen { head, body_bytes });
        });
        (endpoint, rx)
    }

    fn post(len: usize) -> SyncRequest {
        SyncRequest {
            method: "POST",
            path: "/v1/sync/upload".into(),
            body: vec![7u8; len],
            content_type: None,
            content_encoding: None,
            bearer: None,
        }
    }

    const BIG: usize = 2 * 1024 * 1024;

    const EXPECT: &str = "expect: 100-continue";

    /// Off Windows a big body is announced with `Expect` and a refusal from the headers means
    /// the body is never sent. On Windows no `Expect` is sent (SYNC_PROTOCOL §2), so the body
    /// goes out and the refusal is read after it.
    #[test]
    fn a_big_body_refused_from_the_headers_is_never_sent() {
        let (endpoint, seen) = fake_server(|stream, _| {
            stream
                .write_all(b"HTTP/1.1 401 Unauthorized\r\nContent-Length: 2\r\n\r\nno")
                .unwrap();
            drain(stream)
        });
        let r = HttpTransport::new(&endpoint)
            .unwrap()
            .send(post(BIG))
            .unwrap();
        assert_eq!((r.status, r.body.as_slice()), (401, &b"no"[..]));
        let seen = seen.recv().unwrap();
        if cfg!(windows) {
            assert!(!seen.head.contains("expect"), "{}", seen.head);
            assert_eq!(seen.body_bytes, BIG);
        } else {
            assert!(seen.head.contains(EXPECT), "{}", seen.head);
            assert_eq!(seen.body_bytes, 0);
        }
    }

    /// Off Windows the body goes out as soon as `100 Continue` arrives, not after the wait (30 s
    /// here, so the bound below has room on a slow machine). On Windows no `Expect` is sent and
    /// the body goes out at once.
    #[test]
    fn a_big_body_is_sent_after_100_continue() {
        let (endpoint, seen) = fake_server(|stream, head| {
            if head.contains(EXPECT) {
                stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").unwrap();
            }
            let mut body = vec![0u8; content_length(head)];
            stream.read_exact(&mut body).unwrap();
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")
                .unwrap();
            body.len()
        });
        let started = std::time::Instant::now();
        let r = HttpTransport::new(&endpoint)
            .unwrap()
            .with_await_100(Duration::from_secs(30))
            .send(post(BIG))
            .unwrap();
        assert_eq!((r.status, r.body.as_slice()), (200, &b"ok"[..]));
        let took = started.elapsed();
        assert!(
            took < Duration::from_secs(10),
            "waited for nothing: {took:?}"
        );
        let seen = seen.recv().unwrap();
        assert_eq!(seen.head.contains(EXPECT), !cfg!(windows), "{}", seen.head);
        assert_eq!(seen.body_bytes, BIG);
    }

    /// Pins the platform rule (SYNC_PROTOCOL §2): big bodies carry `Expect: 100-continue`
    /// everywhere except Windows, where a socket whose read timed out may not be reused.
    #[test]
    fn big_bodies_send_expect_except_on_windows() {
        let (endpoint, seen) = fake_server(|stream, head| {
            if head.contains(EXPECT) {
                stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").unwrap();
            }
            let mut body = vec![0u8; content_length(head)];
            stream.read_exact(&mut body).unwrap();
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")
                .unwrap();
            body.len()
        });
        let r = HttpTransport::new(&endpoint)
            .unwrap()
            .send(post(EXPECT_CONTINUE_MIN_BYTES))
            .unwrap();
        assert_eq!(r.status, 200);
        let seen = seen.recv().unwrap();
        assert_eq!(
            seen.head.contains("expect"),
            !cfg!(windows),
            "{}",
            seen.head
        );
        assert_eq!(seen.body_bytes, EXPECT_CONTINUE_MIN_BYTES);
    }

    /// A `http://` server for up to `connections` connections, one after the other. `accepted`
    /// counts them as they are accepted; a client gets a reply only after its connection was
    /// accepted, so the count is exact once `send` returns.
    fn fake_server_n(
        connections: usize,
        reply: impl Fn(&mut TcpStream, &str) -> usize + Send + 'static,
    ) -> (String, std::sync::mpsc::Receiver<Seen>, Arc<AtomicUsize>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let (tx, rx) = std::sync::mpsc::channel();
        let accepted = Arc::new(AtomicUsize::new(0));
        let count = accepted.clone();
        std::thread::spawn(move || {
            for _ in 0..connections {
                let Ok((mut stream, _)) = listener.accept() else {
                    return;
                };
                count.fetch_add(1, SeqCst);
                let head = read_request_head(&mut stream);
                let body_bytes = reply(&mut stream, &head);
                let _ = tx.send(Seen { head, body_bytes });
            }
        });
        (endpoint, rx, accepted)
    }

    const REPLY_417: &[u8] =
        b"HTTP/1.1 417 Expectation Failed\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";

    /// A server (or proxy) that refuses `Expect` with 417 and takes the body otherwise.
    fn refuse_expect(stream: &mut TcpStream, head: &str) -> usize {
        if head.contains(EXPECT) {
            stream.write_all(REPLY_417).unwrap();
            return drain(stream);
        }
        let mut body = vec![0u8; content_length(head)];
        stream.read_exact(&mut body).unwrap();
        stream
            .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")
            .unwrap();
        body.len()
    }

    /// RFC 9110 §10.1.1: a client that gets 417 for `Expect` repeats the request without it.
    #[test]
    fn a_417_is_retried_once_without_expect() {
        let (endpoint, seen, accepted) = fake_server_n(3, refuse_expect);
        let r = HttpTransport::new(&endpoint)
            .unwrap()
            .send(post(BIG))
            .unwrap();
        assert_eq!((r.status, r.body.as_slice()), (200, &b"ok"[..]));
        // On Windows no `Expect` is sent, so there is no 417 and no second attempt.
        let attempts = if cfg!(windows) { 1 } else { 2 };
        assert_eq!(accepted.load(SeqCst), attempts);
        let seen: Vec<Seen> = (0..attempts).map(|_| seen.recv().unwrap()).collect();
        if !cfg!(windows) {
            assert!(seen[0].head.contains(EXPECT), "{}", seen[0].head);
            assert_eq!(seen[0].body_bytes, 0);
        }
        let last = &seen[attempts - 1];
        assert!(!last.head.contains("expect"), "{}", last.head);
        assert_eq!(last.body_bytes, BIG);
    }

    /// The resend happens once: a 417 to the request without `Expect` is the answer.
    #[test]
    fn a_second_417_is_returned_not_retried() {
        let (endpoint, _seen, accepted) = fake_server_n(3, |stream, _| {
            stream.write_all(REPLY_417).unwrap();
            drain(stream)
        });
        let r = HttpTransport::new(&endpoint)
            .unwrap()
            .send(post(BIG))
            .unwrap();
        assert_eq!(r.status, 417);
        let attempts = if cfg!(windows) { 1 } else { 2 };
        assert_eq!(accepted.load(SeqCst), attempts);
    }

    /// A server that takes the body (after `100 Continue` when asked for it) and only then
    /// answers 417.
    fn refuse_after_the_body(stream: &mut TcpStream, head: &str) -> usize {
        if head.contains(EXPECT) {
            stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").unwrap();
        }
        let mut body = vec![0u8; content_length(head)];
        stream.read_exact(&mut body).unwrap();
        stream.write_all(REPLY_417).unwrap();
        body.len()
    }

    /// A 417 that comes after the body was sent is the server's answer to the request, not a
    /// refusal of `Expect`: resending would upload the body twice (SYNC_PROTOCOL §2).
    #[test]
    fn a_417_after_the_body_is_returned_not_resent() {
        let (endpoint, seen, accepted) = fake_server_n(2, refuse_after_the_body);
        let r = HttpTransport::new(&endpoint)
            .unwrap()
            .send(post(BIG))
            .unwrap();
        assert_eq!(r.status, 417);
        assert_eq!(accepted.load(SeqCst), 1, "the body was uploaded twice");
        let seen = seen.recv().unwrap();
        assert_eq!(seen.head.contains(EXPECT), !cfg!(windows), "{}", seen.head);
        assert_eq!(seen.body_bytes, BIG);
    }

    /// A 417 for `Expect` without `Connection: close`: the server keeps the connection open.
    const REPLY_417_KEEP_ALIVE: &[u8] =
        b"HTTP/1.1 417 Expectation Failed\r\nContent-Length: 0\r\n\r\n";

    /// `http://` edge: the server refuses `Expect` before it reads any body, but its 417 lands
    /// just after the client's wait ran out and the body went out. No `100 Continue` came, so
    /// the 417 still refuses `Expect` and the request is resent once without it.
    #[test]
    fn a_417_just_after_the_wait_is_resent_without_expect() {
        let wait = Duration::from_millis(200);
        let (endpoint, seen, accepted) = fake_server_n(3, move |stream, head| {
            if head.contains(EXPECT) {
                // Refuse after the client gave up waiting, without reading the body first.
                std::thread::sleep(wait * 3);
                stream.write_all(REPLY_417_KEEP_ALIVE).unwrap();
                return drain(stream);
            }
            let mut body = vec![0u8; content_length(head)];
            stream.read_exact(&mut body).unwrap();
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")
                .unwrap();
            body.len()
        });
        let r = HttpTransport::new(&endpoint)
            .unwrap()
            .with_await_100(wait)
            .send(post(BIG))
            .unwrap();
        assert_eq!((r.status, r.body.as_slice()), (200, &b"ok"[..]));
        // On Windows no `Expect` is sent, so there is no 417 and no second attempt.
        let attempts = if cfg!(windows) { 1 } else { 2 };
        assert_eq!(accepted.load(SeqCst), attempts, "the 417 was not resent");
        let seen: Vec<Seen> = (0..attempts).map(|_| seen.recv().unwrap()).collect();
        let last = &seen[attempts - 1];
        assert!(!last.head.contains("expect"), "{}", last.head);
        assert_eq!(last.body_bytes, BIG);
    }

    #[test]
    fn a_server_that_ignores_expect_still_gets_the_body() {
        let (endpoint, seen) = fake_server(|stream, head| {
            let mut body = vec![0u8; content_length(head)];
            stream.read_exact(&mut body).unwrap();
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")
                .unwrap();
            body.len()
        });
        let r = HttpTransport::new(&endpoint)
            .unwrap()
            .send(post(BIG))
            .unwrap();
        assert_eq!((r.status, r.body.as_slice()), (200, &b"ok"[..]));
        assert_eq!(seen.recv().unwrap().body_bytes, BIG);
    }

    #[test]
    fn small_bodies_are_sent_without_expect() {
        let (endpoint, seen) = fake_server(|stream, head| {
            let mut body = vec![0u8; content_length(head)];
            stream.read_exact(&mut body).unwrap();
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")
                .unwrap();
            body.len()
        });
        let small = EXPECT_CONTINUE_MIN_BYTES - 1;
        let r = HttpTransport::new(&endpoint)
            .unwrap()
            .send(post(small))
            .unwrap();
        assert_eq!(r.status, 200);
        let seen = seen.recv().unwrap();
        assert!(!seen.head.contains("expect"), "{}", seen.head);
        assert_eq!(seen.body_bytes, small);
    }

    // ---- https: a local rustls server; verification must reject untrusted certs -------------

    use std::net::TcpListener;
    use std::sync::Arc;
    use std::sync::atomic::AtomicUsize;
    use std::sync::atomic::Ordering::SeqCst;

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

    /// `https://`: ureq sends `Expect` for a big body and skips the body on a final status.
    #[test]
    fn https_big_body_refused_from_the_headers_is_never_sent() {
        use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let config = rustls::ServerConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_no_client_auth()
            .with_single_cert(
                vec![CertificateDer::from(LEAF)],
                PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(LEAF_KEY)),
            )
            .unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let (mut tcp, _) = listener.accept().unwrap();
            tcp.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut conn = rustls::ServerConnection::new(Arc::new(config)).unwrap();
            let mut tls = rustls::Stream::new(&mut conn, &mut tcp);
            // The head, byte by byte so no body byte is consumed.
            let mut head = Vec::new();
            let mut byte = [0u8; 1];
            while !head.ends_with(b"\r\n\r\n") {
                tls.read_exact(&mut byte).unwrap();
                head.push(byte[0]);
            }
            let head = String::from_utf8(head).unwrap().to_ascii_lowercase();
            // Without `Expect` (Windows) the client sends the body first; read all of it.
            let mut body_bytes = 0;
            if !head.contains(EXPECT) {
                let mut body = vec![0u8; content_length(&head)];
                tls.read_exact(&mut body).unwrap();
                body_bytes = body.len();
            }
            tls.write_all(b"HTTP/1.1 413 Payload Too Large\r\nContent-Length: 3\r\n\r\nbig")
                .unwrap();
            tls.flush().unwrap();
            // Close the way the sync server (hyper) does after refusing an unread body:
            // close_notify and FIN, then keep reading. ureq 3.4.2 only notices a final status
            // sent during its Await100 wait once more bytes (here the close) arrive.
            tls.conn.send_close_notify();
            tls.flush().unwrap();
            tls.sock.shutdown(std::net::Shutdown::Write).unwrap();
            // Count what the client still sends until it closes.
            let mut buf = [0u8; 65536];
            while let Ok(n) = tls.read(&mut buf) {
                if n == 0 {
                    break;
                }
                body_bytes += n;
            }
            let _ = tx.send(Seen { head, body_bytes });
        });
        let transport = HttpTransport::new(&format!("https://localhost:{port}"))
            .unwrap()
            .with_test_roots(&[CA]);
        let r = transport.send(post(BIG)).unwrap();
        drop(transport);
        assert_eq!((r.status, r.body.as_slice()), (413, &b"big"[..]));
        let seen = rx.recv().unwrap();
        if cfg!(windows) {
            // No `Expect` on Windows (SYNC_PROTOCOL §2): the body was sent, then refused.
            assert!(!seen.head.contains("expect"), "{}", seen.head);
            assert_eq!(seen.body_bytes, BIG);
        } else {
            assert!(seen.head.contains(EXPECT), "{}", seen.head);
            assert_eq!(seen.body_bytes, 0);
        }
    }

    /// `https://` (ureq): a 417 gets one resend without `Expect`, as over `http://`.
    #[test]
    fn https_417_is_retried_once_without_expect() {
        use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let config = rustls::ServerConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_no_client_auth()
            .with_single_cert(
                vec![CertificateDer::from(LEAF)],
                PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(LEAF_KEY)),
            )
            .unwrap();
        let config = Arc::new(config);
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let accepted = Arc::new(AtomicUsize::new(0));
        let count = accepted.clone();
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            for _ in 0..3 {
                let Ok((mut tcp, _)) = listener.accept() else {
                    return;
                };
                count.fetch_add(1, SeqCst);
                tcp.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
                let mut conn = rustls::ServerConnection::new(config.clone()).unwrap();
                let mut tls = rustls::Stream::new(&mut conn, &mut tcp);
                let mut head = Vec::new();
                let mut byte = [0u8; 1];
                while !head.ends_with(b"\r\n\r\n") {
                    tls.read_exact(&mut byte).unwrap();
                    head.push(byte[0]);
                }
                let head = String::from_utf8(head).unwrap().to_ascii_lowercase();
                let mut body_bytes = 0;
                if head.contains(EXPECT) {
                    tls.write_all(REPLY_417).unwrap();
                } else {
                    let mut body = vec![0u8; content_length(&head)];
                    tls.read_exact(&mut body).unwrap();
                    body_bytes = body.len();
                    tls.write_all(
                        b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok",
                    )
                    .unwrap();
                }
                tls.flush().unwrap();
                // Close as hyper does (see the test above): ureq notices a final status sent
                // during its Await100 wait only once the close arrives.
                tls.conn.send_close_notify();
                tls.flush().unwrap();
                let _ = tls.sock.shutdown(std::net::Shutdown::Write);
                let mut buf = [0u8; 65536];
                while let Ok(n) = tls.read(&mut buf) {
                    if n == 0 {
                        break;
                    }
                }
                let _ = tx.send(Seen { head, body_bytes });
            }
        });
        let transport = HttpTransport::new(&format!("https://localhost:{port}"))
            .unwrap()
            .with_test_roots(&[CA]);
        let r = transport.send(post(BIG)).unwrap();
        drop(transport);
        assert_eq!((r.status, r.body.as_slice()), (200, &b"ok"[..]));
        // On Windows no `Expect` is sent, so there is no 417 and no second attempt.
        let attempts = if cfg!(windows) { 1 } else { 2 };
        assert_eq!(accepted.load(SeqCst), attempts);
        let seen: Vec<Seen> = (0..attempts).map(|_| rx.recv().unwrap()).collect();
        if !cfg!(windows) {
            assert!(seen[0].head.contains(EXPECT), "{}", seen[0].head);
            assert_eq!(seen[0].body_bytes, 0);
        }
        let last = &seen[attempts - 1];
        assert!(!last.head.contains("expect"), "{}", last.head);
        assert_eq!(last.body_bytes, BIG);
    }

    /// `https://` (ureq): a 417 that comes after the body (sent after `100 Continue`) is
    /// returned, not resent, as over `http://`.
    #[test]
    fn https_417_after_the_body_is_returned_not_resent() {
        use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let config = rustls::ServerConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_no_client_auth()
            .with_single_cert(
                vec![CertificateDer::from(LEAF)],
                PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(LEAF_KEY)),
            )
            .unwrap();
        let config = Arc::new(config);
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let accepted = Arc::new(AtomicUsize::new(0));
        let count = accepted.clone();
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            for _ in 0..2 {
                let Ok((mut tcp, _)) = listener.accept() else {
                    return;
                };
                count.fetch_add(1, SeqCst);
                tcp.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
                let mut conn = rustls::ServerConnection::new(config.clone()).unwrap();
                let mut tls = rustls::Stream::new(&mut conn, &mut tcp);
                let mut head = Vec::new();
                let mut byte = [0u8; 1];
                while !head.ends_with(b"\r\n\r\n") {
                    tls.read_exact(&mut byte).unwrap();
                    head.push(byte[0]);
                }
                let head = String::from_utf8(head).unwrap().to_ascii_lowercase();
                if head.contains(EXPECT) {
                    tls.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").unwrap();
                    tls.flush().unwrap();
                }
                let mut body = vec![0u8; content_length(&head)];
                tls.read_exact(&mut body).unwrap();
                tls.write_all(REPLY_417).unwrap();
                tls.flush().unwrap();
                tls.conn.send_close_notify();
                tls.flush().unwrap();
                let _ = tls.sock.shutdown(std::net::Shutdown::Write);
                let mut buf = [0u8; 65536];
                while let Ok(n) = tls.read(&mut buf) {
                    if n == 0 {
                        break;
                    }
                }
                let _ = tx.send(Seen {
                    head,
                    body_bytes: body.len(),
                });
            }
        });
        let transport = HttpTransport::new(&format!("https://localhost:{port}"))
            .unwrap()
            .with_test_roots(&[CA]);
        let r = transport.send(post(BIG)).unwrap();
        drop(transport);
        assert_eq!(r.status, 417);
        assert_eq!(accepted.load(SeqCst), 1, "the body was uploaded twice");
        let seen = rx.recv().unwrap();
        assert_eq!(seen.head.contains(EXPECT), !cfg!(windows), "{}", seen.head);
        assert_eq!(seen.body_bytes, BIG);
    }

    /// The test CA's leaf certificate as a rustls server config.
    fn leaf_tls_config() -> Arc<rustls::ServerConfig> {
        use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let config = rustls::ServerConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_no_client_auth()
            .with_single_cert(
                vec![CertificateDer::from(LEAF)],
                PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(LEAF_KEY)),
            )
            .unwrap();
        Arc::new(config)
    }

    /// Reads one request head byte by byte (no body byte consumed); `None` once the client
    /// closed or went quiet.
    fn read_head_from(stream: &mut impl Read) -> Option<String> {
        let mut head = Vec::new();
        let mut byte = [0u8; 1];
        while !head.ends_with(b"\r\n\r\n") {
            stream.read_exact(&mut byte).ok()?;
            head.push(byte[0]);
        }
        Some(String::from_utf8(head).unwrap().to_ascii_lowercase())
    }

    /// Reads up to `len` bytes, stopping early when the client closes or goes quiet.
    fn read_up_to(stream: &mut impl Read, len: usize) -> usize {
        let mut total = 0;
        let mut buf = vec![0u8; 65536];
        while total < len {
            let want = buf.len().min(len - total);
            match stream.read(&mut buf[..want]) {
                Ok(0) | Err(_) => break,
                Ok(n) => total += n,
            }
        }
        total
    }

    /// `https://` (ureq): the server keeps the connection open and refuses `Expect` with 417
    /// before it reads any body, but only after ureq's 1 s wait ran out, so ureq has already
    /// started the body. No `100 Continue` came, so the 417 still refuses `Expect`: resent once
    /// without it. The server serves any number of requests per connection, so ureq's pool may
    /// carry the resend on the same one.
    #[test]
    fn https_keep_alive_417_after_the_wait_is_resent_without_expect() {
        let config = leaf_tls_config();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let requests = Arc::new(AtomicUsize::new(0));
        let count = requests.clone();
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            for _ in 0..3 {
                let Ok((mut tcp, _)) = listener.accept() else {
                    return;
                };
                tcp.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
                let mut conn = rustls::ServerConnection::new(config.clone()).unwrap();
                let mut tls = rustls::Stream::new(&mut conn, &mut tcp);
                while let Some(head) = read_head_from(&mut tls) {
                    count.fetch_add(1, SeqCst);
                    if head.contains(EXPECT) {
                        // Twice ureq's 1 s `Await100` wait, without reading the body first.
                        std::thread::sleep(Duration::from_secs(2));
                        tls.write_all(REPLY_417_KEEP_ALIVE).unwrap();
                        tls.flush().unwrap();
                        // The refusal is out; take whatever body the client still sends.
                        let body_bytes = read_up_to(&mut tls, content_length(&head));
                        let _ = tx.send(Seen { head, body_bytes });
                        continue;
                    }
                    let mut body = vec![0u8; content_length(&head)];
                    tls.read_exact(&mut body).unwrap();
                    tls.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")
                        .unwrap();
                    tls.flush().unwrap();
                    let _ = tx.send(Seen {
                        head,
                        body_bytes: body.len(),
                    });
                }
            }
        });
        let transport = HttpTransport::new(&format!("https://localhost:{port}"))
            .unwrap()
            .with_test_roots(&[CA]);
        let r = transport.send(post(BIG)).unwrap();
        drop(transport);
        assert_eq!((r.status, r.body.as_slice()), (200, &b"ok"[..]));
        // On Windows no `Expect` is sent, so there is no 417 and no second attempt.
        let attempts = if cfg!(windows) { 1 } else { 2 };
        assert_eq!(requests.load(SeqCst), attempts, "the 417 was not resent");
        let seen: Vec<Seen> = (0..attempts).map(|_| rx.recv().unwrap()).collect();
        if !cfg!(windows) {
            assert!(seen[0].head.contains(EXPECT), "{}", seen[0].head);
        }
        let last = &seen[attempts - 1];
        assert!(!last.head.contains("expect"), "{}", last.head);
        assert_eq!(last.body_bytes, BIG);
    }

    /// The `https://` watcher's test for a `100` status line at the start of the input.
    #[test]
    fn a_100_status_line_is_recognised() {
        assert!(is_continue(b"HTTP/1.1 100 Continue\r\n\r\n"));
        assert!(is_continue(b"HTTP/1.0 100 \r\n\r\n"));
        assert!(is_continue(b"HTTP/1.1 100\r\n\r\n"));
        assert!(!is_continue(b"HTTP/1.1 1000 Odd\r\n\r\n"));
        assert!(!is_continue(b"HTTP/1.1 417 Expectation Failed\r\n\r\n"));
        assert!(!is_continue(b"HTTP/1.1 103 Early Hints\r\n\r\n"));
        assert!(!is_continue(b"HTTP/1.1 100"));
        assert!(!is_continue(b""));
    }

    #[test]
    fn https_rejects_the_test_ca_leaf_without_the_test_root() {
        let endpoint = tls_server(LEAF, LEAF_KEY, 1);
        assert!(HttpTransport::new(&endpoint).unwrap().send(get()).is_err());
    }
}
