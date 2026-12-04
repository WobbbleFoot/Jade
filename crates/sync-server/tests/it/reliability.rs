//! P15.02 sync reliability (gate G3): interruption and resume at every request of every sync
//! kind, corrupt/hostile wire messages in both directions, and the A-Q6 range guard on data the
//! server receives. Real server on 127.0.0.1:0, real client engine.
//!
//! Invariant under test (SYNC_PROTOCOL §4): any failure before `finish` leaves both sides
//! unchanged; after a lost `finish` response the retry converges without duplicates.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use super::heavy::scale;
use super::support::wait_until;
use jade_core::Collection;
use jade_core::collection::CollectionBuilder;
use jade_core::error::AppError;
use jade_core::ids::{DeckId, NoteId, NotetypeId};
use jade_core::notetype::{
    CardTemplate, CardTemplateConfig, NoteField, Notetype, NotetypeConfig, NotetypeKind,
};
use jade_core::progress::JobContext;
use jade_core::sync_client::{
    FullSyncDirection, HttpTransport, SyncAuth, SyncOutcome, SyncRequest, SyncResponse,
    SyncTransport,
};
use jade_core::time::FixedClock;
use jade_sync_server::app::AppState;
use jade_sync_server::{Config, serve};
use jade_sync_types::TokenResponse;
use jade_sync_types::codec::CONTENT_TYPE_JSON;
use jade_sync_types::endpoints as ep;
use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};

const PASSWORD: &str = "correct horse battery";

fn scratch() -> PathBuf {
    static N: AtomicU32 = AtomicU32::new(0);
    let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!(
        "ds-sync-{}-{}",
        std::process::id(),
        N.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn now_secs() -> i64 {
    use jade_core::time::Clock;
    jade_core::time::SystemClock.now_secs().0
}

struct Server {
    dir: PathBuf,
    auth: SyncAuth,
    _rt: tokio::runtime::Runtime,
    _stop: tokio::sync::oneshot::Sender<()>,
}

impl Server {
    fn start() -> Self {
        let dir = scratch();
        let rt = tokio::runtime::Runtime::new().unwrap();
        let mut config = Config::for_tests(dir.join("server"));
        // Short on purpose: a session a fault leaves behind frees its lock after this long, and
        // the tests wait for that with `wait_until`, never a fixed sleep.
        config.sync_idle_timeout = Duration::from_millis(150);
        let state = AppState::with_system_clock(config).unwrap();
        let listener = rt
            .block_on(tokio::net::TcpListener::bind("127.0.0.1:0"))
            .unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
        rt.spawn(serve(state, listener, async {
            let _ = stopped.await;
        }));
        let transport = HttpTransport::new(&endpoint).unwrap();
        let reply = transport
            .send(SyncRequest {
                method: "POST",
                path: ep::AUTH_REGISTER.into(),
                body: serde_json::to_vec(
                    &serde_json::json!({"email": "a@b.c", "password": PASSWORD}),
                )
                .unwrap(),
                content_type: Some(CONTENT_TYPE_JSON),
                content_encoding: None,
                bearer: None,
            })
            .unwrap();
        assert_eq!(reply.status, 200);
        let tokens: TokenResponse = serde_json::from_slice(&reply.body).unwrap();
        Server {
            auth: SyncAuth {
                endpoint,
                access_token: tokens.access_token,
                refresh_token: tokens.refresh_token,
            },
            dir,
            _rt: rt,
            _stop: stop,
        }
    }

    fn collection_path(&self) -> PathBuf {
        self.dir.join("server/users/1/collection.db")
    }

    fn open(&self) -> Collection {
        CollectionBuilder::new(self.collection_path())
            .build()
            .unwrap()
    }

    fn http(&self) -> HttpTransport {
        HttpTransport::new(&self.auth.endpoint).unwrap()
    }

    fn counts(&self) -> jade_sync_types::collection::SanityCounts {
        self.open().sync_sanity_counts().unwrap()
    }

    /// True once the account's file lock is free: a read-only `meta` probe answers 200, not
    /// 409. A session whose `start` reply was lost holds the lock until its idle timeout.
    fn lock_free(&self) -> bool {
        let body = serde_json::json!({
            "client_version": "probe", "scm": 0, "mod": 0, "last_sync_usn": 0,
            "empty": true, "pending_changes": false,
        });
        let reply = self.http().send(SyncRequest {
            method: "POST",
            path: ep::SYNC_META.into(),
            body: serde_json::to_vec(&body).unwrap(),
            content_type: Some(CONTENT_TYPE_JSON),
            content_encoding: None,
            bearer: Some(self.auth.access_token.clone()),
        });
        reply.is_ok_and(|r| r.status == 200)
    }
}

struct Device {
    col: Collection,
    clock: FixedClock,
}

impl Device {
    fn new(server: &Server, name: &str, skew_secs: i64) -> Self {
        let dir = server.dir.join(name);
        std::fs::create_dir_all(&dir).unwrap();
        let clock = FixedClock::at_secs(now_secs() + skew_secs);
        let col = CollectionBuilder::new(dir.join("collection.db"))
            .clock(Arc::new(clock.clone()))
            .build()
            .unwrap();
        Device { col, clock }
    }

    fn sync_via(&mut self, t: &dyn SyncTransport, s: &Server) -> Result<SyncOutcome, AppError> {
        self.col
            .sync_collection_with(t, &s.auth, &JobContext::none())
    }

    fn sync(&mut self, s: &Server) -> SyncOutcome {
        self.sync_via(&s.http(), s).unwrap()
    }

    fn full_via(
        &mut self,
        t: &dyn SyncTransport,
        s: &Server,
        direction: FullSyncDirection,
    ) -> Result<(), AppError> {
        self.col
            .full_sync_with(t, &s.auth, direction, &JobContext::none())
    }
}

fn basic(col: &mut Collection) -> NotetypeId {
    let nt = Notetype {
        name: "Basic sync".into(),
        config: NotetypeConfig {
            kind: NotetypeKind::Normal,
            ..NotetypeConfig::default()
        },
        fields: ["Front", "Back"]
            .iter()
            .map(|&name| NoteField {
                name: name.into(),
                ..NoteField::default()
            })
            .collect(),
        templates: vec![CardTemplate {
            name: "Card 1".into(),
            config: CardTemplateConfig {
                q_format: "{{Front}}".into(),
                a_format: "{{Back}}".into(),
                ..CardTemplateConfig::default()
            },
            ..CardTemplate::default()
        }],
        ..Notetype::default()
    };
    col.add_notetype(nt).unwrap().output
}

fn add_note(col: &mut Collection, nt: NotetypeId, front: &str) -> NoteId {
    let mut note = col.new_note(nt).unwrap();
    note.fields = vec![front.into(), "back".into()];
    col.add_note(&mut note, DeckId(1)).unwrap().output
}

fn front(col: &Collection, id: NoteId) -> Option<String> {
    col.get_note(id).unwrap().map(|n| n.fields[0].clone())
}

/// A uploads its seed, B downloads it; both then in sync with the server.
fn two_devices(server: &Server) -> (Device, Device, NotetypeId) {
    let mut a = Device::new(server, "a", 0);
    let nt = basic(&mut a.col);
    add_note(&mut a.col, nt, "seed");
    assert_eq!(a.sync(server), SyncOutcome::Success);
    let mut b = Device::new(server, "b", 150);
    assert_eq!(b.sync(server), SyncOutcome::Success);
    assert_eq!(a.sync(server), SyncOutcome::NoChanges);
    (a, b, nt)
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Fault {
    /// The request never reaches the server (cable pulled).
    Before,
    /// The server handles the request, the reply is lost (the nastiest case).
    After,
}

/// Counts requests; fails exactly the `nth` (1-based) one, if set.
struct Flaky<'a> {
    inner: &'a HttpTransport,
    nth: Option<usize>,
    fault: Fault,
    seen: AtomicUsize,
    paths: Mutex<Vec<String>>,
}

impl<'a> Flaky<'a> {
    fn new(inner: &'a HttpTransport, nth: Option<usize>, fault: Fault) -> Self {
        Self {
            inner,
            nth,
            fault,
            seen: AtomicUsize::new(0),
            paths: Mutex::new(Vec::new()),
        }
    }
}

impl SyncTransport for Flaky<'_> {
    fn send(&self, request: SyncRequest) -> Result<SyncResponse, AppError> {
        let n = self.seen.fetch_add(1, Ordering::SeqCst) + 1;
        self.paths.lock().unwrap().push(request.path.clone());
        // Never fail the best-effort abort that follows a failure, or the next attempt would
        // have to wait for the server's idle timeout.
        let hit = self.nth == Some(n) && !request.path.starts_with(ep::SYNC_ABORT);
        if hit && self.fault == Fault::Before {
            return Err(AppError::io("simulated: connection lost before send"));
        }
        let reply = self.inner.send(request)?;
        if hit {
            return Err(AppError::io("simulated: reply lost"));
        }
        Ok(reply)
    }
}

/// Requests a clean incremental sync makes (the sweep bound).
fn requests_of_a_sync(server: &Server, dev: &mut Device) -> Vec<String> {
    let http = server.http();
    let probe = Flaky::new(&http, None, Fault::Before);
    dev.sync_via(&probe, server).unwrap();
    probe.paths.into_inner().unwrap()
}

#[test]
fn data_safety_incremental_sync_survives_a_failure_at_every_request() {
    let server = Server::start();
    let (mut a, mut b, nt) = two_devices(&server);
    // A's notes get ids far from B's (ids come from the clock).
    a.clock.advance_secs(1);

    add_note(&mut a.col, nt, "probe");
    let paths = requests_of_a_sync(&server, &mut a);
    assert!(paths.len() >= 5, "{paths:?}");
    assert!(paths.iter().any(|p| p.starts_with(ep::SYNC_FINISH)));
    assert_eq!(b.sync(&server), SyncOutcome::Success);

    for fault in [Fault::Before, Fault::After] {
        for nth in 1..=paths.len() {
            let label = format!("{fault:?} at request {nth} ({})", paths[nth - 1]);
            a.clock.advance_secs(1);
            let mine = add_note(&mut a.col, nt, &label);
            let before = server.counts();
            let committed_finish =
                paths[nth - 1].starts_with(ep::SYNC_FINISH) && fault == Fault::After;

            let http = server.http();
            let flaky = Flaky::new(&http, Some(nth), fault);
            let result = a.sync_via(&flaky, &server);
            // The sync normally fails; if the failed request was a best-effort one the engine
            // may legitimately still finish. What matters is the state afterwards.
            if result.is_err() && !committed_finish {
                assert_eq!(
                    server.counts(),
                    before,
                    "{label}: server changed by a failed sync"
                );
                assert_eq!(front(&server.open(), mine), None, "{label}");
                assert!(
                    a.col.sync_has_pending().unwrap(),
                    "{label}: pending work lost"
                );
            }
            // The client never got the session id of a `start` whose reply was lost, so it
            // can't abort it: like a real client, wait for the server's idle timeout.
            if fault == Fault::After && paths[nth - 1].starts_with(ep::SYNC_START) {
                assert!(
                    wait_until(Duration::from_secs(10), || server.lock_free()),
                    "{label}: orphaned session never released the lock"
                );
            }
            // Retry always converges, with no duplicate of the note anywhere.
            let retry = a.sync_via(&server.http(), &server);
            assert!(retry.is_ok(), "{label}: retry failed: {retry:?}");
            assert_eq!(a.sync(&server), SyncOutcome::NoChanges, "{label}");
            assert_eq!(front(&server.open(), mine).as_deref(), Some(label.as_str()));
            assert_eq!(b.sync(&server), SyncOutcome::Success, "{label}");
            assert_eq!(
                front(&b.col, mine).as_deref(),
                Some(label.as_str()),
                "{label}"
            );
            assert_eq!(
                a.col.sync_sanity_counts().unwrap(),
                server.counts(),
                "{label}"
            );
            assert_eq!(
                b.col.sync_sanity_counts().unwrap(),
                server.counts(),
                "{label}"
            );
        }
    }
}

#[test]
fn data_safety_full_sync_failure_leaves_both_sides_unchanged_and_retries() {
    let server = Server::start();
    let (mut a, mut b, nt) = two_devices(&server);

    // Upload: server file must stay byte-identical after any failure before it commits.
    a.clock.advance_secs(1);
    add_note(&mut a.col, nt, "upload me");
    let server_before = std::fs::read(server.collection_path()).unwrap();
    let paths = {
        let http = server.http();
        let probe = Flaky::new(&http, None, Fault::Before);
        // Probe on a throwaway: count requests of an upload without keeping the result.
        let paths_probe = {
            let mut scratch = Device::new(&server, "probe", 0);
            let _ = scratch.full_via(&probe, &server, FullSyncDirection::Upload);
            probe.paths.into_inner().unwrap()
        };
        // The probe replaced the server's collection; restore the pre-test file.
        std::fs::write(server.collection_path(), &server_before).unwrap();
        paths_probe
    };
    assert!(!paths.is_empty());
    for fault in [Fault::Before] {
        for nth in 1..=paths.len() {
            let http = server.http();
            let flaky = Flaky::new(&http, Some(nth), fault);
            let local_before = a.col.sync_sanity_counts().unwrap();
            let err = a.full_via(&flaky, &server, FullSyncDirection::Upload);
            assert!(err.is_err(), "upload request {nth} should fail");
            assert_eq!(
                std::fs::read(server.collection_path()).unwrap(),
                server_before,
                "server changed by an interrupted upload (request {nth})"
            );
            assert_eq!(a.col.sync_sanity_counts().unwrap(), local_before);
        }
    }
    a.full_via(&server.http(), &server, FullSyncDirection::Upload)
        .unwrap();
    assert_eq!(server.counts(), a.col.sync_sanity_counts().unwrap());

    // Download: B's collection must stay intact while the download is interrupted at every step.
    b.clock.advance_secs(1);
    let local = add_note(&mut b.col, nt, "b local");
    let local_counts = b.col.sync_sanity_counts().unwrap();
    let paths = {
        let http = server.http();
        let probe = Flaky::new(&http, None, Fault::Before);
        let mut scratch = Device::new(&server, "probe2", 0);
        scratch
            .full_via(&probe, &server, FullSyncDirection::Download)
            .unwrap();
        probe.paths.into_inner().unwrap()
    };
    for fault in [Fault::Before, Fault::After] {
        for nth in 1..=paths.len() {
            let http = server.http();
            let flaky = Flaky::new(&http, Some(nth), fault);
            let err = b.full_via(&flaky, &server, FullSyncDirection::Download);
            assert!(err.is_err(), "download request {nth} should fail");
            assert_eq!(b.col.sync_sanity_counts().unwrap(), local_counts);
            assert_eq!(front(&b.col, local).as_deref(), Some("b local"));
        }
    }
    b.full_via(&server.http(), &server, FullSyncDirection::Download)
        .unwrap();
    assert_eq!(b.col.sync_sanity_counts().unwrap(), server.counts());
}

/// Corrupts server replies (seeded) on their way to the client: the engine must return an
/// error (or succeed), never panic, and after an error leave the local collection as it was.
struct Corrupting<'a> {
    inner: &'a HttpTransport,
    rng: Mutex<StdRng>,
}

impl SyncTransport for Corrupting<'_> {
    fn send(&self, request: SyncRequest) -> Result<SyncResponse, AppError> {
        let mut reply = self.inner.send(request)?;
        let mut rng = self.rng.lock().unwrap();
        if rng.random_range(0..3) == 0 && !reply.body.is_empty() {
            match rng.random_range(0..4) {
                0 => {
                    let i = rng.random_range(0..reply.body.len());
                    reply.body[i] ^= 1 << rng.random_range(0..8);
                }
                1 => reply.body.truncate(rng.random_range(0..reply.body.len())),
                2 => reply.body = (0..rng.random_range(0..64)).map(|_| rng.random()).collect(),
                _ => reply.status = [400, 401, 409, 413, 500, 502][rng.random_range(0..6)],
            }
        }
        Ok(reply)
    }
}

#[test]
fn data_safety_client_survives_corrupt_server_replies() {
    let server = Server::start();
    let (mut a, mut b, nt) = two_devices(&server);
    a.clock.advance_secs(1);
    b.clock.advance_secs(1);
    let mut failures = 0;
    for seed in 0..40u64 {
        add_note(&mut b.col, nt, &format!("b{seed}"));
        assert!(b.sync_via(&server.http(), &server).is_ok());
        add_note(&mut a.col, nt, &format!("a{seed}"));
        let before = a.col.sync_sanity_counts().unwrap();
        let had_pending = a.col.sync_has_pending().unwrap();
        let http = server.http();
        let bad = Corrupting {
            inner: &http,
            rng: Mutex::new(StdRng::seed_from_u64(seed)),
        };
        let outcome =
            std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| a.sync_via(&bad, &server)));
        let outcome =
            outcome.unwrap_or_else(|_| panic!("client panicked on corrupt reply, seed {seed}"));
        if outcome.is_err() {
            failures += 1;
            assert_eq!(a.col.sync_sanity_counts().unwrap(), before, "seed {seed}");
            assert_eq!(
                a.col.sync_has_pending().unwrap(),
                had_pending,
                "seed {seed}"
            );
        }
        // The server session from the failed attempt expires on its own (idle timeout 150 ms)
        // or was aborted; the next clean sync converges as soon as the lock is free.
        let mut last = None;
        let recovered = wait_until(Duration::from_secs(10), || {
            match a.sync_via(&server.http(), &server) {
                Ok(_) => true,
                Err(e) => {
                    last = Some(e);
                    false
                }
            }
        });
        assert!(
            recovered,
            "seed {seed}: no recovery after corrupt reply: {last:?}"
        );
        assert_eq!(
            a.col.sync_sanity_counts().unwrap(),
            server.counts(),
            "seed {seed}"
        );
    }
    assert!(
        failures > 0,
        "the corruption never bit; the test proves nothing"
    );
}

#[test]
fn data_safety_media_sync_failure_at_every_request_converges() {
    let server = Server::start();
    let (mut a, mut b, _) = two_devices(&server);
    std::fs::create_dir_all(a.col.paths().media_folder.clone()).unwrap();
    std::fs::write(a.col.paths().media_folder.join("one.png"), b"one").unwrap();
    std::fs::write(a.col.paths().media_folder.join("two.mp3"), b"two").unwrap();
    let http = server.http();
    let probe = Flaky::new(&http, None, Fault::Before);
    // Probe on B (download direction needs data first): upload from A, count B's requests.
    a.col
        .sync_media_with(&probe, &server.auth, &JobContext::none())
        .unwrap();
    let up_paths = probe.paths.into_inner().unwrap();
    assert!(!up_paths.is_empty());
    let b_probe = Flaky::new(&http, None, Fault::Before);
    b.col
        .sync_media_with(&b_probe, &server.auth, &JobContext::none())
        .unwrap();
    assert_eq!(
        std::fs::read(b.col.paths().media_folder.join("one.png")).unwrap(),
        b"one"
    );
    let down_paths = b_probe.paths.into_inner().unwrap();

    // Now interrupt a fresh device's download and a new upload from A at every request.
    for fault in [Fault::Before, Fault::After] {
        for nth in 1..=up_paths.len() {
            let name = format!("up-{fault:?}-{nth}.bin");
            std::fs::write(a.col.paths().media_folder.join(&name), name.as_bytes()).unwrap();
            let flaky = Flaky::new(&http, Some(nth), fault);
            let _ = a
                .col
                .sync_media_with(&flaky, &server.auth, &JobContext::none());
            a.col
                .sync_media_with(&http, &server.auth, &JobContext::none())
                .unwrap();
            b.col
                .sync_media_with(&http, &server.auth, &JobContext::none())
                .unwrap();
            assert_eq!(
                std::fs::read(b.col.paths().media_folder.join(&name)).unwrap(),
                name.as_bytes(),
                "{name}"
            );
        }
        let mut c = Device::new(&server, &format!("c-{fault:?}"), 90);
        for nth in 1..=down_paths.len() {
            let flaky = Flaky::new(&http, Some(nth), fault);
            let _ = c
                .col
                .sync_media_with(&flaky, &server.auth, &JobContext::none());
        }
        c.col
            .sync_media_with(&http, &server.auth, &JobContext::none())
            .unwrap();
        assert_eq!(
            std::fs::read(c.col.paths().media_folder.join("one.png")).unwrap(),
            b"one"
        );
    }
}

// ---- Hostile wire messages to the server ----

fn raw(
    t: &HttpTransport,
    method: &'static str,
    path: &str,
    body: Vec<u8>,
    ctype: &'static str,
    encoding: Option<&'static str>,
    bearer: Option<&str>,
) -> SyncResponse {
    t.send(SyncRequest {
        method,
        path: path.into(),
        body,
        content_type: Some(ctype),
        content_encoding: encoding,
        bearer: bearer.map(str::to_owned),
    })
    .unwrap()
}

fn noise(rng: &mut StdRng, valid: &[u8]) -> Vec<u8> {
    let mut out = valid.to_vec();
    match rng.random_range(0..6) {
        0 if !out.is_empty() => {
            let i = rng.random_range(0..out.len());
            out[i] ^= 1 << rng.random_range(0..8);
        }
        1 if !out.is_empty() => out.truncate(rng.random_range(0..out.len())),
        2 => {
            out = (0..rng.random_range(0..512))
                .map(|_| rng.random())
                .collect()
        }
        3 => out = b"[".repeat(rng.random_range(1..50_000)),
        4 => out = b"{\"a\":".repeat(rng.random_range(1..5_000)),
        _ => {}
    }
    out
}

#[test]
fn data_safety_server_survives_hostile_bodies_on_every_endpoint() {
    let server = Server::start();
    let (a, _b, _) = two_devices(&server);
    drop(a);
    let http = server.http();
    let before = std::fs::read(server.collection_path()).unwrap();
    let valid_bodies: Vec<Vec<u8>> = vec![
        serde_json::to_vec(&serde_json::json!({"last_sync_usn": 1})).unwrap(),
        serde_json::to_vec(&serde_json::json!({"session_id": "x", "seq": 0})).unwrap(),
        serde_json::to_vec(&serde_json::json!({"client_version":"t","scm":1,"mod":1,"last_sync_usn":1,"empty":false,"pending_changes":true})).unwrap(),
        serde_json::to_vec(&serde_json::json!({"email":"x@y.z","password":"short"})).unwrap(),
        Vec::new(),
    ];
    // A zstd bomb: ~64 MiB of zeros in a few KiB. Must be refused, not expanded.
    let bomb = jade_sync_types::codec::compress(&vec![0u8; 64 * 1024 * 1024]).unwrap();
    let skip = [ep::AUTH_LOGOUT, ep::ACCOUNT, ep::SYNC_UPLOAD];
    let mut statuses = std::collections::BTreeMap::<u16, usize>::new();
    // Seeds are 0..cases, so seed 0 (the zstd bomb) always runs and a reduced run is a prefix.
    let cases = scale(25, 5);
    for e in jade_sync_types::endpoints::endpoints() {
        if skip.contains(&e.path) && !matches!(e.method, jade_sync_types::endpoints::Method::Get) {
            continue;
        }
        if matches!(e.method, jade_sync_types::endpoints::Method::Delete) {
            continue;
        }
        let method = match e.method {
            jade_sync_types::endpoints::Method::Get => "GET",
            _ => "POST",
        };
        let path = e.path.replace("{", "_").replace("}", "_");
        for seed in 0..cases as u64 {
            let mut rng = StdRng::seed_from_u64(seed);
            let base = &valid_bodies[rng.random_range(0..valid_bodies.len())];
            let body = if seed == 0 {
                bomb.clone()
            } else {
                noise(&mut rng, base)
            };
            let encoding = if seed == 0 {
                Some("zstd")
            } else {
                [None, Some("zstd"), Some("br")][rng.random_range(0..3)]
            };
            let ctype =
                ["application/json", "application/zstd", "text/plain"][rng.random_range(0..3)];
            for bearer in [Some(server.auth.access_token.as_str()), None] {
                let r = raw(&http, method, &path, body.clone(), ctype, encoding, bearer);
                *statuses.entry(r.status).or_default() += 1;
                // 501 is the documented "export not available yet" answer, not a failure.
                assert!(
                    r.status < 500 || r.status == 501,
                    "{method} {path} seed {seed}: {} (bearer {})",
                    r.status,
                    bearer.is_some()
                );
                if bearer.is_none() && e.auth {
                    assert_eq!(r.status, 401, "{path} answered an anonymous request");
                }
            }
        }
    }
    eprintln!("statuses: {statuses:?}");
    // Nothing the garbage did changed the collection, and the server still syncs.
    // Any session the noise opened expires (idle timeout 150 ms): wait until a start succeeds
    // (the lock is free), release it again, then check the collection and a real sync.
    let auth = Some(server.auth.access_token.as_str());
    let lock_free = wait_until(Duration::from_secs(5), || {
        let start = raw(
            &http,
            "POST",
            ep::SYNC_START,
            br#"{"last_sync_usn":1}"#.to_vec(),
            "application/json",
            None,
            auth,
        );
        if start.status != 200 {
            return false;
        }
        let v = serde_json::from_slice::<serde_json::Value>(&start.body).unwrap();
        let body = serde_json::to_vec(&serde_json::json!({"session_id": v["session_id"]}));
        raw(
            &http,
            "POST",
            ep::SYNC_ABORT,
            body.unwrap(),
            "application/json",
            None,
            auth,
        );
        true
    });
    assert!(
        lock_free,
        "a session the hostile bodies opened never expired"
    );
    assert_eq!(
        std::fs::read(server.collection_path()).unwrap().len(),
        before.len()
    );
    let mut c = Device::new(&server, "c", 60);
    assert!(c.sync_via(&server.http(), &server).is_ok());
}

/// A-Q6: ids, mtimes and usns outside ±(2^53-1) / i32 are refused by the server with a clear
/// error and change nothing.
/// Regression (SYNC-FLAKE): `abort` used to reply before the session thread released the file
/// lock, so an immediate `start` could get 409 under load.
#[test]
fn data_safety_abort_releases_the_lock_before_replying() {
    let server = Server::start();
    let http = server.http();
    let auth = Some(server.auth.access_token.as_str());
    let post = |path: &str, v: &serde_json::Value| {
        raw(
            &http,
            "POST",
            path,
            serde_json::to_vec(v).unwrap(),
            "application/json",
            None,
            auth,
        )
    };
    for i in 0..100 {
        let start = post(ep::SYNC_START, &serde_json::json!({"last_sync_usn": 1}));
        assert_eq!(
            start.status,
            200,
            "start {i}: {}",
            String::from_utf8_lossy(&start.body)
        );
        let v = serde_json::from_slice::<serde_json::Value>(&start.body).unwrap();
        post(
            ep::SYNC_ABORT,
            &serde_json::json!({"session_id": v["session_id"]}),
        );
    }
}

#[test]
fn data_safety_server_rejects_out_of_range_ids_mtimes_and_usns() {
    let server = Server::start();
    let (mut a, _b, nt) = two_devices(&server);
    a.clock.advance_secs(1);
    add_note(&mut a.col, nt, "bad ids");
    let ids = a
        .col
        .sync_changed_ids(jade_core::sync_client::engine::Changed::Pending)
        .unwrap();
    let chunk = serde_json::to_value(a.col.sync_chunk(&ids, 0).unwrap()).unwrap();
    let http = server.http();
    let auth = Some(server.auth.access_token.as_str());
    let post = |path: &str, v: &serde_json::Value| {
        raw(
            &http,
            "POST",
            path,
            serde_json::to_vec(v).unwrap(),
            "application/json",
            None,
            auth,
        )
    };
    // Abort returns only after the session's lock is released, so no retry is needed.
    let start_session = || -> String {
        let start = post(ep::SYNC_START, &serde_json::json!({"last_sync_usn": 1}));
        assert_eq!(
            start.status,
            200,
            "{}",
            String::from_utf8_lossy(&start.body)
        );
        let v = serde_json::from_slice::<serde_json::Value>(&start.body).unwrap();
        v["session_id"].as_str().unwrap().to_owned()
    };
    let too_big = 9_007_199_254_740_993_i64; // 2^53 + 1
    for (target, field, value) in [
        ("notes", "id", too_big),
        ("notes", "mtime", too_big),
        ("notes", "notetype_id", -too_big),
        ("cards", "id", too_big),
        ("cards", "note_id", too_big),
        ("cards", "mtime", too_big),
    ] {
        let sid = start_session();
        let mut bad = chunk.clone();
        let rows = bad[target].as_array_mut().unwrap();
        assert!(!rows.is_empty(), "{target}");
        rows[0][field] = serde_json::json!(value);
        let reply = post(
            ep::SYNC_CHUNK,
            &serde_json::json!({"session_id": sid, "chunk": bad}),
        );
        assert!(
            (400..500).contains(&reply.status),
            "{target}.{field}: {}",
            reply.status
        );
        let msg = String::from_utf8_lossy(&reply.body).to_string();
        assert!(msg.contains("out-of-range"), "{target}.{field}: {msg}");
        post(ep::SYNC_ABORT, &serde_json::json!({"session_id": sid}));
    }
    // A usn beyond i32 cannot even be parsed.
    let sid = start_session();
    let mut bad = chunk.clone();
    bad["notes"][0]["usn"] = serde_json::json!(too_big);
    let reply = post(
        ep::SYNC_CHUNK,
        &serde_json::json!({"session_id": sid, "chunk": bad}),
    );
    assert!((400..500).contains(&reply.status), "{}", reply.status);
    post(ep::SYNC_ABORT, &serde_json::json!({"session_id": sid}));
    // Graves.
    let sid = start_session();
    let reply = post(
        ep::SYNC_GRAVES,
        &serde_json::json!({"session_id": sid, "graves": {"cards": [too_big], "notes": [], "decks": []}}),
    );
    assert!(
        (400..500).contains(&reply.status),
        "graves: {}",
        reply.status
    );
    post(ep::SYNC_ABORT, &serde_json::json!({"session_id": sid}));

    // The honest sync still works and the bad rows never landed.
    assert!(a.sync_via(&server.http(), &server).is_ok());
    assert_eq!(a.col.sync_sanity_counts().unwrap(), server.counts());
}
