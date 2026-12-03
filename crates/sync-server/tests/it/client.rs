//! The client sync engine (`jade-core`, P13.06) end to end against a real server on
//! 127.0.0.1:0 (SYNC_PROTOCOL §4–§5).
//!
//! The client is blocking, so each test runs the server on its own tokio runtime and drives
//! devices from the test thread.

#![allow(clippy::unwrap_used)]

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use jade_core::Collection;
use jade_core::collection::CollectionBuilder;
use jade_core::error::{AppError, AppErrorKind};
use jade_core::ids::{DeckId, NoteId, NotetypeId};
use jade_core::notetype::{
    CardTemplate, CardTemplateConfig, NoteField, Notetype, NotetypeConfig, NotetypeKind,
};
use jade_core::progress::JobContext;
use jade_core::sync_client::{
    FullSyncDirection, FullSyncReason, HttpTransport, SyncAuth, SyncOutcome, SyncRequest,
    SyncResponse, SyncTransport,
};
use jade_core::time::FixedClock;
use jade_sync_server::app::AppState;
use jade_sync_server::{Config, serve};
use jade_sync_types::TokenResponse;
use jade_sync_types::codec::CONTENT_TYPE_JSON;
use jade_sync_types::endpoints as ep;

const PASSWORD: &str = "correct horse battery";

fn scratch() -> PathBuf {
    static N: AtomicU32 = AtomicU32::new(0);
    let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!(
        "client-it-{}-{}",
        std::process::id(),
        N.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// The server runs on the system clock; devices start from it (skew check, §4.1).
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
        Self::start_with(|_| {})
    }

    fn start_with(tweak: impl FnOnce(&mut Config)) -> Self {
        let dir = scratch();
        let rt = tokio::runtime::Runtime::new().unwrap();
        let mut config = Config::for_tests(dir.join("server"));
        config.sync_idle_timeout = Duration::from_secs(60);
        tweak(&mut config);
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

    /// Opens the server's copy of the collection (read checks only).
    fn open(&self) -> Collection {
        CollectionBuilder::new(self.dir.join("server/users/1/collection.db"))
            .build()
            .unwrap()
    }
}

struct Device {
    col: Collection,
    clock: FixedClock,
    dir: PathBuf,
}

impl Device {
    fn new(server: &Server, name: &str) -> Self {
        let dir = server.dir.join(name);
        std::fs::create_dir_all(&dir).unwrap();
        let clock = FixedClock::at_secs(now_secs());
        let col = CollectionBuilder::new(dir.join("collection.db"))
            .clock(Arc::new(clock.clone()))
            .build()
            .unwrap();
        Device { col, clock, dir }
    }

    fn sync(&mut self, server: &Server) -> SyncOutcome {
        self.sync_via(&HttpTransport::new(&server.auth.endpoint).unwrap(), server)
            .unwrap()
    }

    fn sync_via(
        &mut self,
        transport: &dyn SyncTransport,
        server: &Server,
    ) -> Result<SyncOutcome, AppError> {
        self.col
            .sync_collection_with(transport, &server.auth, &JobContext::none())
    }

    fn full(&mut self, server: &Server, direction: FullSyncDirection) {
        self.col
            .full_sync(&server.auth, direction, &JobContext::none())
            .unwrap();
    }

    fn media(&mut self, server: &Server) {
        self.col
            .sync_media(&server.auth, &JobContext::none())
            .unwrap();
    }

    fn media_dir(&self) -> PathBuf {
        self.col.paths().media_folder.clone()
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

fn edit(col: &mut Collection, id: NoteId, front: &str) {
    let mut note = col.get_note(id).unwrap().unwrap();
    note.fields[0] = front.into();
    col.update_note(&mut note).unwrap();
}

fn front(col: &Collection, id: NoteId) -> Option<String> {
    col.get_note(id).unwrap().map(|n| n.fields[0].clone())
}

/// A: content, uploads automatically (server empty). B: empty, downloads automatically.
fn two_devices(server: &Server) -> (Device, Device, NotetypeId) {
    let mut a = Device::new(server, "a");
    let nt = basic(&mut a.col);
    add_note(&mut a.col, nt, "seed");
    assert_eq!(a.sync(server), SyncOutcome::Success);
    assert!(!a.col.sync_has_pending().unwrap());
    let mut b = Device::new(server, "b");
    b.clock.advance_secs(1);
    assert_eq!(b.sync(server), SyncOutcome::Success);
    assert_eq!(a.sync(server), SyncOutcome::NoChanges);
    assert_eq!(b.sync(server), SyncOutcome::NoChanges);
    (a, b, nt)
}

#[test]
fn add_edit_delete_converge_across_two_clients() {
    let server = Server::start();
    let (mut a, mut b, nt) = two_devices(&server);

    let na = add_note(&mut a.col, nt, "from a");
    b.clock.advance_secs(1);
    let nb = add_note(&mut b.col, nt, "from b");
    assert_eq!(a.sync(&server), SyncOutcome::Success);
    assert_eq!(b.sync(&server), SyncOutcome::Success);
    assert_eq!(a.sync(&server), SyncOutcome::Success);
    for col in [&a.col, &b.col, &server.open()] {
        assert_eq!(front(col, na).as_deref(), Some("from a"));
        assert_eq!(front(col, nb).as_deref(), Some("from b"));
    }

    // Both edit the same note: the newer mtime wins (SYNC_PROTOCOL §4.2 step 4).
    a.clock.advance_secs(10);
    edit(&mut a.col, na, "a edit");
    b.clock.advance_secs(20);
    edit(&mut b.col, na, "b edit (newer)");
    a.sync(&server);
    b.sync(&server);
    a.sync(&server);
    for col in [&a.col, &b.col, &server.open()] {
        assert_eq!(front(col, na).as_deref(), Some("b edit (newer)"));
    }

    // Deletions travel as graves.
    b.col.remove_notes(&[nb]).unwrap();
    b.sync(&server);
    a.sync(&server);
    assert_eq!(front(&a.col, nb), None);
    assert_eq!(front(&server.open(), nb), None);
    assert_eq!(
        a.col.sync_sanity_counts().unwrap(),
        b.col.sync_sanity_counts().unwrap()
    );
    assert_eq!(a.sync(&server), SyncOutcome::NoChanges);
}

#[test]
fn schema_change_requires_a_user_choice_then_full_syncs() {
    let server = Server::start();
    let (mut a, mut b, nt) = two_devices(&server);

    a.clock.advance_secs(5);
    let mut notetype = a.col.get_notetype(nt).unwrap().unwrap();
    notetype.fields.push(NoteField {
        name: "Extra".into(),
        ..NoteField::default()
    });
    a.col.update_notetype(notetype).unwrap();
    // Both sides have content: never resolved automatically (§6).
    assert_eq!(
        a.sync(&server),
        SyncOutcome::FullSyncRequired(FullSyncReason::SchemaChanged)
    );
    a.full(&server, FullSyncDirection::Upload);
    assert!(!a.col.sync_has_pending().unwrap());
    assert_eq!(a.sync(&server), SyncOutcome::NoChanges);

    let b_note = add_note(&mut b.col, nt, "lost on download");
    assert_eq!(
        b.sync(&server),
        SyncOutcome::FullSyncRequired(FullSyncReason::SchemaChanged)
    );
    b.full(&server, FullSyncDirection::Download);
    // A backup of B's own copy was made before it was replaced.
    // P08.05 backup API: one `.colpkg` for B's first (empty-collection) download, one for this
    // download, which holds `b_note`.
    let backups = jade_core::backup::list_backups(&b.dir.join("backups")).unwrap();
    assert_eq!(backups.len(), 2, "{backups:?}");
    assert!(backups.iter().all(|info| info.size_bytes > 0));
    assert_eq!(front(&b.col, b_note), None);
    assert_eq!(b.col.get_notetype(nt).unwrap().unwrap().fields.len(), 3);
    assert_eq!(b.sync(&server), SyncOutcome::NoChanges);

    // Incremental sync works again on both.
    let n = add_note(&mut b.col, nt, "after full");
    assert_eq!(b.sync(&server), SyncOutcome::Success);
    assert_eq!(a.sync(&server), SyncOutcome::Success);
    assert_eq!(front(&a.col, n).as_deref(), Some("after full"));
}

/// Fails the first request to `path`, then behaves.
struct FailOnce {
    inner: HttpTransport,
    path: &'static str,
    tripped: Mutex<bool>,
}

impl SyncTransport for FailOnce {
    fn send(&self, request: SyncRequest) -> Result<SyncResponse, AppError> {
        let mut tripped = self.tripped.lock().unwrap();
        if !*tripped && request.path.starts_with(self.path) {
            *tripped = true;
            return Err(AppError::io("simulated network failure"));
        }
        drop(tripped);
        self.inner.send(request)
    }
}

#[test]
fn interrupted_sync_changes_neither_side_and_recovers() {
    let server = Server::start();
    let (mut a, mut b, nt) = two_devices(&server);
    let from_b = add_note(&mut b.col, nt, "from b");
    b.sync(&server);
    // Note ids come from the clock: keep A's well apart from B's.
    a.clock.advance_secs(100);

    for step in [ep::SYNC_CHUNK, ep::SYNC_SANITY, ep::SYNC_FINISH] {
        a.clock.advance_secs(1);
        let mine = add_note(&mut a.col, nt, step);
        let usn_before = a.col.last_sync_usn().unwrap();
        let server_before = server.open().sync_sanity_counts().unwrap();
        let failing = FailOnce {
            inner: HttpTransport::new(&server.auth.endpoint).unwrap(),
            path: step,
            tripped: Mutex::new(false),
        };
        let err = a.sync_via(&failing, &server).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::Io, "{step}");
        // Client rolled back: nothing from the server applied, own change still pending.
        assert_eq!(a.col.last_sync_usn().unwrap(), usn_before);
        assert!(a.col.sync_has_pending().unwrap());
        if step == ep::SYNC_CHUNK {
            assert_eq!(front(&a.col, from_b), None);
        }
        // Server discarded the session (abort was sent; nothing committed).
        assert_eq!(server.open().sync_sanity_counts().unwrap(), server_before);
        assert_eq!(front(&server.open(), mine), None);
        // And the next attempt goes through.
        assert_eq!(a.sync(&server), SyncOutcome::Success, "{step}");
        assert_eq!(front(&server.open(), mine).as_deref(), Some(step));
        assert_eq!(front(&a.col, from_b).as_deref(), Some("from b"));
    }
}

fn write(dir: &Path, name: &str, data: &[u8]) {
    std::fs::create_dir_all(dir).unwrap();
    std::fs::write(dir.join(name), data).unwrap();
}

#[test]
fn media_add_delete_and_conflict() {
    let server = Server::start();
    let (mut a, mut b, _) = two_devices(&server);

    write(&a.media_dir(), "pic.png", b"one");
    write(&a.media_dir(), "snd.mp3", b"sound");
    a.media(&server);
    assert_eq!(a.col.dirty_media_count().unwrap(), 0);
    b.media(&server);
    assert_eq!(
        std::fs::read(b.media_dir().join("pic.png")).unwrap(),
        b"one"
    );
    assert_eq!(b.col.dirty_media_count().unwrap(), 0);

    // Deletion on B reaches A.
    std::fs::remove_file(b.media_dir().join("snd.mp3")).unwrap();
    b.media(&server);
    a.media(&server);
    assert!(!a.media_dir().join("snd.mp3").exists());
    // MEDIA-SYNC-TRASH: the deleted file is kept in A's media trash, as Anki does.
    assert_eq!(
        std::fs::read(
            a.media_dir()
                .with_file_name("collection.media.trash")
                .join("snd.mp3")
        )
        .unwrap(),
        b"sound"
    );

    // Both change pic.png: the server's (first synced) wins; the loser is kept renamed.
    write(&a.media_dir(), "pic.png", b"a version");
    write(&b.media_dir(), "pic.png", b"b version");
    a.media(&server);
    b.media(&server);
    assert_eq!(
        std::fs::read(b.media_dir().join("pic.png")).unwrap(),
        b"a version"
    );
    let kept: Vec<String> = std::fs::read_dir(b.media_dir())
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .filter(|n| n.starts_with("pic-"))
        .collect();
    assert_eq!(kept.len(), 1, "{kept:?}");
    assert_eq!(
        std::fs::read(b.media_dir().join(&kept[0])).unwrap(),
        b"b version"
    );
    // The renamed copy was uploaded and reaches A.
    a.media(&server);
    assert_eq!(
        std::fs::read(a.media_dir().join(&kept[0])).unwrap(),
        b"b version"
    );
}

#[test]
fn bad_token_is_an_auth_error_and_never_echoed() {
    let server = Server::start();
    let mut a = Device::new(&server, "a");
    let auth = SyncAuth {
        access_token: "not-a-real-token-xyz".into(),
        ..server.auth.clone()
    };
    let err = a
        .col
        .sync_collection(&auth, &JobContext::none())
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::SyncAuth);
    assert!(!format!("{err:?}").contains("not-a-real-token-xyz"));
    assert!(!format!("{auth:?}").contains("not-a-real-token-xyz"));
}

// ---- SYNC-API (CCR-27): typed reasons, register, whoami, full-sync summary ----

use jade_core::sync_client::reason::{self, reason_of};
use jade_core::sync_client::{StoredSyncAuth, SyncAuthStore, SyncIdentity, account};

#[derive(Default)]
struct MemStore(Mutex<Option<StoredSyncAuth>>);

impl SyncAuthStore for MemStore {
    fn load(&self) -> Result<Option<StoredSyncAuth>, AppError> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn save(&self, stored: &StoredSyncAuth) -> Result<(), AppError> {
        *self.0.lock().unwrap() = Some(stored.clone());
        Ok(())
    }
    fn clear(&self) -> Result<(), AppError> {
        *self.0.lock().unwrap() = None;
        Ok(())
    }
}

#[test]
fn register_signs_in_and_whoami_never_returns_secrets() {
    let server = Server::start();
    let store = MemStore::default();
    assert_eq!(account::sync_whoami(&store).unwrap(), None);
    account::sync_register(&store, &server.auth.endpoint, "new@user.io", PASSWORD).unwrap();
    let who = account::sync_whoami(&store).unwrap().unwrap();
    assert_eq!(
        who,
        SyncIdentity {
            server_url: server.auth.endpoint.clone(),
            username: "new@user.io".into()
        }
    );
    let json = serde_json::to_string(&who).unwrap();
    assert!(json.contains("serverUrl"));
    assert!(!json.contains("token"));
    // The stored tokens work: a sync succeeds.
    let stored = store.load().unwrap().unwrap();
    let mut dev = Device::new(&server, "reg");
    dev.col
        .sync_collection(&stored.auth, &JobContext::none())
        .unwrap();
    // Registering the same name again fails, and logging in works.
    assert!(
        account::sync_register(&store, &server.auth.endpoint, "new@user.io", PASSWORD).is_err()
    );
    let other = MemStore::default();
    account::sync_login(&other, &server.auth.endpoint, "new@user.io", PASSWORD).unwrap();
    assert!(account::sync_whoami(&other).unwrap().is_some());
}

#[test]
fn typed_reasons_for_auth_weak_password_and_network() {
    let server = Server::start();
    let store = MemStore::default();
    let err = account::sync_login(&store, &server.auth.endpoint, "a@b.c", "wrong password!!")
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::SyncAuth);
    assert_eq!(reason_of(&err), Some(reason::AUTH_FAILED));
    assert_eq!(account::sync_whoami(&store).unwrap(), None);

    let err = account::sync_register(&store, &server.auth.endpoint, "x@y.z", "short").unwrap_err();
    assert_eq!(reason_of(&err), Some(reason::WEAK_PASSWORD));

    let err = account::sync_login(&store, "http://127.0.0.1:1", "a@b.c", PASSWORD).unwrap_err();
    assert_eq!(reason_of(&err), Some(reason::NETWORK));

    let mut dev = Device::new(&server, "r");
    let bad = SyncAuth {
        access_token: "nope".into(),
        ..server.auth.clone()
    };
    let err = dev
        .col
        .sync_collection(&bad, &JobContext::none())
        .unwrap_err();
    assert_eq!(reason_of(&err), Some(reason::AUTH_FAILED));
}

/// Answers every request with a fixed status and body.
struct Canned(u16, &'static str);

impl SyncTransport for Canned {
    fn send(&self, _: SyncRequest) -> Result<SyncResponse, AppError> {
        Ok(SyncResponse {
            status: self.0,
            content_encoding: None,
            body: self.1.as_bytes().to_vec(),
        })
    }
}

#[test]
fn server_too_old_busy_and_full_sync_are_typed() {
    let server = Server::start();
    let mut dev = Device::new(&server, "c");
    let job = JobContext::none();
    let mut run = |t: &Canned| {
        dev.col
            .sync_collection_with(t, &server.auth, &job)
            .unwrap_err()
    };
    let err = run(&Canned(
        426,
        r#"{"error":{"kind":"invalid","message":"unsupported version"}}"#,
    ));
    assert_eq!(reason_of(&err), Some(reason::SERVER_TOO_OLD));
    // Even without a parseable body.
    let err = run(&Canned(426, "upgrade"));
    assert_eq!(reason_of(&err), Some(reason::SERVER_TOO_OLD));
    let err = run(&Canned(
        409,
        r#"{"error":{"kind":"conflict","message":"a sync is running"}}"#,
    ));
    assert_eq!(reason_of(&err), Some(reason::BUSY));
    let err = run(&Canned(
        409,
        r#"{"error":{"kind":"full_sync_required","message":"x","reason":"schema_changed"}}"#,
    ));
    assert_eq!(reason_of(&err), Some(reason::CONFLICT_FULL_SYNC_REQUIRED));
    assert_eq!(err.kind, AppErrorKind::SyncConflict);
}

#[test]
fn full_sync_summary_shows_both_sides() {
    let server = Server::start();
    let mut a = Device::new(&server, "a");
    let nt = basic(&mut a.col);
    add_note(&mut a.col, nt, "one");
    add_note(&mut a.col, nt, "two");
    let before = a.col.full_sync_summary(&server.auth).unwrap();
    assert_eq!((before.local.notes, before.local.cards), (2, 2));
    assert_eq!((before.server.notes, before.server.cards), (0, 0));
    assert_eq!(before.local_last_sync, None);
    assert_eq!(a.sync(&server), SyncOutcome::Success);
    // Another device with its own content sees both sides.
    let mut b = Device::new(&server, "b");
    b.clock.advance_secs(5);
    let nt_b = basic(&mut b.col);
    add_note(&mut b.col, nt_b, "mine");
    let summary = b.col.full_sync_summary(&server.auth).unwrap();
    assert_eq!(summary.local.notes, 1);
    assert_eq!(summary.server.notes, 2);
    assert_eq!(summary.server.cards, 2);
    assert!(summary.server_modified > 0);
    // Reading the summary changed nothing on the server.
    assert_eq!(server.open().sync_sanity_counts().unwrap().notes, 2);
    let after_a = a.col.full_sync_summary(&server.auth).unwrap();
    assert!(after_a.local_last_sync.is_some());
}

// ---- WIRE-CMD-SYNC: the shell's command sequence over the file-backed session store ----

#[test]
fn shell_flow_register_login_sync_whoami_logout_clears_the_store() {
    use jade_core::sync_client::FileAuthStore;
    let server = Server::start();
    let endpoint = &server.auth.endpoint;
    let profile = server.dir.join("profile");
    std::fs::create_dir_all(&profile).unwrap();
    let store = FileAuthStore::new(&profile);

    assert_eq!(account::sync_whoami(&store).unwrap(), None);
    account::sync_register(&store, endpoint, "shell@user.io", PASSWORD).unwrap();
    // Sign out and back in, as the UI would.
    store.clear().unwrap();
    account::sync_login(&store, endpoint, "shell@user.io", PASSWORD).unwrap();

    let stored = store.load().unwrap().unwrap();
    let mut dev = Device::new(&server, "shell");
    let nt = basic(&mut dev.col);
    add_note(&mut dev.col, nt, "synced from the shell");
    let outcome = dev
        .col
        .sync_collection(&stored.auth, &JobContext::none())
        .unwrap();
    assert_eq!(outcome, SyncOutcome::Success);
    dev.col
        .sync_media(&stored.auth, &JobContext::none())
        .unwrap();

    let who = account::sync_whoami(&store).unwrap().unwrap();
    assert_eq!(who.username, "shell@user.io");
    let json = serde_json::to_string(&who).unwrap();
    assert!(!json.contains(&stored.auth.access_token));
    assert!(!json.contains(&stored.auth.refresh_token));

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(store.path())
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600);
    }
    store.clear().unwrap();
    assert!(!store.path().exists());
    assert_eq!(account::sync_whoami(&store).unwrap(), None);
}

// ---- WIN-SYNC-ABORT: a refusal sent before the body was read still reaches the client ----

#[test]
fn refused_requests_still_get_their_reply() {
    let server = Server::start();
    let transport = HttpTransport::new(&server.auth.endpoint).unwrap();
    // Far more than the socket buffers hold, so the server refuses while most of it is unread.
    let body = vec![0x55u8; 32 * 1024 * 1024];
    let upload = |bearer: Option<String>| {
        transport.send(SyncRequest {
            method: "POST",
            path: ep::SYNC_UPLOAD.into(),
            body: body.clone(),
            content_type: Some(jade_sync_types::codec::CONTENT_TYPE_ZSTD),
            content_encoding: None,
            bearer,
        })
    };
    // Refused from the headers alone.
    let anonymous = upload(None).expect("the 401 reply was lost");
    assert_eq!(anonymous.status, 401);
    // Refused after the first bytes: not a zstd stream.
    let garbage = upload(Some(server.auth.access_token.clone())).expect("the 400 reply was lost");
    assert_eq!(garbage.status, 400);
}

// ---- SYNC-EXPECT-CONTINUE: refusals of big bodies reach the client without the body ----

/// `host:port` of a server endpoint.
fn addr(server: &Server) -> String {
    server
        .auth
        .endpoint
        .strip_prefix("http://")
        .unwrap()
        .to_owned()
}

/// Sends `head` (no body) and returns everything the server sends before it closes or 10 s
/// pass, and whether it closed.
fn raw_reply(server: &Server, head: &str) -> (String, bool) {
    use std::io::{Read, Write};
    let mut stream = std::net::TcpStream::connect(addr(server)).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    stream.write_all(head.as_bytes()).unwrap();
    let mut got = Vec::new();
    // A timeout leaves what arrived in `got`; the assertions say what was missing.
    let closed = stream.read_to_end(&mut got).is_ok();
    (String::from_utf8_lossy(&got).into_owned(), closed)
}

/// Each body-limited route group refuses an oversized `Content-Length` from the headers, with
/// the JSON quota error, before the body is polled, so hyper never sends `100 Continue` and an
/// `Expect` client never uploads the body.
#[test]
fn oversized_content_length_is_refused_before_100_continue() {
    let server = Server::start();
    let token = server.auth.access_token.clone();
    let cases = [
        (ep::AUTH_LOGIN, 1024 * 1024u64),
        (ep::SYNC_META, 512 * 1024 * 1024),
        (ep::SYNC_UPLOAD, 3 * 1024 * 1024 * 1024),
        (ep::MEDIA_UPLOAD, 200 * 1024 * 1024),
    ];
    for (path, length) in cases {
        // No `Connection: close`, as ureq sends it.
        let (reply, closed) = raw_reply(
            &server,
            &format!(
                "POST {path} HTTP/1.1\r\nHost: x\r\n\
                 X-Jade-Sync-Version: 1\r\nAuthorization: Bearer {token}\r\n\
                 Content-Type: application/json\r\nContent-Length: {length}\r\n\
                 Expect: 100-continue\r\n\r\n"
            ),
        );
        assert!(reply.starts_with("HTTP/1.1 413"), "{path}: {reply:?}");
        assert!(reply.contains("\"kind\":\"quota\""), "{path}: {reply:?}");
        // ureq 3.4.2 only notices a refusal sent during its 100-continue wait once the server
        // closes, so the server must close rather than wait for the body.
        assert!(closed, "{path}: the server kept the connection open");
    }
}

/// An error hyper writes itself (here 431, headers too large) while the client is still
/// sending: hyper's own shutdown path must linger too, or the reply is lost to a reset.
#[test]
fn hyper_error_replies_still_reach_an_uploading_client() {
    use std::io::{Read, Write};
    let server = Server::start();
    let mut stream = std::net::TcpStream::connect(addr(&server)).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    let mut writer = stream.try_clone().unwrap();
    let uploader = std::thread::spawn(move || -> std::io::Result<()> {
        // Far past hyper's header buffer (~400 KiB), then more, as an upload would.
        writer.write_all(b"POST /v1/sync/upload HTTP/1.1\r\nHost: x\r\nX-Pad: ")?;
        let pad = vec![b'a'; 1024 * 1024];
        for _ in 0..32 {
            writer.write_all(&pad)?;
        }
        Ok(())
    });
    // Like a real client: read the reply only once the upload is done. A reset fails the
    // upload (and, on Windows, also discards the reply), which `HttpTransport` reports as a
    // connection error instead of the server's answer.
    let upload = uploader.join().unwrap();
    let mut got = Vec::new();
    let _ = stream.read_to_end(&mut got);
    let reply = String::from_utf8_lossy(&got);
    assert!(upload.is_ok(), "upload reset: {upload:?}; reply {reply:?}");
    assert!(reply.starts_with("HTTP/1.1 431"), "{reply:?}");
}

/// 80 MiB bodies are beyond the 64 MiB the lingering close drains, so without
/// `Expect: 100-continue` these replies are lost to a reset.
///
/// On Windows the client sends no `Expect` (SYNC_PROTOCOL §2, known limit): the body goes out,
/// and the refusal either arrives or is lost to the reset as a connection error. Both outcomes
/// are accepted there and the test output says which one happened.
#[test]
fn refusals_of_80_mib_bodies_reach_the_client() {
    let upload = |server: &Server, bearer: Option<String>| {
        HttpTransport::new(&server.auth.endpoint)
            .unwrap()
            .send(SyncRequest {
                method: "POST",
                path: ep::SYNC_UPLOAD.into(),
                // Each request owns its 80 MiB: no clone of a shared body.
                body: vec![0x55u8; 80 * 1024 * 1024],
                content_type: Some(jade_sync_types::codec::CONTENT_TYPE_ZSTD),
                content_encoding: None,
                bearer,
            })
    };
    // Under the size cap, refused by auth.
    let roomy = Server::start();
    let anonymous = upload(&roomy, None);
    // Over the size cap (checked before auth).
    let tight = Server::start_with(|c| c.max_collection_bytes = 1024 * 1024);
    let token = Some(tight.auth.access_token.clone());
    let too_big = upload(&tight, token);
    // Printed on every OS (to stderr, shown on a passing run by the nextest override for this
    // test), so the CI log says which outcome each platform saw.
    let os = std::env::consts::OS;
    for (what, reply) in [("401", &anonymous), ("413", &too_big)] {
        match reply {
            Ok(reply) => eprintln!("{os}: the {what} refusal arrived (status {})", reply.status),
            Err(err) => eprintln!("{os}: the {what} refusal was lost: {err:?}"),
        }
    }
    if cfg!(windows) {
        for (reply, status) in [(&anonymous, 401), (&too_big, 413)] {
            match reply {
                Ok(reply) => assert_eq!(reply.status, status),
                // Lost to the reset (known limit).
                Err(err) => assert_eq!(err.kind, AppErrorKind::Io, "{err:?}"),
            }
        }
        return;
    }
    let anonymous = anonymous.expect("the 401 reply was lost");
    assert_eq!(anonymous.status, 401);
    let too_big = too_big.expect("the 413 reply was lost");
    assert_eq!(too_big.status, 413);
    let error: serde_json::Value = serde_json::from_slice(&too_big.body).unwrap();
    assert_eq!(error["error"]["kind"], "quota");
}

// ---- SYNC-EXPECT-FOLLOW: the media JSON routes take small bodies only --------------------

/// Sends `head` and returns the first response head the server sends (up to the blank line),
/// or what arrived before the server closed or 10 s passed.
fn first_reply_head(server: &Server, head: &str) -> String {
    use std::io::{Read, Write};
    let mut stream = std::net::TcpStream::connect(addr(server)).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    stream.write_all(head.as_bytes()).unwrap();
    let mut got = Vec::new();
    let mut byte = [0u8; 1];
    while !got.ends_with(b"\r\n\r\n") {
        match stream.read(&mut byte) {
            Ok(1) => got.push(byte[0]),
            _ => break,
        }
    }
    String::from_utf8_lossy(&got).into_owned()
}

/// `media/begin`, `changes`, `download` and `sanity` decode at most `max_auth_body_bytes`, so
/// they refuse a bigger declared body from the headers (no `100 Continue`, nothing buffered).
/// Only `media/upload` takes a zip batch.
#[test]
fn media_json_routes_refuse_bodies_over_the_auth_cap_from_the_headers() {
    let server = Server::start();
    let token = server.auth.access_token.clone();
    // Just over the 64 KiB auth cap, far under the 101 MiB upload cap.
    let length = 128 * 1024;
    for (method, path) in [
        ("POST", ep::MEDIA_BEGIN),
        ("GET", ep::MEDIA_CHANGES),
        ("POST", ep::MEDIA_DOWNLOAD),
        ("POST", ep::MEDIA_SANITY),
    ] {
        let (reply, closed) = raw_reply(
            &server,
            &format!(
                "{method} {path} HTTP/1.1\r\nHost: x\r\n\
                 X-Jade-Sync-Version: 1\r\nAuthorization: Bearer {token}\r\n\
                 Content-Type: application/json\r\nContent-Length: {length}\r\n\
                 Expect: 100-continue\r\n\r\n"
            ),
        );
        assert!(reply.starts_with("HTTP/1.1 413"), "{path}: {reply:?}");
        assert!(reply.contains("\"kind\":\"quota\""), "{path}: {reply:?}");
        assert!(closed, "{path}: the server kept the connection open");
    }
    // A media batch of 2 MiB is still welcome: the server asks for the body.
    let reply = first_reply_head(
        &server,
        &format!(
            "POST {} HTTP/1.1\r\nHost: x\r\n\
             X-Jade-Sync-Version: 1\r\nAuthorization: Bearer {token}\r\n\
             Content-Type: application/zip\r\nContent-Length: {}\r\n\
             Expect: 100-continue\r\n\r\n",
            ep::MEDIA_UPLOAD,
            2 * 1024 * 1024
        ),
    );
    assert!(reply.starts_with("HTTP/1.1 100"), "{reply:?}");
}

/// A chunked body declares no length; the media JSON routes stop reading it at the auth cap
/// instead of buffering up to the upload cap.
#[test]
fn chunked_media_requests_stop_at_the_auth_cap() {
    use std::io::{Read, Write};
    let server = Server::start();
    let token = server.auth.access_token.clone();
    let mut stream = std::net::TcpStream::connect(addr(&server)).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    stream
        .write_all(
            format!(
                "POST {} HTTP/1.1\r\nHost: x\r\n\
                 X-Jade-Sync-Version: 1\r\nAuthorization: Bearer {token}\r\n\
                 Content-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n",
                ep::MEDIA_DOWNLOAD
            )
            .as_bytes(),
        )
        .unwrap();
    // 1 MiB in 16 KiB chunks, and no final chunk: a server that buffers up to the upload cap
    // keeps waiting for more.
    let chunk = vec![b' '; 16 * 1024];
    for _ in 0..64 {
        stream
            .write_all(format!("{:x}\r\n", chunk.len()).as_bytes())
            .unwrap();
        stream.write_all(&chunk).unwrap();
        stream.write_all(b"\r\n").unwrap();
    }
    let mut got = Vec::new();
    // A timeout leaves what arrived in `got`; the assertion says what was missing.
    let _ = stream.read_to_end(&mut got);
    let reply = String::from_utf8_lossy(&got);
    assert!(reply.starts_with("HTTP/1.1 413"), "{reply:?}");
}

// ---- SYNC-EXPECT-FOLLOW-2a: every over-cap 413 is the JSON quota envelope -------------------

/// Sends a chunked body of 1 MiB (16 x 64 KiB chunks, no final chunk) to `path` and returns
/// everything the server sends before it closes or 10 s pass.
fn chunked_reply(server: &Server, path: &str, bearer: Option<&str>) -> String {
    use std::io::{Read, Write};
    let mut stream = std::net::TcpStream::connect(addr(server)).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    let auth = bearer.map_or(String::new(), |t| format!("Authorization: Bearer {t}\r\n"));
    stream
        .write_all(
            format!(
                "POST {path} HTTP/1.1\r\nHost: x\r\nX-Jade-Sync-Version: 1\r\n{auth}\
                 Content-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n"
            )
            .as_bytes(),
        )
        .unwrap();
    let chunk = vec![b' '; 64 * 1024];
    for _ in 0..16 {
        // The server may refuse and close before all of it is sent.
        if stream
            .write_all(format!("{:x}\r\n", chunk.len()).as_bytes())
            .and_then(|()| stream.write_all(&chunk))
            .and_then(|()| stream.write_all(b"\r\n"))
            .is_err()
        {
            break;
        }
    }
    let mut got = Vec::new();
    // A timeout leaves what arrived in `got`; the assertions say what was missing.
    let _ = stream.read_to_end(&mut got);
    String::from_utf8_lossy(&got).into_owned()
}

/// A chunked body declares no length, so it is cut off only once the handler reads past the
/// cap. That `413` comes from the body reader, not from our header check, and must still be
/// the JSON `quota` error the client parses (SYNC_PROTOCOL §2), on a bearer route and on an
/// auth route. (`media/begin` never reads its body, so `media/download` stands in for the
/// bearer routes.)
#[test]
fn chunked_bodies_over_the_cap_get_the_quota_envelope() {
    let server = Server::start();
    let token = server.auth.access_token.clone();
    for (path, bearer) in [
        (ep::MEDIA_DOWNLOAD, Some(token.as_str())),
        (ep::AUTH_LOGIN, None),
    ] {
        let reply = chunked_reply(&server, path, bearer);
        assert!(reply.starts_with("HTTP/1.1 413"), "{path}: {reply:?}");
        assert!(
            reply
                .to_ascii_lowercase()
                .contains("content-type: application/json"),
            "{path}: {reply:?}"
        );
        let body = &reply[reply.find("\r\n\r\n").unwrap() + 4..];
        let error: serde_json::Value = serde_json::from_str(body)
            .unwrap_or_else(|e| panic!("{path}: body is not JSON ({e}): {reply:?}"));
        assert_eq!(error["error"]["kind"], "quota", "{path}: {reply:?}");
        assert_eq!(
            error["error"]["message"], "request body is larger than allowed",
            "{path}: {reply:?}"
        );
    }
}
