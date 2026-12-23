//! `jade-card://localhost/frame.html`: the sandboxed card-frame bundle (P09.04, ADR-0006).
//!
//! Serves only the frame document and Vite's hashed `/assets/*` files from the app's embedded
//! assets. The document carries the strict card CSP; every served file allows any origin because
//! the sandboxed frame has an opaque (`null`) origin and loads its module scripts in CORS mode.

use tauri::http::{HeaderValue, Method, Request, Response, StatusCode, header};

use super::csp::{UrlForm, card_frame_csp};
use super::http_util::{allow_any_origin, refuse_other_hosts, status};
use super::media::filename_from_path;

/// The frame document's path inside the built frontend (vite.config.ts `cardFrame` input).
pub const FRAME_ASSET: &str = "/src/card-frame/frame.html";
/// The URL path the host loads.
pub const FRAME_PATH: &str = "/frame.html";

/// An embedded asset: bytes and MIME type.
pub struct Asset {
    pub bytes: Vec<u8>,
    pub mime: String,
}

/// Maps a request path to the embedded asset path, or `None` if it is not part of the frame.
pub fn asset_path(url_path: &str) -> Option<String> {
    if url_path == FRAME_PATH {
        return Some(FRAME_ASSET.to_owned());
    }
    let file = url_path.strip_prefix("/assets/")?;
    let name = filename_from_path(file)?;
    Some(format!("/assets/{name}"))
}

/// Serves `req` from `lookup` (the app's embedded assets).
pub fn serve(
    req: &Request<Vec<u8>>,
    lookup: impl FnOnce(&str) -> Option<Asset>,
) -> Response<Vec<u8>> {
    serve_on(UrlForm::current(), req, lookup)
}

/// [`serve`] for a given URL form: the platform is an argument so the Windows rule is tested
/// everywhere. Only the frame host is answered (`http_util::refuse_other_hosts`).
pub fn serve_on(
    form: UrlForm,
    req: &Request<Vec<u8>>,
    lookup: impl FnOnce(&str) -> Option<Asset>,
) -> Response<Vec<u8>> {
    if let Some(refusal) = refuse_other_hosts(form, req) {
        return refusal;
    }
    serve_any_host(req, lookup)
}

fn serve_any_host(
    req: &Request<Vec<u8>>,
    lookup: impl FnOnce(&str) -> Option<Asset>,
) -> Response<Vec<u8>> {
    if req.method() != Method::GET && req.method() != Method::HEAD {
        return status(StatusCode::METHOD_NOT_ALLOWED);
    }
    let Some(path) = asset_path(req.uri().path()) else {
        return status(StatusCode::NOT_FOUND);
    };
    let Some(asset) = lookup(&path) else {
        return status(StatusCode::NOT_FOUND);
    };
    let is_frame = path == FRAME_ASSET;
    let mut res = status(StatusCode::OK);
    allow_any_origin(&mut res);
    let headers = res.headers_mut();
    let mime = if is_frame {
        "text/html; charset=utf-8".to_owned()
    } else {
        asset.mime
    };
    if let Ok(v) = HeaderValue::from_str(&mime) {
        headers.insert(header::CONTENT_TYPE, v);
    }
    if is_frame {
        if let Ok(v) = HeaderValue::from_str(&card_frame_csp()) {
            headers.insert(header::CONTENT_SECURITY_POLICY, v);
        }
        // SEC-CARD-NET (audit F1): turns off automatic DNS prefetch of the hosts in card links
        // (a lookup leaks the name). It does not stop `<link rel=dns-prefetch|preconnect>`
        // (SEC-CARD-PRECONNECT).
        headers.insert(
            header::HeaderName::from_static("x-dns-prefetch-control"),
            HeaderValue::from_static("off"),
        );
        headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    } else {
        // Vite file names carry a content hash.
        headers.insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("public, max-age=31536000, immutable"),
        );
    }
    if req.method() == Method::GET {
        *res.body_mut() = asset.bytes;
    }
    res
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lookup(path: &str) -> Option<Asset> {
        match path {
            FRAME_ASSET => Some(Asset {
                bytes: b"<!doctype html>".to_vec(),
                mime: "text/html".into(),
            }),
            "/assets/cardFrame-abc.js" => Some(Asset {
                bytes: b"export{}".to_vec(),
                mime: "text/javascript".into(),
            }),
            "/index.html" => Some(Asset {
                bytes: b"app".to_vec(),
                mime: "text/html".into(),
            }),
            _ => None,
        }
    }

    fn get(uri: &str) -> Response<Vec<u8>> {
        let req = Request::builder().uri(uri).body(Vec::new()).unwrap();
        serve_on(UrlForm::Scheme, &req, lookup)
    }

    #[test]
    fn frame_document_carries_the_card_csp() {
        // Each form with the URI its handler sees (WebView2's host arrives as `frame.localhost`).
        for (form, base) in [
            (UrlForm::Scheme, "jade-card://localhost"),
            (UrlForm::HttpLocalhost, "jade-card://frame.localhost"),
        ] {
            let req = Request::builder()
                .uri(format!("{base}/frame.html"))
                .body(Vec::new())
                .unwrap();
            let res = serve_on(form, &req, lookup);
            assert_eq!(res.status(), StatusCode::OK);
            assert_eq!(
                res.headers()["content-security-policy"],
                card_frame_csp().as_str()
            );
            assert_eq!(res.headers()["access-control-allow-origin"], "*");
            assert_eq!(res.headers()["x-content-type-options"], "nosniff");
            assert_eq!(res.headers()["x-dns-prefetch-control"], "off");
        }
    }

    /// SEC-CARD-NET (audit F1 amplifier 2): a refusal grants no CORS read; only served files do.
    #[test]
    fn refusals_grant_no_cors() {
        let res = get("jade-card://localhost/index.html");
        assert_eq!(res.status(), StatusCode::NOT_FOUND);
        assert!(res.headers().get("access-control-allow-origin").is_none());
    }

    #[test]
    fn frame_scripts_load_cross_origin() {
        let res = get("jade-card://localhost/assets/cardFrame-abc.js");
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(res.headers()["content-type"], "text/javascript");
        assert_eq!(res.headers()["access-control-allow-origin"], "*");
    }

    #[test]
    fn nothing_but_the_frame_bundle_is_served() {
        for path in [
            "/index.html",
            "/",
            "/src/card-frame/frame.html",
            "/assets/..%2findex.html",
            "/assets/../index.html",
            "/assets/sub/x.js",
            "/assets/",
            "/frame.html/../index.html",
        ] {
            let res = get(&format!("jade-card://localhost{path}"));
            assert_eq!(res.status(), StatusCode::NOT_FOUND, "{path}");
        }
    }

    /// SEC-S01a: on Windows only the frame host (which the handler sees as `frame.localhost`) is
    /// answered, for the document and for every sub-resource; the old `localhost` host (local to
    /// Tauri) answers 404 to everything. WebKit has one host.
    ///
    /// Before r1 the old host still answered sub-resources (`assets/cardFrame-abc.js` was 200
    /// there); no caller uses that host, so it is refused outright now.
    #[test]
    fn only_the_frame_host_is_served() {
        let serve_at = |form, uri: &str| {
            let req = Request::builder().uri(uri).body(Vec::new()).unwrap();
            serve_on(form, &req, lookup)
        };
        let win = UrlForm::HttpLocalhost;
        for path in ["frame.html", "assets/cardFrame-abc.js"] {
            assert_eq!(
                serve_at(win, &format!("jade-card://frame.localhost/{path}")).status(),
                StatusCode::OK,
                "{path}"
            );
            for host in ["localhost", "evil.example", "frame.localhost.evil"] {
                let res = serve_at(win, &format!("jade-card://{host}/{path}"));
                assert_eq!(res.status(), StatusCode::NOT_FOUND, "{path} on {host}");
                assert!(res.body().is_empty());
            }
            assert_eq!(
                serve_at(UrlForm::Scheme, &format!("jade-card://localhost/{path}")).status(),
                StatusCode::OK,
                "{path} on WebKit"
            );
        }
    }

    #[test]
    fn rejects_writes() {
        let req = Request::builder()
            .method("POST")
            .uri("jade-card://localhost/frame.html")
            .body(Vec::new())
            .unwrap();
        assert_eq!(
            serve_on(UrlForm::Scheme, &req, lookup).status(),
            StatusCode::METHOD_NOT_ALLOWED
        );
    }
}
