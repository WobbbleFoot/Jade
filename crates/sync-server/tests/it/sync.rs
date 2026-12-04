//! Incremental sync against a real server on 127.0.0.1:0 (P13.03, SYNC_PROTOCOL §4.1–§4.2).
//!
//! Clients are `jade-core` collections driven through the protocol by a small test driver
//! (the real client engine is P13.06). The server collection is seeded the way a full sync
//! would leave it: built on the server, then copied to each device.

#![allow(clippy::unwrap_used)]

use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use super::support::wait_until_async;
use jade_core::Collection;
use jade_core::collection::CollectionBuilder;
use jade_core::ids::{DeckId, NoteId, NotetypeId};
use jade_core::notetype::{
    CardTemplate, CardTemplateConfig, NoteField, Notetype, NotetypeConfig, NotetypeKind,
};
use jade_core::sync_client::engine::Changed;
use jade_core::time::FixedClock;
use jade_sync_server::app::AppState;
use jade_sync_server::{Config, serve};
use jade_sync_types::codec::{DEFAULT_MAX_JSON_BYTES, decode_json};
use jade_sync_types::endpoints as ep;
use jade_sync_types::{
    Chunk, ErrorResponse, FinishResponse, FullSyncReason, MetaResponse, SanityResponse,
    SmallResponse, StartResponse, SyncDecision, VERSION_HEADER,
};
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const T0: i64 = 1_710_000_000;
const PASSWORD: &str = "correct horse battery";

fn scratch() -> PathBuf {
    static N: AtomicU32 = AtomicU32::new(0);
    let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!(
        "sync-it-{}-{}",
        std::process::id(),
        N.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

struct Reply {
    status: u16,
    body: Vec<u8>,
    zstd: bool,
}

impl Reply {
    fn parse<T: DeserializeOwned>(&self) -> T {
        assert!(
            self.status == 200,
            "status {}: {}",
            self.status,
            String::from_utf8_lossy(&self.body)
        );
        decode_json(
            &self.body,
            self.zstd.then_some("zstd"),
            DEFAULT_MAX_JSON_BYTES,
        )
        .unwrap()
    }
    fn error(&self) -> ErrorResponse {
        serde_json::from_slice(&self.body).unwrap()
    }
}

/// A one-request-per-connection HTTP/1.1 client (no extra dependencies).
#[derive(Clone)]
struct Http {
    addr: std::net::SocketAddr,
    token: Option<String>,
}

impl Http {
    async fn send(&self, method: &str, path: &str, body: Option<&Value>) -> Reply {
        let body = body.map(|b| b.to_string()).unwrap_or_default();
        self.send_bytes(method, path, body.as_bytes(), "application/json")
            .await
    }

    async fn send_bytes(&self, method: &str, path: &str, body: &[u8], ctype: &str) -> Reply {
        let mut head = format!(
            "{method} {path} HTTP/1.1\r\nHost: test\r\nConnection: close\r\n{VERSION_HEADER}: 1\r\n\
             Content-Type: {ctype}\r\nContent-Length: {}\r\n",
            body.len()
        );
        if let Some(token) = &self.token {
            head.push_str(&format!("Authorization: Bearer {token}\r\n"));
        }
        head.push_str("\r\n");
        let mut stream = tokio::net::TcpStream::connect(self.addr).await.unwrap();
        stream.write_all(head.as_bytes()).await.unwrap();
        stream.write_all(body).await.unwrap();
        let mut raw = Vec::new();
        stream.read_to_end(&mut raw).await.unwrap();
        let split = raw.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
        let headers = String::from_utf8_lossy(&raw[..split]).to_lowercase();
        let status = headers[9..12].parse().unwrap();
        assert!(!headers.contains("transfer-encoding: chunked"), "{headers}");
        Reply {
            status,
            body: raw[split + 4..].to_vec(),
            zstd: headers.contains("content-encoding: zstd"),
        }
    }

    async fn post(&self, path: &str, body: Value) -> Reply {
        self.send("POST", path, Some(&body)).await
    }
}

struct Server {
    http: Http,
    data_dir: PathBuf,
    _stop: tokio::sync::oneshot::Sender<()>,
}

impl Server {
    async fn start(idle: Duration) -> Self {
        Self::start_with(idle, None).await
    }

    async fn start_with(idle: Duration, quota: Option<u64>) -> Self {
        let data_dir = scratch();
        let mut config = Config::for_tests(data_dir.clone());
        config.sync_idle_timeout = idle;
        config.quota_bytes = quota;
        let state = AppState::with_system_clock(config).unwrap();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
        tokio::spawn(serve(state, listener, async {
            let _ = stopped.await;
        }));
        let mut http = Http { addr, token: None };
        let tokens: Value = http
            .post(
                ep::AUTH_REGISTER,
                json!({"email": "a@b.c", "password": PASSWORD}),
            )
            .await
            .parse();
        http.token = Some(tokens["access_token"].as_str().unwrap().to_owned());
        Server {
            http,
            data_dir,
            _stop: stop,
        }
    }

    fn collection_path(&self) -> PathBuf {
        self.data_dir.join("users/1/collection.db")
    }

    fn open(&self) -> Collection {
        CollectionBuilder::new(self.collection_path())
            .build()
            .unwrap()
    }
}

fn add_basic(col: &mut Collection) -> NotetypeId {
    let nt = Notetype {
        name: "Basic".into(),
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

struct Device {
    col: Collection,
    clock: FixedClock,
    last_sync_usn: i32,
}

/// Seeds the server collection (as a full upload would) and returns the notetype; devices are
/// copies of it (as a full download would leave them).
fn seed(server: &Server) -> NotetypeId {
    let path = server.collection_path();
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    let mut col = CollectionBuilder::new(&path).build().unwrap();
    let nt = add_basic(&mut col);
    col.sync_stamp_pending(1).unwrap();
    col.sync_finish_server(2).unwrap();
    col.close().unwrap();
    nt
}

fn device(server: &Server, name: &str) -> Device {
    let path = server.data_dir.join(format!("{name}.db"));
    std::fs::copy(server.collection_path(), &path).unwrap();
    let clock = FixedClock::at_secs(T0);
    Device {
        col: CollectionBuilder::new(&path)
            .clock(Arc::new(clock.clone()))
            .build()
            .unwrap(),
        clock,
        last_sync_usn: 1,
    }
}

fn meta_body(dev: &Device) -> Value {
    let m = dev.col.sync_meta().unwrap();
    json!({
        "client_version": "test",
        "scm": m.schema_modified,
        "mod": m.modified,
        "last_sync_usn": dev.last_sync_usn,
        "empty": m.empty,
        "pending_changes": true,
    })
}

/// One incremental sync over HTTP. Returns the sanity response.
async fn sync(dev: &mut Device, http: &Http) -> SanityResponse {
    let meta: MetaResponse = http.post(ep::SYNC_META, meta_body(dev)).await.parse();
    assert_eq!(meta.decision, SyncDecision::Incremental);
    let start: StartResponse = http
        .post(ep::SYNC_START, json!({"last_sync_usn": dev.last_sync_usn}))
        .await
        .parse();
    let sid = start.session_id.clone();
    let cli = jade_core::sync_client::engine::ApplyContext {
        side: jade_sync_types::conflict::Side::Client,
        last_sync_usn: dev.last_sync_usn,
        stamp: None,
    };
    let col = &mut dev.col;
    col.sync_apply_graves(&start.server_graves, None).unwrap();
    let graves = col.sync_graves(Changed::Pending).unwrap();
    let _: Value = http
        .post(
            ep::SYNC_GRAVES,
            json!({"session_id": sid, "graves": graves}),
        )
        .await
        .parse();
    let small = col.sync_small_changes(Changed::Pending).unwrap();
    let server_small: SmallResponse = http
        .post(ep::SYNC_SMALL, json!({"session_id": sid, "changes": small}))
        .await
        .parse();
    col.sync_apply_small(&server_small.changes, &cli).unwrap();
    let mine = col.sync_changed_ids(Changed::Pending).unwrap();
    let mut seq = 0;
    loop {
        let chunk: Chunk = http
            .send(
                "GET",
                &format!("{}?session_id={sid}&seq={seq}", ep::SYNC_CHUNK),
                None,
            )
            .await
            .parse();
        col.sync_apply_chunk(&chunk, &cli).unwrap();
        if chunk.done {
            break;
        }
        seq += 1;
    }
    for seq in 0..mine.chunk_count() {
        let chunk = col.sync_chunk(&mine, seq).unwrap();
        let _: Value = http
            .post(ep::SYNC_CHUNK, json!({"session_id": sid, "chunk": chunk}))
            .await
            .parse();
    }
    let counts = col.sync_sanity_counts().unwrap();
    let sanity: SanityResponse = http
        .post(
            ep::SYNC_SANITY,
            json!({"session_id": sid, "counts": counts}),
        )
        .await
        .parse();
    if sanity != SanityResponse::Ok {
        return sanity;
    }
    let fin: FinishResponse = http
        .post(ep::SYNC_FINISH, json!({"session_id": sid}))
        .await
        .parse();
    col.sync_stamp_pending(fin.new_usn).unwrap();
    dev.last_sync_usn = fin.new_usn;
    sanity
}

#[tokio::test(flavor = "multi_thread")]
async fn two_clients_converge_on_different_and_same_objects() {
    let server = Server::start(Duration::from_secs(60)).await;
    let nt = seed(&server);
    let mut a = device(&server, "a");
    let mut b = device(&server, "b");
    let http = server.http.clone();

    let na = add_note(&mut a.col, nt, "from a");
    // Ids come from the clock; real devices never share one.
    b.clock.advance_secs(1);
    let nb = add_note(&mut b.col, nt, "from b");
    sync(&mut a, &http).await;
    sync(&mut b, &http).await;
    sync(&mut a, &http).await;
    for col in [&a.col, &b.col, &server.open()] {
        assert_eq!(front(col, na).as_deref(), Some("from a"));
        assert_eq!(front(col, nb).as_deref(), Some("from b"));
    }

    // Same note edited on both: the newer mtime wins everywhere.
    a.clock.advance_secs(100);
    let mut note = a.col.get_note(na).unwrap().unwrap();
    note.fields[0] = "a edit".into();
    a.col.update_note(&mut note).unwrap();
    b.clock.advance_secs(200);
    let mut note = b.col.get_note(na).unwrap().unwrap();
    note.fields[0] = "b edit (newer)".into();
    b.col.update_note(&mut note).unwrap();
    sync(&mut a, &http).await;
    sync(&mut b, &http).await;
    sync(&mut a, &http).await;
    for col in [&a.col, &b.col, &server.open()] {
        assert_eq!(front(col, na).as_deref(), Some("b edit (newer)"));
    }

    // Deletions travel as graves.
    b.col.remove_notes(&[nb]).unwrap();
    sync(&mut b, &http).await;
    sync(&mut a, &http).await;
    assert_eq!(front(&a.col, nb), None);
    assert_eq!(front(&server.open(), nb), None);
    assert_eq!(
        a.col.sync_sanity_counts().unwrap(),
        b.col.sync_sanity_counts().unwrap()
    );
}

async fn start_session(http: &Http, last: i32) -> String {
    let start: StartResponse = http
        .post(ep::SYNC_START, json!({"last_sync_usn": last}))
        .await
        .parse();
    start.session_id
}

/// True once a session can start, that is once the user's file lock is free; the probe session
/// is aborted at once. Replaces fixed sleeps that guessed how long a rollback takes.
async fn lock_becomes_free(http: &Http) -> bool {
    wait_until_async(Duration::from_secs(10), || async {
        let r = http.post(ep::SYNC_START, json!({"last_sync_usn": 1})).await;
        if r.status != 200 {
            return false;
        }
        let sid = r.parse::<StartResponse>().session_id;
        http.post(ep::SYNC_ABORT, json!({"session_id": sid})).await;
        true
    })
    .await
}

fn one_note_chunk(dev: &Device) -> Chunk {
    let ids = dev.col.sync_changed_ids(Changed::Pending).unwrap();
    dev.col.sync_chunk(&ids, 0).unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn abort_leaves_the_server_unchanged_and_releases_the_lock() {
    let server = Server::start(Duration::from_secs(60)).await;
    let nt = seed(&server);
    let mut a = device(&server, "a");
    add_note(&mut a.col, nt, "never lands");
    let before = server.open().sync_sanity_counts().unwrap();
    let http = server.http.clone();

    let sid = start_session(&http, 1).await;
    // A second session for the same user is refused while one runs.
    let busy = http.post(ep::SYNC_START, json!({"last_sync_usn": 1})).await;
    assert_eq!(
        (busy.status, busy.error().error.kind.as_str()),
        (409, "conflict")
    );
    let meta = http.post(ep::SYNC_META, meta_body(&a)).await;
    assert_eq!(meta.status, 409);

    let r = http
        .post(
            ep::SYNC_CHUNK,
            json!({"session_id": sid, "chunk": one_note_chunk(&a)}),
        )
        .await;
    assert_eq!(r.status, 200);
    let r = http.post(ep::SYNC_ABORT, json!({"session_id": sid})).await;
    assert_eq!(r.status, 200);
    // Abort is idempotent; the session is gone.
    assert_eq!(
        http.post(ep::SYNC_ABORT, json!({"session_id": sid}))
            .await
            .status,
        200
    );
    let r = http.post(ep::SYNC_FINISH, json!({"session_id": sid})).await;
    assert_eq!(r.status, 409);

    // Rolled back, and the lock is free again: abort releases it before replying (the
    // SYNC-FLAKE regression guard), so there is nothing to wait for.
    assert_eq!(server.open().sync_sanity_counts().unwrap(), before);
    sync(&mut a, &http).await;
    assert_eq!(
        server.open().sync_sanity_counts().unwrap().notes,
        before.notes + 1
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn sanity_mismatch_requires_a_full_sync() {
    let server = Server::start(Duration::from_secs(60)).await;
    let nt = seed(&server);
    let mut a = device(&server, "a");
    let http = server.http.clone();
    let before = server.open().sync_sanity_counts().unwrap();

    let sid = start_session(&http, 1).await;
    // The client "applied" a note the server never got.
    add_note(&mut a.col, nt, "only on the client");
    let counts = a.col.sync_sanity_counts().unwrap();
    let r: SanityResponse = http
        .post(
            ep::SYNC_SANITY,
            json!({"session_id": sid, "counts": counts}),
        )
        .await
        .parse();
    assert!(matches!(r, SanityResponse::Mismatch { server } if server == before));
    assert!(
        lock_becomes_free(&http).await,
        "session lock never released"
    );
    let meta: MetaResponse = http.post(ep::SYNC_META, meta_body(&a)).await.parse();
    assert_eq!(
        meta.decision,
        SyncDecision::FullSyncRequired {
            reason: FullSyncReason::SanityFailed
        }
    );
    assert_eq!(server.open().sync_sanity_counts().unwrap(), before);
}

#[tokio::test(flavor = "multi_thread")]
async fn out_of_order_chunks_end_the_session() {
    let server = Server::start(Duration::from_secs(60)).await;
    let nt = seed(&server);
    let mut a = device(&server, "a");
    add_note(&mut a.col, nt, "x");
    let http = server.http.clone();
    let sid = start_session(&http, 1).await;
    let mut chunk = one_note_chunk(&a);
    chunk.seq = 3;
    let r = http
        .post(ep::SYNC_CHUNK, json!({"session_id": sid, "chunk": chunk}))
        .await;
    assert_eq!(r.status, 409);
    let r = http.post(ep::SYNC_FINISH, json!({"session_id": sid})).await;
    assert_eq!(r.status, 409);
    // A retried chunk is harmless.
    assert!(
        lock_becomes_free(&http).await,
        "session lock never released"
    );
    let sid = start_session(&http, 1).await;
    let chunk = one_note_chunk(&a);
    for _ in 0..2 {
        let r = http
            .post(ep::SYNC_CHUNK, json!({"session_id": sid, "chunk": chunk}))
            .await;
        assert_eq!(r.status, 200);
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn idle_sessions_roll_back_and_unlock() {
    // The idle expiry is the behaviour under test, so this one keeps a real (short) timeout.
    let server = Server::start(Duration::from_millis(100)).await;
    let nt = seed(&server);
    let mut a = device(&server, "a");
    add_note(&mut a.col, nt, "x");
    let before = server.open().sync_sanity_counts().unwrap();
    let http = server.http.clone();
    let sid = start_session(&http, 1).await;
    let r = http
        .post(
            ep::SYNC_CHUNK,
            json!({"session_id": sid, "chunk": one_note_chunk(&a)}),
        )
        .await;
    assert_eq!(r.status, 200);
    // Wait for the expiry: a new session can only start once the idle one rolled back and
    // released the lock. (Finishing first would commit the note, so probe with `start`.)
    assert!(
        lock_becomes_free(&http).await,
        "idle session never released the lock"
    );
    let r = http.post(ep::SYNC_FINISH, json!({"session_id": sid})).await;
    assert_eq!(r.status, 409);
    assert_eq!(server.open().sync_sanity_counts().unwrap(), before);
    start_session(&http, 1).await;
}

/// FLAKE-SYNC-BUSY regression guard: the finish reply must only go out once the account's file
/// lock is free, so a client that syncs again right away (sync-on-close after a manual sync)
/// is never refused as "a sync is already running". No wait between the two on purpose.
#[tokio::test(flavor = "multi_thread")]
async fn next_sync_is_not_refused_busy_after_finish() {
    let server = Server::start(Duration::from_secs(60)).await;
    let nt = seed(&server);
    let mut a = device(&server, "a");
    let http = server.http.clone();
    add_note(&mut a.col, nt, "first");
    assert_eq!(sync(&mut a, &http).await, SanityResponse::Ok);
    let meta = http.post(ep::SYNC_META, meta_body(&a)).await;
    assert_eq!(meta.status, 200, "meta right after finish was refused");
}

#[tokio::test(flavor = "multi_thread")]
async fn first_sync_and_auth_rules() {
    let server = Server::start(Duration::from_secs(60)).await;
    let http = server.http.clone();
    let mut anon = http.clone();
    anon.token = None;
    let r = anon.post(ep::SYNC_START, json!({"last_sync_usn": 1})).await;
    assert_eq!(r.status, 401);
    let r = http.post(ep::SYNC_START, json!({"last_sync_usn": 0})).await;
    assert_eq!(r.error().error.reason, Some(FullSyncReason::FirstSync));
    // An empty client and an empty server have nothing to do.
    let meta: MetaResponse = http
        .post(
            ep::SYNC_META,
            json!({"client_version": "t", "scm": 0, "mod": 0, "last_sync_usn": 0,
                   "empty": true, "pending_changes": false}),
        )
        .await
        .parse();
    assert_eq!(meta.decision, SyncDecision::NoChanges);
    assert!(meta.empty);
}

// ---- Full sync (P13.04, SYNC_PROTOCOL §4.3) ----

/// A client collection file with one note (pending rows, as a client has before uploading),
/// zstd-compressed for upload.
fn client_upload(dir: &std::path::Path, front_text: &str) -> (Vec<u8>, NoteId) {
    let path = dir.join(format!("upload-{front_text}.db"));
    let _ = std::fs::remove_file(&path);
    let mut col = CollectionBuilder::new(&path)
        .clock(Arc::new(FixedClock::at_secs(T0)))
        .build()
        .unwrap();
    let nt = add_basic(&mut col);
    let note = add_note(&mut col, nt, front_text);
    col.close().unwrap();
    let bytes = jade_sync_types::codec::compress(&std::fs::read(&path).unwrap()).unwrap();
    (bytes, note)
}

async fn upload(http: &Http, bytes: &[u8]) -> Reply {
    http.send_bytes("POST", ep::SYNC_UPLOAD, bytes, "application/zstd")
        .await
}

#[tokio::test(flavor = "multi_thread")]
async fn upload_replaces_the_collection_and_download_round_trips() {
    let server = Server::start(Duration::from_secs(60)).await;
    seed(&server);
    let a = device(&server, "a");
    let http = server.http.clone();
    // A sanity failure is cleared by the upload.
    std::fs::write(server.data_dir.join("users/1/full_sync_required"), b"x").unwrap();

    let (bytes, note) = client_upload(&server.data_dir, "uploaded");
    let resp: jade_sync_types::FullUploadResponse = upload(&http, &bytes).await.parse();
    let col = server.open();
    assert_eq!(front(&col, note).as_deref(), Some("uploaded"));
    assert!(
        col.sync_changed_ids(Changed::Pending)
            .unwrap()
            .notes
            .is_empty(),
        "restamped"
    );
    assert!(col.sync_small_changes(Changed::Pending).unwrap().is_empty());
    let meta = col.sync_meta().unwrap();
    assert_eq!(
        (meta.usn, meta.schema_modified),
        (resp.server_usn + 1, resp.scm)
    );
    drop(col);
    assert!(server.data_dir.join("users/1/collection.prev.db").exists());
    assert!(!server.data_dir.join("users/1/full_sync_required").exists());
    assert!(
        !server
            .data_dir
            .join("users/1/collection.upload.tmp")
            .exists()
    );

    // Other devices must full-sync now.
    let meta: MetaResponse = http.post(ep::SYNC_META, meta_body(&a)).await.parse();
    assert_eq!(
        meta.decision,
        SyncDecision::FullSyncRequired {
            reason: FullSyncReason::SchemaChanged
        }
    );

    let r = http.send("GET", ep::SYNC_DOWNLOAD, None).await;
    assert_eq!(r.status, 200);
    let raw = zstd::stream::decode_all(&r.body[..]).unwrap();
    let path = server.data_dir.join("downloaded.db");
    std::fs::write(&path, raw).unwrap();
    let dl = CollectionBuilder::new(&path).build().unwrap();
    assert_eq!(front(&dl, note).as_deref(), Some("uploaded"));
    assert_eq!(dl.sync_meta().unwrap().schema_modified, resp.scm);
}

#[tokio::test(flavor = "multi_thread")]
async fn bad_uploads_are_rejected_and_change_nothing() {
    let server = Server::start(Duration::from_secs(60)).await;
    seed(&server);
    let http = server.http.clone();
    let before = std::fs::read(server.collection_path()).unwrap();

    let not_zstd = upload(&http, b"plain bytes").await;
    assert_eq!(
        (not_zstd.status, not_zstd.error().error.kind.as_str()),
        (400, "invalid")
    );
    let not_sqlite = jade_sync_types::codec::compress(b"definitely not sqlite").unwrap();
    assert_eq!(upload(&http, &not_sqlite).await.status, 400);
    // A valid SQLite file that isn't a collection.
    let path = server.data_dir.join("other.db");
    rusqlite::Connection::open(&path)
        .unwrap()
        .execute_batch("CREATE TABLE t (x)")
        .unwrap();
    let other = jade_sync_types::codec::compress(&std::fs::read(&path).unwrap()).unwrap();
    assert_eq!(upload(&http, &other).await.status, 400);
    // A truncated collection.
    let (bytes, _) = client_upload(&server.data_dir, "cut");
    let raw = zstd::stream::decode_all(&bytes[..]).unwrap();
    let cut = jade_sync_types::codec::compress(&raw[..raw.len() / 2]).unwrap();
    assert_eq!(upload(&http, &cut).await.status, 400);

    assert_eq!(std::fs::read(server.collection_path()).unwrap(), before);
    assert!(
        !server
            .data_dir
            .join("users/1/collection.upload.tmp")
            .exists()
    );
    assert!(!server.data_dir.join("users/1/collection.prev.db").exists());
}

#[tokio::test(flavor = "multi_thread")]
async fn uploads_over_quota_are_refused() {
    let server = Server::start_with(Duration::from_secs(60), Some(10_000)).await;
    seed(&server);
    let (bytes, _) = client_upload(&server.data_dir, "big");
    let r = upload(&server.http, &bytes).await;
    assert_eq!((r.status, r.error().error.kind.as_str()), (413, "quota"));
}

#[tokio::test(flavor = "multi_thread")]
async fn upload_aborts_a_running_session() {
    let server = Server::start(Duration::from_secs(60)).await;
    seed(&server);
    let http = server.http.clone();
    let sid = start_session(&http, 1).await;
    let (bytes, note) = client_upload(&server.data_dir, "wins");
    assert_eq!(upload(&http, &bytes).await.status, 200);
    let r = http.post(ep::SYNC_FINISH, json!({"session_id": sid})).await;
    assert_eq!(r.status, 409);
    assert_eq!(front(&server.open(), note).as_deref(), Some("wins"));
}

#[tokio::test(flavor = "multi_thread")]
async fn account_deletion_aborts_a_running_session() {
    let server = Server::start(Duration::from_secs(60)).await;
    seed(&server);
    let http = server.http.clone();
    let sid = start_session(&http, 1).await;
    let r = http
        .send("DELETE", ep::ACCOUNT, Some(&json!({"password": PASSWORD})))
        .await;
    assert_eq!(r.status, 200);
    assert!(!server.data_dir.join("users/1").exists());
    let r = http.post(ep::SYNC_FINISH, json!({"session_id": sid})).await;
    assert_ne!(r.status, 200);
}

// ---- SYNC-GRAVES: deleting a deck deletes its review history on every device -------------

fn review(col: &mut Collection, card: jade_core::ids::CardId, id: i64) {
    let mut entry = jade_core::revlog::RevlogEntry {
        id: jade_core::ids::RevlogId(id),
        card_id: card,
        button_chosen: 3,
        interval: 1,
        ease_factor: 2500,
        taken_millis: 1000,
        ..jade_core::revlog::RevlogEntry::default()
    };
    col.transact(jade_core::Op::AnswerCard, |col| {
        col.add_revlog_entry(&mut entry)
    })
    .unwrap();
}

/// One device deletes a deck with two reviewed cards (plus a kept reviewed card) and syncs; the
/// other then syncs. Both stay incremental, agree with the server and hold no orphan revlog.
async fn deck_delete_round(deleter_is_a: bool) {
    let server = Server::start(Duration::from_secs(60)).await;
    let nt = seed(&server);
    let mut a = device(&server, "a");
    let mut b = device(&server, "b");
    let http = server.http.clone();

    let deck = a.col.add_deck("Doomed").unwrap().output;
    let mut doomed = Vec::new();
    for text in ["one", "two"] {
        let mut note = a.col.new_note(nt).unwrap();
        note.fields = vec![text.into(), "back".into()];
        let id = a.col.add_note(&mut note, deck).unwrap().output;
        doomed.extend(a.col.card_ids_of_note(id).unwrap());
    }
    let keep_note = add_note(&mut a.col, nt, "keep");
    let keep = a.col.card_ids_of_note(keep_note).unwrap()[0];
    for (i, card) in doomed.iter().chain([&keep]).enumerate() {
        review(&mut a.col, *card, 9_000 + i as i64);
    }
    sync(&mut a, &http).await;
    sync(&mut b, &http).await;
    assert_eq!(b.col.sync_sanity_counts().unwrap().revlog, 3);

    let (deleter, other) = if deleter_is_a {
        (&mut a, &mut b)
    } else {
        (&mut b, &mut a)
    };
    deleter.clock.advance_secs(10);
    deleter
        .col
        .remove_decks(&[deck], jade_core::decks::RemoveDeckCards::Delete)
        .unwrap();
    assert_eq!(sync(deleter, &http).await, SanityResponse::Ok);
    assert_eq!(sync(other, &http).await, SanityResponse::Ok);
    sync(deleter, &http).await;

    let srv = server.open();
    for col in [&a.col, &b.col, &srv] {
        for card in &doomed {
            assert!(col.get_revlog_for_card(*card).unwrap().is_empty());
        }
        assert_eq!(col.get_revlog_for_card(keep).unwrap().len(), 1);
        assert_eq!(col.sync_sanity_counts().unwrap().revlog, 1);
    }
    assert_eq!(
        a.col.sync_sanity_counts().unwrap(),
        b.col.sync_sanity_counts().unwrap()
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_deck_deleted_on_a_removes_its_revlog_on_b_without_a_full_sync() {
    deck_delete_round(true).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_deck_deleted_on_b_removes_its_revlog_on_a_without_a_full_sync() {
    deck_delete_round(false).await;
}
