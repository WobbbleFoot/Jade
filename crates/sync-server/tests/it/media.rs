//! Media sync endpoints (P13.05, SYNC_PROTOCOL §5), in-process.

#![allow(clippy::unwrap_used)]

use std::future::Future;
use std::io::{Cursor, Read, Write};
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};
use std::task::{Context, Poll, ready};
use std::time::Duration;

use axum::Router;
use axum::body::{Body, Bytes, HttpBody};
use axum::http::Request;
use http_body_util::BodyExt;
use jade_sync_server::admission::{MEDIA_UPLOAD_SLOT_WAIT, UPLOAD_BODY_DEADLINE};
use jade_sync_server::app::AppState;
use jade_sync_server::{Config, router, serve};
use jade_sync_types::account::AccountInfo;
use jade_sync_types::endpoints as ep;
use jade_sync_types::{
    ErrorResponse, MediaBeginResponse, MediaChangesResponse, MediaManifest, MediaManifestEntry,
    MediaSanityResponse, MediaUploadResponse, VERSION_HEADER,
};
use serde_json::{Value, json};
use sha1::{Digest, Sha1};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::oneshot;
use tokio::time::{Instant, timeout};
use tower::ServiceExt;
use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

use crate::support::wait_until_async;

fn scratch() -> PathBuf {
    static N: AtomicU32 = AtomicU32::new(0);
    let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!(
        "media-it-{}-{}",
        std::process::id(),
        N.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn sha1(data: &[u8]) -> String {
    Sha1::digest(data)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

struct App {
    router: Router,
    state: Arc<AppState>,
    data_dir: PathBuf,
}

struct Reply {
    status: u16,
    retry_after: Option<String>,
    body: Vec<u8>,
}

impl Reply {
    fn json<T: serde::de::DeserializeOwned>(&self) -> T {
        assert_eq!(self.status, 200, "{}", String::from_utf8_lossy(&self.body));
        serde_json::from_slice(&self.body).unwrap()
    }
    fn kind(&self) -> String {
        let e: ErrorResponse = serde_json::from_slice(&self.body).unwrap();
        e.error.kind.as_str().to_owned()
    }
}

impl App {
    fn new(quota: Option<u64>) -> Self {
        Self::with(|c| c.quota_bytes = quota)
    }

    fn with(tweak: impl FnOnce(&mut Config)) -> Self {
        let data_dir = scratch();
        let mut config = Config::for_tests(data_dir.clone());
        tweak(&mut config);
        let state = AppState::with_system_clock(config).unwrap();
        Self {
            router: router(state.clone()),
            state,
            data_dir,
        }
    }

    async fn send(&self, method: &str, path: &str, body: Vec<u8>, token: Option<&str>) -> Reply {
        call(
            self.router.clone(),
            request(method, path, Body::from(body), token),
        )
        .await
    }

    /// `media/upload` as a task, so the test can act while it runs.
    fn spawn_upload(&self, token: &str, body: Body) -> tokio::task::JoinHandle<Reply> {
        tokio::spawn(call(
            self.router.clone(),
            request("POST", ep::MEDIA_UPLOAD, body, Some(token)),
        ))
    }

    async fn user(&self, email: &str) -> String {
        let r = self
            .send(
                "POST",
                ep::AUTH_REGISTER,
                json!({"email": email, "password": "correct horse battery"})
                    .to_string()
                    .into_bytes(),
                None,
            )
            .await;
        r.json::<Value>()["access_token"]
            .as_str()
            .unwrap()
            .to_owned()
    }

    async fn upload(&self, token: &str, files: &[(&str, Option<&[u8]>)]) -> Reply {
        self.send("POST", ep::MEDIA_UPLOAD, upload_zip(files), Some(token))
            .await
    }

    async fn changes(&self, token: &str, since: i32) -> MediaChangesResponse {
        self.send(
            "GET",
            &format!("{}?since={since}", ep::MEDIA_CHANGES),
            Vec::new(),
            Some(token),
        )
        .await
        .json()
    }

    /// Downloads `names`; returns (manifest, contents by fname).
    async fn download(
        &self,
        token: &str,
        names: &[&str],
    ) -> (MediaManifest, Vec<(String, Vec<u8>)>) {
        let r = self
            .send(
                "POST",
                ep::MEDIA_DOWNLOAD,
                json!({ "fnames": names }).to_string().into_bytes(),
                Some(token),
            )
            .await;
        assert_eq!(r.status, 200);
        let mut zip = ZipArchive::new(Cursor::new(r.body)).unwrap();
        let mut raw = String::new();
        zip.by_name("manifest.json")
            .unwrap()
            .read_to_string(&mut raw)
            .unwrap();
        let manifest: MediaManifest = serde_json::from_str(&raw).unwrap();
        let mut files = Vec::new();
        for (i, entry) in manifest.entries.iter().enumerate() {
            if entry.sha1.is_some() {
                let mut data = Vec::new();
                zip.by_name(&i.to_string())
                    .unwrap()
                    .read_to_end(&mut data)
                    .unwrap();
                files.push((entry.fname.clone(), data));
            }
        }
        (manifest, files)
    }

    fn blob_count(&self) -> usize {
        let root = self.data_dir.join("media/blobs");
        std::fs::read_dir(root)
            .unwrap()
            .flatten()
            .map(|d| std::fs::read_dir(d.path()).unwrap().count())
            .sum()
    }
}

fn request(method: &str, path: &str, body: Body, token: Option<&str>) -> Request<Body> {
    let mut b = Request::builder()
        .method(method)
        .uri(path)
        .header(VERSION_HEADER, "1")
        .header("content-type", "application/json");
    if let Some(t) = token {
        b = b.header("authorization", format!("Bearer {t}"));
    }
    b.body(body).unwrap()
}

async fn call(router: Router, request: Request<Body>) -> Reply {
    let resp = router.oneshot(request).await.unwrap();
    let status = resp.status().as_u16();
    let retry_after = resp
        .headers()
        .get("retry-after")
        .map(|v| v.to_str().unwrap().to_owned());
    let body = resp
        .into_body()
        .collect()
        .await
        .unwrap()
        .to_bytes()
        .to_vec();
    Reply {
        status,
        retry_after,
        body,
    }
}

fn zip_of(manifest: &MediaManifest, contents: &[(usize, &[u8])]) -> Vec<u8> {
    let mut w = ZipWriter::new(Cursor::new(Vec::new()));
    for (i, data) in contents {
        w.start_file(i.to_string(), SimpleFileOptions::default())
            .unwrap();
        w.write_all(data).unwrap();
    }
    w.start_file("manifest.json", SimpleFileOptions::default())
        .unwrap();
    w.write_all(&serde_json::to_vec(manifest).unwrap()).unwrap();
    w.finish().unwrap().into_inner()
}

fn upload_zip(files: &[(&str, Option<&[u8]>)]) -> Vec<u8> {
    let manifest = MediaManifest {
        entries: files
            .iter()
            .map(|(name, data)| MediaManifestEntry {
                fname: (*name).to_owned(),
                sha1: data.map(sha1),
            })
            .collect(),
    };
    let contents: Vec<(usize, &[u8])> = files
        .iter()
        .enumerate()
        .filter_map(|(i, (_, d))| d.map(|d| (i, d)))
        .collect();
    zip_of(&manifest, &contents)
}

#[tokio::test]
async fn upload_changes_download_round_trip() {
    let app = App::new(None);
    let t = app.user("a@b.c").await;
    let begin: MediaBeginResponse = app
        .send("POST", ep::MEDIA_BEGIN, Vec::new(), Some(&t))
        .await
        .json();
    assert_eq!(begin.media_usn, 0);

    let up: MediaUploadResponse = app
        .upload(&t, &[("a.jpg", Some(b"AAAA")), ("b.mp3", Some(b"BB"))])
        .await
        .json();
    assert_eq!((up.processed, up.media_usn), (2, 1));
    let up: MediaUploadResponse = app.upload(&t, &[("b.mp3", None)]).await.json();
    assert_eq!(up.media_usn, 2);

    let all = app.changes(&t, 0).await.changes;
    assert_eq!(all.len(), 2);
    assert_eq!(all[0].fname, "a.jpg");
    assert_eq!(all[0].sha1.as_deref(), Some(sha1(b"AAAA").as_str()));
    assert_eq!(
        (all[1].fname.as_str(), all[1].sha1.as_deref(), all[1].usn),
        ("b.mp3", None, 2)
    );
    assert_eq!(app.changes(&t, 1).await.changes.len(), 1);
    assert!(app.changes(&t, 2).await.changes.is_empty());

    let (manifest, files) = app.download(&t, &["a.jpg", "b.mp3", "nope.png"]).await;
    assert_eq!(files, vec![("a.jpg".to_owned(), b"AAAA".to_vec())]);
    assert_eq!(manifest.entries[1].sha1, None);
    assert_eq!(manifest.entries[2].sha1, None);

    let info: AccountInfo = app
        .send("GET", ep::ACCOUNT, Vec::new(), Some(&t))
        .await
        .json();
    assert_eq!((info.usage.media_files, info.usage.media_bytes), (1, 4));
    let ok: MediaSanityResponse = app
        .send(
            "POST",
            ep::MEDIA_SANITY,
            json!({"file_count": 1}).to_string().into_bytes(),
            Some(&t),
        )
        .await
        .json();
    assert_eq!(ok, MediaSanityResponse::Ok);
    let bad: MediaSanityResponse = app
        .send(
            "POST",
            ep::MEDIA_SANITY,
            json!({"file_count": 5}).to_string().into_bytes(),
            Some(&t),
        )
        .await
        .json();
    assert_eq!(
        bad,
        MediaSanityResponse::Mismatch {
            server_file_count: 1
        }
    );
}

#[tokio::test]
async fn dedup_across_users_does_not_leak() {
    let app = App::new(None);
    let ta = app.user("a@b.c").await;
    let tb = app.user("b@b.c").await;
    let secret: &[u8] = b"same bytes in two accounts";
    app.upload(&ta, &[("private.jpg", Some(secret))])
        .await
        .json::<Value>();
    app.upload(&tb, &[("other-name.jpg", Some(secret))])
        .await
        .json::<Value>();
    assert_eq!(app.blob_count(), 1, "stored once");

    // Listing is per user.
    let b_changes = app.changes(&tb, 0).await.changes;
    assert_eq!(b_changes.len(), 1);
    assert_eq!(b_changes[0].fname, "other-name.jpg");
    // B can't fetch A's file by name, even though the blob is shared.
    let (manifest, files) = app.download(&tb, &["private.jpg"]).await;
    assert!(files.is_empty());
    assert_eq!(manifest.entries[0].sha1, None);

    // A deleting its file keeps the blob for B; deleting B's account removes it.
    app.upload(&ta, &[("private.jpg", None)])
        .await
        .json::<Value>();
    assert_eq!(app.blob_count(), 1);
    let (_, files) = app.download(&tb, &["other-name.jpg"]).await;
    assert_eq!(files[0].1, secret);
    let r = app
        .send(
            "DELETE",
            ep::ACCOUNT,
            json!({"password": "correct horse battery"})
                .to_string()
                .into_bytes(),
            Some(&tb),
        )
        .await;
    assert_eq!(r.status, 200);
    assert_eq!(app.blob_count(), 0);
}

#[tokio::test]
async fn bad_uploads_are_rejected_and_change_nothing() {
    let app = App::new(None);
    let t = app.user("a@b.c").await;
    let check = |r: Reply| {
        assert_eq!((r.status, r.kind().as_str()), (400, "invalid"));
    };
    // Checksum mismatch.
    let manifest = MediaManifest {
        entries: vec![MediaManifestEntry {
            fname: "a.jpg".into(),
            sha1: Some(sha1(b"other")),
        }],
    };
    check(
        app.send(
            "POST",
            ep::MEDIA_UPLOAD,
            zip_of(&manifest, &[(0, b"data")]),
            Some(&t),
        )
        .await,
    );
    // Unsafe or duplicate names.
    check(app.upload(&t, &[("../evil", Some(b"x"))]).await);
    check(app.upload(&t, &[("dir/evil", Some(b"x"))]).await);
    check(
        app.upload(&t, &[("a.jpg", Some(b"x")), ("a.jpg", None)])
            .await,
    );
    // Too many entries.
    let names: Vec<String> = (0..26).map(|i| format!("f{i}")).collect();
    let many: Vec<(&str, Option<&[u8]>)> = names.iter().map(|n| (n.as_str(), None)).collect();
    check(app.upload(&t, &many).await);
    // Not a zip, or a zip without a manifest.
    check(
        app.send("POST", ep::MEDIA_UPLOAD, b"not a zip".to_vec(), Some(&t))
            .await,
    );
    let mut w = ZipWriter::new(Cursor::new(Vec::new()));
    w.start_file("0", SimpleFileOptions::default()).unwrap();
    w.write_all(b"x").unwrap();
    check(
        app.send(
            "POST",
            ep::MEDIA_UPLOAD,
            w.finish().unwrap().into_inner(),
            Some(&t),
        )
        .await,
    );

    assert!(app.changes(&t, 0).await.changes.is_empty());
    let begin: MediaBeginResponse = app
        .send("POST", ep::MEDIA_BEGIN, Vec::new(), Some(&t))
        .await
        .json();
    assert_eq!(begin.media_usn, 0);
    // Media routes need auth.
    assert_eq!(
        app.send("POST", ep::MEDIA_BEGIN, Vec::new(), None)
            .await
            .status,
        401
    );
}

#[tokio::test]
async fn quota_is_enforced() {
    let app = App::new(Some(10));
    let t = app.user("a@b.c").await;
    app.upload(&t, &[("a", Some(b"12345678"))])
        .await
        .json::<Value>();
    let r = app.upload(&t, &[("b", Some(b"123"))]).await;
    assert_eq!((r.status, r.kind().as_str()), (413, "quota"));
    // Replacing a file counts only the difference.
    app.upload(&t, &[("a", Some(b"1234567890"))])
        .await
        .json::<Value>();
}

// ---- SYNC-EXPECT-FOLLOW-2b1: upload admission (A-MEDIA-UPLOAD-WAIT) ----------------------

/// What one poll of an axum body yields (`http_body::Frame` is not re-exported by our deps).
type NextFrame = <http_body_util::combinators::Frame<'static, Body> as std::future::Future>::Output;

/// A request body that arrives only when the test sends it through the gate; dropping the
/// sender ends it empty.
struct HeldBody {
    gate: Option<oneshot::Receiver<Vec<u8>>>,
    inner: Option<Body>,
}

impl HttpBody for HeldBody {
    type Data = Bytes;
    type Error = axum::Error;

    fn poll_frame(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<NextFrame> {
        let this = &mut *self;
        if let Some(gate) = &mut this.gate {
            let data = ready!(Pin::new(gate).poll(cx)).unwrap_or_default();
            this.gate = None;
            this.inner = Some(Body::from(data));
        }
        match &mut this.inner {
            Some(body) => Pin::new(body).poll_frame(cx),
            None => Poll::Ready(None),
        }
    }
}

/// A body held back until the returned sender releases it.
fn held_body() -> (oneshot::Sender<Vec<u8>>, Body) {
    let (release, gate) = oneshot::channel();
    let body = Body::new(HeldBody {
        gate: Some(gate),
        inner: None,
    });
    (release, body)
}

impl App {
    async fn wait_for(&self, what: &str, cond: impl Fn(&AppState) -> bool) {
        let state = self.state.clone();
        assert!(
            wait_until_async(Duration::from_secs(10), || {
                let ok = cond(&state);
                async move { ok }
            })
            .await,
            "timed out waiting for {what}"
        );
    }
}

/// A wait bound for tests where a queued upload must be admitted, not refused: the first
/// upload's fsyncs can outlast the product's 30 s bound on a loaded disk (FLAKE-MEDIA-LOAD).
/// The 30 s bound itself is pinned by `a_waiter_is_refused_409_at_the_wait_bound_...`.
const PATIENT_SLOT_WAIT: Duration = Duration::from_secs(600);

/// Fails a test that hangs instead of blocking for the whole patient wait.
const HANG_GUARD: Duration = Duration::from_secs(120);

#[tokio::test]
async fn a_second_devices_upload_waits_for_the_first_then_succeeds() {
    let app = App::with(|c| c.media_upload_slot_wait = PATIENT_SLOT_WAIT);
    let t = app.user("a@b.c").await;
    // Real clients call `media/begin` first, which creates the media database.
    app.send("POST", ep::MEDIA_BEGIN, Vec::new(), Some(&t))
        .await
        .json::<MediaBeginResponse>();
    let (release, body) = held_body();
    let first = app.spawn_upload(&t, body);
    app.wait_for("the first upload's admission", |s| s.uploads.active() == 1)
        .await;
    let second = app.spawn_upload(&t, Body::from(upload_zip(&[("b.jpg", Some(b"BB"))])));
    app.wait_for("the second upload to queue", |s| s.uploads.waiting() == 1)
        .await;
    release.send(upload_zip(&[("a.jpg", Some(b"AA"))])).unwrap();
    let (first, second) = timeout(HANG_GUARD, async {
        (first.await.unwrap(), second.await.unwrap())
    })
    .await
    .unwrap_or_else(|_| panic!("hang guard: no replies within {HANG_GUARD:?}"));
    let first: MediaUploadResponse = first.json();
    assert_eq!(first.media_usn, 1);
    let second: MediaUploadResponse = second.json();
    assert_eq!(second.media_usn, 2);
    assert_eq!(app.changes(&t, 0).await.changes.len(), 2);
    assert_eq!(
        (app.state.uploads.active(), app.state.uploads.waiting()),
        (0, 0)
    );
}

#[tokio::test(start_paused = true)]
async fn a_waiter_is_refused_409_at_the_wait_bound_and_stores_nothing() {
    let app = App::new(None);
    let t = app.user("a@b.c").await;
    let (release, body) = held_body();
    let holder = app.spawn_upload(&t, body);
    app.wait_for("the holder's admission", |s| s.uploads.active() == 1)
        .await;
    let started = Instant::now();
    let refused = timeout(
        Duration::from_secs(600),
        call(
            app.router.clone(),
            request(
                "POST",
                ep::MEDIA_UPLOAD,
                Body::from(upload_zip(&[("b.jpg", Some(b"BB"))])),
                Some(&t),
            ),
        ),
    )
    .await
    .expect("the waiter got no answer");
    assert!(started.elapsed() >= MEDIA_UPLOAD_SLOT_WAIT);
    assert_eq!((refused.status, refused.kind().as_str()), (409, "conflict"));
    assert_eq!(refused.retry_after.as_deref(), Some("30"));
    // The holder gives up too (empty body: not a zip).
    drop(release);
    assert_eq!(holder.await.unwrap().status, 400);
    assert!(app.changes(&t, 0).await.changes.is_empty());
    assert_eq!(
        (app.state.uploads.active(), app.state.uploads.waiting()),
        (0, 0)
    );
}

/// Reads one response head (through the blank line). A `200` waits behind the upload's real
/// fsyncs, which a loaded disk stretches well past 10 s (FLAKE-MEDIA-DROPPED-UPLOAD), so the
/// only bound is a 120 s hang guard: hitting it means a hang, not a slow disk.
async fn read_head(stream: &mut tokio::net::TcpStream) -> String {
    let read = async {
        let mut got = Vec::new();
        let mut byte = [0u8; 1];
        while !got.ends_with(b"\r\n\r\n") {
            let n = stream.read(&mut byte).await.unwrap();
            if n == 0 {
                break;
            }
            got.push(byte[0]);
        }
        String::from_utf8_lossy(&got).into_owned()
    };
    timeout(HANG_GUARD, read)
        .await
        .unwrap_or_else(|_| panic!("hang guard: no reply within {HANG_GUARD:?}"))
}

/// `100 Continue` goes out only once the upload is admitted: a queued device uploads nothing
/// while it waits.
#[tokio::test]
async fn continue_is_sent_only_after_admission() {
    let app = App::with(|c| c.media_upload_slot_wait = PATIENT_SLOT_WAIT);
    let t = app.user("a@b.c").await;
    app.send("POST", ep::MEDIA_BEGIN, Vec::new(), Some(&t))
        .await
        .json::<MediaBeginResponse>();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server = tokio::spawn(serve(app.state.clone(), listener, std::future::pending()));
    let head = |len: usize| {
        format!(
            "POST {} HTTP/1.1\r\nHost: x\r\nX-Jade-Sync-Version: 1\r\n\
             Authorization: Bearer {t}\r\nContent-Type: application/zip\r\n\
             Content-Length: {len}\r\nExpect: 100-continue\r\n\r\n",
            ep::MEDIA_UPLOAD
        )
    };
    let first_body = upload_zip(&[("a.jpg", Some(b"AA"))]);
    let second_body = upload_zip(&[("b.jpg", Some(b"BB"))]);

    let mut first = tokio::net::TcpStream::connect(addr).await.unwrap();
    first
        .write_all(head(first_body.len()).as_bytes())
        .await
        .unwrap();
    let reply = read_head(&mut first).await;
    assert!(reply.starts_with("HTTP/1.1 100"), "{reply:?}");

    let mut second = tokio::net::TcpStream::connect(addr).await.unwrap();
    second
        .write_all(head(second_body.len()).as_bytes())
        .await
        .unwrap();
    app.wait_for("the second upload to queue", |s| s.uploads.waiting() == 1)
        .await;
    let mut buf = [0u8; 64];
    match second.try_read(&mut buf) {
        Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {}
        other => panic!("the queued upload got an answer: {other:?} {:?}", &buf[..8]),
    }

    first.write_all(&first_body).await.unwrap();
    let reply = read_head(&mut first).await;
    assert!(reply.starts_with("HTTP/1.1 200"), "{reply:?}");
    let reply = read_head(&mut second).await;
    assert!(reply.starts_with("HTTP/1.1 100"), "{reply:?}");
    second.write_all(&second_body).await.unwrap();
    let reply = read_head(&mut second).await;
    assert!(reply.starts_with("HTTP/1.1 200"), "{reply:?}");
    server.abort();
}

#[tokio::test(start_paused = true)]
async fn an_admitted_upload_that_never_sends_its_body_gets_408_and_frees_the_slot() {
    let app = App::new(None);
    let t = app.user("a@b.c").await;
    let (_release, body) = held_body();
    let started = Instant::now();
    let stalled = timeout(Duration::from_secs(600), app.spawn_upload(&t, body))
        .await
        .expect("the stalled upload got no answer")
        .unwrap();
    assert!(started.elapsed() >= UPLOAD_BODY_DEADLINE);
    assert_eq!((stalled.status, stalled.kind().as_str()), (408, "invalid"));
    assert_eq!(app.state.uploads.active(), 0);
    let next: MediaUploadResponse = app.upload(&t, &[("a.jpg", Some(b"AA"))]).await.json();
    assert_eq!(next.media_usn, 1);
}

#[tokio::test]
async fn a_full_server_answers_503_busy_without_keeping_the_users_slot() {
    let app = App::with(|c| c.max_concurrent_media_uploads = 1);
    let ta = app.user("a@b.c").await;
    let tb = app.user("b@b.c").await;
    let (release, body) = held_body();
    let holder = app.spawn_upload(&ta, body);
    app.wait_for("the holder's admission", |s| s.uploads.active() == 1)
        .await;
    for _ in 0..2 {
        // The second refusal comes at once too: user B's slot was released.
        let busy = app.upload(&tb, &[("b.jpg", Some(b"BB"))]).await;
        assert_eq!((busy.status, busy.kind().as_str()), (503, "conflict"));
        assert_eq!(busy.retry_after.as_deref(), Some("5"));
    }
    assert_eq!(app.state.uploads.waiting(), 0);
    release.send(upload_zip(&[("a.jpg", Some(b"AA"))])).unwrap();
    assert_eq!(holder.await.unwrap().status, 200);
    app.upload(&tb, &[("b.jpg", Some(b"BB"))])
        .await
        .json::<MediaUploadResponse>();
    let metrics = app.send("GET", ep::METRICS, Vec::new(), None).await;
    let text = String::from_utf8(metrics.body).unwrap();
    assert!(
        text.contains("jade_media_upload_busy_total{scope=\"server\"} 2"),
        "{text}"
    );
}
