//! The real binary stops gracefully on SIGTERM (what `docker stop` sends) and on SIGINT: a
//! request already in flight is answered, then the process logs `shutdown complete` and exits 0
//! (SYNC-SIGTERM, SYNC_PROTOCOL §2). Behavioural tests: they spawn `jade-sync-server`, hold a
//! request half-sent, signal the process and finish the request.
//!
//! Sync points, no sleeps: `100 Continue` proves the handler is reading the body (the request is
//! in flight, not queued), and the server's own "shutdown signal received" log line proves the
//! signal was handled before the rest of the body is sent.
#![cfg(unix)]
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::time::{Duration, Instant};

use jade_sync_types::VERSION_HEADER;
use jade_sync_types::endpoints as ep;

use crate::support::wait_until;

const DEADLINE: Duration = Duration::from_secs(30);

/// Kills the child if a test fails half way, so no server outlives the test.
struct Server {
    child: Child,
    lines: Receiver<String>,
    seen: Vec<String>,
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Server {
    fn spawn(name: &str) -> Self {
        let dir = Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("shutdown-{name}"));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let mut child = Command::new(env!("CARGO_BIN_EXE_jade-sync-server"))
            .env_clear()
            .env("BIND_ADDR", "127.0.0.1:0")
            .env("DATA_DIR", dir.join("data"))
            .env(
                "DATABASE_URL",
                format!("sqlite:{}", dir.join("accounts.db").display()),
            )
            .env("RUST_LOG", "info")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .spawn()
            .unwrap();
        let stdout = child.stdout.take().unwrap();
        let (tx, lines) = channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
        Self {
            child,
            lines,
            seen: Vec::new(),
        }
    }

    /// Waits for a log line whose message contains `needle` and returns it parsed.
    fn wait_log(&mut self, needle: &str) -> serde_json::Value {
        let deadline = Instant::now() + DEADLINE;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            match self.lines.recv_timeout(left) {
                Ok(line) => {
                    self.seen.push(line.clone());
                    let Ok(json) = serde_json::from_str::<serde_json::Value>(&line) else {
                        continue;
                    };
                    let message = json["fields"]["message"].as_str().unwrap_or_default();
                    if message.contains(needle) {
                        return json;
                    }
                }
                Err(err) => {
                    // Disconnected: stdout closed, so the process is gone; say how it ended.
                    let exit = match err {
                        RecvTimeoutError::Disconnected => self.child.wait().ok(),
                        RecvTimeoutError::Timeout => None,
                    };
                    panic!(
                        "no log line containing {needle:?} ({err}, exit: {exit:?}); \
                         the server logged:\n{}",
                        self.seen.join("\n")
                    )
                }
            }
        }
    }

    /// The address from the "listening" log line: the real port, not the configured `:0`.
    fn listening_addr(&mut self) -> SocketAddr {
        let line = self.wait_log("jade-sync-server listening");
        let addr: SocketAddr = line["fields"]["bind_addr"]
            .as_str()
            .expect("listening line names the address")
            .parse()
            .unwrap();
        assert_ne!(addr.port(), 0, "the log must name the bound port");
        addr
    }

    fn signal(&self, name: &str) {
        let status = Command::new("kill")
            .arg(format!("-{name}"))
            .arg(self.child.id().to_string())
            .status()
            .unwrap();
        assert!(status.success(), "kill -{name} failed");
    }
}

/// Reads one HTTP/1.1 response head (up to the blank line) and returns it.
fn read_head(stream: &mut TcpStream) -> String {
    let mut head = Vec::new();
    let mut byte = [0u8; 1];
    while !head.ends_with(b"\r\n\r\n") {
        let n = stream.read(&mut byte).unwrap();
        assert_eq!(n, 1, "connection closed mid-head: {head:?}");
        head.push(byte[0]);
    }
    String::from_utf8(head).unwrap()
}

/// `signal` is the name `kill` takes (`TERM`); the server logs it as `SIGTERM`.
fn finishes_in_flight_request_then_exits_cleanly(signal: &str) {
    let mut server = Server::spawn(signal);
    let addr = server.listening_addr();

    // A register call with a malformed email: the body is read in full, then refused with a
    // cheap `400` (no password hashing in this debug binary).
    let body = br#"{"email":"not-an-email","password":"correct horse battery staple"}"#;
    let (first, rest) = body.split_at(body.len() / 2);
    let mut stream = TcpStream::connect(addr).unwrap();
    stream.set_read_timeout(Some(DEADLINE)).unwrap();
    let head = format!(
        "POST {} HTTP/1.1\r\nHost: localhost\r\n{VERSION_HEADER}: 1\r\n\
         Content-Type: application/json\r\nContent-Length: {}\r\n\
         Expect: 100-continue\r\n\r\n",
        ep::AUTH_REGISTER,
        body.len()
    );
    stream.write_all(head.as_bytes()).unwrap();
    // `100 Continue` goes out when the handler starts reading the body: the request is in flight.
    let interim = read_head(&mut stream);
    assert!(interim.starts_with("HTTP/1.1 100"), "{interim}");
    stream.write_all(first).unwrap();

    server.signal(signal);
    let line = server.wait_log("shutdown signal received");
    assert_eq!(line["fields"]["signal"], format!("SIG{signal}"));

    // The in-flight request still gets its real answer.
    stream.write_all(rest).unwrap();
    let reply = read_head(&mut stream);
    assert!(reply.starts_with("HTTP/1.1 400"), "{reply}");
    drop(stream);

    server.wait_log("shutdown complete");
    let mut status = None;
    assert!(
        wait_until(DEADLINE, || {
            status = server.child.try_wait().unwrap();
            status.is_some()
        }),
        "server still running after {signal}"
    );
    let status = status.unwrap();
    assert_eq!(
        status.code(),
        Some(0),
        "exit status after {signal}: {status:?}"
    );
}

#[test]
fn sigterm_finishes_in_flight_request_then_exits_cleanly() {
    finishes_in_flight_request_then_exits_cleanly("TERM");
}

#[test]
fn sigint_finishes_in_flight_request_then_exits_cleanly() {
    finishes_in_flight_request_then_exits_cleanly("INT");
}
