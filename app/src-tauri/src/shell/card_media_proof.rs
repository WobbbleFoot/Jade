//! Real-webview proof that a card finds its media by relative name (CARD-MEDIA-BASE): the built
//! card frame and runtime, served by the card protocol with its CSP, render a card whose image,
//! stylesheet and `[sound:]` are plain file names, as real notes have them. A second card is an image
//! occlusion note imported from Anki's own package: its masks lie over its picture (IO-PARITY).
//!
//! It needs the built frontend in `app/dist` (`pnpm -C app exec vite build`) and a display, so it is
//! ignored by default. How to run it: `webrtc_proof.rs`, with `test(/card_media_proof/)`.
#![cfg(any(windows, target_os = "linux"))]

use std::borrow::Cow;
use std::path::PathBuf;

use jade_core::AppError;
use jade_core::import_export::ImportAnkiPackageOptions;
use jade_core::progress::JobContext;
use jade_core::search::SearchOrder;
use jade_core::template::RenderOptions;
use serde_json::{Value, json};
use tauri::http::{HeaderValue, header};
use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};
use tauri::{Assets, Builder, Runtime, State, Wry};

use super::webrtc_harness::{self, media_bytes, run_page, run_page_with};
use super::webrtc_proof::{open_hidden, profile_with_media};
use crate::commands::render;
use crate::profile::AppState;
use crate::profile::store::tests::TempDir;
use crate::protocols::card::{self, FRAME_ASSET, FRAME_PATH};
use crate::protocols::csp::{CARD_SCHEME, MEDIA_SCHEME, base_url, card_frame_csp};
use crate::protocols::media::{SoundBytes, page_plays_sounds, read_sound};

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

/// Added to the imported occlusion card: where its canvas lies and what is painted there. The colours
/// are Anki's own, from the note type's CSS, and the ellipse's green is the shape's.
const MASK_PROBE: &str = r##"<script>
{
  const img = document.querySelector("#image-occlusion-container img");
  const canvas = document.getElementById("image-occlusion-canvas");
  const look = () => {
    const [a, b] = [img, canvas].map((el) => el.getBoundingClientRect());
    const at = (x, y) => document.elementFromPoint(b.left + x * b.width, b.top + y * b.height);
    const same = ["left", "top", "width", "height"].every((k) => Math.abs(a[k] - b[k]) <= 1);
    const over = same && a.width > 100 && at(0.2, 0.2) === canvas;
    const pixel = (x, y) =>
      canvas.getContext("2d").getImageData(x * canvas.width, y * canvas.height, 1, 1).data.join();
    // Inside the card's own mask: a rect turned by 45 degrees about its corner.
    const own = [0.05 * canvas.width, 0.05 * canvas.height];
    const turned = [(own[0] - own[1]) * Math.SQRT1_2, (own[0] + own[1]) * Math.SQRT1_2];
    parent.postMessage({ cardProbe: {
      masks: over ? "over the picture" : JSON.stringify([a, b]),
      own: pixel(0.5 + turned[0] / canvas.width, 0.1 + turned[1] / canvas.height),
      other: pixel(0.2, 0.2),
      unmasked: pixel(0.15, 0.85),
    } }, "*");
  };
  // After the card's own script, which draws when the picture has loaded.
  if (img.complete) look();
  else img.addEventListener("load", look);
}
</script>"##;

/// The host's half of the frame protocol: answers `ready` with one render, plays the sounds the frame
/// can't (as `app/src/card-frame/host-sound.ts` does), and reports once the card has said everything
/// in `__WANTED__`. `playedBy` says who played the sounds: the card, the page or nobody.
const TOP_PAGE: &str = r#"<!doctype html><html><body><script>
const seen = {};
let sent = false;
let asked = false;
const send = () => {
  if (sent) return;
  sent = true;
  window.__TAURI_INTERNALS__.invoke("probe_done", { docs: seen });
};
const frame = document.createElement("iframe");
frame.setAttribute("sandbox", "allow-scripts");
frame.width = frame.height = 600;
addEventListener("message", (e) => {
  if (e.source !== frame.contentWindow) return;
  const m = e.data;
  if (m.type === "ready") {
    seen.ready = true;
    frame.contentWindow.postMessage({ v: 1, type: "render", payload: __PAYLOAD__ }, "*");
  }
  if (m.cardProbe) Object.assign(seen, m.cardProbe);
  if (m.type === "audio:host") {
    asked = true;
    frame.contentWindow.postMessage({ v: 1, type: "audio:hostHeard", id: m.id }, "*");
    window.__TAURI_INTERNALS__.invoke("render_card_sound", { filename: m.filename }).then((sound) => {
      const a = new Audio(URL.createObjectURL(new Blob([sound])));
      return new Promise((resolve, reject) => {
        a.onended = resolve;
        a.onerror = () => reject(a.error);
        a.play().catch(reject);
      });
    }).then(() => true, () => false).then((played) => {
      frame.contentWindow.postMessage({ v: 1, type: "audio:hostDone", id: m.id, played }, "*");
    });
  }
  if (m.type === "audio:error") seen.sound = "error";
  if (m.type === "audio:end") seen.sound ??= "played";
  if (seen.sound === "error") seen.playedBy = "nobody";
  if (seen.sound === "played") seen.playedBy = asked ? "page" : "card";
  if (__WANTED__.every((name) => seen[name])) send();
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

    /// A page that shows one question and waits for what the card says about `wanted`.
    fn card(html: &str, css: &str, av_tags: Value, wanted: &[&str]) -> Self {
        let payload = json!({
            "html": html, "css": css, "side": "question", "ord": 0, "theme": "light",
            "platform": if cfg!(windows) { "win" } else { "linux" },
            // As CardFrame sends it: by the system, not by the engine's version.
            "hostPlays": cfg!(target_os = "linux"), "fontScale": 1, "autoplay": true, "seq": 1,
            "avTags": av_tags,
            "mediaBase": base_url(MEDIA_SCHEME),
        });
        let script_safe = |v: Value| v.to_string().replace("</", "<\\/");
        let frame = base_url(CARD_SCHEME) + FRAME_PATH.trim_start_matches('/');
        let top = TOP_PAGE
            .replace("__PAYLOAD__", &script_safe(payload))
            .replace("__WANTED__", &json!(wanted).to_string())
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

/// Shows a card made of `html`, with one sound to play, and returns what it reported.
fn show(html: &str, builder: Builder<Wry>, dir: &TempDir, state: AppState) -> Value {
    show_with(html, &["probe.wav"], true, builder, dir, state)
}

/// [`show`] with the `sounds` of the card's playlist. Without `page_plays` the page has no command
/// to get a sound with, so only what the card itself finds counts.
fn show_with(
    html: &str,
    sounds: &[&str],
    page_plays: bool,
    builder: Builder<Wry>,
    dir: &TempDir,
    state: AppState,
) -> Value {
    let builder = builder.manage(state).any_thread();
    let sounds: Vec<Value> = sounds
        .iter()
        .map(|name| json!({"kind": "sound", "filename": name}))
        .collect();
    let wanted = ["image", "stylesheet", "sound"];
    let page = Built::card(html, "", json!(sounds), &wanted);
    let open = |app: &tauri::AppHandle<Wry>| open_hidden(app, true);
    if page_plays {
        run_page_with(
            tauri::generate_handler![webrtc_harness::probe_done, render::render_card_sound],
            builder,
            dir.path(),
            page,
            None,
            open,
        )
    } else {
        run_page(builder, dir.path(), page, None, open)
    }
    .unwrap()
}

/// Whether this engine plays a media file that a card's own `<audio>` or `<video>` names. An engine
/// that doesn't plays only the card's `[sound:]` files, in the app page (SOUND-UBUNTU).
fn cards_play_files_themselves() -> bool {
    !page_plays_sounds()
}

/// Who must have played a card's `[sound:]` files on this engine. "page" where the card can do it
/// would hide that the card no longer does.
fn right_player() -> &'static str {
    if cards_play_files_themselves() {
        "card"
    } else {
        "page"
    }
}

fn observe(scenario: &str, page_plays: bool, builder: Builder<Wry>) -> Value {
    let dir = TempDir::new("card-media-proof");
    let [gif, wav] = media_bytes();
    let files = [
        ("probe.gif", gif),
        ("probe.wav", wav),
        ("_probe.css", b"p { color: red }".to_vec()),
    ];
    let state = profile_with_media(&dir, &files);
    let seen = show_with(CARD_HTML, &["probe.wav"], page_plays, builder, &dir, state);
    println!("SUMMARY card media by relative name, {scenario}: {seen}");
    seen
}

#[test]
#[ignore = "opens a real webview"]
fn a_card_finds_its_media_by_relative_name() {
    let seen = observe("shell", true, crate::shell_builder(Builder::default()));
    let want = json!({
        "ready": true, "image": "loaded", "stylesheet": "loaded",
        "sound": "played", "playedBy": right_player(),
    });
    assert_eq!(seen, want);
}

/// The kinds of sound decks hold, one after another, on whatever engine and packages this machine
/// has: each is played to its end, in the card or in the app page. One that fails makes it "error".
#[test]
#[ignore = "opens a real webview"]
fn a_card_plays_wav_mp3_and_ogg_sounds() {
    let [gif, wav] = media_bytes();
    let files = [
        ("probe.gif", gif),
        ("_probe.css", b"p { color: red }".to_vec()),
        ("tone.wav", wav),
        ("tone.mp3", include_bytes!("sounds/tone.mp3").to_vec()),
        ("tone.ogg", include_bytes!("sounds/tone.ogg").to_vec()),
    ];
    let dir = TempDir::new("card-media-sounds");
    let state = profile_with_media(&dir, &files);
    let builder = crate::shell_builder(Builder::default());
    let sounds = ["tone.wav", "tone.mp3", "tone.ogg"];
    let seen = show_with(CARD_HTML, &sounds, true, builder, &dir, state);
    let (engine, sound) = (tauri::webview_version().unwrap(), &seen["sound"]);
    let by = &seen["playedBy"];
    println!("SUMMARY card sounds wav, mp3, ogg in webview {engine}: {sound} by the {by}");
    assert_eq!(sound, "played", "{seen}");
    assert_eq!(by, right_player(), "{seen}");
}

/// The whole way of a shared deck: Anki's package imported with its picture, its card rendered by
/// core, and drawn by the built frame under the shipped CSP.
#[test]
#[ignore = "opens a real webview"]
fn an_imported_occlusion_card_shows_its_masks_over_the_picture() {
    let dir = TempDir::new("card-media-proof");
    let state = profile_with_media(&dir, &[]);
    let package = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../crates/testkit/fixtures/parity/packages/io_shapes.apkg");
    let card = state
        .with_col_blocking(|col| {
            let options = ImportAnkiPackageOptions::default();
            col.import_apkg(&package, options, &JobContext::none())?;
            // The first card's own mask is the turned rect.
            for id in col.search_cards("", SearchOrder::None)? {
                let card = col.render_card(id, RenderOptions::default())?;
                if card.ord == 0 {
                    return Ok(card);
                }
            }
            panic!("the package has a first card")
        })
        .unwrap();
    let html = card.question_html + MASK_PROBE;
    let page = Built::card(&html, &card.css, json!([]), &["masks"]);
    let builder = crate::shell_builder(Builder::default())
        .manage(state)
        .any_thread();
    let seen = run_page(builder, dir.path(), page, None, |app| {
        open_hidden(app, true)
    })
    .unwrap();
    println!("SUMMARY imported occlusion card: {seen}");
    let want = json!({
        "ready": true, "masks": "over the picture",
        "own": "255,142,142,255", "other": "0,255,0,255", "unmasked": "0,0,0,0",
    });
    assert_eq!(seen, want);
}

/// The control: the first card under the CSP as it was, with no allowed base. The runtime runs, and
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
    let seen = observe("control, base-uri 'none'", false, builder);
    let want = json!({
        "ready": true, "image": "error", "stylesheet": "error",
        "sound": "error", "playedBy": "nobody",
    });
    assert_eq!(seen, want);
}

/// A profile whose media folder also holds large files, which take no disk space: each is `head`
/// and then zeros up to `len` bytes.
fn profile_with_large_media(dir: &TempDir, files: &[(&str, Vec<u8>, u64)]) -> AppState {
    let [gif, _] = media_bytes();
    let state = profile_with_media(dir, &[("probe.gif", gif)]);
    for (name, head, len) in files {
        let path = state.with_col_blocking(|col| col.media_file_path(name));
        let path = path.unwrap();
        std::fs::write(&path, head).unwrap();
        let file = std::fs::File::options().write(true).open(&path).unwrap();
        file.set_len(*len).unwrap();
    }
    state
}

/// `seconds` of silence at 1.536 MB a second.
fn large_wav(name: &str, seconds: u32) -> (&str, Vec<u8>, u64) {
    let (rate, bytes) = (192_000u32, seconds * 1_536_000);
    let mut head = b"RIFF".to_vec();
    head.extend((36 + bytes).to_le_bytes());
    head.extend(b"WAVEfmt \x10\0\0\0\x01\0\x02\0"); // PCM, stereo
    head.extend(rate.to_le_bytes());
    head.extend((rate * 8).to_le_bytes());
    head.extend(b"\x08\0\x20\0data"); // 32 bits a sample
    head.extend(bytes.to_le_bytes());
    (name, head, 44 + u64::from(bytes))
}

/// MEDIA-RESPONSE-CAP: a large sound that the media protocol still sends whole (92 MB) plays to
/// its end and seeks. One over the cap of 100 MiB (108 MB, 70 s) plays too: Chromium
/// should ask for the rest (not measured yet), while WebKitGTK takes the first part for the whole
/// file and ends there.
#[test]
#[ignore = "opens a real webview"]
fn a_card_plays_and_seeks_large_sounds() {
    const HTML: &str = r#"<script>
      const play = (name, from) => new Promise((resolve) => {
        const a = new Audio(name);
        a.muted = true;
        a.onloadedmetadata = () => {
          if (from) a.currentTime = from;
          a.playbackRate = 8;
          a.play().catch((e) => resolve(String(e)));
        };
        a.onended = () => resolve(`ended at ${Math.round(a.currentTime)} of ${Math.round(a.duration)} s`);
        a.onerror = () => resolve("error");
        setTimeout(() => resolve(`stuck at ${a.currentTime} of ${a.duration} s`), 16000);
      });
      Promise.all([play("whole.wav", 0), play("whole.wav", 55), play("over.wav", 0)]).then(
        ([whole, seek, over]) => parent.postMessage(
          { cardProbe: { whole, seek, over, image: "-", stylesheet: "-", sound: "-" } }, "*",
        ),
      );
    </script>"#;
    let dir = TempDir::new("card-media-large");
    let files = [large_wav("whole.wav", 60), large_wav("over.wav", 70)];
    let state = profile_with_large_media(&dir, &files);
    let seen = show(HTML, crate::shell_builder(Builder::default()), &dir, state);
    println!("SUMMARY card with large sounds: {seen}");
    if !cards_play_files_themselves() {
        println!("SUMMARY large sounds NOT MEASURED: this WebKitGTK plays none in a card");
        for name in ["whole", "seek", "over"] {
            assert_ne!(seen[name], Value::Null, "{seen}");
        }
        return;
    }
    assert_eq!(seen["whole"], "ended at 60 of 60 s");
    assert_eq!(seen["seek"], "ended at 60 of 60 s");
    let over = if cfg!(target_os = "linux") { 68 } else { 70 };
    assert_eq!(seen["over"], format!("ended at {over} of {over} s"));
}

/// The most memory this process has held so far.
#[cfg(target_os = "linux")]
fn peak_kib() -> u64 {
    let status = std::fs::read_to_string("/proc/self/status").unwrap();
    let peak = status.lines().find(|l| l.starts_with("VmHWM")).unwrap();
    peak.split_whitespace().nth(1).unwrap().parse().unwrap()
}

/// MEDIA-RESPONSE-CAP: small answers, large ones and jumps each have their own lane, which together
/// must not bring the flood back: thirty sounds of 92 MB, each jumping about all the time,
/// with pictures of 1 GiB and of 8 MiB.
#[cfg(target_os = "linux")]
#[test]
#[ignore = "opens a real webview"]
fn a_card_flooding_every_lane_does_not_exhaust_memory() {
    const HTML: &str = r#"<script>
      const kept = [];
      let seeks = 0;
      for (let i = 0; i < 30; i += 1) {
        const a = new Audio(`whole.wav?${i}`);
        a.muted = true;
        const jump = () => { a.currentTime = 1 + Math.random() * 50; };
        a.onloadedmetadata = jump;
        a.onseeked = () => { seeks += 1; jump(); };
        kept.push(a);
      }
      // The sounds first: behind the pictures they would not get far enough to jump.
      const flood = (name, times) => {
        for (let i = 0; i < times; i += 1) {
          const image = new Image();
          image.src = `${name}?${i}`;
          kept.push(image);
        }
      };
      setTimeout(() => { flood("huge.png", 30); flood("medium.png", 200); }, 4000);
      setTimeout(() => parent.postMessage(
        { cardProbe: { seeks, image: "-", stylesheet: "-", sound: "-" } }, "*",
      ), 18000);
    </script>"#;
    let dir = TempDir::new("card-media-jumps");
    let png = b"\x89PNG\r\n\x1a\n".to_vec();
    let files = [
        large_wav("whole.wav", 60),
        ("huge.png", png.clone(), 1 << 30),
        ("medium.png", png, 8 << 20),
    ];
    let state = profile_with_large_media(&dir, &files);
    let seen = show(HTML, crate::shell_builder(Builder::default()), &dir, state);
    let kib = peak_kib();
    println!("SUMMARY a flood in every lane: peak {kib} KiB, {seen}");
    assert!(kib < 1280 * 1024, "{kib} KiB");
    if !cards_play_files_themselves() {
        println!(
            "SUMMARY sounds and jumps NOT MEASURED: this WebKitGTK loads no sound in a card, so \
             only the pictures flooded"
        );
        return;
    }
    assert!(seen["seeks"].as_u64() > Some(5), "{seen}");
}

/// MEDIA-RESPONSE-CAP: a card asks 80 times for a 1 GiB file, as a picture and as a sound. The
/// app answers in bounded parts, a few at a time, so its memory stays far from the 80 GiB. A small
/// picture asked for behind them, as the next card would, still comes at once.
#[cfg(target_os = "linux")]
#[test]
#[ignore = "opens a real webview"]
fn a_card_asking_again_and_again_for_a_huge_file_does_not_exhaust_memory() {
    const HTML: &str = r#"<script>
      const kept = [];
      let ended = 0;
      let picture = "not answered";
      const report = () => parent.postMessage(
        { cardProbe: { ended, picture, image: "-", stylesheet: "-", sound: "-" } }, "*",
      );
      const end = () => { ended += 1; };
      for (let i = 0; i < 40; i += 1) {
        const image = new Image();
        image.onload = image.onerror = end;
        image.src = `huge.png?${i}`;
        const sound = new Audio();
        sound.preload = "auto";
        sound.onerror = sound.oncanplaythrough = end;
        sound.src = `huge.mp3?${i}`;
        kept.push(image, sound);
      }
      setTimeout(() => {
        const asked = performance.now();
        const small = new Image();
        small.onload = () => { picture = Math.round(performance.now() - asked); };
        small.onerror = () => { picture = "refused"; };
        small.src = "probe.gif";
        kept.push(small);
      }, 1000);
      setTimeout(report, 15000);
    </script>"#;
    let dir = TempDir::new("card-media-huge");
    let png = b"\x89PNG\r\n\x1a\n".to_vec();
    let files = [
        ("huge.png", png, 1 << 30),
        ("huge.mp3", b"ID3".to_vec(), 1 << 30),
    ];
    let state = profile_with_large_media(&dir, &files);
    let seen = show(HTML, crate::shell_builder(Builder::default()), &dir, state);
    let kib = peak_kib();
    println!("SUMMARY 80 requests for a 1 GiB file: peak {kib} KiB, {seen}");
    assert!(
        seen["ended"].as_u64() > Some(0),
        "nothing was answered: {seen}"
    );
    assert!(kib < 1024 * 1024, "{kib} KiB");
    assert!(
        seen["picture"].as_u64().is_some_and(|ms| ms < 5000),
        "a small picture waits behind the huge files: {seen}"
    );
    if !cards_play_files_themselves() {
        println!(
            "SUMMARY the huge sound NOT MEASURED: this WebKitGTK loads no sound in a card, so \
             only the pictures were asked for"
        );
    }
}

/// [`read_sound`] as `render_card_sound` calls it, on engines that don't need that command too.
fn sound_of(state: &AppState, name: &str) -> Result<SoundBytes, AppError> {
    read_sound(name, |name| {
        state
            .with_col_blocking(|col| col.media_file_path(name))
            .ok()
    })
}

#[tauri::command]
async fn proof_sound(state: State<'_, AppState>, name: String) -> Result<SoundBytes, AppError> {
    state
        .run_blocking(move |state: &AppState| sound_of(state, &name))
        .await
}

/// The same bytes as the JSON list of numbers they once were, to compare with.
#[tauri::command]
async fn proof_sound_json(state: State<'_, AppState>, name: String) -> Result<Vec<u8>, AppError> {
    state
        .run_blocking(move |state: &AppState| sound_of(state, &name).map(|sound| sound.0))
        .await
}

/// SOUND-UBUNTU: getting a sound for a card must not hold up the app page. The page measures the
/// longest time in which it could do nothing else: for one mp3 of 5 MB, for the same as JSON, and
/// for ten seconds of a card that asks for the largest file again and again, at the pace of
/// `host-sound.ts` (which its own test proves).
#[test]
#[ignore = "opens a real webview"]
fn a_card_asking_for_sounds_does_not_hold_up_the_app_page() {
    const PAGE: &str = r#"<!doctype html><html><body><script>
      let last = performance.now();
      let longest = 0;
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => {
        const now = performance.now();
        longest = Math.max(longest, now - last);
        last = now;
        port2.postMessage(0);
      };
      port2.postMessage(0);
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const rest = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const get = async (command, name) => {
        const sound = await invoke(command, { name });
        URL.revokeObjectURL(URL.createObjectURL(new Blob([command === "proof_sound" ? sound : new Uint8Array(sound)])));
        return sound.byteLength ?? sound.length;
      };
      const stall = async (work) => {
        await rest(500);
        longest = 0;
        const result = await work();
        await rest(100);
        return [Math.round(longest), result];
      };
      (async () => {
        const idle = await stall(() => rest(1000));
        const raw = await stall(() => get("proof_sound", "five.mp3"));
        const json = await stall(() => get("proof_sound_json", "five.mp3"));
        const flood = await stall(async () => {
          let reads = 0;
          for (const from = performance.now(); performance.now() - from < 10000; reads += 1) {
            await get("proof_sound", "most.wav");
            await rest(__GAP__);
          }
          return reads;
        });
        return { idle, raw, json, flood };
      })().catch((e) => ({ failed: String(e) })).then((docs) => invoke("probe_done", { docs }));
    </script></body></html>"#;
    // The pace of the shipped page, so that this test follows a change of it.
    let gap = include_str!("../../../src/card-frame/host-sound.ts")
        .split_once("READ_GAP_MS = ")
        .and_then(|(_, rest)| rest.split_once(';'))
        .map(|(ms, _)| ms.parse::<u32>().unwrap())
        .unwrap();
    let dir = TempDir::new("card-sound-stall");
    let files = [
        ("five.mp3", vec![0xff; 5_000_000], 5_000_000),
        ("most.wav", vec![0xff; 16 << 20], 16 << 20),
    ];
    let state = profile_with_large_media(&dir, &files);
    let top = PAGE.replace("__GAP__", &gap.to_string());
    let seen = run_page_with(
        tauri::generate_handler![webrtc_harness::probe_done, proof_sound, proof_sound_json],
        Builder::default().manage(state).any_thread(),
        dir.path(),
        Built {
            dist: PathBuf::new(),
            pages: vec![("/index.html", top)],
        },
        None,
        |app| open_hidden(app, true),
    )
    .unwrap();
    println!("SUMMARY longest stall of the page [ms, bytes or reads]: {seen}");
    #[cfg(target_os = "linux")]
    println!("SUMMARY peak of the app's memory: {} KiB", peak_kib());
    let ms = |what: &str| seen[what][0].as_u64().unwrap_or_else(|| panic!("{seen}"));
    assert_eq!(seen["raw"][1], 5_000_000, "{seen}");
    assert_eq!(seen["json"][1], 5_000_000, "{seen}");
    assert!(seen["flood"][1].as_u64() > Some(5), "{seen}");
    assert!(ms("raw") * 2 < ms("json"), "{seen}");
    assert!(ms("flood") < 250, "{seen}");
}

/// MEDIA-RESPONSE-CAP: jumping about in one large sound (92 MB) asks for nearly all of it each
/// time, and the player drops the answer at the next jump. That must not count as a flood.
#[test]
#[ignore = "opens a real webview"]
fn a_card_seeks_ten_times_in_a_large_sound_without_waiting() {
    const HTML: &str = r#"<script>
      const a = new Audio("whole.wav");
      a.muted = true;
      const next = (event) => new Promise((resolve, reject) => {
        a.addEventListener(event, resolve, { once: true });
        a.addEventListener("error", () => reject(new Error("error")), { once: true });
      });
      (async () => {
        await next("canplay");
        const waits = [];
        for (let i = 0; i < 10; i += 1) {
          const asked = performance.now();
          a.currentTime = 1 + (i % 2) * 40 + i;
          await next("seeked");
          waits.push(Math.round(performance.now() - asked));
        }
        return waits;
      })().catch(String).then((seeks) => parent.postMessage(
        { cardProbe: { seeks, image: "-", stylesheet: "-", sound: "-" } }, "*",
      ));
    </script>"#;
    let dir = TempDir::new("card-media-seeks");
    let state = profile_with_large_media(&dir, &[large_wav("whole.wav", 60)]);
    let seen = show(HTML, crate::shell_builder(Builder::default()), &dir, state);
    println!("SUMMARY ten seeks in a 92 MB sound, ms each: {seen}");
    if !cards_play_files_themselves() {
        println!("SUMMARY seeks NOT MEASURED: this WebKitGTK plays no sound in a card");
        return;
    }
    let waits: Vec<u64> = seen["seeks"]
        .as_array()
        .unwrap_or_else(|| panic!("the seeks did not finish: {seen}"))
        .iter()
        .filter_map(Value::as_u64)
        .collect();
    assert_eq!(waits.len(), 10);
    // Counting as a flood means an error or a wait for a free lane, which no jump may meet. A busy
    // CI machine took 2.3 s to hand over the 92 MB, so one slow jump is not a failure, most are.
    let quick = waits.iter().filter(|ms| **ms < 2000).count();
    assert!(quick >= 7 && waits.iter().all(|ms| *ms < 5000), "{waits:?}");
}
