//! Lingering close (WIN-SYNC-ABORT, SYNC-EXPECT-CONTINUE, SYNC_PROTOCOL §2).
//!
//! The server often refuses a request (401, 413, 426, 429, a bad body) before it has read the
//! whole body. hyper then sends the reply and closes; closing a socket that still holds unread
//! input makes the kernel send RST, and a client that is still uploading (always on Windows,
//! on every OS once the body is larger than the socket buffers) loses the reply and sees
//! "connection reset". [`Lingering`] closes the way HTTP/1.1 servers should (RFC 9112 §9.6):
//! send FIN after the full reply, then read and discard what the client still sends until it
//! closes.
//!
//! The drain runs in progress windows ([`LingerLimits`]): a window that discards at least
//! `min_progress` bytes earns another one, so a slow uplink that is still sending keeps its
//! reply, while an idle or trickling client is dropped after one window. A drain never lasts
//! longer than `total` nor reads more than `bytes`. Bodies beyond those limits are covered by
//! the client's `Expect: 100-continue` (the server refuses before the body is sent).

use std::io;
use std::net::SocketAddr;
use std::pin::Pin;
use std::task::{Context, Poll, ready};
use std::time::Duration;

use axum::serve::Listener;
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::net::{TcpListener, TcpStream};
use tokio::time::{Instant, Sleep};

/// How a closing connection drains the client.
#[derive(Debug, Clone, Copy)]
pub(crate) struct LingerLimits {
    /// Length of one progress window.
    pub window: Duration,
    /// Bytes a window must discard to earn another window.
    pub min_progress: u64,
    /// Longest drain, whatever the progress. Graceful shutdown waits at most this long for a
    /// lingering connection.
    pub total: Duration,
    /// Most bytes discarded before the connection is closed anyway.
    pub bytes: u64,
}

/// The production limits (SYNC_PROTOCOL §2).
pub(crate) const LINGER: LingerLimits = LingerLimits {
    window: Duration::from_secs(5),
    min_progress: 16 * 1024,
    total: Duration::from_secs(30),
    bytes: 64 * 1024 * 1024,
};

/// A listener whose connections close lingering (see the module docs).
pub(crate) struct LingerListener(pub(crate) TcpListener);

impl Listener for LingerListener {
    type Io = Lingering;
    type Addr = SocketAddr;

    async fn accept(&mut self) -> (Lingering, SocketAddr) {
        // axum's impl retries and logs accept errors.
        let (stream, addr) = Listener::accept(&mut self.0).await;
        (Lingering::new(stream, LINGER), addr)
    }

    fn local_addr(&self) -> io::Result<SocketAddr> {
        self.0.local_addr()
    }
}

/// The state of a drain that has started (FIN sent).
struct Drain {
    /// End of the current window.
    timer: Pin<Box<Sleep>>,
    /// The drain ends here whatever the progress.
    cap_end: Instant,
    window_bytes: u64,
    total_bytes: u64,
}

/// A TCP stream whose shutdown sends FIN, then drains the peer until EOF, an error, a window
/// without progress, the total time or the byte limit.
pub(crate) struct Lingering {
    stream: TcpStream,
    limits: LingerLimits,
    draining: Option<Drain>,
}

impl Lingering {
    pub(crate) fn new(stream: TcpStream, limits: LingerLimits) -> Self {
        Lingering {
            stream,
            limits,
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
        let limits = this.limits;
        if this.draining.is_none() {
            // FIN goes out after everything already written: the reply is complete.
            ready!(Pin::new(&mut this.stream).poll_shutdown(cx))?;
            let now = Instant::now();
            let cap_end = now + limits.total;
            this.draining = Some(Drain {
                timer: Box::pin(tokio::time::sleep_until(cap_end.min(now + limits.window))),
                cap_end,
                window_bytes: 0,
                total_bytes: 0,
            });
        }
        let Some(drain) = this.draining.as_mut() else {
            return Poll::Ready(Ok(()));
        };
        let mut scratch = [0u8; 8192];
        loop {
            if drain.total_bytes >= limits.bytes {
                return Poll::Ready(Ok(()));
            }
            if drain.timer.as_mut().poll(cx).is_ready() {
                let now = Instant::now();
                // A window without enough progress: the client is idle or trickling.
                if drain.window_bytes < limits.min_progress || now >= drain.cap_end {
                    return Poll::Ready(Ok(()));
                }
                drain.window_bytes = 0;
                drain
                    .timer
                    .as_mut()
                    .reset(drain.cap_end.min(now + limits.window));
                // Loop: polling the reset timer registers its wake-up.
                continue;
            }
            let mut buf = ReadBuf::new(&mut scratch);
            match ready!(Pin::new(&mut this.stream).poll_read(cx, &mut buf)) {
                // EOF, or the client gave up: the reply has been delivered or never will be.
                Ok(()) if buf.filled().is_empty() => return Poll::Ready(Ok(())),
                Err(_) => return Poll::Ready(Ok(())),
                Ok(()) => {
                    let n = buf.filled().len() as u64;
                    drain.window_bytes += n;
                    drain.total_bytes += n;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use std::time::Instant as StdInstant;

    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    use super::*;

    fn limits(window_ms: u64, min_progress: u64, total_ms: u64, bytes: u64) -> LingerLimits {
        LingerLimits {
            window: Duration::from_millis(window_ms),
            min_progress,
            total: Duration::from_millis(total_ms),
            bytes,
        }
    }

    async fn pair(limits: LingerLimits) -> (Lingering, TcpStream) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let client = TcpStream::connect(listener.local_addr().unwrap())
            .await
            .unwrap();
        let (server, _) = listener.accept().await.unwrap();
        (Lingering::new(server, limits), client)
    }

    /// Sends `chunk` bytes every `every` for `duration`, then closes. Returns whether every
    /// write succeeded.
    fn send_slowly(
        mut client: TcpStream,
        chunk: usize,
        every: Duration,
        duration: Duration,
    ) -> tokio::task::JoinHandle<bool> {
        tokio::spawn(async move {
            let started = StdInstant::now();
            let data = vec![0u8; chunk];
            while started.elapsed() < duration {
                if client.write_all(&data).await.is_err() {
                    return false;
                }
                tokio::time::sleep(every).await;
            }
            true
        })
    }

    async fn timed_shutdown(server: &mut Lingering) -> Duration {
        let started = StdInstant::now();
        tokio::time::timeout(Duration::from_secs(20), server.shutdown())
            .await
            .expect("shutdown never finished")
            .unwrap();
        started.elapsed()
    }

    #[tokio::test]
    async fn a_client_that_never_closes_is_dropped_after_one_idle_window() {
        let (mut server, mut client) = pair(limits(200, 1024, 10_000, u64::MAX)).await;
        server.write_all(b"reply").await.unwrap();
        let took = timed_shutdown(&mut server).await;
        assert!(took >= Duration::from_millis(200), "{took:?}");
        // One 200 ms window, with room for a slow machine; a drain that ran even 10 windows
        // would fail.
        assert!(took < Duration::from_secs(2), "idle client kept: {took:?}");
        // The client got the whole reply, then a clean FIN.
        let mut got = Vec::new();
        client.read_to_end(&mut got).await.unwrap();
        assert_eq!(got, b"reply");
    }

    #[tokio::test]
    async fn a_client_that_keeps_sending_is_dropped_at_the_byte_cap() {
        let (mut server, mut client) = pair(limits(3_600_000, 1, 3_600_000, 64 * 1024)).await;
        let sender = tokio::spawn(async move {
            let chunk = vec![0u8; 64 * 1024];
            // Never closes; stops when the server is gone.
            while client.write_all(&chunk).await.is_ok() {}
        });
        timed_shutdown(&mut server).await;
        drop(server);
        sender.await.unwrap();
    }

    /// A refused upload on a slow uplink: still sending after the first window, so the drain
    /// continues until the client closes (WIN-SYNC-ABORT review).
    #[tokio::test]
    async fn a_slow_sender_keeps_the_drain_open_until_it_closes() {
        let (mut server, client) = pair(limits(200, 1024, 10_000, u64::MAX)).await;
        let sender = send_slowly(
            client,
            4096,
            Duration::from_millis(20),
            Duration::from_millis(800),
        );
        let took = timed_shutdown(&mut server).await;
        assert!(
            took >= Duration::from_millis(700),
            "drain ended while the client was still sending: {took:?}"
        );
        // The client closes at about 0.8 s; the drain ends then, or one idle 200 ms window later
        // at most. 2 s leaves room for a slow machine, as in the window tests below; ending at
        // the close itself is pinned by `a_client_that_reads_the_reply_and_closes_ends_the_drain_at_once`.
        assert!(
            took < Duration::from_secs(2),
            "kept after the close: {took:?}"
        );
        assert!(sender.await.unwrap(), "the client's writes failed");
    }

    #[tokio::test]
    async fn a_trickling_client_is_dropped_after_one_window() {
        let (mut server, client) = pair(limits(200, 16 * 1024, 10_000, u64::MAX)).await;
        // 10 bytes per 20 ms: about 100 bytes per window, far below the progress bar.
        let _sender = send_slowly(
            client,
            10,
            Duration::from_millis(20),
            Duration::from_secs(10),
        );
        let took = timed_shutdown(&mut server).await;
        assert!(took >= Duration::from_millis(200), "{took:?}");
        // One 200 ms window, with room for a slow machine; a drain that ran even 10 windows
        // would fail.
        assert!(took < Duration::from_secs(2), "trickle kept: {took:?}");
    }

    #[tokio::test]
    async fn a_fast_sender_is_dropped_at_the_total_cap() {
        let (mut server, client) = pair(limits(100, 1024, 600, u64::MAX)).await;
        let _sender = send_slowly(
            client,
            8192,
            Duration::from_millis(5),
            Duration::from_secs(10),
        );
        let took = timed_shutdown(&mut server).await;
        assert!(took >= Duration::from_millis(550), "{took:?}");
        assert!(took < Duration::from_secs(3), "total cap ignored: {took:?}");
    }

    #[tokio::test]
    async fn a_client_that_reads_the_reply_and_closes_ends_the_drain_at_once() {
        let (mut server, mut client) = pair(limits(5_000, 1024, 30_000, u64::MAX)).await;
        server.write_all(b"reply").await.unwrap();
        let reader = tokio::spawn(async move {
            let mut got = Vec::new();
            client.read_to_end(&mut got).await.unwrap();
            got
            // `client` drops here: EOF for the server.
        });
        let took = timed_shutdown(&mut server).await;
        assert_eq!(reader.await.unwrap(), b"reply");
        assert!(took < Duration::from_secs(2), "EOF not seen: {took:?}");
    }
}
