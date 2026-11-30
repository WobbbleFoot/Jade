//! `athena-plugin://localhost/<id>/<path>`: serves an installed plugin's files (P14.01,
//! docs/PLUGINS.md). Plugins run in `<iframe sandbox="allow-scripts">` (opaque origin, no
//! `allow-same-origin`) loaded from `/<id>/__frame.html`, a document the host generates; its CSP
//! has `connect-src 'none'`, no IPC source and a `sandbox` directive, which keep a hostile bundle
//! off the network (not off IPC: see below). Tauri IPC is refused by other means (SEC-S01a): on
//! Windows the frame is served from a host Tauri counts as remote (`csp.rs`), so its access
//! control refuses every command (expected to hold until SEC-S01b's Windows proof); on macOS and
//! Linux there is one barrier, the engine's top-frame-only injection of Tauri's script. Documents
//! are answered only on the frame host (`http_util::gate_documents`). Pure `serve`, unit-tested
//! without a runtime.

use std::path::{Path, PathBuf};

use tauri::http::{HeaderValue, Method, Request, Response, StatusCode, header};

use super::csp::{UrlForm, plugin_frame_csp};
use super::http_util::{gate_documents, mime_for, percent_decode, status};
use super::plugin_manifest::{Manifest, parse_manifest, safe_rel_path, valid_id};

/// The host-generated SDK every plugin frame loads (`window.athena`).
pub const SDK_JS: &str = include_str!("plugin_sdk.js");
pub const SDK_PATH: &str = "/__sdk.js";
pub const FRAME_FILE: &str = "__frame.html";
/// Largest file the protocol will read.
pub const MAX_SERVED_BYTES: u64 = 5 * 1024 * 1024;

/// The frame document for `manifest`. Only validated, charset-restricted values are interpolated.
pub fn frame_document(manifest: &Manifest) -> Option<String> {
    let entry = safe_rel_path(&manifest.entry)?;
    if !valid_id(&manifest.id) {
        return None;
    }
    Some(format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"><title>plugin</title>\
         <script src=\"{SDK_PATH}\"></script>\
         <script type=\"module\" src=\"/{id}/{entry}\"></script></head><body></body></html>",
        id = manifest.id
    ))
}

/// Splits a request path into `(plugin id, relative path)`; `None` if malformed or unsafe.
pub fn split_path(url_path: &str) -> Option<(String, String)> {
    let decoded = percent_decode(url_path.strip_prefix('/')?)?;
    let (id, rel) = decoded.split_once('/')?;
    if !valid_id(id) {
        return None;
    }
    if rel == FRAME_FILE {
        return Some((id.to_owned(), rel.to_owned()));
    }
    safe_rel_path(rel).map(|r| (id.to_owned(), r.to_owned()))
}

/// Reads one validated relative path of a plugin; `None` if missing or not allowed.
pub type ReadFile = Box<dyn FnOnce(&str) -> Option<Vec<u8>>>;

/// What the lookup callback provides for a plugin.
pub struct PluginFiles {
    pub manifest: Manifest,
    /// Returns file bytes for a validated relative path.
    pub read: ReadFile,
}

pub fn serve(
    req: &Request<Vec<u8>>,
    open: impl FnOnce(&str) -> Option<PluginFiles>,
) -> Response<Vec<u8>> {
    serve_on(UrlForm::current(), req, open)
}

/// [`serve`] for a given URL form: the platform is an argument so the Windows rule is tested
/// everywhere. Documents are answered only on the frame host (`http_util::gate_documents`).
pub fn serve_on(
    form: UrlForm,
    req: &Request<Vec<u8>>,
    open: impl FnOnce(&str) -> Option<PluginFiles>,
) -> Response<Vec<u8>> {
    gate_documents(form, req, serve_any_host(req, open))
}

fn serve_any_host(
    req: &Request<Vec<u8>>,
    open: impl FnOnce(&str) -> Option<PluginFiles>,
) -> Response<Vec<u8>> {
    if req.method() != Method::GET && req.method() != Method::HEAD {
        return status(StatusCode::METHOD_NOT_ALLOWED);
    }
    let path = req.uri().path();
    if path == SDK_PATH {
        return respond(
            req,
            "text/javascript; charset=utf-8",
            SDK_JS.as_bytes().to_vec(),
            false,
        );
    }
    let Some((id, rel)) = split_path(path) else {
        return status(StatusCode::NOT_FOUND);
    };
    let Some(files) = open(&id) else {
        return status(StatusCode::NOT_FOUND);
    };
    if files.manifest.id != id {
        return status(StatusCode::NOT_FOUND);
    }
    if rel == FRAME_FILE {
        return match frame_document(&files.manifest) {
            Some(doc) => respond(req, "text/html; charset=utf-8", doc.into_bytes(), true),
            None => status(StatusCode::NOT_FOUND),
        };
    }
    match (files.read)(&rel) {
        Some(bytes) => {
            // JS must be served as JS for module loading.
            let mime = if rel.ends_with(".js") {
                "text/javascript; charset=utf-8"
            } else {
                mime_for(&rel, &bytes)
            };
            respond(req, mime, bytes, false)
        }
        None => status(StatusCode::NOT_FOUND),
    }
}

fn respond(req: &Request<Vec<u8>>, mime: &str, body: Vec<u8>, is_frame: bool) -> Response<Vec<u8>> {
    let mut res = status(StatusCode::OK);
    let h = res.headers_mut();
    if let Ok(v) = HeaderValue::from_str(mime) {
        h.insert(header::CONTENT_TYPE, v);
    }
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    if is_frame && let Ok(v) = HeaderValue::from_str(&plugin_frame_csp()) {
        h.insert(header::CONTENT_SECURITY_POLICY, v);
    }
    if req.method() == Method::GET {
        *res.body_mut() = body;
    }
    res
}

/// Opens `<root>/<id>/` from disk: requires a valid manifest whose id matches the folder, and
/// reads only regular files that canonicalise inside the plugin folder (no symlink escapes).
pub fn open_from_disk(root: &Path, id: &str) -> Option<PluginFiles> {
    if !valid_id(id) {
        return None;
    }
    let dir = root.join(id).canonicalize().ok()?;
    let bytes = std::fs::read(dir.join("manifest.json")).ok()?;
    let manifest = parse_manifest(&bytes).ok()?;
    if manifest.id != id {
        return None;
    }
    Some(PluginFiles {
        manifest,
        read: Box::new(move |rel| read_contained(&dir, rel)),
    })
}

fn read_contained(dir: &Path, rel: &str) -> Option<Vec<u8>> {
    let rel = safe_rel_path(rel)?;
    let full: PathBuf = dir.join(rel).canonicalize().ok()?;
    if !full.starts_with(dir) {
        return None;
    }
    let meta = std::fs::metadata(&full).ok()?;
    if !meta.is_file() || meta.len() > MAX_SERVED_BYTES {
        return None;
    }
    std::fs::read(full).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn manifest(id: &str) -> Manifest {
        parse_manifest(
            format!(
                r#"{{"id":"{id}","name":"P","version":"1.0.0","apiVersion":1,"entry":"main.js"}}"#
            )
            .as_bytes(),
        )
        .unwrap()
    }

    fn open(id: &str) -> Option<PluginFiles> {
        (id == "demo.plugin").then(|| PluginFiles {
            manifest: manifest("demo.plugin"),
            read: Box::new(|rel| (rel == "main.js").then(|| b"export{}".to_vec())),
        })
    }

    fn get(uri: &str) -> Response<Vec<u8>> {
        serve(&Request::builder().uri(uri).body(Vec::new()).unwrap(), open)
    }

    #[test]
    fn frame_carries_the_sandboxing_csp_in_both_url_forms() {
        // Each form with the URI its handler sees (WebView2's host arrives as `frame.localhost`).
        for (form, base) in [
            (UrlForm::Scheme, "athena-plugin://localhost"),
            (UrlForm::HttpLocalhost, "athena-plugin://frame.localhost"),
        ] {
            let req = Request::builder()
                .uri(format!("{base}/demo.plugin/__frame.html"))
                .body(Vec::new())
                .unwrap();
            let res = serve_on(form, &req, open);
            assert_eq!(res.status(), StatusCode::OK);
            assert_eq!(
                res.headers()["content-security-policy"],
                plugin_frame_csp().as_str()
            );
            assert_eq!(res.headers()["x-content-type-options"], "nosniff");
            let body = String::from_utf8(res.into_body()).unwrap();
            assert!(body.contains("/demo.plugin/main.js") && body.contains("/__sdk.js"));
        }
    }

    #[test]
    fn serves_entry_and_sdk_as_javascript() {
        let res = get("athena-plugin://localhost/demo.plugin/main.js");
        assert_eq!(res.status(), StatusCode::OK);
        assert!(
            res.headers()["content-type"]
                .to_str()
                .unwrap()
                .starts_with("text/javascript")
        );
        let sdk = get("athena-plugin://localhost/__sdk.js");
        assert_eq!(sdk.body().as_slice(), SDK_JS.as_bytes());
    }

    #[test]
    fn traversal_and_unknown_requests_are_404() {
        for path in [
            "/demo.plugin/../other/main.js",
            "/demo.plugin/%2e%2e/main.js",
            "/demo.plugin/..%2fmain.js",
            "/demo.plugin/a/../main.js",
            "/demo.plugin//main.js",
            "/demo.plugin/main.js/",
            "/demo.plugin/manifest.json%00.js",
            "/demo.plugin/a%5cb.js",
            "/demo.plugin/__sdk.js",
            "/demo.plugin/.env",
            "/nope.plugin/main.js",
            "/Demo.Plugin/main.js",
            "/",
            "/demo.plugin",
            "/demo.plugin/",
        ] {
            assert_eq!(
                get(&format!("athena-plugin://localhost{path}")).status(),
                StatusCode::NOT_FOUND,
                "{path}"
            );
        }
    }

    /// SEC-S01a: on Windows only the frame host (which the handler sees as `frame.localhost`)
    /// gets documents (the generated frame, `.html`, `.svg`, ...); the old `localhost` host
    /// answers sub-resources only. WebKit has one host.
    #[test]
    fn documents_are_served_on_the_frame_host_only() {
        let serve_at = |form, uri: &str| {
            let req = Request::builder().uri(uri).body(Vec::new()).unwrap();
            serve_on(form, &req, |id| {
                (id == "demo.plugin").then(|| PluginFiles {
                    manifest: manifest("demo.plugin"),
                    read: Box::new(|rel| Some(format!("<p>{rel}</p>").into_bytes())),
                })
            })
        };
        let win = UrlForm::HttpLocalhost;
        for doc in ["__frame.html", "page.html", "page.htm", "logo.svg", "d.pdf"] {
            let on =
                |host: &str| serve_at(win, &format!("athena-plugin://{host}/demo.plugin/{doc}"));
            assert_eq!(on("frame.localhost").status(), StatusCode::OK, "{doc}");
            assert_eq!(
                on("localhost").status(),
                StatusCode::NOT_FOUND,
                "{doc} on the old host"
            );
            let one_host = serve_at(
                UrlForm::Scheme,
                &format!("athena-plugin://localhost/demo.plugin/{doc}"),
            );
            assert_eq!(one_host.status(), StatusCode::OK, "{doc} on WebKit");
        }
        for sub in ["main.js", "style.css", "data.json", "pic.png", "f.woff2"] {
            for host in ["frame.localhost", "localhost"] {
                let res = serve_at(win, &format!("athena-plugin://{host}/demo.plugin/{sub}"));
                assert_eq!(res.status(), StatusCode::OK, "{sub} on {host}");
            }
        }
        let sdk = serve_at(win, "athena-plugin://localhost/__sdk.js");
        assert_eq!(sdk.status(), StatusCode::OK);
    }

    #[test]
    fn rejects_writes() {
        let req = Request::builder()
            .method("PUT")
            .uri("athena-plugin://localhost/demo.plugin/main.js")
            .body(Vec::new())
            .unwrap();
        assert_eq!(serve(&req, open).status(), StatusCode::METHOD_NOT_ALLOWED);
    }

    #[test]
    fn frame_document_cannot_be_injected_through_the_manifest() {
        let mut m = manifest("demo.plugin");
        m.entry = "x\"><script>alert(1)</script>.js".into();
        assert!(frame_document(&m).is_none());
    }

    #[test]
    fn disk_lookup_stays_inside_the_plugin_folder() {
        let tmp = std::env::temp_dir().join(format!("athena-plugin-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        let p = tmp.join("demo.plugin");
        std::fs::create_dir_all(&p).unwrap();
        std::fs::write(
            p.join("manifest.json"),
            r#"{"id":"demo.plugin","name":"P","version":"1.0.0","apiVersion":1,"entry":"main.js"}"#,
        )
        .unwrap();
        std::fs::write(p.join("main.js"), "x").unwrap();
        std::fs::write(tmp.join("secret.txt"), "secret").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(tmp.join("secret.txt"), p.join("link.txt")).unwrap();
        let files = open_from_disk(&tmp, "demo.plugin").unwrap();
        let canon = p.canonicalize().unwrap();
        assert!(read_contained(&canon, "main.js").is_some());
        #[cfg(unix)]
        assert!(
            read_contained(&canon, "link.txt").is_none(),
            "symlink escape"
        );
        assert!(read_contained(&canon, "../secret.txt").is_none());
        assert_eq!((files.read)("main.js").as_deref(), Some(&b"x"[..]));
        assert!(open_from_disk(&tmp, "other.plugin").is_none());
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
