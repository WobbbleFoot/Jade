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
//!
//! Drains share a [`DrainBudget`] (SYNC-EXPECT-FOLLOW-2b2): at most [`DRAINS_PER_IP`] at once per
//! client address and [`DRAINS_TOTAL`] in all. A connection that closes over budget sends FIN and
//! closes at once, without draining. Connections from a trusted proxy count toward the total only.

use std::collections::HashMap;
use std::io;
use std::net::{IpAddr, SocketAddr};
use std::pin::Pin;
use std::sync::{Arc, Mutex, PoisonError};
use std::task::{Context, Poll, ready};
use std::time::Duration;

use axum::serve::Listener;
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::net::{TcpListener, TcpStream};
use tokio::time::{Instant, Sleep};

use crate::config::Config;
use crate::peer::{canonical, is_trusted_proxy};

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

/// Most drains one client address runs at once (SYNC_PROTOCOL §2).
pub(crate) const DRAINS_PER_IP: usize = 8;
/// Most drains the server runs at once, all clients together.
pub(crate) const DRAINS_TOTAL: usize = 256;

/// Whose drain budget a connection uses.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum DrainKey {
    /// A client address, in the canonical form of the other per-IP limits (an IPv6 client is
    /// reduced to its /64).
    Client(IpAddr),
    /// A trusted proxy (`TRUST_PROXY` on, peer inside `TRUSTED_PROXIES`): it carries many
    /// clients, so it counts toward the total only.
    TrustedProxy,
}

/// The drain key of a connection from `peer`, by the proxy-trust rule of `app::client_ip`. The
/// forwarded client address is a per-request header and the drain starts after the last
/// request, so a proxy's connections are not split by client: they share the total budget.
pub(crate) fn drain_key(config: &Config, peer: IpAddr) -> DrainKey {
    if is_trusted_proxy(config, peer) {
        DrainKey::TrustedProxy
    } else {
        DrainKey::Client(canonical(peer))
    }
}

/// How many drains run, per client address and in all.
#[derive(Debug, Default)]
struct DrainCounts {
    total: usize,
    per_ip: HashMap<IpAddr, usize>,
}

/// The shared budget of running drains (see the module docs).
#[derive(Debug)]
pub(crate) struct DrainBudget {
    per_ip: usize,
    total: usize,
    counts: Mutex<DrainCounts>,
}

impl DrainBudget {
    pub(crate) fn new(per_ip: usize, total: usize) -> Arc<Self> {
        Arc::new(DrainBudget {
            per_ip,
            total,
            counts: Mutex::new(DrainCounts::default()),
        })
    }

    /// A ticket for one drain, or `None` when `key` or the server is over budget.
    pub(crate) fn try_start(self: &Arc<Self>, key: DrainKey) -> Option<DrainTicket> {
        let mut counts = self.lock();
        if counts.total >= self.total {
            return None;
        }
        if let DrainKey::Client(ip) = key {
            // Read before inserting: a refusal must leave no entry behind.
            if counts.per_ip.get(&ip).copied().unwrap_or(0) >= self.per_ip {
                return None;
            }
            *counts.per_ip.entry(ip).or_insert(0) += 1;
        }
        counts.total += 1;
        drop(counts);
        Some(DrainTicket {
            budget: Arc::clone(self),
            key,
        })
    }

    /// Drains running now.
    #[cfg(test)]
    fn running(&self) -> usize {
        self.lock().total
    }

    /// Client addresses with a running drain.
    #[cfg(test)]
    fn tracked_addresses(&self) -> usize {
        self.lock().per_ip.len()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, DrainCounts> {
        // The counts are plain integers updated in one step each; a panic elsewhere cannot leave
        // them half-written, so a poisoned lock is still accurate. This differs on purpose from
        // `limiter.rs`, which fails closed on a poisoned lock (refuses the request): refusing
        // here would only stop lingering, and a ticket's `Drop` must still free its place.
        self.counts.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// One running drain; dropping it frees its place in the budget.
#[derive(Debug)]
pub(crate) struct DrainTicket {
    budget: Arc<DrainBudget>,
    key: DrainKey,
}

impl Drop for DrainTicket {
    fn drop(&mut self) {
        let mut counts = self.budget.lock();
        counts.total = counts.total.saturating_sub(1);
        if let DrainKey::Client(ip) = self.key
            && let Some(n) = counts.per_ip.get_mut(&ip)
        {
            *n = n.saturating_sub(1);
            if *n == 0 {
                counts.per_ip.remove(&ip);
            }
        }
    }
}

/// A listener whose connections close lingering (see the module docs).
pub(crate) struct LingerListener {
    listener: TcpListener,
    budget: Arc<DrainBudget>,
    /// For the proxy-trust rule only (cloned once, at start).
    config: Config,
}

impl LingerListener {
    pub(crate) fn new(listener: TcpListener, config: &Config, budget: Arc<DrainBudget>) -> Self {
        LingerListener {
            listener,
            budget,
            config: config.clone(),
        }
    }
}

impl Listener for LingerListener {
    type Io = Lingering;
    type Addr = SocketAddr;

    async fn accept(&mut self) -> (Lingering, SocketAddr) {
        // axum's impl retries and logs accept errors.
        let (stream, addr) = Listener::accept(&mut self.listener).await;
        let key = drain_key(&self.config, addr.ip());
        let budget = Arc::clone(&self.budget);
        (Lingering::new(stream, LINGER, budget, key), addr)
    }

    fn local_addr(&self) -> io::Result<SocketAddr> {
        self.listener.local_addr()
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
    /// Its place in the budget, freed when the drain ends.
    _ticket: DrainTicket,
}

/// Where a connection is in its close.
enum Phase {
    Open,
    Draining(Drain),
    /// FIN sent, and the drain ended or never ran (over budget).
    Closed,
}

/// A TCP stream whose shutdown sends FIN, then drains the peer until EOF, an error, a window
/// without progress, the total time or the byte limit. Over the drain budget it closes at once.
pub(crate) struct Lingering {
    stream: TcpStream,
    limits: LingerLimits,
    budget: Arc<DrainBudget>,
    key: DrainKey,
    phase: Phase,
}

impl Lingering {
    pub(crate) fn new(
        stream: TcpStream,
        limits: LingerLimits,
        budget: Arc<DrainBudget>,
        key: DrainKey,
    ) -> Self {
        Lingering {
            stream,
            limits,
            budget,
            key,
            phase: Phase::Open,
        }
    }
}

/// Discards what the peer sends until the drain ends (see [`Lingering`]).
fn poll_drain(
    stream: &mut TcpStream,
    drain: &mut Drain,
    limits: LingerLimits,
    cx: &mut Context<'_>,
) -> Poll<()> {
    let mut scratch = [0u8; 8192];
    loop {
        if drain.total_bytes >= limits.bytes {
            return Poll::Ready(());
        }
        if drain.timer.as_mut().poll(cx).is_ready() {
            let now = Instant::now();
            // A window without enough progress: the client is idle or trickling.
            if drain.window_bytes < limits.min_progress || now >= drain.cap_end {
                return Poll::Ready(());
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
        match ready!(Pin::new(&mut *stream).poll_read(cx, &mut buf)) {
            // EOF, or the client gave up: the reply has been delivered or never will be.
            Ok(()) if buf.filled().is_empty() => return Poll::Ready(()),
            Err(_) => return Poll::Ready(()),
            Ok(()) => {
                let n = buf.filled().len() as u64;
                drain.window_bytes += n;
                drain.total_bytes += n;
            }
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
        if let Phase::Open = this.phase {
            // FIN goes out after everything already written: the reply is complete.
            ready!(Pin::new(&mut this.stream).poll_shutdown(cx))?;
            let Some(ticket) = this.budget.try_start(this.key) else {
                // Over budget: close without draining. Unread input makes the kernel reset the
                // connection, so a client still uploading may lose the reply.
                tracing::debug!("drain budget full, closing without lingering");
                this.phase = Phase::Closed;
                return Poll::Ready(Ok(()));
            };
            let now = Instant::now();
            let cap_end = now + limits.total;
            this.phase = Phase::Draining(Drain {
                timer: Box::pin(tokio::time::sleep_until(cap_end.min(now + limits.window))),
                cap_end,
                window_bytes: 0,
                total_bytes: 0,
                _ticket: ticket,
            });
        }
        let Phase::Draining(drain) = &mut this.phase else {
            return Poll::Ready(Ok(()));
        };
        ready!(poll_drain(&mut this.stream, drain, limits, cx));
        // Dropping the drain frees its place in the budget.
        this.phase = Phase::Closed;
        Poll::Ready(Ok(()))
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use std::time::Instant as StdInstant;

    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    use super::*;
    use crate::config::Cidr;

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
        (
            Lingering::new(server, limits, unlimited(), client_key()),
            client,
        )
    }

    fn unlimited() -> Arc<DrainBudget> {
        DrainBudget::new(usize::MAX, usize::MAX)
    }

    fn client_key() -> DrainKey {
        DrainKey::Client(ip("127.0.0.1"))
    }

    fn ip(s: &str) -> IpAddr {
        s.parse().unwrap()
    }

    fn client(s: &str) -> DrainKey {
        DrainKey::Client(ip(s))
    }

    /// A connected pair whose server side closes through `listener` (its key and budget).
    async fn accept_pair(listener: &mut LingerListener) -> (Lingering, TcpStream) {
        let addr = Listener::local_addr(listener).unwrap();
        let client = TcpStream::connect(addr).await.unwrap();
        let (server, _) = Listener::accept(listener).await;
        (server, client)
    }

    /// Polls a shutdown once: `Pending` means the drain is running.
    async fn poll_shutdown_once(server: &mut Lingering) -> Poll<io::Result<()>> {
        std::future::poll_fn(|cx| Poll::Ready(Pin::new(&mut *server).poll_shutdown(cx))).await
    }

    // --- Drain budget (SYNC-EXPECT-FOLLOW-2b2) ---

    #[test]
    fn one_address_runs_at_most_its_per_ip_drains() {
        let budget = DrainBudget::new(8, 256);
        let held: Vec<_> = (0..8)
            .map(|_| {
                budget
                    .try_start(client("203.0.113.9"))
                    .expect("within budget")
            })
            .collect();
        assert!(budget.try_start(client("203.0.113.9")).is_none());
        // Another client is not affected.
        assert!(budget.try_start(client("198.51.100.7")).is_some());
        assert_eq!(held.len(), 8);
    }

    #[test]
    fn the_server_runs_at_most_its_total_drains() {
        let budget = DrainBudget::new(8, 256);
        let held: Vec<_> = (0..256u32)
            .map(|i| {
                let key = DrainKey::Client(IpAddr::from(std::net::Ipv4Addr::from(0x0a00_0000 + i)));
                budget.try_start(key).expect("within budget")
            })
            .collect();
        assert_eq!(budget.running(), 256);
        assert!(budget.try_start(client("198.51.100.7")).is_none());
        assert!(budget.try_start(DrainKey::TrustedProxy).is_none());
        drop(held);
        assert!(budget.try_start(client("198.51.100.7")).is_some());
    }

    #[test]
    fn an_ended_drain_frees_its_place() {
        let budget = DrainBudget::new(1, 2);
        let first = budget.try_start(client("203.0.113.9")).unwrap();
        assert_eq!(budget.running(), 1);
        assert!(budget.try_start(client("203.0.113.9")).is_none());
        drop(first);
        assert_eq!(budget.running(), 0);
        // No entry is kept for an address without drains.
        assert_eq!(budget.tracked_addresses(), 0);
        assert!(budget.try_start(client("203.0.113.9")).is_some());
    }

    #[test]
    fn a_refused_drain_takes_no_place() {
        let budget = DrainBudget::new(1, 2);
        let _first = budget.try_start(client("203.0.113.9")).unwrap();
        assert!(budget.try_start(client("203.0.113.9")).is_none());
        assert_eq!(budget.running(), 1);
        assert_eq!(budget.tracked_addresses(), 1);
        // The refusal took nothing from the total.
        assert!(budget.try_start(client("198.51.100.7")).is_some());
    }

    /// Reveals bug (SYNC-EXPECT-FOLLOW-2b2 review): with no per-IP places, every refusal left an
    /// empty entry behind, so the map grew with each new address and never shrank.
    #[test]
    fn a_refusal_by_the_per_ip_cap_tracks_no_address() {
        let budget = DrainBudget::new(0, 256);
        for i in 0..100u32 {
            let key = DrainKey::Client(IpAddr::from(std::net::Ipv4Addr::from(0x0a00_0000 + i)));
            assert!(budget.try_start(key).is_none());
        }
        assert_eq!(budget.running(), 0);
        assert_eq!(budget.tracked_addresses(), 0, "refused addresses kept");
    }

    #[test]
    fn a_trusted_proxy_counts_toward_the_total_only() {
        let budget = DrainBudget::new(8, 10);
        let held: Vec<_> = (0..10)
            .map(|_| {
                budget
                    .try_start(DrainKey::TrustedProxy)
                    .expect("per-IP cap must not apply")
            })
            .collect();
        assert_eq!(budget.running(), 10);
        assert!(budget.try_start(DrainKey::TrustedProxy).is_none());
        assert!(budget.try_start(client("203.0.113.9")).is_none());
        assert_eq!(held.len(), 10);
    }

    fn proxy_config(trust: bool) -> Config {
        let mut c = Config::for_tests(std::path::PathBuf::new());
        c.trust_proxy = trust;
        c.trusted_proxies = vec![Cidr::parse("172.16.0.0/12").unwrap()];
        c
    }

    #[test]
    fn only_a_trusted_proxy_is_exempt_from_the_per_ip_limit() {
        let on = proxy_config(true);
        let off = proxy_config(false);
        assert_eq!(drain_key(&on, ip("172.18.0.2")), DrainKey::TrustedProxy);
        // Mapped IPv6 is the same peer.
        assert_eq!(
            drain_key(&on, ip("::ffff:172.18.0.2")),
            DrainKey::TrustedProxy
        );
        // Outside the CIDR, or with TRUST_PROXY off, the peer is a client like any other.
        assert_eq!(drain_key(&on, ip("203.0.113.9")), client("203.0.113.9"));
        assert_eq!(drain_key(&off, ip("172.18.0.2")), client("172.18.0.2"));
    }

    #[test]
    fn drain_keys_use_the_canonical_client_address() {
        let none = proxy_config(false);
        assert_eq!(
            drain_key(&none, ip("::ffff:203.0.113.9")),
            client("203.0.113.9")
        );
        // One IPv6 /64 is one client, as for the other per-IP limits.
        assert_eq!(
            drain_key(&none, ip("2001:db8:1:2::1")),
            drain_key(&none, ip("2001:db8:1:2:ffff::9"))
        );
        assert_ne!(
            drain_key(&none, ip("2001:db8:1:2::1")),
            drain_key(&none, ip("2001:db8:1:3::1"))
        );
    }

    /// Over budget, a close sends the whole reply and FIN, then ends at once: its first poll is
    /// `Ready`, though the client stays idle (a drain would be `Pending` on it). Real time and no
    /// timing (SYNC-EXPECT-FOLLOW-2b2-r2): see `a_drain_holds_its_place_until_the_client_closes`.
    #[tokio::test]
    async fn a_close_over_budget_ends_at_once_without_draining() {
        let config = Config::for_tests(std::path::PathBuf::new());
        let mut listener = LingerListener::new(
            TcpListener::bind("127.0.0.1:0").await.unwrap(),
            &config,
            DrainBudget::new(1, 256),
        );
        let (mut draining, _idle) = accept_pair(&mut listener).await;
        let (mut refused, mut refused_client) = accept_pair(&mut listener).await;
        // The first close takes the address's only place and keeps it while it drains.
        assert!(poll_shutdown_once(&mut draining).await.is_pending());
        refused.write_all(b"reply").await.unwrap();
        assert!(
            matches!(poll_shutdown_once(&mut refused).await, Poll::Ready(Ok(()))),
            "an over-budget close drained"
        );
        let mut got = Vec::new();
        refused_client.read_to_end(&mut got).await.unwrap();
        assert_eq!(got, b"reply");
    }

    /// A drain keeps its place until it ends, then frees it for the next close.
    ///
    /// Real time, not paused (SYNC-EXPECT-FOLLOW-2b2-r2): over real sockets the client's FIN can
    /// reach the server after the runtime goes idle (macOS CI did this), and paused time then
    /// jumps to the 5 s window, so the test failed though the drain ended at the EOF.
    #[tokio::test]
    async fn a_drain_holds_its_place_until_the_client_closes() {
        let budget = DrainBudget::new(1, 256);
        let config = Config::for_tests(std::path::PathBuf::new());
        let mut listener = LingerListener::new(
            TcpListener::bind("127.0.0.1:0").await.unwrap(),
            &config,
            Arc::clone(&budget),
        );
        let (mut server, client) = accept_pair(&mut listener).await;
        assert!(poll_shutdown_once(&mut server).await.is_pending());
        assert_eq!(budget.running(), 1);
        // The client reads the reply and closes: the drain ends at its EOF.
        drop(client);
        let took = timed_shutdown(&mut server).await;
        // Well inside the 5 s window, with room for a slow machine: the EOF ended the drain,
        // not the window.
        assert!(
            took < Duration::from_secs(2),
            "the drain outlived the client's close: {took:?}"
        );
        assert_eq!(budget.running(), 0);
        // The place is free for the next connection from the same address.
        let (mut next, _next_client) = accept_pair(&mut listener).await;
        assert!(poll_shutdown_once(&mut next).await.is_pending());
        assert_eq!(budget.running(), 1);
    }

    /// Guard (green on arrival): a connection dropped while it drains (its task aborted, for
    /// example when graceful shutdown gives up) frees its place at once. Real time: it times
    /// nothing, and paused time over real sockets made the test above flaky.
    #[tokio::test]
    async fn dropping_a_connection_mid_drain_frees_its_place() {
        let budget = DrainBudget::new(1, 256);
        let config = Config::for_tests(std::path::PathBuf::new());
        let mut listener = LingerListener::new(
            TcpListener::bind("127.0.0.1:0").await.unwrap(),
            &config,
            Arc::clone(&budget),
        );
        // The client stays connected and idle, so the drain would run its whole window.
        let (mut server, _idle) = accept_pair(&mut listener).await;
        assert!(poll_shutdown_once(&mut server).await.is_pending());
        assert_eq!(budget.running(), 1);
        drop(server);
        assert_eq!(budget.running(), 0);
        assert_eq!(budget.tracked_addresses(), 0);
        // The next close from the same address drains again.
        let (mut next, _next_client) = accept_pair(&mut listener).await;
        assert!(poll_shutdown_once(&mut next).await.is_pending());
        assert_eq!(budget.running(), 1);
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
