//! Real-webview proof that a card finds its media by relative name (CARD-MEDIA-BASE): the built
//! card frame and runtime, served by the card protocol with its CSP, render a card whose image,
//! stylesheet and `[sound:]` are plain file names, as real notes have them.
//!
//! It needs the built frontend in `app/dist` (`pnpm -C app exec vite build`) and a display, so it is
//! ignored by default. How to run it: `webrtc_proof.rs`, with `test(/card_media_proof/)`.
#![cfg(any(windows, target_os = "linux"))]

use std::borrow::Cow;
use std::path::PathBuf;

use serde_json::{Value, json};
use tauri::http::{HeaderValue, header};
use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};
use tauri::{Assets, Builder, Runtime, Wry};

use super::webrtc_harness::run_page;
use super::webrtc_proof::{media_bytes, open_hidden, profile_with_media};
use crate::profile::store::tests::TempDir;
use crate::protocols::card::{self, FRAME_ASSET, FRAME_PATH};
use crate::protocols::csp::{CARD_SCHEME, MEDIA_SCHEME, base_url, card_frame_csp};

/// The card says how its own loads ended; the sound is the runtime's, which tells the host.
const CARD_HTML: &str = r#"<link rel="stylesheet" href="_probe.css"><img src="probe.gif"><script>
{
  const ended = (el) => new Promise((resolve) => {
    if (el.complete && el.naturalWidth) resolve("loaded");
    el.addEventListener("load", () => resolve("loaded"));
    el.addEventListener("error", () => resolve("error"));
  });
  Promise.all(["img", "link[href^=_]"].map((s) => ended(document.querySelector(s)))).then(
    ([image, stylesheet]) => parent.postMessage({ cardProbe: { image, stylesheet } }, "*"),
  );
}
</script>"#;

/// The host's half of the frame protocol: answers `ready` with one render and reports.
const TOP_PAGE: &str = r#"<!doctype html><html><body><script>
const seen = {};
let sent = false;
const send = () => {
  if (sent) return;
  sent = true;
  window.__TAURI_INTERNALS__.invoke("probe_done", { docs: seen });
};
const frame = document.createElement("iframe");
frame.setAttribute("sandbox", "allow-scripts");
addEventListener("message", (e) => {
  if (e.source !== frame.contentWindow) return;
  const m = e.data;
  if (m.type === "ready") {
    seen.ready = true;
    frame.contentWindow.postMessage({ v: 1, type: "render", payload: __PAYLOAD__ }, "*");
  }
  if (m.cardProbe) Object.assign(seen, m.cardProbe);
  if (m.type === "audio:error") seen.sound = "error";
  if (m.type === "audio:end") seen.sound ??= "played";
  if (seen.image && seen.stylesheet && seen.sound) send();
});
setTimeout(send, 20000);
frame.src = __FRAME__;
document.body.appendChild(frame);
</script></body></html>"#;

/// The built frontend, with a test's own `pages` in front of it.
pub(super) struct Built {
    dist: PathBuf,
    pages: Vec<(&'static str, String)>,
}

impl Built {
    /// `needs` is a file the test can't do without.
    pub(super) fn with(needs: &str, pages: Vec<(&'static str, String)>) -> Self {
        let dist = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../dist");
        assert!(
            dist.join(needs.trim_start_matches('/')).is_file(),
            "NOT MEASURED: no built {needs}, run `pnpm -C app exec vite build` first"
        );
        Built { dist, pages }
    }

    fn new() -> Self {
        let payload = json!({
            "html": CARD_HTML, "css": "", "side": "question", "ord": 0, "theme": "light",
            "platform": "linux", "fontScale": 1, "autoplay": true, "seq": 1,
            "avTags": [{"kind": "sound", "filename": "probe.wav"}],
            "mediaBase": base_url(MEDIA_SCHEME),
        });
        let script_safe = |v: Value| v.to_string().replace("</", "<\\/");
        let frame = base_url(CARD_SCHEME) + FRAME_PATH.trim_start_matches('/');
        let top = TOP_PAGE
            .replace("__PAYLOAD__", &script_safe(payload))
            .replace("__FRAME__", &script_safe(json!(frame)));
        Built::with(FRAME_ASSET, vec![("/index.html", top)])
    }
}

impl<R: Runtime> Assets<R> for Built {
    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        if let Some((_, page)) = self.pages.iter().find(|(path, _)| *path == key.as_ref()) {
            return Some(Cow::Borrowed(page.as_bytes()));
        }
        let path = self.dist.join(key.as_ref().trim_start_matches('/'));
        std::fs::read(path).ok().map(Cow::Owned)
    }
    fn iter(&self) -> Box<AssetsIter<'_>> {
        Box::new(std::iter::empty())
    }
    fn csp_hashes(&self, _html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        Box::new(std::iter::empty())
    }
}

fn observe(scenario: &str, builder: Builder<Wry>) -> Value {
    let dir = TempDir::new("card-media-proof");
    let [gif, wav] = media_bytes();
    let files = [
        ("probe.gif", gif),
        ("probe.wav", wav),
        ("_probe.css", b"p { color: red }".to_vec()),
    ];
    let builder = builder
        .manage(profile_with_media(&dir, &files))
        .any_thread();
    let seen = run_page(builder, dir.path(), Built::new(), None, |app| {
        open_hidden(app, true)
    })
    .unwrap();
    println!("SUMMARY card media by relative name, {scenario}: {seen}");
    seen
}

#[test]
#[ignore = "opens a real webview"]
fn a_card_finds_its_media_by_relative_name() {
    let seen = observe("shell", crate::shell_builder(Builder::default()));
    let want = json!({"ready": true, "image": "loaded", "stylesheet": "loaded", "sound": "played"});
    assert_eq!(seen, want);
}

/// The control: the same card under the CSP as it was, with no allowed base. The runtime runs, and
/// every name resolves against the card's own URL and fails.
#[test]
#[ignore = "opens a real webview"]
fn a_card_finds_no_media_when_the_csp_refuses_the_base() {
    let old: String = card_frame_csp()
        .split("; ")
        .map(|d| {
            if d.starts_with("base-uri ") {
                "base-uri 'none'"
            } else {
                d
            }
        })
        .collect::<Vec<_>>()
        .join("; ");
    let old = HeaderValue::from_str(&old).unwrap();
    let builder = crate::protocols::register_only(Builder::default(), &[MEDIA_SCHEME])
        .register_uri_scheme_protocol(CARD_SCHEME, move |ctx, request| {
            let resolver = ctx.app_handle().asset_resolver();
            let mut res = card::serve(&request, |path| {
                let asset = resolver.get(path.to_owned())?;
                Some(card::Asset {
                    mime: asset.mime_type().to_owned(),
                    bytes: asset.bytes().to_vec(),
                })
            });
            if let Some(csp) = res.headers_mut().get_mut(header::CONTENT_SECURITY_POLICY) {
                *csp = old.clone();
            }
            res
        });
    let seen = observe("control, base-uri 'none'", builder);
    let want = json!({"ready": true, "image": "error", "stylesheet": "error", "sound": "error"});
    assert_eq!(seen, want);
}
