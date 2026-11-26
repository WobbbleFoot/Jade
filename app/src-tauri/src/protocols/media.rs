//! `athena-media://localhost/<file>`: read-only media of the open profile (P09.04, ADR-0006).
//!
//! Every rejected request is a plain 404 (no hint whether the file exists elsewhere).

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use tauri::http::{HeaderValue, Method, Request, Response, StatusCode, header};

use super::csp::MEDIA_RESPONSE_CSP;
use super::http_util::{RangeSpec, mime_for, parse_range, percent_decode, status};

/// Turns the URL path into a media filename, or `None` if it could address anything other than
/// one file directly inside the media folder.
pub fn filename_from_path(url_path: &str) -> Option<String> {
    let raw = url_path.strip_prefix('/').unwrap_or(url_path);
    // A query string or fragment never reaches here (the URI parser splits them off), but a
    // literal '?'/'#' can't be part of a stored name anyway.
    let decoded = percent_decode(raw)?;
    let name = athena_core::text::normalize_to_nfc(&decoded).into_owned();
    let bad_char = |c: char| matches!(c, '/' | '\\' | ':' | '\0') || c.is_control();
    if name.is_empty() || name.starts_with('.') || name.chars().any(bad_char) {
        return None;
    }
    // Exactly one normal component (no root, prefix, `.` or `..`).
    let mut comps = Path::new(&name).components();
    match (comps.next(), comps.next()) {
        (Some(std::path::Component::Normal(_)), None) => Some(name),
        _ => None,
    }
}

/// Final containment check: `path` must be a regular file whose real location (symlinks
/// resolved) is inside its parent media folder's real location.
pub fn contained_file(path: &Path) -> Option<PathBuf> {
    let folder = path.parent()?.canonicalize().ok()?;
    let real = path.canonicalize().ok()?;
    (real.starts_with(&folder) && real.parent() == Some(folder.as_path()) && real.is_file())
        .then_some(real)
}

/// Serves `req`. `locate` maps a validated filename to its path in the open profile's media
/// folder (`None` when no collection is open or core rejects the name).
pub fn serve(
    req: &Request<Vec<u8>>,
    locate: impl FnOnce(&str) -> Option<PathBuf>,
) -> Response<Vec<u8>> {
    if req.method() != Method::GET && req.method() != Method::HEAD {
        let mut res = status(StatusCode::METHOD_NOT_ALLOWED);
        res.headers_mut()
            .insert(header::ALLOW, HeaderValue::from_static("GET, HEAD"));
        return res;
    }
    let Some(name) = filename_from_path(req.uri().path()) else {
        return status(StatusCode::NOT_FOUND);
    };
    let Some(path) = locate(&name).as_deref().and_then(contained_file) else {
        return status(StatusCode::NOT_FOUND);
    };
    let range = req
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok());
    match read_response(&path, &name, range, req.method() == Method::HEAD) {
        Ok(res) => res,
        Err(_) => status(StatusCode::NOT_FOUND),
    }
}

fn read_response(
    path: &Path,
    name: &str,
    range: Option<&str>,
    head_only: bool,
) -> std::io::Result<Response<Vec<u8>>> {
    let mut file = File::open(path)?;
    let len = file.metadata()?.len();
    let mut sniff = [0u8; 16];
    let n = file.read(&mut sniff)?;
    let mime = mime_for(name, &sniff[..n]);

    let (code, start, end) = match parse_range(range, len) {
        RangeSpec::Full => (StatusCode::OK, 0, len.saturating_sub(1)),
        RangeSpec::Partial { start, end } => (StatusCode::PARTIAL_CONTENT, start, end),
        RangeSpec::Unsatisfiable => {
            let mut res = status(StatusCode::RANGE_NOT_SATISFIABLE);
            insert(&mut res, header::CONTENT_RANGE, &format!("bytes */{len}"));
            return Ok(res);
        }
    };
    let count = if len == 0 { 0 } else { end - start + 1 };
    let mut body = Vec::new();
    if !head_only && count > 0 {
        file.seek(SeekFrom::Start(start))?;
        file.take(count).read_to_end(&mut body)?;
    }

    let mut res = status(code);
    *res.body_mut() = body;
    insert(&mut res, header::CONTENT_TYPE, mime);
    insert(&mut res, header::CONTENT_LENGTH, &count.to_string());
    insert(&mut res, header::ACCEPT_RANGES, "bytes");
    // Files can be replaced in place (Check Media, sync): always revalidate.
    insert(&mut res, header::CACHE_CONTROL, "no-cache");
    insert(
        &mut res,
        header::CONTENT_SECURITY_POLICY,
        MEDIA_RESPONSE_CSP,
    );
    if code == StatusCode::PARTIAL_CONTENT {
        insert(
            &mut res,
            header::CONTENT_RANGE,
            &format!("bytes {start}-{end}/{len}"),
        );
    }
    Ok(res)
}

fn insert(res: &mut Response<Vec<u8>>, name: header::HeaderName, value: &str) {
    if let Ok(v) = HeaderValue::from_str(value) {
        res.headers_mut().insert(name, v);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::store::tests::TempDir;

    struct Fixture {
        _dir: TempDir,
        media: PathBuf,
        outside: PathBuf,
    }

    fn fixture(tag: &str) -> Fixture {
        let dir = TempDir::new(tag);
        let media = dir.path().join("collection.media");
        std::fs::create_dir_all(&media).unwrap();
        std::fs::write(media.join("a b.mp3"), (0u8..100).collect::<Vec<_>>()).unwrap();
        std::fs::write(media.join("é.png"), b"\x89PNG\r\n\x1a\nrest").unwrap();
        std::fs::create_dir_all(media.join("sub")).unwrap();
        std::fs::write(media.join("sub").join("x.jpg"), b"x").unwrap();
        let outside = dir.path().join("secret.txt");
        std::fs::write(&outside, b"collection secrets").unwrap();
        Fixture {
            _dir: dir,
            media,
            outside,
        }
    }

    fn get(f: &Fixture, uri: &str, range: Option<&str>) -> Response<Vec<u8>> {
        let mut b = Request::builder().method("GET").uri(uri);
        if let Some(r) = range {
            b = b.header("Range", r);
        }
        let req = b.body(Vec::new()).unwrap();
        let media = f.media.clone();
        serve(&req, move |name| Some(media.join(name)))
    }

    const BASES: [&str; 2] = ["athena-media://localhost", "http://athena-media.localhost"];

    #[test]
    fn serves_a_file_in_both_url_forms() {
        let f = fixture("media-ok");
        for base in BASES {
            let res = get(&f, &format!("{base}/a%20b.mp3"), None);
            assert_eq!(res.status(), StatusCode::OK, "{base}");
            assert_eq!(res.body().len(), 100);
            assert_eq!(res.headers()["content-type"], "audio/mpeg");
            assert_eq!(res.headers()["access-control-allow-origin"], "*");
            assert_eq!(res.headers()["x-content-type-options"], "nosniff");
            assert_eq!(res.headers()["accept-ranges"], "bytes");
            assert_eq!(res.headers()["cache-control"], "no-cache");
            assert_eq!(res.headers()["content-security-policy"], MEDIA_RESPONSE_CSP);
        }
    }

    #[test]
    fn nfd_urls_find_nfc_names() {
        let f = fixture("media-nfc");
        // "é" as e + U+0301 (NFD), percent-encoded.
        let res = get(&f, "athena-media://localhost/e%CC%81.png", None);
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(res.headers()["content-type"], "image/png");
    }

    #[test]
    fn traversal_attempts_are_404() {
        let f = fixture("media-traversal");
        let attacks = [
            "/..%2fsecret.txt",
            "/..%2Fsecret.txt",
            "/%2e%2e%2fsecret.txt",
            "/..%5csecret.txt",
            "/../secret.txt",
            "/sub/x.jpg",
            "/sub%2fx.jpg",
            "/..",
            "/.",
            "/",
            "/%2e%2e",
            "/.hidden",
            "/%00a%20b.mp3",
            "/a%20b.mp3%00",
            "/C:%5cWindows%5cwin.ini",
            "/C%3a%5cWindows%5cwin.ini",
            "/%5c%5cserver%5cshare%5cfile",
            "/%2f%2fserver%2fshare%2ffile",
            "/%2fetc%2fpasswd",
            "/bad%zzname",
            "/%ff%fe",
        ];
        for path in attacks {
            for base in BASES {
                let res = get(&f, &format!("{base}{path}"), None);
                assert_eq!(res.status(), StatusCode::NOT_FOUND, "{base}{path}");
                assert!(res.body().is_empty());
            }
        }
        // The decoded absolute path of the secret is rejected too.
        let abs = f.outside.to_string_lossy().replace('/', "%2f");
        assert_eq!(
            get(&f, &format!("athena-media://localhost/{abs}"), None).status(),
            StatusCode::NOT_FOUND
        );
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_escaping_the_folder_are_404() {
        let f = fixture("media-symlink");
        std::os::unix::fs::symlink(&f.outside, f.media.join("link.txt")).unwrap();
        std::os::unix::fs::symlink(f.media.parent().unwrap(), f.media.join("dir")).unwrap();
        assert_eq!(
            get(&f, "athena-media://localhost/link.txt", None).status(),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            get(&f, "athena-media://localhost/dir", None).status(),
            StatusCode::NOT_FOUND
        );
        // A symlink to a sibling inside the folder is fine.
        std::os::unix::fs::symlink(f.media.join("a b.mp3"), f.media.join("alias.mp3")).unwrap();
        assert_eq!(
            get(&f, "athena-media://localhost/alias.mp3", None).status(),
            StatusCode::OK
        );
    }

    #[test]
    fn directories_and_missing_files_are_404() {
        let f = fixture("media-dir");
        assert_eq!(
            get(&f, "athena-media://localhost/sub", None).status(),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            get(&f, "athena-media://localhost/missing.mp3", None).status(),
            StatusCode::NOT_FOUND
        );
    }

    #[test]
    fn no_open_collection_is_404() {
        let req = Request::builder()
            .uri("athena-media://localhost/a.mp3")
            .body(Vec::new())
            .unwrap();
        assert_eq!(serve(&req, |_| None).status(), StatusCode::NOT_FOUND);
    }

    #[test]
    fn range_requests() {
        let f = fixture("media-range");
        let url = "athena-media://localhost/a%20b.mp3";
        let res = get(&f, url, Some("bytes=10-19"));
        assert_eq!(res.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(res.body(), &(10u8..20).collect::<Vec<_>>());
        assert_eq!(res.headers()["content-range"], "bytes 10-19/100");
        assert_eq!(res.headers()["content-length"], "10");

        let res = get(&f, url, Some("bytes=-5"));
        assert_eq!(res.body(), &(95u8..100).collect::<Vec<_>>());

        let res = get(&f, url, Some("bytes=200-"));
        assert_eq!(res.status(), StatusCode::RANGE_NOT_SATISFIABLE);
        assert_eq!(res.headers()["content-range"], "bytes */100");
    }

    #[test]
    fn only_get_and_head() {
        let f = fixture("media-methods");
        let media = f.media.clone();
        let head = Request::builder()
            .method("HEAD")
            .uri("athena-media://localhost/a%20b.mp3")
            .body(Vec::new())
            .unwrap();
        let res = serve(&head, |n| Some(media.join(n)));
        assert_eq!(res.status(), StatusCode::OK);
        assert!(res.body().is_empty());
        assert_eq!(res.headers()["content-length"], "100");
        for method in ["POST", "PUT", "DELETE"] {
            let req = Request::builder()
                .method(method)
                .uri("athena-media://localhost/a%20b.mp3")
                .body(Vec::new())
                .unwrap();
            let res = serve(&req, |n| Some(f.media.join(n)));
            assert_eq!(res.status(), StatusCode::METHOD_NOT_ALLOWED, "{method}");
        }
    }
}
