//! Lingering close (WIN-SYNC-ABORT, SYNC_PROTOCOL §3).
//!
//! The server often refuses a request (401, 413, 426, 429, a bad body) before it has read the
//! whole body. hyper then sends the reply and closes; closing a socket that still holds unread
//! input makes the kernel send RST, and a client that is still uploading (always on Windows,
//! on every OS once the body is larger than the socket buffers) loses the reply and sees
//! "connection reset". [`Lingering`] closes the way HTTP/1.1 servers should (RFC 9112 §9.6):
//! send FIN after the full reply, then read and discard what the client still sends until it
//! closes, for at most [`LINGER_TIME`] or [`LINGER_BYTES`].

use std::future::Future;
use std::io;
use std::net::SocketAddr;
use std::pin::Pin;
use std::task::{Context, Poll, ready};
use std::time::Duration;

use axum::serve::Listener;
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::net::{TcpListener, TcpStream};
use tokio::time::Sleep;

/// How long a closing connection keeps reading what the client still sends.
const LINGER_TIME: Duration = Duration::from_secs(5);
/// How much a closing connection reads before it gives up and closes anyway.
const LINGER_BYTES: u64 = 64 * 1024 * 1024;

/// A listener whose connections close lingering (see the module docs).
pub(crate) struct LingerListener(pub(crate) TcpListener);

impl Listener for LingerListener {
    type Io = Lingering;
    type Addr = SocketAddr;

    async fn accept(&mut self) -> (Lingering, SocketAddr) {
        // axum's impl retries and logs accept errors.
        let (stream, addr) = Listener::accept(&mut self.0).await;
        (Lingering::new(stream, LINGER_TIME, LINGER_BYTES), addr)
    }

    fn local_addr(&self) -> io::Result<SocketAddr> {
        self.0.local_addr()
    }
}

/// A TCP stream whose shutdown sends FIN, then drains the peer until EOF, an error, the time
/// limit or the byte limit.
pub(crate) struct Lingering {
    stream: TcpStream,
    max_time: Duration,
    max_bytes: u64,
    /// Set once FIN is sent: the drain deadline and the bytes discarded so far.
    draining: Option<(Pin<Box<Sleep>>, u64)>,
}

impl Lingering {
    fn new(stream: TcpStream, max_time: Duration, max_bytes: u64) -> Self {
        Lingering {
            stream,
            max_time,
            max_bytes,
            draining: None,
        }
    }
}

impl AsyncRead for Lingering {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        Pin::new(&mut self.stream).poll_read(cx, buf)
    }
}

impl AsyncWrite for Lingering {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<io::Result<usize>> {
        Pin::new(&mut self.stream).poll_write(cx, buf)
    }

    fn poll_write_vectored(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        bufs: &[io::IoSlice<'_>],
    ) -> Poll<io::Result<usize>> {
        Pin::new(&mut self.stream).poll_write_vectored(cx, bufs)
    }

    fn is_write_vectored(&self) -> bool {
        self.stream.is_write_vectored()
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.stream).poll_flush(cx)
    }

    fn poll_shutdown(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        let this = self.get_mut();
        if this.draining.is_none() {
            // FIN goes out after everything already written: the reply is complete.
            ready!(Pin::new(&mut this.stream).poll_shutdown(cx))?;
            this.draining = Some((Box::pin(tokio::time::sleep(this.max_time)), 0));
        }
        let Some((deadline, read)) = this.draining.as_mut() else {
            return Poll::Ready(Ok(()));
        };
        let mut scratch = [0u8; 8192];
        loop {
            if deadline.as_mut().poll(cx).is_ready() || *read >= this.max_bytes {
                return Poll::Ready(Ok(()));
            }
            let mut buf = ReadBuf::new(&mut scratch);
            match ready!(Pin::new(&mut this.stream).poll_read(cx, &mut buf)) {
                // EOF, or the client gave up: the reply has been delivered or never will be.
                Ok(()) if buf.filled().is_empty() => return Poll::Ready(Ok(())),
                Err(_) => return Poll::Ready(Ok(())),
                Ok(()) => *read += buf.filled().len() as u64,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use std::time::Instant;

    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    use super::*;

    async fn pair(max_time: Duration, max_bytes: u64) -> (Lingering, TcpStream) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let client = TcpStream::connect(listener.local_addr().unwrap())
            .await
            .unwrap();
        let (server, _) = listener.accept().await.unwrap();
        (Lingering::new(server, max_time, max_bytes), client)
    }

    #[tokio::test]
    async fn a_client_that_never_closes_is_dropped_at_the_deadline() {
        let (mut server, mut client) = pair(Duration::from_millis(200), u64::MAX).await;
        server.write_all(b"reply").await.unwrap();
        let started = Instant::now();
        tokio::time::timeout(Duration::from_secs(10), server.shutdown())
            .await
            .expect("shutdown waited past the deadline")
            .unwrap();
        assert!(started.elapsed() >= Duration::from_millis(200));
        // The client got the whole reply, then a clean FIN.
        let mut got = Vec::new();
        client.read_to_end(&mut got).await.unwrap();
        assert_eq!(got, b"reply");
    }

    #[tokio::test]
    async fn a_client_that_keeps_sending_is_dropped_at_the_byte_cap() {
        let (mut server, mut client) = pair(Duration::from_secs(3600), 64 * 1024).await;
        let sender = tokio::spawn(async move {
            let chunk = vec![0u8; 64 * 1024];
            // Never closes; stops when the server is gone.
            while client.write_all(&chunk).await.is_ok() {}
        });
        tokio::time::timeout(Duration::from_secs(10), server.shutdown())
            .await
            .expect("shutdown ignored the byte cap")
            .unwrap();
        drop(server);
        sender.await.unwrap();
    }
}
