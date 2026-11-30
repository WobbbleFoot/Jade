//! Media sync endpoints (P13.05, SYNC_PROTOCOL §5), in-process.

#![allow(clippy::unwrap_used)]

use std::io::{Cursor, Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};

use athena_sync_server::app::AppState;
use athena_sync_server::{Config, router};
use athena_sync_types::account::AccountInfo;
use athena_sync_types::endpoints as ep;
use athena_sync_types::{
    ErrorResponse, MediaBeginResponse, MediaChangesResponse, MediaManifest, MediaManifestEntry,
    MediaSanityResponse, MediaUploadResponse, VERSION_HEADER,
};
use axum::Router;
use axum::body::Body;
use axum::http::Request;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sha1::{Digest, Sha1};
use tower::ServiceExt;
use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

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
    data_dir: PathBuf,
}

struct Reply {
    status: u16,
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
        let data_dir = scratch();
        let mut config = Config::for_tests(data_dir.clone());
        config.quota_bytes = quota;
        Self {
            router: router(AppState::with_system_clock(config).unwrap()),
            data_dir,
        }
    }

    async fn send(&self, method: &str, path: &str, body: Vec<u8>, token: Option<&str>) -> Reply {
        let mut b = Request::builder()
            .method(method)
            .uri(path)
            .header(VERSION_HEADER, "1")
            .header("content-type", "application/json");
        if let Some(t) = token {
            b = b.header("authorization", format!("Bearer {t}"));
        }
        let resp = self
            .router
            .clone()
            .oneshot(b.body(Body::from(body)).unwrap())
            .await
            .unwrap();
        let status = resp.status().as_u16();
        let body = resp
            .into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes()
            .to_vec();
        Reply { status, body }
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
